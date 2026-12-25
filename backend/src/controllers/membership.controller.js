const prisma = require('../lib/prisma');
const transaction = require('../lib/transaction');
const { randomUUID } = require('node:crypto');
const { prices, active } = require('../lib/membership');
const { fail } = require('../lib/arena-time');
const { createNotification } = require('../lib/notifications');

const include = { history: { orderBy: { createdAt: 'desc' }, include: { payment: {
  select: { id: true, amount: true, status: true, proofId: true, rejectedAt: true, expiresAt: true }
} } } };
const memberId = id => 'M-' + String(id).padStart(6, '0');

function present(card) {
  if (!card) return null;
  const status = card.user?.isActive === false ? 'DISABLED' : card.suspendedAt ? 'SUSPENDED'
    : active(card) ? 'ACTIVE' : card.endDate && card.endDate <= new Date() ? 'EXPIRED' : 'INACTIVE';
  return { ...card, memberId: memberId(card.id), status, isActive: status === 'ACTIVE' };
}

exports.getMyMembership = async (req, res) => {
  const card = await prisma.membership.findUnique({ where: { userId: req.user.id }, include });
  res.json({ success: true, data: present(card) });
};

exports.getAllMemberships = async (req, res) => {
  const cards = await prisma.membership.findMany({
    include: { ...include, user: { select: { id: true, name: true, email: true, isActive: true } } },
    orderBy: { createdAt: 'desc' }
  });
  res.set('Cache-Control', 'private, no-store').json({ success: true, data: cards.map(present), prices });
};

exports.verify = async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  const match = /^(?:M-?)?(\d{1,10})$/i.exec(code);
  if (!code || code.length > 191 || (match && (+match[1] < 1 || +match[1] > 2147483647)))
    throw fail('Enter a valid member ID.', 400);
  const card = present(await prisma.membership.findUnique({
    where: match ? { id: Number(match[1]) } : { cardNumber: code },
    select: { id: true, tier: true, isActive: true, endDate: true, suspendedAt: true,
      user: { select: { name: true, isActive: true } } }
  }));
  if (!card) throw fail('No membership found for this ID.', 404);
  res.set('Cache-Control', 'private, no-store').json({ success: true, data: {
    memberId: card.memberId, name: card.user.name, status: card.status, tier: card.isActive ? card.tier : null,
    endDate: card.endDate, checkedAt: new Date()
  } });
};

async function purchase(userId, tier, adminId, expectedId) {
  if (typeof tier !== 'string' || !Object.hasOwn(prices, tier)) throw fail('Invalid membership tier', 400);
  return transaction(async tx => {
    // Lock a stable parent even for a first purchase, serializing concurrent requests.
    const user = await tx.user.update({ where: { id: userId }, data: { updatedAt: new Date() } });
    if (!user.isActive || (adminId && user.role !== 'CUSTOMER')) throw fail('Choose an active customer.', 409);
    let card = await tx.membership.findUnique({ where: { userId: userId } });
    if (adminId && (card?.id ?? null) !== expectedId) throw fail('Membership changed. Refresh the directory before continuing.');
    if (card?.suspendedAt) throw fail('Membership suspended. Contact management.');
    if (card) {
      const pending = await tx.membershipChange.findFirst({ where: { membershipId: card.id, status: 'PENDING' }, include: { payment: true } });
      if (pending) {
        if (pending.tier === tier && pending.payment?.status === 'PENDING' && (!pending.payment.expiresAt || pending.payment.expiresAt > new Date())) return { ...present(card), paymentId: pending.paymentId, amount: pending.payment.amount };
        if (pending.payment?.status === 'PENDING' && pending.payment.expiresAt && pending.payment.expiresAt <= new Date()) {
          await tx.payment.update({ where: { id: pending.paymentId }, data: { status: 'FAILED' } });
          await tx.membershipChange.update({ where: { id: pending.id }, data: { status: 'EXPIRED' } });
        } else throw Object.assign(new Error('Complete the pending membership payment before choosing another plan'), { status: 409 });
      }
      if (active(card) && (prices[tier] < prices[card.tier] || tier === 'BASIC')) throw Object.assign(new Error('Choose the current paid tier to renew, or a higher tier to upgrade. Downgrades are available after expiry.'), { status: 409 });
    }
    const kind = !card || !active(card) ? 'PURCHASE' : card.tier === tier ? 'RENEWAL' : 'UPGRADE';
    if (!card) card = await tx.membership.create({ data: { userId: userId, cardNumber: `SSH-${randomUUID()}`, tier: 'BASIC', isActive: false } });
    const amount = prices[tier];
    const payment = amount ? await tx.payment.create({ data: { userId: userId, membershipId: card.id, amount, purpose: 'MEMBERSHIP', expiresAt: new Date(Date.now() + 30 * 60000) } }) : null;
    const now = new Date();
    await tx.membershipChange.create({ data: { membershipId: card.id, paymentId: payment?.id, tier, kind, adminId, status: amount ? 'PENDING' : 'ACTIVE', ...(!amount ? { startDate: now, activatedAt: now } : {}) } });
    if (!amount) card = await tx.membership.update({ where: { id: card.id }, data: { tier, isActive: true, startDate: now, endDate: null } });
    return { ...present(card), paymentId: payment?.id, amount };
  });
}

