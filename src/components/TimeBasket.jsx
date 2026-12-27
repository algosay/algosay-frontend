/* TBWOW_V2 TIMEBASKET_V3 - Generator + basket list. Save / load in a basket. Click a run strategy: full Portfolio report with Prev / Next. */
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { API } from './bulkPipeline';
import { collection, doc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { deductUserCredit } from '../firebase';
import { analyze, ReportBody } from './PortfolioView';
import { CombinedMatrix } from './BulkStrategyRunner'; // TIMEREPORT_V11
import EditModal from './TimeEditModal'; // TIMEBASKET_V4
import LegsEditor from './TimeLegs'; // TBBULK_V1
import { savePfRun, pfFolders, pfCount } from './tbPortfolio'; // TIMEBASKET_V6

// TBSLOT_V1 - renders children inside the Backtest period row (#tb-results-slot); falls back to the original place
const TbSlot = ({ children }) => {
  const [el, setEl] = useState(null);
  useEffect(() => { setEl(document.getElementById('tb-results-slot')); });
  return el ? createPortal(children, el) : <>{children}</>;
};

// TBPROG_V1 - time-based animated progress bar for the "Open as Portfolio" report build
const PfProgress = ({ n }) => {
  const [t, setT] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setT((Date.now() - t0) / 1000), 100);
    return () => clearInterval(id);
  }, []);
  const tau = Math.max(3, (n || 1) * 0.6);
  const pct = Math.min(95, 95 * (1 - Math.exp(-t / tau)));
  const stages = ['Loading basket data', 'Building trades for ' + (n || 0) + ' strategies', 'Combining into portfolio', 'Generating report'];
  const si = pct < 12 ? 0 : pct < 55 ? 1 : pct < 80 ? 2 : 3;
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <style>{'@keyframes tbprogShine{0%{background-position:0 0}100%{background-position:40px 0}}'}</style>
      <div className="mb-1 text-[14px] font-semibold text-slate-800">{stages[si]}...</div>
      <div className="mb-3 text-[12px] text-slate-500">Step {si + 1} of {stages.length} | {Math.floor(t)}s</div>
      <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200">
        <div style={{ width: pct + '%', height: '100%', borderRadius: 999, transition: 'width 0.2s linear', backgroundColor: '#1d4ed8', backgroundImage: 'linear-gradient(45deg, rgba(255,255,255,.25) 25%, transparent 25%, transparent 50%, rgba(255,255,255,.25) 50%, rgba(255,255,255,.25) 75%, transparent 75%)', backgroundSize: '40px 40px', animation: 'tbprogShine 1s linear infinite' }} />
      </div>
      <div className="mt-2 text-[12px] font-semibold text-slate-700">{Math.floor(pct)}%</div>
      {t > 20 ? <div className="mt-2 text-[11px] text-slate-400">Large basket, almost there. Please keep this window open.</div> : null}
    </div>
  );
};


const MAX = 2000; // TBBIG_V1
const CHUNK = 500; // TBFAST_V1 - bigger batches for Run all (was 50): fewer jobs, less startup/poll/re-render overhead
const LO = 556;
const HI = 929;
const GREEN = '#1F9D6B';
const RED = '#D64545';
const mins = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const clamp = (m) => Math.max(LO, Math.min(HI, m));
const list = (s) => String(s).split(',').map((x) => x.trim()).filter((x) => Number(x) > 0);
const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px]';
const mini = 'w-full rounded border border-slate-300 bg-white px-1 py-1 text-[11px]';
const btn = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50';
const card = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm';
// TIMEBASKET_V10
// TIMEBASKET_V7 - icon buttons
const Ic = ({ d }) => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const IC_REP = 'M5 20V11M12 20V4M19 20v-6';
const IC_EDIT = 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z';
const IC_COPY = 'M8 8h12v12H8zM4 16V4h12';
const IC_DEL = 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13';
const ibtn = 'inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40';
const fmt = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN'));
// TIMEBASKET_V9 - one-click generator presets
const PRESETS = [
  ['Afternoon scan', { from: '13:15', to: '13:59', every: 2, hold: 31, sl: '25,50,75', tp: '' }],
  ['Morning scan', { from: '09:20', to: '10:30', every: 5, hold: 60, sl: '25,50', tp: '' }],
  ['Quick test (12)', { from: '13:15', to: '13:25', every: 2, hold: 31, sl: '25,50', tp: '' }],
  ['All day, every 15 min', { from: '09:20', to: '14:30', every: 15, hold: 0, sl: '', tp: '' }],
];

const call = async (path, body) => {
  const r = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  if (!r.ok) throw new Error('Server error ' + r.status);
  return r.json();
};
const job = async (body, onPct) => {
  const { job_id: id } = await call('/bulk_fast_async', body);
  const began = Date.now(); let fails = 0;
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 600)); // TBPF_V1
    if (Date.now() - began > 15 * 60 * 1000) throw new Error('Timed out');
    let p;
    try { p = await call('/run_strategy_progress/' + id); fails = 0; } catch (e) { fails += 1; if (fails >= 10) throw e; continue; }
    if (p.status === 'done') return p.result.results;
    if (p.status === 'error') throw new Error(p.error || 'Backtest failed');
    onPct(Math.round(p.percent || 0));
  }
};
/* TBLAYOUT_V2 */
const Step = ({ n, title, hint, children, ord, flat }) => (
  <div className={flat ? '' : card + ' flex flex-col'} style={flat ? { display: 'contents' } : { order: ord }}>
    {flat ? null : (
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-[12px] font-bold text-white">{n}</span>
        <b className="text-[14px]">{title}</b>
        <span className="text-[11px] text-slate-500">{hint}</span>
      </div>
    )}
    {children}
  </div>
);
const Stat = ({ label, value, sub, color }) => (
  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm" style={{ borderTop: '3px solid ' + (color || '#4FB3D9') }}>
    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
    <div className="text-[22px] font-bold leading-tight" style={{ color: color || '#0B1530' }}>{value}</div>
    {sub ? <div className="truncate text-[10px] text-slate-400">{sub}</div> : null}
  </div>
);
// mini equity line from the month-wise P&L that Fast lane already returns

/* TBDTE_V1 - view filter: recompute one strategy's numbers from its day-wise data, no re-run */
const r2n = (x) => Math.round(x * 100) / 100;
const refilter = (res, wd, dt) => {
  if (!res || !Array.isArray(res.daily) || !res.dailyDte || !res.dailyTr) return res;
  if (!wd.length && !dt.length) return res;
  const keep = res.daily.filter(([d]) => {
    if (wd.length && !wd.includes((new Date(d + 'T00:00:00').getDay() + 6) % 7)) return false;
    if (dt.length && !dt.includes(Number(res.dailyDte[d]))) return false;
    return true;
  });
  if (!keep.length) return { ...res, trades: 0, pnl: 0, afterCharges: null, tradeWin: null, dayWin: null, maxDD: 0, rmdd: null, expDay: null, expRatio: null, pf: null, daily: [], monthly: {}, avgWinD: null, avgLossD: null, worstDay: null, filtered: true };
  let trades = 0; let tw = 0;
  keep.forEach(([d]) => { const t = res.dailyTr[d]; if (t) { trades += t[0]; tw += t[1]; } });
  const vals = keep.map((x) => x[1]);
  const total = vals.reduce((a, b) => a + b, 0);
  let cum = 0; let peak = 0; let dd = 0; let w = 0; let l = 0; let ln = 0; let wn = 0;
  vals.forEach((v) => { cum += v; if (cum > peak) peak = cum; if (cum - peak < dd) dd = cum - peak; if (v > 0) { w += v; wn += 1; } else if (v < 0) { l += v; ln += 1; } });
  const mean = total / vals.length; /* TBFIX8_V1 */ const mo = {}; keep.forEach(([d, v]) => { const k = String(d).slice(0, 7); mo[k] = (mo[k] || 0) + v; }); Object.keys(mo).forEach((k) => { mo[k] = Math.round(mo[k]); });
  return { ...res, trades, pnl: Math.round(total), afterCharges: null, tradeWin: trades ? Math.round((tw / trades) * 100) : null, dayWin: Math.round((wn / vals.length) * 100), maxDD: Math.round(dd), rmdd: dd ? r2n(total / Math.abs(dd)) : null, expDay: Math.round(mean), expRatio: ln > 0 && l < 0 ? r2n(mean / (Math.abs(l) / ln)) : null, pf: l < 0 ? r2n(w / Math.abs(l)) : null, daily: keep, monthly: mo, avgWinD: wn ? Math.round(w / wn) : null, avgLossD: ln ? Math.round(l / ln) : null, worstDay: Math.round(Math.min(...vals)), filtered: true };
};

