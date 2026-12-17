/* TIMEBASED_TAB_V1 - dropdown builder. Writes the exact Fast lane text, no AI call. */
import React, { useState } from 'react';
import { API } from './bulkPipeline';
import { deductUserCredit } from '../firebase';
import TimeFactory from './TimeFactory'; // TIMEFACTORY_V1

const STEP = { Nifty: 50, Sensex: 100 };
const pad = (n) => String(n).padStart(2, '0');
const TIMES = Array.from({ length: 374 }, (_, i) => { const m = 556 + i; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); });
const ampm = (t) => { const [h, m] = t.split(':').map(Number); return (h % 12 || 12) + ':' + pad(m) + ' ' + (h >= 12 ? 'PM' : 'AM'); };
const dmy = (d) => d.split('-').reverse().join('.');
const N = (v) => (Number(v) > 0 ? Number(v) : 0);
const NEW_LEG = { ty: 'CE', mode: 'strike', strike: 0, prem: 100, lo: 50, hi: 100, sl: '', slU: '%', tp: '', tpU: '%',
  afterSl: '', slN: 1, afterTp: '', tpN: 1, trX: '', trY: '', trU: '%', cost: '', costU: '%', lkA: '', lkB: '', lkC: '', lkD: '', lkU: '%' };
const u = (x) => (x === '%' ? '% of premium' : ' points');

function buildText(f, legs) {
  if (f.exit <= f.entry) return { why: 'Exit time must be after entry time.' };
  if (!f.from || !f.to || f.from > f.to) return { why: 'Select a valid From and To date.' };
  const lot = f.lots + (f.lots > 1 ? ' Lots' : ' Lot');
  const out = [
    'Asset & Timeframe: ' + f.asset + ' | Weekly expiry | Intraday | ' + lot + ' (' + legs.map((l) => l.ty + ' Short').join(' + ') + ') | All days (4 DTE to 0 DTE)',
    'Entry Rule: Exact Time Entry. Enter at ' + f.entry + ' (' + ampm(f.entry) + ') on every trading day, at current price, ATM from Spot.',
  ];
  for (let i = 0; i < legs.length; i += 1) {
    const l = legs[i]; const bad = (m) => ({ why: 'Leg ' + (i + 1) + ': ' + m });
    const word = l.ty === 'CE' ? 'CALL' : 'PUT';
    let strike;
    if (l.mode === 'closest') {
      if (!N(l.prem)) return bad('enter the premium.');
      strike = word + ' (' + l.ty + ') with premium closest to ~' + N(l.prem);
    } else if (l.mode === 'range') {
      if (!N(l.lo) || N(l.hi) < N(l.lo)) return bad('check the premium range.');
      strike = word + ' (' + l.ty + ') in premium range ' + N(l.lo) + ' to ' + N(l.hi);
    } else {
      const off = Number(l.strike) * STEP[f.asset] * (l.ty === 'CE' ? 1 : -1);
      strike = 'ATM' + (off ? (off > 0 ? '+' : '') + off : '') + ' ' + word + ' (' + l.ty + ')';
    }
    const sl = N(l.sl); const tp = N(l.tp);
    out.push('Leg ' + (i + 1) + ' (' + l.ty + '): Sell ' + strike + ', ' + lot + '.');
    out.push('   - ' + (tp ? 'Target: ' + tp + u(l.tpU) : 'Target: No target') + ' | ' + (sl ? 'Stop Loss: ' + sl + u(l.slU) : 'Stop Loss: No stop loss'));
    if (N(l.trX) || N(l.trY)) {
      if (!sl || !N(l.trX) || !N(l.trY)) return bad('trailing needs a stop loss and both values.');
      out.push('   - Trailing SL: every ' + N(l.trX) + u(l.trU) + ', SL moves ' + N(l.trY) + u(l.trU));
    }
    if (N(l.cost)) {
      if (!sl) return bad('SL to cost needs a stop loss.');
      out.push('   - SL to cost: once profit reaches ' + N(l.cost) + u(l.costU));
    }
    const lk = [l.lkA, l.lkB, l.lkC, l.lkD].map(N);
    if (lk.some(Boolean)) {
      if (!sl || !lk.every(Boolean)) return bad('lock and trail needs a stop loss and all four values.');
      const s = u(l.lkU);
      out.push('   - Lock and trail: at profit ' + lk[0] + s + ' lock ' + lk[1] + s + ', then for every ' + lk[2] + s + ' more profit, move the lock ' + lk[3] + s);
    }
    const re = [];
    if (l.afterSl) { if (!sl) return bad('re-entry after SL needs a stop loss.'); re.push(l.afterSl + ' ' + l.slN + 'x after SL'); }
    if (l.afterTp) { if (!tp) return bad('re-entry after TP needs a target.'); re.push(l.afterTp + ' ' + l.tpN + 'x after TP'); }
    if (re.length) out.push('   - ' + re.join('; '));
  }
  out.push('Risk Management: ' + (N(f.osl) ? 'Overall MTM Stop Loss Rs ' + N(f.osl) : 'no overall MTM stop loss') + '; ' + (N(f.otp) ? 'Overall MTM Target Rs ' + N(f.otp) + '.' : 'no overall MTM target.'));
  out.push('Exit Rule: Square-off all open positions at ' + f.exit + ' (' + ampm(f.exit) + ').');
  out.push('Period: ' + dmy(f.from) + ' to ' + dmy(f.to));
  return { text: out.join('\n') };
}

