// [replay_studio v24 novoicevideo]
// [replay_studio v22 expratio]
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts';
import {
  speakText, stopSpeech, isSpeaking, voicesFor, startMusic, playSfx, pickMime,
  SLOW_FACTOR, TPL, RES_N, RES_S, RUP, amtSay, fill, absInr, VNAME, videoCount, QUALITY, drawLogo,
} from './ReplayPlayer';

// [replay_studio v21 smooth] [replay_studio v20 savevideo] [replay_studio v9 flowvideo] [replay_studio v8 equity] white screen like Day replay, period + expectancy matrix, live captions, voice, full video options.
// The screen preview and the exported video are drawn by the SAME canvas function (preview is shown light, the video stays dark).

const SIZES = { '16:9': { w: 1920, h: 1080 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 } };
const SECS = [15, 30, 60, 90];
const SPEEDS = [0.5, 1, 2, 4];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const INTRO = 2400;
const OUTRO = 6000;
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

const spanText = (a, b) => {
  const d1 = new Date(a + 'T00:00:00');
  const d2 = new Date(b + 'T00:00:00');
  let m = (d2.getFullYear() - d1.getFullYear()) * 12 + d2.getMonth() - d1.getMonth() + (d2.getDate() >= d1.getDate() ? 0 : -1);
  if (m < 0) m = 0;
  const y = Math.floor(m / 12);
  const mo = m % 12;
  if (!y && !mo) return `${Math.max(1, Math.round((d2 - d1) / 864e5) + 1)} days`;
  return [y ? `${y}y` : '', mo ? `${mo}m` : ''].filter(Boolean).join(' ');
};

// ---------- data: one row per trading day, metrics "as of that day" ----------
// [replay_studio v23 edgefix] edge score = same 5-factor score as the dashboard (backend _scorecard), as of each day
export const buildDays = (result, withTax) => {
  const base = buildDaysBase(result, withTax);
  const ledger = Array.isArray(result?.Trade_Ledger) ? result.Trade_Ledger : [];
  const byDay = {};
  ledger.forEach((t) => {
    const m = String(t?.Entry_Time ?? t?.['Entry Time'] ?? '').match(/\d{4}-\d{2}-\d{2}/);
    if (!m) return;
    const v = num(withTax ? t['Net Real PnL'] : t['Gross PnL (No Tax)']);
    if (!byDay[m[0]]) byDay[m[0]] = { w: 0, l: 0, gp: 0, gl: 0 };
    if (v > 0) { byDay[m[0]].w += 1; byDay[m[0]].gp += v; }
    if (v < 0) { byDay[m[0]].l += 1; byDay[m[0]].gl -= v; }
  });
  const clip = (x) => Math.max(0, Math.min(100, x));
  let w = 0;
  let l = 0;
  let gp = 0;
  let gl = 0;
  base.rows.forEach((r, i) => {
    const b = byDay[r.d];
    if (b) { w += b.w; l += b.l; gp += b.gp; gl += b.gl; }
    const days = i + 1;
    const avgW = w ? gp / w : 0;
    const avgL = l ? gl / l : 0;
    const pfS = gl > 0 ? clip(((gp / gl) - 0.8) / 1.2 * 100) : (r.eq > 0 ? 100 : 0);
    const consS = clip(((r.win / days) - 0.3) / 0.4 * 100);
    let riskS;
    if (r.maxDd >= 0) riskS = r.eq > 0 ? 100 : 0;
    else riskS = r.eq > 0 ? clip(((r.recovery === null ? 0 : r.recovery) / 5) * 100) : 0;
    const rr = avgL > 0 && w > 0 ? avgW / avgL : null;
    const payS = rr === null ? (w > 0 ? 100 : 0) : clip((rr / 2) * 100);
    const sampS = clip(Math.min(r.trades / 100, days / 60) * 100);
    let total = (30 * pfS + 20 * consS + 25 * riskS + 15 * payS + 10 * sampS) / 100;
    if (r.eq <= 0) total = Math.min(total, 39);
    r.edgeGrade = r.edge === null || r.edge === undefined ? '-' : r.edge >= 75 ? 'A' : r.edge >= 60 ? 'B' : r.edge >= 40 ? 'C' : 'D'; // EDGE7_V1: keep 7-factor r.edge from buildDaysBase
  });
  return base;
};

