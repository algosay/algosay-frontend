/* TIMEBASKET_V3 - Generator + basket list. Save / load in a basket. Click a run strategy: full Portfolio report with Prev / Next. */
import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { API } from './bulkPipeline';
import { deductUserCredit } from '../firebase';
import { analyze, ReportBody } from './PortfolioView';
import { CombinedMatrix } from './BulkStrategyRunner'; // TIMEREPORT_V11
import EditModal from './TimeEditModal'; // TIMEBASKET_V4
import TimeMatrix from './TimeMatrix'; // TIMEBASKET_V5
import { savePfRun, pfFolders, pfCount } from './tbPortfolio'; // TIMEBASKET_V6

const MAX = 1000;
const CHUNK = 50;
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
const Step = ({ n, title, hint, children }) => (
  <div className={card}>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-[12px] font-bold text-white">{n}</span>
      <b className="text-[14px]">{title}</b>
      <span className="text-[11px] text-slate-500">{hint}</span>
    </div>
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
const Spark = ({ m }) => {
  const v = Object.keys(m || {}).sort().map((k) => Number(m[k]) || 0);
  if (v.length < 2) return <span className="text-slate-300">-</span>;
  let c = 0; const pts = v.map((x) => { c += x; return c; });
  const mn = Math.min(0, ...pts); const mx = Math.max(0, ...pts); const rg = mx - mn || 1;
  const w = 72; const h = 22;
  const d = pts.map((p, i) => ((i * (w - 2)) / (pts.length - 1) + 1).toFixed(1) + ',' + (h - 2 - ((p - mn) / rg) * (h - 4)).toFixed(1)).join(' ');
  return <svg width={w} height={h}><polyline points={d} fill="none" stroke={pts[pts.length - 1] >= 0 ? GREEN : RED} strokeWidth="1.6" strokeLinejoin="round" /></svg>;
};

export default function TimeBasket({ f, legs, days, dtes, buildText, user, isSubscribed, userCredits, basket, folders, initialRows, onDirty, onSave, onSaveNew, onRename, onRemove, addRef }) {
  const [g, setG] = useState({ from: '13:15', to: '13:59', every: 2, hold: 31, sl: '', tp: '', idx: 'same' });
  const [rows, setRows] = useState(initialRows || []);
  const base = useRef(initialRows || []);
  const [build, setBuild] = useState(!(initialRows && initialRows.length));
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
  // TIMEBASKET_V8
  const [toast, setToast] = useState(null);
  const [prog, setProg] = useState(null);
  const cancelRun = useRef(false);
  const [pfBusy, setPfBusy] = useState('');
  const [pfNote, setPfNote] = useState('');
  const [pfF, setPfF] = useState({ list: [], pick: '', loaded: false });
  const runCache = useRef(new Map());
  const seq = useRef((initialRows || []).reduce((m, r) => Math.max(m, r.no), 0));
  const tok = useRef(0);
  const cache = useRef(new Map());
  const goRef = useRef(null);
  const isRep = !!rep;

  const raw = (r) => {
    const ls = r.legs.map((l) => ({ ...l, sl: r.sl || l.sl, tp: r.tp || l.tp }));
    const t = buildText({ ...f, asset: r.asset, entry: r.entry, exit: r.exit, lots: r.lots, osl: r.osl, otp: r.otp }, ls);
    if (t.why) throw new Error('#' + r.no + ': ' + t.why);
    return t.text;
  };
  const touch = (r, patch) => ({ ...r, ...patch, before: r.before || r.res, res: null, why: '' });
  const upd = (no, patch) => setRows((p) => p.map((r) => (r.no === no ? touch(r, patch) : r)));
  const chosen = rows.filter((r) => sel[r.no]);
  const applySel = (fn) => setRows((p) => p.map((r) => (sel[r.no] ? fn(r) : r)));

  const times = () => { const out = []; const step = Math.max(1, Number(g.every)); for (let m = mins(g.from); m <= mins(g.to); m += step) out.push(m); return out; };
  const assets = g.idx === 'both' ? ['Nifty', 'Sensex'] : [f.asset];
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
        const r = { no: seq.current, asset: a, entry: hm(m), exit, sl, tp, lots: f.lots, osl: f.osl, otp: f.otp, legs: legs.map((l) => ({ ...l })), res: null, before: null, why: '' };
        raw(r);
        out.push(r);
      }))));
      setRows((p) => p.concat(out));
    } catch (e) { setMsg(e.message); }
  };

  const addOne = () => { // TBUI_V1: add one strategy from the Add Strategy form
    try {
      if (rows.length + 1 > MAX) throw new Error('Workspace is full. Maximum is ' + MAX + ' strategies.');
      const r = { no: seq.current + 1, asset: f.asset, entry: f.entry, exit: f.exit, sl: '', tp: '', lots: f.lots, osl: f.osl, otp: f.otp, legs: legs.map((l) => ({ ...l })), res: null, before: null, why: '' };
      raw(r);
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
      const prep = items.map((r) => ({ no: r.no, raw: raw(r) }));
      for (let i = 0; i < prep.length; i += CHUNK) {
        const part = prep.slice(i, i + CHUNK);
        if (cancelRun.current) { setMsg('Stopped. ' + done + ' of ' + prep.length + ' were run.'); break; }
        const out = await job({ prompts: part, fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: Number(f.slip) || 0, weekdays: days, dtes }, (p) => { setBusy(done + ' of ' + prep.length + ' done, batch ' + p + '%'); setProg({ done: done + Math.round((part.length * p) / 100), total: prep.length }); });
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
    setBusy(''); setProg(null);
  };

  // full report for one strategy: loaded only when it is opened, last 8 kept in memory
  const openRep = async (r) => {
    const my = tok.current + 1; tok.current = my;
    const title = '#' + r.no + '  ' + r.asset + '  ' + r.entry + ' - ' + r.exit + (r.sl ? '  SL ' + r.sl : '') + (r.tp ? '  TP ' + r.tp : '');
    let sig;
    try { sig = r.no + '|' + raw(r) + '|' + [f.from, f.to, f.slip, days.join(), dtes.join()].join('|'); } catch (e) { setMsg(e.message); return; }
    if (cache.current.has(sig)) { setRep({ no: r.no, title, A: cache.current.get(sig) }); return; }
    setRep({ no: r.no, title, loading: true });
    try {
      const body = { prompts: [{ no: r.no, raw: raw(r) }], fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: Number(f.slip) || 0, weekdays: days, dtes, portfolio: true, rebuildOnly: true };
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

  const val = (r) => (sort === 'no' ? -r.no : r.res && r.res[sort] !== null && r.res[sort] !== undefined ? r.res[sort] : -Infinity);
  const pass = (r) => (flt === 'all' ? true : flt === 'unrun' ? !r.res : flt === 'profit' ? !!r.res && r.res.pnl > 0 : !!r.res && r.res.pnl <= 0);
  const textOf = (r) => { try { return raw(r).toLowerCase(); } catch (e) { return ''; } };
  const find = q.trim().toLowerCase();
  const hit = (r) => !find || (/^#?\d+$/.test(find) ? r.no === Number(find.replace('#', '')) : textOf(r).includes(find));
  const shown = rows.filter((r) => pass(r) && (idxF === 'all' || r.asset === idxF) && hit(r)).sort((a, b) => val(b) - val(a));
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
  const retest = async (d) => {
    if (!f.from || !f.to) throw new Error('Select From and To date in Period and filters.');
    if (!isSubscribed && userCredits <= 0) throw new Error('Insufficient credits. Please recharge first.');
    const text = raw(d);
    const out = await job({ prompts: [{ no: d.no, raw: text }], fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: Number(f.slip) || 0, weekdays: days, dtes }, () => {});
    const x = out[0];
    if (!x || x.status !== 'done') throw new Error((x && x.reason) || 'Could not run this strategy.');
    if (!isSubscribed && !(await deductUserCredit(user.uid))) throw new Error('Could not deduct the credit.');
    return x.res;
  };
  const pick = (d) => ({ asset: d.asset, entry: d.entry, exit: d.exit, lots: d.lots, osl: d.osl, otp: d.otp, sl: d.sl, tp: d.tp, legs: d.legs });
  const editReplace = (no, d, res) => {
    raw(d);
    setRows((p) => p.map((r) => (r.no === no ? { ...r, ...pick(d), res: res || null, before: r.res || r.before, why: '' } : r)));
    setEd(null);
  };
  const editCopy = (d, res) => {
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
  const pfSig = (r) => r.no + '|' + raw(r) + '|' + [f.from, f.to, f.slip, days.join(), dtes.join()].join('|');
  // rebuilds the full trade data (free, no credit); kept in memory so Open and Save do not rebuild twice
  const pfRuns = async (items, onStep) => {
    const sigs = items.map((r) => pfSig(r));
    const need = [];
    items.forEach((r, i) => { if (!runCache.current.has(sigs[i])) need.push({ r, sig: sigs[i] }); });
    for (let i = 0; i < need.length; i += 50) { // TBPF_V1
      const part = need.slice(i, i + 50);
      onStep(i, need.length);
      const out = await job({ prompts: part.map((x) => ({ no: x.r.no, raw: raw(x.r) })), fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: Number(f.slip) || 0, weekdays: days, dtes, portfolio: true, rebuildOnly: true }, () => {});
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
    setRep({ no: -1, title, loading: true });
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
  const savePf = async () => {
    const items = pfItems(500);
    if (!items) return;
    if (!user || !user.uid) { setMsg('Please log in.'); return; }
    setPfBusy('Preparing...');
    try {
      const have = await pfCount(user.uid);
      if (have + items.length > 2000) throw new Error('Your Portfolio holds up to 2000 strategies. You have ' + have + '.');
      const got = await pfRuns(items, (i, n) => setPfBusy('Building ' + i + ' of ' + n + '...'));
      let ok = 0;
      for (let i = 0; i < got.length; i += 1) {
        setPfBusy('Saving ' + (i + 1) + ' of ' + got.length + '...');
        await savePfRun(user.uid, got[i].run, pfName(got[i].r), pfF.pick, raw(got[i].r));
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
    setRows((p) => p.concat([{ ...r, no: n, res: null, before: null, why: '' }])); say('Strategy #' + n + ' copied');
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

  const allOn = visible.length > 0 && visible.every((r) => sel[r.no]);
  const toggleAll = () => { const n = { ...sel }; visible.forEach((r) => { if (allOn) delete n[r.no]; else n[r.no] = true; }); setSel(n); };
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

  const ran = rows.filter((r) => r.res);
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
    const all = rows.filter((r) => r.asset === name);
    const done = all.filter((r) => r.res);
    const t = done.filter((r) => r.res.trades > 0);
    return { name, n: all.length, done: done.length, none: done.length - t.length, failed: all.filter((r) => !r.res && r.why).length, profit: t.filter((r) => r.res.pnl > 0).length, traded: t.length, pnl: t.reduce((a, r) => a + r.res.pnl, 0) };
  });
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
    const head = ['No', 'Index', 'From', 'To', 'Entry', 'Exit', 'Lots', 'SL', 'Target', 'Trades', 'P&L', 'After charges', 'Trade win %', 'Day win %', 'Max DD', 'Expect/day', 'Exp. ratio', 'R/MDD', 'PF (days)', 'Error', 'Strategy'];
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
  const th = (h, i) => <th key={i} className="whitespace-nowrap px-2 py-2 text-right">{h}</th>;
  const stop = (e) => e.stopPropagation();
  const num = (r, k, color) => (
    <td className="px-2 py-1.5 text-right" style={color && r.res ? { color: r.res[k] >= 0 ? GREEN : RED, fontWeight: 600 } : undefined}>
      {r.res ? fmt(r.res[k]) : '-'}{r.before && !r.res ? <div className="text-[10px] text-slate-400">was {fmt(r.before[k])}</div> : null}
    </td>
  );
  const field = (label, el) => <label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{el}</label>;
  const gi = (k, props) => <input className={box} value={g[k]} onChange={(e) => setG({ ...g, [k]: e.target.value })} {...props} />;
  const bi = (k, ph) => <input className={box + ' !w-24'} type="number" min="0" placeholder={ph} value={bulk[k]} onChange={(e) => setBulk({ ...bulk, [k]: e.target.value })} />;

  return (
    <div className="space-y-3">
      <Step n="2" title="Bulk generate" hint="Many entry times at once. Uses the legs and lots from the Add Strategy form.">
        <button type="button" className={btn} onClick={() => setBuild(!build)}>{build ? 'Hide generator' : '+ Bulk generate'}</button>
        {build ? (<div className="mt-3">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-500">Quick presets:</span>
          {PRESETS.map(([label, v]) => <button key={label} type="button" className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100" onClick={() => setG({ ...g, ...v })}>{label}</button>)}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-7">
          {field('Index', <select className={box} value={g.idx} onChange={(e) => setG({ ...g, idx: e.target.value })}><option value="same">Same as above</option><option value="both">Nifty + Sensex</option></select>)}
          {field('Entry from', gi('from', { type: 'time' }))}
          {field('Entry to', gi('to', { type: 'time' }))}
          {field('Every (min)', <select className={box} value={g.every} onChange={(e) => setG({ ...g, every: e.target.value })}>{[1, 2, 3, 5, 10, 15, 30].map((x) => <option key={x}>{x}</option>)}</select>)}
          {field('Hold (min, 0 = exit above)', gi('hold', { type: 'number', min: 0 }))}
          {field('SL values', gi('sl', { placeholder: '25,50,75' }))}
          {field('Target values', gi('tp', { placeholder: '33,45' }))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" disabled={!!busy || !count} onClick={add}>Add {count} to workspace</button>
          <span className="text-[12px] text-slate-600">{g.from}-{g.to}, every {g.every} min, {sls.length} SL, {tps.length} Target, {assets.length} index = {count} strategies</span>
        </div></div>) : null}
      </Step>

      <Step n="3" title={'Strategies: ' + (basket ? basket.name : 'unsaved') + ' (' + rows.length + ')'} hint="Run, sort, then click a strategy to open its full report.">
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
          {basket ? (
            <>
              <button type="button" className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" disabled={saving || !!busy} onClick={doSave}>{saving ? 'Saving...' : 'Save to basket'}</button>
              <span className="text-[12px] font-semibold" style={{ color: dirty ? '#B45309' : '#047857' }}>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
            </>
          ) : (
            <>
              <input className={box + ' !w-44'} maxLength={40} placeholder="New basket name" value={sv.name} onChange={(e) => setSv({ ...sv, name: e.target.value })} />
              <select className={box + ' !w-auto'} value={sv.folder} onChange={(e) => setSv({ ...sv, folder: e.target.value })}><option value="">Unfiled</option>{(folders || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
              <button type="button" className="rounded-md bg-slate-900 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" disabled={saving || !!busy || !rows.length} onClick={doSaveNew}>{saving ? 'Saving...' : 'Save as new basket'}</button>
              <span className="text-[12px] text-slate-500">Not saved yet. Open a basket on the left, or save this as a new one.</span>
            </>
          )}
          {note ? <span className="text-[12px] font-semibold text-emerald-700">{note}</span> : null}
        </div>
        {!rows.length ? <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
          <div className="text-[13px] font-semibold text-slate-700">This basket is empty</div>
          <div className="mt-1 text-[12px] text-slate-500">Generate many strategies at once, or save one from the Single Strategy tab.</div>
          <button type="button" className="mt-3 rounded-md bg-indigo-600 px-4 py-1.5 text-[12px] font-bold text-white" onClick={() => setBuild(true)}>Open generator</button>
        </div> : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <b className="text-[13px]">Results</b>
              <button type="button" className={btn + ' ml-auto'} disabled={!ran.length || !!busy || !!pfBusy} onClick={() => pick4('all')}>Select all for Portfolio</button>
              <button type="button" className={btn} onClick={csv}>Download CSV</button>
              <button type="button" className={btn + ' !text-red-600'} disabled={!ran.length || !!busy} onClick={clearRes}>Clear results</button>
            </div>
            <CombinedMatrix rows={combined} />
            <div className="my-3 grid grid-cols-2 gap-2 md:grid-cols-5">
              <Stat label="Strategies" value={rows.length} sub={ran.length + ' run'} />
              <Stat label="Done with trades" value={traded.length} />
              <Stat label="No trades" value={ran.length - traded.length} />
              <Stat label="Failed" value={failed} color={failed ? RED : undefined} />
              <Stat label="Selected" value={chosen.length} sub={busy || 'ready'} />
              <Stat label="Profitable" value={traded.length ? wins + ' (' + Math.round((100 * wins) / traded.length) + '%)' : '-'} color={GREEN} />
              <Stat label="Losing" value={traded.length ? traded.length - wins : '-'} color={traded.length - wins ? RED : undefined} />
              <Stat label="Total P&L" value={traded.length ? fmt(Math.round(total)) : '-'} color={total >= 0 ? GREEN : RED} />
              <Stat label="Best" value={top ? '#' + top.no + '  ' + fmt(top.res.pnl) : '-'} sub={top ? top.entry + '-' + top.exit : ''} color={GREEN} />
              <Stat label="Worst" value={worst ? '#' + worst.no + '  ' + fmt(worst.res.pnl) : '-'} sub={worst ? worst.entry + '-' + worst.exit : ''} color={RED} />
            </div>
            <div className="mb-3 overflow-auto rounded-lg border border-slate-200">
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
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px]">
              <input className={box + ' !w-64'} placeholder="Search # or strategy text" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
              <span className="text-slate-500">{shown.length} shown</span>
              <span className="ml-2 text-[11px] font-semibold text-slate-500">SELECT</span>
              <button type="button" className={btn} onClick={() => pick4('all')}>All shown</button>
              <button type="button" className={btn} onClick={() => pick4('profit')}>Profitable</button>
              <button type="button" className={btn} onClick={() => pick4('loss')}>Losing</button>
              <button type="button" className={btn} onClick={() => pick4('top', 10)}>Top 10 P&L</button>
              <button type="button" className={btn} onClick={() => pick4('top', 50)}>Top 50 P&L</button>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <button type="button" className={btn} disabled={!!busy} onClick={() => run(chosen)}>Run selected ({chosen.length})</button>
              <button type="button" className="rounded-md bg-emerald-600 px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" disabled={!!busy} onClick={() => run(rows)}>Run all {rows.length} ({isSubscribed ? 'Free' : '1 Credit'})</button>
              <select className={box + ' !w-auto'} value={sort} onChange={(e) => { setSort(e.target.value); setPage(0); }}><option value="no">Sort: list order</option><option value="pnl">Sort: Net P&L</option><option value="rmdd">Sort: R/MDD</option><option value="maxDD">Sort: smallest drawdown</option><option value="dayWin">Sort: Day win %</option><option value="afterCharges">Sort: After charges</option><option value="tradeWin">Sort: Trade win %</option><option value="expDay">Sort: Expect/day</option><option value="pf">Sort: PF (days)</option></select>
              <select className={box + ' !w-auto'} value={flt} onChange={(e) => { setFlt(e.target.value); setPage(0); }}><option value="all">Show: all</option><option value="profit">Show: profitable</option><option value="loss">Show: losing</option><option value="unrun">Show: not run</option></select>
              <span className="flex items-center gap-1 text-[12px] text-slate-600">Range <input className={mini + ' !w-14'} value={rng.a} onChange={(e) => setRng({ ...rng, a: e.target.value })} /> to <input className={mini + ' !w-14'} placeholder="end" value={rng.b} onChange={(e) => setRng({ ...rng, b: e.target.value })} /><button type="button" className={btn} onClick={pickRange}>Select</button></span>
              <label className="flex items-center gap-1 text-[12px] text-slate-600"><input type="checkbox" checked={editRows} onChange={(e) => setEditRows(e.target.checked)} />Edit rows</label>
              <span className="text-[12px] text-slate-600">{busy}</span>
              {prog ? (
                <span className="flex min-w-[240px] flex-1 items-center gap-2">
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200"><span className="block h-full rounded-full bg-emerald-500 transition-all" style={{ width: Math.round((100 * prog.done) / Math.max(1, prog.total)) + '%' }} /></span>
                  <span className="text-[12px] font-semibold text-slate-700">{prog.done}/{prog.total}</span>
                  <button type="button" className={btn + ' !text-red-600'} title="Stops after the current batch" onClick={() => { cancelRun.current = true; }}>Stop</button>
                </span>
              ) : null}
            </div>
            {chosen.length ? (
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-[12px]">
                <b>{chosen.length} selected</b>
                {bi('sl', 'SL')}<button type="button" className={btn} onClick={() => applySel((r) => touch(r, { sl: bulk.sl }))}>Set SL</button>
                {bi('tp', 'Target')}<button type="button" className={btn} onClick={() => applySel((r) => touch(r, { tp: bulk.tp }))}>Set Target</button>
                {bi('lots', 'Lots')}<button type="button" className={btn} onClick={() => { if (Number(bulk.lots) > 0) applySel((r) => touch(r, { lots: Number(bulk.lots) })); }}>Set lots</button>
                <input className={box + ' !w-24'} type="number" placeholder="+/- min" value={bulk.shift} onChange={(e) => setBulk({ ...bulk, shift: e.target.value })} /><button type="button" className={btn} onClick={shift}>Shift time</button>
                <button type="button" className={btn} onClick={copyOther}>Copy to {chosen[0].asset === 'Nifty' ? 'Sensex' : 'Nifty'}</button>
                <button type="button" className={btn + ' !text-red-600'} onClick={() => { removeRows(chosen.map((r) => r.no)); setSel({}); }}>Delete</button>
                <button type="button" className={btn} onClick={() => setSel({})}>Clear</button>
                <span className="text-slate-300">|</span>
                <button type="button" className={btn} disabled={!!busy || !!pfBusy} onClick={openPf}>Open as Portfolio</button>
                <select className={box + ' !w-auto'} value={pfF.pick} onChange={(e) => setPfF({ ...pfF, pick: e.target.value })}><option value="">Portfolio: Unfiled</option>{pfF.list.map((x) => <option key={x.id} value={x.id}>{'Portfolio: ' + x.name}</option>)}</select>
                <button type="button" className={btn} disabled={!!busy || !!pfBusy} onClick={savePf}>{pfBusy || 'Save to Portfolio'}</button>
                {pfNote ? <span className="font-semibold text-emerald-700">{pfNote}</span> : null}
              </div>
            ) : null}
            <TimeMatrix rows={rows} onOpen={openRow} onPick={(nos) => { const n = {}; nos.forEach((no) => { n[no] = true; }); setSel(n); }} />
            <div className="max-h-[560px] overflow-auto">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="px-2 py-2"><input type="checkbox" checked={allOn} onChange={toggleAll} /></th>{['#', 'Index', 'Time', 'Lots', 'SL', 'Target', 'Trades', 'Net P&L', 'After charges', 'Trade win %', 'Day win %', 'Max DD', 'Expect/day', 'Exp. ratio', 'R/MDD', 'PF (days)', 'Trend', ''].map(th)}</tr></thead>
                <tbody>{visible.map((r) => (
                  <tr key={r.no} onClick={() => openRow(r)} className={'h-11 border-b border-slate-100 text-right ' + (r.res ? 'cursor-pointer hover:bg-sky-50 ' : '') + (sel[r.no] ? 'bg-sky-100/60' : '')}>
                    <td className="px-2" onClick={stop}><input type="checkbox" checked={!!sel[r.no]} onChange={() => setSel({ ...sel, [r.no]: !sel[r.no] })} /></td>
                    <td className="px-2"><span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-600">#{r.no}</span></td><td className="px-2"><span className={'rounded px-1.5 py-0.5 text-[11px] font-semibold ' + (r.asset === 'Nifty' ? 'bg-indigo-50 text-indigo-700' : 'bg-amber-50 text-amber-700')}>{r.asset}</span></td>
                    {editRows ? (
                      <td className="px-1" onClick={stop}><div className="flex gap-1"><input type="time" className={mini} value={r.entry} onChange={(e) => e.target.value && upd(r.no, { entry: e.target.value })} /><input type="time" className={mini} value={r.exit} onChange={(e) => e.target.value && upd(r.no, { exit: e.target.value })} /></div></td>
                    ) : <td className="whitespace-nowrap px-2">{r.entry} - {r.exit}</td>}
                    {editRows ? (
                      <>
                        <td className="w-14 px-1" onClick={stop}><input type="number" min="1" className={mini} value={r.lots} onChange={(e) => Number(e.target.value) > 0 && upd(r.no, { lots: Number(e.target.value) })} /></td>
                        <td className="w-16 px-1" onClick={stop}><input type="number" min="0" className={mini} placeholder="Leg" value={r.sl} onChange={(e) => upd(r.no, { sl: e.target.value })} /></td>
                        <td className="w-16 px-1" onClick={stop}><input type="number" min="0" className={mini} placeholder="Leg" value={r.tp} onChange={(e) => upd(r.no, { tp: e.target.value })} /></td>
                      </>
                    ) : <><td className="px-2">{r.lots}</td><td className="px-2">{r.sl || 'Leg'}</td><td className="px-2">{r.tp || 'Leg'}</td></>}
                    {r.why ? <td colSpan="11" className="px-2 text-left text-amber-700">{r.why}</td> : <>{num(r, 'trades')}{num(r, 'pnl', true)}{num(r, 'afterCharges', true)}{num(r, 'tradeWin')}{num(r, 'dayWin')}{num(r, 'maxDD')}{num(r, 'expDay', true)}{num(r, 'expRatio')}{num(r, 'rmdd')}{num(r, 'pf')}<td className="px-2"><Spark m={r.res && r.res.monthly} /></td></>}
                    <td className="whitespace-nowrap px-2" onClick={stop}>
                      <button type="button" className="rounded-md bg-emerald-600 px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-50" disabled={!!busy} onClick={() => run([r])}>&#9654; Run</button>{' '}
                      <button type="button" title="Open full report" className={ibtn} disabled={!r.res} onClick={() => openRow(r)}><Ic d={IC_REP} /></button>{' '}
                      <button type="button" title="Update strategy" className={ibtn} disabled={!!busy} onClick={() => setEd(r)}><Ic d={IC_EDIT} /></button>{' '}
                      <button type="button" title="Duplicate" className={ibtn} onClick={() => dup(r)}><Ic d={IC_COPY} /></button>{' '}
                      <button type="button" title="Delete" className={ibtn + ' hover:!text-red-600'} onClick={() => removeRows([r.no])}><Ic d={IC_DEL} /></button>
                    </td>
                  </tr>))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[12px] text-slate-600">
              <button type="button" className={btn} disabled={pg <= 0} onClick={() => setPage(pg - 1)}>Prev</button>
              <span>Page {pg + 1} of {pages}</span>
              <button type="button" className={btn} disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Next</button>
            </div>
            {/* TIMEBASKET_V7C bottom action bar */}
            <div className="sticky bottom-2 z-10 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg">
              <button type="button" className={btn} onClick={() => { setBuild(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>+ Add Strategy</button>
              {basket ? (
                <>
                  <button type="button" className={btn} onClick={() => { const nm = window.prompt('Rename basket', basket.name); if (nm && nm.trim() && onRename) onRename(basket.id, nm.trim().slice(0, 40)); }}>Rename Basket</button>
                  <button type="button" className={btn + ' !border-red-200 !bg-red-50 !text-red-600'} onClick={() => { if (window.confirm('Remove basket "' + basket.name + '" and all its strategies?') && onRemove) onRemove(basket.id); }}>Remove Basket</button>
                </>
              ) : null}
              <span className="ml-auto" />
              <button type="button" className={btn} disabled={!!busy || !chosen.length} onClick={() => run(chosen)}>Run selected ({chosen.length})</button>
              <button type="button" className="rounded-md bg-emerald-600 px-4 py-1.5 text-[12px] font-bold text-white disabled:opacity-50" disabled={!!busy} onClick={() => run(rows)}>Run all {rows.length} strategies</button>
            </div>
            <div className="mt-2 text-right text-[11px] text-slate-500">{isSubscribed ? 'Run all is free with your plan.' : 'Run all uses 1 credit per run (not per strategy). Reports are free.'}</div>
          </>
        )}
        {msg ? <div role="alert" className="mt-2 text-[12px] font-semibold text-red-700">{msg}</div> : null}
      </Step>

      {toast ? createPortal(
        <div style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 10050 }} className="flex items-center gap-3 rounded-lg bg-slate-900 px-4 py-2.5 text-[13px] font-semibold text-white shadow-2xl">
          <span>{toast.text}</span>
          {toast.undo ? <button type="button" className="rounded bg-white/15 px-2 py-0.5 text-[12px] font-bold text-sky-300 hover:bg-white/25" onClick={() => { toast.undo(); setToast(null); }}>Undo</button> : null}
          <button type="button" aria-label="Close" className="text-white/60 hover:text-white" onClick={() => setToast(null)}>&#10005;</button>
        </div>, document.body) : null}

      {ed ? <EditModal key={ed.no} row={ed} isSubscribed={isSubscribed} onClose={() => setEd(null)} onTest={retest} onReplace={editReplace} onCopy={editCopy} /> : null}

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
            {rep.loading ? <div className="py-24 text-center text-[13px] text-slate-600">Building report...</div>
              : rep.err ? <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-[13px] font-semibold text-red-700">{rep.err}</div>
                : rep.A.empty ? <div className="text-slate-600">No trades.</div>
                  : <ReportBody key={rep.no} A={rep.A} strats={rep.A.strats} />}
          </div>
        </div>, document.body) : null}
    </div>
  );
}
