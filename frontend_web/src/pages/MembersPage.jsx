import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronLeft, ChevronRight, RefreshCw, Search, UserPlus, Users, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import useLiveRefresh from '../services/useLiveRefresh';
import useDialogFocus from '../services/useDialogFocus';
import { money } from '../utils/arena';
import './members.css';

const label = text => text[0] + text.slice(1).toLowerCase();
const date = value => new Date(value).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric' });
const pending = card => card?.history.find(h => h.status === 'PENDING' && h.payment?.status === 'PENDING');
const paymentLabel = p => p.status !== 'PENDING' ? label(p.status) : p.proofId ? 'Review receipt' : p.rejectedAt ? 'Receipt rejected' : 'Awaiting payment';
const expiry = card => card.endDate ? date(card.endDate) : card.isActive || card.suspendedAt ? 'No expiry' : '—';

function Identity({ card }) {
  return <span className="member-identity">
    <span className="member-avatar" aria-hidden="true">{card.user.name.trim().split(/\s+/).slice(0, 2).map(n => n[0]).join('').toUpperCase()}</span>
    <span><strong>{card.user.name}</strong><small>{card.memberId}</small></span>
  </span>;
}

function Access({ card }) {
  const status = card.status === 'INACTIVE' && pending(card) ? 'PENDING' : card.status;
  return <span className="member-access" data-state={status}>{label(status)}</span>;
}

function MemberPanel({ card, prices, close, reload }) {
  const [action, setAction] = useState(card ? '' : 'plan');
  const [tier, setTier] = useState(card?.isActive ? card.tier === 'BASIC' ? 'SILVER' : card.tier : 'BASIC');
  const [email, setEmail] = useState(card?.user.email || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useDialogFocus(true, close, busy);
  const request = pending(card);
  const suspended = card?.status === 'SUSPENDED';
  const options = Object.keys(prices).filter(t => !card?.isActive || (t !== 'BASIC' && prices[t] >= prices[card.tier]));
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'plan') {
        const result = await api.post('/membership/manage', { tier, email, membershipId: card?.id });
        toast.success(result.data.data.amount ? 'Payment requested from customer' : 'Basic membership activated');
      } else {
        await api.patch('/membership/' + card.id + '/access', { suspend: !suspended });
        toast.success(suspended ? 'Suspension removed' : 'Membership suspended');
      }
      close();
      await reload();
    } catch (err) { setError(err.response?.data?.message || 'Unable to save. Try again.'); }
    finally { setBusy(false); }
  }
  return createPortal(<div className="member-shade" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close(); }}>
    <aside className="member-panel" role="dialog" aria-modal="true" aria-label={card ? 'Member details' : 'Add member'} ref={ref}>
      <header><h2>{card ? 'Member details' : 'Add member'}</h2>
        <button className="icon-button" aria-label="Close" disabled={busy} onClick={close}><X size={19} /></button></header>
      {card && <>
        <div className="member-pass">
          <Identity card={card} />
          <div><strong>{card.status === 'INACTIVE' ? 'No active plan' : label(card.tier)}</strong><Access card={card} /></div>
        </div>
        <p>{card.user.email}</p>
        <div className="member-dates"><span>Joined<strong>{date(card.createdAt)}</strong></span><span>Expiry<strong>{expiry(card)}</strong></span></div>
        {request && <Link className="member-request" to={'/payments?paymentId=' + request.payment.id}>
          <span>{label(request.tier)} · {money(request.payment.amount)}<strong>{paymentLabel(request.payment)}</strong></span><ArrowUpRight size={18} /></Link>}
        {!request && !action && card.status !== 'DISABLED' && <div className="member-actions">
          {!suspended && <button className="btn btn-primary" onClick={() => setAction('plan')}>
            {!card.isActive ? 'Choose plan' : card.tier === 'GOLD' ? 'Renew Gold' : card.tier === 'BASIC' ? 'Upgrade' : 'Renew or upgrade'}
          </button>}
          {(suspended || card.isActive) && <button className="btn btn-secondary" onClick={() => setAction('access')}>{suspended ? 'Reinstate' : 'Suspend'}</button>}
        </div>}
        {card.status === 'DISABLED' && <p>Customer account disabled. Review access in Customers &amp; staff.</p>}
      </>}
      {action && <form onSubmit={submit}>
        {action === 'plan' ? <>
          {!card && <label>Registered customer email<input className="form-input" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" /></label>}
          <label>Membership plan<select value={tier} className="form-select" onChange={e => setTier(e.target.value)}>
            {options.map(t => <option key={t} value={t}>{label(t)} · {prices[t] ? money(prices[t]) + ' / year' : 'Free'}</option>)}
          </select></label>
          <p>{!prices[tier] ? 'Basic benefits start immediately and never expire.' :
            (card?.isActive && tier === card.tier ? 'Renewal adds one year to the current expiry.' : 'A new year starts when payment is confirmed.') + ' The customer has 30 minutes to submit payment.'}</p>
        </> : <p>{suspended ? 'Remove the suspension? Benefits resume only if the term is still valid.' : 'Suspend membership benefits immediately? Existing bookings and the expiry date stay unchanged.'}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="member-actions">
          <button disabled={busy} className="btn btn-primary">{busy ? 'Saving…' : action === 'access' ? suspended ? 'Confirm reinstatement' : 'Confirm suspension' : prices[tier] ? 'Request payment' : 'Activate Basic'}</button>
          <button type="button" disabled={busy} className="btn btn-secondary" onClick={() => { setError(''); if (card) setAction(''); else close(); }}>Cancel</button>
        </div>
      </form>}
      {card && !action && <section><h3>Activity</h3>
        {card.history.length === 0 && <p>No activity recorded.</p>}
        {card.history.map(h => <div className="member-event" key={h.id}>
          <span><strong>{label(h.kind)} · {label(h.tier)}</strong><small>{date(h.createdAt)}{h.adminId ? ' · Staff' : ''}</small></span>
          {h.payment && <Link to={'/payments?paymentId=' + h.payment.id}>{paymentLabel(h.payment)} ↗</Link>}
        </div>)}
      </section>}
    </aside>
  </div>, document.body);
}

