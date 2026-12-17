/* TIMEBASKET_V4 - Update Strategy modal: leg-by-leg edit, Re-test, Replace / Save copy. */
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';

const NEW_LEG = { ty: 'CE', mode: 'strike', strike: 0, prem: 100, lo: 50, hi: 100, sl: '', slU: '%', tp: '', tpU: '%',
  afterSl: '', slN: 1, afterTp: '', tpN: 1, trX: '', trY: '', trU: '%', cost: '', costU: '%', lkA: '', lkB: '', lkC: '', lkD: '', lkU: '%' };
const GREEN = '#1F9D6B';
const RED = '#D64545';
const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px] text-slate-800';
const btn = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50';
const UNITS = [['%', '%'], ['pts', 'Points']];
const AFTER = [['', 'Nothing'], ['Re-entry', 'Re-entry'], ['Re-execute', 'Re-execute']];
const TIMES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const STRIKES = Array.from({ length: 21 }, (_, k) => [k - 10, k === 10 ? 'ATM' : (k < 10 ? 'ITM' : 'OTM') + Math.abs(k - 10)]);
const CMP = [['Net P&L (Rs)', 'pnl'], ['Trades', 'trades'], ['Trade win %', 'tradeWin'], ['Day win %', 'dayWin'], ['Max drawdown', 'maxDD'], ['R / MDD', 'rmdd'], ['Profit factor', 'pf']];
const fmt = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN'));
const opts = (a) => a.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>));
const F = ({ label, children }) => (<label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{children}</label>);

