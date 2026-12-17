/* TBMOD_V3 - Update Strategy modal: KPI cards (before / after / change), month heatmap, verdict. */
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import LegsEditor from './TimeLegs';

const GREEN = '#1F9D6B';
const RED = '#D64545';
const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px] text-slate-800';
const btn = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50';
// [label, key, lowerIsBetter]
const ALL = [['Net P&L (Rs)', 'pnl'], ['After charges', 'afterCharges'], ['Expectancy / day', 'expDay'], ['Avg win day', 'avgWinD'], ['Avg loss day', 'avgLossD'], ['Max drawdown', 'maxDD'], ['Worst day', 'worstDay'], ['Longest DD (days)', 'ddDays', true], ['R / MDD', 'rmdd'], ['Trades', 'trades'], ['Trade win %', 'tradeWin'], ['Day win %', 'dayWin'], ['Profit factor (days)', 'pf'], ['Expectancy ratio', 'expRatio']];
const CARDS = [['NET P&L', 'pnl', 'rs'], ['MAX DRAWDOWN', 'maxDD', 'rs'], ['R / MDD', 'rmdd', ''], ['DAY WIN', 'dayWin', '%'], ['PROFIT FACTOR', 'pf', ''], ['EXPECTANCY / DAY', 'expDay', 'rs'], ['TRADES', 'trades', ''], ['WORST DAY', 'worstDay', 'rs']];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const has = (v) => v !== null && v !== undefined && v !== '';
const fmt = (v) => (has(v) ? Number(v).toLocaleString('en-IN') : '-');
const short = (v) => (!has(v) ? '' : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'K' : String(Math.round(v)));
const F = ({ label, children }) => (<label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{children}</label>);

const Delta = ({ a, b, low }) => {
  if (!has(a) || !has(b)) return null;
  const d = Math.round((Number(a) - Number(b)) * 100) / 100;
  if (d === 0) return <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">no change</span>;
  const good = low ? d < 0 : d > 0;
  return <span className="rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ background: good ? '#E3F5EC' : '#FBE6E6', color: good ? GREEN : RED }}>{d > 0 ? '\u25B2 +' : '\u25BC '}{fmt(d)}</span>;
};