export default function MembersPage() {
  const [data, setData] = useState(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All');
  const [tier, setTier] = useState('');
  const [page, setPage] = useState(1);
  const [panel, setPanel] = useState(null);
  const [error, setError] = useState(false);
  const version = useRef(0);
  const load = useCallback(async () => {
    const id = ++version.current;
    try {
      const r = await api.get('/membership');
      if (id === version.current) { setData(r.data); setError(false); }
    } catch { if (id === version.current) setError(true); }
  }, []);
  useEffect(() => {
    const initial = setTimeout(load, 0);
    const timer = setInterval(load, 60000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [load]);
  useLiveRefresh('membership', load);
  useLiveRefresh('payments', load);
  useLiveRefresh('users', load);
  const all = data?.data || [];
  const term = query.trim().toLowerCase();
  const matches = all.filter(c => (!tier || (c.status === 'INACTIVE' ? pending(c)?.tier : c.tier) === tier) &&
    [c.memberId, c.cardNumber, c.user.name, c.user.email].some(v => v?.toLowerCase().includes(term)));
  const filters = { All: () => true, Active: c => c.isActive, Pending: c => !!pending(c), Suspended: c => c.status === 'SUSPENDED',
    Expired: c => c.status === 'EXPIRED', Inactive: c => c.status === 'DISABLED' || (c.status === 'INACTIVE' && !pending(c)) };
  const rows = matches.filter(filters[status]);
  const pages = Math.max(1, Math.ceil(rows.length / 8));
  const current = Math.min(pages, page);
  const card = all.find(c => c.id === panel);
  return <div className="members-page">
    <header><div><h1>Members</h1><p>{data ? all.filter(c => c.isActive).length + ' active · ' + all.length + ' total' : 'Membership directory'}</p></div>
      <button className="btn btn-primary" disabled={!data || error} onClick={() => setPanel('add')}><UserPlus size={17} />Add member</button></header>
    <section className="member-directory">
      <div className="member-tools">
        <label><Search size={18} /><input aria-label="Search members" placeholder="Name, email or member ID" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} /></label>
        <select aria-label="Filter by tier" className="form-select" value={tier} onChange={e => { setTier(e.target.value); setPage(1); }}>
          <option value="">All tiers</option>{Object.keys(data?.prices || {}).map(t => <option key={t} value={t}>{label(t)}</option>)}
        </select>
        <button className="icon-button" aria-label="Refresh members" onClick={load}><RefreshCw size={17} /></button>
      </div>
      <div className="member-filters">{Object.entries(filters).map(([key, fn]) => <button key={key} aria-pressed={key === status} onClick={() => { setPage(1); setStatus(key); }}>
        {key} <span>{matches.filter(fn).length}</span></button>)}</div>
      {error ? <p className="member-empty" role="alert">Could not refresh memberships. <button className="text-button" onClick={load}>Retry</button></p>
        : !data ? <p className="member-empty" role="status">Loading members…</p>
        : !rows.length ? <div className="member-empty"><Users size={32} /><h3>{all.length ? 'No matching members' : 'No memberships yet'}</h3>
          {all.length ? <button className="text-button" onClick={() => { setQuery(''); setTier(''); setStatus('All'); setPage(1); }}>Clear filters</button> : <p>Add a registered customer to get started.</p>}</div> :
        <>
          <div className="member-row member-columns"><span>Member</span><span>Tier</span><span>Status</span><span>Expiry</span><span /></div>
          {rows.slice((current - 1) * 8, current * 8).map(c => <button className="member-row" key={c.id} onClick={() => setPanel(c.id)}>
            <Identity card={c} />
            <span className="member-tier" data-tier={c.tier}>{c.status === 'INACTIVE' ? '—' : label(c.tier)}</span>
            <span><Access card={c} />{pending(c) && <small>{label(pending(c).tier)} · {paymentLabel(pending(c).payment)}</small>}</span>
            <span className="member-expiry">{expiry(c)}</span><ChevronRight size={17} />
          </button>)}
          <footer><span>{(current - 1) * 8 + 1}–{Math.min(current * 8, rows.length)} of {rows.length}</span>
            <button className="icon-button" disabled={current === 1} aria-label="Previous page" onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></button>
            <button className="icon-button" disabled={current === pages} aria-label="Next page" onClick={() => setPage(current + 1)}><ChevronRight size={16} /></button>
          </footer>
        </>}
    </section>
    {!error && panel && (panel === 'add' || card) && <MemberPanel key={panel} card={card} prices={data.prices} close={() => setPanel(null)} reload={load} />}
  </div>;
}
