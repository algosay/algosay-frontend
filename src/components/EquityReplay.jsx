import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  speakText, stopSpeech, isSpeaking, voicesFor, startMusic, playSfx, pickMime,
  SLOW_FACTOR, TPL, RES_N, RES_S, RUP, amtSay, fill, absInr, VNAME, videoCount, QUALITY,
} from './ReplayPlayer';

// [replay_studio v7 equity] white screen like Day replay, period + expectancy matrix, live captions, voice, full video options.
// The screen preview and the exported video are drawn by the SAME canvas function (preview is shown light, the video stays dark).

const SIZES = { '16:9': { w: 1920, h: 1080 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 } };
const SECS = [15, 30, 60, 90];
const SPEEDS = [0.5, 1, 2, 4];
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
export const buildDays = (result, withTax) => {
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
    return {
      d, pnl, eq, dd, trades, win, loss, best, worst: worstDay, maxStreak,
      maxDd: worstDd,
      winPct: (win / (i + 1)) * 100,
      pf: gl > 0 ? gp / gl : null,
      avg: eq / (i + 1),
      recovery: worstDd < 0 ? eq / Math.abs(worstDd) : null,
      exp,
      expR: avgL > 0 ? exp / avgL : null,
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
  ['EXPECTANCY (R)', r.expR === null ? '-' : `${r.expR.toFixed(2)}R`, colorOf(r.exp)],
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
  const r = pos > 0 ? rows[upto - 1] : { ...rows[0], eq: 0, pnl: 0, trades: 0, win: 0, loss: 0, winPct: 0, pf: null, avg: 0, maxDd: 0, best: 0, worst: 0, maxStreak: 0, recovery: null, exp: 0, expR: null };
  background(ctx, W, H);
  ctx.fillStyle = GREEN;
  ctx.fillRect(0, 0, W * (pos / n), 8);

  box(ctx, P, 40, 60, 60, 14, '#4f46e5');
  text(ctx, 'A', P + 30, 72, 36, '#ffffff', 800, 'center');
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
    drawMetrics(ctx, list, P, 256, W2, 6, 76);
    const top = 256 + 2 * 86 + 6;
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
  text(ctx, 'A', cx, cy - 272, 70, '#ffffff', 800, 'center');
  text(ctx, 'AlgoSay', cx, cy - 160, 76, '#ffffff', 800, 'center');
  text(ctx, 'BACKTEST EQUITY REPLAY', cx, cy - 90, 30, GREY, 700, 'center');
  text(ctx, `${rows.length} trading days`, cx, cy + 20, 72, '#ffffff', 800, 'center');
  text(ctx, `${nice(a)}  to  ${nice(b)}`, cx, cy + 96, 32, '#cbd5e1', 600, 'center', W - 80);
  text(ctx, `Period: ${spanText(a, b)}`, cx, cy + 146, 26, GREY, 600, 'center', W - 80);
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
const record = async ({ data, narr, aspect, seconds, sound, quality, fps, lang, voiceName, withTax, onProgress, shouldStop }) => {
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
  const voice = sound === 'voice' || sound === 'vonly';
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
  }
  if (actx && dest && wantFx) music = startMusic(actx, dest, voice ? 0.014 : 0.028);

  const N = data.rows.length;
  const close = closingOf(data.rows, lang, withTax);

  return new Promise((resolve, reject) => {
    const stream = canvas.captureStream(fps);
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
    const stopAll = () => {
      try { rec.stop(); } catch (e) { /* ignore */ }
      stream.getTracks().forEach((t) => t.stop());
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
    const fire = (e) => {
      if (actx && dest && wantFx) playSfx(actx, dest, 'EXIT', e.pnl);
      if (voice) speakText(e.say, lang, { tone: e.tone, voiceName });
    };
    const frame = (now) => {
      if (!last) last = now;
      const dt = Math.min(100, now - last);
      last = now;
      if (shouldStop && shouldStop()) { cancelled = true; stopAll(); return; }
      try {
        if (introEl < INTRO) {
          introEl += dt;
          drawIntro(ctx, dim.w, dim.h, data.rows, withTax);
        } else if (pv < playMs) {
          const slow = voice && isSpeaking() ? SLOW_FACTOR : 1;
          let nextPv = Math.min(playMs, pv + dt * slow);
          if (evI < narr.length) nextPv = Math.min(nextPv, (narr[evI].at / N) * playMs);
          pv = Math.max(pv, nextPv);
          const p = (pv / playMs) * N;
          while (evI < narr.length && narr[evI].at <= p + 1e-9) { fire(narr[evI]); evI++; }
          drawBoard(ctx, dim.w, dim.h, data, p, withTax, capAt(narr, p));
        } else if (voice && isSpeaking() && !outroFired) {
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
      if (pct !== lastPct) { lastPct = pct; if (onProgress) onProgress(pct); }
      if (outroEl >= OUTRO && !(voice && isSpeaking())) { stopAll(); return; }
      requestAnimationFrame(frame);
    };
    drawIntro(ctx, dim.w, dim.h, data.rows, withTax);
    rec.start(250);
    requestAnimationFrame(frame);
  });
};

// ---------- component ----------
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
  const canvasRef = useRef(null);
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

  useEffect(() => { setPos(0); setPlaying(false); stopSpeech(); spokenRef.current = 0; }, [result]);

  // studio flow: start by itself after the Day replay finished
  useEffect(() => {
    if (!autoPlay || autoUsed.current || !n) return undefined;
    const id = setTimeout(() => { autoUsed.current = true; setPos(0); spokenRef.current = 0; setPlaying(true); }, 600);
    return () => clearTimeout(id);
  }, [autoPlay, n]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !n) return;
    const { w, h } = SIZES[aspect];
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    drawBoard(c.getContext('2d'), w, h, data, Math.min(pos, n), withTax, capAt(narr, pos));
  }, [data, pos, aspect, withTax, n, narr]);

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

  // stop a running recording / voice if the panel is closed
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

  const first = data.rows[0].d;
  const lastD = data.rows[n - 1].d;
  const caption = `${n} trading days backtest replay (${nice(first)} to ${nice(lastD)}, ${spanText(first, lastD)}). Profit or loss? Watch till the end.\nBacktest, not live trading. Not investment advice.\nalgosay.com\n#AlgoSay #backtest #optionstrading`;
  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(caption);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) { /* clipboard blocked */ }
  };
  const canShare = typeof navigator !== 'undefined' && !!navigator.canShare && !!exp.file && navigator.canShare({ files: [exp.file] });
  const shareVideo = async () => {
    if (!exp.file || !navigator.share) return;
    try { await navigator.share({ files: [exp.file], title: 'AlgoSay equity replay', text: caption }); } catch (e) { /* cancelled */ }
  };

  const btn = 'rounded-md border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50';
  const on = 'rounded-md border border-indigo-600 bg-indigo-600 px-3 py-1.5 text-[11.5px] font-semibold text-white disabled:opacity-50';
  const sel = 'rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11.5px] font-semibold text-slate-700';
  const bar = 'flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm';
  const lbl = 'text-[10px] font-semibold uppercase tracking-wider text-slate-400';
  const { w, h } = SIZES[aspect];
  const hasVoice = voiceList.length > 0;

  return (
    <div className="flex flex-col gap-2 text-slate-800">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
        <span className={lbl}>Period</span>
        <span className="text-[13px] font-bold text-[#0F1B2D]">{nice(first)} to {nice(lastD)}</span>
        <span className="text-[11.5px] text-slate-500">{spanText(first, lastD)} | {n} trading days</span>
        <span className="ml-auto text-[10.5px] text-slate-400">Keys: Space play/pause | Left/Right 1 day (Shift = 5)</span>
      </div>

      <div className={bar}>
        <button type="button" disabled={exp.busy} className={playing ? on : btn} onClick={togglePlay}>
          {playing ? '\u275A\u275A Pause' : '\u25B6 Play'}
        </button>
        <button type="button" disabled={exp.busy} className={btn} onClick={() => { setPlaying(false); stopSpeech(); spokenRef.current = 0; setPos(0); }}>{'\u21BA Reset'}</button>
        <button type="button" disabled={exp.busy} className={btn} onClick={() => { setPlaying(false); stopSpeech(); setPos(n); }}>End {'\u00BB'}</button>
        <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:inline-block" />
        {SPEEDS.map((s) => (
          <button key={s} type="button" disabled={exp.busy} className={speed === s ? on : btn} onClick={() => setSpeed(s)}>{s}x</button>
        ))}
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
      </div>

      <div className={bar}>
        <span className={lbl}>Captions</span>
        <button type="button" className={lang === 'en' ? on : btn} onClick={() => setLang('en')}>EN</button>
        <button type="button" className={lang === 'hi' ? on : btn} onClick={() => setLang('hi')}>HI</button>
        <button type="button" className={voiceOn ? on : btn} onClick={() => setVoiceOn((v) => !v)}>{voiceOn ? 'Voice ON' : 'Voice OFF'}</button>
        <select className={`${sel} max-w-[220px]`} value={voiceName} onChange={(e) => setVoiceName(e.target.value)} title="Choose the voice (Indian voices first)">
          <option value="">{lang === 'en' ? 'Auto (Indian English, male)' : 'Auto (Hindi, male)'}</option>
          {voiceList.map((v) => <option key={v.name + v.lang} value={v.name}>{v.name} ({v.lang})</option>)}
        </select>
        {voiceOn && !hasVoice && <span className="text-[10.5px] text-amber-600">No {VNAME[lang]} voice found. Try Microsoft Edge.</span>}
        {voiceOn && hasVoice && <span className="text-[10.5px] text-slate-400">The chart slows down while a caption is spoken.</span>}
      </div>

      <div className={bar}>
        <span className={lbl}>Video</span>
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
          <option value="voice">Soft music + effects + voice-over ({VNAME[lang]})</option>
          <option value="vonly">Voice-over only, no music ({VNAME[lang]})</option>
        </select>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" className={on} disabled={exp.busy} onClick={exportVideo}>{exp.busy ? `Recording ${exp.pct}%` : 'Record video'}</button>
          {exp.busy && <button type="button" className={btn} onClick={() => { stopRef.current = true; }}>Cancel</button>}
          {exp.url && !exp.busy && <a className={on} href={exp.url} download={exp.name}>Download {exp.name}</a>}
          {canShare && !exp.busy && <button type="button" className={btn} onClick={shareVideo}>Share</button>}
          <button type="button" className={btn} onClick={copyCaption}>{copied ? 'Caption copied' : 'Copy caption'}</button>
        </div>
      </div>
      {exp.busy && <p className="text-[11px] text-amber-600">Keep this tab in front until recording finishes.</p>}
      {(sound === 'voice' || sound === 'vonly') && !exp.busy && (
        <p className="text-[10.5px] text-slate-400">Voice-over: when you press Record, the browser asks to share this tab. Choose &quot;This Tab&quot; and tick &quot;Share tab audio&quot;. Keep speakers on.</p>
      )}
      {exp.err && <p className="text-[11px] text-rose-600">{exp.err}</p>}

      <input type="range" className="w-full accent-indigo-500" min={0} max={n} step={1} value={Math.floor(pos)} disabled={exp.busy} onChange={(e) => { setPlaying(false); stopSpeech(); setPos(Number(e.target.value)); }} />
      <div className="flex justify-center">
        <canvas
          ref={canvasRef}
          className="rounded-xl shadow-lg"
          style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 330px)', aspectRatio: `${w} / ${h}`, filter: 'invert(1) hue-rotate(180deg)', border: '1px solid #e2e8f0' }}
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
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
    </div>
  );
};

export default EquityReplay;
