/* TBMOD_V5 month grid. TBMOD_V4 - Update Strategy modal, compact: one-row form, all metrics as small chips, month strip, slim footer. */
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import LegsEditor from './TimeLegs';

const GREEN = '#1F9D6B';
const RED = '#D64545';
const box = 'w-full rounded border border-slate-300 bg-white px-1.5 !py-1 text-[11px] text-slate-800';
const btn = 'rounded-md border border-slate-300 bg-white px-3 py-1 text-[12px] font-semibold disabled:opacity-50';
// [label, key, lowerIsBetter]
const ALL = [['Net P&L', 'pnl'], ['After charges', 'afterCharges'], ['Expect / day', 'expDay'], ['Avg win day', 'avgWinD'], ['Avg loss day', 'avgLossD'], ['Max DD', 'maxDD'], ['Worst day', 'worstDay'], ['Longest DD days', 'ddDays', true], ['R / MDD', 'rmdd'], ['Trades', 'trades'], ['Trade win %', 'tradeWin'], ['Day win %', 'dayWin'], ['Profit factor', 'pf'], ['Exp. ratio', 'expRatio']];
const MONEY = ['pnl', 'afterCharges', 'expDay', 'avgWinD', 'avgLossD', 'maxDD', 'worstDay'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const has = (v) => v !== null && v !== undefined && v !== '';
const fmt = (v) => (has(v) ? Number(v).toLocaleString('en-IN') : '-');
const short = (v) => (!has(v) ? '' : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'K' : String(Math.round(v)));
const F = ({ label, children }) => (<label className="block"><span className="mb-0.5 block truncate text-[10px] font-semibold text-slate-500" title={label}>{label}</span>{children}</label>);

const Delta = ({ a, b, low }) => {
  if (!has(a) || !has(b)) return null;
  const d = Math.round((Number(a) - Number(b)) * 100) / 100;
  if (d === 0) return <span className="rounded bg-slate-100 px-1 text-[9px] font-bold text-slate-500">same</span>;
  const good = low ? d < 0 : d > 0;
  return <span className="rounded px-1 text-[9px] font-bold" style={{ background: good ? '#E3F5EC' : '#FBE6E6', color: good ? GREEN : RED }}>{d > 0 ? '\u25B2 +' : '\u25BC '}{fmt(d)}</span>;
};

export default function EditModal({ row, isSubscribed, onClose, onTest, onReplace, onCopy, refilter, fWd, fDt, viewFilter }) { // TBNOTE_V1
  const [d, setD] = useState(() => ({ ...row, legs: row.legs.map((l) => ({ ...l })) }));
  const [res0, setRes] = useState(null); // TBMODF_V1
  const [wf, setWf] = useState(() => (fWd || []).map(Number));
  const [df, setDf] = useState(() => (fDt || []).map(Number));
  const fv = (x) => (x && refilter ? refilter(x, wf, df) : x);
  const res = fv(res0);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0); // TBPCT_V1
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
    setPct(0); try { setRes(await onTest(d, (p) => setPct(p))); } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };
  const finish = (fn) => { setErr(''); try { fn(); } catch (e) { setErr(String(e.message || e)); } };

  const was = fv(row.res);
  const src = res || was;
  const newName = !!String(d.name || '').trim() && String(d.name || '').trim() !== String(row.name || '').trim();
  const title = '#' + row.no + '  ' + row.asset + '  ' + row.entry + ' - ' + row.exit;

  let verdict = null;
  if (res && was) {
    const pu = Number(res.pnl) > Number(was.pnl); const pd = Number(res.pnl) < Number(was.pnl);
    const ru = Number(res.rmdd || 0) > Number(was.rmdd || 0); const rd = Number(res.rmdd || 0) < Number(was.rmdd || 0);
    if ((pu && !rd) || (ru && !pd)) verdict = { c: GREEN, bg: '#E3F5EC', t: 'Better than before', s: 'Click Update to keep it.' };
    else if ((pd && !ru) || (rd && !pu)) verdict = { c: RED, bg: '#FBE6E6', t: 'Worse than before', s: 'Change settings, or save as a copy.' };
    else verdict = { c: '#B45309', bg: '#FEF3C7', t: 'Mixed result', s: 'Profit and risk moved in different directions.' };
  } else if (res) verdict = { c: '#4338CA', bg: '#EEF2FF', t: 'Re-test done', s: 'No earlier result to compare.' };

  const mSrc = (src && src.monthly) || {};
  const mWas = (res && was && was.monthly) || {};
  const keys = Object.keys({ ...((was || {}).monthly), ...((res || {}).monthly) }).sort();
  const maxAbs = Math.max(1, ...keys.map((k) => Math.max(Math.abs(Number(mSrc[k]) || 0), Math.abs(Number(mWas[k]) || 0))));
  const tint = (v) => (!has(v) ? '#F8FAFC' : Number(v) >= 0 ? 'rgba(31,157,107,' + (0.1 + 0.55 * Math.abs(v) / maxAbs).toFixed(2) + ')' : 'rgba(214,69,69,' + (0.1 + 0.55 * Math.abs(v) / maxAbs).toFixed(2) + ')');
  const mTotal = keys.reduce((a, k) => a + (Number(mSrc[k]) || 0), 0);

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflow: 'auto', padding: 8 }}>
      <style>{'.tbm-legs input,.tbm-legs select{padding:2px 6px!important;min-height:26px!important;font-size:11px!important}.tbm-legs button{font-size:11px!important}.tbm-legs .space-y-4>*+*,.tbm-legs .space-y-3>*+*{margin-top:6px!important}'}</style>
      <div className="w-full max-w-4xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-white" style={{ background: 'linear-gradient(90deg,#312E81,#5B21B6)' }}>
          <b className="text-[13px]">Update Strategy</b>
          <span className="text-[11px] opacity-90">{title}</span>
          <button type="button" className="ml-auto rounded border border-white/70 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-white/20 disabled:opacity-50" disabled={busy} onClick={onClose}>Close (Esc)</button>
        </div>

        <div className="space-y-2 p-3">
          <input className={box + ' !text-[13px] font-bold'} maxLength={40} placeholder="Strategy name (a copy needs a new name)" value={d.name || ''} onChange={(e) => setD((p) => ({ ...p, name: e.target.value }))} />
          <div className="grid grid-cols-4 gap-2 md:grid-cols-8">
            <F label="Index"><div className="grid grid-cols-3 overflow-hidden rounded border border-slate-300">{['Nifty', 'Sensex', 'Banknifty', 'Finnifty', 'Midcpnifty', 'Bankex'].map((a) => <button type="button" key={a} className={'flex-1 py-1 text-[11px] font-bold ' + (d.asset === a ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600')} onClick={() => set({ asset: a })}>{a}</button>)}</div></F>
            <F label="Lots"><input type="number" min="1" className={box} value={d.lots} onChange={(e) => Number(e.target.value) > 0 && set({ lots: Number(e.target.value) })} /></F>
            <F label="Entry"><input type="time" className={box} value={d.entry} onChange={(e) => e.target.value && set({ entry: e.target.value })} /></F>
            <F label="Exit"><input type="time" className={box} value={d.exit} onChange={(e) => e.target.value && set({ exit: e.target.value })} /></F>
            {/* UNITS_V2 */}<div className="col-span-2"><F label="OVERALL MTM SL"><div className="flex gap-1"><div className="min-w-0 flex-1"><input type="number" min="0" className={box} placeholder="Off" value={d.osl} onChange={(e) => set({ osl: e.target.value })} /></div><select className={box + ' !w-[52px] shrink-0'} value={d.oslu || 'Rs'} onChange={(e) => set({ oslu: e.target.value })}><option>Rs</option><option>Pts</option><option>%</option></select></div></F></div>
            <div className="col-span-2"><F label="OVERALL MTM TARGET"><div className="flex gap-1"><div className="min-w-0 flex-1"><input type="number" min="0" className={box} placeholder="Off" value={d.otp} onChange={(e) => set({ otp: e.target.value })} /></div><select className={box + ' !w-[52px] shrink-0'} value={d.otpu || 'Rs'} onChange={(e) => set({ otpu: e.target.value })}><option>Rs</option><option>Pts</option><option>%</option></select></div></F></div>
            <F label="All legs SL"><input type="number" min="0" className={box} placeholder="Per leg" value={d.sl} onChange={(e) => set({ sl: e.target.value })} /></F>
            <F label="All legs Target"><input type="number" min="0" className={box} placeholder="Per leg" value={d.tp} onChange={(e) => set({ tp: e.target.value })} /></F>
          </div>

          <div className="tbm-legs"><LegsEditor legs={d.legs} onChange={(legs) => set({ legs })} /></div>

          {src ? (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-[12px] text-slate-800">{res ? 'Re-test result' : 'Saved result'}</b>
                {!res ? <span className="text-[10px] text-slate-500">Change anything above, then Re-test to compare.</span> : null}{refilter ? <span className="flex flex-wrap items-center gap-1 text-[10px]"><b className="text-slate-500">Day</b>{['M', 'T', 'W', 'T', 'F'].map((n, i) => <button type="button" key={'w' + i} onClick={() => setWf((p) => (p.includes(i) ? p.filter((x) => x !== i) : p.concat([i])))} className={'rounded border px-1.5 py-0.5 font-bold ' + (wf.includes(i) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-600')}>{n}</button>)}<b className="ml-1 text-slate-500">DTE</b>{[0, 1, 2, 3, 4].map((n) => <button type="button" key={'d' + n} onClick={() => setDf((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.concat([n])))} className={'rounded border px-1.5 py-0.5 font-bold ' + (df.includes(n) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-600')}>{n}</button>)}<button type="button" onClick={() => { setWf([]); setDf([]); }} className="ml-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-bold text-slate-600">All days</button></span> : null}{viewFilter ? <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Day / DTE filter is applied here too (same as the list). Update saves the full result.</span> : null}
                {verdict ? <span className="ml-auto flex items-center gap-2 rounded px-2 py-0.5 text-[11px]" style={{ background: verdict.bg, border: '1px solid ' + verdict.c }}><b style={{ color: verdict.c }}>{verdict.t}</b><span className="text-slate-700">{verdict.s}</span></span> : null}
              </div>
              <div className="grid grid-cols-4 gap-1.5 md:grid-cols-7">
                {ALL.map(([label, k, low]) => {
                  const a = src[k]; const b = res && was ? was[k] : null;
                  const m = MONEY.includes(k);
                  const col = m && has(a) ? (Number(a) >= 0 ? GREEN : RED) : '#0B1530';
                  return (
                    <div key={k} className="rounded-lg border border-slate-200 bg-white px-2 py-1" style={{ borderTop: '2px solid ' + (m && has(a) ? col : '#4FB3D9') }}>
                      <div className="truncate text-[9px] font-semibold uppercase text-slate-500" title={label}>{label}</div>
                      <div className="text-[14px] font-bold leading-tight" style={{ color: col }}>{has(a) ? fmt(a) + (k === 'tradeWin' || k === 'dayWin' ? '%' : '') : '-'}</div>
                      <div className="h-3.5 text-[9px] text-slate-400">{res && was ? <><span className="mr-1">was {has(b) ? fmt(b) : '-'}</span><Delta a={a} b={b} low={low} /></> : '\u00A0'}</div>
                    </div>);
                })}
              </div>
              {keys.length ? (() => {
            const yrs = [...new Set(keys.map((k) => k.slice(0, 4)))];
            return (
              <div className="rounded-lg border border-slate-300 bg-white p-1.5">
                <div className="mb-1 flex items-center text-[10px] font-bold uppercase text-slate-500"><span>Month-wise P&amp;L</span><span className="ml-auto text-[11px]" style={{ color: mTotal >= 0 ? GREEN : RED }}>Total {fmt(Math.round(mTotal))}</span></div>
                <div className="grid items-center gap-0.5" style={{ gridTemplateColumns: '34px repeat(12, minmax(0, 1fr)) 52px' }}>
                  <span className="text-[9px] font-semibold text-slate-500">Year</span>
                  {MON.map((m) => <span key={m} className="text-center text-[9px] font-semibold text-slate-500">{m}</span>)}
                  <span className="text-right text-[9px] font-semibold text-slate-500">Total</span>
                  {yrs.map((y) => {
                    const tot = keys.filter((k) => k.startsWith(y)).reduce((a, k) => a + (Number(mSrc[k]) || 0), 0);
                    return (
                      <React.Fragment key={y}>
                        <span className="text-[11px] font-bold text-slate-700">{y}</span>
                        {MON.map((m, i) => {
                          const k = y + '-' + String(i + 1).padStart(2, '0'); const v = mSrc[k]; const w = mWas[k];
                          return <div key={k} className="rounded border border-slate-200 py-0.5 text-center text-[10px] font-bold leading-tight text-slate-800" style={{ background: tint(v) }} title={k + (res && has(w) ? ' | was ' + short(w) : '')}>{has(v) ? short(v) : '\u00A0'}{res && has(w) ? <div className="text-[8px] font-normal text-slate-500">was {short(w)}</div> : null}</div>;
                        })}
                        <span className="text-right text-[11px] font-bold" style={{ color: tot >= 0 ? GREEN : RED }}>{short(tot)}</span>
                      </React.Fragment>);
                  })}
                </div>
              </div>);
          })() : null}
            </div>
          ) : null}
        </div>

        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-3 py-2">
          <button type="button" disabled={busy} onClick={test} className="rounded-md bg-slate-900 px-3 py-1 text-[12px] font-semibold text-white disabled:opacity-50">{busy ? 'Running ' + pct + '%' : (isSubscribed ? 'Re-test (Free)' : 'Re-test (1 Credit)')}</button>
          <button type="button" disabled={busy} onClick={() => finish(() => onReplace(row.no, d, res0))} className="rounded-md bg-emerald-600 px-3 py-1 text-[12px] font-semibold text-white disabled:opacity-50">Update #{row.no}</button>
          <button type="button" disabled={busy || !newName} title={newName ? 'Save as a new strategy' : 'Type a new name first'} onClick={() => finish(() => onCopy(d, res0))} className={btn}>Save as new copy</button>
          {busy ? <span className="text-[10px] text-slate-500">Simulating all days, about 15 sec...</span> : null}{err ? <span role="alert" className="text-[11px] font-semibold text-red-700">{err}</span> : !newName ? <span className="text-[10px] font-semibold text-indigo-700">Copy needs a new name (box on top).</span> : <span className="text-[10px] text-slate-500">{res ? 'Tested with your edits.' : 'Not re-tested: saved result is cleared on Update.'}</span>}
        </div>
      </div>
    </div>, document.body);
}