export default function TimeBasket({ f, legs, days, dtes, buildText, user, isSubscribed, userCredits, basket, folders, initialRows, onDirty, onSave, onSaveNew, onRename, onRemove, addRef, onAdd, baskets, onMove }) { // TBUI_V2
  const [g, setG] = useState({ from: '13:15', to: '13:59', every: 2, hold: 31, sl: '', tp: '', idx: 'Nifty' });
  const [rows, setRows] = useState(initialRows || []);
  const base = useRef(initialRows || []);
  const [build, setBuild] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [sv, setSv] = useState({ name: '', folder: '' });
  const [sel, setSel] = useState({});
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [sort, setSort] = useState('no');
  const [flt, setFlt] = useState('all');
  const [editRows, setEditRows] = useState(false);
  const [rng, setRng] = useState({ a: '1', b: '' });
  const [bulk, setBulk] = useState({ sl: '', tp: '', lots: '', shift: '' });
  const [page, setPage] = useState(0);
  const [idxF, setIdxF] = useState('all');
  const [q, setQ] = useState('');
  const [rep, setRep] = useState(null);
  const [ed, setEd] = useState(null);
  const [ren, setRen] = useState(null);
  const [mv, setMv] = useState('');
  const skipRen = useRef(false);
  const searchRef = useRef(null);
  // TIMEBASKET_V8
  const [toast, setToast] = useState(null);
  const [prog, setProg] = useState(null);
  const [live, setLive] = useState([]); // TBUI_V7
  const cancelRun = useRef(false);
  const [pfBusy, setPfBusy] = useState('');
  const [pfNote, setPfNote] = useState('');
  const [ask, setAsk] = useState(null);
  const [pfF, setPfF] = useState({ list: [], pick: '', loaded: false });
  const runCache = useRef(new Map());
  const seq = useRef((initialRows || []).reduce((m, r) => Math.max(m, r.no), 0));
  const tok = useRef(0);
  const cache = useRef(new Map());
  const goRef = useRef(null);
  /* TBDRAG_V1 - drag rows up / down; results (res) are not touched */
  const [dragNo, setDragNo] = useState(null);
  const [overNo, setOverNo] = useState(null);
  const dropRow = (targetNo) => {
    const from0 = dragNo;
    setDragNo(null); setOverNo(null);
    if (from0 === null || from0 === targetNo) return;
    setRows((p) => {
      const a = p.findIndex((r) => r.no === from0);
      const b = p.findIndex((r) => r.no === targetNo);
      if (a < 0 || b < 0) return p;
      const out = p.slice();
      const m = out.splice(a, 1)[0];
      out.splice(b, 0, m);
      return out;
    });
    setSort('manual');
  };
  const isRep = !!rep;
  /* TBBULK_V1 */
  const [bl, setBl] = useState(() => legs.map((l) => ({ ...l })));
  const openBulk = () => { setBl(legs.map((l) => ({ ...l }))); setG((p) => ({ ...p, lots: f.lots, osl: f.osl || '', otp: f.otp || '', oslu: f.oslu || 'Rs', otpu: f.otpu || 'Rs' })); setMsg(''); setBuild(true); };
  /* TBDTE_V1 - DTE / weekday buttons are a VIEW filter: results (res) are never cleared, run always covers all days */
  const [wdF, setWdF] = useState([]);
  const dayNums = (arr) => (arr || []).map((v) => { const s = String(v).trim().toLowerCase(); return /^\d$/.test(s) ? Number(s) : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(s.slice(0, 3)); }).filter((i) => i >= 0);
  const wdEff = wdF.length ? wdF : dayNums(days);
  const vw = (no, patch) => setRows((p) => p.map((r) => (r.no === no ? { ...r, ...patch } : r)));
  const cfgRun = (r) => ({ slippage: Number(r.slip ?? f.slip) || 0, dtes: [] });
  /* TBTOG_V1 - Set-for-all DTE buttons: toggle + color */
  const tgt = () => rows.filter((r) => !chosen.length || sel[r.no]);
  const tgtHas = (d) => { const t = tgt(); return t.length > 0 && t.every((r) => (r.dtes ?? dtes).map(Number).includes(d)); };
  const tgtAll = () => [0, 1, 2, 3, 4].every(tgtHas);
  const setTgt = (fn) => setRows((p) => p.map((r) => (!chosen.length || sel[r.no] ? { ...r, dtes: fn((r.dtes ?? dtes).map(Number)) } : r)));

  const raw = (r, dates) => { // TBUI_V3
    const ls = r.legs.map((l) => (l.side === 'Buy' ? l : { ...l, sl: r.sl || l.sl, tp: r.tp || l.tp })); // BUYLEG_V2
    const t = buildText({ ...f, ...dates, asset: r.asset, entry: r.entry, exit: r.exit, lots: r.lots, osl: r.osl, otp: r.otp, oslu: r.oslu, otpu: r.otpu }, ls);
    if (t.why) throw new Error('#' + r.no + ': ' + t.why);
    return t.text;
  };
  const cfg = (r) => ({ slippage: Number(r.slip ?? f.slip) || 0, dtes: r.dtes ?? dtes }); // TBUI_V5
  const touch = (r, patch) => ({ ...r, ...patch, before: r.before || r.res, res: null, why: '' });
  const upd = (no, patch) => setRows((p) => p.map((r) => (r.no === no ? touch(r, patch) : r)));
  const chosen = rows.filter((r) => sel[r.no]);
  const applySel = (fn) => setRows((p) => p.map((r) => (sel[r.no] ? fn(r) : r)));

  const times = () => { const out = []; const step = Math.max(1, Number(g.every)); for (let m = mins(g.from); m <= mins(g.to); m += step) out.push(m); return out; };
  const assets = g.idx === 'both' ? ['Nifty', 'Sensex'] : [g.idx]; // TBMONTHLY_V1
  const sls = list(g.sl).length ? list(g.sl) : [''];
  const tps = list(g.tp).length ? list(g.tp) : [''];
  const count = g.from && g.to ? times().length * assets.length * sls.length * tps.length : 0;

  const add = () => {
    setMsg('');
    try {
      if (!count) throw new Error('Check the entry time range.');
      if (rows.length + count > MAX) throw new Error('Workspace would have ' + (rows.length + count) + ' strategies. Maximum is ' + MAX + '.');
      const out = [];
      assets.forEach((a) => times().forEach((m) => sls.forEach((sl) => tps.forEach((tp) => {
        const exit = Number(g.hold) ? hm(Math.min(m + Number(g.hold), HI)) : f.exit;
        seq.current += 1;
        const r = { no: seq.current, asset: a, entry: hm(m), exit, sl, tp, lots: Number(g.lots) || 1, osl: g.osl, otp: g.otp, oslu: g.oslu || 'Rs', otpu: g.otpu || 'Rs', legs: bl.map((l) => ({ ...l })), res: null, before: null, why: '' };
        raw(r, { from: f.from || '2026-01-01', to: f.to || '2026-01-31' });
        out.push(r);
      }))));
      setRows((p) => p.concat(out));
      setBuild(false);
    } catch (e) { setMsg(e.message); }
  };

  const addOne = (name) => { // TBUI_V1: add one strategy from the Add Strategy form
    try {
      if (rows.length + 1 > MAX) throw new Error('Workspace is full. Maximum is ' + MAX + ' strategies.');
      const r = { no: seq.current + 1, name: String(name || '').trim(), asset: f.asset, entry: f.entry, exit: f.exit, sl: '', tp: '', lots: f.lots, osl: f.osl, otp: f.otp, oslu: f.oslu || 'Rs', otpu: f.otpu || 'Rs', legs: legs.map((l) => ({ ...l })), res: null, before: null, why: '' };
      raw(r, { from: f.from || '2026-01-01', to: f.to || '2026-01-31' });
      seq.current += 1;
      setRows((p) => p.concat([r]));
      return '';
    } catch (e) { return String(e.message || e); }
  };
  if (addRef) addRef.current = addOne;

  const run = async (items) => {
    if (!items.length) return;
    if (!f.from || !f.to) { setMsg('Select From and To date above.'); return; }
    if (!isSubscribed && userCredits <= 0) { setMsg('Insufficient credits. Please recharge first.'); return; }
    setMsg(''); let paid = isSubscribed; let done = 0; cancelRun.current = false; setProg({ done: 0, total: items.length });
    try {
      const key = (r) => JSON.stringify(cfgRun(r));
      const sorted = items.slice().sort((x, y) => key(x).localeCompare(key(y)));
      const prep = sorted.map((r) => ({ no: r.no, raw: raw(r) }));
      for (let i = 0, n = 0; i < prep.length; i += n) {
        const same = sorted.slice(i, i + CHUNK);
        const end = same.findIndex((x) => key(x) !== key(sorted[i]));
        n = end < 0 ? same.length : end;
        const part = prep.slice(i, i + n);
        setLive(part.map((x) => x.no));
        if (cancelRun.current) { setMsg('Stopped. ' + done + ' of ' + prep.length + ' were run.'); break; }
        const out = await job({ prompts: part, fromDate: f.from, toDate: f.to, dateMode: 'prompt', weekdays: [], ...cfgRun(sorted[i]) }, (p) => { setBusy(done + ' of ' + prep.length + ' done, batch ' + p + '%'); setProg({ done: done + Math.round((part.length * p) / 100), total: prep.length }); });
        if (!paid && out.some((x) => x.status === 'done')) {
          if (!(await deductUserCredit(user.uid))) throw new Error('Could not deduct the credit.');
          paid = true;
        }
        const by = {}; out.forEach((x) => { by[x.no] = x; });
        setRows((p) => p.map((r) => (by[r.no] ? { ...r, res: by[r.no].status === 'done' ? by[r.no].res : null, why: by[r.no].status === 'done' ? '' : by[r.no].reason } : r)));
        done += part.length;
        setBusy(done + ' of ' + prep.length + ' done');
      }
    } catch (e) { setMsg(e.message); }
    setBusy(''); setProg(null); setLive([]);
  };

  // full report for one strategy: loaded only when it is opened, last 8 kept in memory
  const openRep = async (r) => {
    const my = tok.current + 1; tok.current = my;
    const title = '#' + r.no + '  ' + r.asset + '  ' + r.entry + ' - ' + r.exit + (r.sl ? '  SL ' + r.sl : '') + (r.tp ? '  TP ' + r.tp : '');
    let sig;
    try { sig = r.no + '|' + JSON.stringify(cfg(r)) + raw(r) + '|' + [f.from, f.to, f.slip, wdEff.join(), dtes.join()].join('|'); } catch (e) { setMsg(e.message); return; }
    if (cache.current.has(sig)) { setRep({ no: r.no, title, A: cache.current.get(sig) }); return; }
    setRep({ no: r.no, title, loading: true });
    try {
      const body = { prompts: [{ no: r.no, raw: raw(r) }], fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: Number(f.slip) || 0, weekdays: wdEff, ...cfg(r), portfolio: true, rebuildOnly: true };
      const x = (await job(body, () => {}))[0];
      if (!x.run) throw new Error(x.reason || 'No trades for this strategy.');
      const A = analyze([{ name: x.run.name, color: '#1d4ed8', margin: x.run.summary.margin, trades: x.run.payload.trades || [], mtm: x.run.payload.mtm || {} }], false, 0);
      cache.current.set(sig, A);
      if (cache.current.size > 8) cache.current.delete(cache.current.keys().next().value);
      if (tok.current === my) setRep({ no: r.no, title, A });
    } catch (e) { if (tok.current === my) setRep({ no: r.no, title, err: String(e.message || e) }); }
  };
  const openRow = (r) => {
    if (!r.res) { setMsg('Run this strategy first, then click it to open the full report.'); return; }
    setMsg(''); openRep(r);
  };

  const val = (r) => (sort === 'manual' ? 0 : sort === 'no' ? -r.no : sort === 'time' ? -mins(r.entry) : r.res && r.res[sort] !== null && r.res[sort] !== undefined ? r.res[sort] : -Infinity);
  const pass = (r) => (flt === 'all' ? true : flt === 'unrun' ? !r.res : flt === 'profit' ? !!r.res && r.res.pnl > 0 : !!r.res && r.res.pnl <= 0);
  const textOf = (r) => { try { return raw(r).toLowerCase(); } catch (e) { return ''; } };
  const vrows = useMemo(() => rows.map((r) => (r.res ? { ...r, res: refilter(r.res, wdEff, (r.dtes ?? dtes).map(Number)) } : r)), [rows, wdEff.join(), dtes.join()]); // eslint-disable-line
  const find = q.trim().toLowerCase();
  const hit = (r) => !find || (/^#?\d+$/.test(find) ? r.no === Number(find.replace('#', '')) : (String(r.name || '').toLowerCase().includes(find) || textOf(r).includes(find)));
  const shown = vrows.filter((r) => pass(r) && (idxF === 'all' || r.asset === idxF) && hit(r)).sort((a, b) => ((b.pin ? 1 : 0) - (a.pin ? 1 : 0)) || (sort === 'name' ? String(a.name || 'Strategy ' + a.no).localeCompare(String(b.name || 'Strategy ' + b.no)) : (val(b) - val(a)) || 0));
  const PER = 50;
  const pages = Math.max(1, Math.ceil(shown.length / PER));
  const pg = Math.min(page, pages - 1);
  const visible = shown.slice(pg * PER, (pg + 1) * PER);
  const nav = shown.filter((r) => r.res);
  const pos = rep ? nav.findIndex((r) => r.no === rep.no) : -1;
  const go = (d) => { if (pos < 0) return; const t = nav[pos + d]; if (t) openRep(t); };
  goRef.current = go;
  const dirty = rows !== base.current;
  useEffect(() => { if (onDirty) onDirty(rows !== base.current); });
  const doSave = async () => {
    setSaving(true); setMsg(''); setNote('');
    const snap = rows;
    try { await onSave(snap); base.current = snap; setNote('Saved ' + snap.length + ' strategies.'); say('Saved ' + snap.length + ' strategies'); } catch (e) { setMsg('Save failed: ' + (e.message || e)); }
    setSaving(false);
  };
  const doSaveNew = async () => {
    setSaving(true); setMsg(''); setNote('');
    try { await onSaveNew(sv.name, sv.folder, rows); } catch (e) { setMsg('Save failed: ' + (e.message || e)); }
    setSaving(false);
  };
  // TIMEBASKET_V4 - update strategy: re-test one strategy, then replace the row or save a copy
  const retest = async (d, onPct) => { // TBPCT_V1
    if (!f.from || !f.to) throw new Error('Select From and To date in Period and filters.');
    if (!isSubscribed && userCredits <= 0) throw new Error('Insufficient credits. Please recharge first.');
    const text = raw(d); const _t0 = performance.now(); /* TBFIX8_V1 */
    const out = await job({ prompts: [{ no: d.no, raw: text }], fromDate: f.from, toDate: f.to, dateMode: 'prompt', weekdays: [], ...cfgRun(d) }, (p) => { if (onPct) onPct(p); });
    console.log('TBFIX8_V1 retest ms', Math.round(performance.now() - _t0), 'status', out[0] && out[0].status); const x = out[0];
    if (!x || x.status !== 'done') throw new Error((x && x.reason) || 'Could not run this strategy.');
    if (!isSubscribed && !(await deductUserCredit(user.uid))) throw new Error('Could not deduct the credit.');
    return x.res;
  };
  const pick = (d) => ({ name: String(d.name || '').trim(), asset: d.asset, entry: d.entry, exit: d.exit, lots: d.lots, osl: d.osl, otp: d.otp, oslu: d.oslu || 'Rs', otpu: d.otpu || 'Rs', /* UNITS_V2 */ sl: d.sl, tp: d.tp, legs: d.legs });
  const editReplace = (no, d, res) => {
    raw(d);
    setRows((p) => p.map((r) => {
      if (r.no !== no) return r;
      const same = !res && JSON.stringify({ ...pick(d), name: 0 }) === JSON.stringify({ ...pick(r), name: 0 });
      return { ...r, ...pick(d), res: same ? r.res : (res || null), before: same ? r.before : (r.res || r.before), why: same ? r.why : '' };
    }));
    setEd(null);
  };
  const editCopy = (d, res) => {
    if (!String(d.name || '').trim()) throw new Error('Give the copy a name.');
    raw(d);
    if (rows.length >= MAX) throw new Error('Maximum ' + MAX + ' strategies.');
    seq.current += 1; const n = seq.current;
    setRows((p) => p.concat([{ ...pick(d), no: n, res: res || null, before: null, why: '' }]));
    setEd(null);
  };
  // TIMEBASKET_V6 - open selected strategies as one combined Portfolio, or save them into the Portfolio
  const PF_MAX = 50;
  const PALETTE = ['#1d4ed8', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2', '#be185d', '#4d7c0f', '#9333ea', '#ea580c', '#0f766e', '#475569'];
  const pfName = (r) => ((basket ? basket.name + ' ' : '') + '#' + r.no + ' ' + r.asset + ' ' + r.entry + '-' + r.exit + (r.sl ? ' SL' + r.sl : '') + (r.tp ? ' TP' + r.tp : '')).slice(0, 80);
  const pfSig = (r) => r.no + '|' + JSON.stringify(cfg(r)) + raw(r) + '|' + [f.from, f.to, f.slip, wdEff.join(), dtes.join()].join('|');
  // rebuilds the full trade data (free, no credit); kept in memory so Open and Save do not rebuild twice
  const pfRuns = async (items, onStep) => {
    const sigs = items.map((r) => pfSig(r));
    const need = [];
    items.forEach((r, i) => { if (!runCache.current.has(sigs[i])) need.push({ r, sig: sigs[i] }); });
    need.sort((x, y) => JSON.stringify(cfg(x.r)).localeCompare(JSON.stringify(cfg(y.r))));
    for (let i = 0, n = 0; i < need.length; i += n) { // TBPF_V1
      const same = need.slice(i, i + 50);
      const end = same.findIndex((x) => JSON.stringify(cfg(x.r)) !== JSON.stringify(cfg(need[i].r)));
      n = end < 0 ? same.length : end;
      const part = need.slice(i, i + n);
      onStep(i, need.length);
      const out = await job({ prompts: part.map((x) => ({ no: x.r.no, raw: raw(x.r) })), fromDate: f.from, toDate: f.to, dateMode: 'prompt', weekdays: wdEff, ...cfg(need[i].r), portfolio: true, rebuildOnly: true }, () => {});
      const by = {}; out.forEach((x) => { by[x.no] = x; });
      part.forEach((x) => { const o = by[x.r.no]; if (o && o.run) runCache.current.set(x.sig, o.run); });
    }
    const got = items.map((r, i) => ({ r, run: runCache.current.get(sigs[i]) })).filter((x) => x.run);
    while (runCache.current.size > 60) runCache.current.delete(runCache.current.keys().next().value);
    return got;
  };
  const pfItems = (max) => {
    const items = chosen.filter((r) => r.res);
    if (!items.length) { setMsg('Select strategies that have been run first.'); return null; }
    if (items.length > max) { setMsg('Select at most ' + max + ' strategies at a time (you selected ' + items.length + ').'); return null; }
    if (!f.from || !f.to) { setMsg('Select From and To date in Period and filters.'); return null; }
    setMsg(''); setPfNote('');
    return items;
  };
  const openPf = async () => {
    const items = pfItems(PF_MAX);
    if (!items) return;
    const my = tok.current + 1; tok.current = my;
    const title = 'Portfolio: ' + items.length + ' strategies' + (basket ? ' (' + basket.name + ')' : '');
    setRep({ no: -1, title, loading: true, n: items.length });
    try {
      const _t0 = performance.now();
      const got = await pfRuns(items, () => {});
      console.log('TBPF_V1 build runs ms', Math.round(performance.now() - _t0), 'strategies', items.length);
      if (!got.length) throw new Error('No trades for these strategies.');
      const strats = got.map((x, i) => ({ name: pfName(x.r), color: PALETTE[i % PALETTE.length], margin: x.run.summary.margin, trades: x.run.payload.trades || [], mtm: x.run.payload.mtm || {} }));
      const _t1 = performance.now();
      const A = analyze(strats, false, 0);
      console.log('TBPF_V1 analyze ms', Math.round(performance.now() - _t1));
      const skip = items.length - got.length;
      if (tok.current === my) setRep({ no: -1, title: skip ? title + ' - ' + skip + ' had no trades' : title, A });
    } catch (e) { if (tok.current === my) setRep({ no: -1, title, err: String(e.message || e) }); }
  };
  const savePf = async (folder, newName) => {
    const items = pfItems(500);
    if (!items) return;
    if (!user || !user.uid) { setMsg('Please log in.'); return; }
    setPfBusy('Preparing...');
    try {
      let folderId = folder;
      if (folder === '__new__') {
        const found = pfF.list.find((x) => String(x.name).toLowerCase() === newName.toLowerCase());
        if (found) folderId = found.id;
        else {
          const ref = doc(collection(db, 'users', user.uid, 'portfolio_folders'));
          const b = writeBatch(db);
          b.set(ref, { name: newName, createdAt: serverTimestamp() });
          await b.commit();
          folderId = ref.id;
          setPfF((p) => ({ ...p, list: p.list.concat([{ id: ref.id, name: newName }]) }));
        }
      }
      const have = await pfCount(user.uid);
      if (have + items.length > 2000) throw new Error('Your Portfolio holds up to 2000 strategies. You have ' + have + '.');
      const got = await pfRuns(items, (i, n) => setPfBusy('Building ' + i + ' of ' + n + '...'));
      let ok = 0;
      for (let i = 0; i < got.length; i += 1) {
        setPfBusy('Saving ' + (i + 1) + ' of ' + got.length + '...');
        await savePfRun(user.uid, got[i].run, pfName(got[i].r), folderId, raw(got[i].r));
        ok += 1;
      }
      const skip = items.length - got.length;
      setPfNote('Saved ' + ok + ' to Portfolio' + (skip ? ', ' + skip + ' had no trades' : '') + '. Open the Portfolio tab to see them.');
    } catch (e) { setMsg('Portfolio save failed: ' + (e.message || e)); }
    setPfBusy('');
  };
  useEffect(() => {
    if (!chosen.length || pfF.loaded || !user || !user.uid) return;
    setPfF((p) => ({ ...p, loaded: true }));
    pfFolders(user.uid).then((list) => setPfF((p) => ({ ...p, list }))).catch(() => {});
  }, [chosen.length]); // eslint-disable-line
  // TBSEQ_V1 - numbering restarts from 1 when the basket becomes empty; otherwise never goes below the highest number in use
  useEffect(() => {
    if (!rows.length) seq.current = 0;
    else seq.current = Math.max(seq.current, rows.reduce((m, r) => Math.max(m, r.no || 0), 0));
  }, [rows]);
  const say = (text, undo) => {
    const id = Date.now();
    setToast({ id, text, undo });
    setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), undo ? 7000 : 3000);
  };
  const removeRows = (nos) => {
    const gone = rows.map((r, i) => ({ r, i })).filter((x) => nos.includes(x.r.no));
    if (!gone.length) return;
    setRows((p) => p.filter((r) => !nos.includes(r.no)));
    say(gone.length + (gone.length === 1 ? ' strategy deleted' : ' strategies deleted'), () => setRows((p) => {
      const out = p.slice();
      gone.forEach((x) => out.splice(Math.min(x.i, out.length), 0, x.r));
      return out;
    }));
  };
  const dup = (r) => {
    if (rows.length >= MAX) { setMsg('Maximum ' + MAX + ' strategies.'); return; }
    seq.current += 1; const n = seq.current;
    setRows((p) => p.concat([{ ...r, no: n, name: r.name ? r.name + ' copy' : '', pin: false, res: null, before: null, why: '' }])); say('Strategy #' + n + ' copied');
  };

  useEffect(() => {
    if (!isRep) return undefined;
    const b = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const h = (e) => {
      const t = e.target && e.target.tagName;
      if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return;
      if (e.key === 'Escape') setRep(null);
      else if (e.key === 'ArrowLeft' && goRef.current) goRef.current(-1);
      else if (e.key === 'ArrowRight' && goRef.current) goRef.current(1);
    };
    window.addEventListener('keydown', h);
    return () => { document.body.style.overflow = b; window.removeEventListener('keydown', h); };
  }, [isRep]);

  const renameRow = (no, v) => {
    setRen(null);
    if (skipRen.current) { skipRen.current = false; return; }
    const nm = String(v || '').trim().slice(0, 40);
    if (!nm) return;
    setRows((p) => p.map((r) => (r.no === no ? { ...r, name: nm } : r)));
  };
  const togglePin = (no) => setRows((p) => p.map((r) => (r.no === no ? { ...r, pin: !r.pin } : r)));
  const delChosen = () => {
    if (!chosen.length) return;
    if (window.confirm('Delete ' + chosen.length + ' selected strategies? You can undo for a few seconds.')) { removeRows(chosen.map((r) => r.no)); setSel({}); }
  };
  const moveChosen = async () => {
    if (!mv || !chosen.length || !onMove) return;
    const tgt = (baskets || []).find((b) => b.id === mv);
    if (!tgt) return;
    setMsg(''); setBusy('Moving...');
    try {
      const out = chosen.map((r) => ({ ...r, no: 0, before: null, why: '', pin: false }));
      await onMove(mv, out);
      const gone = chosen.map((r) => r.no);
      const keep = rows.filter((r) => !gone.includes(r.no));
      setRows(keep);
      await onSave(keep); base.current = keep;
      setSel({}); setMv('');
      say(gone.length + (gone.length === 1 ? ' strategy' : ' strategies') + ' moved to ' + tgt.name);
    } catch (e) { setMsg('Move failed: ' + (e.message || e)); }
    setBusy('');
  };
  useEffect(() => {
    const h = (e) => {
      const t = e.target && e.target.tagName;
      if (e.key === '/' && t !== 'INPUT' && t !== 'SELECT' && t !== 'TEXTAREA' && searchRef.current) { e.preventDefault(); searchRef.current.focus(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const allOn = shown.length > 0 && shown.every((r) => sel[r.no]); // TBSELALL_V1 - All selects every filtered row, not only the current page
  const toggleAll = () => { const n = { ...sel }; shown.forEach((r) => { if (allOn) delete n[r.no]; else n[r.no] = true; }); setSel(n); };
  const pickRange = () => {
    const a = Math.max(1, Number(rng.a) || 1); const b = Number(rng.b) || rows.length;
    const n = {}; rows.slice(a - 1, b).forEach((r) => { n[r.no] = true; }); setSel(n);
  };
  const copyOther = () => {
    if (rows.length + chosen.length > MAX) { setMsg('Maximum ' + MAX + ' strategies in the workspace.'); return; }
    const out = chosen.map((r) => { seq.current += 1; return { ...r, no: seq.current, asset: r.asset === 'Nifty' ? 'Sensex' : 'Nifty', res: null, before: null, why: '' }; });
    setRows((p) => p.concat(out));
  };
  const shift = () => { const d = Number(bulk.shift); if (!d) return; applySel((r) => touch(r, { entry: hm(clamp(mins(r.entry) + d)), exit: hm(clamp(mins(r.exit) + d)) })); };

  const ran = vrows.filter((r) => r.res);
  const prof = ran.filter((r) => r.res.pnl > 0).length;
  const best = ran.reduce((a, r) => (!a || r.res.pnl > a.res.pnl ? r : a), null);
  const bestR = ran.filter((r) => r.res.rmdd !== null && r.res.rmdd !== undefined).reduce((a, r) => (!a || r.res.rmdd > a.res.rmdd ? r : a), null);
  // TIMEREPORT_V11
  const traded = ran.filter((r) => r.res.trades > 0);
  const total = traded.reduce((a, r) => a + r.res.pnl, 0);
  const wins = traded.filter((r) => r.res.pnl > 0).length;
  const worst = traded.reduce((a, r) => (!a || r.res.pnl < a.res.pnl ? r : a), null);
  const top = traded.reduce((a, r) => (!a || r.res.pnl > a.res.pnl ? r : a), null);
  const failed = rows.filter((r) => !r.res && r.why).length;
  const combined = ran.map((r) => ({ status: 'done', res: r.res }));
  const byIdx = [...new Set(rows.map((r) => r.asset))].map((name) => {
    const all = vrows.filter((r) => r.asset === name);
    const done = all.filter((r) => r.res);
    const t = done.filter((r) => r.res.trades > 0);
    return { name, n: all.length, done: done.length, none: done.length - t.length, failed: all.filter((r) => !r.res && r.why).length, profit: t.filter((r) => r.res.pnl > 0).length, traded: t.length, pnl: t.reduce((a, r) => a + r.res.pnl, 0) };
  });
  /* TBUX_V1 */
  // eslint-disable-next-line no-unused-vars
  const pick4 = (kind, n) => {
    let list2 = shown.filter((r) => r.res && r.res.trades > 0);
    if (kind === 'all') list2 = shown;
    else if (kind === 'profit') list2 = list2.filter((r) => r.res.pnl > 0);
    else if (kind === 'loss') list2 = list2.filter((r) => r.res.pnl <= 0);
    else if (kind === 'top') list2 = list2.slice().sort((a, b) => b.res.pnl - a.res.pnl).slice(0, n);
    const next = {}; list2.forEach((r) => { next[r.no] = true; }); setSel(next);
  };
  const csv = () => {
    const cell = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
    const keys = ['trades', 'pnl', 'afterCharges', 'tradeWin', 'dayWin', 'maxDD', 'expDay', 'expRatio', 'rmdd', 'pf'];
    const head = ['No', 'Index', 'From', 'To', 'Entry', 'Exit', 'Lots', 'Trades', 'P&L', 'After charges', 'Trade win %', 'Day win %', 'Max DD', 'Expect/day', 'Exp. ratio', 'R/MDD', 'PF (days)', 'Error', 'Strategy'];
    const lines = [head.map(cell).join(',')].concat(shown.map((r) => [r.no, r.asset, f.from, f.to, r.entry, r.exit, r.lots, r.sl || 'Leg', r.tp || 'Leg'].concat(keys.map((k) => (r.res ? r.res[k] : '')), [r.why, textOf(r)]).map(cell).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'algosay_time_based.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const clearRes = () => {
    const snap = rows;
    setRows((p) => p.map((r) => ({ ...r, res: null, before: null, why: '' })));
    say('Results cleared', () => setRows(snap));
  };
  const stop = (e) => e.stopPropagation();
  const field = (label, el) => <label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{el}</label>;
  const gi = (k, props) => <input className={box} value={g[k]} onChange={(e) => setG({ ...g, [k]: e.target.value })} {...props} />;
  const bi = (k, ph) => <input className={box + ' !w-24'} type="number" min="0" placeholder={ph} value={bulk[k]} onChange={(e) => setBulk({ ...bulk, [k]: e.target.value })} />;

  return (
    <div style={{ display: 'contents' }}>
      {/* TBBULK_V1 - Bulk generate popup */}
      {build ? createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(15,23,42,0.55)', overflowY: 'auto' }} onClick={() => setBuild(false)}>
          <div className="mx-auto my-6 w-[min(96vw,1000px)] overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 text-white" style={{ background: 'linear-gradient(90deg,#312E81,#5B21B6)' }}>
              <div className="text-[15px] font-bold">Bulk generate <span className="ml-2 text-[11px] font-normal opacity-90">Many entry times at once, same legs for all</span></div>
              <button type="button" onClick={() => setBuild(false)} className="cursor-pointer rounded px-2 text-[20px] leading-none hover:bg-white/20">&times;</button>
            </div>
            <div className="space-y-3 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-500">Quick presets:</span>
                {PRESETS.map(([label, v]) => <button key={label} type="button" className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100" onClick={() => setG({ ...g, ...v })}>{label}</button>)}
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-3 md:grid-cols-5">
                {field('Index', <select className={box} value={g.idx} onChange={(e) => setG({ ...g, idx: e.target.value })}><option value="Nifty">Nifty</option><option value="Sensex">Sensex</option><option value="Banknifty">Banknifty</option><option value="Finnifty">Finnifty</option><option value="Midcpnifty">Midcpnifty</option><option value="Bankex">Bankex</option><option value="both">Nifty + Sensex</option></select>)}
                {field('Entry from', gi('from', { type: 'time' }))}
                {field('Entry to', gi('to', { type: 'time' }))}
                {field('Every (min)', <select className={box} value={g.every} onChange={(e) => setG({ ...g, every: e.target.value })}>{[1, 2, 3, 5, 10, 15, 30].map((x) => <option key={x}>{x}</option>)}</select>)}
                {field('Hold (min, 0 = exit above)', gi('hold', { type: 'number', min: 0 }))}
                {field('Lots', gi('lots', { type: 'number', min: 1 }))}
                {field('Overall MTM SL', <div className="flex gap-1"><div className="min-w-0 flex-1">{gi('osl', { type: 'number', min: 0, placeholder: 'Off' })}</div><select className={box + ' !w-[68px] shrink-0'} value={g.oslu || 'Rs'} onChange={(e) => setG({ ...g, oslu: e.target.value })}><option>Rs</option><option>Pts</option><option>%</option></select></div>)}
                {field('Overall MTM Target', <div className="flex gap-1"><div className="min-w-0 flex-1">{gi('otp', { type: 'number', min: 0, placeholder: 'Off' })}</div><select className={box + ' !w-[68px] shrink-0'} value={g.otpu || 'Rs'} onChange={(e) => setG({ ...g, otpu: e.target.value })}><option>Rs</option><option>Pts</option><option>%</option></select></div>)}
                {field('SL values (sweep, optional)', gi('sl', { placeholder: '25,50,75' }))}
                {field('Target values (sweep, optional)', gi('tp', { placeholder: '33,45' }))}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-2 text-[12px] font-bold text-slate-700">Legs <span className="font-normal text-slate-500">(SL, Target, Re-entry, Trail... apply to every generated strategy)</span></div>
                <LegsEditor legs={bl} onChange={setBl} qty={(Number(g.lots) || 1) * ({ Sensex: 20, Banknifty: 30, Finnifty: 60, Midcpnifty: 120, Bankex: 30 }[g.idx] || 65)} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 p-3">
              <span className="text-[12px] text-slate-600">{g.from}-{g.to}, every {g.every} min, {sls.length} SL, {tps.length} Target, {assets.length} index = <b>{count}</b> strategies</span>
              {!count ? <span className="text-[12px] font-semibold text-red-700">Entry from must be earlier than Entry to. Check AM / PM.</span> : null}
              {msg ? <span role="alert" className="text-[12px] font-semibold text-red-700">{msg}</span> : null}
              <span className="ml-auto" />
              <button type="button" onClick={() => setBuild(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-[12px] font-bold text-slate-700">Cancel</button>
              <button type="button" className="rounded-lg bg-slate-900 px-5 py-2 text-[12px] font-bold text-white disabled:opacity-50" disabled={!!busy || !count} onClick={add}>Add {count} to workspace</button>
            </div>
          </div>
        </div>, document.body) : null}

      <Step flat ord={1} n="3" title={'Strategies: ' + (basket ? basket.name : 'unsaved') + ' (' + rows.length + ')'} hint="Run, sort, then click a strategy to open its full report.">
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2" style={{ order: 1 }}>
          {basket ? (
            <>
              <b className="text-[14px] text-indigo-900">{basket.name}</b><span className="text-[11px] text-slate-500">{rows.length} strategies</span><span className="flex-1" /><span className="text-[12px] font-semibold" style={{ color: dirty ? '#B45309' : '#047857' }}>{dirty ? 'Unsaved changes' : 'All changes saved'}</span><button type="button" className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" disabled={saving || !!busy} onClick={doSave}>{saving ? 'Saving...' : 'Save to basket'}</button>
              
            </>
          ) : (
            <>
              <input className={box + ' !w-44'} maxLength={40} placeholder="Basket name (required)" value={sv.name} onChange={(e) => setSv({ ...sv, name: e.target.value })} />
              <select className={box + ' !w-auto'} value={sv.folder} onChange={(e) => setSv({ ...sv, folder: e.target.value })}><option value="">Unfiled</option>{(folders || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
              <button type="button" className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" disabled={saving || !!busy || !rows.length || !sv.name.trim()} onClick={doSaveNew}>{saving ? 'Saving...' : 'Save as new basket'}</button>
              <span className="text-[12px] text-slate-500">Not saved yet. Type a basket name, then save.</span>
            </>
          )}
          {note ? <span className="text-[12px] font-semibold text-emerald-700">{note}</span> : null}
        </div>
        {!rows.length ? <div style={{ order: 2 }} className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
          <div className="text-[13px] font-semibold text-slate-700">This basket is empty</div>
          <div className="mt-1 text-[12px] text-slate-500">Add one strategy, or bulk generate many at once. Then type a basket name and save.</div>
          <button type="button" className="mt-3 rounded-md bg-indigo-600 px-4 py-1.5 text-[12px] font-bold text-white" onClick={() => onAdd && onAdd()}>+ Add Strategy</button> <button type="button" className="mt-3 ml-2 rounded-md border border-indigo-600 px-4 py-1.5 text-[12px] font-bold text-indigo-700" onClick={openBulk}>Bulk generate</button>
        </div> : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2" style={{ order: 17 }}>
              <b className="text-[13px]">Results</b>
              <span className="ml-auto" /><TbSlot><button type="button" className={btn} disabled={!!busy || !!pfBusy || !chosen.length} onClick={openPf}>Open as Portfolio</button><button type="button" className={btn} disabled={!!busy || !!pfBusy || !chosen.length} onClick={() => setAsk({ folder: '', name: '' })}>{pfBusy || 'Save to Portfolio'}</button><button type="button" className={btn + ' !border-red-200 !bg-red-50 !text-red-600'} disabled={!chosen.length || !!busy} onClick={delChosen}>Delete selected</button>
              <button type="button" className={btn} onClick={csv}>Download CSV</button>
              <button type="button" className={btn + ' !text-red-600'} disabled={!ran.length || !!busy} onClick={clearRes}>Clear results</button></TbSlot>
            </div>
            <div style={{ order: 18 }}>{/* TBLAYOUT_V1 */}{(() => { const fOn = wdEff.length > 0 || rows.some((r) => (r.dtes ?? dtes).length > 0); if (!fOn || !ran.length) return null; const hasT = ran.some((r) => r.res.trades > 0); return (<div className={'mb-2 rounded-md border px-2 py-1 text-[11px] font-semibold ' + (hasT ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-rose-300 bg-rose-50 text-rose-700')}>{hasT ? 'View filter ON: only matching days are counted. Results are not cleared.' : 'No days match this Day / DTE filter. Your results are safe, change or clear the filter.'}{' '}<button type="button" className="underline" onClick={() => { setWdF([]); setRows((p) => p.map((r) => ({ ...r, dtes: [] }))); }}>Clear filter</button></div>); })()}<CombinedMatrix rows={combined} /></div>
            <div className="mb-3 overflow-auto rounded-lg border border-slate-200" style={{ order: 19 }}>
              <div className="bg-slate-50 px-3 py-2 text-[12px] font-semibold text-slate-700">Index-wise summary (click a row to filter the table)</div>
              <table className="w-full text-left text-[11px]">
                <thead className="text-slate-500"><tr>{['Index', 'Strategies', 'Done', 'No trades', 'Failed', 'Profitable', 'P&L'].map((h) => <th key={h} className="px-2 py-1.5">{h}</th>)}</tr></thead>
                <tbody>{byIdx.map((o) => (
                  <tr key={o.name} onClick={() => { setIdxF(idxF === o.name ? 'all' : o.name); setPage(0); }} className={'cursor-pointer border-t border-slate-100 hover:bg-sky-50 ' + (idxF === o.name ? 'bg-sky-100/60' : '')}>
                    <td className="px-2 py-1.5 font-semibold">{o.name}</td><td className="px-2 py-1.5">{o.n}</td><td className="px-2 py-1.5">{o.done}</td><td className="px-2 py-1.5">{o.none || '-'}</td><td className="px-2 py-1.5">{o.failed || '-'}</td>
                    <td className="px-2 py-1.5">{o.traded ? o.profit + ' / ' + o.traded : '-'}</td>
                    <td className="px-2 py-1.5 font-semibold" style={{ color: o.pnl >= 0 ? GREEN : RED }}>{o.traded ? fmt(Math.round(o.pnl)) : '-'}</td>
                  </tr>))}
                </tbody>
              </table>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-2" style={{ order: 2 }}>
              <label className="flex items-center gap-1 text-[12px] text-slate-600"><input type="checkbox" checked={editRows} onChange={(e) => setEditRows(e.target.checked)} />Edit rows</label>
              <span className="text-[12px] text-slate-600">{busy}</span>
              <span className="ml-auto flex flex-wrap items-center gap-1">
                {['all', 'Nifty', 'Sensex', ...[...new Set(rows.map((r) => r.asset))].filter((a) => a !== 'Nifty' && a !== 'Sensex')].map((k) => <button key={k} type="button" onClick={() => { setIdxF(k); setPage(0); }} className={'rounded-full border px-3 py-1 text-[11px] font-bold ' + (idxF === k ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-600')}>{k === 'all' ? 'All' : k}</button>)}
                <span className="mx-1 h-4 w-px bg-slate-300" />
                {[['all', 'Any'], ['profit', 'Profit'], ['loss', 'Loss'], ['unrun', 'Not run']].map(([k, label]) => <button key={k} type="button" onClick={() => { setFlt(k); setPage(0); }} className={'rounded-full border px-3 py-1 text-[11px] font-bold ' + (flt === k ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-slate-600')}>{label}</button>)}
                <input ref={searchRef} className={box + ' !w-44'} placeholder="Search name or #  ( / )" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
                <select className={box + ' !w-auto'} value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="no">Order added</option><option value="manual">Manual order (drag)</option><option value="pnl">P&amp;L high to low</option><option value="time">Entry time</option><option value="name">Name A-Z</option>
                </select>
              </span>
            </div>
            {rows.length ? (
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-[12px]" style={{ order: 3 }}>
                <b>{chosen.length} selected</b>
                {basket && (baskets || []).filter((b) => b.id !== basket.id).length ? (
                  <>
                    <select className={box + ' !w-auto'} value={mv} onChange={(e) => setMv(e.target.value)}>
                      <option value="">Move to basket...</option>
                      {(baskets || []).filter((b) => b.id !== basket.id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                    <button type="button" className={btn} disabled={!mv || !chosen.length || !!busy} onClick={moveChosen}>Move</button>
                  </>
                ) : null}
                
                {pfNote ? <span className="font-semibold text-emerald-700">{pfNote}</span> : null}
              </div>
            ) : null}
            <div className="overflow-x-auto" style={{ order: 4 }}>
              <div className="min-w-[980px] space-y-1">
                <div className="flex items-center gap-2 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-500">
                  <input type="checkbox" checked={allOn} onChange={toggleAll} /><span>All ({shown.length === rows.length ? rows.length : shown.length + ' of ' + rows.length})</span>
                  <span className="ml-auto">{chosen.length ? 'Set for ' + chosen.length + ' selected' : 'Set for all'}</span>
                  <label>Lots <input type="number" min="1" className={mini + ' !w-14'} onChange={(e) => { const v = Number(e.target.value); if (v > 0) setRows((p) => p.map((r) => (!chosen.length || sel[r.no] ? touch(r, { lots: v }) : r))); }} /></label>
                  <label>Slip % <input type="number" min="0" step="0.1" className={mini + ' !w-14'} onChange={(e) => { const v = e.target.value; if (v !== '') setRows((p) => p.map((r) => (!chosen.length || sel[r.no] ? touch(r, { slip: v }) : r))); }} /></label>
                  <span>Day</span>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((n, i) => <button type="button" key={n} className={'rounded border px-1.5 py-0.5 ' + (wdF.includes(i) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white')} onClick={() => setWdF((p) => (p.includes(i) ? p.filter((v) => v !== i) : p.concat(i)))}>{n}</button>)}<button type="button" className={'rounded border px-1.5 py-0.5 font-semibold ' + (wdF.length === 5 ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white')} onClick={() => setWdF(wdF.length === 5 ? [] : [0, 1, 2, 3, 4])}>All days</button>
                  <span className="mx-1 h-4 w-px bg-slate-300" /><span>DTE</span>{[4, 3, 2, 1, 0].map((d) => <button type="button" key={d} className={'rounded border px-1.5 py-0.5 font-semibold ' + (tgtHas(d) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white')} onClick={() => { const on = tgtHas(d); setTgt((a) => (on ? a.filter((v) => v !== d) : a.includes(d) ? a : a.concat(d).sort())); }}>{d}</button>)}
                  <button type="button" className={'rounded border px-1.5 py-0.5 font-semibold ' + (tgtAll() ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white')} onClick={() => setTgt(() => (tgtAll() ? [] : [0, 1, 2, 3, 4]))}>All</button>
                </div>
                {visible.map((r) => {
                  const on = (r.dtes ?? dtes).map(Number);
                  const x = r.res;
                  return (
                    <div key={r.no} data-tbrow="1" onClick={() => openRow(r)} onDragOver={(e) => { if (dragNo !== null) { e.preventDefault(); if (overNo !== r.no) setOverNo(r.no); } }} onDrop={(e) => { e.preventDefault(); dropRow(r.no); }} style={overNo === r.no && dragNo !== null && dragNo !== r.no ? { boxShadow: '0 -3px 0 0 #4f46e5' } : undefined} className={'rounded-md border px-2 py-1 text-[12px] ' + (sel[r.no] ? 'border-indigo-300 bg-indigo-50 ' : 'border-slate-200 bg-white ') + (x ? 'cursor-pointer hover:border-indigo-400' : '')}>
                      <div className="flex items-center gap-2" onClick={x ? undefined : stop}>
                        <span onClick={stop} className="flex items-center gap-2">
                          <span draggable onDragStart={(e) => { setDragNo(r.no); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(r.no)); const el = e.currentTarget.closest('[data-tbrow]'); if (el && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(el, 10, 10); }} onDragEnd={() => { setDragNo(null); setOverNo(null); }} title="Drag to reorder" className="cursor-grab select-none px-0.5 text-[14px] leading-none text-slate-400 hover:text-slate-700">{'\u22EE\u22EE'}</span>
                          <input type="checkbox" checked={!!sel[r.no]} onChange={() => setSel({ ...sel, [r.no]: !sel[r.no] })} />
                          <button type="button" className="w-16 rounded border border-emerald-600 py-1 font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50" disabled={!!busy} onClick={() => run([r])}>{live.includes(r.no) ? <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent align-middle" /> : x ? '\u2713 RUN' : 'RUN'}</button>
                        </span>
                        <span className="rounded bg-indigo-600 px-2 py-1 text-[11px] font-bold text-white">#S-{r.no}</span>
                        <span onClick={stop} className="flex min-w-0 flex-1 items-center gap-1">
                          <button type="button" title={r.pin ? 'Unpin' : 'Pin to top'} className={'text-[15px] leading-none ' + (r.pin ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400')} onClick={() => togglePin(r.no)}>{r.pin ? '\u2605' : '\u2606'}</button>
                          {ren && ren.no === r.no
                            ? <input autoFocus className={mini + ' !w-56 font-semibold'} maxLength={40} value={ren.v} onChange={(e) => setRen({ no: r.no, v: e.target.value })} onBlur={() => renameRow(r.no, ren.v)} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); else if (e.key === 'Escape') { skipRen.current = true; e.target.blur(); } }} />
                            : <span title="Click to rename" className="min-w-0 cursor-text truncate font-semibold hover:text-indigo-700" onClick={() => setRen({ no: r.no, v: r.name || '' })}>{r.name || 'Strategy ' + r.no}</span>}
                        </span>
                        <span className="flex items-center gap-2" onClick={stop}>
                          {editRows ? <><input type="time" className={mini} value={r.entry} onChange={(e) => e.target.value && upd(r.no, { entry: e.target.value })} /><input type="time" className={mini} value={r.exit} onChange={(e) => e.target.value && upd(r.no, { exit: e.target.value })} /></> : <span className="rounded bg-slate-100 px-2 py-1 text-slate-600"><b className={'mr-1 rounded px-1 text-[10px] text-white ' + (r.asset === 'Sensex' ? 'bg-fuchsia-600' : 'bg-sky-600')} title={r.asset}>{r.asset === 'Sensex' ? 'S' : 'N'}</b>{r.entry} - {r.exit}</span>}
                          <span className="w-20 text-right text-[13px] font-bold" style={{ color: x ? (x.pnl >= 0 ? GREEN : RED) : '#94A3B8' }}>{x ? (x.trades ? fmt(Math.round(x.pnl)) : 'No trades') : '-'}</span>
                          <label className="flex items-center gap-1 text-slate-400"><input type="number" min="1" className={mini + ' !w-12'} value={r.lots} onChange={(e) => Number(e.target.value) > 0 && upd(r.no, { lots: Number(e.target.value) })} />x</label>
                          <label className="flex items-center gap-1 text-slate-400">Slip %<input type="number" min="0" step="0.1" className={mini + ' !w-14'} value={r.slip ?? f.slip ?? 0} onChange={(e) => upd(r.no, { slip: e.target.value })} /></label>
                          <span className="flex gap-1">{[4, 3, 2, 1, 0].map((d) => <button type="button" key={d} className={'rounded border px-1.5 py-1 text-[11px] font-semibold ' + (on.includes(d) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-500')} onClick={() => vw(r.no, { dtes: on.includes(d) ? on.filter((v) => v !== d) : on.concat(d).sort() })}>{d} DTE</button>)}</span>
                          <button type="button" title="Update strategy" className={ibtn} disabled={!!busy} onClick={() => setEd(rows.find((x) => x.no === r.no) || r)}><Ic d={IC_EDIT} /></button>
                          <button type="button" title="Open full report" className={ibtn} disabled={!x} onClick={() => openRow(r)}><Ic d={IC_REP} /></button>
                          <button type="button" title="Duplicate" className={ibtn} onClick={() => dup(r)}><Ic d={IC_COPY} /></button>
                          <button type="button" title="Delete" className={ibtn + ' hover:!text-red-600'} onClick={() => removeRows([r.no])}><Ic d={IC_DEL} /></button>
                        </span>
                      </div>
                      {r.why ? <div className="pl-24 text-amber-700">{r.why}</div> : null}
                    </div>);
                })}
              </div>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[12px] text-slate-600" style={{ order: 5 }}>
              <button type="button" className={btn} disabled={pg <= 0} onClick={() => setPage(pg - 1)}>Prev</button>
              <span>Page {pg + 1} of {pages}</span>
              <button type="button" className={btn} disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Next</button>
            </div>
            {/* TIMEBASKET_V7C bottom action bar */}
            <div className="sticky bottom-2 z-10 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg" style={{ order: 6 }}>
              <button type="button" className={btn} onClick={() => onAdd && onAdd()}>+ Add Strategy</button>
              <button type="button" className={btn} onClick={openBulk}>Bulk generate</button>
              {basket ? (
                <>
                  <button type="button" className={btn} onClick={() => { const nm = window.prompt('Rename basket', basket.name); if (nm && nm.trim() && onRename) onRename(basket.id, nm.trim().slice(0, 40)); }}>Rename Basket</button>
                  <button type="button" className={btn + ' !border-red-200 !bg-red-50 !text-red-600'} onClick={() => { if (window.confirm('Remove basket "' + basket.name + '" and all its strategies?') && onRemove) onRemove(basket.id); }}>Remove Basket</button>
                </>
              ) : null}
              <span className="ml-auto" />
              <button type="button" className={btn} disabled={!!busy || !chosen.length} onClick={() => run(chosen)}>Run selected ({chosen.length})</button>
              {prog ? <button type="button" className={btn + ' !text-red-600'} onClick={() => { cancelRun.current = true; }}>Stop</button> : null}
              <button type="button" className="relative min-w-[260px] overflow-hidden rounded-lg bg-emerald-600 px-5 py-2.5 text-[13px] font-bold text-white shadow" disabled={!!busy} onClick={() => run(rows)}>
                {prog ? <span className="absolute inset-y-0 left-0 bg-emerald-900/50 transition-all duration-500" style={{ width: Math.max(4, Math.round((100 * prog.done) / Math.max(1, prog.total))) + '%' }} /> : null}
                <span className="relative">{prog ? 'Running ' + prog.done + ' / ' + prog.total + '...' : 'Run all ' + rows.length + ' strategies'}</span>
              </button>
            </div>
            <div style={{ order: 6 }} className="mt-2 text-right text-[11px] text-slate-500">{isSubscribed ? 'Run all is free with your plan.' : 'Run all uses 1 credit per run (not per strategy). Reports are free.'}</div>
          </>
        )}
        {msg ? <div role="alert" style={{ order: 1 }} className="mt-2 text-[12px] font-semibold text-red-700">{msg}</div> : null}
      </Step>

      {ask ? createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 10060, background: 'rgba(15,23,42,0.45)' }} className="flex items-center justify-center p-4" onClick={() => setAsk(null)}>
          <div className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="text-[15px] font-bold text-slate-800">Save {chosen.length} to Portfolio</div>
            <select className={box} value={ask.folder} onChange={(e) => setAsk({ ...ask, folder: e.target.value })}>
              <option value="">Unfiled</option>
              {pfF.list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value="__new__">+ Create new folder</option>
            </select>
            {ask.folder === '__new__' ? <input autoFocus className={box} maxLength={40} placeholder="Folder name" value={ask.name} onChange={(e) => setAsk({ ...ask, name: e.target.value })} /> : null}
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setAsk(null)}>Cancel</button>
              <button type="button" className="rounded-md bg-indigo-600 px-4 py-1.5 text-[12px] font-bold text-white disabled:opacity-50" disabled={ask.folder === '__new__' && !ask.name.trim()} onClick={() => { const a = ask; setAsk(null); savePf(a.folder, a.name.trim()); }}>Save</button>
            </div>
          </div>
        </div>, document.body) : null}
      {toast ? createPortal(
        <div style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 10050 }} className="flex items-center gap-3 rounded-lg bg-slate-900 px-4 py-2.5 text-[13px] font-semibold text-white shadow-2xl">
          <span>{toast.text}</span>
          {toast.undo ? <button type="button" className="rounded bg-white/15 px-2 py-0.5 text-[12px] font-bold text-sky-300 hover:bg-white/25" onClick={() => { toast.undo(); setToast(null); }}>Undo</button> : null}
          <button type="button" aria-label="Close" className="text-white/60 hover:text-white" onClick={() => setToast(null)}>&#10005;</button>
        </div>, document.body) : null}

      {ed ? <EditModal key={ed.no} row={ed} isSubscribed={isSubscribed} onClose={() => setEd(null)} viewFilter={wdEff.length > 0 || (ed.dtes ?? dtes).length > 0} refilter={refilter} fWd={wdEff} fDt={(ed.dtes ?? dtes).map(Number)} onTest={retest} onReplace={editReplace} onCopy={editCopy} /> : null}

      {rep ? createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 10000, background: '#EEF1F6', display: 'flex', flexDirection: 'column' }}>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2">
            <button type="button" className={btn} disabled={pos <= 0 || !!rep.loading} onClick={() => go(-1)}>&lt; Prev</button>
            <button type="button" className={btn} disabled={pos < 0 || pos >= nav.length - 1 || !!rep.loading} onClick={() => go(1)}>Next &gt;</button>
            <b className="text-[14px] text-slate-900">{rep.title}</b>
            <span className="text-[12px] text-slate-500">{pos >= 0 ? (pos + 1) + ' of ' + nav.length : ''}</span>
            <span className="text-[11px] text-slate-400">Arrow keys: previous / next</span>
            <button type="button" className={btn + ' ml-auto'} onClick={() => setRep(null)}>Close (Esc)</button>
          </div>
          <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
            {rep.loading ? <PfProgress n={rep.n} />
              : rep.err ? <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-[13px] font-semibold text-red-700">{rep.err}</div>
                : rep.A.empty ? <div className="text-slate-600">No trades.</div>
                  : <ReportBody key={rep.no} A={rep.A} strats={rep.A.strats} />}
          </div>
        </div>, document.body) : null}
    </div>
  );
}
