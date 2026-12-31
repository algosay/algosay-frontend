/* FUTURE_TIME_V1 - time based backtest, current month future */
import React, { useState } from 'react';
import { API } from './bulkPipeline';
import { deductUserCredit } from '../firebase';

const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px]';
const card = 'rounded-xl border border-slate-200 bg-white p-3 shadow-sm';
const F = ({ label, children }) => (<label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{children}</label>);

export default function TimeFuture({ user, isSubscribed, userCredits }) {
  const [f, setF] = useState({ index: 'NIFTY', side: 'Buy', lots: 1, entry: '09:20', exit: '15:15', from_date: '', to_date: '', sl: '', sl_unit: 'pts', tp: '', tp_unit: 'pts', slip: '' });
  const [days, setDays] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const input = (k, props) => <input className={box} value={f[k]} onChange={set(k)} {...props} />;
  const select = (k, list) => <select className={box} value={f[k]} onChange={set(k)}>{list.map((o) => <option key={o}>{o}</option>)}</select>;

  const run = async () => {
    setErr(''); setRes(null);
    if (!f.from_date || !f.to_date) { setErr('Select From and To date.'); return; }
    if (!isSubscribed && userCredits <= 0) { setErr('Insufficient credits. Please recharge first.'); return; }
    setBusy(true);
    try {
      const body = { ...f, lots: Number(f.lots) || 1, sl: Number(f.sl) || 0, tp: Number(f.tp) || 0, slip: Number(f.slip) || 0, weekdays: days };
      const r = await fetch(API + '/futures_time_backtest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : 'Server error ' + r.status);
      if (j.summary.trades && !isSubscribed && !(await deductUserCredit(user && user.uid))) throw new Error('Could not deduct the credit.');
      setRes(j);
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };

  const csv = () => {
    const keys = ['date', 'entry_time', 'entry', 'exit_time', 'exit', 'reason', 'qty', 'gross', 'charges', 'net'];
    const text = [keys.join(',')].concat(res.trades.map((t) => keys.map((k) => t[k]).join(','))).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = 'future_time_based.csv';
    a.click();
  };

  return (
    <div className="space-y-3">
      <div className={card}>
        <div className="mb-2 text-[13px] font-bold">Current month Future</div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <F label="Index">{select('index', ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX'])}</F>
          <F label="Buy / Sell">{select('side', ['Buy', 'Sell'])}</F>
          <F label="Lots">{input('lots', { type: 'number', min: 1 })}</F>
          <F label="Slippage %">{input('slip', { type: 'number', min: 0, step: 0.01, placeholder: '0' })}</F>
          <F label="Entry time">{input('entry', { type: 'time' })}</F>
          <F label="Exit time">{input('exit', { type: 'time' })}</F>
          <F label="From">{input('from_date', { type: 'date' })}</F>
          <F label="To">{input('to_date', { type: 'date' })}</F>
          <F label="Stop loss">{input('sl', { type: 'number', min: 0, placeholder: 'Off' })}</F>
          <F label="SL unit">{select('sl_unit', ['pts', '%'])}</F>
          <F label="Target">{input('tp', { type: 'number', min: 0, placeholder: 'Off' })}</F>
          <F label="Target unit">{select('tp_unit', ['pts', '%'])}</F>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500">Weekday (none = all)</span>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d, i) => <button type="button" key={d} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : days.concat(i))} className={'rounded-full border px-2 py-0.5 text-[11px] ' + (days.includes(i) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white')}>{d}</button>)}
          <button type="button" disabled={busy} onClick={run} className="ml-auto rounded-lg bg-emerald-600 px-5 py-2 text-[13px] font-bold text-white disabled:opacity-50">{busy ? 'Running...' : 'Run Future backtest' + (isSubscribed ? '' : ' (1 Credit)')}</button>
        </div>
        {err ? <div role="alert" className="mt-2 text-[12px] font-semibold text-red-700">{err}</div> : null}
      </div>
      {res ? (
        <div className={card}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
            {[['Net P&L', res.summary.net], ['Gross', res.summary.gross], ['Charges', res.summary.charges], ['Trades', res.summary.trades], ['Win %', res.summary.win], ['Max drawdown', res.summary.max_dd]].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-slate-50 p-2"><div className="text-[11px] text-slate-500">{k}</div><div className="text-[15px] font-bold">{Number(v).toLocaleString('en-IN')}</div></div>))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            {Object.entries(res.monthly).map(([m, v]) => <span key={m} className={'rounded border px-2 py-1 ' + (v >= 0 ? 'text-emerald-700' : 'text-red-700')}>{m}: {Number(v).toLocaleString('en-IN')}</span>)}
            <button type="button" onClick={csv} className="ml-auto rounded-md border border-slate-300 px-3 py-1 font-semibold">Download CSV</button>
          </div>
          {res.skipped.length ? <div className="mt-1 text-[11px] text-amber-700">{res.skipped.length} day(s) skipped (no candle near entry time)</div> : null}
          <div className="mt-2 max-h-[420px] overflow-auto">
            <table className="w-full text-right text-[12px]">
              <thead className="sticky top-0 bg-slate-100"><tr>{['Date', 'Entry', 'Price', 'Exit', 'Price', 'Reason', 'Qty', 'Net'].map((h, i) => <th key={i} className="px-2 py-1">{h}</th>)}</tr></thead>
              <tbody>{res.trades.map((t) => (<tr key={t.date} className="border-t border-slate-100">{['date', 'entry_time', 'entry', 'exit_time', 'exit', 'reason', 'qty', 'net'].map((k) => <td key={k} className="px-2 py-1">{t[k]}</td>)}</tr>))}</tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