const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px] text-slate-800';
const F = ({ label, children }) => (<label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{children}</label>);
const opts = (a) => a.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>));
const UNITS = [['%', '%'], ['pts', 'Points']];
const post = async (path, body) => {
  const r = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  if (!r.ok) throw new Error('Server error ' + r.status);
  return r.json();
};

export default function TimeBasedPanel({ user, isSubscribed, userCredits }) {
  const [f, setF] = useState({ asset: 'Nifty', lots: 1, entry: '09:20', exit: '15:15', from: '', to: '', osl: '', otp: '', slip: 0 });
  const [legs, setLegs] = useState([{ ...NEW_LEG }]);
  const [days, setDays] = useState([]);
  const [dtes, setDtes] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [res, setRes] = useState(null);

  const inp = (k, props) => <input className={box} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />;
  const sel = (k, list, num) => <select className={box} value={f[k]} onChange={(e) => setF({ ...f, [k]: num ? Number(e.target.value) : e.target.value })}>{opts(list)}</select>;
  const setLeg = (i, k, v) => setLegs((p) => p.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const lin = (i, k) => <input type="number" min="0" className={box} value={legs[i][k]} placeholder="Off" onChange={(e) => setLeg(i, k, e.target.value)} />;
  const lsel = (i, k, list) => <select className={box} value={legs[i][k]} onChange={(e) => setLeg(i, k, e.target.value)}>{opts(list)}</select>;
  const chips = (list, val, set, label) => (
    <div className="flex flex-wrap items-center gap-1"><span className="mr-1 text-[11px] font-semibold text-slate-500">{label}</span>
      {list.map((x) => <button key={x} type="button" onClick={() => set(val.includes(x) ? val.filter((y) => y !== x) : [...val, x])}
        className={'rounded-full border px-2 py-0.5 text-[11px] ' + (val.includes(x) ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-slate-300 bg-white text-slate-600')}>{x}</button>)}
    </div>);

  const run = async () => {
    setErr(''); setRes(null);
    const t = buildText(f, legs);
    if (t.why) { setErr(t.why); return; }
    if (!isSubscribed && userCredits <= 0) { setErr('Insufficient credits. Please recharge first.'); return; }
    try {
      setBusy('Checking');
      const st = await post('/bulk_fast_status');
      if (!st.available) throw new Error('Fast lane is not available: ' + st.reason);
      const chk = (await post('/bulk_fast_check', { prompts: [{ no: 1, raw: t.text }] })).results[0];
      if (!chk.fast) throw new Error('Fast lane cannot run this: ' + chk.reason);
      const job = await post('/bulk_fast_async', { prompts: [{ no: 1, raw: t.text }], fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: N(f.slip), weekdays: days, dtes });
      let p; let fails = 0; const began = Date.now();
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 1500));
        if (Date.now() - began > 15 * 60 * 1000) throw new Error('Timed out');
        try { p = await post('/run_strategy_progress/' + job.job_id); fails = 0; } catch (e) { fails += 1; if (fails >= 10) throw e; continue; }
        if (p.status === 'done' || p.status === 'error') break;
        setBusy((p.message || 'Running') + ' ' + Math.round(p.percent || 0) + '%');
      }
      if (p.status === 'error') throw new Error(p.error || 'Backtest failed');
      const x = p.result.results[0];
      if (x.status !== 'done') throw new Error(x.reason || 'Fast lane could not run this');
      if (!isSubscribed && !(await deductUserCredit(user.uid))) throw new Error('Could not deduct the credit.');
      setRes(x.res);
    } catch (e) { setErr(String(e.message || e)); }
    setBusy('');
  };

  const card = 'rounded-xl border border-slate-200 bg-white p-4';
  const show = (v, s = '') => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN') + s);
  return (
    <div className="mt-4 space-y-3">
      <div className={card + ' grid grid-cols-2 gap-3 md:grid-cols-5'}>
        <F label="Index">{sel('asset', ['Nifty', 'Sensex'])}</F>
        <F label="Lots (all legs)">{sel('lots', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 50], true)}</F>
        <F label="Entry time">{sel('entry', TIMES)}</F>
        <F label="Exit time">{sel('exit', TIMES)}</F>
        <F label="Slippage %">{sel('slip', [0, 0.25, 0.5, 1, 2], true)}</F>
        <F label="From">{inp('from', { type: 'date' })}</F>
        <F label="To">{inp('to', { type: 'date' })}</F>
        <F label="Overall MTM Stop Loss (Rs)">{inp('osl', { type: 'number', min: 0, placeholder: 'Off' })}</F>
        <F label="Overall MTM Target (Rs)">{inp('otp', { type: 'number', min: 0, placeholder: 'Off' })}</F>
      </div>
      <div className={card + ' flex flex-wrap gap-4'}>
        {chips(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], days, setDays, 'Weekday (none = all)')}
        {chips([0, 1, 2, 3, 4], dtes, setDtes, 'DTE (none = all)')}
      </div>
      {legs.map((l, i) => (
        <div key={i} className={card}>
          <div className="mb-2 flex items-center justify-between"><b className="text-[13px]">Leg {i + 1} (Sell)</b>
            {legs.length > 1 ? <button type="button" className="text-[12px] font-semibold text-red-600" onClick={() => setLegs(legs.filter((_, j) => j !== i))}>Remove</button> : null}</div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            <F label="CE / PE">{lsel(i, 'ty', ['CE', 'PE'])}</F>
            <F label="Strike by">{lsel(i, 'mode', [['strike', 'ATM / ITM / OTM'], ['closest', 'Closest premium'], ['range', 'Premium range']])}</F>
            {l.mode === 'strike' ? <F label="Strike">{lsel(i, 'strike', Array.from({ length: 21 }, (_, k) => [k - 10, k === 10 ? 'ATM' : (k < 10 ? 'ITM' : 'OTM') + Math.abs(k - 10)]))}</F> : null}
            {l.mode === 'closest' ? <F label="Premium">{lin(i, 'prem')}</F> : null}
            {l.mode === 'range' ? <><F label="Premium from">{lin(i, 'lo')}</F><F label="Premium to">{lin(i, 'hi')}</F></> : null}
            <F label="Stop Loss">{lin(i, 'sl')}</F><F label="SL unit">{lsel(i, 'slU', UNITS)}</F>
            <F label="Target">{lin(i, 'tp')}</F><F label="Target unit">{lsel(i, 'tpU', UNITS)}</F>
            <F label="After SL">{lsel(i, 'afterSl', [['', 'Nothing'], ['Re-entry', 'Re-entry'], ['Re-execute', 'Re-execute']])}</F>
            <F label="Times (SL)">{lsel(i, 'slN', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])}</F>
            <F label="After Target">{lsel(i, 'afterTp', [['', 'Nothing'], ['Re-entry', 'Re-entry'], ['Re-execute', 'Re-execute']])}</F>
            <F label="Times (Target)">{lsel(i, 'tpN', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])}</F>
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
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={legs.length >= 50} onClick={() => setLegs([...legs, { ...NEW_LEG, ty: legs[legs.length - 1].ty === 'CE' ? 'PE' : 'CE' }])} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[12px] font-semibold">+ Add leg</button>
        <button type="button" disabled={!!busy} onClick={run} className="rounded-lg bg-slate-900 px-5 py-2 text-[12px] font-semibold text-white disabled:opacity-50">{busy || (isSubscribed ? 'Run Fast lane backtest (Free)' : 'Run Fast lane backtest (1 Credit)')}</button>
      </div>
      {err ? <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-[13px] font-semibold text-red-700">{err}</div> : null}
      <TimeFactory f={f} legs={legs} days={days} dtes={dtes} buildText={buildText} user={user} isSubscribed={isSubscribed} userCredits={userCredits} />
      {res ? (
        <div className={card}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[['Net P&L (Rs)', show(res.pnl)], ['Trades', show(res.trades)], ['Trade win', show(res.tradeWin, '%')], ['Day win', show(res.dayWin, '%')],
              ['Max drawdown', show(res.maxDD)], ['R / MDD', show(res.rmdd)], ['Profit factor', show(res.pf)], ['Worst day', show(res.worstDay)]].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-slate-50 p-3"><div className="text-[11px] text-slate-500">{k}</div><div className="text-[16px] font-bold">{v}</div></div>))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.entries(res.monthly || {}).map(([m, v]) => <span key={m} className={'rounded-md border px-2 py-1 text-[11px] font-semibold ' + (v >= 0 ? 'border-emerald-200 text-emerald-700' : 'border-red-200 text-red-700')}>{m}: {show(v)}</span>)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