export default function EditModal({ row, isSubscribed, onClose, onTest, onReplace, onCopy }) {
  const [d, setD] = useState(() => ({ ...row, legs: row.legs.map((l) => ({ ...l })) }));
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [more, setMore] = useState(false);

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
  const src = res || was;
  const newName = !!String(d.name || '').trim() && String(d.name || '').trim() !== String(row.name || '').trim();
  const title = '#' + row.no + '  ' + row.asset + '  ' + row.entry + ' - ' + row.exit;

  // verdict
  let verdict = null;
  if (res && was) {
    const pu = Number(res.pnl) > Number(was.pnl); const pd = Number(res.pnl) < Number(was.pnl);
    const ru = Number(res.rmdd || 0) > Number(was.rmdd || 0); const rd = Number(res.rmdd || 0) < Number(was.rmdd || 0);
    if ((pu && !rd) || (ru && !pd)) verdict = { c: GREEN, bg: '#E3F5EC', t: 'Better than before', s: 'Profit and risk-adjusted return did not get worse. Click Update to keep it.' };
    else if ((pd && !ru) || (rd && !pu)) verdict = { c: RED, bg: '#FBE6E6', t: 'Worse than before', s: 'Not an improvement. Change the settings, or save it as a separate copy.' };
    else verdict = { c: '#B45309', bg: '#FEF3C7', t: 'Mixed result', s: 'Profit and risk moved in different directions. Check the cards below.' };
  } else if (res) verdict = { c: '#4338CA', bg: '#EEF2FF', t: 'Re-test done', s: 'No earlier result to compare with.' };

  // month heatmap
  const mSrc = (src && src.monthly) || {};
  const mWas = (res && was && was.monthly) || {};
  const keys = Object.keys({ ...((was || {}).monthly), ...((res || {}).monthly) }).sort();
  const years = [...new Set(keys.map((k) => k.slice(0, 4)))];
  const maxAbs = Math.max(1, ...keys.map((k) => Math.max(Math.abs(Number(mSrc[k]) || 0), Math.abs(Number(mWas[k]) || 0))));
  const tint = (v) => (!has(v) ? '#F8FAFC' : Number(v) >= 0 ? 'rgba(31,157,107,' + (0.1 + 0.55 * Math.abs(v) / maxAbs).toFixed(2) + ')' : 'rgba(214,69,69,' + (0.1 + 0.55 * Math.abs(v) / maxAbs).toFixed(2) + ')');

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflow: 'auto', padding: 16 }}>
      <div className="w-full max-w-5xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-white" style={{ background: 'linear-gradient(90deg,#312E81,#5B21B6)' }}>
          <b className="text-[15px]">Update Strategy</b>
          <span className="text-[12px] opacity-90">{title}</span>
          <button type="button" className="ml-auto rounded-md border border-white/70 px-3 py-1 text-[12px] font-semibold text-white hover:bg-white/20 disabled:opacity-50" disabled={busy} onClick={onClose}>Close (Esc)</button>
        </div>

        <div className="p-4">
          <input className={box + ' mb-3 !text-[14px] font-bold'} maxLength={40} placeholder="Strategy name (rename here, a copy needs a new name)" value={d.name || ''} onChange={(e) => setD((p) => ({ ...p, name: e.target.value }))} />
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

          {src ? (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-[13px] text-slate-800">{res ? 'Re-test result' : 'Saved result'}</b>
                {!res ? <span className="text-[11px] text-slate-500">Change anything above, then Re-test to compare.</span> : null}
              </div>
              {verdict ? <div className="flex flex-wrap items-center gap-2 rounded-lg px-3 py-2" style={{ background: verdict.bg, border: '1px solid ' + verdict.c }}><b style={{ color: verdict.c }}>{verdict.t}</b><span className="text-[12px] text-slate-700">{verdict.s}</span></div> : null}

              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {CARDS.map(([label, k, kind]) => {
                  const a = src[k]; const b = res && was ? was[k] : null;
                  const money = kind === 'rs';
                  const col = money && has(a) ? (Number(a) >= 0 ? GREEN : RED) : '#0B1530';
                  return (
                    <div key={k} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm" style={{ borderTop: '3px solid ' + (money && has(a) ? col : '#4FB3D9') }}>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
                      <div className="text-[20px] font-bold leading-tight" style={{ color: col }}>{has(a) ? (money ? '\u20B9' : '') + fmt(a) + (kind === '%' ? '%' : '') : '-'}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
                        {res && was ? <><span>Before {has(b) ? fmt(b) : '-'}</span><Delta a={a} b={b} /></> : <span>{res ? 'No earlier result' : 'Saved'}</span>}
                      </div>
                    </div>);
                })}
              </div>

              {years.length ? (
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">Month-wise P&amp;L{res && was ? ' (small text = before)' : ''}</div>
                  <div className="min-w-[760px]">
                    <div className="grid items-center gap-1 text-[10px] font-semibold text-slate-500" style={{ gridTemplateColumns: '48px repeat(12, minmax(0, 1fr)) 72px' }}>
                      <span>Year</span>{MON.map((m) => <span key={m} className="text-center">{m}</span>)}<span className="text-right">Total</span>
                    </div>
                    {years.map((y) => {
                      const tot = keys.filter((k) => k.startsWith(y)).reduce((a, k) => a + (Number(mSrc[k]) || 0), 0);
                      return (
                        <div key={y} className="mt-1 grid items-stretch gap-1" style={{ gridTemplateColumns: '48px repeat(12, minmax(0, 1fr)) 72px' }}>
                          <span className="self-center text-[12px] font-bold text-slate-700">{y}</span>
                          {MON.map((m, i) => {
                            const k = y + '-' + String(i + 1).padStart(2, '0');
                            const v = mSrc[k]; const w = mWas[k];
                            return (
                              <div key={k} className="rounded-md px-1 py-1 text-center" style={{ background: tint(v) }} title={k}>
                                <div className="text-[11px] font-bold text-slate-800">{has(v) ? short(v) : '\u00A0'}</div>
                                <div className="text-[9px] text-slate-500">{res && has(w) ? 'was ' + short(w) : '\u00A0'}</div>
                              </div>);
                          })}
                          <span className="self-center text-right text-[12px] font-bold" style={{ color: tot >= 0 ? GREEN : RED }}>{short(tot)}</span>
                        </div>);
                    })}
                  </div>
                </div>
              ) : null}

              <div>
                <button type="button" className="text-[12px] font-semibold text-indigo-700 hover:underline" onClick={() => setMore(!more)}>{more ? 'Hide all metrics' : 'Show all metrics'}</button>
                {more ? (
                  <div className="mt-2 overflow-auto rounded-lg border border-slate-200">
                    <table className="w-full text-[12px]">
                      <thead className="bg-slate-100"><tr><th className="px-3 py-2 text-left">Metric</th><th className="px-3 py-2 text-right">Before (saved)</th><th className="px-3 py-2 text-right">After (re-test)</th><th className="px-3 py-2 text-right">Change</th></tr></thead>
                      <tbody>{ALL.map(([label, k, low]) => (
                        <tr key={k} className="border-t border-slate-100">
                          <td className="px-3 py-1.5">{label}</td>
                          <td className="px-3 py-1.5 text-right">{was ? fmt(was[k]) : '-'}</td>
                          <td className="px-3 py-1.5 text-right font-semibold">{res ? fmt(res[k]) : '-'}</td>
                          <td className="px-3 py-1.5 text-right">{res && was ? <Delta a={res[k]} b={was[k]} low={low} /> : '-'}</td>
                        </tr>))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-4 py-3">
          <button type="button" disabled={busy} onClick={test} className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">{busy ? 'Running...' : (isSubscribed ? 'Re-test (Free)' : 'Re-test (1 Credit)')}</button>
          <button type="button" disabled={busy} onClick={() => finish(() => onReplace(row.no, d, res))} className="rounded-md bg-emerald-600 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">Update #{row.no}</button>
          <button type="button" disabled={busy || !newName} title={newName ? 'Save as a new strategy' : 'Type a new name first'} onClick={() => finish(() => onCopy(d, res))} className={btn}>Save as new copy</button>
          {err ? <span role="alert" className="text-[12px] font-semibold text-red-700">{err}</span> : !newName ? <span className="text-[11px] font-semibold text-indigo-700">Save as new copy needs a new name. Type it in the name box above.</span> : <span className="text-[11px] text-slate-500">{res ? 'Tested with your edits.' : 'Not re-tested yet. Without a re-test the saved result is cleared and you run it later.'}</span>}
        </div>
      </div>
    </div>, document.body);
}