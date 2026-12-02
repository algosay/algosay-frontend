import React, { useState, useMemo, useEffect, useRef } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ReferenceDot } from 'recharts';

// [replay_player v3] Day replay: always-light theme (also in fullscreen), compact layout, no overlaps.
// MTM chart always on, Spot / Premium charts open only on click.

const SPEEDS = [1, 5, 20, 60];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pick = (t, keys) => {
  for (const k of keys) {
    if (t[k] !== undefined && t[k] !== null && t[k] !== '') return t[k];
  }
  return undefined;
};

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

const sideOf = (t) => {
  const lid = String(pick(t, ['Leg_ID', 'Leg ID']) ?? '').split('_')[0].toUpperCase();
  if (lid === 'BUY' || lid === 'SELL') return lid;
  for (const k of ['Position', 'Action', 'Direction', 'Side']) {
    const v = String(t[k] ?? '').toUpperCase();
    if (v === 'BUY' || v === 'LONG') return 'BUY';
    if (v === 'SELL' || v === 'SHORT') return 'SELL';
  }
  return '';
};

const dateKeyOf = (s) => {
  const str = String(s ?? '');
  const m = str.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(str);
  if (isNaN(d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const minOf = (s) => {
  const m = String(s ?? '').match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const hhmm = (m) => {
  const r = Math.round(m);
  return String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
};

const inr = (n) => (n < 0 ? '-' : n > 0 ? '+' : '') + '\u20B9' + Math.round(Math.abs(n)).toLocaleString('en-IN');

const compact = (n) => {
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e5) return s + (a / 1e5).toFixed(1) + 'L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'k';
  return s + Math.round(a);
};

const dowOf = (key) => {
  const d = new Date(key + 'T00:00:00');
  return isNaN(d) ? '' : DOW[d.getDay()];
};

const toSeries = (rec, key) => {
  if (!rec || !Array.isArray(rec[key])) return [];
  return rec[key]
    .map(([t, v]) => ({ m: minOf(t), v: Number(v) }))
    .filter((p) => p.m !== null && Number.isFinite(p.v));
};

const valueAt = (arr, m) => {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].m <= m) return arr[i].v;
  }
  return null;
};

const range = (arr) => {
  if (!arr.length) return [0, 1];
  let lo = Infinity;
  let hi = -Infinity;
  arr.forEach((p) => {
    if (p.v < lo) lo = p.v;
    if (p.v > hi) hi = p.v;
  });
  const pad = Math.max(0.5, (hi - lo) * 0.1);
  return [lo - pad, hi + pad];
};

const parseTrades = (ledger) => {
  const byDay = {};
  (Array.isArray(ledger) ? ledger : []).forEach((t, i) => {
    if (!t || typeof t !== 'object') return;
    const entryRaw = pick(t, ['Entry_Time', 'Entry Time']);
    const exitRaw = pick(t, ['Exit_Time', 'Exit Time']);
    const et = minOf(entryRaw);
    const xt = minOf(exitRaw);
    if (et === null || xt === null) return;
    const dk = dateKeyOf(entryRaw) || dateKeyOf(pick(t, ['Date', 'Trade Date', 'date']));
    if (!dk) return;
    const side = sideOf(t);
    const ep = num(pick(t, ['Entry_Price', 'Entry Price']));
    const xp = num(pick(t, ['Exit_Price', 'Exit Price']));
    const qty = num(pick(t, ['Qty', 'Quantity', 'qty']));
    const sign = side === 'BUY' ? 1 : -1;
    const gross = num(pick(t, ['Gross PnL (No Tax)', 'Gross PnL', 'Gross_PnL']));
    const realized = gross !== null ? gross : (ep !== null && xp !== null && qty !== null ? sign * (xp - ep) * qty : 0);
    if (!byDay[dk]) byDay[dk] = [];
    byDay[dk].push({
      id: i,
      sym: String(pick(t, ['Ticker', 'Symbol', 'ticker', 'symbol']) ?? ''),
      side, qty, ep, xp, et, xt, realized,
      reason: String(pick(t, ['Exit_Reason', 'Reason']) ?? ''),
    });
  });
  Object.values(byDay).forEach((a) => a.sort((p, q) => p.et - q.et || p.id - q.id));
  return byDay;
};

