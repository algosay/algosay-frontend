/* TBWOW_V2 TIMEBASKET_V3 - Time Based: sidebar (folders, baskets) + Single Strategy | Basket tabs. Writes the exact Fast lane text, no AI call. */
import React, { useState, useEffect, useRef } from 'react';
import { API } from './bulkPipeline';
import { deductUserCredit } from '../firebase';
import TimeBasket from './TimeBasket';
import TimeSidebar from './TimeSidebar';
import LegsEditor from './TimeLegs'; // TIMEBASKET_V7B
import * as store from './tbStore';
import { analyze, ReportBody } from './PortfolioView'; // TBREPORT_V1
import TimeFuture from './TimeFuture'; // FUTURE_TIME_V1

// TBMONTHLY_V1
const STEP = { Nifty: 50, Sensex: 100, Banknifty: 100, Finnifty: 50, Midcpnifty: 25, Bankex: 100 };
const isWeekly = (a) => a === 'Nifty' || a === 'Sensex';
const LOT = { Nifty: 65, Sensex: 20, Banknifty: 30, Finnifty: 60, Midcpnifty: 120, Bankex: 30 }; // TIMEBASKET_V14 current lot sizes
const pad = (n) => String(n).padStart(2, '0');
const TIMES = Array.from({ length: 374 }, (_, i) => { const m = 556 + i; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); });
const ampm = (t) => { const [h, m] = t.split(':').map(Number); return (h % 12 || 12) + ':' + pad(m) + ' ' + (h >= 12 ? 'PM' : 'AM'); };
const dmy = (d) => d.split('-').reverse().join('.');
const N = (v) => (Number(v) > 0 ? Number(v) : 0);
const NEW_LEG = { ty: 'CE', mode: 'strike', strike: 0, prem: 100, lo: 50, hi: 100, sl: '', slU: '%', tp: '', tpU: '%',
  afterSl: '', slN: 1, afterTp: '', tpN: 1, trX: '', trY: '', trU: '%', cost: '', costU: '%', lkA: '', lkB: '', lkC: '', lkD: '', lkU: '%', side: 'Sell' }; // BUYLEG_V2
const u = (x) => (x === '%' ? '% of premium' : ' points');

