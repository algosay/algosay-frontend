import React, { useState, useEffect, useMemo, useRef } from 'react';

// [equity_replay v1] full backtest period replay (3 months - 5+ years) with live metrics + video export.
// The screen preview and the exported video are drawn by the SAME canvas function.

const SIZES = { '16:9': { w: 1920, h: 1080 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 } };
const SECS = [30, 60, 90];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const INTRO = 2400;
const OUTRO = 4500;
const GREEN = '#34d399';
const RED = '#fb7185';
const GREY = '#94a3b8';
const RS = '\u20B9';

const num = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const money = (n) => (n < 0 ? '-' : n > 0 ? '+' : '') + RS + Math.round(Math.abs(n)).toLocaleString('en-IN');
const short = (n) => {
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e7) return s + (a / 1e7).toFixed(1) + 'Cr';
  if (a >= 1e5) return s + (a / 1e5).toFixed(1) + 'L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'k';
  return s + Math.round(a);
};
const colorOf = (v) => (v > 0 ? GREEN : v < 0 ? RED : GREY);
const nice = (d) => `${d.slice(8, 10)} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

// ---------- data: one row per trading day, metrics "as of that day" ----------
export const buildDays = (result, withTax) => {
  const ledger = Array.isArray(result?.Trade_Ledger) ? result.Trade_Ledger : [];
  const byDay = {};
  ledger.forEach((t) => {
    const m = String(t?.Entry_Time ?? t?.['Entry Time'] ?? '').match(/\d{4}-\d{2}-\d{2}/);
    if (!m) return;
    const v = num(withTax ? t['Net Real PnL'] : t['Gross PnL (No Tax)']);
    if (!byDay[m[0]]) byDay[m[0]] = { pnl: 0, trades: 0 };
    byDay[m[0]].pnl += v;
    byDay[m[0]].trades += 1;
  });
  const dates = Object.keys(byDay).sort();

  // intraday (minute MTM) drawdown, same curve the dashboard draws
  const curve = result?.Strategy_Stats?.MTM_Curve;
  const eqArr = curve ? curve[withTax ? 'net_equity' : 'gross_equity'] : null;
  const intraday = Array.isArray(eqArr) && eqArr.length > 1 && Array.isArray(curve.days);
  const ddAt = [];
  if (intraday) {
    let peak = 0;
    let worst = 0;
    eqArr.forEach((v, i) => {
      peak = Math.max(peak, Number(v) || 0);
      worst = Math.min(worst, (Number(v) || 0) - peak);
      ddAt.push([String(curve.days[i]).slice(0, 10), worst]);
    });
  }

  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  let win = 0;
  let loss = 0;
  let gp = 0;
  let gl = 0;
  let trades = 0;
  let best = 0;
  let worstDay = 0;
  let streak = 0;
  let maxStreak = 0;
  let k = 0;
  let mtmDd = 0;
  const rows = dates.map((d, i) => {
    const { pnl, trades: tr } = byDay[d];
    eq += pnl;
    trades += tr;
    peak = Math.max(peak, eq);
    const dd = eq - peak;
    maxDd = Math.min(maxDd, dd);
    while (k < ddAt.length && ddAt[k][0] <= d) { mtmDd = ddAt[k][1]; k += 1; }
    if (pnl > 0) { win += 1; gp += pnl; streak = 0; }
    if (pnl < 0) { loss += 1; gl -= pnl; streak += 1; maxStreak = Math.max(maxStreak, streak); }
    best = Math.max(best, pnl);
    worstDay = Math.min(worstDay, pnl);
    const worstDd = intraday ? mtmDd : maxDd;
    return {
      d, pnl, eq, dd, trades, win, loss, best, worst: worstDay, maxStreak,
      maxDd: worstDd,
      winPct: (win / (i + 1)) * 100,
      pf: gl > 0 ? gp / gl : null,
      avg: eq / (i + 1),
      recovery: worstDd < 0 ? eq / Math.abs(worstDd) : null,
    };
  });
  return { rows, intraday };
};

// ---------- drawing ----------
const font = (px, w = 600) => `${w} ${px}px 'Segoe UI', Inter, Arial, sans-serif`;
const box = (ctx, x, y, w, h, r = 16, fill = 'rgba(255,255,255,0.05)') => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
};
const text = (ctx, s, x, y, px, color, weight = 600, align = 'left', maxW) => {
  ctx.font = font(px, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(s, x, y, maxW);
};
const background = (ctx, W, H) => {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#070d1b');
  g.addColorStop(1, '#101c39');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
};

const metricList = (r, intraday) => [
  ['WIN DAYS %', `${r.winPct.toFixed(1)}%`, '#e2e8f0'],
  ['PROFIT / LOSS DAYS', `${r.win} / ${r.loss}`, '#e2e8f0'],
  ['PROFIT FACTOR (DAYS)', r.pf === null ? '-' : r.pf.toFixed(2), '#e2e8f0'],
  ['AVG PER DAY', money(r.avg), colorOf(r.avg)],
  ['TRADES', r.trades.toLocaleString('en-IN'), '#e2e8f0'],
  [intraday ? 'MAX DD (INTRADAY)' : 'MAX DD (DAY CLOSE)', money(r.maxDd), colorOf(r.maxDd)],
  ['BEST DAY', money(r.best), colorOf(r.best)],
  ['WORST DAY', money(r.worst), colorOf(r.worst)],
  ['LOSING STREAK', `${r.maxStreak} days`, '#e2e8f0'],
  ['RETURN / MAX DD', r.recovery === null ? '-' : r.recovery.toFixed(2), '#e2e8f0'],
];

const drawMetrics = (ctx, list, x, y, w, cols, h) => {
  const gap = 10;
  const tw = (w - gap * (cols - 1)) / cols;
  list.forEach((m, i) => {
    const tx = x + (i % cols) * (tw + gap);
    const ty = y + Math.floor(i / cols) * (h + gap);
    box(ctx, tx, ty, tw, h, 12);
    text(ctx, m[0], tx + 14, ty + h * 0.3, 14, GREY, 600, 'left', tw - 24);
    text(ctx, m[1], tx + 14, ty + h * 0.68, 28, m[2], 700, 'left', tw - 24);
  });
};

// equity (area = true draws the drawdown area)
const drawSeries = (ctx, rows, pos, x, y, w, h, key, title, area) => {
  box(ctx, x, y, w, h);
  text(ctx, title, x + 22, y + 24, 16, '#64748b', 700);
  const x0 = x + 90;
  const x1 = x + w - 24;
  const y0 = y + 48;
  const y1 = y + h - (area ? 18 : 40);
  let lo = 0;
  let hi = 0;
  rows.forEach((r) => { lo = Math.min(lo, r[key]); hi = Math.max(hi, r[key]); });
  if (hi === lo) hi = lo + 1;
  const n = rows.length;
  const xs = (i) => x0 + (i / Math.max(1, n)) * (x1 - x0); // index 0 = start at zero
  const ys = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
  const ticks = area ? 2 : 4;
  ctx.lineWidth = 1;
  for (let i = 0; i <= ticks; i++) {
    const v = lo + ((hi - lo) * i) / ticks;
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(x0, ys(v));
    ctx.lineTo(x1, ys(v));
    ctx.stroke();
    text(ctx, short(v), x0 - 12, ys(v), 16, GREY, 500, 'right');
  }
  if (!area) {
    [0, 0.25, 0.5, 0.75, 1].forEach((f) => {
      const r = rows[Math.min(n - 1, Math.round(f * (n - 1)))];
      text(ctx, `${MONTHS[Number(r.d.slice(5, 7)) - 1]} ${r.d.slice(2, 4)}`, x0 + f * (x1 - x0), y1 + 22, 16, GREY, 500, f === 0 ? 'left' : f === 1 ? 'right' : 'center');
    });
  }
  const full = Math.floor(pos);
  const pts = [[xs(0), ys(0)]];
  for (let i = 0; i < full && i < n; i++) pts.push([xs(i + 1), ys(rows[i][key])]);
  if (full < n && pos > full) {
    const a = full ? rows[full - 1][key] : 0;
    const f = pos - full;
    pts.push([xs(full + f), ys(a + (rows[full][key] - a) * f)]);
  }
  const last = pts[pts.length - 1];
  const up = !area && rows[Math.max(0, Math.min(n - 1, Math.ceil(pos) - 1))][key] >= 0;
  const col = up ? GREEN : RED;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], ys(0));
  pts.forEach((p) => ctx.lineTo(p[0], p[1]));
  ctx.lineTo(last[0], ys(0));
  ctx.closePath();
  ctx.fillStyle = up ? 'rgba(52,211,153,0.16)' : 'rgba(251,113,133,0.2)';
  ctx.fill();
  ctx.strokeStyle = col;
  ctx.lineWidth = area ? 2 : 4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.stroke();
  if (!area) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(last[0], last[1], 8, 0, Math.PI * 2);
    ctx.fill();
  }
};

// monthly P&L grid, fills up as the replay moves
const drawMonths = (ctx, rows, upto, x, y, w, h) => {
  box(ctx, x, y, w, h);
  text(ctx, 'MONTHLY P&L', x + 22, y + 24, 16, '#64748b', 700);
  const years = [...new Set(rows.map((r) => r.d.slice(0, 4)))];
  const sums = {};
  for (let i = 0; i < upto; i++) {
    const key = rows[i].d.slice(0, 7);
    sums[key] = (sums[key] || 0) + rows[i].pnl;
  }
  const max = Math.max(1, ...Object.values(sums).map(Math.abs));
  const x0 = x + 70;
  const cw = (w - 84) / 12;
  const ch = Math.min(52, (h - 80) / years.length);
  MONTHS.forEach((m, i) => text(ctx, m, x0 + i * cw + cw / 2, y + 52, 13, GREY, 600, 'center'));
  years.forEach((yr, r) => {
    const cy = y + 66 + r * ch;
    text(ctx, yr, x + 20, cy + ch / 2, 15, '#cbd5e1', 700);
    MONTHS.forEach((_, i) => {
      const v = sums[`${yr}-${String(i + 1).padStart(2, '0')}`];
      const a = v === undefined ? 0 : 0.18 + 0.55 * (Math.abs(v) / max);
      const fill = v === undefined ? 'rgba(255,255,255,0.04)' : v >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})`;
      box(ctx, x0 + i * cw + 2, cy + 2, cw - 4, ch - 4, 6, fill);
      if (v !== undefined) text(ctx, short(v), x0 + i * cw + cw / 2, cy + ch / 2, Math.min(15, cw / 4), '#ffffff', 700, 'center', cw - 8);
    });
  });
};

