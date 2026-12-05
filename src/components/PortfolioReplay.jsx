// PORTFOLIO_REPLAY_V6 (Day replay layout + Day replay video, same as the normal Replay Studio): Portfolio Replay Studio (day replay tab + Equity replay tab, entry/exit markers, trade table, captions, voice, video download)
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { pickMime, QUALITY, drawLogo, startMusic, playSfx, videoCount } from './ReplayPlayer';
import EquityReplay from './EquityReplay';

const RS = '\u20B9';
const NAVY = '#0B1530';
const GREEN = '#1F9D6B';
const RED = '#D64545';
const GREY = '#CBD5E1';
const PAL = ['#2563EB', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9'];
const colorFor = (k) => (k < PAL.length ? PAL[k] : 'hsl(' + ((k * 47) % 360) + ',62%,52%)');
const inr = (n) => (n < 0 ? '-' : n > 0 ? '+' : '') + RS + Math.round(Math.abs(n)).toLocaleString('en-IN');
const absInr = (n) => RS + Math.round(Math.abs(n)).toLocaleString('en-IN');
const compact = (n) => {
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e5) return s + (a / 1e5).toFixed(1) + 'L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'k';
  return s + Math.round(a);
};
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dowOf = (key) => {
  const d = new Date(String(key) + 'T00:00:00');
  return isNaN(d) ? '' : DOW[d.getDay()];
};
const SIZES = { '16:9': { w: 1920, h: 1080 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 } };
const SECS = [15, 30, 60, 90];
const SPEEDS = [1, 2, 5, 10, 20];
const INTRO = 2200;
const OUTRO = 5300;
const W = 1000;
const H = 440;
const PL = 58;
const PR = 12;
const PT = 12;
const PB = 26;
const WM_NAME = 'AlgoSay';
const WM_SITE = 'algosay.com';
const bt = 'rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50';
const chipOn = 'rounded-md border border-indigo-500 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-600 disabled:opacity-50';
const selCls = 'rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700';
const tone = (v) => (v > 0 ? 'text-emerald-600' : v < 0 ? 'text-rose-600' : 'text-slate-500');

const Tile = ({ label, value, cls }) => (
  <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm">
    <p className="truncate text-[9.5px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
    <p className={'truncate text-[16px] font-semibold leading-tight tabular-nums ' + cls}>{value}</p>
  </div>
);
const Sep = () => <span className="mx-0.5 hidden h-5 w-px bg-slate-200 sm:inline-block" />;

// saved trade row layout (same as PortfolioView)
const T_TICK = 1;
const T_ET = 4;
const T_EP = 5;
const T_XT = 6;
const T_XP = 7;
const T_REASON = 8;
const T_GROSS = 9;
const T_NET = 11;
const hm = (s) => {
  const x = String(s == null ? '' : s).match(/(\d{1,2}):(\d{2})/);
  return x ? x[1].padStart(2, '0') + ':' + x[2] : '';
};
const fx = (v) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v).toFixed(1) : '-');
// the portfolio's trades written like a normal backtest ledger, so the normal Equity replay can read them
const buildLedger = (A) => {
  const out = [];
  const byDay = A.tradesByDay || {};
  Object.keys(byDay).sort().forEach((dt) => {
    (byDay[dt] || []).forEach((t) => {
      out.push({
        Entry_Time: dt + ' ' + (hm(t[T_ET]) || '09:15'),
        Exit_Time: dt + ' ' + (hm(t[T_XT]) || '15:30'),
        'Net Real PnL': Number(t[T_NET]) || 0,
        'Gross PnL (No Tax)': Number(t[T_GROSS]) || 0,
      });
    });
  });
  return out;
};
// all trades of one day (all strategies, or only the selected ones) with the minute index of entry and exit
const dayTrades = (A, dt, mode, sel, times) => {
  const out = [];
  const idxOf = (tm) => {
    for (let k = 0; k < times.length; k += 1) if (times[k] >= tm) return k;
    return times.length - 1;
  };
  (A.tbS || []).forEach((byDate, si) => {
    if (mode === 'sel' && !sel.has(si)) return;
    ((byDate && byDate[dt]) || []).forEach((t) => {
      const e = hm(t[T_ET]);
      const x = hm(t[T_XT]);
      out.push({ si, t, hasE: !!e, hasX: !!x, ai: e ? idxOf(e) : 0, xi: x ? idxOf(x) : times.length - 1, gross: Number(t[T_GROSS]) || 0 });
    });
  });
  out.sort((a, b) => a.ai - b.ai);
  return out;
};
const eventsOf = (trs) => {
  const out = [];
  trs.forEach((r) => {
    if (r.hasE) out.push({ at: r.ai, kind: 'ENTRY', si: r.si, t: r.t });
    if (r.hasX) out.push({ at: r.xi, kind: 'EXIT', si: r.si, t: r.t });
  });
  out.sort((a, b) => a.at - b.at || (a.kind === 'ENTRY' ? -1 : 1));
  return out;
};

// ---------- pure helpers ----------
const viewOf = (m, mode, sel) => {
  if (!m) return { lines: [], comb: [] };
  if (mode === 'port') return { lines: [], comb: m.total };
  const lines = mode === 'sel' ? m.lines.filter((l) => sel.has(l.si)) : m.lines;
  const comb = mode === 'sel' ? m.times.map((_, k) => lines.reduce((a, l) => a + l.v[k], 0)) : m.total;
  return { lines, comb };
};
const rangeOf = (lines, comb) => {
  let lo = 0;
  let hi = 0;
  lines.forEach((l) => l.v.forEach((v) => { if (v < lo) lo = v; if (v > hi) hi = v; }));
  comb.forEach((v) => { if (v < lo) lo = v; if (v > hi) hi = v; });
  const pad = (hi - lo) * 0.06 || 1;
  return { lo: lo - pad, hi: hi + pad };
};
const classify = (lines, k, hl, mode) => {
  const on = mode === 'all' && hl === 'extremes' && lines.length > 5;
  if (!on) return { on: false, top: new Set(), bot: new Set() };
  const cur = lines.map((l) => ({ si: l.si, v: l.v[k] || 0 })).sort((a, b) => b.v - a.v);
  const k10 = Math.min(10, Math.floor(cur.length / 3));
  return { on: true, top: new Set(cur.slice(0, k10).map((x) => x.si)), bot: new Set(cur.slice(cur.length - k10).map((x) => x.si)) };
};
// live comments (only what already happened): new high / low, into profit / loss, giveback, comeback
const buildEvents = (times, comb, maxN) => {
  const n = comb.length;
  if (!n) return [];
  const lim = maxN || 10;
  const amp = Math.max(1, ...comb.map((v) => Math.abs(v)));
  const hiV = Math.max(...comb);
  const loV = Math.min(...comb);
  const BASE = { turnProfit: 60, turnLoss: 60, giveback: 55, recover: 55, newPeak: 40, newLow: 40 };
  const cands = [];
  let pk = 0;
  let lw = 0;
  let annPk = 0;
  let annLw = 0;
  let side = 0;
  let gbDone = false;
  let rcDone = false;
  comb.forEach((cv, k) => {
    let st = '';
    const nowSide = cv >= 0.03 * amp ? 1 : cv <= -0.03 * amp ? -1 : side;
    if (nowSide !== side) { st = nowSide > 0 ? 'turnProfit' : 'turnLoss'; side = nowSide; }
    const dayHigh = cv === hiV && cv > 0 && cv > pk;
    const dayLow = cv === loV && cv < 0 && cv < lw;
    if (dayHigh) st = 'newPeak';
    else if (dayLow) st = 'newLow';
    else if (!st && cv > pk && cv - annPk >= 0.2 * amp) st = 'newPeak';
    else if (!st && cv < lw && annLw - cv >= 0.2 * amp) st = 'newLow';
    else if (!st && !gbDone && pk >= 0.2 * amp && cv > 0 && cv <= pk * 0.55) { st = 'giveback'; gbDone = true; }
    else if (!st && !rcDone && lw <= -0.2 * amp && cv - lw >= 0.5 * Math.abs(lw)) { st = 'recover'; rcDone = true; }
    if (st === 'newPeak') annPk = cv;
    if (st === 'newLow') annLw = cv;
    if (cv > pk) { pk = cv; gbDone = false; }
    if (cv < lw) { lw = cv; rcDone = false; }
    if (!st || k === 0 || k >= n - 2) return;
    cands.push({ at: k, st, v: cv, score: (dayHigh || dayLow ? 100 : BASE[st]) + 30 * (Math.abs(cv) / amp) });
  });
  const gap = Math.max(3, (n - 1) / (lim * 2));
  const chosen = [];
  cands.sort((a, b) => b.score - a.score).forEach((c) => {
    if (chosen.length >= lim - 2) return;
    if (chosen.some((x) => Math.abs(x.at - c.at) < gap)) return;
    chosen.push(c);
  });
  chosen.sort((a, b) => a.at - b.at);
  const textOf = (st, v) => {
    const res = v >= 0 ? 'Profit ' : 'Loss ';
    const a = absInr(v);
    if (st === 'newPeak') return 'New high! ' + res + a + '!';
    if (st === 'newLow') return 'New low! ' + res + a + '.';
    if (st === 'turnProfit') return 'Into profit! ' + res + a + '!';
    if (st === 'turnLoss') return 'Into loss. ' + res + a + '.';
    if (st === 'giveback') return 'Profit melting! ' + res + a + ' now.';
    return 'Comeback! ' + res + a + ' now.';
  };
  const ev = [{ at: 0, tone: 'flat', text: 'Replay starts at ' + times[0] + '. Portfolio P&L starts from zero.' }];
  chosen.forEach((c) => ev.push({ at: c.at, tone: c.st === 'newPeak' || c.st === 'turnProfit' || c.st === 'recover' ? 'up' : 'down', text: textOf(c.st, c.v) }));
  ev.push({ at: n - 1, tone: comb[n - 1] >= 0 ? 'up' : 'down', text: 'Day ends at ' + times[n - 1] + ' with ' + inr(comb[n - 1]) + '.' });
  ev.sort((a, b) => a.at - b.at);
  return ev.filter((e, k) => !(k < ev.length - 1 && ev[k + 1].at === e.at));
};
const capAt = (ev, i) => { let c = null; ev.forEach((e) => { if (e.at <= i) c = e; }); return c; };
const sayText = (t) => String(t).replace(/\u20B9/g, ' rupees ').replace(/-/g, 'minus ').replace(/\+/g, '');
const speak = (text, voiceName) => {
  try {
    const ss = window.speechSynthesis;
    if (!ss) return;
    const u = new SpeechSynthesisUtterance(sayText(text));
    const v = ss.getVoices().find((x) => x.name === voiceName);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-IN';
    ss.cancel();
    ss.speak(u);
  } catch (e) { /* ignore */ }
};
const cancelSpeech = () => { try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ } };

