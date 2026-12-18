/* TIMEFACTORY_V1 - generate many Time Based strategies, run in Fast lane, open the Portfolio report, tweak one. */
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { API } from './bulkPipeline';
import { deductUserCredit } from '../firebase';
import { analyze, ReportBody } from './PortfolioView';

const MAX = 2000; // TBBIG_V1
const CHUNK = 50;
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const list = (s) => String(s).split(',').map((x) => x.trim()).filter((x) => Number(x) > 0);
const box = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[12px]';
const btn = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50';
const fmt = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN'));

const call = async (path, body) => {
  const r = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  if (!r.ok) throw new Error('Server error ' + r.status);
  return r.json();
};
const job = async (body, onPct) => {
  const { job_id: id } = await call('/bulk_fast_async', body);
  const began = Date.now(); let fails = 0;
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 1500));
    if (Date.now() - began > 15 * 60 * 1000) throw new Error('Timed out');
    let p;
    try { p = await call('/run_strategy_progress/' + id); fails = 0; } catch (e) { fails += 1; if (fails >= 10) throw e; continue; }
    if (p.status === 'done') return p.result.results;
    if (p.status === 'error') throw new Error(p.error || 'Backtest failed');
    onPct(Math.round(p.percent || 0));
  }
};

export default function TimeFactory({ f, legs, days, dtes, buildText, user, isSubscribed, userCredits }) {
  const [g, setG] = useState({ from: '13:15', to: '13:59', every: 2, hold: 31, sl: '', tp: '', idx: 'same' });
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [sort, setSort] = useState('no');
  const [edit, setEdit] = useState(null);
  const [rep, setRep] = useState(null);

  const request = (items, extra) => ({ prompts: items.map((r) => ({ no: r.no, raw: r.raw })), fromDate: f.from, toDate: f.to, dateMode: 'prompt', slippage: Number(f.slip) || 0, weekdays: days, dtes, ...extra });
  const make = (no, asset, entry, exit, sl, tp) => {
    const ls = legs.map((l) => ({ ...l, sl: sl || l.sl, tp: tp || l.tp }));
    const t = buildText({ ...f, asset, entry, exit }, ls);
    if (t.why) throw new Error(t.why);
    return { no, asset, entry, exit, sl, tp, raw: t.text, res: null, before: null, why: '' };
  };
  const times = () => { const out = []; for (let m = mins(g.from); m <= mins(g.to); m += Number(g.every)) out.push(m); return out; };
  const assets = g.idx === 'both' ? ['Nifty', 'Sensex'] : [f.asset];
  const sls = list(g.sl).length ? list(g.sl) : [''];
  const tps = list(g.tp).length ? list(g.tp) : [''];
  const count = g.from && g.to ? times().length * assets.length * sls.length * tps.length : 0;

  const generate = () => {
    setMsg('');
    try {
      if (!count) throw new Error('Check the entry time range.');
      if (count > MAX) throw new Error(count + ' strategies. Maximum is ' + MAX + '. Reduce a range.');
      const out = [];
      assets.forEach((a) => times().forEach((m) => sls.forEach((sl) => tps.forEach((tp) => {
        const exit = Number(g.hold) ? hm(Math.min(m + Number(g.hold), 929)) : f.exit;
        out.push(make(out.length + 1, a, hm(m), exit, sl, tp));
      }))));
      setRows(out);
    } catch (e) { setMsg(e.message); }
  };

  const run = async (items) => {
    if (!isSubscribed && userCredits <= 0) { setMsg('Insufficient credits. Please recharge first.'); return; }
    setMsg(''); let paid = isSubscribed; let done = 0;
    try {
      for (let i = 0; i < items.length; i += CHUNK) {
        const part = items.slice(i, i + CHUNK);
        const out = await job(request(part), (p) => setBusy(done + ' of ' + items.length + ' done, batch ' + p + '%'));
        if (!paid && out.some((x) => x.status === 'done')) {
          if (!(await deductUserCredit(user.uid))) throw new Error('Could not deduct the credit.');
          paid = true;
        }
        const by = {}; out.forEach((x) => { by[x.no] = x; });
        setRows((p) => p.map((r) => (by[r.no] ? { ...r, res: by[r.no].status === 'done' ? by[r.no].res : null, why: by[r.no].status === 'done' ? '' : by[r.no].reason } : r)));
        done += part.length;
        setBusy(done + ' of ' + items.length + ' done');
      }
    } catch (e) { setMsg(e.message); }
    setBusy('');
  };

  const report = async (r) => {
    setMsg(''); setBusy('Building report');
    try {
      const x = (await job(request([r], { portfolio: true, rebuildOnly: true }), (p) => setBusy('Building report ' + p + '%')))[0];
      if (!x.run) throw new Error(x.reason || 'No trades for this strategy.');
      const A = analyze([{ name: x.run.name, color: '#1d4ed8', margin: x.run.summary.margin, trades: x.run.payload.trades || [], mtm: x.run.payload.mtm || {} }], false, 0);
      setRep({ A, title: r.asset + ' ' + r.entry + '-' + r.exit });
    } catch (e) { setMsg(e.message); }
    setBusy('');
  };

  const retest = async () => {
    try {
      const n = make(edit.no, edit.asset, edit.entry, edit.exit, edit.sl, edit.tp);
      n.before = rows.find((r) => r.no === edit.no).res;
      setRows((p) => p.map((r) => (r.no === n.no ? n : r)));
      setEdit(null);
      await run([n]);
    } catch (e) { setMsg(e.message); }
  };

  const val = (r) => (sort === 'no' ? -r.no : r.res && r.res[sort] !== null && r.res[sort] !== undefined ? r.res[sort] : -Infinity);
  const shown = [...rows].sort((a, b) => val(b) - val(a));
  const field = (label, el) => <label className="block"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>{el}</label>;
  const gi = (k, props) => <input className={box} value={g[k]} onChange={(e) => setG({ ...g, [k]: e.target.value })} {...props} />;
  const cell = (r, k) => <td className="px-2 py-1.5 text-right">{r.res ? fmt(r.res[k]) : '-'}{r.before && r.res ? <div className="text-[10px] text-slate-400">was {fmt(r.before[k])}</div> : null}</td>;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <b className="text-[14px]">Strategy Factory</b>
      <p className="mb-3 text-[11px] text-slate-500">The legs, lots, dates and filters selected above are the template.</p>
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
        <button type="button" className={btn} disabled={!!busy} onClick={generate}>Generate {count} strategies</button>
        {rows.length ? <button type="button" className={btn} disabled={!!busy} onClick={() => run(rows)}>Run all {rows.length} ({isSubscribed ? 'Free' : '1 Credit'})</button> : null}
        {rows.length ? <select className={box + ' !w-auto'} value={sort} onChange={(e) => setSort(e.target.value)}><option value="no">Sort: list order</option><option value="pnl">Sort: Net P&L</option><option value="rmdd">Sort: R/MDD</option><option value="maxDD">Sort: smallest drawdown</option><option value="dayWin">Sort: Day win %</option></select> : null}
        <span className="text-[12px] text-slate-600">{busy}</span>
      </div>
      {msg ? <div role="alert" className="mt-2 text-[12px] font-semibold text-red-700">{msg}</div> : null}
      {rows.length ? (
        <div className="mt-3 max-h-[480px] overflow-auto">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-slate-100"><tr>{['#', 'Index', 'Time', 'SL', 'Target', 'Net P&L', 'Max DD', 'R/MDD', 'Day win %', ''].map((h, i) => <th key={i} className="px-2 py-2 text-right">{h}</th>)}</tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.no} className="border-b border-slate-100 text-right">
                <td className="px-2">{r.no}</td><td className="px-2">{r.asset}</td><td className="px-2">{r.entry}-{r.exit}</td><td className="px-2">{r.sl || 'Leg'}</td><td className="px-2">{r.tp || 'Leg'}</td>
                {r.why ? <td colSpan="4" className="px-2 text-amber-700">{r.why}</td> : <>{cell(r, 'pnl')}{cell(r, 'maxDD')}{cell(r, 'rmdd')}{cell(r, 'dayWin')}</>}
                <td className="whitespace-nowrap px-2"><button type="button" className={btn} disabled={!!busy || !r.res} onClick={() => report(r)}>Report</button> <button type="button" className={btn} disabled={!!busy} onClick={() => setEdit({ ...r })}>Tweak</button></td>
              </tr>))}
            </tbody>
          </table>
        </div>
      ) : null}
      {edit ? (
        <div className="mt-3 grid grid-cols-2 items-end gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3 md:grid-cols-6">
          {[['entry', 'Entry', 'time'], ['exit', 'Exit', 'time'], ['sl', 'SL (all legs)', 'number'], ['tp', 'Target (all legs)', 'number']].map(([k, label, type]) => (
            <div key={k}>{field('#' + edit.no + ' ' + label, <input type={type} className={box} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />)}</div>))}
          <button type="button" className={btn} disabled={!!busy} onClick={retest}>Re-test ({isSubscribed ? 'Free' : '1 Credit'})</button>
          <button type="button" className={btn} onClick={() => setEdit(null)}>Cancel</button>
        </div>
      ) : null}
      {rep ? createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 10000, overflow: 'auto', background: '#f1f5f9', padding: 16 }}>
          <div className="mb-3 flex items-center justify-between"><b className="text-[15px] text-slate-900">{rep.title}</b><button type="button" className={btn} onClick={() => setRep(null)}>Close</button></div>
          {rep.A.empty ? <div className="text-slate-600">No trades.</div> : <ReportBody A={rep.A} strats={rep.A.strats} />}
        </div>, document.body) : null}
    </div>
  );
}
