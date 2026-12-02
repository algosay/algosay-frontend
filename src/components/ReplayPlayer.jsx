import React, { useState, useMemo, useEffect } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts';

// [replay_player v1] Replays one backtest day minute by minute.
// Uses only what the dashboard already has: ledger rows + Day_MTM minute series. MTM is before charges.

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

const ReplayPlayer = ({ ledger, dayMtm }) => {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState('');
  const [cur, setCur] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);

  const days = useMemo(
    () => Object.keys(dayMtm || {}).filter((d) => Array.isArray(dayMtm[d]?.series) && dayMtm[d].series.length > 1).sort(),
    [dayMtm]
  );
  const sel = days.includes(day) ? day : (days[0] || '');
  const rec = sel ? dayMtm[sel] : null;

  const pts = useMemo(() => {
    if (!rec) return [];
    return rec.series.map(([t, v]) => ({ m: minOf(t), v: Number(v) })).filter((p) => p.m !== null && Number.isFinite(p.v));
  }, [rec]);

  const byDay = useMemo(() => parseTrades(ledger), [ledger]);
  const trades = byDay[sel] || [];

  const start = pts.length ? pts[0].m : 0;
  const end = pts.length ? pts[pts.length - 1].m : 0;
  const curM = Math.min(end, Math.max(start, cur));

  useEffect(() => {
    setPlaying(false);
    setCur(-1);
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

  const shown = useMemo(() => pts.filter((p) => p.m <= curM), [pts, curM]);
  const curV = shown.length ? shown[shown.length - 1].v : (pts[0] ? pts[0].v : 0);

  const [yMin, yMax] = useMemo(() => {
    if (!pts.length) return [-1, 1];
    let lo = 0;
    let hi = 0;
    pts.forEach((p) => {
      if (p.v < lo) lo = p.v;
      if (p.v > hi) hi = p.v;
    });
    const pad = Math.max(1, (hi - lo) * 0.1);
    return [lo - pad, hi + pad];
  }, [pts]);

  const placed = trades.filter((t) => t.et <= curM);
  const rows = placed.map((t) => ({ ...t, closed: curM >= t.xt })).reverse();
  const closedCnt = trades.filter((t) => curM >= t.xt).length;
  const openCnt = trades.filter((t) => curM >= t.et && curM < t.xt).length;
  const booked = trades.reduce((s, t) => (curM >= t.xt ? s + t.realized : s), 0);
  const openPnl = curV - booked;
  const entryMarks = [...new Set(placed.map((t) => t.et))];
  const exitMarks = [...new Set(trades.filter((t) => t.xt <= curM).map((t) => t.xt))];

  const done = pts.length > 0 && curM >= end;
  const up = curV >= 0;

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (curM >= end) setCur(-1);
    setPlaying(true);
  };

  const btn = 'rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50';
  const tone = (v) => (v > 0 ? 'text-emerald-600' : v < 0 ? 'text-rose-600' : 'text-slate-500');

  return (
    <div className="relative my-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_1px_3px_rgba(15,27,45,0.06)]">
      <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 via-sky-500 to-indigo-500" />
      <div className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold text-[#0F1B2D]">Day replay</h3>
            <p className="mt-0.5 text-[10.5px] text-slate-500">
              Watch one backtest day like a live broker terminal. Orders place and close at their real time. MTM is before charges.
            </p>
          </div>
          <button type="button" onClick={() => setOpen((o) => !o)} className={btn}>
            {open ? 'Hide replay' : 'Open replay'}
          </button>
        </div>

        {open && !days.length && (
          <p className="mt-3 text-[11px] text-slate-500">
            No minute-wise MTM in this result. Re-run the backtest and make sure Day_MTM is returned.
          </p>
        )}

        {open && days.length > 0 && (
          <div className="mt-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sel}
                onChange={(e) => setDay(e.target.value)}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
              >
                {days.map((d) => (
                  <option key={d} value={d}>{d} ({dowOf(d)})</option>
                ))}
              </select>
              <button type="button" onClick={togglePlay} className={btn}>
                {playing ? '\u275A\u275A Pause' : '\u25B6 Play'}
              </button>
              <button type="button" onClick={() => { setPlaying(false); setCur(-1); }} className={btn}>
                {'\u21BA Reset'}
              </button>
              <button type="button" onClick={() => { setPlaying(false); setCur(end); }} className={btn}>
                End {'\u00BB'}
              </button>
              <div className="flex items-center gap-1">
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSpeed(s)}
                    className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${
                      speed === s ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {s}x
                  </button>
                ))}
              </div>
              <div className="ml-auto flex items-center gap-2">
                <span className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                  {done ? 'Day closed' : playing ? 'Playing' : 'Paused'}
                </span>
                <span className="font-mono text-[13px] font-semibold tabular-nums text-slate-800">{hhmm(curM)}</span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
                <p className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">MTM now</p>
                <p className={`text-[15px] font-semibold tabular-nums ${tone(curV)}`}>{inr(curV)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
                <p className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">Booked P&amp;L</p>
                <p className={`text-[15px] font-semibold tabular-nums ${tone(booked)}`}>{inr(booked)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
                <p className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">Open P&amp;L</p>
                <p className={`text-[15px] font-semibold tabular-nums ${tone(openPnl)}`}>{inr(openPnl)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
                <p className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">Legs open / closed</p>
                <p className="text-[15px] font-semibold tabular-nums text-slate-700">{openCnt} / {closedCnt}</p>
              </div>
            </div>

            <div className="mt-3 h-[260px] w-full rounded-lg border border-slate-200 bg-slate-50/40 p-2">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="m" type="number" domain={[start, end]} tickCount={7} tickFormatter={hhmm} tick={{ fontSize: 10 }} />
                  <YAxis domain={[yMin, yMax]} allowDataOverflow tick={{ fontSize: 10 }} width={56} tickFormatter={compact} />
                  <Tooltip formatter={(v) => [inr(v), 'MTM']} labelFormatter={(m) => hhmm(m)} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  {entryMarks.map((m) => (
                    <ReferenceLine key={'e' + m} x={m} stroke="#6366f1" strokeOpacity={0.35} ifOverflow="hidden" />
                  ))}
                  {exitMarks.map((m) => (
                    <ReferenceLine key={'x' + m} x={m} stroke="#f43f5e" strokeOpacity={0.35} ifOverflow="hidden" />
                  ))}
                  <Line type="linear" dataKey="v" stroke={up ? '#059669' : '#e11d48'} strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-1 text-[10px] text-slate-400">Blue lines = order placed, red lines = order closed.</p>

            <input
              type="range"
              className="mt-2 w-full"
              min={start}
              max={end}
              step={1}
              value={Math.floor(curM)}
              onChange={(e) => setCur(Number(e.target.value))}
            />

            {done && (
              <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-700">
                Day closed at {hhmm(end)}. Final MTM:{' '}
                <span className={`font-semibold ${tone(curV)}`}>{inr(curV)}</span> (before charges)
                {rec && rec.max_t && rec.max_t !== '-' ? ` | Peak ${inr(rec.max)} at ${rec.max_t}` : ''}
                {rec && rec.min_t && rec.min_t !== '-' ? ` | Low ${inr(rec.min)} at ${rec.min_t}` : ''}
              </div>
            )}

            <div className="mt-3 max-h-[240px] overflow-auto rounded-lg border border-slate-200">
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
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className="px-2 py-1 tabular-nums">{hhmm(r.et)}</td>
                      <td className="px-2 py-1">{r.sym}</td>
                      <td className={`px-2 py-1 font-semibold ${r.side === 'BUY' ? 'text-emerald-600' : 'text-rose-600'}`}>{r.side || '-'}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.qty ?? '-'}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.ep !== null ? r.ep.toFixed(1) : '-'}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.closed && r.xp !== null ? r.xp.toFixed(1) : '-'}</td>
                      <td className={`px-2 py-1 text-right font-semibold tabular-nums ${r.closed ? tone(r.realized) : 'text-slate-300'}`}>
                        {r.closed ? inr(r.realized) : '-'}
                      </td>
                      <td className="px-2 py-1">
                        {r.closed ? (
                          <span className="text-slate-600">CLOSED {hhmm(r.xt)}{r.reason ? ' | ' + r.reason : ''}</span>
                        ) : (
                          <span className="font-semibold text-indigo-600">OPEN</span>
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
