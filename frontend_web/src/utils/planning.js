export function addDays(day, count) {
  return new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
}

export function through(day, mode, custom) {
  if (!day || mode === 'once') return day;
  if (mode === 'custom') return custom;
  if (mode === 'week') return addDays(day, 6);
  const start = new Date(day);
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate()));
  if (next.getUTCDate() !== start.getUTCDate()) next.setUTCDate(1);
  return addDays(next.toISOString().slice(0, 10), -1);
}

export function durations(sport) {
  if (/football|soccer|padel/i.test(sport)) return [60, 90];
  if (/cricket/i.test(sport)) return [60, 120];
  return [30, 60];
}

export function endAfter(start, duration) {
  const [h, m] = start.split(':').map(Number);
  const end = h * 60 + m + duration;
  return !start || end >= 1440 ? '' : new Date(end * 60000).toISOString().slice(11, 16);
}
