import { sessionStart } from './arena.js';

export function overviewLists(bookings, venueId, now = new Date()) {
  const upcoming = bookings.filter(b =>
    (!venueId || String(b.slot.venueId) === venueId) &&
    ['CONFIRMED', 'PENDING_PAYMENT'].includes(b.status) &&
    sessionStart(b.slot) > now
  ).sort((a, b) => sessionStart(a.slot) - sessionStart(b.slot));
  // Payments are day-wide, like the Awaiting payment total above the schedule.
  const pending = bookings.filter(b => b.status === 'PENDING_PAYMENT')
    .sort((a, b) => Number(!!b.payment?.proofId) - Number(!!a.payment?.proofId));
  return { upcoming, pending };
}