// ---------- canvas drawing (downloaded video, same look as the Day replay video) ----------
const FONT = "'Segoe UI', Inter, Arial, sans-serif";
const vfont = (px, w = 600) => w + ' ' + px + 'px ' + FONT;
const vmono = (px, w = 700) => w + ' ' + px + "px Consolas, 'Courier New', monospace";
const rr = (ctx, x, y, w, h, r) => {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
};
const wrapText = (ctx, text, maxW, maxLines) => {
  const words = String(text).split(' ');
  const lines = [];
  let line = '';
  words.forEach((w) => {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  });
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1] + '...'; }
  return lines;
};
const fitText = (ctx, s, maxW) => {
  let t = String(s);
  if (ctx.measureText(t).width <= maxW) return t;
  while (t.length > 4 && ctx.measureText(t + '...').width > maxW) t = t.slice(0, -1);
  return t + '...';
};
const glowBlob = (ctx, x, y, r, rgb, a) => {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
  g.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
};

const drawBase = (ctx, Wd, Hd, S, p, outroT, introT) => {
  const wide = Wd > Hd;
  const square = Wd === Hd;
  const P = 56;
  const GR = '#34d399';
  const RD = '#fb7185';
  const IND = '#818cf8';
  const sgn = (v) => (v > 0 ? GR : v < 0 ? RD : '#94a3b8');
  const clock = S.clock || 0;
  const view = S.view;
  const n = view.comb.length;
  const times = S.times;
  const pcl = Math.max(0, Math.min(n - 1, p));
  const k = Math.floor(pcl);
  const fr = k + 1 < n ? pcl - k : 0;
  const val = (arr) => (fr > 0 ? arr[k] + (arr[k + 1] - arr[k]) * fr : arr[k]);
  const curV = val(view.comb);
  const dpts = [];
  for (let j = 0; j <= k; j += 1) dpts.push({ j, v: view.comb[j] });
  if (fr > 0) dpts.push({ j: pcl, v: curV });
  let pk = 0;
  let lo = 0;
  let run = 0;
  let dd = 0;
  dpts.forEach((q) => {
    if (q.v > pk) pk = q.v;
    if (q.v < lo) lo = q.v;
    if (q.v > run) run = q.v;
    if (q.v - run < dd) dd = q.v - run;
  });
  let booked = 0;
  let openCnt = 0;
  let closedCnt = 0;
  S.trs.forEach((tr) => {
    if (tr.hasX && pcl >= tr.xi) { booked += tr.gross; closedCnt += 1; } else if (pcl >= tr.ai) openCnt += 1;
  });
  const openPnl = curV - booked;

  // background
  const bg = ctx.createLinearGradient(0, 0, Wd, Hd);
  bg.addColorStop(0, '#070d1b');
  bg.addColorStop(1, '#0f1b36');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, Wd, Hd);
  glowBlob(ctx, Wd * 0.12, Hd * 0.08, Math.max(Wd, Hd) * 0.45, '99,102,241', 0.14);
  glowBlob(ctx, Wd * 0.92, Hd * 0.92, Math.max(Wd, Hd) * 0.45, '16,185,129', 0.1);

  // top progress bar
  const prog = n > 1 ? pcl / (n - 1) : 0;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, 0, Wd, 8);
  const ac = ctx.createLinearGradient(0, 0, Wd, 0);
  ac.addColorStop(0, '#34d399');
  ac.addColorStop(0.5, '#0ea5e9');
  ac.addColorStop(1, '#6366f1');
  ctx.fillStyle = ac;
  ctx.fillRect(0, 0, Wd * prog, 8);
  ctx.textBaseline = 'middle';

  // header
  let y = P;
  const lg = ctx.createLinearGradient(P, y, P + 64, y + 64);
  lg.addColorStop(0, '#34d399');
  lg.addColorStop(1, '#6366f1');
  ctx.fillStyle = lg;
  rr(ctx, P, y, 64, 64, 16);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = vfont(40, 800);
  ctx.textAlign = 'center';
  if (!drawLogo(ctx, P, y, 64, 16)) ctx.fillText('A', P + 32, y + 34);
  ctx.textAlign = 'left';
  ctx.font = vfont(36, 800);
  ctx.fillText(WM_NAME, P + 82, y + 22);
  ctx.fillStyle = '#94a3b8';
  ctx.font = vfont(20, 500);
  ctx.fillText('Backtest portfolio day replay', P + 82, y + 50);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = vfont(28, 600);
  ctx.fillText(S.day + ' (' + S.dow + ')', Wd - P, y + 20);
  ctx.fillStyle = '#ffffff';
  ctx.font = vmono(36, 700);
  ctx.fillText(times[Math.round(pcl)] || '', Wd - P, y + 50);
  y += 64 + 26;

  // big P&L + tiles
  ctx.textAlign = 'left';
  ctx.fillStyle = '#94a3b8';
  ctx.font = vfont(20, 600);
  ctx.fillText('PORTFOLIO P&L (before charges)', P, y + 14);
  ctx.fillStyle = sgn(curV);
  ctx.font = vfont(92, 800);
  ctx.fillText(inr(curV), P, y + 70, wide ? 560 : Wd - 2 * P);
  const tiles = [
    ['BOOKED', inr(booked), sgn(booked)],
    ['OPEN P&L', inr(openPnl), sgn(openPnl)],
    ['PEAK', inr(pk), sgn(pk)],
    ['LOW', inr(lo), sgn(lo)],
    ['MAX DD', inr(dd), sgn(dd)],
    ['OPEN / CLOSED', openCnt + ' / ' + closedCnt, '#e2e8f0'],
  ];
  const drawTile = (x, ty, w, h, t) => {
    ctx.fillStyle = 'rgba(255,255,255,0.055)';
    rr(ctx, x, ty, w, h, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(17, 600);
    ctx.fillText(t[0], x + 16, ty + 22);
    ctx.fillStyle = t[2];
    ctx.font = vfont(30, 700);
    ctx.fillText(t[1], x + 16, ty + h - 26, w - 24);
  };
  if (wide) {
    const x0 = P + 600;
    const gap = 12;
    const tw = (Wd - P - x0 - gap * 5) / 6;
    tiles.forEach((t, i) => drawTile(x0 + i * (tw + gap), y + 13, tw, 84, t));
    y += 110 + 16;
  } else {
    y += 110 + 10;
    const gap = 12;
    const tw = (Wd - 2 * P - gap * 2) / 3;
    tiles.forEach((t, i) => drawTile(P + (i % 3) * (tw + gap), y + Math.floor(i / 3) * (84 + gap), tw, 84, t));
    y += 84 * 2 + gap + 16;
  }

  // chart panel
  const bannerH = wide ? 130 : square ? 170 : 240;
  const footH = 56;
  const bannerY = Hd - footH - 12 - bannerH;
  const chartTop = y;
  const chartBot = bannerY - 16;
  const panel = ctx.createLinearGradient(0, chartTop, 0, chartBot);
  panel.addColorStop(0, 'rgba(255,255,255,0.07)');
  panel.addColorStop(1, 'rgba(255,255,255,0.025)');
  ctx.fillStyle = panel;
  rr(ctx, P, chartTop, Wd - 2 * P, chartBot - chartTop, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = vfont(18, 700);
  ctx.fillText(S.mode === 'port' ? 'MINUTE-BY-MINUTE PORTFOLIO MTM' : 'MINUTE-BY-MINUTE MTM  |  ' + S.modeLabel.toUpperCase(), P + 26, chartTop + 28, Wd - 2 * P - 60);

  const cx0 = P + 92;
  const cx1 = Wd - P - 24;
  const cy0 = chartTop + 56;
  const cy1 = chartBot - 44;
  const xs = (j) => cx0 + (n > 1 ? j / (n - 1) : 0) * (cx1 - cx0);
  const ys = (v) => cy1 - ((v - S.lo) / (S.hi - S.lo || 1)) * (cy1 - cy0);

  ctx.lineWidth = 1;
  ctx.font = vfont(18, 500);
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i += 1) {
    const v = S.lo + ((S.hi - S.lo) * i) / 4;
    const gy = ys(v);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(cx0, gy);
    ctx.lineTo(cx1, gy);
    ctx.stroke();
    ctx.fillText(compact(v), cx0 - 12, gy);
  }
  ctx.textAlign = 'center';
  for (let i = 0; i <= 6; i += 1) {
    const j = Math.round(((n - 1) * i) / 6);
    ctx.fillText(times[j] || '', xs(j), cy1 + 24);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(cx0, ys(0));
  ctx.lineTo(cx1, ys(0));
  ctx.stroke();
  ctx.setLineDash([]);

  // every strategy line (All / Selected modes)
  if (view.lines.length) {
    const cls = classify(view.lines, k, S.hl, S.mode);
    const trace = (arr) => {
      ctx.beginPath();
      const ST = view.lines.length > 20 ? 3 : 1;
      for (let j = 0; j <= k; j += ST) { if (j) ctx.lineTo(xs(j), ys(arr[j])); else ctx.moveTo(xs(j), ys(arr[j])); }
      if (fr > 0) ctx.lineTo(xs(pcl), ys(val(arr)));
      ctx.stroke();
    };
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.5;
    view.lines.forEach((l) => {
      if (cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si)) { ctx.strokeStyle = '#475569'; ctx.lineWidth = 1.4; trace(l.v); }
    });
    ctx.globalAlpha = 0.9;
    view.lines.forEach((l) => {
      if (cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si)) return;
      ctx.strokeStyle = cls.on ? (cls.top.has(l.si) ? GR : RD) : colorFor(l.si);
      ctx.lineWidth = cls.on ? 2.6 : 2;
      trace(l.v);
    });
    ctx.globalAlpha = 1;
  }

  // combined portfolio line (green above zero, red below)
  if (dpts.length > 1) {
    const zy = ys(0);
    const frac = Math.max(0, Math.min(1, (zy - cy0) / ((cy1 - cy0) || 1)));
    const lineG = ctx.createLinearGradient(0, cy0, 0, cy1);
    lineG.addColorStop(0, GR);
    lineG.addColorStop(frac, GR);
    lineG.addColorStop(frac, RD);
    lineG.addColorStop(1, RD);
    const areaG = ctx.createLinearGradient(0, cy0, 0, cy1);
    areaG.addColorStop(0, 'rgba(52,211,153,0.24)');
    areaG.addColorStop(frac, 'rgba(52,211,153,0.03)');
    areaG.addColorStop(frac, 'rgba(251,113,133,0.03)');
    areaG.addColorStop(1, 'rgba(251,113,133,0.24)');
    ctx.beginPath();
    ctx.moveTo(xs(dpts[0].j), zy);
    dpts.forEach((q) => ctx.lineTo(xs(q.j), ys(q.v)));
    ctx.lineTo(xs(dpts[dpts.length - 1].j), zy);
    ctx.closePath();
    ctx.fillStyle = areaG;
    ctx.fill();
    ctx.save();
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = lineG;
    ctx.beginPath();
    dpts.forEach((q, i) => { if (i) ctx.lineTo(xs(q.j), ys(q.v)); else ctx.moveTo(xs(q.j), ys(q.v)); });
    ctx.stroke();
    ctx.restore();
  }

  // order markers: entry (blue) and exit (green / red) dots with a pulse ring
  (S.markers || []).forEach((e) => {
    if (e.at > pcl) return;
    const ex = xs(e.at);
    const ey = ys(view.comb[e.at] || 0);
    const col = e.kind === 'ENTRY' ? IND : e.pnl >= 0 ? GR : RD;
    const age = (pcl - e.at) * S.secPerIdx;
    if (age >= 0 && age < 1) {
      ctx.strokeStyle = col;
      ctx.globalAlpha = 1 - age;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(ex, ey, 10 + age * 32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = col;
    ctx.strokeStyle = '#0b1220';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(ex, ey, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });

  // head dot
  {
    const hx = xs(pcl);
    const hy = ys(curV);
    const pulse = (Math.sin(clock * 4) + 1) / 2;
    ctx.strokeStyle = curV >= 0 ? GR : RD;
    ctx.globalAlpha = 0.45 * (1 - pulse);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(hx, hy, 13 + pulse * 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hx, hy, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  // comment banner
  const evs = S.evs || [];
  const shownEv = evs.filter((e) => e.at <= pcl + 1e-9);
  const last = shownEv.length ? shownEv[shownEv.length - 1] : null;
  const prev = shownEv.length > 1 ? shownEv[shownEv.length - 2] : null;
  const ageOf = (e) => (e.t0 !== undefined ? clock - e.t0 : (pcl - e.at) * S.secPerIdx);
  const bgrad = ctx.createLinearGradient(0, bannerY, 0, bannerY + bannerH);
  bgrad.addColorStop(0, 'rgba(255,255,255,0.09)');
  bgrad.addColorStop(1, 'rgba(255,255,255,0.04)');
  ctx.fillStyle = bgrad;
  rr(ctx, P, bannerY, Wd - 2 * P, bannerH, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const showCap = !!(S.caps && last);
  const accent = showCap ? (last.tone === 'up' ? GR : last.tone === 'down' ? RD : IND) : '#475569';
  ctx.fillStyle = accent;
  rr(ctx, P, bannerY, 10, bannerH, 5);
  ctx.fill();
  ctx.textAlign = 'left';
  const tx = P + 34;
  const nx = tx + 130;
  const fs = wide ? 28 : square ? 26 : 30;
  const lh = Math.round(fs * 1.32);
  const maxLines = Math.max(1, Math.floor((bannerH - 90) / lh) + 1);
  const hasBW = S.mode !== 'port' && view.lines.length > 1;
  if (showCap) {
    const kk = Math.min(1, Math.max(0, ageOf(last)) / 0.35);
    ctx.globalAlpha = kk;
    ctx.fillStyle = accent;
    ctx.font = vmono(30, 700);
    ctx.fillText(times[Math.round(last.at)] || '', tx, bannerY + 36);
    ctx.font = vfont(16, 800);
    ctx.fillText('PORTFOLIO ALERT', tx, bannerY + 68);
    ctx.fillStyle = '#f1f5f9';
    ctx.font = vfont(fs, 600);
    wrapText(ctx, last.text, Wd - P - 28 - nx, maxLines).forEach((ln, i) => ctx.fillText(ln, nx + (1 - kk) * 28, bannerY + 36 + i * lh));
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(26, 500);
    ctx.fillText(S.caps ? 'Waiting for the first big move...' : 'Portfolio minute-by-minute replay', tx, bannerY + (hasBW ? bannerH / 2 - 14 : bannerH / 2));
  }
  if (hasBW) {
    const cur = view.lines.map((l) => ({ si: l.si, v: val(l.v) })).sort((a, b) => b.v - a.v);
    const b = cur[0];
    const w = cur[cur.length - 1];
    const half = (Wd - 2 * P) / 2 - 60;
    ctx.font = vfont(20, 600);
    ctx.fillStyle = GR;
    ctx.fillText(fitText(ctx, 'Best now: ' + String(S.nm(b.si)) + '  ' + inr(b.v), half), tx, bannerY + bannerH - 22);
    ctx.fillStyle = RD;
    ctx.fillText(fitText(ctx, 'Worst now: ' + String(S.nm(w.si)) + '  ' + inr(w.v), half), tx + half + 30, bannerY + bannerH - 22);
  } else if (showCap && prev) {
    ctx.fillStyle = '#64748b';
    ctx.font = vfont(18, 500);
    ctx.fillText(fitText(ctx, (times[Math.round(prev.at)] || '') + '   ' + prev.text, Wd - 2 * P - 68), tx, bannerY + bannerH - 22);
  }

  // soft glow flash on the screen edges when a comment appears
  if (showCap && introT < 0 && outroT < 0) {
    const gAge = ageOf(last);
    if (gAge >= 0 && gAge < 0.9) {
      const gc = last.tone === 'down' ? '251,113,133' : last.tone === 'up' ? '52,211,153' : '99,102,241';
      const ga = 0.28 * (1 - gAge / 0.9);
      const gr = ctx.createRadialGradient(Wd / 2, Hd / 2, Math.min(Wd, Hd) * 0.35, Wd / 2, Hd / 2, Math.max(Wd, Hd) * 0.75);
      gr.addColorStop(0, 'rgba(' + gc + ',0)');
      gr.addColorStop(1, 'rgba(' + gc + ',' + ga + ')');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, Wd, Hd);
    }
  }

  // intro card
  if (introT >= 0) {
    const fade = introT < 0.72 ? 1 : Math.max(0, 1 - (introT - 0.72) / 0.28);
    const pop = Math.min(1, introT * 3);
    const sc = 0.9 + 0.1 * (1 - Math.pow(1 - pop, 3));
    ctx.globalAlpha = fade;
    ctx.fillStyle = '#060b17';
    ctx.fillRect(0, 0, Wd, Hd);
    glowBlob(ctx, Wd / 2, Hd / 2 - 120, Math.max(Wd, Hd) * 0.5, '99,102,241', 0.2);
    glowBlob(ctx, Wd / 2, Hd / 2 + 200, Math.max(Wd, Hd) * 0.4, '16,185,129', 0.12);
    ctx.save();
    ctx.translate(Wd / 2, Hd / 2);
    ctx.scale(sc, sc);
    const lg2 = ctx.createLinearGradient(-60, -300, 60, -180);
    lg2.addColorStop(0, '#34d399');
    lg2.addColorStop(1, '#6366f1');
    ctx.fillStyle = lg2;
    rr(ctx, -60, -300, 120, 120, 30);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = vfont(80, 800);
    if (!drawLogo(ctx, -60, -300, 120, 30)) ctx.fillText('A', 0, -238);
    ctx.font = vfont(84, 800);
    ctx.fillText(WM_NAME, 0, -110);
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(34, 500);
    ctx.fillText('Backtest Portfolio Day Replay', 0, -40);
    const lw = 360 * Math.min(1, introT * 2.2);
    const lgr = ctx.createLinearGradient(-lw / 2, 0, lw / 2, 0);
    lgr.addColorStop(0, '#34d399');
    lgr.addColorStop(1, '#6366f1');
    ctx.fillStyle = lgr;
    ctx.fillRect(-lw / 2, 2, lw, 4);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = vfont(52, 700);
    ctx.fillText(S.day + ' (' + S.dow + ')', 0, 66);
    ctx.fillStyle = '#64748b';
    ctx.font = vfont(26, 500);
    ctx.fillText(S.modeLabel + ' | minute-by-minute MTM | before charges', 0, 124, Wd - 120);
    ctx.fillStyle = '#ffffff';
    ctx.font = vfont(68, 800);
    ctx.fillText('Profit or Loss?', 0, 224);
    ctx.fillStyle = '#34d399';
    ctx.font = vfont(34, 700);
    ctx.fillText('Watch till the end', 0, 292);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // outro card
  if (outroT >= 0) {
    const a = Math.min(1, outroT * 4);
    ctx.globalAlpha = a * 0.94;
    ctx.fillStyle = '#060b17';
    ctx.fillRect(0, 0, Wd, Hd);
    glowBlob(ctx, Wd / 2, Hd / 2 - 40, Math.max(Wd, Hd) * 0.45, curV >= 0 ? '16,185,129' : '244,63,94', 0.16);
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(36, 600);
    ctx.fillText('Day closed  |  ' + S.day + ' (' + S.dow + ')', Wd / 2, Hd / 2 - 150, Wd - 80);
    ctx.fillStyle = sgn(curV);
    ctx.font = vfont(wide ? 150 : 128, 800);
    ctx.fillText(inr(curV), Wd / 2, Hd / 2 - 40, Wd - 80);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = vfont(wide ? 32 : 26, 500);
    ctx.fillText('Peak ' + inr(pk) + '    Low ' + inr(lo) + '    Max DD ' + inr(dd), Wd / 2, Hd / 2 + 70, Wd - 80);
    ctx.fillStyle = '#64748b';
    ctx.font = vfont(26, 500);
    ctx.fillText('Final portfolio P&L before charges  |  ' + S.modeLabel, Wd / 2, Hd / 2 + 125, Wd - 80);
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(24, 500);
    ctx.fillText(S.trs.length + ' legs traded  |  Booked ' + inr(booked) + (S.mode !== 'port' ? '  |  ' + S.greenN + ' strategies in profit, ' + S.redN + ' in loss' : ''), Wd / 2, Hd / 2 + 168, Wd - 80);
    ctx.fillStyle = '#ffffff';
    ctx.font = vfont(52, 800);
    ctx.fillText(WM_NAME, Wd / 2, Hd / 2 + 240);
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(28, 500);
    ctx.fillText(WM_SITE, Wd / 2, Hd / 2 + 292);
    ctx.fillStyle = sgn(curV);
    ctx.font = vfont(34, 700);
    ctx.fillText('See you tomorrow!', Wd / 2, Hd / 2 + 350);
    ctx.fillStyle = '#ffffff';
    ctx.font = vfont(30, 700);
    ctx.fillText('Replay your own strategy: ' + WM_SITE, Wd / 2, Hd / 2 + 405, Wd - 80);
    ctx.globalAlpha = 1;
  }

  // watermark + footer
  ctx.save();
  ctx.translate(Wd / 2, Hd / 2);
  ctx.rotate(-0.35);
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  ctx.font = vfont(170, 800);
  ctx.textAlign = 'center';
  ctx.fillText(WM_NAME, 0, 0);
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = vfont(18, 500);
  ctx.fillText(wide ? 'Backtest result, not live trading. Not investment advice. MTM before charges.' : 'Backtest | Not advice', P, Hd - 36);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = vfont(26, 800);
  ctx.fillText(WM_NAME + '  |  ' + WM_SITE, Wd - P, Hd - 36);
  ctx.globalAlpha = 1;
};

// phase: 'intro' | 'play' | 'outro'
export const drawVideoFrame = (ctx, Wd, Hd, S) => {
  if (S.phase === 'intro') { drawBase(ctx, Wd, Hd, S, 0, -1, S.introT === undefined ? 0 : S.introT); return; }
  if (S.phase === 'outro') { drawBase(ctx, Wd, Hd, S, S.view.comb.length - 1, S.outroT === undefined ? 1 : S.outroT, -1); return; }
  drawBase(ctx, Wd, Hd, S, S.p, -1, -1);
};

const recordVideo = (o) => new Promise((resolve, reject) => {
  const mime = typeof pickMime === 'function' ? pickMime() : '';
  if (!mime || typeof MediaRecorder === 'undefined') { reject(new Error('This browser cannot record video. Use Chrome or Edge on a computer.')); return; }
  const dim = SIZES[o.aspect] || SIZES['16:9'];
  const Q = (QUALITY && (QUALITY[o.quality] || QUALITY['1080p'])) || { s: 1, br: 14000000 };
  const qs = Q.s || 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(dim.w * qs);
  canvas.height = Math.round(dim.h * qs);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(qs, 0, 0, qs, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const view = viewOf(o.m, o.mode, o.sel);
  const n = view.comb.length;
  if (n < 2) { reject(new Error('Nothing to record for this selection.')); return; }
  const rg = rangeOf(view.lines, view.comb);
  const ev = buildEvents(o.m.times, view.comb, videoCount(o.seconds)).map((e) => ({ ...e }));
  const fin = o.m.lines.map((l) => l.v[n - 1] || 0);
  const base = {
    markers: o.markers || [], trs: o.trs || [], evs: ev, caps: !!o.caps,
    day: o.day, dow: dowOf(o.day), modeLabel: o.modeLabel, times: o.m.times, view,
    lo: rg.lo, hi: rg.hi, hl: o.hl, mode: o.mode, nm: o.nm,
    greenN: fin.filter((v) => v > 0).length, redN: fin.filter((v) => v < 0).length,
    secPerIdx: o.seconds / Math.max(1, n - 1), clock: 0,
  };

  const wantFx = o.sound === 'soft';
  let actx = null;
  let dest = null;
  let music = null;
  if (o.sound !== 'none') {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      actx = new AC();
      try { if (actx.resume) actx.resume(); } catch (e) { /* ignore */ }
      dest = actx.createMediaStreamDestination();
      if (wantFx) music = startMusic(actx, dest, 0.028);
    } catch (e) { actx = null; dest = null; music = null; }
  }
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try { if (music) music.stop(); } catch (e) { /* ignore */ }
    if (actx) setTimeout(() => { try { actx.close(); } catch (e) { /* ignore */ } }, 2000);
  };

  const stream = canvas.captureStream(__csArg(o.fps));
    const __tick = __mkTicker(o.fps, stream);
  if (dest) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  let rec;
  try {
    const opts = { mimeType: mime, videoBitsPerSecond: Math.round(Q.br * (o.fps >= 60 ? 1.35 : 1)) };
    if (dest) opts.audioBitsPerSecond = 160000;
    rec = new MediaRecorder(stream, opts);
  } catch (e) { cleanup(); reject(e); return; }
  const chunks = [];
  let cancelled = false;
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onerror = (e) => { cleanup(); reject((e && e.error) || new Error('Recorder error')); };
  rec.onstop = async () => {
    cleanup();
    if (cancelled) { reject(new Error('Cancelled')); return; }
    const type = mime.split(';')[0];
    // PATCH_SEEKABLE_V1
    let blob = new Blob(chunks, { type });
    if (type.indexOf('webm') >= 0) {
      try {
        const mod = await import('webm-duration-fix');
        const fixFn = mod.default || mod.fixWebmDuration || mod;
        const fixed = await fixFn(blob);
        if (fixed && fixed.size) blob = fixed;
      } catch (e) { /* keep original blob if the fix fails */ }
    }
    const ext = type.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
    const name = 'AlgoSay_portfolio_' + o.day + '_' + o.aspect.replace(':', 'x') + '_' + o.quality + '.' + ext;
    resolve({ url: URL.createObjectURL(blob), name, file: new File([blob], name, { type }) });
  };
  // PATCH_TAIL_V2: flush encoder, stop tracks only after the recorder has finished
  const stopAll = () => {
    try { if (rec.state !== 'inactive') { try { rec.requestData(); } catch (e) { /* ignore */ } rec.stop(); } } catch (e) { /* ignore */ }
    setTimeout(() => { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ } }, 3000);
  };

  const playMs = o.seconds * 1000;
  const total = INTRO + playMs + OUTRO;
  const finalV = view.comb[n - 1] || 0;
  let last = 0;
  let clock = 0;
  // PATCH_PERF_V1
  let lastDraw = 0;
  let introEl = 0;
  let pv = 0;
  let outroEl = 0;
  let lastPct = -1;
  let evI = 0;
  let outroFired = false;
  // PATCH_VIDEO_TAIL_V1
  let tailEl = 0;
  const TAIL = 900;
  const frame = (now) => {
    if (lastDraw && now - lastDraw < 1000 / (o.fps || 30) - 3) { __tick(frame); return; }
    lastDraw = now;
    if (!last) last = now;
    const dt = Math.min(1000, now - last);
    last = now;
    clock += dt;
    base.clock = clock / 1000;
    if (o.shouldStop && o.shouldStop()) { cancelled = true; stopAll(); return; }
    try {
      if (introEl < INTRO) {
        introEl += dt;
        drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'intro', introT: Math.min(1, introEl / INTRO) });
      } else if (pv < playMs) {
        pv = Math.min(playMs, pv + dt);
        const p = (pv / playMs) * (n - 1);
        while (evI < ev.length && ev[evI].at <= p + 1e-9) {
          ev[evI].t0 = base.clock;
          if (actx && dest && wantFx) playSfx(actx, dest, 'EXIT', ev[evI].tone === 'down' ? -1 : 1);
          evI += 1;
        }
        drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'play', p });
      } else {
        outroEl += dt;
        if (!outroFired) { outroFired = true; if (actx && dest && wantFx) playSfx(actx, dest, 'EXIT', finalV); }
        drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'outro', outroT: Math.min(1, outroEl / OUTRO) });
      }
    } catch (err) { cancelled = true; stopAll(); cleanup(); reject(err); return; }
    const pct = Math.min(99, Math.round(((introEl + pv + outroEl) / total) * 100));
    if (pct !== lastPct) {
      lastPct = pct;
      if ((pct % 5 === 0 || pct >= 99) && o.onProgress) o.onProgress(pct);
    }
    if (outroEl >= OUTRO) {
      tailEl += dt;
      if (tailEl >= TAIL) {
        try { rec.requestData(); } catch (e) { /* ignore */ }
        setTimeout(stopAll, 200);
        return;
      }
    }
    __tick(frame);
  };
  drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'intro', introT: 0 });
  rec.start(250);
  __tick(frame);
});

