import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import useDialogFocus from '../services/useDialogFocus';
import { money } from '../utils/arena';

export default function PaymentModal(props) {
  return props.isOpen ? <Transfer key={props.paymentId} {...props} /> : null;
}

function Transfer({ onClose, onSuccess, paymentId, amount, choice, expiresAt, booking }) {
  const [start, setStart] = useState(!choice);
  const [details, setDetails] = useState(null);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const ref = useDialogFocus(true, onClose, busy);
  useEffect(() => {
    if (!start) return;
    let live = true;
    api.post('/payments/checkout', { paymentId })
      .then(r => { if (live) setDetails(r.data.data); })
      .catch(e => { if (live) setError(e.response?.data?.message || 'Cannot load bank details.'); });
    return () => { live = false; };
  }, [start, paymentId]);

  async function upload() {
    if (!file || busy) return;
    if (file.size > 4194304 || !['image/png', 'image/jpeg'].includes(file.type))
      return toast.error('Choose a PNG or JPEG up to 4 MB');
    setBusy(true);
    try {
      await api.post(`/payments/${paymentId}/proof`, file, { headers: { 'Content-Type': file.type } });
      toast.success('Receipt submitted for review');
      (onSuccess || onClose)();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Upload failed. Please retry.');
    } finally { setBusy(false); }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(details.account);
      toast.success('Account number copied');
    } catch { toast.error('Select the account number and copy it manually.'); }
  }
  const due = details ? details.expiresAt : expiresAt;
  const slot = booking?.slot;
  return <div className="modal-overlay"><div className="modal" style={{ display: 'grid', gap: 16 }} ref={ref} role="dialog" aria-modal="true" aria-label="Payment">
    <h2>{start ? 'Bank transfer' : 'Session reserved'}</h2>
    {slot && <div><strong>{slot.venue.name}</strong><p>{slot.date.slice(0, 10)} · {slot.startTime} – {slot.endTime} PKT</p></div>}
    <p>PAY-{paymentId} · {money(details?.amount ?? amount)}</p>
    {due && <p>Submit your receipt by {new Date(due).toLocaleString()} to keep your reservation.</p>}
    {!start ? <>
      <p>You can return through My bookings.</p>
      <button className="btn btn-primary" onClick={() => setStart(true)}>Pay now</button>
    </> : error ? <p role="alert">{error}</p> : !details ? <p>Loading bank details…</p> :
      details.reviewing ? <p>Receipt awaiting review. Please don’t pay again.</p> : <>
        {details.rejected && <p role="alert">Receipt rejected. If you already paid, upload a corrected receipt or contact staff.</p>}
        <div className="card" style={{ overflowWrap: 'anywhere' }}>
          <h3>{details.bank}</h3><p>{details.title}</p><p className="text-muted mt-8">Account / IBAN</p>
          <div className="flex gap-8" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <strong style={{ userSelect: 'all' }}>{details.account}</strong>
            <button className="btn btn-secondary btn-sm" onClick={copy} aria-label="Copy account number">Copy</button>
          </div>
        </div>
        <p>Use PAY-{paymentId} as the reference. Staff will confirm after checking the transfer.</p>
        <label>Upload payment screenshot (JPEG or PNG, up to 4 MB)
          <input className="form-input" type="file" accept="image/jpeg,image/png" disabled={busy} onChange={e => setFile(e.target.files[0])}/>
        </label>
        <button className="btn btn-primary" disabled={busy || !file} onClick={upload}>{busy ? 'Uploading…' : 'Submit receipt'}</button>
      </>}
    <button className="btn btn-secondary" disabled={busy} onClick={onClose}>{choice ? 'Pay later · Return home' : 'Close'}</button>
  </div></div>;
}
