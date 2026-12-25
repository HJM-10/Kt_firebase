import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import useDialogFocus from '../services/useDialogFocus';
import useLiveRefresh from '../services/useLiveRefresh';
import { arenaDay, sessionStart, money } from '../utils/arena';
import { addDays, durations, endAfter, through } from '../utils/planning';

const days = [1, 2, 3, 4, 5, 6, 0];
const short = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 };
const errorText = e => e.response?.data?.message || 'Could not save. Please retry.';

function Times({ period, change }) {
  return <div className="grid-2">{['startTime', 'endTime'].map(key =>
    <label key={key}>{key === 'startTime' ? 'Starts' : 'Ends'}
      <input className="form-input" required type="time" value={period[key]} onChange={e => change(key, e.target.value)} />
    </label>)}</div>;
}

export function SessionEditor({ venues, initialVenue, initialDate, close, saved, customer = false }) {
  const [id, setId] = useState(initialVenue);
  const venue = venues.find(v => String(v.id) === String(id));
  const [date, setDate] = useState(() => {
    const day = initialDate >= arenaDay() ? initialDate : arenaDay();
    return sessionStart({ date: day, startTime: '17:00' }) > new Date() ? day : addDays(day, 1);
  });
  const [times, setTimes] = useState({ startTime: '17:00', endTime: '18:00' });
  const [duration, setDuration] = useState(60);
  const [mode, setMode] = useState('once');
  const [until, setUntil] = useState('');
  const [weekdays, setDays] = useState(days);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useDialogFocus(true, close, busy);
  const last = through(date, mode, until);
  const selected = [];
  for (let d = date, i = 0; d && d <= last && i < 366; i++, d = addDays(d, 1)) {
    if (mode === 'once' || weekdays.includes(new Date(d).getUTCDay())) selected.push(d);
  }
  function change(key, value) {
    if (key === 'endTime') setDuration(null);
    setTimes({ ...times, [key]: value, ...(key === 'startTime' && duration ? { endTime: endAfter(value, duration) } : {}) });
  }
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (!selected.length || times.endTime <= times.startTime) return setError('Select at least one day and an end time after the start.');
    if (sessionStart({ date: selected[0], ...times }) <= new Date()) return setError('Choose a future start in Pakistan time.');
    setBusy(true);
    setError('');
    try {
      const result = await api.post(customer ? '/bookings/requests' : '/bookings/slots', {
        venueId: Number(id), date, ...times, ...(mode === 'once' ? {} : { repeatUntil: last, weekdays })
      });
      toast.success(customer ? 'Request sent to management' : result.data.count + ' session(s) published');
      saved(selected[0], String(id));
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  const title = customer ? 'Request a custom session' : 'Publish sessions';
  return <div className="modal-overlay"><form className="modal modal-form" style={{ maxHeight: '90dvh', overflowY: 'auto' }}
    role="dialog" aria-label={title} aria-modal="true" ref={ref} onSubmit={submit}>
    <div className="panel-heading"><h2>{title}</h2><button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>Cancel</button></div>
    {customer ? <strong>{venue?.name}</strong> : <label>Venue<select className="form-select" required value={id} onChange={e => setId(e.target.value)}>
      <option value="">Choose a venue</option>{venues.filter(v => v.isActive).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
    </select></label>}
    <label>First date · Pakistan time<input className="form-input" required type="date" min={arenaDay()} value={date} onChange={e => setDate(e.target.value)} /></label>
    {venue && <><p>{venue.sport?.name} · {venue.openingTime} – {venue.closingTime} · {money(venue.pricePerSlot)} per session</p>
      <div style={row}>{[...durations(venue.sport?.name), null].map(n => <button key={n || 'custom'} type="button"
        aria-pressed={duration === n} className={'btn btn-sm ' + (duration === n ? 'btn-primary' : 'btn-secondary')}
        onClick={() => { setDuration(n); if (n) setTimes({ ...times, endTime: endAfter(times.startTime, n) }); }}>{n ? n + ' min' : 'Custom'}</button>)}</div></>}
    <Times period={times} change={change} />
    {customer ? <p>Choose a free time. Once approved, return to this date to book and pay.</p> : <>
      <label>Repeat<select className="form-select" value={mode} onChange={e => setMode(e.target.value)}>
        <option value="once">Once</option><option value="week">One week</option><option value="month">One month</option><option value="custom">Custom date range</option>
      </select></label>
      {mode !== 'once' && <>
        {mode === 'custom' && <label>Through<input className="form-input" type="date" required min={date} max={date && addDays(date, 365)} value={until} onChange={e => setUntil(e.target.value)} /></label>}
        <div style={row}>{days.map(d => <button type="button" key={d} aria-pressed={weekdays.includes(d)}
          className={'btn btn-sm ' + (weekdays.includes(d) ? 'btn-primary' : 'btn-secondary')}
          onClick={() => setDays(weekdays.includes(d) ? weekdays.filter(x => x !== d) : [...weekdays, d])}>{short[d]}</button>)}</div>
        <p>{selected.length} sessions · through {last || 'your end date'}. A conflict stops the entire batch.</p>
      </>}
    </>}
    {error && <p role="alert">{error}</p>}
    <button className="btn btn-primary" disabled={busy || !venue || !selected.length}>{busy ? 'Saving…' : customer ? 'Send request' : 'Publish sessions'}</button>
  </form></div>;
}

export function CustomRequest({ venueId, venues, date, setDate }) {
  const [open, setOpen] = useState(false);
  const [requests, setRequests] = useState([]);
  const load = () => api.get('/bookings/requests').then(r => setRequests(r.data.data)).catch(() => toast.error('Could not load session requests.'));
  useEffect(() => { void load(); }, []);
  useLiveRefresh('bookings', load);
  return <div className="mb-16">
    <button className="btn btn-secondary" onClick={() => setOpen(true)}>Request a custom session</button>
    {requests.filter(r => String(r.venueId) === venueId).map(r => <div key={r.id} style={row}>
      <button className="text-button" onClick={() => setDate(r.date.slice(0, 10))}>{r.date.slice(0, 10)} · {r.startTime} – {r.endTime}</button>
      <span>{r.status}</span></div>)}
    {open && <SessionEditor customer initialVenue={venueId} venues={venues} initialDate={date} close={() => setOpen(false)}
      saved={day => { setDate(day); setOpen(false); load(); }} />}
  </div>;
}

function Renewal({ group, act, busy }) {
  const [editing, setEditing] = useState(false);
  const [sessions, setSessions] = useState(group.sessions);
  const submit = list => act('/bookings/renew', { venueId: group.venueId, week: group.week, sessions: list }, list.length ? 'Schedule published' : 'Week skipped');
  return <section className="card mb-16">
    <h3>Repeat last week at {group.name}?</h3>
    <p>{group.sessions.length} open times to copy for the week of {group.week} · PKT. Existing sessions stay in place.</p>
    {editing && sessions.map((s, i) => <div style={row} key={s.date + i}>
      <strong>{short[new Date(s.date).getUTCDay()]} {s.date}</strong>
      <Times period={s} change={(key, value) => setSessions(sessions.map((v, j) => i === j ? { ...v, [key]: value } : v))} />
      <button className="text-button" disabled={busy} onClick={() => setSessions(sessions.filter((_, j) => i !== j))}>Remove</button>
    </div>)}
    <div style={{ ...row, marginTop: 12 }}>
      <button className="btn btn-primary" disabled={busy || !sessions.length} onClick={() => submit(sessions)}>{editing ? 'Publish changes' : 'Repeat week'}</button>
      <button className="btn btn-secondary" disabled={busy} onClick={() => { setSessions(group.sessions); setEditing(!editing); }}>{editing ? 'Reset' : 'Edit and repeat'}</button>
      <button className="text-button" disabled={busy} onClick={() => submit([])}>Skip week</button>
    </div>
  </section>;
}

export function PlanningInbox({ venueId, refresh }) {
  const [data, setData] = useState({ requests: [], renewals: [] });
  const [busy, setBusy] = useState(false);
  const load = () => api.get('/bookings/planning').then(r => setData(r.data.data)).catch(() => toast.error('Could not load session requests and renewals.'));
  useEffect(() => { void load(); }, []);
  useLiveRefresh('bookings', load);
  async function act(url, body, message) {
    if (busy) return;
    setBusy(true);
    try { await api.post(url, body); toast.success(message); await load(); refresh(); }
    catch (e) { toast.error(errorText(e)); }
    finally { setBusy(false); }
  }
  const visible = item => !venueId || String(item.venueId) === venueId;
  return <>
    {data.requests.filter(visible).map(r => <section className="card mb-16" key={r.id}>
      <h3>{r.user.name} requested {r.venue.name}</h3>
      <p>{r.date.slice(0, 10)} · {r.startTime} – {r.endTime} PKT</p>
      <div style={row}>{[true, false].map(approve => <button key={String(approve)} className={'btn ' + (approve ? 'btn-primary' : 'btn-secondary')}
        disabled={busy} onClick={() => act('/bookings/requests/' + r.id, { approve }, approve ? 'Session approved' : 'Request declined')}>{approve ? 'Approve' : 'Decline'}</button>)}</div>
    </section>)}
    {data.renewals.filter(visible).map(g => <Renewal key={g.venueId + JSON.stringify(g.sessions)} group={g} act={act} busy={busy} />)}
  </>;
}
