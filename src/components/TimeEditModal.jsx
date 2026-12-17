/* TIMEBASKET_V4 - Update Strategy modal. TIMEBASKET_V7B: one-line legs. Re-test, Replace / Save copy. */
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import LegsEditor from './TimeLegs';

const GREEN = '#1F9D6B';
const RED = '#D64545';
const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px] text-slate-800';
const btn = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50';
const CMP = [['Net P&L (Rs)', 'pnl'], ['After charges', 'afterCharges'], ['Expectancy / day', 'expDay'], ['Avg win day', 'avgWinD'], ['Avg loss day', 'avgLossD'], ['Max drawdown', 'maxDD'], ['Worst day', 'worstDay'], ['Longest DD (days)', 'ddDays'], ['R / MDD', 'rmdd'], ['Trades', 'trades'], ['Trade win %', 'tradeWin'], ['Day win %', 'dayWin'], ['Profit factor (days)', 'pf'], ['Expectancy ratio', 'expRatio']]; // TBUI_V4
const fmt = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN'));
const F = ({ label, children }) => (<label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{children}</label>);

export default function EditModal({ row, isSubscribed, onClose, onTest, onReplace, onCopy }) {
  const [d, setD] = useState(() => ({ ...row, legs: row.legs.map((l) => ({ ...l })) }));
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const set = (patch) => { setD((p) => ({ ...p, ...patch })); setRes(null); setErr(''); };

  useEffect(() => {
    const b = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const h = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', h);
    return () => { document.body.style.overflow = b; window.removeEventListener('keydown', h); };
  }, [busy, onClose]);

  const test = async () => {
    setErr(''); setBusy(true);
    try { setRes(await onTest(d)); } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };
  const finish = (fn) => { setErr(''); try { fn(); } catch (e) { setErr(String(e.message || e)); } };

  const was = row.res;
  const title = '#' + row.no + '  ' + row.asset + '  ' + row.entry + ' - ' + row.exit;

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflow: 'auto', padding: 16 }}>
      <div className="w-full max-w-5xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-white" style={{ background: 'linear-gradient(90deg,#312E81,#5B21B6)' }}>
          <b className="text-[15px]">Update Strategy</b>
          <span className="text-[12px] opacity-90">{title}</span>
          <button type="button" className="ml-auto rounded-md border border-white/70 px-3 py-1 text-[12px] font-semibold text-white hover:bg-white/20 disabled:opacity-50" disabled={busy} onClick={onClose}>Close (Esc)</button>
        </div>

        <div className="p-4">{/* TBUI_V7 */}
          <input className={box + ' mb-3 !text-[14px] font-bold'} maxLength={40} placeholder="Strategy name" value={d.name || ''} onChange={(e) => setD((p) => ({ ...p, name: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            <F label="Index"><div className="flex overflow-hidden rounded-md border border-slate-300">{['Nifty', 'Sensex'].map((a) => <button type="button" key={a} className={'flex-1 py-1.5 text-[12px] font-bold ' + (d.asset === a ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600')} onClick={() => set({ asset: a })}>{a}</button>)}</div></F>
            <F label="Lots (all legs)"><input type="number" min="1" className={box} value={d.lots} onChange={(e) => Number(e.target.value) > 0 && set({ lots: Number(e.target.value) })} /></F>
            <F label="Entry time"><input type="time" className={box} value={d.entry} onChange={(e) => e.target.value && set({ entry: e.target.value })} /></F>
            <F label="Exit time"><input type="time" className={box} value={d.exit} onChange={(e) => e.target.value && set({ exit: e.target.value })} /></F>
            <F label="Overall MTM SL (Rs)"><input type="number" min="0" className={box} placeholder="Off" value={d.osl} onChange={(e) => set({ osl: e.target.value })} /></F>
            <F label="Overall MTM Target (Rs)"><input type="number" min="0" className={box} placeholder="Off" value={d.otp} onChange={(e) => set({ otp: e.target.value })} /></F>
            <F label="All legs SL (blank = per leg)"><input type="number" min="0" className={box} placeholder="Per leg" value={d.sl} onChange={(e) => set({ sl: e.target.value })} /></F>
            <F label="All legs Target (blank = per leg)"><input type="number" min="0" className={box} placeholder="Per leg" value={d.tp} onChange={(e) => set({ tp: e.target.value })} /></F>
          </div>

          <div className="mt-3"><LegsEditor legs={d.legs} onChange={(legs) => set({ legs })} /></div>

          {(was || res) ? (
            <div className="mt-4 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-100"><tr><th className="px-3 py-2 text-left">Result</th><th className="px-3 py-2 text-right">Before (saved)</th><th className="px-3 py-2 text-right">After (re-test)</th></tr></thead>
                <tbody>{CMP.concat(Object.keys({ ...((was || {}).monthly), ...((res || {}).monthly) }).sort().map((m) => ['Month ' + m, m, true])).map(([label, k, mon]) => (
                  <tr key={k} className="border-t border-slate-100">
                    <td className="px-3 py-1.5">{label}</td>
                    <td className="px-3 py-1.5 text-right">{was ? fmt(mon ? (was.monthly || {})[k] : was[k]) : '-'}</td>
                    <td className="px-3 py-1.5 text-right font-semibold" style={res && k === 'pnl' ? { color: res.pnl >= 0 ? GREEN : RED } : undefined}>{res ? fmt(mon ? (res.monthly || {})[k] : res[k]) : '-'}</td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>

        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-4 py-3">
          <button type="button" disabled={busy} onClick={test} className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">{busy ? 'Running...' : (isSubscribed ? 'Re-test (Free)' : 'Re-test (1 Credit)')}</button>
          <button type="button" disabled={busy} onClick={() => finish(() => onReplace(row.no, d, res))} className="rounded-md bg-emerald-600 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">Replace #{row.no}</button>
          <button type="button" disabled={busy} onClick={() => finish(() => onCopy(d, res))} className={btn}>Save as new copy</button>
          {err ? <span role="alert" className="text-[12px] font-semibold text-red-700">{err}</span> : <span className="text-[11px] text-slate-500">{res ? 'Tested with your edits.' : 'Not re-tested yet. Without a re-test the saved result is cleared and you run it later.'}</span>}
        </div>
      </div>
    </div>, document.body);
}