async function notifyPlan(userId, result, tier) {
  if (!result.amount) await createNotification(userId, 'Membership activated', 'Your Basic membership card is active.', 'MEMBERSHIP');
  else await createNotification(userId, 'Membership payment requested', tier + ' · PKR ' + result.amount + '. Complete payment under Membership within 30 minutes.', 'MEMBERSHIP');
}

exports.purchaseMembership = async (req, res) => {
  const result = await purchase(req.user.id, req.body?.tier);
  if (!result.amount) await notifyPlan(req.user.id, result, req.body.tier);
  res.status(201).json({ success: true, data: result });
};

exports.manage = async (req, res) => {
  const { email, tier, membershipId = null } = req.body || {};
  if (typeof email !== 'string' || !email.trim()) throw fail('Enter a registered customer email.', 400);
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true } });
  if (!user) throw fail('No account found. Ask the customer to register first.', 404);
  const result = await purchase(user.id, tier, req.user.id, membershipId);
  await notifyPlan(user.id, result, tier);
  res.status(201).json({ success: true, data: result });
};

exports.access = async (req, res) => {
  const id = Number(req.params.id), suspend = req.body?.suspend;
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 || typeof suspend !== 'boolean') throw fail('Invalid membership or action.', 400);
  const result = await transaction(async tx => {
    const target = await tx.membership.findUnique({ where: { id }, select: { userId: true } });
    if (!target) throw fail('Membership not found.', 404);
    await tx.user.update({ where: { id: target.userId }, data: { updatedAt: new Date() } });
    const card = await tx.membership.update({ where: { id }, data: { updatedAt: new Date() } });
    if (suspend ? !active(card) : !card.suspendedAt) throw fail('Membership changed. Refresh the directory.');
    const pending = await tx.membershipChange.findFirst({ where: { membershipId: id, status: 'PENDING' } });
    if (pending) throw fail('Resolve the pending membership payment before changing access.');
    const updated = await tx.membership.update({ where: { id }, data: { suspendedAt: suspend ? new Date() : null, isActive: !suspend } });
    await tx.membershipChange.create({ data: { membershipId: id, tier: card.tier, adminId: req.user.id,
      kind: suspend ? 'SUSPENSION' : 'REINSTATEMENT', status: present(updated).status } });
    return present(updated);
  });
  await createNotification(result.userId, suspend ? 'Membership suspended' : 'Suspension removed',
    'Your membership status is ' + result.status.toLowerCase() + '. Your expiry date has not changed.', 'MEMBERSHIP');
  res.json({ success: true, data: result });
};