const buildDaysBase = (result, withTax) => {
  const ledger = Array.isArray(result?.Trade_Ledger) ? result.Trade_Ledger : [];
  const byDay = {};
  ledger.forEach((t) => {
    const m = String(t?.Entry_Time ?? t?.['Entry Time'] ?? '').match(/\d{4}-\d{2}-\d{2}/);
    if (!m) return;
    const v = num(withTax ? t['Net Real PnL'] : t['Gross PnL (No Tax)']);
    if (!byDay[m[0]]) byDay[m[0]] = { pnl: 0, trades: 0, wins: 0, losses: 0, gp: 0, gl: 0 };
    const b = byDay[m[0]];
    b.pnl += v;
    b.trades += 1;
    if (v > 0) { b.wins += 1; b.gp += v; }
    if (v < 0) { b.losses += 1; b.gl -= v; }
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
  let tw = 0;
  let tl = 0;
  let tgp = 0;
  let tgl = 0;
  // [edge_margin_tiles v1] margin from the result + running sums for day-basis Sharpe
  const marginV = num(result?.Estimated_Margin) || num(result?.Strategy_Stats?.Estimated_Margin_Used) || num(result?.Strategy_Stats?.estimated_margin) || num(result?.Strategy_Stats?.Estimated_Margin) || 0;
  let sP = 0;
  let sQ = 0;
  const rows = dates.map((d, i) => {
    const day = byDay[d];
    const pnl = day.pnl;
    eq += pnl;
    trades += day.trades;
    tw += day.wins;
    tl += day.losses;
    tgp += day.gp;
    tgl += day.gl;
    peak = Math.max(peak, eq);
    const dd = eq - peak;
    maxDd = Math.min(maxDd, dd);
    while (k < ddAt.length && ddAt[k][0] <= d) { mtmDd = ddAt[k][1]; k += 1; }
    if (pnl > 0) { win += 1; gp += pnl; streak = 0; }
    if (pnl < 0) { loss += 1; gl -= pnl; streak += 1; maxStreak = Math.max(maxStreak, streak); }
    best = Math.max(best, pnl);
    worstDay = Math.min(worstDay, pnl);
    const worstDd = intraday ? mtmDd : maxDd;
    // expectancy per trade = win% x avg win - loss% x avg loss
    const avgW = tw ? tgp / tw : 0;
    const avgL = tl ? tgl / tl : 0;
    const exp = trades ? (tw / trades) * avgW - (tl / trades) * avgL : 0;
    // [edge_margin_tiles v1] Edge score (0-100), same weights as Portfolio view, day basis
    sP += pnl;
    sQ += pnl * pnl;
    const nD = i + 1;
    const mean = sP / nD;
    const sdv = nD > 1 ? Math.sqrt(Math.max(0, (sQ - nD * mean * mean) / (nD - 1))) : 0;
    const sharpe = sdv > 0 ? (mean / sdv) * Math.sqrt(252) : null;
    const recE = maxDd < 0 ? eq / Math.abs(maxDd) : null; // SCORE_ONE_V1 day close
    const pfE = gl > 0 ? gp / gl : null;
    const expE = loss > 0 ? mean / (gl / loss) : null; // SCORE_ONE_V1 day basis
    const c01 = (x) => Math.max(0, Math.min(1, x));
    const edgeV = nD < 2 ? null : Math.min(eq > 0 ? 100 : 39, Math.round( /* EDGE7_V1 */
    25 * (recE === null ? (eq > 0 ? 1 : 0) : c01(recE / 5)) +
    20 * (pfE === null ? (win > 0 ? 1 : 0) : c01((pfE - 1) / 2)) +
    15 * c01(win / nD) +
    10 * (expE === null ? (eq > 0 ? 1 : 0) : c01(expE)) +
    10 * ((win && loss ? (gp / win) / (gl / loss) : null) === null ? (win > 0 ? 1 : 0) : c01(((win && loss ? (gp / win) / (gl / loss) : null)) / 2)) +
    10 * (sharpe === null ? 0 : c01(sharpe / 4)) +
    10 * c01(Math.min(trades / 100, nD / 60))
  ));
    return {
      d, pnl, eq, dd, trades, win, loss, best, worst: worstDay, maxStreak,
      maxDd: worstDd,
      winPct: (win / (i + 1)) * 100,
      pf: gl > 0 ? gp / gl : null,
      avg: eq / (i + 1),
      recovery: worstDd < 0 ? eq / Math.abs(worstDd) : null,
      exp,
      expR: loss > 0 ? (eq / (i + 1)) / (gl / loss) : null, // day-based expectancy ratio = avg per day / avg losing day (same as dashboard)
      edge: edgeV,
      margin: marginV,
    };
  });
  return { rows, intraday };
};

export const periodOf = (result) => {
  const rows = buildDays(result, true).rows;
  if (!rows.length) return null;
  const a = rows[0].d;
  const b = rows[rows.length - 1].d;
  return { from: nice(a), to: nice(b), days: rows.length, span: spanText(a, b) };
};

// ---------- drawing ----------
const font = (px, w = 600) => `${w} ${px}px 'Segoe UI', Inter, Arial, sans-serif`;
const box = (ctx, x, y, w, h, r = 16, fillStyle = 'rgba(255,255,255,0.05)') => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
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
  ['EXPECTANCY / TRADE', money(r.exp), colorOf(r.exp)],
  ['EXPECTANCY RATIO', r.expR === null ? '-' : `${r.expR.toFixed(2)}`, colorOf(r.exp)],
  [intraday ? 'MAX DD (INTRADAY)' : 'MAX DD (DAY CLOSE)', money(r.maxDd), colorOf(r.maxDd)],
  ['BEST DAY', money(r.best), colorOf(r.best)],
  ['WORST DAY', money(r.worst), colorOf(r.worst)],
  ['LOSING STREAK', `${r.maxStreak} days`, '#e2e8f0'],
  ['RETURN / MAX DD', r.recovery === null ? '-' : r.recovery.toFixed(2), '#e2e8f0'],
  ['EDGE SCORE', r.edge === null ? '-' : `${r.edge} / 100`, r.edge === null ? '#e2e8f0' : r.edge >= 60 ? GREEN : r.edge < 40 ? RED : '#e2e8f0'],
  ['EST. MARGIN', r.margin > 0 ? RS + Math.round(r.margin).toLocaleString('en-IN') : '-', '#e2e8f0'],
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
  const xs = (i) => x0 + (i / Math.max(1, n)) * (x1 - x0);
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
      const fillC = v === undefined ? 'rgba(255,255,255,0.04)' : v >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})`;
      box(ctx, x0 + i * cw + 2, cy + 2, cw - 4, ch - 4, 6, fillC);
      if (v !== undefined) text(ctx, short(v), x0 + i * cw + cw / 2, cy + ch / 2, Math.min(15, cw / 4), '#ffffff', 700, 'center', cw - 8);
    });
  });
};

const drawFooter = (ctx, W, H, withTax) => {
  text(ctx, `Backtest, not live trading. Not investment advice. ${withTax ? 'After' : 'Before'} charges.`, 48, H - 30, W > H ? 18 : 17, '#64748b', 500, 'left', W - 300);
  text(ctx, 'algosay.com', W - 48, H - 30, 26, '#ffffff', 800, 'right');
};

// live caption banner (same idea as the Day replay comment banner)
const drawCaption = (ctx, x, y, w, h, cap, wide) => {
  box(ctx, x, y, w, h, 18, 'rgba(255,255,255,0.07)');
  const last = cap && cap.last;
  const acc = last ? (last.pnl >= 0 ? GREEN : RED) : '#475569';
  box(ctx, x, y, 10, h, 5, acc);
  if (!last) {
    text(ctx, 'Press play - live captions appear here.', x + 34, y + h / 2, 24, GREY, 500, 'left', w - 60);
    return;
  }
  const fs = wide ? 28 : 26;
  text(ctx, last.kind === 'CLOSE' ? 'REPLAY SUMMARY' : 'EQUITY ALERT', x + 34, y + 28, 16, acc, 800);
  ctx.font = font(fs, 600);
  const maxW = w - 70;
  const lines = [];
  let line = '';
  last.narr.split(' ').forEach((wd) => {
    const t = line ? line + ' ' + wd : wd;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = wd; } else { line = t; }
  });
  if (line) lines.push(line);
  const lh = Math.round(fs * 1.3);
  const maxL = Math.max(1, Math.floor((h - 50) / lh));
  lines.slice(0, maxL).forEach((ln, i) => text(ctx, ln, x + 34, y + 62 + i * lh, fs, '#f1f5f9', 600));
};

// pos = number of days revealed (can be fractional)
const drawBoard = (ctx, W, H, data, pos, withTax, cap) => {
  const { rows, intraday } = data;
  const n = rows.length;
  const wide = W > H;
  const tall = H > W;
  const P = 48;
  const upto = Math.max(1, Math.min(n, Math.ceil(pos)));
  const r = pos > 0 ? rows[upto - 1] : { ...rows[0], edge: null, eq: 0, pnl: 0, trades: 0, win: 0, loss: 0, winPct: 0, pf: null, avg: 0, maxDd: 0, best: 0, worst: 0, maxStreak: 0, recovery: null, exp: 0, expR: null };
  background(ctx, W, H);
  ctx.fillStyle = GREEN;
  ctx.fillRect(0, 0, W * (pos / n), 8);

  box(ctx, P, 40, 60, 60, 14, '#4f46e5');
  if (!drawLogo(ctx, P, 40, 60, 14)) text(ctx, 'A', P + 30, 72, 36, '#ffffff', 800, 'center');
  text(ctx, 'AlgoSay', P + 76, 58, 32, '#ffffff', 800);
  text(ctx, 'Backtest equity replay', P + 76, 90, 18, GREY, 500);
  const a0 = rows[0].d;
  const b0 = rows[n - 1].d;
  text(ctx, `PERIOD  |  ${spanText(a0, b0)}`, W / 2, 56, 15, GREY, 700, 'center', W * 0.34);
  text(ctx, `${nice(a0)} - ${nice(b0)}`, W / 2, 86, 24, '#ffffff', 700, 'center', W * 0.34);
  text(ctx, nice(r.d), W - P, 60, 32, '#ffffff', 700, 'right');
  text(ctx, `Day ${pos > 0 ? upto : 0} of ${n}`, W - P, 92, 18, GREY, 500, 'right');

  text(ctx, `TOTAL P&L (${withTax ? 'NET' : 'GROSS'})`, P, 140, 18, GREY, 700);
  text(ctx, money(r.eq), P, 200, 80, colorOf(r.eq), 800, 'left', wide ? 520 : W / 2 + 60);
  text(ctx, 'THIS DAY', W - P, 140, 18, GREY, 700, 'right');
  text(ctx, money(r.pnl), W - P, 190, 44, colorOf(r.pnl), 800, 'right');

  const list = metricList(r, intraday);
  const W2 = W - 2 * P;
  const capH = wide ? 100 : tall ? 160 : 120;
  const capY = H - 60 - capH;
  const up = pos > 0 ? upto : 0;
  if (wide) {
    const mcols = 7;
    drawMetrics(ctx, list, P, 256, W2, mcols, 76);
    const top = 256 + Math.ceil(list.length / mcols) * 86 + 6;
    const lw = Math.round(W2 * 0.63);
    const avail = capY - 10 - top;
    const eqH = Math.round(avail * 0.7);
    drawSeries(ctx, rows, pos, P, top, lw, eqH, 'eq', 'EQUITY CURVE (DAY CLOSE)', false);
    drawSeries(ctx, rows, pos, P, top + eqH + 10, lw, avail - eqH - 10, 'dd', 'DRAWDOWN (DAY CLOSE)', true);
    drawMonths(ctx, rows, up, P + lw + 12, top, W2 - lw - 12, avail);
  } else {
    const cols = tall ? 2 : 4;
    const mh = tall ? 84 : 66;
    drawMetrics(ctx, list, P, 256, W2, cols, mh);
    const top = 256 + Math.ceil(list.length / cols) * (mh + 10) + 6;
    const avail = capY - 10 - top;
    const eqH = Math.round(avail * (tall ? 0.42 : 0.5));
    const ddH = tall ? Math.round(avail * 0.18) : 0;
    drawSeries(ctx, rows, pos, P, top, W2, eqH, 'eq', 'EQUITY CURVE (DAY CLOSE)', false);
    let y = top + eqH + 10;
    if (ddH) {
      drawSeries(ctx, rows, pos, P, y, W2, ddH, 'dd', 'DRAWDOWN (DAY CLOSE)', true);
      y += ddH + 10;
    }
    drawMonths(ctx, rows, up, P, y, W2, capY - 10 - y);
  }
  drawCaption(ctx, P, capY, W2, capH, cap, wide);
  drawFooter(ctx, W, H, withTax);
};

const drawIntro = (ctx, W, H, rows, withTax) => {
  background(ctx, W, H);
  const cx = W / 2;
  const cy = H / 2;
  const a = rows[0].d;
  const b = rows[rows.length - 1].d;
  box(ctx, cx - 55, cy - 330, 110, 110, 28, '#4f46e5');
  if (!drawLogo(ctx, cx - 55, cy - 330, 110, 28)) text(ctx, 'A', cx, cy - 272, 70, '#ffffff', 800, 'center');
  text(ctx, 'AlgoSay', cx, cy - 160, 76, '#ffffff', 800, 'center');
  text(ctx, 'BACKTEST EQUITY REPLAY', cx, cy - 90, 30, GREY, 700, 'center');
  text(ctx, `${rows.length} trading days`, cx, cy + 20, 72, '#ffffff', 800, 'center');
  text(ctx, `${nice(a)}  to  ${nice(b)}`, cx, cy + 96, 32, '#cbd5e1', 600, 'center', W - 80);
  text(ctx, `Period: ${spanText(a, b)}` + (rows[0].margin > 0 ? `  |  Est. margin: ${RS}${Math.round(rows[0].margin).toLocaleString('en-IN')}` : ''), cx, cy + 146, 26, GREY, 600, 'center', W - 80);
  text(ctx, 'Profit or Loss?', cx, cy + 235, 60, '#ffffff', 800, 'center');
  text(ctx, 'Watch till the end', cx, cy + 300, 34, GREEN, 700, 'center');
  drawFooter(ctx, W, H, withTax);
};

const drawOutro = (ctx, W, H, data, withTax) => {
  const { rows, intraday } = data;
  const r = rows[rows.length - 1];
  background(ctx, W, H);
  const wide = W > H;
  const cx = W / 2;
  const list = metricList(r, intraday);
  const cols = wide ? 6 : H > W ? 2 : 4;
  const th = 90;
  const gridH = Math.ceil(list.length / cols) * (th + 10);
  const total = 230 + gridH + 110;
  let y = Math.max(40, (H - 60 - total) / 2);
  text(ctx, `${rows.length} days  |  ${nice(rows[0].d)} to ${nice(r.d)}  |  ${spanText(rows[0].d, r.d)}`, cx, y + 20, 28, GREY, 600, 'center', W - 80);
  text(ctx, `TOTAL P&L (${withTax ? 'NET' : 'GROSS'})`, cx, y + 70, 22, GREY, 700, 'center');
  text(ctx, money(r.eq), cx, y + 150, wide ? 120 : 108, colorOf(r.eq), 800, 'center', W - 80);
  y += 230;
  const w = Math.min(W - 96, 1700);
  drawMetrics(ctx, list, cx - w / 2, y, w, cols, th);
  y += gridH + 40;
  text(ctx, 'Replay your own strategy: algosay.com', cx, y + 20, 34, '#ffffff', 800, 'center', W - 80);
  drawFooter(ctx, W, H, withTax);
};

// ---------- narration (captions + voice), built from the equity curve ----------
const EQ_TONE = { newPeak: 'win', turnProfit: 'bigwin', recover: 'win', newLow: 'shock', turnLoss: 'shock', giveback: 'tense' };
const EQ_BASE = { turnProfit: 60, turnLoss: 60, giveback: 55, recover: 55, newPeak: 40, newLow: 40 };

const closingOf = (rows, lang, withTax) => {
  const L = lang === 'hi' ? 'hi' : 'en';
  const r = rows[rows.length - 1];
  const win = r.eq >= 0;
  const nd = rows.length;
  const amt = Math.round(Math.abs(r.eq));
  const narr = L === 'hi'
    ? `Replay khatam. ${nd} din, final ${win ? 'profit' : 'loss'} ${absInr(r.eq)}. Apni strategy replay karein: algosay.com`
    : `Replay closed. ${nd} days, final ${win ? 'profit' : 'loss'} ${absInr(r.eq)} (${withTax ? 'net' : 'gross'}). Replay your own strategy: algosay.com`;
  const say = L === 'hi'
    ? `\u0930\u0940\u092A\u094D\u0932\u0947 \u0916\u0924\u094D\u092E\u0964 ${nd} \u0926\u093F\u0928, \u092B\u093E\u0907\u0928\u0932 ${win ? '\u092E\u0941\u0928\u093E\u092B\u093C\u093E' : '\u0928\u0941\u0915\u0938\u093E\u0928'} ${amt}${RUP.hi}\u0964`
    : `Replay closed. ${nd} days. Final ${win ? 'profit' : 'loss'}, ${amt} rupees. Replay your own strategy on algosay dot com.`;
  return { narr, say, tone: win ? 'bigwin' : 'loss', pnl: win ? 1 : -1 };
};

const buildEqNarr = (rows, lang, maxN) => {
  const L = lang === 'hi' ? 'hi' : 'en';
  const n = rows.length;
  if (!n) return [];
  const amp = Math.max(1, ...rows.map((r) => Math.abs(r.eq)));
  const hiV = Math.max(...rows.map((r) => r.eq));
  const loV = Math.min(...rows.map((r) => r.eq));
  const cands = [];
  let pk = 0;
  let lw = 0;
  let annPk = 0;
  let annLw = 0;
  let side = 0;
  let gbDone = false;
  let rcDone = false;
  rows.forEach((r, i) => {
    const cv = r.eq;
    let st = '';
    const nowSide = cv >= 0.03 * amp ? 1 : cv <= -0.03 * amp ? -1 : side;
    if (nowSide !== side) {
      st = nowSide > 0 ? 'turnProfit' : 'turnLoss';
      side = nowSide;
    }
    const dayHigh = cv === hiV && cv > 0 && cv > pk;
    const dayLow = cv === loV && cv < 0 && cv < lw;
    if (dayHigh) st = 'newPeak';
    else if (dayLow) st = 'newLow';
    else if (!st && cv > pk && cv - annPk >= 0.2 * amp) st = 'newPeak';
    else if (!st && cv < lw && annLw - cv >= 0.2 * amp) st = 'newLow';
    else if (!st && !gbDone && pk >= 0.2 * amp && cv > 0 && cv <= pk * 0.55) {
      st = 'giveback';
      gbDone = true;
    } else if (!st && !rcDone && lw <= -0.2 * amp && cv - lw >= 0.5 * Math.abs(lw)) {
      st = 'recover';
      rcDone = true;
    }
    if (st === 'newPeak') annPk = cv;
    if (st === 'newLow') annLw = cv;
    if (cv > pk) { pk = cv; gbDone = false; }
    if (cv < lw) { lw = cv; rcDone = false; }
    if (!st || i >= n - 1) return;
    const score = (dayHigh || dayLow ? 100 : EQ_BASE[st]) + 30 * (Math.abs(cv) / amp);
    cands.push({ i, at: i + 1, st, v: cv, score });
  });

  const gap = Math.max(2, n / (maxN * 2));
  const chosen = [];
  cands.sort((p, q) => q.score - p.score).forEach((c) => {
    if (chosen.length >= maxN - 1) return;
    if (chosen.some((x) => Math.abs(x.at - c.at) < gap)) return;
    chosen.push(c);
  });
  chosen.sort((p, q) => p.at - q.at);

  let vi = 0;
  const out = chosen.map((c) => {
    const t = TPL[L][c.st][(vi++) % 2];
    const pr = c.v >= 0 ? 'p' : 'l';
    const date = nice(rows[c.i].d);
    return {
      at: c.at, kind: 'MOMENT', state: c.st, tone: EQ_TONE[c.st],
      pnl: c.v >= 0 && c.st !== 'giveback' ? 1 : -1,
      narr: `${date}: ` + fill(t[0], { res: RES_N[L][pr], amt: absInr(c.v) }),
      say: `${date}. ` + fill(t[1], { res: RES_S[L][pr], amt: amtSay(Math.abs(c.v), L) + RUP[L] }),
    };
  });
  out.push({ at: n, kind: 'CLOSE', state: 'close', ...closingOf(rows, lang, true) });
  return out;
};

const capAt = (evs, pos) => {
  let k = -1;
  for (let i = 0; i < evs.length; i++) {
    if (evs[i].at <= pos + 1e-9) k = i; else break;
  }
  return { last: k >= 0 ? evs[k] : null, prev: k > 0 ? evs[k - 1] : null };
};

// ---------- video ----------
const record = async ({ data, narr, aspect, seconds, sound, quality, fps, lang, voiceName, withTax, onProgress, onFrame, shouldStop }) => {
  const mime = pickMime();
  if (!mime) throw new Error('This browser cannot record video. Use the latest Chrome or Edge.');
  const dim = SIZES[aspect] || SIZES['16:9'];
  const Q = QUALITY[quality] || QUALITY['1080p'];
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(dim.w * Q.s);
  canvas.height = Math.round(dim.h * Q.s);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(Q.s, 0, 0, Q.s, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const wantFx = sound === 'soft' || sound === 'voice';
  const voice = false; // v24: no voice in downloaded video (voice only in live replay)
  const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
  let actx = null;
  let dest = null;
  let music = null;
  let tabStream = null;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (voice) stopSpeech();
    if (music) music.stop();
    if (tabStream) tabStream.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* ignore */ } });
    if (actx) setTimeout(() => { try { actx.close(); } catch (e) { /* ignore */ } }, 2000);
  };
  if (sound !== 'none' && AC) {
    actx = new AC();
    try { await actx.resume(); } catch (e) { /* ignore */ }
    dest = actx.createMediaStreamDestination();
  }
  if (voice) {
    if (!actx || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      cleanup();
      throw new Error('Voice-over recording needs the latest Chrome or Edge on desktop.');
    }
    try {
      tabStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        preferCurrentTab: true,
      });
    } catch (e) {
      cleanup();
      throw new Error('Tab sharing was cancelled. Try again, choose "This Tab" and tick "Share tab audio".');
    }
    if (!tabStream.getAudioTracks().length) {
      cleanup();
      throw new Error('Tab audio was not shared. Try again and tick "Share tab audio" in the share dialog.');
    }
    actx.createMediaStreamSource(new MediaStream(tabStream.getAudioTracks())).connect(dest);
    tabStream.getVideoTracks().forEach((t) => { try { t.stop(); } catch (e) { /* ignore */ } }); // audio only, less load
  }
  if (actx && dest && wantFx) music = startMusic(actx, dest, voice ? 0.014 : 0.028);

  const N = data.rows.length;
  const close = closingOf(data.rows, lang, withTax);

  return new Promise((resolve, reject) => {
    const stream = canvas.captureStream(__csArg(fps));
    const __tick = __mkTicker(fps, stream);
    if (dest) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    let cancelled = false;
    let rec;
    try {
      const opts = { mimeType: mime, videoBitsPerSecond: Math.round(Q.br * (fps >= 60 ? 1.35 : 1)) };
      if (dest) opts.audioBitsPerSecond = 160000;
      rec = new MediaRecorder(stream, opts);
    } catch (e) { cleanup(); reject(e); return; }
    const chunks = [];
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    rec.onerror = (ev) => { cleanup(); reject((ev && ev.error) || new Error('Recorder error')); };
    rec.onstop = () => {
      cleanup();
      if (cancelled) { reject(new Error('Cancelled')); return; }
      const type = mime.split(';')[0];
      const blob = new Blob(chunks, { type });
      const ext = type.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
      const name = `AlgoSay_equity_${aspect.replace(':', 'x')}_${quality}.${ext}`;
      resolve({ url: URL.createObjectURL(blob), name, file: new File([blob], name, { type }), ext });
    };
    // PATCH_TAIL_V2: flush encoder, stop tracks only after the recorder has finished
    const stopAll = () => {
      try { if (rec.state !== 'inactive') { try { rec.requestData(); } catch (e) { /* ignore */ } rec.stop(); } } catch (e) { /* ignore */ }
      setTimeout(() => { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ } }, 3000);
    };
    const playMs = seconds * 1000;
    const total = INTRO + playMs + OUTRO;
    const finalV = data.rows[N - 1].eq;
    let last = 0;
    let introEl = 0;
    let pv = 0;
    let outroEl = 0;
    let lastPct = -1;
    let evI = 0;
    let outroFired = false;
    let tailEl = 0;
    let lastUi = 0;
    const fire = (e) => {
      if (actx && dest && wantFx) playSfx(actx, dest, 'EXIT', e.pnl);
      if (voice) speakText(e.say, lang, { tone: e.tone, voiceName, maxQueue: 1 });
    };
    const frame = (now) => {
      if (!last) last = now;
      const dt = Math.min(1000, now - last); // real time clock, video length stays exact
      last = now;
      if (shouldStop && shouldStop()) { cancelled = true; stopAll(); return; }
      try {
        if (introEl < INTRO) {
          introEl += dt;
          drawIntro(ctx, dim.w, dim.h, data.rows, withTax);
        } else if (pv < playMs) {
          pv = Math.min(playMs, pv + dt); // constant speed, never waits for the voice
          const p = (pv / playMs) * N;
          while (evI < narr.length && narr[evI].at <= p + 1e-9) { fire(narr[evI]); evI++; }
          drawBoard(ctx, dim.w, dim.h, data, p, withTax, capAt(narr, p));
        } else if (voice && isSpeaking() && !outroFired && (tailEl += dt) < 4000) {
          drawBoard(ctx, dim.w, dim.h, data, N, withTax, capAt(narr, N));
        } else {
          outroEl += dt;
          if (!outroFired) {
            outroFired = true;
            if (actx && dest && wantFx) playSfx(actx, dest, 'EXIT', finalV);
            if (voice) speakText(close.say, lang, { tone: close.tone, voiceName });
          }
          drawOutro(ctx, dim.w, dim.h, data, withTax);
        }
      } catch (err) { cancelled = true; stopAll(); cleanup(); reject(err); return; }
      const pct = Math.min(99, Math.round(((introEl + pv + outroEl) / total) * 100));
      if (pct !== lastPct) { lastPct = pct; if ((pct % 5 === 0 || pct >= 99) && onProgress) onProgress(pct); }
      if (outroEl >= OUTRO && (!(voice && isSpeaking()) || outroEl >= OUTRO + 6000)) { stopAll(); return; }
      __tick(frame);
    };
    drawIntro(ctx, dim.w, dim.h, data.rows, withTax);
    rec.start(250);
    __tick(frame);
  });
};

// ---------- component (v8: real white screen like Day replay) ----------
const Tile = ({ label, value, cls }) => (
  <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm">
    <p className="truncate text-[9.5px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
    <p className={`truncate text-[16px] font-semibold leading-tight tabular-nums ${cls}`}>{value}</p>
  </div>
);
const tone = (v) => (v > 0 ? 'text-emerald-600' : v < 0 ? 'text-rose-600' : 'text-slate-500');
const mm = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}`;