const drawFooter = (ctx, W, H, withTax) => {
  text(ctx, `Backtest, not live trading. Not investment advice. ${withTax ? 'After' : 'Before'} charges.`, 48, H - 30, W > H ? 18 : 17, '#64748b', 500, 'left', W - 300);
  text(ctx, 'algosay.com', W - 48, H - 30, 26, '#ffffff', 800, 'right');
};

// pos = number of days revealed (can be fractional)
const drawBoard = (ctx, W, H, data, pos, withTax) => {
  const { rows, intraday } = data;
  const wide = W > H;
  const P = 48;
  const upto = Math.max(1, Math.min(rows.length, Math.ceil(pos)));
  const r = pos > 0 ? rows[upto - 1] : { ...rows[0], eq: 0, pnl: 0, trades: 0, win: 0, loss: 0, winPct: 0, pf: null, avg: 0, maxDd: 0, best: 0, worst: 0, maxStreak: 0, recovery: null };
  background(ctx, W, H);
  ctx.fillStyle = GREEN;
  ctx.fillRect(0, 0, W * (pos / rows.length), 8);

  box(ctx, P, 40, 60, 60, 14, '#4f46e5');
  text(ctx, 'A', P + 30, 72, 36, '#ffffff', 800, 'center');
  text(ctx, 'AlgoSay', P + 76, 58, 32, '#ffffff', 800);
  text(ctx, 'Backtest equity replay', P + 76, 90, 18, GREY, 500);
  text(ctx, nice(r.d), W - P, 60, 32, '#ffffff', 700, 'right');
  text(ctx, `Day ${pos > 0 ? upto : 0} of ${rows.length}`, W - P, 92, 18, GREY, 500, 'right');

  text(ctx, `TOTAL P&L (${withTax ? 'NET' : 'GROSS'})`, P, 140, 18, GREY, 700);
  text(ctx, money(r.eq), P, 200, 80, colorOf(r.eq), 800, 'left', wide ? 520 : W / 2 + 60);
  text(ctx, 'THIS DAY', W - P, 140, 18, GREY, 700, 'right');
  text(ctx, money(r.pnl), W - P, 190, 44, colorOf(r.pnl), 800, 'right');

  const list = metricList(r, intraday);
  const W2 = W - 2 * P;
  if (wide) {
    drawMetrics(ctx, list, P, 256, W2, 5, 76);
    const top = 434;
    const lw = Math.round(W2 * 0.63);
    const avail = H - top - 60;
    drawSeries(ctx, rows, pos, P, top, lw, Math.round(avail * 0.7), 'eq', 'EQUITY CURVE (DAY CLOSE)', false);
    drawSeries(ctx, rows, pos, P, top + Math.round(avail * 0.7) + 10, lw, avail - Math.round(avail * 0.7) - 10, 'dd', 'DRAWDOWN (DAY CLOSE)', true);
    drawMonths(ctx, rows, pos > 0 ? upto : 0, P + lw + 12, top, W2 - lw - 12, avail);
  } else {
    const tall = H > W;
    drawMetrics(ctx, list, P, 256, W2, tall ? 2 : 5, tall ? 84 : 66);
    let top = 256 + (tall ? 5 * 94 : 2 * 76) + 6;
    const avail = H - top - 60;
    const eqH = Math.round(avail * (tall ? 0.42 : 0.5));
    const ddH = Math.round(avail * (tall ? 0.18 : 0));
    drawSeries(ctx, rows, pos, P, top, W2, eqH, 'eq', 'EQUITY CURVE (DAY CLOSE)', false);
    top += eqH + 10;
    if (ddH) {
      drawSeries(ctx, rows, pos, P, top, W2, ddH, 'dd', 'DRAWDOWN (DAY CLOSE)', true);
      top += ddH + 10;
    }
    drawMonths(ctx, rows, pos > 0 ? upto : 0, P, top, W2, H - top - 60);
  }
  drawFooter(ctx, W, H, withTax);
};

