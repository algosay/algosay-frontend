/* TIMEBASKET_V7B - one-line leg editor (StockMock style). Trail, SL to cost, Lock and Re-entry open from + chips. */
import React, { useState } from 'react';

const NEW_LEG = { ty: 'CE', mode: 'strike', strike: 0, prem: 100, lo: 50, hi: 100, sl: '', slU: '%', tp: '', tpU: '%',
  afterSl: '', slN: 1, afterTp: '', tpN: 1, trX: '', trY: '', trU: '%', cost: '', costU: '%', lkA: '', lkB: '', lkC: '', lkD: '', lkU: '%', side: 'Sell' }; // BUYLEG_V2
const STRIKES = Array.from({ length: 21 }, (_, k) => [k - 10, k === 10 ? 'ATM' : (k < 10 ? 'ITM' : 'OTM') + Math.abs(k - 10)]);
const MODES = [['strike', 'ATM / ITM / OTM'], ['closest', 'Closest premium'], ['range', 'Premium range']];
const UNITS = [['%', '%'], ['pts', 'Points']];
const AFTER = [['', 'Choose'], ['Re-entry', 'Re-entry'], ['Re-execute', 'Re-execute']];
const TIMES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const CLEAR = {
  tr: { trX: '', trY: '' },
  cost: { cost: '' },
  lk: { lkA: '', lkB: '', lkC: '', lkD: '' },
  mtm: { mtmSl: '', mtmTp: '' },
  rs: { afterSl: '', slN: 1 },
  rt: { afterTp: '', tpN: 1 },
};
const base = 'h-8 rounded-md border border-slate-300 bg-white px-2 text-[12px] text-slate-800 outline-none focus:border-indigo-400';
const opts = (a) => a.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>));
const Lbl = ({ t, children }) => <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">{t}{children}</span>;