export default function EditModal({ row, isSubscribed, onClose, onTest, onReplace, onCopy }) {
  const [d, setD] = useState(() => ({ ...row, legs: row.legs.map((l) => ({ ...l })) }));
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const set = (patch) => { setD((p) => ({ ...p, ...patch })); setRes(null); setErr(''); };
  const setLeg = (i, k, v) => set({ legs: d.legs.map((l, j) => (j === i ? { ...l, [k]: v } : l)) });
  const lin = (i, k) => <input type="number" min="0" className={box} value={d.legs[i][k]} placeholder="Off" onChange={(e) => setLeg(i, k, e.target.value)} />;
  const lsel = (i, k, list) => <select className={box} value={d.legs[i][k]} onChange={(e) => setLeg(i, k, e.target.value)}>{opts(list)}</select>;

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
      <div className="w-full max-w-5xl rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <b className="text-[15px]">Update Strategy</b>
          <span className="text-[12px] text-slate-500">{title}</span>
          <button type="button" className={btn + ' ml-auto'} disabled={busy} onClick={onClose}>Close (Esc)</button>
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <F label="Index"><select className={box} value={d.asset} onChange={(e) => set({ asset: e.target.value })}><option>Nifty</option><option>Sensex</option></select></F>
          <F label="Lots (all legs)"><input type="number" min="1" className={box} value={d.lots} onChange={(e) => Number(e.target.value) > 0 && set({ lots: Number(e.target.value) })} /></F>
          <F label="Entry time"><input type="time" className={box} value={d.entry} onChange={(e) => e.target.value && set({ entry: e.target.value })} /></F>
          <F label="Exit time"><input type="time" className={box} value={d.exit} onChange={(e) => e.target.value && set({ exit: e.target.value })} /></F>
          <F label="Overall MTM SL (Rs)"><input type="number" min="0" className={box} placeholder="Off" value={d.osl} onChange={(e) => set({ osl: e.target.value })} /></F>
          <F label="Overall MTM Target (Rs)"><input type="number" min="0" className={box} placeholder="Off" value={d.otp} onChange={(e) => set({ otp: e.target.value })} /></F>
          <F label="All legs SL (blank = per leg)"><input type="number" min="0" className={box} placeholder="Per leg" value={d.sl} onChange={(e) => set({ sl: e.target.value })} /></F>
          <F label="All legs Target (blank = per leg)"><input type="number" min="0" className={box} placeholder="Per leg" value={d.tp} onChange={(e) => set({ tp: e.target.value })} /></F>
        </div>

        <div className="mt-3 space-y-3">
          {d.legs.map((l, i) => (
            <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between"><b className="text-[13px]">L{i + 1} (Sell)</b>
                {d.legs.length > 1 ? <button type="button" className="text-[12px] font-semibold text-red-600" onClick={() => set({ legs: d.legs.filter((_, j) => j !== i) })}>Remove</button> : null}</div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
                <F label="CE / PE">{lsel(i, 'ty', ['CE', 'PE'])}</F>
                <F label="Strike by">{lsel(i, 'mode', [['strike', 'ATM / ITM / OTM'], ['closest', 'Closest premium'], ['range', 'Premium range']])}</F>
                {l.mode === 'strike' ? <F label="Strike">{lsel(i, 'strike', STRIKES)}</F> : null}
                {l.mode === 'closest' ? <F label="Premium">{lin(i, 'prem')}</F> : null}
                {l.mode === 'range' ? <><F label="Premium from">{lin(i, 'lo')}</F><F label="Premium to">{lin(i, 'hi')}</F></> : null}
                <F label="Stop Loss">{lin(i, 'sl')}</F><F label="SL unit">{lsel(i, 'slU', UNITS)}</F>
                <F label="Target">{lin(i, 'tp')}</F><F label="Target unit">{lsel(i, 'tpU', UNITS)}</F>
                <F label="After SL">{lsel(i, 'afterSl', AFTER)}</F>
                <F label="Times (SL)">{lsel(i, 'slN', TIMES)}</F>
                <F label="After Target">{lsel(i, 'afterTp', AFTER)}</F>
                <F label="Times (Target)">{lsel(i, 'tpN', TIMES)}</F>
              </div>
              <details className="mt-3"><summary className="cursor-pointer text-[12px] font-semibold text-indigo-600">Trailing SL, SL to cost, Lock and trail</summary>
                <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-6">
                  <F label="Trail: every">{lin(i, 'trX')}</F><F label="Trail: SL moves">{lin(i, 'trY')}</F><F label="Trail unit">{lsel(i, 'trU', UNITS)}</F>
                  <F label="SL to cost at profit">{lin(i, 'cost')}</F><F label="Cost unit">{lsel(i, 'costU', UNITS)}</F><span />
                  <F label="Lock: at profit">{lin(i, 'lkA')}</F><F label="Lock">{lin(i, 'lkB')}</F><F label="Every more">{lin(i, 'lkC')}</F><F label="Move lock">{lin(i, 'lkD')}</F><F label="Lock unit">{lsel(i, 'lkU', UNITS)}</F>
                </div>
              </details>
            </div>
          ))}
          <button type="button" disabled={d.legs.length >= 50} className={btn} onClick={() => set({ legs: d.legs.concat([{ ...NEW_LEG, ty: d.legs[d.legs.length - 1].ty === 'CE' ? 'PE' : 'CE' }]) })}>+ Add leg</button>
        </div>

        {(was || res) ? (
          <div className="mt-4 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-[12px]">
              <thead className="bg-slate-100"><tr><th className="px-3 py-2 text-left">Result</th><th className="px-3 py-2 text-right">Before (saved)</th><th className="px-3 py-2 text-right">After (re-test)</th></tr></thead>
              <tbody>{CMP.map(([label, k]) => (
                <tr key={k} className="border-t border-slate-100">
                  <td className="px-3 py-1.5">{label}</td>
                  <td className="px-3 py-1.5 text-right">{was ? fmt(was[k]) : '-'}</td>
                  <td className="px-3 py-1.5 text-right font-semibold" style={res && k === 'pnl' ? { color: res.pnl >= 0 ? GREEN : RED } : undefined}>{res ? fmt(res[k]) : '-'}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="sticky bottom-0 -mx-4 -mb-4 mt-4 flex flex-wrap items-center gap-2 rounded-b-xl border-t border-slate-200 bg-white px-4 py-3">
          <button type="button" disabled={busy} onClick={test} className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">{busy ? 'Running...' : (isSubscribed ? 'Re-test (Free)' : 'Re-test (1 Credit)')}</button>
          <button type="button" disabled={busy} onClick={() => finish(() => onReplace(row.no, d, res))} className="rounded-md bg-emerald-600 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">Replace #{row.no}</button>
          <button type="button" disabled={busy} onClick={() => finish(() => onCopy(d, res))} className={btn}>Save as new copy</button>
          {err ? <span role="alert" className="text-[12px] font-semibold text-red-700">{err}</span> : <span className="text-[11px] text-slate-500">{res ? 'Tested with your edits.' : 'Not re-tested yet. Without a re-test the saved result is cleared and you run it later.'}</span>}
        </div>
        {null}
      </div>
    </div>, document.body);
}