// ---------- component ----------
export default function PortfolioReplay({ A, defaultOpen }) {
  const dates = useMemo(() => Array.from(new Set(Object.keys(A.mtmDay || {}).concat(Object.keys(A.estDay || {})))).sort(), [A]);
  const [studio, setStudio] = useState(!!defaultOpen);
  const [day, setDay] = useState('');
  const [mode, setMode] = useState('port');
  const [hl, setHl] = useState('extremes');
  const [sel, setSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [seconds, setSeconds] = useState(60);
  const [aspect, setAspect] = useState('16:9');
  const [quality, setQuality] = useState('1080p');
  const [fps, setFps] = useState(30);
  const [sound, setSound] = useState('soft');
  const [caps, setCaps] = useState(true);
  const [showMk, setShowMk] = useState(true);
  const [showTL, setShowTL] = useState(true);
  const [showExp, setShowExp] = useState(true);
  const [tab, setTab] = useState('min');
  const [chartOnly, setChartOnly] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceName, setVoiceName] = useState('');
  const [voices, setVoices] = useState([]);
  const [copied, setCopied] = useState(false);
  const [capEdit, setCapEdit] = useState({ day: '', text: '' });
  const [exp, setExp] = useState({ busy: false, pct: 0, url: '', name: '', err: '', file: null });
  const stopRef = useRef(false);
  const spokenRef = useRef(-1);
  const actions = useRef({});

  const d = dates.includes(day) ? day : (dates[0] || '');
  const m = useMemo(() => ((A.mtmDay && A.mtmDay[d]) || (A.estDay && A.estDay[d]) || null), [A, d]);
  const n = m ? m.times.length : 0;
  const ii = Math.max(0, Math.min(Math.floor(idx), Math.max(0, n - 1)));
  const nm = (si) => (A.strats && A.strats[si] && A.strats[si].name) || ('Strategy ' + (si + 1));
  const view = useMemo(() => viewOf(m, mode, sel), [m, mode, sel]);
  const rg = useMemo(() => rangeOf(view.lines, view.comb), [view]);
  const evs = useMemo(() => (m ? buildEvents(m.times, view.comb, 10) : []), [m, view]);
  const synth = useMemo(() => ({ Trade_Ledger: buildLedger(A), Estimated_Margin: Number(A.capital) || 0 }), [A]);
  const trs = useMemo(() => (m ? dayTrades(A, d, mode, sel, m.times) : []), [A, d, mode, sel, m]);
  const trEvs = useMemo(() => eventsOf(trs), [trs]);
  const modeLabel = mode === 'port' ? 'Portfolio only' : mode === 'sel' ? 'Selected strategies (' + sel.size + ')' : 'All strategies (' + (m ? m.lines.length : 0) + ')';

  useEffect(() => { setIdx(0); setPlaying(false); spokenRef.current = -1; cancelSpeech(); }, [d]);
  useEffect(() => {
    if (!studio || !playing || n < 2) return undefined;
    let raf = 0;
    let last = 0;
    const step = (now) => {
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      setIdx((p) => Math.min(n - 1, p + (dt / (seconds * 1000)) * (n - 1) * speed));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [studio, playing, seconds, speed, n]);
  useEffect(() => { if (playing && n > 0 && idx >= n - 1) setPlaying(false); }, [playing, idx, n]);
  useEffect(() => {
    const load = () => { try { setVoices((window.speechSynthesis.getVoices() || []).filter((v) => /^en/i.test(v.lang)).sort((a, b) => (/IN/i.test(b.lang) ? 1 : 0) - (/IN/i.test(a.lang) ? 1 : 0))); } catch (e) { /* ignore */ } };
    load();
    try { window.speechSynthesis.addEventListener('voiceschanged', load); } catch (e) { /* ignore */ }
    return () => { try { window.speechSynthesis.removeEventListener('voiceschanged', load); } catch (e) { /* ignore */ } };
  }, []);
  useEffect(() => {
    if (!voiceOn || !playing) return;
    const c = capAt(evs, ii);
    if (c && c.at > spokenRef.current) { spokenRef.current = c.at; speak(c.text, voiceName); }
  }, [ii, voiceOn, playing, evs, voiceName]);
  useEffect(() => { if (!voiceOn) cancelSpeech(); }, [voiceOn]);
  useEffect(() => { stopRef.current = false; return () => { stopRef.current = true; cancelSpeech(); }; }, []);
  useEffect(() => () => { if (exp.url) URL.revokeObjectURL(exp.url); }, [exp.url]);
  useEffect(() => {
    if (!studio) return undefined;
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const a = actions.current;
      if (e.key === 'Escape' && !exp.busy && tab === 'min') { setPlaying(false); setStudio(false); return; }
      if (tab !== 'min') return;
      if (e.code === 'Space') { e.preventDefault(); if (a.togglePlay) a.togglePlay(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (a.stepIdx) a.stepIdx(e.shiftKey ? 5 : 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); if (a.stepIdx) a.stepIdx(e.shiftKey ? -5 : -1); }
      else if (e.key === 'f' || e.key === 'F') { if (a.goFull) a.goFull(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [studio, exp.busy, tab]);
  useEffect(() => {
    const h = () => { if (!document.fullscreenElement) setChartOnly(false); };
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  if (!dates.length) {
    return <div className="rounded-xl border border-slate-200 bg-white py-14 px-6 text-center text-[13px] text-slate-500">Replay needs trades with a time. Nothing to replay for this selection.</div>;
  }

  const closeStudio = () => { if (exp.busy) return; setPlaying(false); cancelSpeech(); setStudio(false); };
  const switchTab = (k) => { if (exp.busy) return; setPlaying(false); cancelSpeech(); setTab(k); };
  const togglePlay = () => {
    if (exp.busy) return;
    if (playing) { setPlaying(false); cancelSpeech(); return; }
    if (ii >= n - 1) { setIdx(0); spokenRef.current = -1; }
    setPlaying(true);
  };
  const stepIdx = (dlt) => {
    if (exp.busy) return;
    setPlaying(false);
    cancelSpeech();
    spokenRef.current = -1;
    setIdx((c) => Math.min(Math.max(0, n - 1), Math.max(0, Math.floor(c) + dlt)));
  };
  const toggle = (si) => {
    setSel((p) => { const s = new Set(p); if (s.has(si)) s.delete(si); else s.add(si); return s; });
    setMode('sel');
  };
  const pickSet = (arr) => { setSel(new Set(arr.map((x) => x.si))); setMode('sel'); };
  const goFull = () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    } catch (e) { /* ignore */ }
  };
  const toggleChartOnly = () => {
    if (chartOnly) {
      setChartOnly(false);
      try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) { /* ignore */ }
    } else {
      setChartOnly(true);
      try { const el = document.documentElement; if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {}); } catch (e) { /* ignore */ }
    }
  };
  actions.current = { togglePlay, stepIdx, goFull };

  const makeVideo = async () => {
    if (exp.busy || !m) return;
    setPlaying(false);
    cancelSpeech();
    stopRef.current = false;
    setExp({ busy: true, pct: 0, url: '', name: '', err: '', file: null });
    try {
      const out = await recordVideo({
        m, mode, sel, hl, nm, day: d, modeLabel, aspect, seconds, quality, fps, sound, caps, trs,
        markers: showMk ? trEvs.map((e) => ({ at: e.at, kind: e.kind, pnl: Number(e.t[T_GROSS]) || 0 })) : [],
        onProgress: (pct) => setExp((x) => (x.pct === pct ? x : { ...x, pct })),
        shouldStop: () => stopRef.current,
      });
      setExp({ busy: false, pct: 100, url: out.url, name: out.name, err: '', file: out.file });
    } catch (e) {
      const msg = String((e && e.message) || e);
      setExp({ busy: false, pct: 0, url: '', name: '', err: msg === 'Cancelled' ? '' : msg, file: null });
    }
  };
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

  const caption = d + ' (' + dowOf(d) + ') backtest portfolio day replay, minute by minute (' + modeLabel + '). Profit or loss? Watch till the end.\nBacktest result, not live trading. Not investment advice.\n' + WM_SITE + '\n#AlgoSay #backtest #optionstrading';
  const capValue = capEdit.day === d ? capEdit.text : caption;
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
    try { await navigator.share({ files: [exp.file], title: 'AlgoSay portfolio day replay', text: capValue }); } catch (e) { /* cancelled */ }
  };

  const card = (
    <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
      <div className="text-[16px] font-semibold" style={{ color: NAVY }}>Portfolio Replay Studio</div>
      <p className="mx-auto mt-2 max-w-xl text-[12.5px] leading-relaxed text-slate-500">
        Day replay of the whole portfolio minute by minute (or every strategy, or only the ones you pick), same as the normal Replay Studio. Captions, voice and a downloadable HD video with logo, intro and outro.
      </p>
      <button type="button" onClick={() => setStudio(true)} className="mt-4 px-5 py-2 rounded-full text-[13px] font-semibold text-white cursor-pointer" style={{ background: NAVY }}>Open Replay Studio</button>
      <div className="mt-3 text-[11px] text-slate-400">{dates.length + ' day(s) with replay data'}</div>
    </div>
  );
  if (!studio) return card;
  if (!m) return null;

  const head = (
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0F1B2D] px-5 py-3 text-white">
      <div className="flex flex-wrap items-center gap-3">
        <img src="/image/logo.png" alt="AlgoSay" className="h-9 w-9 rounded-lg object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
        <div>
          <div className="text-[15px] font-semibold leading-tight">AlgoSay Portfolio Replay Studio</div>
          <div className="text-[11px] text-slate-400">{tab === 'min' ? d + '  |  ' + modeLabel : dates.length + ' trading day(s) | all strategies together'}</div>
        </div>
        <div className="flex gap-1 rounded-lg bg-white/10 p-1">
          <button type="button" onClick={() => switchTab('min')} className={'whitespace-pre rounded-md px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer ' + (tab === 'min' ? 'bg-white text-[#0F1B2D]' : 'text-slate-300 hover:text-white')}>{'1  Day replay'}</button>
          <button type="button" onClick={() => switchTab('eq')} className={'whitespace-pre rounded-md px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer ' + (tab === 'eq' ? 'bg-white text-[#0F1B2D]' : 'text-slate-300 hover:text-white')}>{'2  Equity replay'}</button>
        </div>
      </div>
      <button type="button" onClick={closeStudio} disabled={exp.busy} className="rounded-md border border-white/20 px-3.5 py-1.5 text-[12px] font-semibold text-white cursor-pointer hover:bg-white/10 disabled:opacity-50">{'\u2715 Close' + (tab === 'min' ? ' (Esc)' : '')}</button>
    </header>
  );
  if (tab === 'eq') {
    return (
      <div className="fixed inset-0 z-[100] overflow-auto bg-white text-slate-800">
        <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 via-sky-500 to-indigo-500" />
        <div className="mx-auto max-w-[1700px] space-y-3 p-4">
          {head}
          <EquityReplay key="eq" result={synth} />
        </div>
      </div>
    );
  }

  // ---------- day replay view ----------
  const cv = view.comb[ii] || 0;
  let pkS = 0;
  let loS = 0;
  let runS = 0;
  let ddS = 0;
  for (let k = 0; k <= ii; k += 1) {
    const v = view.comb[k] || 0;
    if (v > pkS) pkS = v;
    if (v < loS) loS = v;
    if (v > runS) runS = v;
    if (v - runS < ddS) ddS = v - runS;
  }
  let booked = 0;
  let openCnt = 0;
  let closedCnt = 0;
  trs.forEach((tr) => {
    if (tr.hasX && ii >= tr.xi) { booked += tr.gross; closedCnt += 1; } else if (ii >= tr.ai) openCnt += 1;
  });
  const openPnl = cv - booked;
  const cls = classify(view.lines, ii, hl, mode);
  const estSet = new Set(m.est && m.names ? m.names : []);
  const xs = (k) => PL + (n > 1 ? k / (n - 1) : 0) * (W - PL - PR);
  const ys = (v) => PT + ((rg.hi - v) / (rg.hi - rg.lo)) * (H - PT - PB);
  const mk = (arr) => arr.map((v, k) => (k ? 'L' : 'M') + xs(k).toFixed(1) + ' ' + ys(v).toFixed(1)).join(' ');
  const grey = view.lines.filter((l) => cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si));
  const bold = view.lines.filter((l) => !(cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si)));
  const strokeOf = (si) => (cls.on ? (cls.top.has(si) ? GREEN : RED) : colorFor(si));
  const ticks = [0, 1, 2, 3, 4].map((t) => rg.lo + ((rg.hi - rg.lo) * t) / 4);
  const xt = [0, 1, 2, 3, 4, 5, 6].map((t) => Math.round(((n - 1) * t) / 6));
  const curAll = m.lines.map((l) => ({ si: l.si, v: l.v[ii] || 0 })).sort((a, b) => b.v - a.v);
  const winN = curAll.filter((x) => x.v > 0).length;
  const loseN = curAll.filter((x) => x.v < 0).length;
  const board = mode === 'port' ? [] : (mode === 'sel' ? curAll.filter((x) => sel.has(x.si)) : curAll.slice(0, 5).concat(curAll.length > 10 ? curAll.slice(curAll.length - 5) : []));
  const list = m.lines.map((l) => ({ si: l.si, name: nm(l.si), fin: l.v[n - 1] || 0 })).sort((a, b) => b.fin - a.fin);
  const shown = list.filter((x) => !q || x.name.toLowerCase().includes(q.toLowerCase()));
  const cap = capAt(evs, ii);
  const shownEvs = evs.filter((e) => e.at <= ii);
  const capColor = cap ? (cap.tone === 'up' ? '#10b981' : cap.tone === 'down' ? '#f43f5e' : '#6366f1') : '#cbd5e1';
  const rowsT = trs.filter((r) => r.ai <= ii).slice(-80).reverse();
  const qKeys = QUALITY ? Object.keys(QUALITY) : ['1080p'];
  const done = n > 0 && ii >= n - 1;

  return (
    <div className="fixed inset-0 z-[100] overflow-auto bg-white text-slate-800">
      <style>{'@keyframes rpPulse{0%,100%{opacity:1}50%{opacity:.35}} .rp-pulse{animation:rpPulse 1s infinite}'}</style>
      <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 via-sky-500 to-indigo-500" />
      <div className={'mx-auto space-y-2 p-4 ' + (chartOnly ? 'max-w-[2200px]' : 'max-w-[1600px]')}>
        {head}

        {/* toolbar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <select value={d} disabled={exp.busy} onChange={(e) => setDay(e.target.value)} className={selCls}>
            {dates.map((x) => <option key={x} value={x}>{x + ' (' + dowOf(x) + ')'}</option>)}
          </select>
          <Sep />
          <button type="button" disabled={exp.busy} onClick={togglePlay} className={playing ? chipOn : bt}>{playing ? '\u275A\u275A Pause' : '\u25B6 Play'}</button>
          <button type="button" disabled={exp.busy} onClick={() => { setPlaying(false); setIdx(0); spokenRef.current = -1; cancelSpeech(); }} className={bt}>{'\u21BA Reset'}</button>
          <button type="button" disabled={exp.busy} onClick={() => { setPlaying(false); cancelSpeech(); setIdx(n - 1); }} className={bt}>End {'\u00BB'}</button>
          <Sep />
          {SPEEDS.map((s) => <button key={s} type="button" disabled={exp.busy} onClick={() => setSpeed(s)} className={speed === s ? chipOn : bt}>{s + 'x'}</button>)}
          <Sep />
          <span className="text-[11px] font-semibold text-slate-500">Length</span>
          {[30, 60, 90].map((s) => <button key={'len' + s} type="button" disabled={exp.busy} onClick={() => setSeconds(s)} className={seconds === s ? chipOn : bt}>{s + 's'}</button>)}
          <Sep />
          <button type="button" disabled={exp.busy} onClick={() => setMode('port')} className={mode === 'port' ? chipOn : bt}>Portfolio only</button>
          <button type="button" disabled={exp.busy} onClick={() => setMode('all')} className={mode === 'all' ? chipOn : bt}>{'All strategies (' + m.lines.length + ')'}</button>
          <button type="button" disabled={exp.busy} onClick={() => setMode('sel')} className={mode === 'sel' ? chipOn : bt}>{'Selected (' + sel.size + ')'}</button>
          {mode === 'all' ? (
            <button type="button" disabled={exp.busy} onClick={() => setHl(hl === 'extremes' ? 'colors' : 'extremes')} className={bt}>{hl === 'extremes' ? 'Top/Bottom highlight' : 'Colour per strategy'}</button>
          ) : null}
          <Sep />
          <button type="button" disabled={exp.busy} onClick={toggleChartOnly} className={chartOnly ? chipOn : bt}>{chartOnly ? 'Exit chart view' : 'Chart only (full)'}</button>
          <button type="button" onClick={goFull} className={bt}>Fullscreen</button>
          <div className="ml-auto flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1">
            <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">{exp.busy ? 'Recording' : done ? 'Day closed' : playing ? 'Playing' : 'Paused'}</span>
            <span className="font-mono text-[12.5px] font-semibold tabular-nums text-slate-800">{m.times[ii]}</span>
          </div>
        </div>
        {!chartOnly ? <p className="text-[9.5px] text-slate-400">Keys: Space play/pause | Left/Right step 1 min (Shift = 5) | F fullscreen</p> : null}

        {m.est && !chartOnly ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
            {'Minute MTM was not saved for ' + (m.names ? m.names.length : 0) + ' strategy(ies) on this day. Their dotted lines are estimated from closed trades (realised only, before charges).'}
          </div>
        ) : null}

        {/* stat tiles */}
        {!chartOnly ? (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
            <Tile label="Portfolio P&L now" value={inr(cv)} cls={tone(cv)} />
            <Tile label="Booked P&L" value={inr(booked)} cls={tone(booked)} />
            <Tile label="Open P&L" value={inr(openPnl)} cls={tone(openPnl)} />
            <Tile label="Legs open / closed" value={openCnt + ' / ' + closedCnt} cls="text-slate-700" />
            <Tile label="Peak so far" value={inr(pkS)} cls={tone(pkS)} />
            <Tile label="Low so far" value={inr(loS)} cls={tone(loS)} />
            <Tile label="Max drawdown" value={inr(ddS)} cls={tone(ddS)} />
            <Tile label="Strategies profit / loss" value={winN + ' / ' + loseN} cls="text-slate-700" />
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
            <Tile label="Portfolio P&L now" value={inr(cv)} cls={tone(cv)} />
            <Tile label="Booked P&L" value={inr(booked)} cls={tone(booked)} />
            <Tile label="Open P&L" value={inr(openPnl)} cls={tone(openPnl)} />
            <Tile label="Peak so far" value={inr(pkS)} cls={tone(pkS)} />
            <Tile label="Low so far" value={inr(loS)} cls={tone(loS)} />
          </div>
        )}

        <div className={'grid gap-3 ' + (chartOnly ? '' : 'lg:grid-cols-[1fr_320px]')}>
          <div className="min-w-0">
            {/* live narration */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5" style={{ borderLeft: '4px solid ' + capColor }}>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-500">{cap ? m.times[cap.at] : m.times[ii]}</span>
              <p className="min-w-0 flex-1 break-words text-[11.5px] font-medium text-slate-800">{cap ? cap.text : 'Press Play - live comments will appear here.'}</p>
              <button type="button" onClick={() => setVoiceOn((v) => !v)} className={voiceOn ? chipOn : bt}>{voiceOn ? 'Voice ON' : 'Voice OFF'}</button>
              <select className={selCls + ' max-w-[200px]'} value={voiceName} onChange={(e) => setVoiceName(e.target.value)} title="Choose the voice (Indian voices first)">
                <option value="">Auto (Indian English)</option>
                {voices.map((v) => <option key={v.name + v.lang} value={v.name}>{v.name + ' (' + v.lang + ')'}</option>)}
              </select>
            </div>
            {voiceOn && !voices.length ? <p className="mt-1 text-[10px] text-amber-600">No English voice found in this browser. Try Microsoft Edge.</p> : null}

            {/* chart */}
            <div className="relative mt-2 w-full rounded-lg border border-slate-200 bg-slate-50/40 p-2">
              {caps && cap ? (
                <div className="pointer-events-none absolute bottom-10 left-1/2 z-10 max-w-[92%] -translate-x-1/2 rounded-lg bg-slate-900/85 px-4 py-2 text-center text-[14px] font-semibold text-white shadow-lg">{cap.text}</div>
              ) : null}
              {mode === 'sel' && !sel.size ? (
                <div className="py-24 text-center text-[12px] text-slate-500">Tick strategies on the right to replay only those.</div>
              ) : (
                <svg viewBox={'0 0 ' + W + ' ' + H} className="w-full h-auto" role="img" aria-label="Portfolio day replay chart">
                  <defs><clipPath id="pr-clip"><rect x={PL} y={0} width={Math.max(0, xs(ii) - PL)} height={H} /></clipPath></defs>
                  {ticks.map((t, k) => (
                    <g key={k}>
                      <line x1={PL} x2={W - PR} y1={ys(t)} y2={ys(t)} stroke="#E2E8F0" strokeWidth="1" strokeDasharray="3 3" />
                      <text x={PL - 6} y={ys(t) + 3} textAnchor="end" fontSize="11" fill="#64748B">{inr(t)}</text>
                    </g>
                  ))}
                  <line x1={PL} x2={W - PR} y1={ys(0)} y2={ys(0)} stroke="#94A3B8" strokeWidth="1.2" />
                  {xt.map((k) => <text key={k} x={xs(k)} y={H - 8} textAnchor="middle" fontSize="11" fill="#64748B">{m.times[k]}</text>)}
                  <g clipPath="url(#pr-clip)">
                    {grey.map((l) => <path key={l.si} d={mk(l.v)} fill="none" stroke={GREY} strokeWidth="0.8" opacity="0.7" strokeDasharray={estSet.has(nm(l.si)) ? '3 3' : null} />)}
                    {bold.map((l) => <path key={l.si} d={mk(l.v)} fill="none" stroke={strokeOf(l.si)} strokeWidth={cls.on ? 1.8 : 1.2} strokeDasharray={estSet.has(nm(l.si)) ? '3 3' : null} />)}
                    <path d={mk(view.comb)} fill="none" stroke={cv >= 0 ? '#10b981' : '#f43f5e'} strokeWidth="2.6" />
                    {showMk && trEvs.length <= 700 ? trEvs.map((e, k) => (e.kind === 'ENTRY'
                      ? <path key={k} d={'M' + xs(e.at).toFixed(1) + ' ' + (ys(view.comb[e.at] || 0) - 6).toFixed(1) + ' l-4.5 9 h9 z'} fill="#6366f1" opacity="0.9" />
                      : <circle key={k} cx={xs(e.at)} cy={ys(view.comb[e.at] || 0)} r="3.4" fill={(Number(e.t[T_GROSS]) || 0) >= 0 ? '#10b981' : '#f43f5e'} stroke="#fff" strokeWidth="0.8" />)) : null}
                  </g>
                  <line x1={xs(ii)} x2={xs(ii)} y1={PT} y2={H - PB} stroke={NAVY} strokeWidth="1" opacity="0.3" />
                  <circle cx={xs(ii)} cy={ys(cv)} r="4.5" fill={cv >= 0 ? '#10b981' : '#f43f5e'} stroke="#fff" strokeWidth="1.5" />
                </svg>
              )}
            </div>
            {!chartOnly ? <p className="mt-1 text-[9.5px] text-slate-400">Blue triangle = order placed, green / red dot = order closed in profit / loss.</p> : null}
            <input type="range" min="0" max={Math.max(0, n - 1)} value={ii} disabled={exp.busy} onChange={(e) => { setPlaying(false); cancelSpeech(); spokenRef.current = -1; setIdx(Number(e.target.value)); }} className="mt-2 w-full accent-indigo-500" />
            <div className="flex justify-between text-[10px] text-slate-400"><span>{m.times[0]}</span><span>{m.times[n - 1]}</span></div>

            {/* key moments */}
            {!chartOnly ? (
              <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/40 p-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="text-[10.5px] font-semibold text-slate-500">Key moments (click to jump)</p>
                  <button type="button" onClick={() => setShowTL((v) => !v)} className={bt}>{showTL ? 'Hide timeline' : 'Show timeline'}</button>
                </div>
                {showTL ? (shownEvs.length === 0 ? (
                  <p className="text-[11px] text-slate-400">Press Play - moments appear here as they happen.</p>
                ) : (
                  <div className="flex max-h-[150px] flex-col gap-0.5 overflow-auto">
                    {shownEvs.map((e, i) => (
                      <button key={e.at + '-' + i} type="button" onClick={() => { setPlaying(false); cancelSpeech(); spokenRef.current = -1; setIdx(e.at); }} className="flex items-start gap-2 rounded px-1.5 py-0.5 text-left text-[11px] text-slate-800 hover:bg-slate-100">
                        <span className="font-mono tabular-nums text-slate-500">{m.times[e.at]}</span>
                        <span className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: e.tone === 'up' ? '#10b981' : e.tone === 'down' ? '#f43f5e' : '#6366f1' }} />
                        <span className="min-w-0 flex-1">{e.text}</span>
                      </button>
                    ))}
                  </div>
                )) : null}
              </div>
            ) : null}

            {/* video export */}
            {!chartOnly ? (
              <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/40 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10.5px] font-semibold text-slate-500">Export HD video (AlgoSay watermark) - YouTube / X / Instagram / WhatsApp</p>
                  <button type="button" onClick={() => setShowExp((v) => !v)} className={bt}>{showExp ? 'Hide export' : 'Show export'}</button>
                </div>
                {showExp ? (
                  <>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <select className={selCls} value={aspect} disabled={exp.busy} onChange={(e) => setAspect(e.target.value)}>
                        <option value="16:9">16:9 - landscape (YouTube / X)</option>
                        <option value="9:16">9:16 - portrait (Reels / Shorts)</option>
                        <option value="1:1">1:1 - square (Instagram / X)</option>
                      </select>
                      <select className={selCls} value={quality} disabled={exp.busy} onChange={(e) => setQuality(e.target.value)}>
                        {qKeys.map((k) => <option key={k} value={k}>{k === '1080p' ? 'Full HD 1080p' : k === '1440p' ? '2K 1440p (sharper)' : k === '2160p' ? '4K 2160p (ultra sharp, heavy)' : k}</option>)}
                      </select>
                      <select className={selCls} value={seconds} disabled={exp.busy} onChange={(e) => setSeconds(Number(e.target.value))}>
                        {SECS.map((s) => <option key={s} value={s}>{s + ' sec (up to ' + videoCount(s) + ' comments)'}</option>)}
                      </select>
                      <select className={selCls} value={fps} disabled={exp.busy} onChange={(e) => setFps(Number(e.target.value))}>
                        <option value={24}>24 fps</option>
                        <option value={30}>30 fps (standard)</option>
                        <option value={60}>60 fps (extra smooth)</option>
                      </select>
                      <select className={selCls} value={sound} disabled={exp.busy} onChange={(e) => setSound(e.target.value)}>
                        <option value="none">No sound (silent video)</option>
                        <option value="soft">Soft music + effects</option>
                      </select>
                      <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer"><input type="checkbox" checked={caps} onChange={(e) => setCaps(e.target.checked)} />Captions</label>
                      <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer"><input type="checkbox" checked={showMk} onChange={(e) => setShowMk(e.target.checked)} />Entry / exit markers</label>
                      {!exp.busy ? (
                        <button type="button" onClick={makeVideo} disabled={mode === 'sel' && !sel.size} className={bt}>Record video</button>
                      ) : (
                        <>
                          <button type="button" className={chipOn} disabled>{'Recording ' + exp.pct + '%'}</button>
                          <button type="button" onClick={() => { stopRef.current = true; }} className={bt}>Cancel</button>
                        </>
                      )}
                      <button type="button" onClick={copyCaption} className={bt}>{copied ? 'Caption copied' : 'Copy caption'}</button>
                      {exp.file && !exp.busy ? <button type="button" onClick={saveVideo} className={chipOn}>{'Download ' + exp.name}</button> : null}
                      {canShare && !exp.busy ? <button type="button" onClick={shareVideo} className={bt}>Share</button> : null}
                    </div>
                    <p className="mt-1 text-[9.5px] text-slate-400">Keep this tab in front while recording. If you switch tabs, the video will freeze. 1440p / 4K need a good PC: if it lags, use 1080p.</p>
                    {exp.err ? <p className="mt-1 text-[11px] text-rose-600">{exp.err}</p> : null}
                    <textarea value={capValue} onChange={(e) => setCapEdit({ day: d, text: e.target.value })} rows={3} className="mt-1.5 w-full rounded-md border border-slate-200 bg-white p-2 text-[11px] text-slate-700" />
                  </>
                ) : null}
              </div>
            ) : null}

            {!chartOnly && done ? (
              <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11.5px] text-slate-700">
                {'Day closed at ' + m.times[n - 1] + '. Final portfolio P&L: '}
                <span className={'font-semibold ' + tone(cv)}>{inr(cv)}</span>
                {' (before charges) | Peak ' + inr(pkS) + ' | Low ' + inr(loS) + ' | See you tomorrow!'}
              </div>
            ) : null}

            {/* trades table */}
            {!chartOnly ? (
              <div className="mt-2 max-h-[260px] overflow-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-50 text-[9.5px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-2 py-1.5">Time</th>
                      <th className="px-2 py-1.5">Strategy</th>
                      <th className="px-2 py-1.5">Symbol</th>
                      <th className="px-2 py-1.5 text-right">Entry</th>
                      <th className="px-2 py-1.5 text-right">Exit</th>
                      <th className="px-2 py-1.5 text-right">PnL</th>
                      <th className="px-2 py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rowsT.length === 0 ? (
                      <tr><td colSpan={7} className="px-2 py-3 text-center text-slate-400">{trs.length ? 'No orders placed yet. Press Play.' : 'No trades matched this day.'}</td></tr>
                    ) : null}
                    {rowsT.map((r, k) => {
                      const closed = r.hasX && ii >= r.xi;
                      return (
                        <tr key={k} className="border-t border-slate-100 hover:bg-slate-50/60">
                          <td className="px-2 py-1 tabular-nums">{m.times[r.ai]}</td>
                          <td className="max-w-[200px] truncate px-2 py-1" title={nm(r.si)}>{nm(r.si)}</td>
                          <td className="px-2 py-1">{String(r.t[T_TICK] || '')}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{fx(r.t[T_EP])}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{closed ? fx(r.t[T_XP]) : '-'}</td>
                          <td className={'px-2 py-1 text-right font-semibold tabular-nums ' + (closed ? tone(r.gross) : 'text-slate-400')}>{closed ? inr(r.gross) : '-'}</td>
                          <td className="px-2 py-1">
                            {closed ? <span className="text-slate-600">{'CLOSED ' + m.times[r.xi] + (r.t[T_REASON] ? ' | ' + String(r.t[T_REASON]) : '')}</span> : <span className="rp-pulse font-semibold text-indigo-500">OPEN</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>

          <div className={chartOnly ? 'hidden' : 'space-y-3'}>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[12px] font-semibold mb-1" style={{ color: NAVY }}>Right now</div>
              <div className="text-[11px] text-slate-600">{'Strategies in profit: '}<b style={{ color: GREEN }}>{winN}</b>{'   in loss: '}<b style={{ color: RED }}>{loseN}</b>{'   of ' + m.lines.length}</div>
              {mode !== 'port' ? (
                <div className="mt-2 max-h-[200px] overflow-auto">
                  <div className="text-[11px] font-semibold text-slate-500 mb-1">{mode === 'sel' ? 'Selected strategies' : 'Top 5 / bottom 5'}</div>
                  {board.map((x) => (
                    <div key={x.si} className="flex items-center justify-between gap-2 py-0.5 text-[11px]">
                      <span className="truncate text-slate-700" title={nm(x.si)}>{nm(x.si)}</span>
                      <span className="font-semibold whitespace-nowrap" style={{ color: x.v > 0 ? GREEN : x.v < 0 ? RED : '#64748B' }}>{inr(x.v)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[12px] font-semibold mb-1" style={{ color: NAVY }}>Pick strategies</div>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search strategy..." className="w-full px-2 py-1 mb-2 rounded border border-slate-300 text-[11px]" />
              <div className="flex flex-wrap gap-1 mb-2">
                <button type="button" onClick={() => pickSet(list.slice(0, 5))} className={bt}>Best 5</button>
                <button type="button" onClick={() => pickSet(list.slice(-5))} className={bt}>Worst 5</button>
                <button type="button" onClick={() => pickSet(shown)} className={bt}>All shown</button>
                <button type="button" onClick={() => setSel(new Set())} className={bt}>Clear</button>
              </div>
              <div className="max-h-[300px] overflow-auto">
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
    </div>
  );
}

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