const EquityReplay = ({ result, autoPlay = false }) => {
  const [withTax, setWithTax] = useState(true);
  const [aspect, setAspect] = useState('16:9');
  const [seconds, setSeconds] = useState(30);
  const [speed, setSpeed] = useState(1);
  const [sound, setSound] = useState('soft');
  const [quality, setQuality] = useState('1080p');
  const [fps, setFps] = useState(30);
  const [lang, setLang] = useState('en');
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceName, setVoiceName] = useState('');
  const [voiceVer, setVoiceVer] = useState(0);
  const [showTL, setShowTL] = useState(true);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exp, setExp] = useState({ busy: false, pct: 0, url: '', name: '', err: '', file: null });
  const [copied, setCopied] = useState(false);
  const [capText, setCapText] = useState(null);
  const stopRef = useRef(false);
  const narrRef = useRef([]);
  const voiceOnRef = useRef(false);
  const spokenRef = useRef(0);
  const autoUsed = useRef(false);
  const act = useRef({});

  const data = useMemo(() => buildDays(result, withTax), [result, withTax]);
  const n = data.rows.length;
  const narr = useMemo(() => buildEqNarr(data.rows, lang, 12).map((e) => (e.kind === 'CLOSE' ? { ...e, ...closingOf(data.rows, lang, withTax) } : e)), [data, lang, withTax]);
  narrRef.current = narr;
  voiceOnRef.current = voiceOn;
  const shownNarr = useMemo(() => narr.filter((e) => e.at <= pos + 1e-9), [narr, pos]);
  const lastNarr = shownNarr.length ? shownNarr[shownNarr.length - 1] : null;

  const first = n ? data.rows[0].d : '';
  const lastD = n ? data.rows[n - 1].d : '';
  const upto = Math.min(n, Math.ceil(pos));
  const zero = { d: first, edge: null, margin: n ? data.rows[0].margin : 0, eq: 0, pnl: 0, trades: 0, win: 0, loss: 0, winPct: 0, pf: null, avg: 0, maxDd: 0, best: 0, worst: 0, maxStreak: 0, recovery: null, exp: 0, expR: null };
  const r = upto > 0 ? data.rows[upto - 1] : zero;

  const rowsI = useMemo(() => [{ i: 0, d: first, eq: 0, dd: 0 }].concat(data.rows.map((x, k) => ({ ...x, i: k + 1 }))), [data, first]);
  const shown = useMemo(() => rowsI.filter((x) => x.i <= upto), [rowsI, upto]);
  const [eqLo, eqHi] = useMemo(() => {
    let lo = 0;
    let hi = 0;
    rowsI.forEach((x) => { lo = Math.min(lo, x.eq); hi = Math.max(hi, x.eq); });
    const pad = Math.max(1, (hi - lo) * 0.08);
    return [lo - pad, hi + pad];
  }, [rowsI]);
  const ddLo = useMemo(() => Math.min(-1, ...rowsI.map((x) => x.dd)) * 1.08, [rowsI]);
  const { years, sums, maxM } = useMemo(() => {
    const ys = [...new Set(data.rows.map((x) => x.d.slice(0, 4)))];
    const s = {};
    for (let k = 0; k < upto; k++) {
      const key = data.rows[k].d.slice(0, 7);
      s[key] = (s[key] || 0) + data.rows[k].pnl;
    }
    return { years: ys, sums: s, maxM: Math.max(1, ...Object.values(s).map(Math.abs)) };
  }, [data, upto]);

  useEffect(() => { setPos(0); setPlaying(false); stopSpeech(); spokenRef.current = 0; setCapText(null); }, [result]);

  // studio flow: starts by itself only after the Day replay finished
  useEffect(() => {
    if (!autoPlay || autoUsed.current || !n) return undefined;
    const id = setTimeout(() => { autoUsed.current = true; setPos(0); spokenRef.current = 0; setPlaying(true); }, 600);
    return () => clearTimeout(id);
  }, [autoPlay, n]);

  useEffect(() => {
    if (!playing) return undefined;
    let raf = 0;
    let last = 0;
    const step = (now) => {
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      const slow = voiceOnRef.current && isSpeaking() ? SLOW_FACTOR : 1;
      setPos((p) => {
        let nx = p + (dt / (seconds * 1000)) * n * speed * slow;
        const ev = narrRef.current.find((e) => e.at > p + 1e-9);
        if (ev && nx > ev.at) nx = ev.at;
        return Math.min(n, nx);
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, seconds, n, speed]);

  useEffect(() => { if (playing && pos >= n) setPlaying(false); }, [playing, pos, n]);

  useEffect(() => {
    const h = () => setVoiceVer((v) => v + 1);
    if (typeof window === 'undefined' || !window.speechSynthesis) return undefined;
    window.speechSynthesis.addEventListener('voiceschanged', h);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', h);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const voiceList = useMemo(() => voicesFor(lang), [lang, voiceVer]);
  useEffect(() => { setVoiceName(''); }, [lang]);

  // live voice-over: new captions are spoken in order, old ones (after a slider jump) are skipped
  useEffect(() => {
    if (spokenRef.current > shownNarr.length) spokenRef.current = shownNarr.length;
    if (!voiceOn || !playing || exp.busy) {
      spokenRef.current = shownNarr.length;
      return;
    }
    const stale = Math.max(3, n * 0.04);
    while (spokenRef.current < shownNarr.length) {
      const e = shownNarr[spokenRef.current];
      if (pos - e.at <= stale) speakText(e.say, lang, { tone: e.tone, voiceName });
      spokenRef.current += 1;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownNarr.length, voiceOn, playing]);
  useEffect(() => { if (!voiceOn) stopSpeech(); }, [voiceOn]);

  useEffect(() => {
    stopRef.current = false;
    return () => { stopRef.current = true; stopSpeech(); };
  }, []);
  useEffect(() => () => { if (exp.url) URL.revokeObjectURL(exp.url); }, [exp.url]);

  const togglePlay = () => {
    if (playing) { setPlaying(false); stopSpeech(); return; }
    stopSpeech();
    if (pos >= n) { setPos(0); spokenRef.current = 0; }
    setPlaying(true);
  };
  const stepDays = (d) => {
    setPlaying(false);
    stopSpeech();
    setPos((p) => Math.min(n, Math.max(0, Math.round(p) + d)));
  };
  act.current = { togglePlay, stepDays };

  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space') { e.preventDefault(); act.current.togglePlay(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); act.current.stepDays(e.shiftKey ? 5 : 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); act.current.stepDays(e.shiftKey ? -5 : -1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!n) {
    return <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-600">No trades in this result. Run a backtest first.</div>;
  }

  const exportVideo = async () => {
    if (exp.busy) return;
    setPlaying(false);
    stopSpeech();
    stopRef.current = false;
    setExp({ busy: true, pct: 0, url: '', name: '', err: '', file: null });
    try {
      const vNarr = buildEqNarr(data.rows, lang, videoCount(seconds)).filter((e) => e.kind !== 'CLOSE');
      const out = await record({
        data, narr: vNarr, aspect, seconds, sound, quality, fps, lang, voiceName, withTax,
        onProgress: (pct) => setExp((x) => (x.pct === pct ? x : { ...x, pct })),
        shouldStop: () => stopRef.current,
      });
      setExp({ busy: false, pct: 100, url: out.url, name: out.name, err: '', file: out.file });
    } catch (e) {
      const msg = String((e && e.message) || e);
      setExp({ busy: false, pct: 0, url: '', name: '', err: msg === 'Cancelled' ? '' : msg, file: null });
    }
  };

  const caption = `${n} trading days backtest replay (${nice(first)} to ${nice(lastD)}, ${spanText(first, lastD)}). Profit or loss? Watch till the end.\nBacktest, not live trading. Not investment advice.\nalgosay.com\n#AlgoSay #backtest #optionstrading`;
  const capValue = capText === null ? caption : capText;
  const saveVideo = () => {
    if (!exp.file) return;
    try {
      const u = URL.createObjectURL(exp.file);
      const a = document.createElement('a');
      a.href = u;
      a.download = exp.name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(u); } catch (e) { /* ignore */ } }, 60000);
    } catch (e) { /* ignore */ }
  };
  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(capValue);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) { /* clipboard blocked */ }
  };
  const canShare = typeof navigator !== 'undefined' && !!navigator.canShare && !!exp.file && navigator.canShare({ files: [exp.file] });
  const shareVideo = async () => {
    if (!exp.file || !navigator.share) return;
    try { await navigator.share({ files: [exp.file], title: 'AlgoSay equity replay', text: capValue }); } catch (e) { /* cancelled */ }
  };

  const btn = 'rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50';
  const chipOn = 'rounded-md border border-indigo-500 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-600 disabled:opacity-50';
  const sel = 'rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700';
  const box = 'rounded-lg border border-slate-200 bg-slate-50/40';
  const sep = <span className="mx-0.5 hidden h-5 w-px bg-slate-200 sm:inline-block" />;
  const tick = { fontSize: 10, fill: '#64748b' };
  const tipStyle = { fontSize: 11, borderRadius: 8, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(15,27,45,0.08)' };
  const up = r.eq >= 0;
  const hasVoice = voiceList.length > 0;
  const tickLbl = (i) => { const x = rowsI[Math.min(n, Math.max(0, Math.round(i)))]; return x ? mm(x.d) : ''; };

  return (
    <div className="flex min-h-full flex-col gap-2 bg-white text-slate-800">
      <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 via-sky-500 to-indigo-500" />

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" disabled={exp.busy} className={playing ? chipOn : btn} onClick={togglePlay}>
          {playing ? '\u275A\u275A Pause' : '\u25B6 Play'}
        </button>
        <button type="button" disabled={exp.busy} className={btn} onClick={() => { setPlaying(false); stopSpeech(); spokenRef.current = 0; setPos(0); }}>{'\u21BA Reset'}</button>
        <button type="button" disabled={exp.busy} className={btn} onClick={() => { setPlaying(false); stopSpeech(); setPos(n); }}>End {'\u00BB'}</button>
        {sep}
        {SPEEDS.map((s) => (
          <button key={s} type="button" disabled={exp.busy} className={speed === s ? chipOn : btn} onClick={() => setSpeed(s)}>{s}x</button>
        ))}
        <select className={sel} value={seconds} disabled={exp.busy} onChange={(e) => setSeconds(Number(e.target.value))}>
          {SECS.map((s) => <option key={s} value={s}>{s} sec replay</option>)}
        </select>
        {sep}
        <button type="button" disabled={exp.busy} className={withTax ? chipOn : btn} onClick={() => setWithTax(true)}>Net</button>
        <button type="button" disabled={exp.busy} className={!withTax ? chipOn : btn} onClick={() => setWithTax(false)}>Gross</button>
        <div className="ml-auto flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1">
          <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
            {exp.busy ? 'Recording' : pos >= n ? 'Replay closed' : playing ? 'Playing' : 'Paused'}
          </span>
          <span className="text-[12px] font-semibold tabular-nums text-slate-800">{nice(r.d)}</span>
          <span className="text-[10.5px] text-slate-500">Day {upto} / {n}</span>
        </div>
      </div>

      {/* period */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Period</span>
        <span className="text-[13px] font-bold text-[#0F1B2D]">{nice(first)} to {nice(lastD)}</span>
        <span className="text-[11.5px] text-slate-500">{spanText(first, lastD)} | {n} trading days</span>
        <span className="ml-auto text-[10px] text-slate-400">Keys: Space play/pause | Left/Right 1 day (Shift = 5)</span>
      </div>

      {/* tiles incl. expectancy */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
        <Tile label={`Total P&L (${withTax ? 'net' : 'gross'})`} value={money(r.eq)} cls={tone(r.eq)} />
        <Tile label="This day" value={money(r.pnl)} cls={tone(r.pnl)} />
        <Tile label="Win days %" value={`${r.winPct.toFixed(1)}%`} cls="text-slate-700" />
        <Tile label="Profit / loss days" value={`${r.win} / ${r.loss}`} cls="text-slate-700" />
        <Tile label="Profit factor (days)" value={r.pf === null ? '-' : r.pf.toFixed(2)} cls="text-slate-700" />
        <Tile label="Avg per day" value={money(r.avg)} cls={tone(r.avg)} />
        <Tile label="Trades" value={r.trades.toLocaleString('en-IN')} cls="text-slate-700" />
        <Tile label="Expectancy / trade" value={money(r.exp)} cls={tone(r.exp)} />
        <Tile label="Expectancy ratio" value={r.expR === null ? '-' : `${r.expR.toFixed(2)}`} cls={tone(r.exp)} />
        <Tile label={data.intraday ? 'Max DD (intraday)' : 'Max DD (day close)'} value={money(r.maxDd)} cls={tone(r.maxDd)} />
        <Tile label="Best day" value={money(r.best)} cls={tone(r.best)} />
        <Tile label="Worst day" value={money(r.worst)} cls={tone(r.worst)} />
        <Tile label="Losing streak" value={`${r.maxStreak} days`} cls="text-slate-700" />
        <Tile label="Return / max DD" value={r.recovery === null ? '-' : r.recovery.toFixed(2)} cls="text-slate-700" />
        <Tile label="Edge score" value={r.edge === null ? '-' : `${r.edge} / 100`} cls={r.edge === null ? 'text-slate-700' : r.edge >= 60 ? 'text-emerald-600' : r.edge < 40 ? 'text-rose-600' : 'text-slate-700'} />
        <Tile label="Est. margin" value={r.margin > 0 ? RS + Math.round(r.margin).toLocaleString('en-IN') : '-'} cls="text-slate-700" />
      </div>

      {/* live narration + voice */}
      <div
        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5"
        style={{ borderLeft: '4px solid ' + (lastNarr ? (lastNarr.pnl >= 0 ? '#10b981' : '#f43f5e') : '#cbd5e1') }}
      >
        <span className="text-[11px] font-semibold tabular-nums text-slate-500">{lastNarr ? 'Day ' + Math.round(lastNarr.at) : 'Day ' + upto}</span>
        <p className="min-w-0 flex-1 break-words text-[11.5px] font-medium text-slate-800">
          {lastNarr ? lastNarr.narr : 'Press Play - live comments will appear here.'}
        </p>
        <button type="button" onClick={() => setLang('en')} className={lang === 'en' ? chipOn : btn}>EN</button>
        <button type="button" onClick={() => setLang('hi')} className={lang === 'hi' ? chipOn : btn}>HI</button>
        <button type="button" onClick={() => setVoiceOn((v) => !v)} className={voiceOn ? chipOn : btn}>{voiceOn ? 'Voice ON' : 'Voice OFF'}</button>
        <select className={`${sel} max-w-[200px]`} value={voiceName} onChange={(e) => setVoiceName(e.target.value)} title="Choose the voice (Indian voices first)">
          <option value="">{lang === 'en' ? 'Auto (Indian English, male)' : 'Auto (Hindi, male)'}</option>
          {voiceList.map((v) => <option key={v.name + v.lang} value={v.name}>{v.name} ({v.lang})</option>)}
        </select>
      </div>
      {voiceOn && !hasVoice && <p className="text-[10px] text-amber-600">No {VNAME[lang]} voice found in this browser. Try Microsoft Edge.</p>}
      {voiceOn && hasVoice && <p className="text-[10px] text-slate-400">Hybrid sync: the chart slows down while a comment is spoken.</p>}

      {/* equity chart with caption overlay */}
      <div className={`relative w-full p-2 ${box}`} style={{ height: 'max(300px, calc(100vh - 560px))' }}>
        {lastNarr && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 z-10 max-w-[92%] -translate-x-1/2 rounded-lg bg-slate-900/85 px-4 py-2 text-center text-[14px] font-semibold text-white shadow-lg">{lastNarr.narr}</div>
        )}
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="i" type="number" domain={[0, n]} allowDecimals={false} tickCount={7} tickFormatter={tickLbl} tick={tick} />
            <YAxis domain={[eqLo, eqHi]} allowDataOverflow tick={tick} width={56} tickFormatter={short} />
            <Tooltip formatter={(v) => [money(v), 'Equity']} labelFormatter={(i) => (rowsI[i] ? nice(rowsI[i].d) : '')} contentStyle={tipStyle} />
            <ReferenceLine y={0} stroke="#94a3b8" />
            <Line type="linear" dataKey="eq" stroke={up ? '#10b981' : '#f43f5e'} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <input type="range" className="w-full accent-indigo-500" min={0} max={n} step={1} value={Math.floor(pos)} disabled={exp.busy} onChange={(e) => { setPlaying(false); stopSpeech(); setPos(Number(e.target.value)); }} />

      {/* drawdown + monthly grid */}
      <div className="grid gap-2 lg:grid-cols-2">
        <div className={`p-2 ${box}`} style={{ height: 190 }}>
          <p className="mb-0.5 text-[10.5px] font-semibold text-slate-500">Drawdown (day close)</p>
          <ResponsiveContainer width="100%" height="88%">
            <LineChart data={shown} margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="i" type="number" domain={[0, n]} allowDecimals={false} tickCount={6} tickFormatter={tickLbl} tick={tick} />
              <YAxis domain={[ddLo, 0]} allowDataOverflow tick={tick} width={56} tickFormatter={short} />
              <Tooltip formatter={(v) => [money(v), 'Drawdown']} labelFormatter={(i) => (rowsI[i] ? nice(rowsI[i].d) : '')} contentStyle={tipStyle} />
              <Line type="linear" dataKey="dd" stroke="#f43f5e" strokeWidth={1.75} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className={`overflow-auto p-2 ${box}`} style={{ maxHeight: 190 }}>
          <p className="mb-1 text-[10.5px] font-semibold text-slate-500">Monthly P&amp;L</p>
          <table className="w-full border-collapse text-center text-[10.5px]">
            <thead>
              <tr>
                <th />
                {MONTHS.map((m) => <th key={m} className="px-1 py-0.5 font-semibold text-slate-400">{m}</th>)}
              </tr>
            </thead>
            <tbody>
              {years.map((yr) => (
                <tr key={yr}>
                  <td className="px-1 py-0.5 text-left font-semibold text-slate-600">{yr}</td>
                  {MONTHS.map((_, i) => {
                    const v = sums[`${yr}-${String(i + 1).padStart(2, '0')}`];
                    const a = v === undefined ? 0 : 0.12 + 0.4 * (Math.abs(v) / maxM);
                    return (
                      <td
                        key={i}
                        className="px-1 py-0.5 font-semibold tabular-nums"
                        style={{ background: v === undefined ? '#f8fafc' : v >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})`, color: v === undefined ? '#cbd5e1' : v >= 0 ? '#065f46' : '#9f1239' }}
                      >
                        {v === undefined ? '-' : short(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* key moments */}
      <div className={`p-2 ${box}`}>
        <div className="mb-1 flex items-center justify-between gap-2">
          <p className="text-[10.5px] font-semibold text-slate-500">Key moments (click to jump)</p>
          <button type="button" className={btn} onClick={() => setShowTL((v) => !v)}>{showTL ? 'Hide timeline' : 'Show timeline'}</button>
        </div>
        {showTL && (shownNarr.length === 0 ? (
          <p className="text-[11px] text-slate-400">Press Play - moments appear here as they happen.</p>
        ) : (
          <div className="flex max-h-[150px] flex-col gap-0.5 overflow-auto">
            {shownNarr.map((e, i) => (
              <button
                key={`${e.kind}-${e.at}-${i}`}
                type="button"
                onClick={() => { setPlaying(false); stopSpeech(); setPos(e.at); }}
                className="flex items-start gap-2 rounded px-1.5 py-0.5 text-left text-[11px] text-slate-800 hover:bg-slate-100"
              >
                <span className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: e.pnl >= 0 ? '#10b981' : '#f43f5e' }} />
                <span className="min-w-0 flex-1">{e.narr}</span>
              </button>
            ))}
          </div>
        ))}
      </div>

      {/* video export */}
      <div className={`p-2.5 ${box}`}>
        <p className="text-[10.5px] font-semibold text-slate-500">Export HD video (AlgoSay watermark) - YouTube / X / Instagram / WhatsApp</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <select className={sel} value={aspect} disabled={exp.busy} onChange={(e) => setAspect(e.target.value)}>
            <option value="16:9">16:9 - landscape (YouTube / X)</option>
            <option value="9:16">9:16 - portrait (Reels / Shorts)</option>
            <option value="1:1">1:1 - square (Instagram / X)</option>
          </select>
          <select className={sel} value={quality} disabled={exp.busy} onChange={(e) => setQuality(e.target.value)}>
            <option value="1080p">Full HD 1080p</option>
            <option value="1440p">2K 1440p (sharper)</option>
            <option value="2160p">4K 2160p (heavy)</option>
          </select>
          <select className={sel} value={fps} disabled={exp.busy} onChange={(e) => setFps(Number(e.target.value))}>
            <option value={30}>30 fps (standard)</option>
            <option value={60}>60 fps (extra smooth)</option>
          </select>
          <select className={sel} value={sound} disabled={exp.busy} onChange={(e) => setSound(e.target.value)}>
            <option value="none">No sound (silent video)</option>
            <option value="soft">Soft music + effects</option>
            
            
          </select>
          <button type="button" className={exp.busy ? chipOn : btn} disabled={exp.busy} onClick={exportVideo}>{exp.busy ? `Recording ${exp.pct}%` : 'Record video'}</button>
          {exp.busy && <button type="button" className={btn} onClick={() => { stopRef.current = true; }}>Cancel</button>}
          <button type="button" className={btn} onClick={copyCaption}>{copied ? 'Caption copied' : 'Copy caption'}</button>
          {exp.file && !exp.busy && <button type="button" className={chipOn} onClick={saveVideo}>Download {exp.name}</button>}
          {canShare && !exp.busy && <button type="button" className={btn} onClick={shareVideo}>Share</button>}
        </div>
        <textarea
          value={capValue}
          onChange={(e) => setCapText(e.target.value)}
          rows={3}
          className="mt-1.5 w-full rounded-md border border-slate-200 bg-white p-2 text-[11px] text-slate-700"
        />
        <p className="mt-1 text-[9.5px] text-slate-400">
          Keep this tab in front while recording. The screen plays along with the recording. 1440p / 4K need a good PC.
        </p>
        {(sound === 'voice' || sound === 'vonly') && (
          <p className="mt-0.5 text-[9.5px] text-slate-400">Voice-over: the browser asks to share this tab. Choose &quot;This Tab&quot; and tick &quot;Share tab audio&quot;.</p>
        )}
        {exp.err && <p className="mt-1 text-[11px] text-rose-600">{exp.err}</p>}
      </div>
    </div>
  );
};

export default EquityReplay;

// PATCH_STEP_V1: frame-stepped recording (fixed time step, worker timer, never freezes)
const __csArg = (f) => (typeof window !== 'undefined' && window.CanvasCaptureMediaStreamTrack && window.CanvasCaptureMediaStreamTrack.prototype && window.CanvasCaptureMediaStreamTrack.prototype.requestFrame ? 0 : f);
const __mkTicker = (fps, stream) => {
  const step = 1000 / (Number(fps) || 30);
  let n = 0;
  let t0 = 0;
  let wk = null;
  let pend = null;
  try {
    const src = 'var t;onmessage=function(e){clearTimeout(t);setTimeout(function(){postMessage(1);t=setTimeout(function(){close()},15000)},e.data)}';
    wk = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    wk.onmessage = () => { const f = pend; pend = null; if (f) f(); };
    wk.onerror = () => { wk = null; if (pend) { const f = pend; pend = null; setTimeout(f, 0); } };
  } catch (e) { wk = null; }
  const vt = stream.getVideoTracks()[0];
  return (fn) => {
    try { if (vt && vt.requestFrame) vt.requestFrame(); } catch (e) { /* ignore */ }
    const now = performance.now();
    if (!t0) t0 = now;
    n += 1;
    if (now - (t0 + n * step) > 200) t0 = now - n * step;
    const wait = Math.max(0, t0 + n * step - now);
    const go = () => fn(n * step);
    if (wk) {
      pend = go;
      try { wk.postMessage(wait); } catch (e) { pend = null; setTimeout(go, wait); }
    } else setTimeout(go, wait);
  };
};
