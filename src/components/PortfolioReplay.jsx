// PORTFOLIO_REPLAY_V1: minute-by-minute replay of every strategy in a portfolio (one day at a time)
import React, { useState, useEffect, useMemo } from 'react';

const RS = '\u20B9';
const NAVY = '#0B1530';
const GREEN = '#1F9D6B';
const RED = '#D64545';
const GREY = '#CBD5E1';
const PAL = ['#2563EB', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9'];
const colorFor = (k) => (k < PAL.length ? PAL[k] : 'hsl(' + ((k * 47) % 360) + ',62%,46%)');
const inr = (n) => (n < 0 ? '-' : n > 0 ? '+' : '') + RS + Math.round(Math.abs(n)).toLocaleString('en-IN');
const W = 900;
const H = 360;
const PL = 58;
const PR = 12;
const PT = 12;
const PB = 26;
const SPEEDS = [1, 2, 5, 10, 20];
const btn = (on) => 'px-3 py-1.5 rounded-full text-[12px] font-semibold border cursor-pointer transition ' + (on ? 'text-white border-transparent' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100');

export default function PortfolioReplay({ A }) {
  const dates = useMemo(() => Array.from(new Set(Object.keys(A.mtmDay || {}).concat(Object.keys(A.estDay || {})))).sort(), [A]);
  const [day, setDay] = useState('');
  const [mode, setMode] = useState('all');
  const [hl, setHl] = useState('extremes');
  const [sel, setSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);

  const d = dates.includes(day) ? day : (dates[0] || '');
  const m = useMemo(() => ((A.mtmDay && A.mtmDay[d]) || (A.estDay && A.estDay[d]) || null), [A, d]);
  const n = m ? m.times.length : 0;
  const i = Math.max(0, Math.min(idx, Math.max(0, n - 1)));
  const nm = (si) => (A.strats && A.strats[si] && A.strats[si].name) || ('Strategy ' + (si + 1));

  useEffect(() => { setIdx(0); setPlaying(false); }, [d]);
  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => setIdx((p) => Math.min(Math.max(0, n - 1), p + speed)), 120);
    return () => clearInterval(id);
  }, [playing, speed, n]);
  useEffect(() => { if (playing && n > 0 && idx >= n - 1) setPlaying(false); }, [playing, idx, n]);

  const visible = useMemo(() => {
    if (!m) return [];
    return mode === 'sel' ? m.lines.filter((l) => sel.has(l.si)) : m.lines;
  }, [m, mode, sel]);

  const comb = useMemo(() => {
    if (!m) return [];
    if (mode !== 'sel') return m.total;
    return m.times.map((_, k) => visible.reduce((a, l) => a + l.v[k], 0));
  }, [m, mode, visible]);

  const range = useMemo(() => {
    let lo = 0;
    let hi = 0;
    visible.forEach((l) => l.v.forEach((v) => { if (v < lo) lo = v; if (v > hi) hi = v; }));
    comb.forEach((v) => { if (v < lo) lo = v; if (v > hi) hi = v; });
    const pad = (hi - lo) * 0.06 || 1;
    return { lo: lo - pad, hi: hi + pad };
  }, [visible, comb]);

  const xs = (k) => PL + (n > 1 ? k / (n - 1) : 0) * (W - PL - PR);
  const ys = (v) => PT + ((range.hi - v) / (range.hi - range.lo)) * (H - PT - PB);

  const paths = useMemo(() => {
    const mk = (arr) => arr.map((v, k) => (k ? 'L' : 'M') + (PL + (n > 1 ? k / (n - 1) : 0) * (W - PL - PR)).toFixed(1) + ' ' + (PT + ((range.hi - v) / (range.hi - range.lo)) * (H - PT - PB)).toFixed(1)).join(' ');
    const o = {};
    visible.forEach((l) => { o[l.si] = mk(l.v); });
    return { lines: o, comb: mk(comb) };
  }, [visible, comb, range, n]);

  if (!dates.length) {
    return <div className="rounded-xl border border-slate-200 bg-white py-14 px-6 text-center text-[13px] text-slate-500">Replay needs trades with a time. Nothing to replay for this selection.</div>;
  }
  if (!m) return null;

  const cur = visible.map((l) => ({ si: l.si, v: l.v[i] || 0 })).sort((a, b) => b.v - a.v);
  const extremes = mode === 'all' && hl === 'extremes' && cur.length > 5;
  const k10 = Math.min(10, Math.floor(cur.length / 3));
  const topSet = new Set(extremes ? cur.slice(0, k10).map((x) => x.si) : []);
  const botSet = new Set(extremes ? cur.slice(cur.length - k10).map((x) => x.si) : []);
  const estSet = new Set(m.est && m.names ? m.names : []);
  const cv = comb[i] || 0;
  let peak = 0;
  for (let k = 0; k <= i; k += 1) if (comb[k] > peak) peak = comb[k];
  const dd = cv - peak;
  const strokeOf = (si) => (extremes ? (topSet.has(si) ? GREEN : botSet.has(si) ? RED : GREY) : colorFor(si));
  const widthOf = (si) => (extremes ? (topSet.has(si) || botSet.has(si) ? 1.8 : 0.8) : 1.2);
  const grey = visible.filter((l) => extremes && !topSet.has(l.si) && !botSet.has(l.si));
  const bold = visible.filter((l) => !(extremes && !topSet.has(l.si) && !botSet.has(l.si)));
  const ticks = [0, 1, 2, 3, 4].map((t) => range.lo + ((range.hi - range.lo) * t) / 4);
  const xt = n > 1 ? [0, 1, 2, 3, 4, 5].map((t) => Math.round(((n - 1) * t) / 5)) : [0];

  const list = m.lines
    .map((l) => ({ si: l.si, name: nm(l.si), fin: l.v[n - 1] || 0 }))
    .sort((a, b) => b.fin - a.fin);
  const shown = list.filter((x) => !q || x.name.toLowerCase().includes(q.toLowerCase()));
  const toggle = (si) => {
    setSel((p) => { const s = new Set(p); if (s.has(si)) s.delete(si); else s.add(si); return s; });
    setMode('sel');
  };
  const pickSet = (arr) => { setSel(new Set(arr.map((x) => x.si))); setMode('sel'); };
  const onPlay = () => { if (playing) { setPlaying(false); return; } if (i >= n - 1) setIdx(0); setPlaying(true); };
  const board = mode === 'sel' ? cur : cur.slice(0, 5).concat(cur.length > 10 ? cur.slice(cur.length - 5) : []);

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center gap-2">
        <select value={d} onChange={(e) => setDay(e.target.value)} className="px-2 py-1.5 rounded-lg border border-slate-300 text-[12px] font-semibold text-slate-700">
          {dates.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <button type="button" onClick={() => setMode('all')} className={btn(mode === 'all')} style={mode === 'all' ? { background: NAVY } : null}>{'All strategies (' + m.lines.length + ')'}</button>
        <button type="button" onClick={() => setMode('sel')} className={btn(mode === 'sel')} style={mode === 'sel' ? { background: NAVY } : null}>{'Selected (' + sel.size + ')'}</button>
        {mode === 'all' ? (
          <button type="button" onClick={() => setHl(hl === 'extremes' ? 'colors' : 'extremes')} className={btn(false)}>{hl === 'extremes' ? 'Top/Bottom highlight' : 'Colour per strategy'}</button>
        ) : null}
        <span className="mx-1 text-slate-300">|</span>
        <button type="button" onClick={onPlay} className="px-4 py-1.5 rounded-full text-[12px] font-semibold text-white cursor-pointer" style={{ background: NAVY }}>{playing ? 'Pause' : i >= n - 1 ? 'Replay' : 'Play'}</button>
        {SPEEDS.map((s) => <button key={s} type="button" onClick={() => setSpeed(s)} className={btn(speed === s)} style={speed === s ? { background: '#2563EB' } : null}>{s + 'x'}</button>)}
      </div>

      {m.est ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
          {'Minute MTM was not saved for ' + (m.names ? m.names.length : 0) + ' strategy(ies) on this day. Their dotted lines are estimated from closed trades (realised only, before charges).'}
        </div>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-[1fr_300px]">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 pb-2">
            <div className="text-[13px] font-semibold" style={{ color: NAVY }}>{m.times[i] + '  |  ' + (mode === 'sel' ? 'Selected combined ' : 'Portfolio ') + inr(cv)}</div>
            <div className="text-[11px] text-slate-500">{'Peak so far ' + inr(peak) + '  |  Drawdown from peak ' + inr(dd)}</div>
          </div>
          {mode === 'sel' && !sel.size ? (
            <div className="py-16 text-center text-[12px] text-slate-500">Tick strategies on the right to replay only those.</div>
          ) : (
            <svg viewBox={'0 0 ' + W + ' ' + H} className="w-full h-auto" role="img" aria-label="Strategy equity replay">
              <defs><clipPath id="pr-clip"><rect x={PL} y={0} width={Math.max(0, xs(i) - PL)} height={H} /></clipPath></defs>
              {ticks.map((t, k) => (
                <g key={k}>
                  <line x1={PL} x2={W - PR} y1={ys(t)} y2={ys(t)} stroke="#E2E8F0" strokeWidth="1" />
                  <text x={PL - 6} y={ys(t) + 3} textAnchor="end" fontSize="10" fill="#64748B">{inr(t)}</text>
                </g>
              ))}
              <line x1={PL} x2={W - PR} y1={ys(0)} y2={ys(0)} stroke="#94A3B8" strokeWidth="1.2" strokeDasharray="4 3" />
              {xt.map((k) => <text key={k} x={xs(k)} y={H - 8} textAnchor="middle" fontSize="10" fill="#64748B">{m.times[k]}</text>)}
              <g clipPath="url(#pr-clip)">
                {grey.map((l) => <path key={l.si} d={paths.lines[l.si]} fill="none" stroke={GREY} strokeWidth="0.8" opacity="0.7" strokeDasharray={estSet.has(nm(l.si)) ? '3 3' : null} />)}
                {bold.map((l) => <path key={l.si} d={paths.lines[l.si]} fill="none" stroke={strokeOf(l.si)} strokeWidth={widthOf(l.si)} strokeDasharray={estSet.has(nm(l.si)) ? '3 3' : null} />)}
                <path d={paths.comb} fill="none" stroke={NAVY} strokeWidth="3" />
              </g>
              <line x1={xs(i)} x2={xs(i)} y1={PT} y2={H - PB} stroke={NAVY} strokeWidth="1" opacity="0.35" />
              <circle cx={xs(i)} cy={ys(cv)} r="4.5" fill={NAVY} />
            </svg>
          )}
          <input type="range" min="0" max={Math.max(0, n - 1)} value={i} onChange={(e) => { setPlaying(false); setIdx(Number(e.target.value)); }} className="w-full mt-1" />
          <div className="flex justify-between text-[10px] text-slate-400"><span>{m.times[0]}</span><span>{m.times[n - 1]}</span></div>
        </div>

        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[12px] font-semibold mb-1" style={{ color: NAVY }}>{mode === 'sel' ? 'Live P&L (selected)' : 'Live leaders (top 5 / bottom 5)'}</div>
            <div className="max-h-[200px] overflow-auto">
              {board.map((x) => (
                <div key={x.si} className="flex items-center justify-between gap-2 py-0.5 text-[11px]">
                  <span className="truncate text-slate-700" title={nm(x.si)}>{nm(x.si)}</span>
                  <span className="font-semibold whitespace-nowrap" style={{ color: x.v > 0 ? GREEN : x.v < 0 ? RED : '#64748B' }}>{inr(x.v)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[12px] font-semibold mb-1" style={{ color: NAVY }}>Pick strategies</div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search strategy..." className="w-full px-2 py-1 mb-2 rounded border border-slate-300 text-[11px]" />
            <div className="flex flex-wrap gap-1 mb-2">
              <button type="button" onClick={() => pickSet(list.slice(0, 5))} className={btn(false)}>Best 5</button>
              <button type="button" onClick={() => pickSet(list.slice(-5))} className={btn(false)}>Worst 5</button>
              <button type="button" onClick={() => pickSet(shown)} className={btn(false)}>All shown</button>
              <button type="button" onClick={() => setSel(new Set())} className={btn(false)}>Clear</button>
            </div>
            <div className="max-h-[260px] overflow-auto">
              {shown.map((x) => (
                <label key={x.si} className="flex items-center gap-2 py-0.5 text-[11px] cursor-pointer">
                  <input type="checkbox" checked={sel.has(x.si)} onChange={() => toggle(x.si)} />
                  <span className="truncate flex-1 text-slate-700" title={x.name}>{x.name}</span>
                  <span className="whitespace-nowrap" style={{ color: x.fin > 0 ? GREEN : x.fin < 0 ? RED : '#64748B' }}>{inr(x.fin)}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
