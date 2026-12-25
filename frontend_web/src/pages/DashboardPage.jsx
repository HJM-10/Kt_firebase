import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarCheck, Clock3, Plus, RefreshCw, ScanLine, Wallet, ChevronLeft, ChevronRight } from 'lucide-react';
import api from '../api/axios';
import useAuthStore from '../store/authStore';
import useLiveRefresh from '../services/useLiveRefresh';
import CustomerDashboard from './CustomerDashboard';
import { ErrorPanel, PageHeading, PanelHeading, StatCard, StatusBadge } from '../components/ArenaUI';
import { arenaDay, validDay, money } from '../utils/arena';
import { overviewLists } from '../utils/overview';
import './overview.css';
import CourtTimeline from '../components/CourtTimeline';
function AdminDashboard() {
  const [date, setDate] = useState(arenaDay());
  const [data, setData] = useState(null), [receipts, setReceipts] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true), [venueFilter, setVenueFilter] = useState('');
  const version = useRef(0);
  const load = useCallback(async () => {
    if (!validDay(date)) return;
    const request = ++version.current;
    setLoading(true);
    try {
      const [desk, revenue] = await Promise.all([api.get('/reports/arena-desk', { params: { date } }), api.get('/reports/revenue', { params: { from: date, to: date } })]);
      if (request !== version.current) return;
      setData(desk.data.data); setReceipts(revenue.data.data); setError('');
    } catch (e) { if (request === version.current) setError(e.response?.data?.message || 'The desk could not refresh. Please retry.'); }
    finally { if (request === version.current) setLoading(false); }
  }, [date]);
  useEffect(() => {
    const initial = setTimeout(load, 0);
    const timer = setInterval(load, 60000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [load]);
  useLiveRefresh('reports', load);
  const ready = data?.date === date;
  const bookings = ready ? data.bookings : [];
  const { pending, upcoming } = overviewLists(bookings, venueFilter);
  const venues = ready ? data.venues.filter(v => !venueFilter || String(v.id) === venueFilter) : [];
  const shiftDay = direction => { const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + direction); setDate(next.toISOString().slice(0, 10)); };
  return <div className="arena-dashboard">
    <PageHeading title="Overview" actions={<><Link className="btn btn-secondary" to="/scan"><ScanLine size={17} />Check entry pass</Link><Link className="btn btn-primary" to={`/bookings?walkIn=1&date=${date}`}><Plus size={17} />Add walk-in</Link></>} />
    {error && <ErrorPanel message={ready ? `${error} Showing the last successful update.` : error} onRetry={load} />}
    {!ready ? <div className="loader-wrap" role="status">{loading ? 'Loading your arena…' : 'Choose a valid date and retry.'}</div> : <>
      <div className="stats-grid overview-stats"><StatCard icon={CalendarCheck} value={data.summary.bookings} label={date === arenaDay() ? 'Bookings today' : 'Bookings on this day'} /><StatCard icon={Wallet} value={money(receipts?.grossRevenue)} label="Gross receipts" note="Before completed refunds" /><StatCard icon={Clock3} value={data.summary.pendingBookings} label="Awaiting payment" tone="brass" /></div>
      <div className={pending.length ? 'arena-overview desk-layout' : 'arena-overview'}>
        <div className="desk-main">
          <section className="card"><PanelHeading title={date === arenaDay() ? "Today's schedule" : "Schedule"}><Link to={`/reserve?date=${date}`}>Manage sessions<ArrowUpRight size={14} /></Link></PanelHeading><div className="toolbar"><div className="toolbar-actions"><button className="icon-button" aria-label="Previous day" onClick={() => shiftDay(-1)} disabled={!validDay(date)}><ChevronLeft size={18} /></button><label className="sr-only" htmlFor="desk-date">Schedule date</label><input id="desk-date" type="date" className="form-input" value={date} onInput={e => { if (validDay(e.target.value)) setDate(e.target.value); }} /><button className="icon-button" aria-label="Next day" onClick={() => shiftDay(1)} disabled={!validDay(date)}><ChevronRight size={18} /></button><button className="btn btn-secondary btn-sm" onClick={() => setDate(arenaDay())}>Today</button></div><span className="toolbar-spacer" /><select className="form-select" aria-label="Filter schedule by venue" value={venueFilter} onChange={e => setVenueFilter(e.target.value)}><option value="">All venues</option>{data?.venues.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select><button className="icon-button" aria-label="Refresh overview" onClick={load} disabled={loading}><RefreshCw size={17} className={loading ? 'refreshing' : ''} /></button></div><CourtTimeline maxRows={3} key={date + venueFilter} venues={venues} date={date} /></section>
          {upcoming.length > 0 && <details className="card overview-upcoming" key={date + venueFilter}>
            <summary>Upcoming bookings <span>{upcoming.length}</span></summary>
            <div className="table-wrapper"><table>
              <thead><tr><th>Time</th><th>Customer</th><th>Venue</th><th>Amount</th><th>Status</th></tr></thead>
              <tbody>{upcoming.slice(0, 4).map(b => <tr key={b.id}>
                <td>{b.slot.startTime}–{b.slot.endTime}</td>
                <td><Link to={`/bookings?date=${date}&booking=${b.id}`}>{b.user?.name}</Link></td>
                <td>{b.slot.venue.name}</td><td>{money(b.finalPrice)}</td><td><StatusBadge status={b.status} /></td>
              </tr>)}</tbody>
            </table></div>
            <Link className="text-button" to={`/bookings?date=${date}`}>All bookings for this day <ArrowUpRight size={14} /></Link>
          </details>}
        </div>
        {pending.length > 0 && <aside className="card overview-queue">
          <PanelHeading title="Attention queue"><Clock3 size={17} /></PanelHeading>
          {pending.slice(0, 4).map(b => <Link key={b.id} className="overview-payment"
            to={b.payment?.id ? '/payments?paymentId=' + b.payment.id : '/payments?bookingId=' + b.id}>
            <strong>{b.user?.name}</strong><span>{money(b.finalPrice)}</span>
            <small>{b.slot.venue.name} · {b.slot.startTime}</small>
            <small className={b.payment?.proofId ? 'receipt-ready' : ''}>
              {b.payment?.proofId ? 'Receipt awaiting review' : 'Awaiting payment'} <ArrowUpRight size={14} />
            </small>
          </Link>)}
          <Link className="btn btn-secondary btn-full mt-16" to="/payments">Open payment desk</Link>
        </aside>}
      </div>
      <p className="section-note">Updated {new Date(data.generatedAt).toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit' })} PKT</p>
    </>}
  </div>;
}
export default function DashboardPage() {
  const admin = useAuthStore(s => s.user?.role === 'ADMIN');
  return admin ? <AdminDashboard /> : <CustomerDashboard />;
}
