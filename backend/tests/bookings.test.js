const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/lib/prisma');
const jwt = require('jsonwebtoken');

jest.mock('../src/lib/prisma', () => ({
  user: { findUnique: jest.fn().mockResolvedValue({ id: 1, role: 'ADMIN', isActive: true }) },
  venue: { update: jest.fn().mockResolvedValue({ id: 1, isActive: true }) },
  venueClosure: { findFirst: jest.fn().mockResolvedValue(null) },
  match: { findMany: jest.fn().mockResolvedValue([]) },
  event: { findMany: jest.fn().mockResolvedValue([]) },
  payment: { findMany: jest.fn().mockResolvedValue([]) },
  sessionRequest: { updateMany: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
  scheduleDecision: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
  bookingSlot: {
    findMany: jest.fn(),
    create: jest.fn(), createMany: jest.fn(),
    findUnique: jest.fn(),
  },
  booking: {
    findMany: jest.fn(),
    create: jest.fn(),
  },
  $transaction: jest.fn()
}));

jest.mock('../src/lib/notifications', () => ({ createNotification: jest.fn() }));
const mockToken = jwt.sign({ id: 1, role: 'ADMIN' }, process.env.JWT_SECRET || 'secret');

describe('Bookings API', () => {
  beforeEach(() => prisma.$transaction.mockImplementation(fn => fn(prisma)));
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/bookings/slots', () => {
    it('should prevent overlapping slots', async () => {
      // Mock existing slot that overlaps
      prisma.bookingSlot.findMany.mockResolvedValue([
        { id: 1, date: new Date('2099-10-10'), startTime: '10:00', endTime: '11:00' }
      ]);

      const res = await request(app)
        .post('/api/bookings/slots')
        .set('Authorization', `Bearer ${mockToken}`)
        .send({
          venueId: 1,
          date: '2099-10-10',
          startTime: '10:30',
          endTime: '11:30'
        });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/overlaps/i);
    });

    it('should create slot if no overlap', async () => {
      prisma.bookingSlot.findMany.mockResolvedValue([]);
      prisma.bookingSlot.create.mockResolvedValue({ id: 2 });

      const res = await request(app)
        .post('/api/bookings/slots')
        .set('Authorization', `Bearer ${mockToken}`)
        .send({
          venueId: 1,
          date: '2099-10-10',
          startTime: '11:00',
          endTime: '12:00'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
    });
  });
});

describe('Session planning', () => {
  const publish = body => request(app).post('/api/bookings/slots').set('Authorization', 'Bearer ' + mockToken)
    .send({ venueId: 1, date: '2099-01-05', startTime: '17:00', endTime: '18:30', ...body });
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(fn => fn(prisma));
    prisma.bookingSlot.findMany.mockResolvedValue([]);
  });
  test('rejects past starts, invalid ranges and empty weekday selections', async () => {
    for (const args of [{date:'2000-01-01'}, {repeatUntil:'2099-01-04'}, {weekdays:[]}, {repeatUntil:'2101-01-01'}])
      await publish(args).expect(400);
    expect(prisma.bookingSlot.create).not.toHaveBeenCalled();
  });
  test('publishes only selected weekdays, inclusive of the final date', async () => {
    const r = await publish({repeatUntil:'2099-01-11', weekdays:[1,3,5]}).expect(201);
    expect(r.body.count).toBe(3);
    const rows = prisma.bookingSlot.createMany.mock.calls[0][0].data;
    expect(rows.map(s=>s.date.getUTCDay()).sort()).toEqual([1,3,5]);
    expect(rows.every(s=>s.startTime==='17:00' && s.endTime==='18:30')).toBe(true);
  });
  test('a late conflict prevents partial publication', async () => {
    prisma.bookingSlot.findMany.mockResolvedValue([{date:new Date('2099-01-11'), startTime:'18:00', endTime:'19:00'}]);
    await publish({repeatUntil:'2099-01-11'}).expect(409);
    expect(prisma.bookingSlot.createMany).not.toHaveBeenCalled();
  });
});

describe('Review and renewal', () => {
  const admin = 'Bearer ' + mockToken;
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(fn => fn(prisma));
    prisma.bookingSlot.findMany.mockResolvedValue([]);
    prisma.sessionRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.sessionRequest.findUnique.mockResolvedValue({
      venue: { name: 'Pitch' }, venueId: 1, userId: 99, date: new Date('2099-01-05'), startTime: '15:00', endTime: '16:45'
    });
  });

  test.each([true, false])('custom approval %s creates only authorized availability', async approve => {
    await request(app).post('/api/bookings/requests/7').set('Authorization', admin).send({ approve }).expect(200);
    expect(prisma.sessionRequest.updateMany.mock.calls[0][0].where).toEqual({ id: 7, status: 'PENDING' });
    if (approve) expect(prisma.bookingSlot.create.mock.calls[0][0].data).toMatchObject({ reservedForId: 99, endTime: '16:45' });
    else expect(prisma.bookingSlot.create).not.toHaveBeenCalled();
    expect(require('../src/lib/notifications').createNotification.mock.calls[0][0]).toBe(99);
  });

  test('a different customer cannot book an approved session', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ id: 1, role: 'CUSTOMER', isActive: true });
    prisma.bookingSlot.findUnique.mockResolvedValue({ venue: { isActive: true }, reservedForId: 99 });
    await request(app).post('/api/bookings').set('Authorization', admin).send({ slotId: 12 }).expect(403);
  });

  test('Sunday renewal copies public times, omits existing and private slots, and records a skip', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-03T09:00:00Z'));
    try {
      const template = { venue: { name: 'Pitch' }, venueId: 1, startTime: '09:00', endTime: '10:00' };
      prisma.bookingSlot.findMany.mockResolvedValue([
        { ...template, date: new Date('2026-12-28'), isBooked: true },
        { ...template, date: new Date('2026-12-29'), reservedForId: 42 },
        { ...template, date: new Date('2026-12-30') },
        { ...template, date: new Date('2027-01-06') }
      ]);
      prisma.scheduleDecision.findMany.mockResolvedValue([]);
      prisma.sessionRequest.findMany.mockResolvedValue([]);
      const r = await request(app).get('/api/bookings/planning').set('Authorization', admin).expect(200);
      const [group] = r.body.data.renewals;
      expect(group.sessions).toEqual([{ date: '2027-01-04', startTime: '09:00', endTime: '10:00' }]);
      await request(app).post('/api/bookings/renew').set('Authorization', admin)
        .send({ ...group, sessions: [] }).expect(200);
      expect(prisma.scheduleDecision.create).toHaveBeenCalledTimes(1);
      expect(prisma.bookingSlot.create).not.toHaveBeenCalled();
    } finally { now.mockRestore(); }
  });
});
