import test from 'node:test';
import assert from 'node:assert/strict';
import { through, durations, endAfter } from '../src/utils/planning.js';

test('range presets cover seven days or a calendar month', () => {
  assert.equal(through('2028-02-26', 'week'), '2028-03-03');
  assert.equal(through('2028-01-31', 'month'), '2028-02-29');
  assert.equal(through('2027-12-01', 'month'), '2027-12-31');
  assert.equal(through('2027-12-20', 'month'), '2028-01-19');
});
test('football options update end time without wrapping to tomorrow', () => {
  assert.deepEqual(durations('Football'), [60, 90]);
  assert.equal(endAfter('17:00',90),'18:30');
  assert.equal(endAfter('23:00',90),'');
});
