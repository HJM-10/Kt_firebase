import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import useDialogFocus from '../services/useDialogFocus';

export default function BankSettings() {
  const [open, setOpen] = useState(false);
  const [bank, setBank] = useState(null);
  const [busy, setBusy] = useState(false);
  const close = () => { setOpen(false); setBank(null); };
  const ref = useDialogFocus(open, close, busy);
  useEffect(() => {
    if (!open) return;
    let live = true;
    api.get('/payments/bank').then(r => { if (live) setBank(r.data.data); })
      .catch(() => { if (live) { toast.error('Could not load bank details'); close(); } });
    return () => { live = false; };
  }, [open]);

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api.put('/payments/bank', bank);
      toast.success('Bank details saved');
      close();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save bank details'); }
    finally { setBusy(false); }
  }

  return <>
    <button className="btn btn-secondary" onClick={() => setOpen(true)}>Bank details</button>
    {open && <div className="modal-overlay">
      <form className="modal" role="dialog" aria-modal="true" aria-label="Bank details" ref={ref} onSubmit={save}>
        <h2>Receiving bank account</h2>
        <p>Customers will see these details at checkout. Check the number before saving.</p>
        {bank ? Object.entries({ bank: 'Bank name', title: 'Account title', account: 'Account number or IBAN' }).map(([key, label]) =>
          <label key={key} style={{ display: 'block', marginBlock: 16 }}>{label}
            <input className="form-input" required disabled={busy} maxLength={key === 'account' ? 64 : 191}
              value={bank[key]} onChange={e => setBank({ ...bank, [key]: e.target.value })} />
          </label>) : <p>Loading…</p>}
        <div className="flex gap-8">
          <button className="btn btn-primary" disabled={busy || !bank}>Save bank details</button>
          <button className="btn btn-secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        </div>
      </form>
    </div>}
  </>;
}
