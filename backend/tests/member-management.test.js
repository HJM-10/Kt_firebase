const request = require('supertest');
const jwt = require('jsonwebtoken');
jest.mock('../src/lib/prisma', () => ({
  user: { findUnique: jest.fn(), update: jest.fn() },
  membership: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
  membershipChange: { findFirst: jest.fn(), create: jest.fn() },
  payment: { create: jest.fn() },
  $transaction: jest.fn()
}));
jest.mock('../src/lib/notifications', () => ({ createNotification: jest.fn() }));
const app = require('../src/app');
const db = require('../src/lib/prisma');
const admin = { id: 10, role: 'ADMIN', isActive: true };
const customer = { id: 22, role: 'CUSTOMER', isActive: true, name: 'Amina' };
const card = { id: 42, userId: 22, user: customer, tier: 'GOLD', isActive: true, endDate: new Date('2099-01-01') };
function call(method, url, actor = admin) {
  db.user.findUnique.mockResolvedValueOnce(actor);
  return request(app)[method]('/api/membership/' + url).set('Authorization', 'Bearer ' + jwt.sign({ id: actor.id }, process.env.JWT_SECRET));
}
beforeEach(() => {
  jest.resetAllMocks();
  db.$transaction.mockImplementation(fn => fn(db));
  db.user.findUnique.mockResolvedValue(customer);
  db.user.update.mockResolvedValue(customer);
  db.membership.findUnique.mockResolvedValue(card);
  db.membership.update.mockImplementation(({ data }) => ({ ...card, ...data }));
});

test('customers cannot manage or look up another membership', async () => {
  for (const [method, path] of [['get','verify?code=M-000042'], ['post','manage'], ['patch','42/access']])
    await call(method, path, customer).expect(403);
});
test('verification returns minimal live data for member ID or original card', async () => {
  const result = await call('get','verify?code=M-000042').expect(200);
  expect(db.membership.findUnique.mock.calls[0][0].where).toEqual({ id: 42 });
  expect(result.body.data).toMatchObject({ memberId:'M-000042', tier:'GOLD', name:'Amina', status:'ACTIVE' });
  expect(result.body.data.user).toBeUndefined();
  await call('get','verify?code=SSH-123').expect(200);
  expect(db.membership.findUnique.mock.calls[1][0].where).toEqual({ cardNumber: 'SSH-123' });
  db.membership.findUnique.mockResolvedValue(null);
  await call('get','verify?code=999').expect(404);
});
test.each([
  [{ endDate: new Date(0) },'EXPIRED'], [{ suspendedAt: new Date() },'SUSPENDED'],
  [{ isActive:false },'INACTIVE'], [{ user: { ...customer, isActive:false } },'DISABLED']
])('no tier is verified without active access %s', async (change, status) => {
  db.membership.findUnique.mockResolvedValue({ ...card, ...change });
  const r = await call('get','verify?code=42').expect(200);
  expect(r.body.data).toMatchObject({ status, tier:null });
});
test('paid renewal creates a payment at the server price and leaves benefits unchanged', async () => {
  db.payment.create.mockResolvedValue({ id: 33 });
  await call('post','manage').send({ membershipId:42, email:'customer@example.test', tier:'GOLD', amount:0 }).expect(201);
  expect(db.payment.create.mock.calls[0][0].data).toMatchObject({ userId:22, amount:2500, membershipId:42 });
  expect(db.membershipChange.create.mock.calls[0][0].data).toMatchObject({ kind:'RENEWAL', status:'PENDING', adminId:10 });
  expect(db.membership.update).not.toHaveBeenCalled();
});
test('suspension is logged and cannot be bypassed through a purchase', async () => {
  const r = await call('patch','42/access').send({ suspend:true }).expect(200);
  expect(r.body.data.status).toBe('SUSPENDED');
  expect(db.membershipChange.create.mock.calls[0][0].data).toMatchObject({ adminId:10, kind:'SUSPENSION' });
  db.membership.findUnique.mockResolvedValue(r.body.data);
  await call('post','purchase',customer).send({ tier:'BASIC' }).expect(409);
});
test('access changes must wait for pending payments', async () => {
  db.membershipChange.findFirst.mockResolvedValue({ id: 4 });
  await call('patch','42/access').send({ suspend:true }).expect(409);
  expect(db.membershipChange.create).not.toHaveBeenCalled();
});