function buildText(f, legs) {
  if (f.exit <= f.entry) return { why: 'Exit time must be after entry time.' };
  if (!f.from || !f.to || f.from > f.to) return { why: 'Select a valid From and To date.' };
  const lot = f.lots + (f.lots > 1 ? ' Lots' : ' Lot');
  const out = [
    'Asset & Timeframe: ' + f.asset + (isWeekly(f.asset) ? ' | Weekly expiry' : ' | Monthly expiry') + ' | Intraday | ' + lot + ' (' + legs.map((l) => l.ty + (l.side === 'Buy' ? ' Long' : ' Short')).join(' + ') + ') | All days' + (isWeekly(f.asset) ? ' (4 DTE to 0 DTE)' : ''),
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
    const qty = (Number(f.lots) || 1) * LOT[f.asset];
    const pts = (v) => Math.round((N(v) / qty) * 20) / 20;
    if (l.slU === 'mtm' || l.tpU === 'mtm') return bad('choose % or Points, then use the MTM chip.');
    if (N(l.mtmSl) && N(l.sl)) return bad('use either SL or MTM SL, not both.');
    if (N(l.mtmTp) && N(l.tp)) return bad('use either Target or MTM Target, not both.');
    if ((N(l.mtmSl) && !pts(l.mtmSl)) || (N(l.mtmTp) && !pts(l.mtmTp))) return bad('MTM amount is too small for ' + qty + ' qty.');
    const sl = N(l.mtmSl) ? pts(l.mtmSl) : N(l.sl); const tp = N(l.mtmTp) ? pts(l.mtmTp) : N(l.tp);
    const slU = N(l.mtmSl) ? 'pts' : l.slU; const tpU = N(l.mtmTp) ? 'pts' : l.tpU;
    /* BUYFEAT_FE_V1: Buy leg may carry trail / SL to cost / lock and trail / re-entry (backend BUYFEAT_V1) */
    out.push('Leg ' + (i + 1) + ' (' + l.ty + '): ' + (l.side === 'Buy' ? 'Buy ' : 'Sell ') + strike + ', ' + lot + '.');
    out.push('   - ' + (tp ? 'Target: ' + tp + u(tpU) : 'Target: No target') + ' | ' + (sl ? 'Stop Loss: ' + sl + u(slU) : 'Stop Loss: No stop loss'));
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
  /* BUYLEG_V3: Overall MTM SL / Target now works with Buy legs in Fast lane */
  out.push('Risk Management: ' + (N(f.osl) ? 'Overall MTM Stop Loss ' + ovWord(N(f.osl), f.oslu) : 'no overall MTM stop loss') + '; ' + (N(f.otp) ? 'Overall MTM Target ' + ovWord(N(f.otp), f.otpu) + '.' : 'no overall MTM target.'));
  out.push('Exit Rule: Square-off all open positions at ' + f.exit + ' (' + ampm(f.exit) + ').');
  out.push('Period: ' + dmy(f.from) + ' to ' + dmy(f.to));
  return { text: out.join('\n') };
}

/* UNITS_V1: overall MTM SL / Target unit (Rs / Pts / %) - exact wording the fast lane parser accepts */
export function ovWord(v, unit) {
  const x = Number(v);
  if (unit === '%') return x + '%';
  if (unit === 'Pts') return x + ' points';
  return 'Rs ' + x;
}
const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px] text-slate-800';
const F = ({ label, children }) => (<label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{children}</label>);
const opts = (a) => a.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>));
const post = async (path, body) => {
  const r = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  if (!r.ok) throw new Error('Server error ' + r.status);
  return r.json();
};
const card = 'rounded-xl border border-slate-200 bg-white p-3 shadow-sm';
// TIMEBASKET_V10 - shared polish for the Time Based screen
const TB_CSS = `
.tb-root button { transition: background-color .15s, border-color .15s, box-shadow .15s, opacity .15s; }
.tb-root button:not(:disabled):active { transform: translateY(1px); }
.tb-root input:focus, .tb-root select:focus { outline: none; border-color: #6366F1; box-shadow: 0 0 0 3px rgba(99,102,241,.25); }
.tb-root table { font-variant-numeric: tabular-nums; }
.tb-root tbody tr { transition: background-color .12s; }
/* TBUI_V6 compact */
.tb-body select, .tb-body input:not([type=checkbox]) { padding-top: 4px !important; padding-bottom: 4px !important; min-height: 30px; font-size: 12px; }
.tb-body .space-y-4 > * + * { margin-top: 8px !important; }
.tb-body label > span:first-child { margin-bottom: 2px; }
`;
const head = (n, t, h) => (
  <div className="mb-3 flex flex-wrap items-center gap-2">
    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-[12px] font-bold text-white">{n}</span>
    <b className="text-[14px]">{t}</b><span className="text-[11px] text-slate-500">{h}</span>
  </div>
);
const show = (v, s = '') => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN') + s);