const drawIntro = (ctx, W, H, rows, withTax) => {
  background(ctx, W, H);
  const cx = W / 2;
  const cy = H / 2;
  box(ctx, cx - 55, cy - 330, 110, 110, 28, '#4f46e5');
  text(ctx, 'A', cx, cy - 272, 70, '#ffffff', 800, 'center');
  text(ctx, 'AlgoSay', cx, cy - 160, 76, '#ffffff', 800, 'center');
  text(ctx, 'BACKTEST EQUITY REPLAY', cx, cy - 90, 30, GREY, 700, 'center');
  text(ctx, `${rows.length} trading days`, cx, cy + 20, 72, '#ffffff', 800, 'center');
  text(ctx, `${nice(rows[0].d)}  to  ${nice(rows[rows.length - 1].d)}`, cx, cy + 96, 32, '#cbd5e1', 600, 'center', W - 80);
  text(ctx, 'Profit or Loss?', cx, cy + 215, 60, '#ffffff', 800, 'center');
  text(ctx, 'Watch till the end', cx, cy + 285, 34, GREEN, 700, 'center');
  drawFooter(ctx, W, H, withTax);
};

const drawOutro = (ctx, W, H, data, withTax) => {
  const { rows, intraday } = data;
  const r = rows[rows.length - 1];
  background(ctx, W, H);
  const wide = W > H;
  const cx = W / 2;
  const cols = wide ? 5 : 2;
  const th = 90;
  const gridH = Math.ceil(10 / cols) * (th + 10);
  const total = 230 + gridH + 110;
  let y = Math.max(40, (H - 60 - total) / 2);
  text(ctx, `${rows.length} days  |  ${nice(rows[0].d)} to ${nice(r.d)}`, cx, y + 20, 28, GREY, 600, 'center', W - 80);
  text(ctx, `TOTAL P&L (${withTax ? 'NET' : 'GROSS'})`, cx, y + 70, 22, GREY, 700, 'center');
  text(ctx, money(r.eq), cx, y + 150, wide ? 120 : 108, colorOf(r.eq), 800, 'center', W - 80);
  y += 230;
  const w = Math.min(W - 96, 1600);
  drawMetrics(ctx, metricList(r, intraday), cx - w / 2, y, w, cols, th);
  y += gridH + 40;
  text(ctx, 'Replay your own strategy: algosay.com', cx, y + 20, 34, '#ffffff', 800, 'center', W - 80);
  drawFooter(ctx, W, H, withTax);
};