const useAnimNum = (target) => {
  const [val, setVal] = useState(target);
  const ref = useRef(target);
  useEffect(() => {
    const from = ref.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 250);
      const v = from + (target - from) * k;
      ref.current = v;
      setVal(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return val;
};

const Tile = ({ label, value, cls, style, tileCls }) => (
  <div className={`min-w-0 rounded-lg border px-2.5 py-1.5 ${tileCls}`} style={style}>
    <p className="truncate text-[9px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
    <p className={`truncate text-[14px] font-semibold leading-tight tabular-nums ${cls}`}>{value}</p>
  </div>
);

const Sep = () => <span className="mx-0.5 hidden h-5 w-px bg-slate-200 sm:inline-block" />;

const ReplayPlayer = ({ ledger, dayMtm }) => {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState('');
  const [cur, setCur] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);
  const [showSpot, setShowSpot] = useState(false);
  const [showPrem, setShowPrem] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [flash, setFlash] = useState('');
  const rootRef = useRef(null);
  const prevRef = useRef(null);
  const lastV = useRef(0);
  const actions = useRef({});

  const days = useMemo(
    () => Object.keys(dayMtm || {}).filter((d) => Array.isArray(dayMtm[d]?.series) && dayMtm[d].series.length > 1).sort(),
    [dayMtm]
  );
  const sel = days.includes(day) ? day : (days[0] || '');
  const rec = sel ? dayMtm[sel] : null;

  const pts = useMemo(() => toSeries(rec, 'series'), [rec]);
  const spotPts = useMemo(() => toSeries(rec, 'spot'), [rec]);
  const premData = useMemo(() => {
    const e = {};
    toSeries(rec, 'prem_entry').forEach((p) => { e[p.m] = p.v; });
    return toSeries(rec, 'premium').map((p) => ({ m: p.m, p: p.v, e: e[p.m] ?? null }));
  }, [rec]);

  const byDay = useMemo(() => parseTrades(ledger), [ledger]);
  const trades = byDay[sel] || [];

  const start = pts.length ? pts[0].m : 0;
  const end = pts.length ? pts[pts.length - 1].m : 0;
  const curM = Math.min(end, Math.max(start, cur));

  const events = useMemo(() => {
    const a = [];
    trades.forEach((t) => {
      a.push({ m: t.et, kind: 'ENTRY', pnl: 0, text: `${t.side === 'BUY' ? 'BOUGHT' : 'SOLD'} ${t.sym} @ ${t.ep !== null ? t.ep.toFixed(1) : '-'}` });
      a.push({ m: t.xt, kind: 'EXIT', pnl: t.realized, text: `CLOSED ${t.sym} @ ${t.xp !== null ? t.xp.toFixed(1) : '-'} (${inr(t.realized)})` });
    });
    return a.sort((p, q) => p.m - q.m);
  }, [trades]);

  useEffect(() => {
    setPlaying(false);
    setCur(-1);
    prevRef.current = null;
  }, [sel]);

  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => {
      setCur((c) => Math.min(end, Math.max(start, c) + speed / 10));
    }, 100);
    return () => clearInterval(id);
  }, [playing, speed, start, end]);

  useEffect(() => {
    if (playing && end > 0 && curM >= end) setPlaying(false);
  }, [playing, curM, end]);

  // order toasts
  useEffect(() => {
    const p = prevRef.current;
    prevRef.current = curM;
    if (p === null || curM <= p || curM - p > 20) return;
    const fresh = events.filter((e) => e.m > p && e.m <= curM).slice(-3);
    if (!fresh.length) return;
    const items = fresh.map((e, i) => ({ id: `${Date.now()}-${i}-${e.m}-${e.kind}`, text: e.text, kind: e.kind, pnl: e.pnl }));
    setToasts((prev) => [...prev, ...items].slice(-3));
    items.forEach((it) => setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== it.id)), 3500));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curM]);

  const shown = useMemo(() => pts.filter((p) => p.m <= curM), [pts, curM]);
  const curV = shown.length ? shown[shown.length - 1].v : (pts[0] ? pts[0].v : 0);

  useEffect(() => {
    const d = curV - lastV.current;
    lastV.current = curV;
    if (!d) return undefined;
    setFlash(d > 0 ? 'up' : 'down');
    const id = setTimeout(() => setFlash(''), 250);
    return () => clearTimeout(id);
  }, [curV]);

  const animV = useAnimNum(curV);

  const [yMin, yMax] = useMemo(() => {
    const [lo, hi] = range(pts);
    return [Math.min(lo, -1), Math.max(hi, 1)];
  }, [pts]);
  const [sMin, sMax] = useMemo(() => range(spotPts), [spotPts]);
  const [pMin, pMax] = useMemo(() => range(premData.map((d) => ({ v: d.p })).concat(premData.filter((d) => d.e !== null).map((d) => ({ v: d.e })))), [premData]);

  const stats = useMemo(() => {
    let pk = 0;
    let lo = 0;
    let run = 0;
    let dd = 0;
    shown.forEach((p) => {
      if (p.v > pk) pk = p.v;
      if (p.v < lo) lo = p.v;
      if (p.v > run) run = p.v;
      if (p.v - run < dd) dd = p.v - run;
    });
    return { pk, lo, dd };
  }, [shown]);

  const shownSpot = useMemo(() => spotPts.filter((p) => p.m <= curM), [spotPts, curM]);
  const shownPrem = useMemo(() => premData.filter((p) => p.m <= curM), [premData, curM]);
  const spotNow = shownSpot.length ? shownSpot[shownSpot.length - 1].v : null;

  const placed = trades.filter((t) => t.et <= curM);
  const rows = placed.map((t) => ({ ...t, closed: curM >= t.xt })).reverse();
  const closedCnt = trades.filter((t) => curM >= t.xt).length;
  const openCnt = trades.filter((t) => curM >= t.et && curM < t.xt).length;
  const booked = trades.reduce((s, t) => (curM >= t.xt ? s + t.realized : s), 0);
  const openPnl = curV - booked;
  const shownEvents = events.filter((e) => e.m <= curM);
  const labelFrom = Math.max(0, shownEvents.length - 2);

  const done = pts.length > 0 && curM >= end;
  const up = curV >= 0;
  const dark = false; // always light theme (normal view and fullscreen)

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (curM >= end) setCur(-1);
    setPlaying(true);
  };
  const step = (d) => {
    setPlaying(false);
    setCur((c) => Math.min(end, Math.max(start, Math.max(start, c) + d)));
  };
  const toggleFs = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen();
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };
  actions.current = { togglePlay, step, toggleFs };

  useEffect(() => {
    const h = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        actions.current.togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        actions.current.step(e.shiftKey ? 5 : 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        actions.current.step(e.shiftKey ? -5 : -1);
      } else if (e.key === 'f' || e.key === 'F') {
        actions.current.toggleFs();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // theme (light)
  const card = 'border-slate-200 bg-white text-slate-800';
  const tile = 'border-slate-200 bg-slate-50/70';
  const box = 'border-slate-200 bg-slate-50/40';
  const head = 'text-[#0F1B2D]';
  const muted = 'text-slate-500';
  const btn = 'rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50';
  const chipOn = 'rounded-md border border-indigo-500 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-600';
  const tone = (v) => (v > 0 ? 'text-emerald-600' : v < 0 ? 'text-rose-600' : 'text-slate-500');
  const grid = '#e2e8f0';
  const tick = { fontSize: 10, fill: '#64748b' };
  const chartH = isFs ? 340 : 230;
  const subH = isFs ? 190 : 150;
  const flashBg = flash === 'up' ? 'rgba(16,185,129,0.16)' : flash === 'down' ? 'rgba(244,63,94,0.16)' : undefined;
  const tipStyle = { fontSize: 11, borderRadius: 8, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(15,27,45,0.08)' };

  return (
    <div
      ref={rootRef}
      style={{ background: '#ffffff' }}
      className={`relative overflow-auto border shadow-[0_1px_3px_rgba(15,27,45,0.06)] ${card} ${isFs ? 'h-full w-full' : 'my-4 rounded-xl'}`}
    >
      <style>{'@keyframes rpPulse{0%,100%{opacity:1}50%{opacity:.35}} .rp-pulse{animation:rpPulse 1s infinite}'}</style>
      <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 via-sky-500 to-indigo-500" />

      <div className={isFs ? 'p-4' : 'p-3.5'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className={`text-[13px] font-semibold ${head}`}>Day replay</h3>
            <p className={`mt-0.5 text-[10.5px] ${muted}`}>
              Watch one backtest day like a live broker terminal. Orders place and close at their real time. MTM is before charges.
            </p>
          </div>
          <button type="button" onClick={() => setOpen((o) => !o)} className={btn}>
            {open ? 'Hide replay' : 'Open replay'}
          </button>
        </div>

        {open && !days.length && (
          <p className={`mt-3 text-[11px] ${muted}`}>
            No minute-wise MTM in this result. Re-run the backtest and make sure Day_MTM is returned.
          </p>
        )}

        {open && days.length > 0 && (
          <div className="mt-3">
            {/* toolbar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={sel}
                onChange={(e) => setDay(e.target.value)}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
              >
                {days.map((d) => (
                  <option key={d} value={d}>{d} ({dowOf(d)})</option>
                ))}
              </select>
              <Sep />
              <button type="button" onClick={togglePlay} className={playing ? chipOn : btn}>
                {playing ? '\u275A\u275A Pause' : '\u25B6 Play'}
              </button>
              <button type="button" onClick={() => { setPlaying(false); setCur(-1); }} className={btn}>
                {'\u21BA Reset'}
              </button>
              <button type="button" onClick={() => { setPlaying(false); setCur(end); }} className={btn}>
                End {'\u00BB'}
              </button>
              <Sep />
              <div className="flex items-center gap-1">
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSpeed(s)}
                    className={speed === s ? chipOn : btn}
                  >
                    {s}x
                  </button>
                ))}
              </div>
              <Sep />
              <button type="button" onClick={() => setShowSpot((v) => !v)} className={showSpot ? chipOn : btn}>
                Spot chart
              </button>
              <button type="button" onClick={() => setShowPrem((v) => !v)} className={showPrem ? chipOn : btn}>
                Premium chart
              </button>
              <button type="button" onClick={toggleFs} className={btn}>
                {isFs ? 'Exit full' : 'Fullscreen'}
              </button>
              <div className="ml-auto flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                  {done ? 'Day closed' : playing ? 'Playing' : 'Paused'}
                </span>
                <span className="font-mono text-[12.5px] font-semibold tabular-nums text-slate-800">{hhmm(curM)}</span>
              </div>
            </div>
            <p className="mt-1 text-[9.5px] text-slate-400">Keys: Space play/pause | Left/Right step 1 min (Shift = 5) | F fullscreen</p>

            {/* stat tiles */}
            <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
              <Tile tileCls={tile} label="MTM now" value={inr(animV)} cls={tone(curV)} style={flashBg ? { background: flashBg } : undefined} />
              <Tile tileCls={tile} label="Booked P&L" value={inr(booked)} cls={tone(booked)} />
              <Tile tileCls={tile} label="Open P&L" value={inr(openPnl)} cls={tone(openPnl)} />
              <Tile tileCls={tile} label="Legs open / closed" value={`${openCnt} / ${closedCnt}`} cls="text-slate-700" />
              <Tile tileCls={tile} label="Peak so far" value={inr(stats.pk)} cls={tone(stats.pk)} />
              <Tile tileCls={tile} label="Low so far" value={inr(stats.lo)} cls={tone(stats.lo)} />
              <Tile tileCls={tile} label="Max drawdown" value={inr(stats.dd)} cls={tone(stats.dd)} />
              <Tile tileCls={tile} label="Spot" value={spotNow !== null ? spotNow.toFixed(2) : '-'} cls="text-slate-700" />
            </div>

            {/* MTM chart with toasts inside (no overlap with header / buttons) */}
            <div className={`relative mt-2 w-full rounded-lg border p-2 ${box}`} style={{ height: chartH }}>
              <div className="pointer-events-none absolute right-3 top-2 z-20 space-y-1">
                {toasts.map((t) => (
                  <div
                    key={t.id}
                    className={`rounded-md px-2.5 py-1 text-[10.5px] font-semibold text-white shadow-lg ${
                      t.kind === 'ENTRY' ? 'bg-indigo-600' : t.pnl >= 0 ? 'bg-emerald-600' : 'bg-rose-600'
                    }`}
                  >
                    {t.text}
                  </div>
                ))}
              </div>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={grid} />
                  <XAxis dataKey="m" type="number" domain={[start, end]} tickCount={7} tickFormatter={hhmm} tick={tick} />
                  <YAxis domain={[yMin, yMax]} allowDataOverflow tick={tick} width={56} tickFormatter={compact} />
                  <Tooltip formatter={(v) => [inr(v), 'MTM']} labelFormatter={(m) => hhmm(m)} contentStyle={tipStyle} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  {shownEvents.map((e, i) => {
                    const y = valueAt(pts, e.m);
                    if (y === null) return null;
                    return (
                      <ReferenceDot
                        key={`d${i}`}
                        x={e.m}
                        y={y}
                        r={4}
                        fill={e.kind === 'ENTRY' ? '#6366f1' : '#f43f5e'}
                        stroke="#ffffff"
                        ifOverflow="visible"
                      />
                    );
                  })}
                  <Line type="linear" dataKey="v" stroke={up ? '#10b981' : '#f43f5e'} strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-1 text-[9.5px] text-slate-400">Blue dot = order placed, red dot = order closed. Spot and Premium charts open from the buttons above.</p>

            {showSpot && (
              <div className="mt-2">
                <p className={`mb-1 text-[10.5px] font-semibold ${muted}`}>Spot (underlying)</p>
                {spotPts.length === 0 ? (
                  <p className="text-[11px] text-slate-400">No spot series stored for this day.</p>
                ) : (
                  <div className={`w-full rounded-lg border p-2 ${box}`} style={{ height: subH + 16 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={shownSpot} margin={{ top: 22, right: 12, bottom: 8, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={grid} />
                        <XAxis dataKey="m" type="number" domain={[start, end]} tickCount={7} tickFormatter={hhmm} tick={tick} />
                        <YAxis domain={[sMin, sMax]} allowDataOverflow tick={tick} width={56} tickFormatter={(v) => Math.round(v)} />
                        <Tooltip formatter={(v) => [Number(v).toFixed(2), 'Spot']} labelFormatter={(m) => hhmm(m)} contentStyle={tipStyle} />
                        {shownEvents.map((e, i) => {
                          const y = valueAt(spotPts, e.m);
                          if (y === null) return null;
                          return (
                            <ReferenceDot
                              key={`s${i}`}
                              x={e.m}
                              y={y}
                              r={4}
                              fill={e.kind === 'ENTRY' ? '#6366f1' : '#f43f5e'}
                              stroke="#ffffff"
                              ifOverflow="visible"
                              label={i >= labelFrom ? { value: e.text, position: i % 2 === 0 ? 'top' : 'bottom', fontSize: 9, fill: '#334155' } : undefined}
                            />
                          );
                        })}
                        <Line type="linear" dataKey="v" stroke="#0ea5e9" strokeWidth={1.75} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}

            {showPrem && (
              <div className="mt-2">
                <p className={`mb-1 text-[10.5px] font-semibold ${muted}`}>Combined premium (solid) vs entry premium (dotted)</p>
                {premData.length === 0 ? (
                  <p className="text-[11px] text-slate-400">No premium series stored for this day.</p>
                ) : (
                  <div className={`w-full rounded-lg border p-2 ${box}`} style={{ height: subH }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={shownPrem} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={grid} />
                        <XAxis dataKey="m" type="number" domain={[start, end]} tickCount={7} tickFormatter={hhmm} tick={tick} />
                        <YAxis domain={[pMin, pMax]} allowDataOverflow tick={tick} width={56} tickFormatter={(v) => Math.round(v)} />
                        <Tooltip formatter={(v, n) => [Number(v).toFixed(2), n === 'e' ? 'Entry premium' : 'Premium']} labelFormatter={(m) => hhmm(m)} contentStyle={tipStyle} />
                        <Line type="linear" dataKey="e" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 4" dot={false} isAnimationActive={false} connectNulls />
                        <Line type="linear" dataKey="p" stroke="#8b5cf6" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}

            <input
              type="range"
              className="mt-2 w-full accent-indigo-500"
              min={start}
              max={end}
              step={1}
              value={Math.floor(curM)}
              onChange={(e) => setCur(Number(e.target.value))}
            />

            {done && (
              <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11.5px] text-slate-700">
                Day closed at {hhmm(end)}. Final MTM:{' '}
                <span className={`font-semibold ${tone(curV)}`}>{inr(curV)}</span> (before charges)
                {rec && rec.max_t && rec.max_t !== '-' ? ` | Peak ${inr(rec.max)} at ${rec.max_t}` : ''}
                {rec && rec.min_t && rec.min_t !== '-' ? ` | Low ${inr(rec.min)} at ${rec.min_t}` : ''}
              </div>
            )}

            <div className={`mt-2 overflow-auto rounded-lg border border-slate-200 ${isFs ? 'max-h-[300px]' : 'max-h-[220px]'}`}>
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="sticky top-0 bg-slate-50 text-[9.5px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-2 py-1.5">Time</th>
                    <th className="px-2 py-1.5">Symbol</th>
                    <th className="px-2 py-1.5">Side</th>
                    <th className="px-2 py-1.5 text-right">Qty</th>
                    <th className="px-2 py-1.5 text-right">Entry</th>
                    <th className="px-2 py-1.5 text-right">Exit</th>
                    <th className="px-2 py-1.5 text-right">PnL</th>
                    <th className="px-2 py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-2 py-3 text-center text-slate-400">
                        {trades.length ? 'No orders placed yet. Press Play.' : 'No ledger rows matched this day.'}
                      </td>
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                      <td className="px-2 py-1 tabular-nums">{hhmm(r.et)}</td>
                      <td className="px-2 py-1">{r.sym}</td>
                      <td className={`px-2 py-1 font-semibold ${r.side === 'BUY' ? 'text-emerald-600' : 'text-rose-600'}`}>{r.side || '-'}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.qty ?? '-'}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.ep !== null ? r.ep.toFixed(1) : '-'}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.closed && r.xp !== null ? r.xp.toFixed(1) : '-'}</td>
                      <td className={`px-2 py-1 text-right font-semibold tabular-nums ${r.closed ? tone(r.realized) : 'text-slate-400'}`}>
                        {r.closed ? inr(r.realized) : '-'}
                      </td>
                      <td className="px-2 py-1">
                        {r.closed ? (
                          <span className="text-slate-600">CLOSED {hhmm(r.xt)}{r.reason ? ' | ' + r.reason : ''}</span>
                        ) : (
                          <span className="rp-pulse font-semibold text-indigo-500">OPEN</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ReplayPlayer;