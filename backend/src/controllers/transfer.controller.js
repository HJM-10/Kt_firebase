const sharp = require('sharp');
const prisma = require('../lib/prisma');
const transaction = require('../lib/transaction');
const { assertPayable } = require('../lib/reservation-lifecycle');
const { fail, deadline } = require('../lib/arena-time');
const { createNotification, deliverNotification } = require('../lib/notifications');

async function reviewers(db) {
  const setting = process.env.PAYMENT_SUPER_ADMIN_IDS?.trim();
  const ids = setting ? setting.split(',').map(v => Number(v.trim())).filter(n => Number.isInteger(n) && n > 0 && n <= 2147483647) : null;
  const admins = await db.user.findMany({
    where: { role: 'ADMIN', ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, isActive: true }
  });
  if (!ids && admins.length !== 1) return [];
  return admins.filter(a => a.isActive);
}

exports.canReview = async user => user.role === 'ADMIN' && (await reviewers(prisma)).some(a => a.id === user.id);

async function bankDetails(db) {
  return await db.transferAccount.findUnique({ where: { id: 1 }, select: { bank: true, title: true, account: true } })
    ?? { bank: process.env.BANK_NAME ?? '', title: process.env.BANK_ACCOUNT_TITLE ?? '', account: process.env.BANK_ACCOUNT_NUMBER ?? '' };
}

exports.getBank = async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ success: true, data: await bankDetails(prisma) });
};

exports.saveBank = async (req, res) => {
  const data = { updatedBy: req.user.id };
  for (const field of ['bank', 'title', 'account']) {
    const value = req.body?.[field];
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 191 || /[\x00-\x1f]/.test(value))
      throw fail('Enter a valid bank, account title and account number.', 400);
    data[field] = value.trim();
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 -]{2,63}$/.test(data.account) || !/\d/.test(data.account))
    throw fail('Use letters, numbers, spaces or hyphens for the account number or IBAN.', 400);
  await prisma.transferAccount.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  res.json({ success: true });
};

function validId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw fail('Invalid identifier', 400);
  return id;
}

async function details(db, id, userId) {
  const p = await db.payment.findUnique({ where: { id } });
  if (!p) throw fail('Payment not found', 404);
  if (p.userId !== userId) throw fail('Not authorized', 403);
  await assertPayable(db, p);
  if (p.amount <= 0 || p.stripeCheckoutSessionId || (p.stripePaymentIntentId && !p.stripePaymentIntentId.startsWith('pi_dummy_')))
    throw fail('Contact staff about this payment');
  const { bank, title, account } = await bankDetails(db);
  if (!p.proofId && ![bank, title, account].every(v => v?.trim()))
    throw fail('Bank details are unavailable. Contact staff before transferring money.', 503);
  return { id, amount: p.amount, currency: p.currency, expiresAt: p.expiresAt,
    reviewing: !!p.proofId, rejected: !!p.rejectedAt, bank, title, account };
}

exports.checkout = async (req, res) => {
  const data = await details(prisma, validId(req.body.paymentId), req.user.id);
  if (!data.reviewing && !(await reviewers(prisma)).length) throw fail('Payment review is unavailable. Contact staff before transferring money.', 503);
  res.set('Cache-Control', 'no-store').json({ success: true, data });
};

exports.upload = async (req, res) => {
  const id = validId(req.params.id);
  const check = async db => {
    if ((await details(db, id, req.user.id)).reviewing) throw fail('Receipt already submitted');
  };
  await check(prisma);
  let image;
  try {
    if (!Buffer.isBuffer(req.body)) throw Error();
    const source = sharp(req.body, { limitInputPixels: 24000000 });
    if (!['jpeg', 'png'].includes((await source.metadata()).format)) throw Error();
    image = await source.rotate().resize({ width: 2400, height: 3000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  } catch {
    throw fail('Choose a valid JPEG or PNG up to 4 MB and 24 megapixels', 400);
  }
  const notices = await transaction(async tx => {
    await tx.payment.update({ where: { id }, data: { updatedAt: new Date() } });
    await check(tx);
    const proof = await tx.transferProof.create({ data: { paymentId: id, image }, select: { id: true } });
    // Pause the unpaid hold while staff reconcile the transfer.
    await tx.payment.update({ where: { id }, data: { proofId: proof.id, expiresAt: null, rejectedAt: null } });
    const admins = await reviewers(tx);
    if (!admins.length) throw fail('Payment review is unavailable. Contact staff.', 503);
    const payment = await tx.payment.findUnique({ where: { id }, include: { user: { select: { name: true } } } });
    return Promise.all(admins.map(admin => tx.notification.create({ data: {
      userId: admin.id, type: 'PAYMENT', title: 'Transfer receipt awaiting review',
      body: `${payment.user.name} submitted a receipt for PAY-${id} (${payment.currency} ${payment.amount}). Check the deposit in Payments.`,
      data: { paymentId: id, proofId: proof.id }
    } })));
  });
  require('../lib/reservation-lifecycle').emitChange();
  await Promise.all(notices.map(deliverNotification));
  res.status(201).json({ success: true });
};

exports.view = async (req, res) => {
  if (!await exports.canReview(req.user)) throw fail('Super admin access required', 403);
  const proof = await prisma.transferProof.findFirst({
    where: { id: validId(req.params.proofId), paymentId: validId(req.params.id) }, select: { image: true }
  });
  if (!proof) throw fail('Receipt not found', 404);
  res.set('Cache-Control', 'private, no-store').type('image/jpeg').send(proof.image);
};

exports.reject = async (req, res) => {
  if (!await exports.canReview(req.user)) throw fail('Super admin access required', 403);
  const id = validId(req.params.id), proofId = validId(req.body.proofId);
  const userId = await transaction(async tx => {
    const changed = await tx.payment.updateMany({ where: { id, proofId, status: 'PENDING' },
      data: { proofId: null, rejectedAt: new Date(), expiresAt: deadline() } });
    if (!changed.count) throw fail('Payment changed. Refresh and retry.');
    await tx.transferProof.update({ where: { id: proofId }, data: { accepted: false, reviewedAt: new Date(), reviewedBy: req.user.id } });
    return (await tx.payment.findUnique({ where: { id } })).userId;
  });
  require('../lib/reservation-lifecycle').emitChange();
  await createNotification(userId, 'Receipt rejected', `Check payment #${id} and submit a corrected receipt within 30 minutes. Contact staff if funds were deducted.`, 'PAYMENT');
  res.json({ success: true });
};