export default function TimeBasedPanel({ user, isSubscribed, userCredits, onClose }) { // TBUI_V1
  const uid = user && user.uid;
  const [f, setF] = useState({ asset: 'Nifty', lots: 1, entry: '09:20', exit: '15:15', from: '', to: '', osl: '', otp: '', oslu: 'Rs', otpu: 'Rs', slip: 0 });
  const [legs, setLegs] = useState([{ ...NEW_LEG }]);
  const [days, setDays] = useState([]);
  const [dtes, setDtes] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [res, setRes] = useState(null);
  const [rep, setRep] = useState(null); // TBREPORT_V1
  const [tab, setTab] = useState('single');
  const [idx, setIdx] = useState({ folders: [], baskets: [] });
  const [openId, setOpenId] = useState('');
  const [bk, setBk] = useState({ key: 'scratch', rows: [] });
  const [sbMsg, setSbMsg] = useState('');
  const [idxLoaded, setIdxLoaded] = useState(false); // TIMEBASKET_V9
  const [first, setFirst] = useState('');
  const [sv, setSv] = useState({ folder: '', basket: '', name: '' });
  const [svMsg, setSvMsg] = useState('');
  const [svBusy, setSvBusy] = useState(false);
  const dirty = useRef(false);
  const [side, setSide] = useState(false); // TIMEBASKET_V12 basket drawer
  const [addOpen, setAddOpen] = useState(false);
  const [addErr, setAddErr] = useState('');
  const addRef = useRef(null);
  const [addName, setAddName] = useState(''); // TBUI_V2
  useEffect(() => {
    if (!side) return undefined;
    const esc = (e) => { if (e.key === 'Escape' && e.target.tagName !== 'INPUT') setSide(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [side]);

  const inp = (k, props) => <input className={box} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />;
  const sel = (k, list, num) => <select className={box} value={f[k]} onChange={(e) => setF({ ...f, [k]: num ? Number(e.target.value) : e.target.value })}>{opts(list)}</select>;
  const chips = (list, val, set, label) => (
    <div className="flex flex-wrap items-center gap-1"><span className="mr-1 text-[11px] font-semibold text-slate-500">{label}</span>
      {list.map((x) => <button key={x} type="button" onClick={() => set(val.includes(x) ? val.filter((y) => y !== x) : [...val, x])}
        className={'rounded-full border px-2 py-0.5 text-[11px] ' + (val.includes(x) ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-slate-300 bg-white text-slate-600')}>{x}</button>)}
    </div>);

  /* ---------- baskets (Firestore) ---------- */
  const refresh = async () => {
    if (!uid) return;
    try { setIdx(await store.loadIndex(uid)); setSbMsg(''); setIdxLoaded(true); } catch (e) { setSbMsg('Could not load baskets: ' + (e.message || e)); }
  };
  useEffect(() => { refresh(); /* eslint-disable-next-line */ }, [uid]);
  const ctx = () => ({ from: f.from, to: f.to, slip: f.slip, days, dtes });
  const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { setSbMsg(String(e.message || e)); } };

  const openBasket = async (id, force) => {
    if (!force && dirty.current && !window.confirm('The open basket has unsaved changes. Open another basket and lose them?')) return;
    setSbMsg('Opening...');
    const d = await store.loadBasket(uid, id);
    if (d.ctx) {
      setF((p) => ({ ...p, from: d.ctx.from || p.from, to: d.ctx.to || p.to, slip: d.ctx.slip === undefined ? p.slip : d.ctx.slip }));
      setDays(d.ctx.days || []); setDtes(d.ctx.dtes || []);
    }
    dirty.current = false;
    setBk({ key: id + ':' + Date.now(), rows: d.rows });
    setOpenId(id); setTab('basket'); setSbMsg(''); setSide(false);
  };
  const saveOpen = async (rows) => { await store.saveBasket(uid, openId, rows, ctx()); await refresh(); };
  const saveNew = async (name, folder, rows) => {
    const nm = String(name || '').trim().slice(0, 40);
    if (!nm) throw new Error('Type a basket name.');
    const b = await store.createBasket(uid, nm, folder);
    await store.saveBasket(uid, b.id, rows, ctx());
    await refresh();
    dirty.current = false;
    setOpenId(b.id); setBk({ key: b.id + ':' + Date.now(), rows });
  };
  const startFirst = guard(async () => {
    const nm = first.trim().slice(0, 40);
    if (!nm) return;
    const fo = await store.createFolder(uid, 'My Strategies');
    const b = await store.createBasket(uid, nm, fo.id);
    setFirst('');
    await refresh();
    await openBasket(b.id, false);
  });
  const sbOpen = guard((id) => openBasket(id, false));
  const sbCreateFolder = guard(async (nm) => { await store.createFolder(uid, nm); await refresh(); });
  const sbCreateBasket = guard(async (nm, folder) => { const b = await store.createBasket(uid, nm, folder); await refresh(); await openBasket(b.id, false); });
  const sbRenameFolder = guard(async (id, nm) => { await store.renameFolder(uid, id, nm); await refresh(); });
  const sbDeleteFolder = guard(async (id) => { await store.deleteFolder(uid, id, idx.baskets); await refresh(); });
  const sbRenameBasket = guard(async (id, nm) => { await store.renameBasket(uid, id, nm); await refresh(); });
  const sbMove = guard(async (id, folder) => { await store.moveBasket(uid, id, folder); await refresh(); });
  const sbDeleteBasket = guard(async (id) => {
    await store.deleteBasket(uid, id);
    if (id === openId) { setOpenId(''); dirty.current = false; setBk({ key: 'scratch' + Date.now(), rows: [] }); }
    await refresh();
  });

  const moveRows = async (id, moved) => { await store.appendRows(uid, id, moved, ctx()); await refresh(); };

  /* ---------- single strategy run ---------- */
  const run = async () => {
    setErr(''); setRes(null); setRep(null); setSvMsg('');
    const t = buildText(f, legs);
    if (t.why) { setErr(t.why); return; }
    if (!isSubscribed && userCredits <= 0) { setErr('Insufficient credits. Please recharge first.'); return; }
    try {
      setBusy('Checking');
      const st = await post('/bulk_fast_status');
      if (!st.available) throw new Error('Fast lane is not available: ' + st.reason);
      const chk = (await post('/bulk_fast_check', { prompts: [{ no: 1, raw: t.text }] })).results[0];
      if (!chk.fast) throw new Error('Fast lane cannot run this: ' + chk.reason);
      /* TWOSTEP_V1: summary first, full report after */
      const req = { prompts: [{ no: 1, raw: t.text }], fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: N(f.slip), weekdays: days, dtes };
      const runJob = async (extra, label, showPct) => {
        const job = await post('/bulk_fast_async', { ...req, ...extra });
        let p; let fails = 0; const began = Date.now();
        setBusy(label);
        for (;;) {
          await new Promise((ok) => setTimeout(ok, 600));
          if (Date.now() - began > 15 * 60 * 1000) throw new Error('Timed out');
          try { p = await post('/run_strategy_progress/' + job.job_id); fails = 0; } catch (e) { fails += 1; if (fails >= 20) throw e; continue; }
          if (p.status === 'done' || p.status === 'error') break;
          if (showPct) setBusy(label + ' ' + Math.round(p.percent || 0) + '%');
        }
        if (p.status === 'error') throw new Error(p.error || 'Backtest failed');
        const out = p.result.results[0];
        if (out.status !== 'done') throw new Error(out.reason || 'Fast lane could not run this');
        return out;
      };
      const x = await runJob({ portfolio: false }, 'Running', true);
      if (!isSubscribed && !(await deductUserCredit(user.uid))) throw new Error('Could not deduct the credit.');
      setRes(x.res);
      if (x.res.trades) {
        try {
          const y = await runJob({ portfolio: true, rebuildOnly: true }, 'Summary ready. Building full report...', false);
          if (y.run && y.run.payload) setRep(analyze([{ name: y.run.name, color: '#1d4ed8', margin: y.run.summary.margin, trades: y.run.payload.trades || [], mtm: y.run.payload.mtm || {} }], false, 0));
        } catch (e2) { setErr('Summary is ready, but the full report failed: ' + (e2.message || e2)); }
      }
    } catch (e) { setErr(String(e.message || e)); }
    setBusy('');
  };

  /* ---------- save the single strategy into a basket ---------- */
  const saveSingle = async () => {
    setSvMsg('');
    const t = buildText(f, legs);
    if (t.why) { setSvMsg(t.why); return; }
    if (!uid) { setSvMsg('Please log in.'); return; }
    setSvBusy(true);
    try {
      let id = sv.basket;
      if (!id) {
        const nm = sv.name.trim().slice(0, 40);
        if (!nm) throw new Error('Pick a basket or type a new basket name.');
        id = (await store.createBasket(uid, nm, sv.folder)).id;
      }
      if (id === openId && dirty.current && !window.confirm('The open basket has unsaved changes that will be lost when this strategy is added. Continue?')) { setSvBusy(false); return; }
      const row = { no: 0, asset: f.asset, entry: f.entry, exit: f.exit, sl: '', tp: '', lots: f.lots, osl: f.osl, otp: f.otp, oslu: f.oslu, otpu: f.otpu, legs: legs.map((l) => ({ ...l })), res, before: null, why: '' };
      const out = await store.appendRows(uid, id, [row], ctx());
      await refresh();
      if (id === openId) await openBasket(id, true);
      setSv((p) => ({ ...p, basket: id, name: '' }));
      setSvMsg('Saved. Basket now has ' + out.count + ' strateg' + (out.count === 1 ? 'y' : 'ies') + '.' + (out.cleared ? ' Its dates differ from the basket, so run it again from the Basket tab.' : ''));
    } catch (e) { setSvMsg(String(e.message || e)); }
    setSvBusy(false);
  };

  /* ---------- shared form pieces ---------- */
  const indexBlock = (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <F label="Index">{sel('asset', ['Nifty', 'Sensex', 'Banknifty', 'Finnifty', 'Midcpnifty', 'Bankex'])}</F>
      <F label="Lots (all legs)">{sel('lots', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 50], true)}</F>
      <F label="Expiry / type"><div className={box + ' bg-slate-50'}>{isWeekly(f.asset) ? 'Weekly' : 'Monthly'}, Intraday, Sell / Buy</div></F>
    </div>);
  const periodBlock = (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <F label="From">{inp('from', { type: 'date' })}</F>
        <F label="To">{inp('to', { type: 'date' })}</F>
        <F label="Slippage %">{sel('slip', [0, 0.25, 0.5, 1, 2], true)}</F>
      </div>
      <div className="flex flex-wrap gap-4">
        {chips(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], days, setDays, 'Weekday (none = all)')}
        {chips([0, 1, 2, 3, 4], dtes, setDtes, 'DTE (none = all)')}
      </div>
    </div>);
  const timeBlock = (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <F label="Entry time">{sel('entry', TIMES)}</F>
      <F label="Exit time">{sel('exit', TIMES)}</F>
      <F label="Overall MTM Stop Loss"><div className="flex gap-1"><div className="min-w-0 flex-1">{inp('osl', { type: 'number', min: 0, placeholder: 'Off' })}</div><div className="w-[68px] shrink-0">{sel('oslu', ['Rs', 'Pts', '%'])}</div></div></F>
      <F label="Overall MTM Target"><div className="flex gap-1"><div className="min-w-0 flex-1">{inp('otp', { type: 'number', min: 0, placeholder: 'Off' })}</div><div className="w-[68px] shrink-0">{sel('otpu', ['Rs', 'Pts', '%'])}</div></div></F>
    </div>);
  const legsBlock = <LegsEditor legs={legs} onChange={setLegs} qty={f.lots * LOT[f.asset]} />;

  const svList = idx.baskets.filter((b) => (b.folder || '') === sv.folder || (!sv.folder && !idx.folders.some((x) => x.id === b.folder)));
  const active = idx.baskets.find((b) => b.id === openId) || null;
  const tabBtn = (k, label) => (
    <button key={k} type="button" onClick={() => setTab(k)} className={'rounded-lg px-5 py-2 text-[13px] font-bold transition ' + (tab === k ? 'bg-white text-indigo-700 shadow' : 'text-white/80 hover:bg-white/15')}>{label}</button>
  );

  const closeTb = () => {
    if (onClose) { onClose(); return; }
    const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === 'AI Prompt');
    if (b) b.click();
  };
  const sLeg = (l) => {
    const n = Number(l.strike) || 0;
    const k = l.mode === 'closest' ? 'premium ~' + (l.prem || '?') : l.mode === 'range' ? 'premium ' + (l.lo || '?') + ' to ' + (l.hi || '?') : (n === 0 ? 'ATM' : (n < 0 ? 'ITM' : 'OTM') + Math.abs(n));
    const un = (x) => (x === '%' ? '%' : ' pts');
    const risk = [];
    if (l.mtmSl) risk.push('SL Rs ' + l.mtmSl); else if (l.sl) risk.push('SL ' + l.sl + un(l.slU));
    if (l.mtmTp) risk.push('Target Rs ' + l.mtmTp); else if (l.tp) risk.push('Target ' + l.tp + un(l.tpU));
    if (l.trX && l.trY) risk.push('Trail SL');
    if (l.cost) risk.push('SL to cost');
    if (l.lkA) risk.push('Lock and trail');
    if (l.afterSl) risk.push(l.afterSl + ' x' + l.slN + ' after SL');
    if (l.afterTp) risk.push(l.afterTp + ' x' + l.tpN + ' after Target');
    return { head: (l.side === 'Buy' ? 'Buy ' : 'Sell ') + l.ty + ' ' + k, risk };
  };
  const sumLegs = legs.map(sLeg);
  const lotTxt = f.lots + (Number(f.lots) > 1 ? ' lots' : ' lot');
  const hdr = { background: 'linear-gradient(90deg,#312E81,#5B21B6)' }; // TBUI_V1
  const addNow = (keep) => {
    if (!addName.trim()) { setAddErr('Enter a strategy name.'); return; } // TBUI_V7
    const m = addRef.current ? addRef.current(addName) : 'Open the Basket tab first.';
    if (m) { setAddErr(m); return; }
    setAddErr('');
    setAddName('');
    if (!keep) setAddOpen(false);
  };

  return (
    <div className="tb-root fixed inset-0 overflow-auto bg-slate-100" style={{ zIndex: 9000 }}>
      <style>{TB_CSS}</style>
      <style>{'/* TBUI_V5 */ .tb-body .sticky:not(aside):not(thead),.tb-body [style*="sticky"]:not(thead){position:static!important}'}</style>
      <style>{'@keyframes tbSlide{from{transform:translateX(-100%)}to{transform:none}}'}</style>
      <div style={{ display: side ? 'block' : 'none', position: 'fixed', inset: 0, zIndex: 10000 }}>
        <div onClick={() => setSide(false)} style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.45)' }} />
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: 'min(272px, 88vw)', overflowY: 'auto', background: '#FFFFFF', boxShadow: '0 0 30px rgba(0,0,0,0.3)', animation: 'tbSlide .18s ease-out' }}>
          <button type="button" onClick={() => setSide(false)} className="block w-full cursor-pointer px-4 py-2 text-right text-[12px] font-bold text-slate-600 hover:bg-slate-100">&times; Close</button>
          <TimeSidebar folders={idx.folders} baskets={idx.baskets} activeId={openId} error={sbMsg}
            onOpen={sbOpen} onCreateFolder={sbCreateFolder} onCreateBasket={sbCreateBasket} onRenameFolder={sbRenameFolder} onDeleteFolder={sbDeleteFolder}
            onRenameBasket={sbRenameBasket} onMoveBasket={sbMove} onDeleteBasket={sbDeleteBasket} />
        </div>
      </div>

      <div className="sticky top-0 flex flex-wrap items-center gap-3 px-4 py-3 text-white shadow-lg" style={{ ...hdr, zIndex: 20 }}>
        <div className="mr-2">
          <div className="text-[16px] font-extrabold leading-tight">Time Based Backtest</div>
          <div className="text-[11px] text-indigo-200">Pick the time, legs and risk. Fast lane gives the full report in seconds.</div>
        </div>
        <div className="inline-flex rounded-xl bg-white/15 p-1">
          {tabBtn('single', 'Single Strategy')}
          {tabBtn('basket', 'Basket' + (active ? ': ' + active.name : ''))}
          {tabBtn('future', 'Future')}
        </div>
        <button type="button" onClick={() => setSide(true)} className="cursor-pointer rounded-xl bg-white/15 px-4 py-2 text-[13px] font-bold text-white hover:bg-white/25">&#9776; Baskets ({idx.baskets.length})</button>
        {sbMsg && !side ? <span role="alert" className="rounded bg-white/90 px-2 py-1 text-[12px] font-semibold text-red-700">{sbMsg}</span> : null}
        <button type="button" onClick={closeTb} className="ml-auto cursor-pointer rounded-xl border border-white/40 px-4 py-2 text-[13px] font-bold text-white hover:bg-white/15">&#10005; Close</button>
      </div>

      <div className="tb-body w-full space-y-2 px-3 py-2">
        {idxLoaded && !idx.folders.length && !idx.baskets.length && !openId ? (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-5">
            <div className="text-[15px] font-bold text-slate-900">Welcome. Set up your first basket</div>
            <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-[12px] text-slate-600">
              <li>Name your basket below. We create a folder for it.</li>
              <li>Add strategies one by one, or bulk generate many at once.</li>
              <li>Run all, click a row for its report, then Save.</li>
            </ol>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input className={box + ' !w-64'} maxLength={40} placeholder="Basket name, for example NIFTY 13:15" value={first} onChange={(e) => setFirst(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') startFirst(); }} />
              <button type="button" disabled={!first.trim()} onClick={startFirst} className="rounded-lg bg-indigo-600 px-5 py-2 text-[12px] font-bold text-white disabled:opacity-50">Create my first basket</button>
            </div>
          </div>
        ) : null}

        <div style={{ display: tab === 'single' ? undefined : 'none' }}>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-2">
              {(() => {
                const m = (t) => { const [h, n] = String(t).split(':').map(Number); return h * 60 + n; };
                const pos = (t) => Math.max(0, Math.min(100, ((m(t) - 555) / 375) * 100));
                const held = Math.max(0, m(f.exit) - m(f.entry));
                const make = (list) => setLegs(list.map(([ty, strike, side]) => ({ ...NEW_LEG, ty, strike, side: side || 'Sell' })));
                return (
                  <div className={card}>
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <b className="text-slate-700">Quick start</b>
                      {[['Short Straddle', [['CE', 0], ['PE', 0]]], ['Short Strangle (OTM2)', [['CE', 2], ['PE', 2]]], ['CE Sell', [['CE', 0]]], ['PE Sell', [['PE', 0]]], ['Iron Fly (OTM6 wings)', [['CE', 0], ['PE', 0], ['CE', 6, 'Buy'], ['PE', 6, 'Buy']]], ['CE Buy', [['CE', 0, 'Buy']]], ['PE Buy', [['PE', 0, 'Buy']]]].map(([name, list]) => (
                        <button type="button" key={name} className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100" onClick={() => make(list)}>{name}</button>
                      ))}
                      <span className="ml-auto font-semibold text-slate-500">In market: {Math.floor(held / 60)}h {held % 60}m</span>
                    </div>
                    <div className="relative mt-2 h-2 rounded-full bg-slate-100">
                      <div className="absolute h-2 rounded-full bg-gradient-to-r from-indigo-600 to-emerald-500" style={{ left: pos(f.entry) + '%', width: Math.max(0, pos(f.exit) - pos(f.entry)) + '%' }} />
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-slate-400"><span>09:15</span><span className="font-bold text-slate-600">{f.entry} to {f.exit}</span><span>15:30</span></div>
                  </div>);
              })()}
              <div className={card}>{head('1', 'Setup', 'Index, dates, entry and exit time, overall risk')}<div className="space-y-4">{indexBlock}{periodBlock}{timeBlock}</div></div>
              <div className={card}>{head('2', 'Legs', 'Strike, SL, Target, re-entry, trail')}{legsBlock}</div>
              <div className={card}>
                {head('3', 'Save to basket', 'Keep this strategy in a folder and basket')}
                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-44"><F label="Folder"><select className={box} value={sv.folder} onChange={(e) => setSv({ folder: e.target.value, basket: '', name: '' })}><option value="">Unfiled</option>{idx.folders.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></F></div>
                  <div className="w-52"><F label="Basket"><select className={box} value={sv.basket} onChange={(e) => setSv({ ...sv, basket: e.target.value })}><option value="">+ New basket</option>{svList.map((b) => <option key={b.id} value={b.id}>{b.name + ' (' + (b.count || 0) + ')'}</option>)}</select></F></div>
                  {!sv.basket ? <div className="w-48"><F label="New basket name"><input className={box} maxLength={40} value={sv.name} onChange={(e) => setSv({ ...sv, name: e.target.value })} /></F></div> : null}
                  <button type="button" disabled={svBusy} onClick={saveSingle} className="rounded-lg bg-indigo-600 px-5 py-2 text-[12px] font-semibold text-white disabled:opacity-50">{svBusy ? 'Saving...' : 'Save to basket'}</button>
                </div>
                {svMsg ? <div className="mt-2 text-[12px] font-semibold text-slate-700">{svMsg}</div> : null}
              </div>
            </div>
            <aside className="self-start lg:sticky lg:top-24">
              <div className="overflow-hidden rounded-xl border border-indigo-100 bg-white shadow-sm">
                <div className="px-4 py-2 text-[12px] font-bold tracking-wider text-white" style={hdr}>YOUR STRATEGY</div>
                <div className="space-y-2 p-4 text-[13px] text-slate-700">
                  <div className="font-bold text-slate-900">{f.asset} | {isWeekly(f.asset) ? 'Weekly' : 'Monthly'} | {legs.every((l) => l.side === 'Buy') ? 'Buy' : legs.some((l) => l.side === 'Buy') ? 'Sell + Buy' : 'Sell'} | {lotTxt}</div>
                  <div>Enter <b>{f.entry}</b>, exit <b>{f.exit}</b></div>
                  <div className="text-[12px] text-slate-500">{f.from && f.to ? f.from + ' to ' + f.to : 'Select From and To date'}</div>
                  {sumLegs.map((s, i) => (
                    <div key={i} className="rounded-lg bg-indigo-50 px-3 py-2">
                      <div className="font-semibold text-indigo-900">L{i + 1}: {s.head}</div>
                      <div className="text-[11px] text-slate-600">{s.risk.length ? s.risk.join(' | ') : 'No SL or Target'}</div>
                    </div>
                  ))}
                  <div className="text-[12px] text-slate-600">Overall MTM: {(N(f.osl) ? 'SL ' + ovWord(N(f.osl), f.oslu) : 'SL off') + ' | ' + (N(f.otp) ? 'Target ' + ovWord(N(f.otp), f.otpu) : 'Target off')}</div>
                  <button type="button" disabled={!!busy} onClick={run} className="w-full rounded-lg px-5 py-3 text-[13px] font-bold text-white shadow disabled:opacity-50" style={{ background: 'linear-gradient(90deg,#059669,#10B981)' }}>{busy || (isSubscribed ? 'Run Fast lane backtest (Free)' : 'Run Fast lane backtest (1 Credit)')}</button>
                </div>
              </div>
            </aside>
          </div>
          {err ? <div role="alert" className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-[13px] font-semibold text-red-700">{err}</div> : null}
          {/* SKIPDAY_V1 */}
          {res && res.skipped && res.skipped.length ? (
            <div className="mt-2 text-[11px] text-slate-500" title={res.skipped.map(dmy).join(', ')}>
              {res.skipped.length} day{res.skipped.length > 1 ? 's' : ''} skipped (no traded price for the strike at entry time): {res.skipped.slice(0, 5).map(dmy).join(', ')}{res.skipped.length > 5 ? ' +' + (res.skipped.length - 5) + ' more' : ''}
            </div>
          ) : null}
          {rep ? (
            <div className="mt-4"><ReportBody A={rep} strats={rep.strats} tight /></div>
          ) : res ? (
            <div className={card + ' mt-3'}>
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

        {tab === 'future' ? <TimeFuture user={user} isSubscribed={isSubscribed} userCredits={userCredits} /> : null}

        <div className="flex flex-col gap-3" style={{ display: tab === 'basket' ? 'flex' : 'none' }}>
          {/* TBLAYOUT_V1 */}{/* TBLAYOUT_V2 */}
          <div className={card + ' flex flex-wrap items-center gap-3'} style={{ order: 10 }}>
            <b className="text-[13px] text-slate-800">Backtest period</b>
            {['from', 'to'].map((k) => <label key={k} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-bold uppercase text-slate-500">{k}<input type="date" className="bg-transparent text-[13px] font-semibold text-slate-800" value={f[k]} onChange={(e) => { const v = e.target.value; setF((p) => ({ ...p, [k]: v })); }} /></label>)}
            {[['1M', 1], ['3M', 3], ['6M', 6], ['1Y', 12]].map(([label, n]) => <button type="button" key={label} className="rounded-full border border-indigo-200 px-3 py-1 text-[12px] font-bold text-indigo-700 hover:bg-indigo-50" onClick={() => { const end = f.to ? new Date(f.to) : new Date(); const start = new Date(end); start.setMonth(start.getMonth() - n); const iso = (d) => d.toISOString().slice(0, 10); setF((p) => ({ ...p, from: iso(start), to: iso(end) })); }}>{label}</button>)}
            <span className="ml-auto" /><div id="tb-results-slot" className="flex flex-wrap items-center gap-2" />{/* TBSLOT_V1 */}
          </div>
          <div className={card + ' flex flex-wrap items-center gap-3'} style={{ order: 4, display: 'none' }}>
            <button type="button" onClick={() => { setAddErr(''); setAddOpen(true); }} className="cursor-pointer rounded-lg px-5 py-2 text-[13px] font-bold text-white shadow" style={hdr}>+ Add Strategy</button>
            <span className="text-[12px] text-slate-500">Opens the same form as Single Strategy. Add as many strategies as you want to this basket.</span>
          </div>
          <TimeBasket key={bk.key} f={{ ...f, slip: 0 }} legs={legs} days={[]} dtes={[]} buildText={buildText} user={user} isSubscribed={isSubscribed} userCredits={userCredits}
            basket={active} folders={idx.folders} baskets={idx.baskets} onMove={moveRows} initialRows={bk.rows} onRename={sbRenameBasket} onRemove={sbDeleteBasket} onDirty={(d) => { dirty.current = d; }} onSave={saveOpen} onSaveNew={saveNew} addRef={addRef} onAdd={() => { setAddErr(''); setAddOpen(true); }} />
        </div>
      </div>

      {addOpen ? (
        <div style={{ position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(15,23,42,0.55)', overflowY: 'auto' }} onClick={() => setAddOpen(false)}>
          <div className="mx-auto my-6 w-[min(96vw,1100px)] overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 text-white" style={hdr}>
              <div className="text-[15px] font-bold">Add strategy to {active ? active.name : 'this basket'}</div>
              <button type="button" onClick={() => setAddOpen(false)} className="cursor-pointer rounded px-2 text-[20px] leading-none hover:bg-white/20">&times;</button>
            </div>
            <div className="space-y-4 bg-slate-50 p-4">
              <label className={card + ' block'}><span className="mb-1 block text-[12px] font-bold text-slate-700">Strategy name (required)</span><input className="w-full rounded-md border border-slate-300 px-3 py-2 text-[13px]" maxLength={40} placeholder="Example: Morning straddle" value={addName} onChange={(e) => setAddName(e.target.value)} /></label>
              <div className={card}>{head('1', 'Setup', 'Index, lots, entry and exit time, overall risk. Dates come from Backtest period.')}<div className="space-y-4">{indexBlock}{timeBlock}</div></div>
              <div className={card}>{head('2', 'Legs', 'Strike, SL, Target, re-entry, trail')}{legsBlock}</div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 p-3">
              {addErr ? <span role="alert" className="mr-auto text-[12px] font-semibold text-red-700">{addErr}</span> : null}
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-[12px] font-bold text-slate-700">Cancel</button>
              
              <button type="button" onClick={() => addNow(false)} className="rounded-lg px-5 py-2 text-[12px] font-bold text-white" style={hdr}>Add to basket</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
