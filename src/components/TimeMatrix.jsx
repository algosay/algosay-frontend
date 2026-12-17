/* TIMEBASKET_V5 - Quick Tweak matrix (entry time x SL heatmap), stable zone, Before vs After. Uses saved run results, no extra credits. */
import React, { useState, useMemo } from 'react';

const GREEN = '#1F9D6B';
const RED = '#D64545';
const METRICS = [['pnl', 'Net P&L'], ['rmdd', 'R/MDD'], ['maxDD', 'Max drawdown'], ['dayWin', 'Day win %']];
const sel = 'rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px]';
const btn = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50';
const fmt = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN'));
const mins = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const slName = (x) => (x === '' ? 'Leg' : x);
const has = (r, k) => !!r && !!r.res && r.res[k] !== null && r.res[k] !== undefined;

const bg = (v, lo, hi) => {
  if (v === null || v === undefined) return undefined;
  if (hi <= 0) return 'rgba(214,69,69,' + (0.12 + 0.55 * (v / (lo || -1))).toFixed(2) + ')';
  if (lo < 0) return v >= 0 ? 'rgba(31,157,107,' + (0.12 + 0.55 * (v / hi)).toFixed(2) + ')' : 'rgba(214,69,69,' + (0.12 + 0.55 * (v / lo)).toFixed(2) + ')';
  return 'rgba(31,157,107,' + (0.08 + 0.5 * ((v - lo) / ((hi - lo) || 1))).toFixed(2) + ')';
};

const build = (rows, A, T, metric) => {
  const sub = rows.filter((r) => r.asset === A && String(r.tp || '') === T);
  const times = Array.from(new Set(sub.map((r) => r.entry))).sort((a, b) => mins(a) - mins(b));
  const sls = Array.from(new Set(sub.map((r) => String(r.sl || '')))).sort((a, b) => (a === '' ? -1 : Number(a)) - (b === '' ? -1 : Number(b)));
  const cell = new Map();
  sub.forEach((r) => { const k = r.entry + '|' + String(r.sl || ''); if (!cell.has(k)) cell.set(k, r); });
  let lo = Infinity; let hi = -Infinity;
  cell.forEach((r) => { if (has(r, metric)) { lo = Math.min(lo, r.res[metric]); hi = Math.max(hi, r.res[metric]); } });
  const wi = Math.min(3, times.length); const wj = Math.min(3, sls.length);
  const win = (i0, j0) => {
    const keys = []; const nos = []; let sum = 0;
    for (let a = 0; a < wi; a += 1) {
      for (let b = 0; b < wj; b += 1) {
        const k = times[i0 + a] + '|' + sls[j0 + b];
        const r = cell.get(k);
        if (!has(r, metric) || !has(r, 'pnl') || r.res.pnl <= 0) return null;
        keys.push(k); nos.push(r.no); sum += r.res[metric];
      }
    }
    return { i0, j0, keys, nos, avg: sum / keys.length, n: keys.length };
  };
  let zone = null;
  if (wi * wj >= 3) {
    for (let i = 0; i + wi <= times.length; i += 1) {
      for (let j = 0; j + wj <= sls.length; j += 1) {
        const z = win(i, j);
        if (z && (!zone || z.avg > zone.avg)) zone = z;
      }
    }
  }
  return { times, sls, cell, lo, hi, zone, wi, wj };
};

