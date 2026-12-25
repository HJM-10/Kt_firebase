const handleError = require('../middleware/errorHandler');
const prisma = require('../lib/prisma');
const transaction = require('../lib/transaction');
const { createNotification } = require('../lib/notifications');
const { assertPayable, finishRefund, processRefunds, emitChange } = require('../lib/reservation-lifecycle');


const initiatePayment = async (req, res) => {
  return res.status(409).json({ success: false, message: 'Create a booking, registration, rental or membership to obtain a server-priced payment record' });
};

const confirmPayment = async (req, res) => {
  try {
    if (req.user.role !== 'ADMIN') return res.status(403).json({ success: false, message: 'Admin access required' });
    const { paymentId } = req.body;
    if (!Number.isSafeInteger(Number(paymentId)) || Number(paymentId) < 1) return res.status(400).json({ success: false, message: 'Valid paymentId required' });
    
    const payment = await prisma.payment.findUnique({
      where: { id: parseInt(paymentId) }
    });

    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    if (payment.status !== 'PENDING') return res.status(409).json({ success: false, message: 'Payment is not pending' });
    if (payment.bookingId) {
      const booking = await prisma.booking.findUnique({ where: { id: payment.bookingId } });
      if (!booking || booking.status !== 'PENDING_PAYMENT') return res.status(409).json({ success: false, message: 'Booking is no longer awaiting payment' });
    }
    const transfer = !!payment.proofId;
    if (transfer && !await require('./transfer.controller').canReview(req.user))
      return res.status(403).json({ success: false, message: 'Super admin access required' });
    if (transfer ? req.body.verifiedProofId !== payment.proofId : req.body.receivedInPerson !== true || req.body.verifiedProofId != null)
      return res.status(409).json({ success: false, message: 'Review the current payment method and confirm receipt' });
    if (payment.stripeCheckoutSessionId || payment.stripePaymentIntentId && !payment.stripePaymentIntentId.startsWith('pi_dummy_')) return res.status(409).json({ success: false, message: 'Online payments must be reconciled with the provider' });
    const updatedPayment = await transaction(async tx => {
      await tx.payment.update({ where: { id: payment.id }, data: { updatedAt: new Date() } });
      await assertPayable(tx, await tx.payment.findUnique({ where: { id: payment.id } }));
      const claimed = await tx.payment.updateMany({ where: { id: payment.id, status: 'PENDING', proofId: payment.proofId ?? null }, data: { status: 'PAID', rejectedAt: null, paidAt: new Date(), stripePaymentIntentId: null, stripeClientSecret: null } });
      if (!claimed.count) throw Object.assign(new Error('Payment changed; refresh and retry'), { status: 409 });
      if (transfer) await tx.transferProof.update({ where: { id: payment.proofId }, data: { reviewedAt: new Date(), reviewedBy: req.user.id, accepted: true } });
      if (payment.bookingId) {
        const changed = await tx.booking.updateMany({ where: { id: payment.bookingId, status: 'PENDING_PAYMENT' }, data: { status: 'CONFIRMED' } });
        if (!changed.count) throw Object.assign(new Error('Booking changed; refresh and retry'), { status: 409 });
      }
      if (payment.membershipId) await require('../lib/membership').activateMembership(tx, payment);
      if (payment.rentalId) await tx.equipmentRental.update({ where: { id: payment.rentalId }, data: { status: 'CONFIRMED' } });
      return tx.payment.findUnique({ where: { id: payment.id } });
    });

    // Handle post-payment logic based on purpose
    if (payment.purpose === 'BOOKING' && payment.bookingId) {
      await createNotification(payment.userId, 'Booking Confirmed', `Your payment of Rs. ${payment.amount} was successful and your booking is confirmed.`, 'BOOKING');
    } else if (payment.purpose === 'MEMBERSHIP' && payment.membershipId) {
      await createNotification(payment.userId, 'Membership Activated', `Your membership has been activated.`, 'PAYMENT');
    } else if (payment.purpose === 'TOURNAMENT_REGISTRATION' && payment.tournamentRegId) {
       // Registration is already created, payment is just marked PAID.
       await createNotification(payment.userId, 'Tournament Registration', `Your tournament registration fee was paid successfully.`, 'TOURNAMENT');
    } else if (payment.purpose === 'EVENT_REGISTRATION' && payment.eventRegId) {
      await createNotification(payment.userId, 'Event Registration', `Your event registration was successful.`, 'EVENT');
    } else if (payment.purpose === 'EQUIPMENT_RENTAL' && payment.rentalId) {
      await createNotification(payment.userId, 'Equipment Rental', `Your equipment rental payment was successful.`, 'RENTAL');
    }

    emitChange();
    res.json({ success: true, data: updatedPayment });
  } catch (err) {
    console.error(err);
    handleError(err, req, res);
  }
};

const getMyPayments = async (req, res) => {
  try {
    const payments = await prisma.payment.findMany({
      where: { userId: req.user.id },
      include: { refunds: true },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: payments });
  } catch (err) {
    console.error(err);
    handleError(err, req, res);
  }
};

const getAllPayments = async (req, res) => {
  try {
    const payments = await prisma.payment.findMany({
      include: { user: { select: { id: true, name: true, email: true } }, refunds: true,
        booking: { select: { id: true, status: true, slot: { select: { date: true, startTime: true, endTime: true, venue: { select: { id: true, name: true, imageUrl: true, sport: { select: { name: true } } } } } } } },
        rental: { select: { id: true, equipment: { select: { name: true, imageUrl: true, venue: { select: { name: true } } } } } }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: payments, canReview: await require('./transfer.controller').canReview(req.user) });
  } catch (err) {
    console.error(err);
    handleError(err, req, res);
  }
};

module.exports = { initiatePayment, confirmPayment, getMyPayments, getAllPayments };

module.exports.completeCashRefund = async (req, res, next) => {
  try {
    const refund = await prisma.refund.findUnique({ where: { id: Number(req.params.id) } });
    if (!refund) return res.status(404).json({ success: false, message: 'Refund not found' });
    if (refund.providerIntentId) return res.status(409).json({ success: false, message: 'Online refunds are reconciled with the provider' });
    if (req.body.returnedInPerson !== true || typeof req.body.reference !== 'string' || !req.body.reference.trim() || req.body.reference.length > 191) return res.status(400).json({ success: false, message: 'Confirm money returned in person and supply a receipt reference' });
    await finishRefund(refund, req.body.reference.trim()); emitChange();
    res.json({ success: true, message: 'Cash refund recorded' });
  } catch (e) { next(e); }
};
module.exports.retryRefunds = async (req, res, next) => {
  try { await processRefunds(); emitChange(); res.json({ success: true }); } catch (e) { next(e); }
};


