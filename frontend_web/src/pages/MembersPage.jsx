import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { PageHeading, StatusBadge } from '../components/ArenaUI';
import useLiveRefresh from '../services/useLiveRefresh';
import { money } from '../utils/arena';

function stateOf(change) {
  const p = change.payment;
  if (!p) return 'Free';
  if (p.status !== 'PENDING') return p.status;
  return p.proofId ? 'Awaiting review' : p.rejectedAt ? 'Receipt rejected' : 'Awaiting payment';
}

export default function MembersPage() {
  const [cards, setCards] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [error, setError] = useState(false);
  const version = useRef(0);
  const load = useCallback(async () => {
    const request = ++version.current;
    try {
      const r = await api.get('/membership');
      if (request === version.current) { setCards(r.data.data); setError(false); }
    } catch { if (request === version.current) setError(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh('payments', load);
  useLiveRefresh('membership', load);
  const rows = cards?.filter(card =>
    [card.user.name, card.user.email, card.cardNumber, card.tier, ...card.history.map(h => h.tier)]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()) &&
    (filter === 'All' || card.status === filter || card.history.some(h => stateOf(h) === filter)));
  return <>
    <PageHeading eyebrow="Administration" title="Memberships" description="Check current access and review purchases, upgrades and renewals."
      actions={<button className="btn btn-secondary" onClick={load}>Refresh</button>} />
    <section className="card">
      <div className="toolbar">
        <input className="form-input" aria-label="Search memberships" placeholder="Name, email, card or tier" value={query} onChange={e => setQuery(e.target.value)} />
        <select className="form-select" aria-label="Filter memberships" value={filter} onChange={e => setFilter(e.target.value)}>
          {['All', 'Awaiting review', 'Awaiting payment', 'Receipt rejected', 'PAID', 'ACTIVE', 'EXPIRED', 'INACTIVE'].map(f => <option key={f}>{f}</option>)}
        </select>
      </div>
      {error ? <p role="alert">Unable to load memberships. Please refresh.</p> : !rows ? <p>Loading…</p> :
        !rows.length ? <p>No matching memberships.</p> :
        <div className="table-wrapper"><table>
          <thead><tr><th>Customer</th><th>Current membership</th><th>Requests and payments</th></tr></thead>
          <tbody>{rows.map(card => <tr key={card.id}>
            <td><strong>{card.user.name}</strong><p>{card.user.email}</p><small>{card.cardNumber}</small></td>
            <td>{card.isActive && <strong>{card.tier} </strong>}<StatusBadge status={card.status} />
              {card.endDate && <p>Ends {new Date(card.endDate).toLocaleDateString()}</p>}</td>
            <td>{card.history.map(h => <div key={h.id} style={{ paddingBlock: 6 }}>
              <strong>{h.tier}</strong> · {h.kind} · {new Date(h.createdAt).toLocaleDateString()}
              <p>{stateOf(h)} {h.payment && <>· {money(h.payment.amount)} <Link className="btn btn-secondary btn-sm" to={`/payments?paymentId=${h.payment.id}`}>{h.payment.proofId && h.payment.status === 'PENDING' ? 'Review transfer' : 'Open payment'} #{h.payment.id}</Link></>}</p>
            </div>)}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
  </>;
}