// ---------- video ----------
const pickMime = () => {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m)) || null;
};

// soft background chord
const startPad = (actx, dest) => {
  const g = actx.createGain();
  g.gain.value = 0.0001;
  g.gain.setTargetAtTime(0.03, actx.currentTime, 1.5);
  g.connect(dest);
  [130.81, 196, 261.63, 329.63].forEach((f, i) => {
    const o = actx.createOscillator();
    const v = actx.createGain();
    o.frequency.value = f;
    v.gain.value = [0.5, 0.35, 0.2, 0.12][i];
    o.connect(v);
    v.connect(g);
    o.start();
  });
};

const record = async ({ data, aspect, seconds, music, withTax, onProgress, shouldStop }) => {
  const mime = pickMime();
  if (!mime) throw new Error('This browser cannot record video. Use the latest Chrome or Edge.');
  const { w, h } = SIZES[aspect];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  let actx = null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (music && AC) {
    actx = new AC();
    await actx.resume();
    const dest = actx.createMediaStreamDestination();
    startPad(actx, dest);
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  }
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 14e6 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const total = INTRO + seconds * 1000 + OUTRO;
  return new Promise((resolve, reject) => {
    let cancelled = false;
    let t0 = 0;
    const finish = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (actx) actx.close().catch(() => {});
    };
    rec.onerror = () => { finish(); reject(new Error('Recorder error')); };
    rec.onstop = () => {
      finish();
      if (cancelled) { reject(new Error('Cancelled')); return; }
      const type = mime.split(';')[0];
      const name = `AlgoSay_equity_${aspect.replace(':', 'x')}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
      resolve({ url: URL.createObjectURL(new Blob(chunks, { type })), name });
    };
    const frame = (now) => {
      if (!t0) t0 = now;
      const t = now - t0;
      if (shouldStop()) { cancelled = true; rec.stop(); return; }
      if (t < INTRO) drawIntro(ctx, w, h, data.rows, withTax);
      else if (t < total - OUTRO) drawBoard(ctx, w, h, data, ((t - INTRO) / (seconds * 1000)) * data.rows.length, withTax);
      else drawOutro(ctx, w, h, data, withTax);
      onProgress(Math.min(99, Math.round((t / total) * 100)));
      if (t >= total) { rec.stop(); return; }
      requestAnimationFrame(frame);
    };
    drawIntro(ctx, w, h, data.rows, withTax);
    rec.start(250);
    requestAnimationFrame(frame);
  });
};

// ---------- component ----------
const EquityReplay = ({ result }) => {
  const [withTax, setWithTax] = useState(true);
  const [aspect, setAspect] = useState('16:9');
  const [seconds, setSeconds] = useState(30);
  const [music, setMusic] = useState(true);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exp, setExp] = useState({ busy: false, pct: 0, url: '', name: '', err: '' });
  const [copied, setCopied] = useState(false);
  const canvasRef = useRef(null);
  const stopRef = useRef(false);

  const data = useMemo(() => buildDays(result, withTax), [result, withTax]);
  const n = data.rows.length;

  useEffect(() => { setPos(0); setPlaying(false); }, [result]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !n) return;
    const { w, h } = SIZES[aspect];
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    drawBoard(c.getContext('2d'), w, h, data, Math.min(pos, n), withTax);
  }, [data, pos, aspect, withTax, n]);

  useEffect(() => {
    if (!playing) return undefined;
    let raf = 0;
    let last = 0;
    const step = (now) => {
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      setPos((p) => Math.min(n, p + (dt / (seconds * 1000)) * n));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, seconds, n]);

  useEffect(() => { if (playing && pos >= n) setPlaying(false); }, [playing, pos, n]);

  // stop a running recording if the panel is closed
  useEffect(() => {
    stopRef.current = false;
    return () => { stopRef.current = true; };
  }, []);
  useEffect(() => () => { if (exp.url) URL.revokeObjectURL(exp.url); }, [exp.url]);

  if (!n) {
    return <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-600">No trades in this result. Run a backtest first.</div>;
  }

  const exportVideo = async () => {
    setPlaying(false);
    stopRef.current = false;
    setExp({ busy: true, pct: 0, url: '', name: '', err: '' });
    try {
      const out = await record({
        data, aspect, seconds, music, withTax,
        onProgress: (pct) => setExp((x) => (x.pct === pct ? x : { ...x, pct })),
        shouldStop: () => stopRef.current,
      });
      setExp({ busy: false, pct: 100, url: out.url, name: out.name, err: '' });
    } catch (e) {
      setExp({ busy: false, pct: 0, url: '', name: '', err: e.message === 'Cancelled' ? '' : e.message });
    }
  };

  const copyCaption = async () => {
    const c = `${n} trading days backtest replay (${nice(data.rows[0].d)} to ${nice(data.rows[n - 1].d)}). Profit or loss? Watch till the end.\nBacktest, not live trading. Not investment advice.\nalgosay.com\n#AlgoSay #backtest`;
    try {
      await navigator.clipboard.writeText(c);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) { /* clipboard blocked */ }
  };

  const btn = 'rounded-md border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
  const on = 'rounded-md border border-indigo-600 bg-indigo-600 px-3 py-1.5 text-[11.5px] font-semibold text-white disabled:opacity-50';
  const sel = 'rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11.5px] font-semibold text-slate-700';
  const { w, h } = SIZES[aspect];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
        <button type="button" disabled={exp.busy} className={playing ? on : btn} onClick={() => { if (!playing && pos >= n) setPos(0); setPlaying((p) => !p); }}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" disabled={exp.busy} className={btn} onClick={() => { setPlaying(false); setPos(0); }}>Reset</button>
        <button type="button" disabled={exp.busy} className={btn} onClick={() => { setPlaying(false); setPos(n); }}>End</button>
        <select className={sel} value={seconds} disabled={exp.busy} onChange={(e) => setSeconds(Number(e.target.value))}>
          {SECS.map((s) => <option key={s} value={s}>{s} sec replay</option>)}
        </select>
        <select className={sel} value={aspect} disabled={exp.busy} onChange={(e) => setAspect(e.target.value)}>
          <option value="16:9">16:9 (YouTube / X)</option>
          <option value="9:16">9:16 (Reels / Shorts)</option>
          <option value="1:1">1:1 (Square)</option>
        </select>
        <button type="button" disabled={exp.busy} className={withTax ? on : btn} onClick={() => setWithTax(true)}>Net</button>
        <button type="button" disabled={exp.busy} className={!withTax ? on : btn} onClick={() => setWithTax(false)}>Gross</button>
        <button type="button" disabled={exp.busy} className={music ? on : btn} onClick={() => setMusic((m) => !m)}>Music</button>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" className={on} disabled={exp.busy} onClick={exportVideo}>{exp.busy ? `Recording ${exp.pct}%` : 'Record video'}</button>
          {exp.busy && <button type="button" className={btn} onClick={() => { stopRef.current = true; }}>Cancel</button>}
          {exp.url && <a className={on} href={exp.url} download={exp.name}>Download</a>}
          <button type="button" className={btn} onClick={copyCaption}>{copied ? 'Copied' : 'Copy caption'}</button>
        </div>
      </div>
      {exp.busy && <p className="text-[11px] text-amber-600">Keep this tab in front until recording finishes.</p>}
      {exp.err && <p className="text-[11px] text-rose-600">{exp.err}</p>}
      <input type="range" className="w-full accent-indigo-600" min={0} max={n} step={1} value={Math.floor(pos)} disabled={exp.busy} onChange={(e) => { setPlaying(false); setPos(Number(e.target.value)); }} />
      <div className="flex justify-center">
        <canvas ref={canvasRef} className="rounded-xl shadow-lg" style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 220px)', aspectRatio: `${w} / ${h}` }} />
      </div>
    </div>
  );
};

export default EquityReplay;