function Leg({ l, i, count, patch, remove, qty }) { // TIMEBASKET_V14
  const [op, setOp] = useState({});
  const has = { tr: !!(l.trX || l.trY), cost: !!l.cost, lk: !!(l.lkA || l.lkB || l.lkC || l.lkD), rs: !!l.afterSl, rt: !!l.afterTp, mtm: !!(l.mtmSl || l.mtmTp) };
  const isBuy = l.side === 'Buy'; // BUYLEG_V2
  const show = (k) => (isBuy && k !== 'mtm' ? false : (has[k] || op[k]));
  const click = (k) => {
    if (has[k]) { patch(CLEAR[k]); setOp({ ...op, [k]: false }); } else setOp({ ...op, [k]: !op[k] });
  };
  const num = (k, w, ph) => <input type="number" min="0" className={base + ' ' + w} placeholder={ph || 'Off'} value={l[k] || ''} onChange={(e) => patch({ [k]: e.target.value })} />;
  const sel = (k, list, w) => <select className={base + ' ' + w} value={l[k]} onChange={(e) => patch({ [k]: e.target.value })}>{opts(list)}</select>;
  const chip = (k, label) => (
    <button key={k} type="button" onClick={() => click(k)} title={has[k] ? 'Click to remove' : 'Click to add'}
      className={'rounded-full border px-3 py-1 text-[11px] font-semibold ' + (has[k] ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : show(k) ? 'border-slate-400 bg-slate-100 text-slate-700' : 'border-dashed border-slate-300 bg-white text-slate-500 hover:border-indigo-300 hover:text-indigo-600')}>
      {has[k] ? '\u2713 ' : '+ '}{label}
    </button>);
  const panel = 'mt-2 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2';

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[11px] font-bold text-white">L{i + 1}</span>
        <button type="button" title="Click to switch Sell / Buy" onClick={() => patch(isBuy ? { side: 'Sell' } : { side: 'Buy', ...CLEAR.tr, ...CLEAR.cost, ...CLEAR.lk, ...CLEAR.rs, ...CLEAR.rt })} className={'rounded border px-2 py-1 text-[11px] font-bold ' + (isBuy ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-red-300 bg-white text-red-600')}>{isBuy ? 'BUY' : 'SELL'}</button>
        <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
          {['CE', 'PE'].map((t) => (
            <button key={t} type="button" onClick={() => patch({ ty: t })} className={'px-3 py-1.5 text-[12px] font-bold ' + (l.ty === t ? (t === 'CE' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white') : 'bg-white text-slate-500')}>{t}</button>
          ))}
        </div>
        {sel('mode', MODES, 'w-40')}
        {l.mode === 'strike' ? sel('strike', STRIKES, 'w-24') : null}
        {l.mode === 'closest' ? <Lbl t="Premium">{num('prem', 'w-20', 'Premium')}</Lbl> : null}
        {l.mode === 'range' ? <><Lbl t="From">{num('lo', 'w-20')}</Lbl><Lbl t="To">{num('hi', 'w-20')}</Lbl></> : null}
        <span className="mx-1 hidden h-6 w-px bg-slate-300 md:block" />
        <Lbl t="SL">{num('sl', 'w-16')}{sel('slU', UNITS, 'w-[72px]')}</Lbl>
        <Lbl t="Target">{num('tp', 'w-16')}{sel('tpU', UNITS, 'w-[72px]')}</Lbl>
        {count > 1 ? <button type="button" onClick={remove} title="Remove leg" className="ml-auto rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] font-semibold text-red-600 hover:bg-red-50">Remove</button> : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {chip('mtm', 'MTM SL / Target')}{isBuy ? <span className="text-[11px] text-slate-400">Buy leg: SL / Target only</span> : <>{chip('tr', 'Trail Stop Loss')}{chip('cost', 'SL to Cost')}{chip('lk', 'Lock and Trail')}{chip('rs', 'Re-Entry (SL)')}{chip('rt', 'Re-Entry (Target)')}</>}
      </div>
      {show('mtm') ? <div className={panel}><Lbl t="MTM Stop Loss (Rs)">{num('mtmSl', 'w-24')}</Lbl><Lbl t="MTM Target (Rs)">{num('mtmTp', 'w-24')}</Lbl>
        {qty && has.mtm ? <span className="text-[11px] text-slate-500">{[['SL', l.mtmSl], ['Target', l.mtmTp]].filter((x) => x[1]).map((x) => x[0] + ' = ' + Math.round((Number(x[1]) / qty) * 20) / 20 + ' pts').join(', ') + ' (' + qty + ' qty)'}</span> : null}</div> : null}
      {show('tr') ? <div className={panel}><Lbl t="Trail: every">{num('trX', 'w-16')}</Lbl>{sel('trU', UNITS, 'w-[72px]')}<Lbl t="SL moves">{num('trY', 'w-16')}</Lbl><span className="text-[11px] text-slate-400">needs a stop loss</span></div> : null}
      {show('cost') ? <div className={panel}><Lbl t="SL to cost once profit reaches">{num('cost', 'w-16')}</Lbl>{sel('costU', UNITS, 'w-[72px]')}<span className="text-[11px] text-slate-400">needs a stop loss</span></div> : null}
      {show('lk') ? <div className={panel}><Lbl t="At profit">{num('lkA', 'w-16')}</Lbl><Lbl t="lock">{num('lkB', 'w-16')}</Lbl><Lbl t="then every">{num('lkC', 'w-16')}</Lbl><Lbl t="more, move lock">{num('lkD', 'w-16')}</Lbl>{sel('lkU', UNITS, 'w-[72px]')}<span className="text-[11px] text-slate-400">all four values and a stop loss</span></div> : null}
      {show('rs') ? <div className={panel}><Lbl t="After SL hits">{sel('afterSl', AFTER, 'w-28')}</Lbl><Lbl t="times">{sel('slN', TIMES, 'w-16')}</Lbl></div> : null}
      {show('rt') ? <div className={panel}><Lbl t="After Target hits">{sel('afterTp', AFTER, 'w-28')}</Lbl><Lbl t="times">{sel('tpN', TIMES, 'w-16')}</Lbl></div> : null}
    </div>
  );
}

export default function LegsEditor({ legs, onChange, qty }) {
  const at = (i) => (p) => onChange(legs.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <div className="space-y-2">
      {legs.map((l, i) => <Leg key={i} l={l} i={i} count={legs.length} qty={qty} patch={at(i)} remove={() => onChange(legs.filter((_, j) => j !== i))} />)}
      <button type="button" disabled={legs.length >= 50} onClick={() => onChange(legs.concat([{ ...NEW_LEG, ty: legs.length && legs[legs.length - 1].ty === 'CE' ? 'PE' : 'CE' }]))}
        className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">+ Add leg</button>
    </div>
  );
}