export default function TimeMatrix({ rows, onOpen, onPick }) {
  const [open, setOpen] = useState(false);
  const [asset, setAsset] = useState('');
  const [tp, setTp] = useState('');
  const [metric, setMetric] = useState('pnl');
  const assets = useMemo(() => Array.from(new Set(rows.map((r) => r.asset))), [rows]);
  const A = assets.includes(asset) ? asset : assets[0];
  const tps = useMemo(() => Array.from(new Set(rows.filter((r) => r.asset === A).map((r) => String(r.tp || '')))), [rows, A]);
  const T = tps.includes(tp) ? tp : tps[0];
  const M = useMemo(() => (open ? build(rows, A, T, metric) : null), [rows, A, T, metric, open]);

  const cmp = rows.filter((r) => r.before && r.res);
  const waiting = rows.filter((r) => r.before && !r.res).length;
  const tot = (k, o) => cmp.reduce((a, r) => a + (Number(r[o][k]) || 0), 0);
  const better = cmp.filter((r) => r.res.pnl > r.before.pnl).length;
  const z = M && M.zone;
  const inZone = z ? new Set(z.keys) : null;

  return (
    <div className="mb-3 rounded-lg border border-slate-200 bg-white p-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} onClick={() => setOpen(!open)}>{open ? 'Hide Quick Tweak matrix' : 'Quick Tweak matrix'}</button>
        {open ? (
          <>
            <select className={sel} value={A} onChange={(e) => setAsset(e.target.value)}>{assets.map((x) => <option key={x} value={x}>{x}</option>)}</select>
            <select className={sel} value={T} onChange={(e) => setTp(e.target.value)}>{tps.map((x) => <option key={x} value={x}>{'Target: ' + slName(x)}</option>)}</select>
            <select className={sel} value={metric} onChange={(e) => setMetric(e.target.value)}>{METRICS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <span className="text-[11px] text-slate-500">Rows = entry time, columns = SL. Click a cell to open its report.</span>
          </>
        ) : <span className="text-[11px] text-slate-500">Heatmap of your run results (Time x SL), stable zone, Before vs After.</span>}
      </div>

      {open && M ? (
        <div className="mt-2">
          {!M.times.length ? <p className="text-[12px] text-slate-500">No strategies for this index and target.</p> : (
            <>
              <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px]">
                {z ? (
                  <>
                    <b style={{ color: GREEN }}>Stable zone</b>
                    <span>Entry {M.times[z.i0]} to {M.times[z.i0 + M.wi - 1]}, SL {slName(M.sls[z.j0])} to {slName(M.sls[z.j0 + M.wj - 1])}: all {z.n} strategies profitable, average {METRICS.find((m) => m[0] === metric)[1]} {fmt(Math.round(z.avg * 100) / 100)}</span>
                    <button type="button" className={btn} onClick={() => onPick(z.nos)}>Select zone strategies ({z.n})</button>
                  </>
                ) : <span className="text-amber-700">No stable zone: needs a {M.wi}x{M.wj} block where every strategy is run and profitable. Run all first, or widen the SL / time range.</span>}
              </div>
              <div className="max-h-[360px] overflow-auto">
                <table className="text-[11px]">
                  <thead className="sticky top-0 z-10 bg-slate-100"><tr><th className="px-2 py-1 text-left">Entry \ SL</th>{M.sls.map((x) => <th key={x} className="px-2 py-1 text-right">{slName(x)}</th>)}</tr></thead>
                  <tbody>{M.times.map((t) => (
                    <tr key={t}>
                      <td className="whitespace-nowrap bg-slate-50 px-2 py-1 font-semibold">{t}</td>
                      {M.sls.map((x) => {
                        const k = t + '|' + x; const r = M.cell.get(k); const ok = has(r, metric);
                        return (
                          <td key={x} title={r ? '#' + r.no : ''} onClick={() => r && onOpen(r)}
                            className={'px-2 py-1 text-right ' + (ok ? 'cursor-pointer' : 'text-slate-300')}
                            style={{ background: ok ? bg(r.res[metric], M.lo, M.hi) : undefined, outline: inZone && inZone.has(k) ? '2px solid #1d4ed8' : undefined, outlineOffset: '-2px' }}>
                            {r ? (ok ? fmt(r.res[metric]) : '.') : '-'}
                          </td>
                        );
                      })}
                    </tr>))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}

      {cmp.length || waiting ? (
        <div className="mt-2 rounded-md border border-indigo-200 bg-indigo-50 p-2 text-[12px]">
          <b>Before vs After</b>
          {cmp.length ? (
            <table className="mt-1 text-[12px]">
              <thead><tr><th className="pr-4 text-left">{cmp.length} re-run</th><th className="pr-4 text-right">Before</th><th className="pr-4 text-right">After</th></tr></thead>
              <tbody>
                <tr><td className="pr-4">Total Net P&L</td><td className="pr-4 text-right">{fmt(tot('pnl', 'before'))}</td><td className="pr-4 text-right font-semibold" style={{ color: tot('pnl', 'res') >= tot('pnl', 'before') ? GREEN : RED }}>{fmt(tot('pnl', 'res'))}</td></tr>
                <tr><td className="pr-4">Average R/MDD</td><td className="pr-4 text-right">{fmt(Math.round((tot('rmdd', 'before') / cmp.length) * 100) / 100)}</td><td className="pr-4 text-right font-semibold">{fmt(Math.round((tot('rmdd', 'res') / cmp.length) * 100) / 100)}</td></tr>
                <tr><td className="pr-4">Improved</td><td /><td className="pr-4 text-right font-semibold">{better} of {cmp.length}</td></tr>
              </tbody>
            </table>
          ) : null}
          {waiting ? <div className="mt-1 text-slate-600">{waiting} edited strategies not re-run yet. Use Run selected.</div> : null}
        </div>
      ) : null}
    </div>
  );
}
