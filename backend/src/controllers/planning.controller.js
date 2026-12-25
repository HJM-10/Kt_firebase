const db = require('../lib/prisma');
const transaction = require('../lib/transaction');
const { fail, startsAt, assertVenueAvailable } = require('../lib/arena-time');
const { createNotification } = require('../lib/notifications');

const day = 86400000;
const offset = (date, days) => new Date(+date + day * days);
const iso = date => date.toISOString().slice(0, 10);
const label = slot => iso(slot.date) + ' ' + slot.startTime + '–' + slot.endTime;
const overlaps = (a, b) => a.startTime < b.endTime && b.startTime < a.endTime;
const at = ({ date, startTime, endTime }) => ({ date: new Date(date), startTime, endTime });

function expand(body) {
  const first = new Date(body.date), last = new Date(body.repeatUntil || body.date);
  if (last < first || last - first >= 366 * day) throw fail('Choose a range of 1 to 366 days.', 400);
  const slots = [];
  for (let date = first; date <= last; date = offset(date, 1)) {
    if (!body.weekdays || body.weekdays.includes(date.getUTCDay())) slots.push(at({ ...body, date }));
  }
  if (!slots.length) throw fail('No selected weekdays in this range.', 400);
  return slots;
}

// Serialize all publishers for the same venue before checking existing sessions.
async function lock(tx, venueId) {
  try {
    return await tx.venue.update({ where: { id: venueId }, data: { updatedAt: new Date() }, include: { sport: true } });
  } catch (e) {
    if (e.code === 'P2025') throw fail('Venue not found', 404);
    throw e;
  }
}

async function check(tx, venue, slots) {
  const existing = await tx.bookingSlot.findMany({
    where: { venueId: venue.id, date: { in: slots.map(s => s.date) } }
  });
  for (const slot of slots) {
    if (startsAt(slot) <= new Date()) throw fail(label(slot) + ' PKT is in the past. Choose a future time.', 400);
    if (existing.some(s => +s.date === +slot.date && overlaps(s, slot)))
      throw fail(label(slot) + ' overlaps an existing session.');
    try { await assertVenueAvailable(tx, venue, slot); }
    catch (e) { if (e.status) throw fail(label(slot) + ' · ' + e.message, e.status); throw e; }
    existing.push(slot);
  }
}

async function publish(tx, venue, slots) {
  await check(tx, venue, slots);
  const data = slots.map(slot => ({ ...slot, venueId: venue.id }));
  if (data.length === 1) return tx.bookingSlot.create({ data: data[0] });
  await tx.bookingSlot.createMany({ data });
  return data[0];
}

exports.publish = async (req, res) => {
  const slots = expand(req.body);
  const data = await transaction(async tx => publish(tx, await lock(tx, req.body.venueId), slots), { timeout: 30000 });
  res.status(201).json({ success: true, data, count: slots.length });
};

exports.request = async (req, res) => {
  const slot = at(req.body), { venueId } = req.body, userId = req.user.id;
  const venue = await transaction(async tx => {
    const venue = await lock(tx, venueId);
    await check(tx, venue, [slot]);
    const data = { ...slot, userId, venueId };
    const pending = await tx.sessionRequest.findFirst({ where: { ...data, status: 'PENDING' } });
    if (pending) throw fail('This request is already awaiting review.');
    await tx.sessionRequest.create({ data });
    return venue;
  });
  const admins = await db.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
  await Promise.all(admins.map(a => createNotification(a.id, 'Custom session requested',
    venue.name + ' · ' + label(slot) + ' PKT. Review in Manage sessions.', 'SESSION')));
  res.status(201).json({ success: true });
};

exports.mine = async (req, res) => {
  const data = await db.sessionRequest.findMany({
    where: { userId: req.user.id, date: { gte: today() } },
    orderBy: { date: 'asc' }
  });
  res.json({ success: true, data });
};

exports.decide = async (req, res) => {
  const id = Number(req.params.id), { approve } = req.body;
  if (!Number.isSafeInteger(id) || id < 1) throw fail('Invalid request', 400);
  const request = await transaction(async tx => {
    const changed = await tx.sessionRequest.updateMany({ where: { id, status: 'PENDING' },
      data: { status: approve ? 'APPROVED' : 'DECLINED', reviewedBy: req.user.id } });
    if (!changed.count) throw fail('This request has already been handled.');
    const row = await tx.sessionRequest.findUnique({ where: { id }, include: { venue: true } });
    if (approve) await publish(tx, await lock(tx, row.venueId), [{ ...at(row), reservedForId: row.userId }]);
    return row;
  });
  await createNotification(request.userId, approve ? 'Custom session approved' : 'Custom session declined',
    request.venue.name + ' · ' + label(request) + ' PKT.' + (approve ? ' Select this date under Book a court to book and pay.' : ' Please choose another time.'), 'SESSION');
  res.json({ success: true });
};

const today = () => new Date(iso(new Date(Date.now() + 5 * 3600000)));
// Offer the next Monday on Sunday, then keep the prompt available through Saturday.
function targetWeek() {
  const date = today();
  return offset(date, 1 - date.getUTCDay());
}

exports.overview = async (req, res) => {
  const week = targetWeek();
  const scope = req.query.venueId ? { venueId: Number(req.query.venueId) } : {};
  if (scope.venueId !== undefined && !Number.isSafeInteger(scope.venueId)) throw fail('Invalid venue', 400);
  const [requests, decisions, slots] = await Promise.all([
    db.sessionRequest.findMany({ where: { ...scope, status: 'PENDING', date: { gte: today() } },
      include: { user: { select: { name: true } }, venue: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }] }),
    db.scheduleDecision.findMany({ where: { ...scope, week } }),
    db.bookingSlot.findMany({ where: { ...scope, date: { gte: offset(week, -7), lt: offset(week, 7) },
      venue: { isActive: true, sport: { isActive: true } } },
      include: { venue: { select: { name: true } } }, orderBy: [{ date: 'asc' }, { startTime: 'asc' }] })
  ]);
  const done = new Set(decisions.map(d => d.venueId));
  const groups = new Map();
  for (const s of slots) {
    if (s.date >= week || s.reservedForId || done.has(s.venueId)) continue;
    const next = { ...at(s), date: offset(s.date, 7) };
    if (startsAt(next) <= new Date() || slots.some(t => t.venueId === s.venueId && +t.date === +next.date && overlaps(t, next))) continue;
    if (!groups.has(s.venueId)) groups.set(s.venueId, { venueId: s.venueId, name: s.venue.name, week: iso(week), sessions: [] });
    groups.get(s.venueId).sessions.push({ ...next, date: iso(next.date) });
  }
  res.json({ success: true, data: { requests, renewals: [...groups.values()] } });
};

exports.renew = async (req, res) => {
  const { venueId, sessions } = req.body, week = targetWeek();
  if (req.body.week !== iso(week)) throw fail('The week changed. Refresh the schedule.');
  const slots = sessions.map(at);
  if (slots.some(s => s.date < week || s.date >= offset(week, 7))) throw fail('Choose dates within the suggested week.', 400);
  await transaction(async tx => {
    const venue = await lock(tx, venueId);
    if (await tx.scheduleDecision.findUnique({ where: { venueId_week: { venueId, week } } }))
      throw fail('Another manager already handled this week.');
    if (slots.length) await publish(tx, venue, slots);
    await tx.scheduleDecision.create({ data: { venueId, week, adminId: req.user.id } });
  }, { timeout: 30000 });
  res.json({ success: true, count: slots.length });
};
