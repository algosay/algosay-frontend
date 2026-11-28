import React, { useState, useEffect, useMemo } from 'react';
import { collection, doc, setDoc, getDocs, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

const MIN_S = 2;
const MAX_S = 6;
const NAVY = '#0F1B2D';
const GREEN = '#1F9D6B';
const RED = '#D64545';
const COLORS = ['#2563EB', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const num = (v) => { const x = Number(v); return isFinite(x) ? x : 0; };
const inr = (v, d = 0) => {
  if (v === null || v === undefined || isNaN(v)) return '-';
  return (v < 0 ? '-' : '') + '\u20B9' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const pct = (v) => (v === null || v === undefined || isNaN(v) ? '-' : v.toFixed(2) + '%');
const compact = (v) => {
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '';
  if (a >= 1e7) return s + (a / 1e7).toFixed(2) + 'Cr';
  if (a >= 1e5) return s + (a / 1e5).toFixed(2) + 'L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'K';
  return s + a.toFixed(0);
};
const tone = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');

const PNL_KEYS = ['Net Real PnL', 'Net PnL', 'Net_PnL', 'Net_Real_PnL'];

// Backtest result -> compact daily P&L record (what gets stored in Firestore)
const buildRun = (result) => {
  if (!result) return null;
  const ledger = result.Trade_Ledger || result.trade_ledger || result.trades || [];
  if (!Array.isArray(ledger) || !ledger.length) return null;
  const keys = Object.keys(ledger[0] || {});
  const pk = PNL_KEYS.find((k) => keys.includes(k)) || keys.find((k) => /net.*pnl/i.test(k));
  if (!pk || !keys.includes('Date')) return null;
  const daily = {};
  let wins = 0;
  ledger.forEach((r) => {
    const d = String(r.Date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const p = num(r[pk]);
    daily[d] = Math.round(((daily[d] || 0) + p) * 100) / 100;
    if (p > 0) wins += 1;
  });
  const dates = Object.keys(daily).sort();
  if (!dates.length) return null;
  const meta = result.Strategy_Meta || {};
  const text = String(meta.strategy_text || '').replace(/\s+/g, ' ').trim();
  const ticker = String(ledger[0].Ticker || '').split(' ')[0] || '-';
  const total = dates.reduce((a, d) => a + daily[d], 0);
  return {
    recordId: result.record_id || null,
    ticker,
    timeframe: meta.timeframe || result.timeframe || '',
    strategyText: text.slice(0, 300),
    defaultName: text ? text.slice(0, 44) : ticker + ' strategy',
    daily,
    start: dates[0],
    end: dates[dates.length - 1],
    days: dates.length,
    legs: ledger.length,
    legWins: wins,
    totalPnl: Math.round(total * 100) / 100,
    margin: num(result.Estimated_Margin || result.estimated_margin),
  };
};

const maxDd = (vals) => {
  let c = 0; let p = 0; let m = 0;
  vals.forEach((v) => { c += v; p = Math.max(p, c); m = Math.min(m, c - p); });
  return m;
};

const pearson = (a, b) => {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  let ma = 0; let mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0; let saa = 0; let sbb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma; const y = b[i] - mb;
    sab += x * y; saa += x * x; sbb += y * y;
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
};

const Card = ({ children, className = '' }) => <div className={'bg-white rounded-xl border border-slate-200 ' + className}>{children}</div>;
const Title = ({ children, right }) => (
  <div className="flex items-center justify-between px-5 pt-4 pb-2">
    <h3 className="text-[13px] font-semibold uppercase tracking-wider text-slate-600">{children}</h3>
    {right}
  </div>
);
const Kpi = ({ label, value, sub, t }) => (
  <Card className="p-4">
    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
    <div className="mt-1.5 text-[22px] font-semibold tracking-tight" style={{ color: t === 'pos' ? GREEN : t === 'neg' ? RED : NAVY }}>{value}</div>
    {sub ? <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div> : null}
  </Card>
);

const LineChart = ({ dates, series, h = 300 }) => {
  const W = 900; const H = h; const L = 64; const R = 16; const T = 14; const B = 28;
  const [hv, setHv] = useState(null);
  const n = dates.length;
  if (!n) return null;
  let min = 0; let max = 0;
  series.forEach((s) => s.values.forEach((v) => { if (v < min) min = v; if (v > max) max = v; }));
  if (max === min) { max += 1; min -= 1; }
  const pad = (max - min) * 0.06;
  if (max > 0) max += pad;
  if (min < 0) min -= pad;
  const x = (i) => L + (n === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v) => T + ((max - v) * (H - T - B)) / (max - min);
  const path = (vals) => vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
  const ticks = [0, 1, 2, 3, 4].map((k) => min + ((max - min) * k) / 4);
  const step = Math.max(1, Math.floor(n / 6));
  const xl = [];
  for (let i = 0; i < n; i += step) xl.push(i);
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHv(Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1)))));
  };
  const tw = 214; const th = 24 + series.length * 15;
  const tx = hv !== null ? (x(hv) > W / 2 ? x(hv) - tw - 10 : x(hv) + 10) : 0;
  return (
    <svg viewBox={'0 0 ' + W + ' ' + H} className="w-full h-auto select-none" onMouseMove={onMove} onMouseLeave={() => setHv(null)}>
      {ticks.map((tv, i) => (
        <g key={i}>
          <line x1={L} x2={W - R} y1={y(tv)} y2={y(tv)} stroke="#E5E9F0" />
          <text x={L - 8} y={y(tv) + 4} textAnchor="end" fontSize="11" fill="#7A869A">{compact(tv)}</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#B8C1CF" strokeDasharray="4 3" />
      {xl.map((i) => <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#7A869A">{String(dates[i]).slice(5)}</text>)}
      {series.map((s, si) => (
        <g key={si}>
          {s.area ? <path d={path(s.values) + ' L' + x(n - 1) + ' ' + y(0) + ' L' + x(0) + ' ' + y(0) + ' Z'} fill={s.color} opacity="0.10" /> : null}
          <path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={s.bold ? 2.6 : 1.4} strokeLinejoin="round" opacity={s.bold ? 1 : 0.85} />
        </g>
      ))}
      {hv !== null ? (
        <g>
          <line x1={x(hv)} x2={x(hv)} y1={T} y2={H - B} stroke="#94A3B8" />
          {series.map((s, si) => <circle key={si} cx={x(hv)} cy={y(s.values[hv])} r="3.5" fill={s.color} stroke="#fff" strokeWidth="1.5" />)}
          <rect x={tx} y={T + 4} width={tw} height={th} rx="8" fill={NAVY} opacity="0.96" />
          <text x={tx + 12} y={T + 20} fontSize="11" fill="#9FB0C8">{dates[hv]}</text>
          {series.map((s, si) => (
            <g key={si}>
              <circle cx={tx + 16} cy={T + 33 + si * 15} r="3" fill={s.color} />
              <text x={tx + 26} y={T + 37 + si * 15} fontSize="11" fill="#fff">{String(s.name).slice(0, 18)}</text>
              <text x={tx + tw - 12} y={T + 37 + si * 15} fontSize="11" fill="#fff" textAnchor="end" fontWeight="600">{inr(s.values[hv])}</text>
            </g>
          ))}
        </g>
      ) : null}
    </svg>
  );
};

const PortfolioView = ({ user, userCredits, result }) => {
  const uid = user && user.uid;
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState([]);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [common, setCommon] = useState(false);
  const [showStrat, setShowStrat] = useState(true);

  const current = useMemo(() => buildRun(result), [result]);
  useEffect(() => { if (current) setName(current.defaultName); }, [current]);

  const load = async () => {
    if (!uid) return;
    setLoading(true);
    setErr('');
    try {
      const snap = await getDocs(collection(db, 'users', uid, 'portfolio_runs'));
      const arr = [];
      snap.forEach((d) => arr.push({ id: d.id, ...d.data() }));
      arr.sort((a, b) => ((b.savedAt && b.savedAt.seconds) || 0) - ((a.savedAt && a.savedAt.seconds) || 0));
      setRuns(arr);
    } catch (e) {
      setErr('Portfolio load aagala: ' + (e.message || e));
    }
    setLoading(false);
  };
  useEffect(() => { if (open) load(); /* eslint-disable-next-line */ }, [open, uid]);

  const docId = current ? (current.recordId ? 'run_' + current.recordId : null) : null;
  const alreadySaved = !!docId && runs.some((r) => r.id === docId);

  const save = async () => {
    if (!current || !uid) return;
    setErr('');
    setMsg('');
    try {
      const id = docId || 'run_' + Date.now();
      const { defaultName, ...rest } = current;
      await setDoc(doc(db, 'users', uid, 'portfolio_runs', id), { ...rest, name: (name || '').trim() || defaultName, savedAt: serverTimestamp() });
      setMsg('Portfolio-la save aagiduchu.');
      await load();
    } catch (e) {
      setErr('Save aagala: ' + (e.message || e));
    }
  };

  const remove = async (id) => {
    if (!window.confirm('Indha strategy-a portfolio-la irundhu remove pannattuma?')) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'portfolio_runs', id));
      setSelected((s) => s.filter((x) => x !== id));
      setRuns((r) => r.filter((x) => x.id !== id));
    } catch (e) {
      setErr('Delete aagala: ' + (e.message || e));
    }
  };

  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_S ? s : [...s, id]));

  const chosen = useMemo(() => selected.map((id) => runs.find((r) => r.id === id)).filter(Boolean), [selected, runs]);
  const mismatch = chosen.length >= 2 && (new Set(chosen.map((r) => r.start)).size > 1 || new Set(chosen.map((r) => r.end)).size > 1);

  const view = useMemo(() => {
    if (chosen.length < MIN_S) return null;
    let dates = Array.from(new Set(chosen.flatMap((r) => Object.keys(r.daily || {})))).sort();
    if (common) {
      const s = chosen.map((r) => r.start).sort().pop();
      const e = chosen.map((r) => r.end).sort()[0];
      dates = dates.filter((d) => d >= s && d <= e);
    }
    if (!dates.length) return { empty: true };
    const strats = chosen.map((r, i) => {
      const arr = dates.map((d) => num((r.daily || {})[d]));
      let c = 0;
      const cum = arr.map((v) => (c += v));
      const traded = dates.filter((d) => (r.daily || {})[d] !== undefined);
      const total = arr.reduce((a, b) => a + b, 0);
      return {
        name: r.name, color: COLORS[i % COLORS.length], arr, cum, total,
        dd: maxDd(arr), margin: num(r.margin), tradedDays: traded.length,
        winDays: traded.length ? (100 * traded.filter((d) => r.daily[d] > 0).length) / traded.length : 0,
      };
    });
    const comb = dates.map((_, i) => strats.reduce((a, s) => a + s.arr[i], 0));
    let c = 0; let pk = 0;
    const cumC = []; const ddC = [];
    comb.forEach((v) => { c += v; pk = Math.max(pk, c); cumC.push(c); ddC.push(c - pk); });
    const total = comb.reduce((a, b) => a + b, 0);
    const dd = Math.min(0, ...ddC);
    const sumDd = strats.reduce((a, s) => a + s.dd, 0);
    const capital = strats.reduce((a, s) => a + s.margin, 0);
    const active = comb.filter((v, i) => strats.some((s) => s.arr[i] !== 0));
    const monthly = {};
    dates.forEach((d, i) => { const k = d.slice(0, 7); monthly[k] = (monthly[k] || 0) + comb[i]; });
    strats.forEach((s) => { s.contrib = total ? (100 * s.total) / total : 0; });
    return {
      dates, strats, comb, cumC, ddC, total, dd, capital, monthly,
      corr: strats.map((a) => strats.map((b) => pearson(a.arr, b.arr))),
      years: Array.from(new Set(Object.keys(monthly).map((k) => k.slice(0, 4)))).sort(),
      maxAbs: Math.max(1, ...Object.values(monthly).map((v) => Math.abs(v))),
      winDays: active.length ? (100 * active.filter((v) => v > 0).length) / active.length : 0,
      best: Math.max(...comb), worst: Math.min(...comb),
      ddBenefit: sumDd ? (1 - Math.abs(dd) / Math.abs(sumDd)) * 100 : null,
      roc: capital ? (100 * total) / capital : null,
      pdd: dd ? total / Math.abs(dd) : null,
      activeDays: active.length,
    };
  }, [chosen, common]);

  const csv = () => {
    if (!view || view.empty) return;
    const head = ['date', 'combined_pnl', 'combined_cum', 'drawdown'].concat(view.strats.map((s) => '"' + s.name + ' pnl"'));
    const rows = view.dates.map((d, i) => [d, view.comb[i], view.cumC[i], view.ddC[i]].concat(view.strats.map((s) => s.arr[i])).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([head.join(',') + '\n' + rows.join('\n')], { type: 'text/csv' }));
    a.download = 'Portfolio_Backtest.csv';
    a.click();
  };

  const pill = 'px-2 py-0.5 text-[11px] font-semibold rounded-md border ';

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="fixed bottom-6 right-6 z-[90] flex items-center gap-2 px-5 py-3 rounded-full text-white text-[13px] font-semibold shadow-[0_8px_24px_rgba(15,27,45,0.35)] hover:scale-[1.03] active:scale-[0.98] transition cursor-pointer" style={{ background: NAVY }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>
        My Portfolio
        {current && !alreadySaved ? <span className="w-2 h-2 rounded-full bg-emerald-400" title="Latest backtest save panna ready" /> : null}
      </button>

      {open ? (
        <div className="fixed inset-0 z-[998] bg-[#F4F5F7] overflow-y-auto">
          <div className="max-w-[1500px] mx-auto px-4 md:px-8 pb-12">
            <div className="sticky top-0 z-40 flex items-center justify-between py-4 mb-5 bg-[#F4F5F7]/90 backdrop-blur-md border-b border-slate-200">
              <div>
                <h1 className="text-xl md:text-2xl font-semibold tracking-tight" style={{ color: NAVY }}>My Portfolio</h1>
                <p className="text-xs md:text-sm text-slate-500 mt-0.5">Save backtests, pick {MIN_S} to {MAX_S}, and see the combined result instantly. Free, no extra credits.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-2 rounded-lg text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 cursor-pointer">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-5 items-start">
              <div className="space-y-4 lg:sticky lg:top-24">
                <Card className="p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">Latest backtest</div>
                  {current ? (
                    <div>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        <span className={pill + 'bg-sky-50 text-sky-700 border-sky-200'}>{current.ticker}</span>
                        {current.timeframe ? <span className={pill + 'bg-violet-50 text-violet-700 border-violet-200'}>{current.timeframe}</span> : null}
                        <span className={pill + 'bg-emerald-50 text-emerald-700 border-emerald-200'}>{current.days} days</span>
                      </div>
                      <div className="text-[12px] text-slate-500">{current.start} to {current.end}</div>
                      <div className="text-[15px] font-semibold mt-1" style={{ color: current.totalPnl >= 0 ? GREEN : RED }}>{inr(current.totalPnl)}</div>
                      {alreadySaved ? (
                        <div className="mt-3 text-[12px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">Already saved in portfolio</div>
                      ) : (
                        <>
                          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Strategy name" className="w-full mt-3 mb-2 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                          <button type="button" onClick={save} className="w-full py-2.5 rounded-lg text-white text-[13px] font-semibold cursor-pointer active:scale-[0.99]" style={{ background: NAVY }}>Save to portfolio</button>
                        </>
                      )}
                    </div>
                  ) : (
                    <p className="text-[12px] text-slate-500 leading-relaxed">Oru strategy-a Run backtest pannunga. Result vandha apram inga save pannalam.</p>
                  )}
                  {msg ? <div className="mt-2 text-[12px] font-medium text-emerald-700">{msg}</div> : null}
                </Card>

                <Card>
                  <Title>{'Saved strategies (' + selected.length + '/' + MAX_S + ' selected)'}</Title>
                  <div className="px-3 pb-3 space-y-2 max-h-[420px] overflow-y-auto">
                    {loading ? <p className="px-2 pb-2 text-[12px] text-slate-500">Loading...</p> : null}
                    {!loading && runs.length === 0 ? <p className="px-2 pb-2 text-[12px] text-slate-500">Innum strategies save aagala.</p> : null}
                    {runs.map((r) => {
                      const on = selected.includes(r.id);
                      const idx = selected.indexOf(r.id);
                      return (
                        <div key={r.id} onClick={() => toggle(r.id)} className={'flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition ' + (on ? 'border-indigo-400 bg-indigo-50/50' : 'border-slate-200 hover:border-slate-300 bg-white')}>
                          <div className="mt-0.5 w-5 h-5 shrink-0 rounded-md flex items-center justify-center text-[11px] font-bold text-white" style={{ background: on ? COLORS[idx % COLORS.length] : '#E2E8F0' }}>{on ? idx + 1 : ''}</div>
                          <div className="flex-1 min-w-0">
                            <div className="text-[13px] font-semibold truncate" style={{ color: NAVY }}>{r.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">{r.ticker} | {r.start} to {r.end}</div>
                            <div className="text-[11px] font-semibold" style={{ color: num(r.totalPnl) >= 0 ? GREEN : RED }}>{inr(num(r.totalPnl))}</div>
                          </div>
                          <button type="button" onClick={(e) => { e.stopPropagation(); remove(r.id); }} className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer" title="Remove">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  {mismatch ? (
                    <div className="mx-3 mb-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-[12px] text-amber-800 leading-relaxed">
                      Date range ellam same illa. Real portfolio mathri compare aaga, same period-la run pannunga, illa common period mattum paarunga.
                      <label className="flex items-center gap-2 mt-2 font-semibold cursor-pointer">
                        <input type="checkbox" checked={common} onChange={(e) => setCommon(e.target.checked)} />Common period only
                      </label>
                    </div>
                  ) : null}
                </Card>
              </div>

              <div className="space-y-5 min-w-0">
                {err ? <div className="bg-[#FDECEC] text-[#B42F2F] p-3 rounded-lg border border-[#F5C2C2] text-[13px] font-semibold break-words">{err}</div> : null}

                {!view ? (
                  <Card className="flex flex-col items-center justify-center text-center py-24 px-6">
                    <div className="text-[16px] font-semibold" style={{ color: NAVY }}>Combined results inga varum</div>
                    <p className="text-[13px] text-slate-500 mt-1 max-w-md">Left-la {MIN_S} to {MAX_S} saved strategies tick pannunga. Result udane update aagum.</p>
                  </Card>
                ) : view.empty ? (
                  <Card className="py-16 text-center text-[13px] text-slate-500">Common period illa. "Common period only" off pannunga.</Card>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="text-[12px] text-slate-500">{view.dates.length} days | {view.activeDays} trading days | {view.strats.length} strategies</div>
                      <button type="button" onClick={csv} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download CSV</button>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <Kpi label="Total P&L" value={inr(view.total)} t={tone(view.total)} />
                      <Kpi label="Max drawdown" value={inr(view.dd)} t={tone(view.dd)} sub={view.ddBenefit !== null && view.ddBenefit > 0 ? pct(view.ddBenefit) + ' lower than sum of individual' : null} />
                      <Kpi label="P&L / Drawdown" value={view.pdd !== null ? view.pdd.toFixed(2) : '-'} />
                      <Kpi label="Return on capital" value={view.roc !== null ? pct(view.roc) : '-'} t={tone(view.roc)} sub={'Capital est. ' + inr(view.capital)} />
                      <Kpi label="Winning days" value={pct(view.winDays)} />
                      <Kpi label="Avg / trading day" value={inr(view.activeDays ? view.total / view.activeDays : 0)} t={tone(view.total)} />
                      <Kpi label="Best day" value={inr(view.best)} t="pos" />
                      <Kpi label="Worst day" value={inr(view.worst)} t="neg" />
                    </div>

                    <Card>
                      <Title right={<label className="flex items-center gap-2 text-[12px] text-slate-600 cursor-pointer"><input type="checkbox" checked={showStrat} onChange={(e) => setShowStrat(e.target.checked)} />Show individual strategies</label>}>Equity curve</Title>
                      <div className="px-3 pb-2">
                        <LineChart dates={view.dates} series={[{ name: 'Portfolio', color: NAVY, bold: true, area: true, values: view.cumC }].concat(showStrat ? view.strats.map((s) => ({ name: s.name, color: s.color, values: s.cum })) : [])} />
                      </div>
                      <div className="flex flex-wrap gap-4 px-5 pb-4">
                        <span className="flex items-center gap-1.5 text-[11px] text-slate-600"><span className="w-3 h-1 rounded" style={{ background: NAVY }} />Portfolio</span>
                        {showStrat ? view.strats.map((s) => <span key={s.name} className="flex items-center gap-1.5 text-[11px] text-slate-600"><span className="w-3 h-1 rounded" style={{ background: s.color }} />{s.name}</span>) : null}
                      </div>
                    </Card>

                    <Card>
                      <Title>Drawdown (underwater)</Title>
                      <div className="px-3 pb-3"><LineChart dates={view.dates} h={200} series={[{ name: 'Drawdown', color: RED, bold: true, area: true, values: view.ddC }]} /></div>
                    </Card>

                    <Card>
                      <Title>Strategy contribution</Title>
                      <div className="overflow-x-auto">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="text-slate-500 text-left border-y border-slate-200 bg-slate-50">
                              <th className="px-5 py-2 font-semibold">Strategy</th>
                              <th className="px-3 py-2 font-semibold text-right">P&L</th>
                              <th className="px-3 py-2 font-semibold w-[190px]">Contribution</th>
                              <th className="px-3 py-2 font-semibold text-right">Win days</th>
                              <th className="px-3 py-2 font-semibold text-right">Max DD</th>
                              <th className="px-5 py-2 font-semibold text-right">Margin</th>
                            </tr>
                          </thead>
                          <tbody>
                            {view.strats.map((s) => {
                              const c = Math.max(-100, Math.min(100, s.contrib));
                              return (
                                <tr key={s.name} className="border-b border-slate-100">
                                  <td className="px-5 py-2.5 font-semibold" style={{ color: NAVY }}><span className="inline-block w-2.5 h-2.5 rounded-full mr-2 align-middle" style={{ background: s.color }} />{s.name}</td>
                                  <td className="px-3 py-2.5 text-right font-semibold" style={{ color: s.total >= 0 ? GREEN : RED }}>{inr(s.total)}</td>
                                  <td className="px-3 py-2.5">
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1 h-2 rounded bg-slate-100 overflow-hidden"><div className="h-full rounded" style={{ width: Math.abs(c) + '%', background: c >= 0 ? s.color : RED }} /></div>
                                      <span className="w-12 text-right text-slate-600">{pct(s.contrib)}</span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-slate-700">{pct(s.winDays)}</td>
                                  <td className="px-3 py-2.5 text-right" style={{ color: RED }}>{inr(s.dd)}</td>
                                  <td className="px-5 py-2.5 text-right text-slate-700">{inr(s.margin)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </Card>

                    <Card>
                      <Title>Diversification (daily P&L correlation)</Title>
                      <div className="px-5 pb-4 overflow-x-auto">
                        <table className="text-[11px]">
                          <thead><tr><th />{view.strats.map((s, i) => <th key={i} className="px-2 pb-1 font-semibold text-slate-500">{i + 1}</th>)}</tr></thead>
                          <tbody>
                            {view.strats.map((a, i) => (
                              <tr key={i}>
                                <td className="pr-3 py-0.5 text-slate-600 whitespace-nowrap"><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: a.color }} />{i + 1}. {String(a.name).slice(0, 26)}</td>
                                {view.strats.map((b, j) => {
                                  const v = view.corr[i][j];
                                  const bg = i === j ? '#E2E8F0' : v > 0.6 ? 'rgba(214,69,69,0.18)' : v > 0.3 ? 'rgba(245,158,11,0.20)' : 'rgba(31,157,107,0.18)';
                                  return <td key={j} className="w-14 h-8 text-center font-semibold rounded" style={{ background: bg, color: NAVY }}>{v.toFixed(2)}</td>;
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <p className="mt-2 text-[11px] text-slate-400">Green = low correlation (nalla diversification). Red = strategies othamaa move aagudhu.</p>
                      </div>
                    </Card>

                    <Card>
                      <Title>Monthly P&L</Title>
                      <div className="px-5 pb-4 overflow-x-auto">
                        <table className="text-[11px] w-full">
                          <thead><tr className="text-slate-500"><th className="text-left pb-1">Year</th>{MONTHS.map((m) => <th key={m} className="pb-1 font-semibold">{m}</th>)}<th className="pb-1 font-semibold">Total</th></tr></thead>
                          <tbody>
                            {view.years.map((yr) => {
                              let tot = 0;
                              return (
                                <tr key={yr}>
                                  <td className="pr-2 py-0.5 font-semibold text-slate-600">{yr}</td>
                                  {MONTHS.map((m, mi) => {
                                    const v = view.monthly[yr + '-' + String(mi + 1).padStart(2, '0')];
                                    if (v === undefined) return <td key={m} className="px-1 py-0.5"><div className="h-8 rounded bg-slate-50" /></td>;
                                    tot += v;
                                    const a = Math.min(0.55, 0.12 + (Math.abs(v) / view.maxAbs) * 0.43);
                                    return <td key={m} className="px-1 py-0.5"><div className="h-8 rounded flex items-center justify-center font-semibold" style={{ background: v >= 0 ? 'rgba(31,157,107,' + a + ')' : 'rgba(214,69,69,' + a + ')', color: NAVY }}>{compact(v)}</div></td>;
                                  })}
                                  <td className="px-1 py-0.5 text-center font-bold" style={{ color: tot >= 0 ? GREEN : RED }}>{compact(tot)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                    <p className="text-[11px] text-slate-400">Drawdown closed-trade daily P&L base-la calculate aagudhu (intraday MTM illa). Capital = ella strategy margin-oda sum.</p>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
};

export default PortfolioView;
