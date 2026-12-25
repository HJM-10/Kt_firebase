import test from 'node:test';
import assert from 'node:assert/strict';
import { overviewLists } from '../src/utils/overview.js';

const now = new Date('2027-01-02T10:00:00+05:00');
function booking(id, startTime, status = 'CONFIRMED', venueId = 1) {
  return { id, status, slot: { startTime, date: '2027-01-02', venueId } };
}

test('upcoming bookings follow the court filter and exclude started, cancelled and scanned entries', () => {
  const list = [booking(1, '10:00'), booking(2, '09:30'), booking(3, '11:30'),
    booking(4, '11:00', 'CANCELLED'), booking(5, '12:00', 'SCANNED'),
    booking(6, '10:30', 'PENDING_PAYMENT'), booking(7, '11:20', 'CONFIRMED', 2)];
  assert.deepEqual(overviewLists(list, '1', now).upcoming.map(b => b.id), [6, 3]);
  assert.deepEqual(overviewLists(list, '', now).upcoming.map(b => b.id), [6, 7, 3]);
});

test('payment queue keeps day-wide outstanding items and puts uploaded receipts first', () => {
  const list = [booking(1, '08:00', 'PENDING_PAYMENT'), booking(2, '09:00'),
    { ...booking(3, '09:00', 'PENDING_PAYMENT', 2), payment: { proofId: 4 } }];
  const { upcoming, pending } = overviewLists(list, '1', now);
  assert.equal(upcoming.length, 0);
  assert.deepEqual(pending.map(b => b.id), [3, 1]);
});
