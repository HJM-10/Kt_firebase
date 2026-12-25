const request = require('supertest');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
jest.mock('../src/lib/prisma', () => ({
  transferAccount: { findUnique: jest.fn(), upsert: jest.fn() },
  notification: { create: jest.fn() },
  user: { findMany: jest.fn(), findUnique: jest.fn() },
  booking: { findUnique: jest.fn(), updateMany: jest.fn() },
  membership: { findUnique: jest.fn(), update: jest.fn() },
  membershipChange: { findUnique: jest.fn(), update: jest.fn() },
  payment: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  transferProof: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
  $transaction: jest.fn(),
}));
jest.mock('../src/lib/notifications', () => ({ createNotification: jest.fn(), deliverNotification: jest.fn() }));
const db = require('../src/lib/prisma');
const app = require('../src/app');
const token = (role = 'CUSTOMER') => {
  db.user.findUnique.mockResolvedValue({ id: 1, role, isActive: true });
  return `Bearer ${jwt.sign({ id: 1, role }, process.env.JWT_SECRET)}`;
};
const payment = { id: 7, user: { name: 'Player' }, userId: 1, status: 'PENDING', amount: 500, currency: 'PKR', bookingId: 4, purpose: 'BOOKING' };
const upload = data => request(app).post('/api/payments/7/proof').set('Authorization', token()).type('image/png').send(data);
const confirm = data => request(app).post('/api/payments/confirm').set('Authorization', token('ADMIN')).send({ paymentId: 7, ...data });
beforeEach(() => {
  jest.clearAllMocks();
  process.env.PAYMENT_SUPER_ADMIN_IDS = '1';
  db.user.findMany.mockResolvedValue([{ id: 1, isActive: true }]);
  Object.assign(process.env, { BANK_NAME: 'Example', BANK_ACCOUNT_TITLE: 'Test', BANK_ACCOUNT_NUMBER: '000' });
  db.$transaction.mockImplementation(fn => fn(db));
  db.payment.findUnique.mockResolvedValue(payment);
  db.payment.updateMany.mockResolvedValue({ count: 1 });
  db.booking.findUnique.mockResolvedValue({ status: 'PENDING_PAYMENT' });
  db.booking.updateMany.mockResolvedValue({ count: 1 });
  db.transferProof.create.mockResolvedValue({ id: 10 });
});
test('checkout uses server price and returns transfer instructions', async () => {
  const result = await request(app).post('/api/payments/checkout').set('Authorization', token()).send({ paymentId: 7, amount: 1 });
  expect(result.body.data).toMatchObject({ amount: 500, account: '000', bank: 'Example' });
});
test('rejects fake images, expired holds, duplicate uploads and other owners', async () => {
  const invalid = Buffer.from('invalid');
  expect((await upload(invalid)).status).toBe(400);
  for (const [change, code] of [[{ expiresAt: new Date(0) }, 409], [{ proofId: 10 }, 409], [{ userId: 9 }, 403]]) {
    db.payment.findUnique.mockResolvedValue({ ...payment, ...change });
    expect((await upload(invalid)).status).toBe(code);
  }
  expect(db.transferProof.create).not.toHaveBeenCalled();
});
test('submitting a receipt pauses expiry without granting entry, and only staff can view it', async () => {
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer();
  expect((await upload(png)).status).toBe(201);
  expect(db.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({
    userId: 1, type: 'PAYMENT', data: { paymentId: 7, proofId: 10 }
  }) });
  expect(require('../src/lib/notifications').deliverNotification).toHaveBeenCalledTimes(1);
  expect(db.payment.update).toHaveBeenLastCalledWith({ where: { id: 7 }, data: { proofId: 10, expiresAt: null, rejectedAt: null } });
  expect(db.booking.updateMany).not.toHaveBeenCalled();
  const path = '/api/payments/7/proof/10';
  expect((await request(app).get(path).set('Authorization', token())).status).toBe(403);
  db.transferProof.findFirst.mockResolvedValue({ image: db.transferProof.create.mock.calls[0][0].data.image });
  await request(app).get(path).set('Authorization', token('ADMIN')).expect('Content-Type', /jpeg/).expect(200);
});
test('only confirmation of the current receipt pays and confirms a booking', async () => {
  db.payment.findUnique.mockResolvedValue({ ...payment, proofId: 10 });
  expect((await confirm({ receivedInPerson: true })).status).toBe(409);
  expect((await confirm({ verifiedProofId: 9 })).status).toBe(409);
  expect(db.booking.updateMany).not.toHaveBeenCalled();
  expect((await confirm({ verifiedProofId: 10 })).status).toBe(200);
  expect(db.payment.updateMany.mock.calls[0][0].data.status).toBe('PAID');
  expect(db.booking.updateMany.mock.calls[0][0].data.status).toBe('CONFIRMED');
});
test('confirmed membership transfer activates the requested tier', async () => {
  db.payment.findUnique.mockResolvedValue({ ...payment, bookingId: null, membershipId: 8, purpose: 'MEMBERSHIP', proofId: 10 });
  db.membershipChange.findUnique.mockResolvedValue({ id: 2, status: 'PENDING', kind: 'PURCHASE', tier: 'GOLD' });
  db.membership.findUnique.mockResolvedValue({ id: 8 });
  expect((await confirm({ verifiedProofId: 10 })).status).toBe(200);
  expect(db.membership.update.mock.calls[1][0].data).toMatchObject({ isActive: true, tier: 'GOLD' });
});
test('rejecting a receipt reopens the hold for correction', async () => {
  await request(app).post('/api/payments/7/reject').set('Authorization', token('ADMIN')).send({ proofId: 10 }).expect(200);
  expect(db.payment.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 7, proofId: 10, status: 'PENDING' }, data: { proofId: null, expiresAt: expect.any(Date) } });
});

test('only admins can edit bank details and checkout preserves leading zeros', async () => {
  const bank = { bank: 'Sports Bank', title: 'Arena', account: '0012345' };
  const path = '/api/payments/bank';
  await request(app).get(path).set('Authorization', token()).expect(403);
  await request(app).put(path).set('Authorization', token()).send(bank).expect(403);
  await request(app).put(path).set('Authorization', token('ADMIN')).send({ ...bank, account: ' ' }).expect(400);
  await request(app).put(path).set('Authorization', token('ADMIN')).send(bank).expect(200);
  expect(db.transferAccount.upsert.mock.calls[0][0].update).toEqual({ ...bank, updatedBy: 1 });
  db.transferAccount.findUnique.mockResolvedValueOnce(bank);
  const result = await request(app).post('/api/payments/checkout').set('Authorization', token()).send({ paymentId: 7 });
  expect(result.body.data).toMatchObject(bank);
});

test('ordinary admins cannot inspect or decide on receipts', async () => {
  process.env.PAYMENT_SUPER_ADMIN_IDS = '2';
  db.user.findMany.mockResolvedValue([{ id: 2, isActive: true }]);
  db.payment.findUnique.mockResolvedValue({ ...payment, proofId: 10 });
  await request(app).get('/api/payments/7/proof/10').set('Authorization', token('ADMIN')).expect(403);
  await request(app).post('/api/payments/7/reject').set('Authorization', token('ADMIN')).send({ proofId: 10 }).expect(403);
  expect((await confirm({ verifiedProofId: 10 })).status).toBe(403);
  expect(db.payment.updateMany).not.toHaveBeenCalled();
});
