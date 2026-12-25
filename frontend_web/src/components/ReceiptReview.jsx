import { useEffect, useState } from 'react';
import api from '../api/axios';
import useDialogFocus from '../services/useDialogFocus';
import { money } from '../utils/arena';

export default function ReceiptReview({ payment, act, busy, close }) {
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  const [verified, setVerified] = useState(false);
  const ref = useDialogFocus(true, close, busy);
  const { id, proofId } = payment;
  useEffect(() => {
    let live = true, url;
    api.get(`/payments/${id}/proof/${proofId}`, { responseType: 'blob' })
      .then(r => { if (live) { url = URL.createObjectURL(r.data); setImage(url); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id, proofId]);
  async function decide(accept) {
    const saved = await act(() => accept
      ? api.post('/payments/confirm', { paymentId: id, verifiedProofId: proofId })
      : api.post(`/payments/${id}/reject`, { proofId }),
    accept ? 'Transfer confirmed' : 'Correction requested');
    if (saved) close();
  }
  return <div className="modal-overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="Review transfer" ref={ref}>
    <h2>PAY-{id} · {money(payment.amount)}</h2>
    <p>{payment.user?.name} · {payment.purpose}</p>
    {failed ? <p>Could not load receipt.</p> : !image ? <p>Loading receipt…</p> :
      <a href={image} target="_blank" rel="noreferrer"><img src={image} alt="Open full transfer receipt" style={{ width: '100%', maxHeight: '44vh', objectFit: 'contain' }} /></a>}
    {payment.status === 'PENDING' && image && <>
      <label><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} /> I verified this deposit in the bank account and matched its reference and amount.</label>
      <div className="mt-16">
        <button className="btn btn-primary" disabled={busy || !verified} onClick={() => decide(true)}>Confirm payment</button>
        <button className="btn btn-secondary" disabled={busy || verified} onClick={() => decide(false)}>Reject and request new receipt</button>
      </div>
    </>}
    <button className="btn" disabled={busy} onClick={close}>Close</button>
  </div></div>;
}
