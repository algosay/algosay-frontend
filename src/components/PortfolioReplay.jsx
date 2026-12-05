// PORTFOLIO_REPLAY_V5 (length chips 30/60/90) + V4 (Studio look + branded video, same as normal Replay Studio):  Portfolio Replay Studio (minute replay + Equity replay tab, entry/exit markers and trade list, captions, voice, video download)
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { pickMime, QUALITY, drawLogo } from './ReplayPlayer';
import EquityReplay from './EquityReplay';

const RS = '\u20B9';
const NAVY = '#0B1530';
const GREEN = '#1F9D6B';
const RED = '#D64545';
const GREY = '#CBD5E1';
const PAL = ['#2563EB', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9'];
const colorFor = (k) => (k < PAL.length ? PAL[k] : 'hsl(' + ((k * 47) % 360) + ',62%,52%)');
const inr = (n) => (n < 0 ? '-' : n > 0 ? '+' : '') + RS + Math.round(Math.abs(n)).toLocaleString('en-IN');
const SIZES = { '16:9': { w: 1920, h: 1080 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 } };
const SECS = [15, 30, 60, 90];
const SPEEDS = [1, 2, 5, 10, 20];
const INTRO = 1800;
const OUTRO = 3500;
const W = 900;
const H = 360;
const PL = 58;
const PR = 12;
const PT = 12;
const PB = 26;
const btn = (on) => 'px-3 py-1.5 rounded-full text-[12px] font-semibold border cursor-pointer transition disabled:opacity-50 ' + (on ? 'text-white border-transparent' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100');
const sel0 = 'px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[12px] font-semibold text-slate-700';

// saved trade row layout (same as PortfolioView)
const T_DATE = 0;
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
// entry and exit events of one day (all strategies, or only the selected ones)
const dayEvents = (A, dt, mode, sel, times) => {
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
      if (e) out.push({ at: idxOf(e), kind: 'ENTRY', si, t });
      if (x) out.push({ at: idxOf(x), kind: 'EXIT', si, t });
    });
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
const statsOf = (comb) => {
  let peak = 0;
  let mdd = 0;
  comb.forEach((v) => { if (v > peak) peak = v; if (v - peak < mdd) mdd = v - peak; });
  return { final: comb.length ? comb[comb.length - 1] : 0, peak, maxDd: mdd };
};
const buildEvents = (times, comb) => {
  const n = comb.length;
  if (!n) return [];
  let imax = 0;
  let imin = 0;
  comb.forEach((v, k) => { if (v > comb[imax]) imax = k; if (v < comb[imin]) imin = k; });
  const ev = [{ at: 0, tone: 'flat', text: 'Replay starts at ' + times[0] + '. Portfolio P&L starts from zero.' }];
  if (imin > 0 && comb[imin] < 0) ev.push({ at: imin, tone: 'down', text: 'Deepest point so far: ' + inr(comb[imin]) + ' at ' + times[imin] + '.' });
  if (imax > 0 && comb[imax] > 0) ev.push({ at: imax, tone: 'up', text: 'Best point so far: ' + inr(comb[imax]) + ' at ' + times[imax] + '.' });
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

// ---------- canvas drawing (used for the downloaded video) ----------
const wrapText = (ctx, text, maxW) => {
  const words = String(text).split(' ');
  const out = [];
  let line = '';
  words.forEach((w) => {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
  });
  if (line) out.push(line);
  return out;
};
const rrect = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
};
const FONT = 'Inter, Segoe UI, Arial, sans-serif';

const pvBackground = (ctx, W, H) => {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#070d1b');
  g.addColorStop(1, '#101c39');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
};
const pvLogo = (ctx, x, y, size, r) => {
  ctx.fillStyle = '#4f46e5';
  rrect(ctx, x, y, size, size, r);
  ctx.fill();
  if (!drawLogo(ctx, x, y, size, r)) {
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 ' + size * 0.6 + 'px ' + FONT;
    ctx.fillText('A', x + size / 2, y + size / 2);
    ctx.textBaseline = 'alphabetic';
  }
};
const pvFooter = (ctx, W, H) => {
  const s = Math.min(W, H) / 1080;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = '500 ' + 20 * s + 'px ' + FONT;
  ctx.fillText('Backtest, not live trading. Not investment advice.', 48 * s, H - 30 * s);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 ' + 26 * s + 'px ' + FONT;
  ctx.fillText('algosay.com', W - 48 * s, H - 30 * s);
};
const pvIntro = (ctx, W, H, S) => {
  const s = Math.min(W, H) / 1080;
  const cx = W / 2;
  const cy = H / 2;
  pvBackground(ctx, W, H);
  pvLogo(ctx, cx - 55 * s, cy - 330 * s, 110 * s, 28 * s);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  const ln = (tx, y, px, color, wt) => { ctx.fillStyle = color; ctx.font = wt + ' ' + px * s + 'px ' + FONT; ctx.fillText(tx, cx, y, W - 80 * s); };
  ln('AlgoSay', cy - 140 * s, 76, '#FFFFFF', 800);
  ln('PORTFOLIO MINUTE REPLAY', cy - 85 * s, 30, '#CBD5E1', 700);
  ln(S.day, cy + 40 * s, 72, '#FFFFFF', 800);
  ln(S.modeLabel, cy + 105 * s, 32, '#CBD5E1', 600);
  ln('Profit or Loss?', cy + 235 * s, 60, '#FFFFFF', 800);
  ln('Watch till the end', cy + 295 * s, 34, '#1F9D6B', 700);
  pvFooter(ctx, W, H);
};
const pvOutro = (ctx, W, H, S) => {
  const s = Math.min(W, H) / 1080;
  const st = S.stats;
  const cx = W / 2;
  const oy = Math.max(0, (H - 1000 * s) * 0.3);
  pvBackground(ctx, W, H);
  ctx.save();
  ctx.translate(0, oy);
  pvLogo(ctx, cx - 40 * s, 70 * s, 80 * s, 20 * s);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 ' + 40 * s + 'px ' + FONT;
  ctx.fillText('AlgoSay', cx, 200 * s);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 ' + 30 * s + 'px ' + FONT;
  ctx.fillText(S.day + '  |  ' + S.modeLabel, cx, 262 * s, W - 80 * s);
  ctx.font = '700 ' + 24 * s + 'px ' + FONT;
  ctx.fillText('PORTFOLIO P&L', cx, 340 * s);
  ctx.fillStyle = st.final >= 0 ? '#34D399' : '#FB7185';
  ctx.font = '800 ' + 130 * s + 'px ' + FONT;
  ctx.fillText(inr(st.final), cx, 480 * s, W - 80 * s);
  const tiles = [['BEST POINT', inr(st.peak), '#34D399'], ['WORST DRAWDOWN', inr(st.maxDd), '#FB7185']];
  if (S.mode !== 'port') {
    tiles.push(['STRATEGIES IN PROFIT', String(S.greenN), '#34D399']);
    tiles.push(['STRATEGIES IN LOSS', String(S.redN), '#FB7185']);
  }
  const cols = W > H ? tiles.length : 2;
  const gap = 20 * s;
  const gw = Math.min(W - 96 * s, 1700 * s);
  const tw = (gw - gap * (cols - 1)) / cols;
  const th = 130 * s;
  const x0 = cx - gw / 2;
  tiles.forEach((tl, i) => {
    const x = x0 + (i % cols) * (tw + gap);
    const y = 560 * s + Math.floor(i / cols) * (th + gap);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    rrect(ctx, x, y, tw, th, 16 * s);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 ' + 20 * s + 'px ' + FONT;
    ctx.fillText(tl[0], x + tw / 2, y + 40 * s, tw - 20 * s);
    ctx.fillStyle = tl[2];
    ctx.font = '800 ' + 44 * s + 'px ' + FONT;
    ctx.fillText(tl[1], x + tw / 2, y + 100 * s, tw - 20 * s);
  });
  const yEnd = 560 * s + Math.ceil(tiles.length / cols) * (th + gap);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 ' + 34 * s + 'px ' + FONT;
  ctx.fillText('Replay your own strategy: algosay.com', cx, yEnd + 70 * s, W - 80 * s);
  ctx.restore();
  pvFooter(ctx, W, H);
};

export const drawVideoFrame = (ctx, Wd, Hd, S) => {
  const s = Math.min(Wd, Hd) / 1080;
  pvBackground(ctx, Wd, Hd);
  ctx.textBaseline = 'alphabetic';
  const white = '#FFFFFF';
  const muted = '#94A3B8';
  const view = S.view;
  const n = view.comb.length;

  if (S.phase === 'intro') { pvIntro(ctx, Wd, Hd, S); return; }
  if (S.phase === 'outro') { pvOutro(ctx, Wd, Hd, S); return; }
  // play phase
  const p = Math.max(0, Math.min(n - 1, S.p));
  const k = Math.floor(p);
  const t = p - k;
  const pad = 60 * s;
  const left = pad + 120 * s;
  const right = Wd - pad;
  const top = 210 * s;
  const bottom = Hd - 260 * s;
  const X = (j) => left + (n > 1 ? j / (n - 1) : 0) * (right - left);
  const Y = (v) => top + ((S.hi - v) / (S.hi - S.lo)) * (bottom - top);
  const val = (arr) => (k + 1 < n ? arr[k] + (arr[k + 1] - arr[k]) * t : arr[k]);
  const cv = val(view.comb);
  let peak = 0;
  for (let j = 0; j <= k; j += 1) if (view.comb[j] > peak) peak = view.comb[j];
  if (cv > peak) peak = cv;

  ctx.textAlign = 'left';
  ctx.fillStyle = white;
  ctx.fillStyle = GREEN;
  ctx.fillRect(0, 0, Wd * (p / Math.max(1, n - 1)), 8 * s);
  pvLogo(ctx, pad, 44 * s, 70 * s, 16 * s);
  ctx.textAlign = 'left';
  ctx.fillStyle = white;
  ctx.font = '700 ' + 44 * s + 'px ' + FONT;
  ctx.fillText('AlgoSay Replay', pad + 90 * s, 86 * s);
  ctx.fillStyle = muted;
  ctx.font = '500 ' + 28 * s + 'px ' + FONT;
  ctx.fillText(S.day + '  |  ' + S.modeLabel + '  |  ' + S.times[k], pad + 90 * s, 132 * s);
  ctx.textAlign = 'right';
  ctx.fillStyle = cv >= 0 ? '#34D399' : '#FB7185';
  ctx.font = '800 ' + 76 * s + 'px ' + FONT;
  ctx.fillText(inr(cv), Wd - pad, 100 * s);
  ctx.fillStyle = muted;
  ctx.font = '500 ' + 24 * s + 'px ' + FONT;
  ctx.fillText('Peak ' + inr(peak) + '   |   Drawdown ' + inr(cv - peak), Wd - pad, 140 * s);

  // grid
  ctx.font = '500 ' + 22 * s + 'px ' + FONT;
  for (let g = 0; g <= 4; g += 1) {
    const v = S.lo + ((S.hi - S.lo) * g) / 4;
    ctx.strokeStyle = '#1E2A4A';
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    ctx.moveTo(left, Y(v));
    ctx.lineTo(right, Y(v));
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillStyle = muted;
    ctx.fillText(inr(v), left - 12 * s, Y(v) + 7 * s);
  }
  ctx.textAlign = 'center';
  for (let g = 0; g <= 5; g += 1) {
    const j = Math.round(((n - 1) * g) / 5);
    ctx.fillStyle = muted;
    ctx.fillText(S.times[j] || '', X(j), bottom + 34 * s);
  }
  if (ctx.setLineDash) ctx.setLineDash([10 * s, 8 * s]);
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.moveTo(left, Y(0));
  ctx.lineTo(right, Y(0));
  ctx.stroke();
  if (ctx.setLineDash) ctx.setLineDash([]);

  const trace = (arr) => {
    ctx.beginPath();
    for (let j = 0; j <= k; j += 1) { if (j) ctx.lineTo(X(j), Y(arr[j])); else ctx.moveTo(X(j), Y(arr[j])); }
    if (t > 0 && k + 1 < n) ctx.lineTo(X(k + t), Y(val(arr)));
    ctx.stroke();
  };
  ctx.lineJoin = 'round';
  const cls = classify(view.lines, k, S.hl, S.mode);
  ctx.globalAlpha = 0.55;
  view.lines.forEach((l) => {
    if (cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si)) { ctx.strokeStyle = '#475569'; ctx.lineWidth = 1.4 * s; trace(l.v); }
  });
  ctx.globalAlpha = 1;
  view.lines.forEach((l) => {
    if (cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si)) return;
    ctx.strokeStyle = cls.on ? (cls.top.has(l.si) ? '#34D399' : '#FB7185') : colorFor(l.si);
    ctx.lineWidth = (cls.on ? 3 : 2.2) * s;
    trace(l.v);
  });
  ctx.strokeStyle = white;
  ctx.lineWidth = 6 * s;
  trace(view.comb);
  (S.markers || []).forEach((mk) => {
    if (mk.at > p) return;
    const mx = X(mk.at);
    const my = Y(view.comb[mk.at] || 0);
    if (mk.kind === 'ENTRY') {
      ctx.fillStyle = '#60A5FA';
      ctx.beginPath();
      ctx.moveTo(mx, my - 11 * s);
      ctx.lineTo(mx - 9 * s, my + 7 * s);
      ctx.lineTo(mx + 9 * s, my + 7 * s);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillStyle = mk.pnl >= 0 ? '#34D399' : '#FB7185';
      ctx.beginPath();
      ctx.arc(mx, my, 7 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = white;
      ctx.lineWidth = 2 * s;
      ctx.stroke();
    }
  });
  ctx.fillStyle = white;
  ctx.beginPath();
  ctx.arc(X(p), Y(cv), 10 * s, 0, Math.PI * 2);
  ctx.fill();

  // best / worst now
  if (S.mode !== 'port' && view.lines.length > 1) {
    const cur = view.lines.map((l) => ({ si: l.si, v: val(l.v) })).sort((a, b) => b.v - a.v);
    const b = cur[0];
    const w = cur[cur.length - 1];
    ctx.textAlign = 'left';
    ctx.font = '600 ' + 26 * s + 'px ' + FONT;
    ctx.fillStyle = '#34D399';
    ctx.fillText('Best now: ' + String(S.nm(b.si)).slice(0, 34) + '  ' + inr(b.v), pad, Hd - 205 * s);
    ctx.fillStyle = '#FB7185';
    ctx.fillText('Worst now: ' + String(S.nm(w.si)).slice(0, 34) + '  ' + inr(w.v), pad, Hd - 170 * s);
  }
  // caption
  if (S.cap) {
    ctx.font = '600 ' + 30 * s + 'px ' + FONT;
    const lines = wrapText(ctx, S.cap, Wd - 2 * pad - 60 * s).slice(0, 2);
    const bh = (lines.length * 42 + 30) * s;
    const by = Hd - 130 * s - bh / 2;
    ctx.fillStyle = '#13204A';
    rrect(ctx, pad, by, Wd - 2 * pad, bh, 16 * s);
    ctx.fill();
    ctx.fillStyle = white;
    ctx.textAlign = 'left';
    lines.forEach((ln, q) => ctx.fillText(ln, pad + 30 * s, by + (42 * (q + 1) + 4) * s));
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = '500 ' + 22 * s + 'px ' + FONT;
  ctx.fillText('Backtest, not live trading. Not investment advice.   algosay.com', Wd / 2, Hd - 30 * s);
};

const beep = (actx, dest, freq, at, dur, vol) => {
  try {
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g);
    g.connect(dest);
    o.start(at);
    o.stop(at + dur + 0.05);
  } catch (e) { /* ignore */ }
};
const toneBeep = (actx, dest, tone) => {
  const t0 = actx.currentTime;
  if (tone === 'up') { beep(actx, dest, 660, t0, 0.18, 0.12); beep(actx, dest, 880, t0 + 0.16, 0.25, 0.12); }
  else if (tone === 'down') { beep(actx, dest, 440, t0, 0.18, 0.12); beep(actx, dest, 330, t0 + 0.16, 0.3, 0.12); }
  else beep(actx, dest, 550, t0, 0.15, 0.08);
};

const recordVideo = (o) => new Promise((resolve, reject) => {
  const mime = typeof pickMime === 'function' ? pickMime() : '';
  if (!mime || typeof MediaRecorder === 'undefined') { reject(new Error('This browser cannot record video. Use Chrome or Edge on a computer.')); return; }
  const dim = SIZES[o.aspect] || SIZES['16:9'];
  const Q = (QUALITY && (QUALITY[o.quality] || QUALITY['1080p'])) || { br: 8000000 };
  const canvas = document.createElement('canvas');
  const qs = Q.s || 1;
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
  const stats = statsOf(view.comb);
  const ev = buildEvents(o.m.times, view.comb);
  const fin = o.m.lines.map((l) => l.v[n - 1] || 0);
  const greenN = fin.filter((v) => v > 0).length;
  const redN = fin.filter((v) => v < 0).length;
  const base = { markers: o.markers || [], day: o.day, modeLabel: o.modeLabel, times: o.m.times, view, lo: rg.lo, hi: rg.hi, hl: o.hl, mode: o.mode, nm: o.nm, stats, greenN, redN };

  let actx = null;
  let dest = null;
  if (o.sound !== 'off') {
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      dest = actx.createMediaStreamDestination();
    } catch (e) { actx = null; dest = null; }
  }
  const cleanup = () => { try { if (actx) actx.close(); } catch (e) { /* ignore */ } };

  const stream = canvas.captureStream(o.fps);
  if (dest) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  let rec;
  try {
    const opts = { mimeType: mime, videoBitsPerSecond: Math.round(Q.br * (o.fps >= 60 ? 1.35 : 1)) };
    if (dest) opts.audioBitsPerSecond = 128000;
    rec = new MediaRecorder(stream, opts);
  } catch (e) { cleanup(); reject(e); return; }
  const chunks = [];
  let cancelled = false;
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onerror = (e) => { cleanup(); reject((e && e.error) || new Error('Recorder error')); };
  rec.onstop = () => {
    cleanup();
    if (cancelled) { reject(new Error('Cancelled')); return; }
    const type = mime.split(';')[0];
    const blob = new Blob(chunks, { type });
    const ext = type.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
    const name = 'AlgoSay_portfolio_' + o.day + '_' + o.aspect.replace(':', 'x') + '_' + o.quality + '.' + ext;
    resolve({ url: URL.createObjectURL(blob), name, file: new File([blob], name, { type }) });
  };
  const stopAll = () => {
    try { rec.stop(); } catch (e) { /* ignore */ }
    stream.getTracks().forEach((t) => t.stop());
  };

  const playMs = o.seconds * 1000;
  const total = INTRO + playMs + OUTRO;
  let last = 0;
  let introEl = 0;
  let pv = 0;
  let outroEl = 0;
  let lastPct = -1;
  let lastUi = 0;
  let evI = 0;
  let outroFired = false;
  const frame = (now) => {
    if (!last) last = now;
    const dt = Math.min(1000, now - last);
    last = now;
    if (o.shouldStop && o.shouldStop()) { cancelled = true; stopAll(); return; }
    try {
      if (introEl < INTRO) {
        introEl += dt;
        drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'intro' });
      } else if (pv < playMs) {
        pv = Math.min(playMs, pv + dt);
        const p = (pv / playMs) * (n - 1);
        while (evI < ev.length && ev[evI].at <= p + 1e-9) { if (actx && dest) toneBeep(actx, dest, ev[evI].tone); evI += 1; }
        const c = o.caps ? capAt(ev, p) : null;
        if (o.onFrame && now - lastUi > 400) { lastUi = now; o.onFrame(p); }
        drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'play', p, cap: c ? c.text : '' });
      } else {
        outroEl += dt;
        if (!outroFired) { outroFired = true; if (actx && dest) toneBeep(actx, dest, stats.final >= 0 ? 'up' : 'down'); }
        drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'outro' });
      }
    } catch (err) { cancelled = true; stopAll(); cleanup(); reject(err); return; }
    const pct = Math.min(99, Math.round(((introEl + pv + outroEl) / total) * 100));
    if (pct !== lastPct) { lastPct = pct; if (o.onProgress) o.onProgress(pct); }
    if (outroEl >= OUTRO) { stopAll(); return; }
    requestAnimationFrame(frame);
  };
  drawVideoFrame(ctx, dim.w, dim.h, { ...base, phase: 'intro' });
  rec.start(250);
  requestAnimationFrame(frame);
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
  const [speed, setSpeed] = useState(5);
  const [seconds, setSeconds] = useState(60);
  const [aspect, setAspect] = useState('16:9');
  const [quality, setQuality] = useState('1080p');
  const [fps, setFps] = useState(30);
  const [sound, setSound] = useState('soft');
  const [caps, setCaps] = useState(true);
  const [showMk, setShowMk] = useState(true);
  const [tab, setTab] = useState('min');
  const [chartOnly, setChartOnly] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceName, setVoiceName] = useState('');
  const [voices, setVoices] = useState([]);
  const [exp, setExp] = useState({ busy: false, pct: 0, url: '', name: '', err: '', file: null });
  const stopRef = useRef(false);
  const spokenRef = useRef(-1);

  const d = dates.includes(day) ? day : (dates[0] || '');
  const m = useMemo(() => ((A.mtmDay && A.mtmDay[d]) || (A.estDay && A.estDay[d]) || null), [A, d]);
  const n = m ? m.times.length : 0;
  const ii = Math.max(0, Math.min(Math.floor(idx), Math.max(0, n - 1)));
  const nm = (si) => (A.strats && A.strats[si] && A.strats[si].name) || ('Strategy ' + (si + 1));
  const view = useMemo(() => viewOf(m, mode, sel), [m, mode, sel]);
  const rg = useMemo(() => rangeOf(view.lines, view.comb), [view]);
  const evs = useMemo(() => (m ? buildEvents(m.times, view.comb) : []), [m, view]);
  const synth = useMemo(() => ({ Trade_Ledger: buildLedger(A), Estimated_Margin: Number(A.capital) || 0 }), [A]);
  const trEvs = useMemo(() => (m ? dayEvents(A, d, mode, sel, m.times) : []), [A, d, mode, sel, m]);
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
      if (e.key === 'Escape' && !exp.busy && tab === 'min') { setPlaying(false); setStudio(false); }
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
  const onPlay = () => {
    if (playing) { setPlaying(false); cancelSpeech(); return; }
    if (ii >= n - 1) { setIdx(0); spokenRef.current = -1; }
    setPlaying(true);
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
  const makeVideo = async () => {
    if (exp.busy || !m) return;
    setPlaying(false);
    cancelSpeech();
    stopRef.current = false;
    setExp({ busy: true, pct: 0, url: '', name: '', err: '', file: null });
    try {
      const out = await recordVideo({
        m, mode, sel, hl, nm, day: d, modeLabel, aspect, seconds, quality, fps, sound, caps,
        markers: showMk ? trEvs.map((e) => ({ at: e.at, kind: e.kind, pnl: Number(e.t[T_GROSS]) || 0 })) : [],
        onProgress: (pct) => setExp((x) => (x.pct === pct ? x : { ...x, pct })),
        onFrame: (p) => setIdx(p),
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

  const card = (
    <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
      <div className="text-[16px] font-semibold" style={{ color: NAVY }}>Portfolio Replay Studio</div>
      <p className="mx-auto mt-2 max-w-xl text-[12.5px] leading-relaxed text-slate-500">
        Watch the whole portfolio move minute by minute (or every strategy, or only the ones you pick). Full screen view with captions, voice and a downloadable video.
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
          <button type="button" onClick={() => switchTab('min')} className={'whitespace-pre rounded-md px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer ' + (tab === 'min' ? 'bg-white text-[#0F1B2D]' : 'text-slate-300 hover:text-white')}>{'1  Minute replay'}</button>
          <button type="button" onClick={() => switchTab('eq')} className={'whitespace-pre rounded-md px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer ' + (tab === 'eq' ? 'bg-white text-[#0F1B2D]' : 'text-slate-300 hover:text-white')}>{'2  Equity replay'}</button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {tab === 'min' ? (
          <button type="button" onClick={toggleChartOnly} disabled={exp.busy} className={'rounded-md border px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer disabled:opacity-50 ' + (chartOnly ? 'border-white bg-white text-[#0F1B2D]' : 'border-white/20 text-white hover:bg-white/10')}>{chartOnly ? 'Exit chart view' : 'Chart only (full)'}</button>
        ) : null}
        <button type="button" onClick={goFull} className="rounded-md border border-white/20 px-3.5 py-1.5 text-[12px] font-semibold text-white cursor-pointer hover:bg-white/10">Fullscreen</button>
        <button type="button" onClick={closeStudio} disabled={exp.busy} className="rounded-md border border-white/20 px-3.5 py-1.5 text-[12px] font-semibold text-white cursor-pointer hover:bg-white/10 disabled:opacity-50">{'\u2715 Close' + (tab === 'min' ? ' (Esc)' : '')}</button>
      </div>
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

  // ---------- studio view ----------
  const cv = view.comb[ii] || 0;
  let peak = 0;
  for (let k = 0; k <= ii; k += 1) if ((view.comb[k] || 0) > peak) peak = view.comb[k];
  const dd = cv - peak;
  const cls = classify(view.lines, ii, hl, mode);
  const estSet = new Set(m.est && m.names ? m.names : []);
  const xs = (k) => PL + (n > 1 ? k / (n - 1) : 0) * (W - PL - PR);
  const ys = (v) => PT + ((rg.hi - v) / (rg.hi - rg.lo)) * (H - PT - PB);
  const mk = (arr) => arr.map((v, k) => (k ? 'L' : 'M') + xs(k).toFixed(1) + ' ' + ys(v).toFixed(1)).join(' ');
  const grey = view.lines.filter((l) => cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si));
  const bold = view.lines.filter((l) => !(cls.on && !cls.top.has(l.si) && !cls.bot.has(l.si)));
  const strokeOf = (si) => (cls.on ? (cls.top.has(si) ? GREEN : RED) : colorFor(si));
  const ticks = [0, 1, 2, 3, 4].map((t) => rg.lo + ((rg.hi - rg.lo) * t) / 4);
  const xt = [0, 1, 2, 3, 4, 5].map((t) => Math.round(((n - 1) * t) / 5));
  const curAll = m.lines.map((l) => ({ si: l.si, v: l.v[ii] || 0 })).sort((a, b) => b.v - a.v);
  const winN = curAll.filter((x) => x.v > 0).length;
  const loseN = curAll.filter((x) => x.v < 0).length;
  const board = mode === 'port' ? [] : (mode === 'sel' ? curAll.filter((x) => sel.has(x.si)) : curAll.slice(0, 5).concat(curAll.length > 10 ? curAll.slice(curAll.length - 5) : []));
  const list = m.lines.map((l) => ({ si: l.si, name: nm(l.si), fin: l.v[n - 1] || 0 })).sort((a, b) => b.fin - a.fin);
  const shown = list.filter((x) => !q || x.name.toLowerCase().includes(q.toLowerCase()));
  const cap = capAt(evs, ii);
  const qKeys = QUALITY ? Object.keys(QUALITY) : ['1080p'];

  return (
    <div className="fixed inset-0 z-[100] overflow-auto bg-white text-slate-800">
      <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 via-sky-500 to-indigo-500" />
      <div className={'mx-auto space-y-3 p-4 ' + (chartOnly ? 'max-w-[2200px]' : 'max-w-[1500px]')}>
        {head}

        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center gap-2">
          <select value={d} disabled={exp.busy} onChange={(e) => setDay(e.target.value)} className={sel0}>
            {dates.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <button type="button" disabled={exp.busy} onClick={() => setMode('port')} className={btn(mode === 'port')} style={mode === 'port' ? { background: NAVY } : null}>Portfolio only</button>
          <button type="button" disabled={exp.busy} onClick={() => setMode('all')} className={btn(mode === 'all')} style={mode === 'all' ? { background: NAVY } : null}>{'All strategies (' + m.lines.length + ')'}</button>
          <button type="button" disabled={exp.busy} onClick={() => setMode('sel')} className={btn(mode === 'sel')} style={mode === 'sel' ? { background: NAVY } : null}>{'Selected (' + sel.size + ')'}</button>
          {mode === 'all' ? (
            <button type="button" disabled={exp.busy} onClick={() => setHl(hl === 'extremes' ? 'colors' : 'extremes')} className={btn(false)}>{hl === 'extremes' ? 'Top/Bottom highlight' : 'Colour per strategy'}</button>
          ) : null}
          <span className="mx-1 text-slate-300">|</span>
          <button type="button" disabled={exp.busy} onClick={onPlay} className="px-4 py-1.5 rounded-full text-[12px] font-semibold text-white cursor-pointer disabled:opacity-50" style={{ background: NAVY }}>{playing ? 'Pause' : ii >= n - 1 ? 'Replay' : 'Play'}</button>
          {SPEEDS.map((s) => <button key={s} type="button" disabled={exp.busy} onClick={() => setSpeed(s)} className={btn(speed === s)} style={speed === s ? { background: '#2563EB' } : null}>{s + 'x'}</button>)}
          <span className="mx-1 text-slate-300">|</span>
          <span className="text-[11px] font-semibold text-slate-500">Length</span>
          {[30, 60, 90].map((s) => <button key={'len' + s} type="button" disabled={exp.busy} onClick={() => setSeconds(s)} className={btn(seconds === s)} style={seconds === s ? { background: '#7C3AED' } : null}>{s + 's'}</button>)}
        </div>

        <div className={'rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600' + (chartOnly ? ' hidden' : '')}>
          <span>Length</span>
          <select className={sel0} value={seconds} disabled={exp.busy} onChange={(e) => setSeconds(Number(e.target.value))}>{SECS.map((s) => <option key={s} value={s}>{s + ' sec'}</option>)}</select>
          <span>Shape</span>
          <select className={sel0} value={aspect} disabled={exp.busy} onChange={(e) => setAspect(e.target.value)}>
            <option value="16:9">16:9 (YouTube)</option>
            <option value="9:16">9:16 (Reels / Shorts)</option>
            <option value="1:1">1:1 (Square)</option>
          </select>
          <span>Quality</span>
          <select className={sel0} value={quality} disabled={exp.busy} onChange={(e) => setQuality(e.target.value)}>{qKeys.map((k) => <option key={k} value={k}>{k}</option>)}</select>
          <span>FPS</span>
          <select className={sel0} value={fps} disabled={exp.busy} onChange={(e) => setFps(Number(e.target.value))}><option value={24}>24</option><option value={30}>30</option><option value={60}>60</option></select>
          <span>Sound</span>
          <select className={sel0} value={sound} disabled={exp.busy} onChange={(e) => setSound(e.target.value)}><option value="soft">Soft beeps</option><option value="off">Off</option></select>
          <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={caps} onChange={(e) => setCaps(e.target.checked)} />Captions</label>
          <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showMk} onChange={(e) => setShowMk(e.target.checked)} />Entry / exit markers</label>
          <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />Voice (live replay only)</label>
          {voiceOn && voices.length ? (
            <select className={sel0 + ' max-w-[200px]'} value={voiceName} onChange={(e) => setVoiceName(e.target.value)}>
              <option value="">Default voice</option>
              {voices.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
            </select>
          ) : null}
          <span className="mx-1 text-slate-300">|</span>
          {!exp.busy ? (
            <button type="button" onClick={makeVideo} disabled={mode === 'sel' && !sel.size} className="px-4 py-1.5 rounded-full text-[12px] font-semibold text-white cursor-pointer disabled:opacity-50" style={{ background: '#7C3AED' }}>Make video</button>
          ) : (
            <button type="button" onClick={() => { stopRef.current = true; }} className="px-4 py-1.5 rounded-full text-[12px] font-semibold text-white cursor-pointer" style={{ background: RED }}>{'Recording ' + exp.pct + '%  (click to cancel)'}</button>
          )}
          {exp.file && !exp.busy ? <button type="button" onClick={saveVideo} className="px-4 py-1.5 rounded-full text-[12px] font-semibold text-white cursor-pointer" style={{ background: GREEN }}>{'Download ' + exp.name}</button> : null}
          {exp.err ? <span className="text-rose-600">{exp.err}</span> : null}
        </div>

        {m.est ? (
          <div className={'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800' + (chartOnly ? ' hidden' : '')}>
            {'Minute MTM was not saved for ' + (m.names ? m.names.length : 0) + ' strategy(ies) on this day. Their dotted lines are estimated from closed trades (realised only, before charges).'}
          </div>
        ) : null}

        <div className={'grid gap-3 ' + (chartOnly ? '' : 'lg:grid-cols-[1fr_320px]')}>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 pb-2">
              <div className="text-[14px] font-semibold" style={{ color: NAVY }}>{m.times[ii] + '  |  ' + (mode === 'port' ? 'Portfolio ' : mode === 'sel' ? 'Selected combined ' : 'Portfolio ') + inr(mode === 'all' ? (m.total[ii] || 0) : cv)}</div>
              <div className="text-[11px] text-slate-500">{'Peak so far ' + inr(peak) + '  |  Drawdown from peak ' + inr(dd)}</div>
            </div>
            {mode === 'sel' && !sel.size ? (
              <div className="py-20 text-center text-[12px] text-slate-500">Tick strategies on the right to replay only those.</div>
            ) : (
              <svg viewBox={'0 0 ' + W + ' ' + H} className="w-full h-auto" role="img" aria-label="Portfolio replay chart">
                <defs><clipPath id="pr-clip"><rect x={PL} y={0} width={Math.max(0, xs(ii) - PL)} height={H} /></clipPath></defs>
                {ticks.map((t, k) => (
                  <g key={k}>
                    <line x1={PL} x2={W - PR} y1={ys(t)} y2={ys(t)} stroke="#E2E8F0" strokeWidth="1" />
                    <text x={PL - 6} y={ys(t) + 3} textAnchor="end" fontSize="10" fill="#64748B">{inr(t)}</text>
                  </g>
                ))}
                <line x1={PL} x2={W - PR} y1={ys(0)} y2={ys(0)} stroke="#94A3B8" strokeWidth="1.2" strokeDasharray="4 3" />
                {xt.map((k) => <text key={k} x={xs(k)} y={H - 8} textAnchor="middle" fontSize="10" fill="#64748B">{m.times[k]}</text>)}
                <g clipPath="url(#pr-clip)">
                  {grey.map((l) => <path key={l.si} d={mk(l.v)} fill="none" stroke={GREY} strokeWidth="0.8" opacity="0.7" strokeDasharray={estSet.has(nm(l.si)) ? '3 3' : null} />)}
                  {bold.map((l) => <path key={l.si} d={mk(l.v)} fill="none" stroke={strokeOf(l.si)} strokeWidth={cls.on ? 1.8 : 1.2} strokeDasharray={estSet.has(nm(l.si)) ? '3 3' : null} />)}
                  <path d={mk(view.comb)} fill="none" stroke={NAVY} strokeWidth="3" />
                  {showMk && trEvs.length <= 700 ? trEvs.map((e, k) => (e.kind === 'ENTRY'
                    ? <path key={k} d={'M' + xs(e.at).toFixed(1) + ' ' + (ys(view.comb[e.at] || 0) - 6).toFixed(1) + ' l-4.5 9 h9 z'} fill="#2563EB" opacity="0.9" />
                    : <circle key={k} cx={xs(e.at)} cy={ys(view.comb[e.at] || 0)} r="3.2" fill={(Number(e.t[T_GROSS]) || 0) >= 0 ? GREEN : RED} stroke="#fff" strokeWidth="0.8" />)) : null}
                </g>
                <line x1={xs(ii)} x2={xs(ii)} y1={PT} y2={H - PB} stroke={NAVY} strokeWidth="1" opacity="0.35" />
                <circle cx={xs(ii)} cy={ys(cv)} r="4.5" fill={NAVY} />
              </svg>
            )}
            <input type="range" min="0" max={Math.max(0, n - 1)} value={ii} disabled={exp.busy} onChange={(e) => { setPlaying(false); cancelSpeech(); spokenRef.current = -1; setIdx(Number(e.target.value)); }} className="w-full mt-1" />
            <div className="flex justify-between text-[10px] text-slate-400"><span>{m.times[0]}</span><span>{m.times[n - 1]}</span></div>
            {caps && cap ? <div className="mt-2 rounded-lg px-3 py-2 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>{cap.text}</div> : null}
            <div className={'mt-3 rounded-lg border border-slate-200' + (chartOnly ? ' hidden' : '')}>
              <div className="px-3 py-2 text-[12px] font-semibold border-b border-slate-200" style={{ color: NAVY }}>{'Trades so far (' + trEvs.filter((e) => e.at <= ii && e.kind === 'ENTRY').length + ' entries, ' + trEvs.filter((e) => e.at <= ii && e.kind === 'EXIT').length + ' exits)  |  newest first'}</div>
              <div className="max-h-[220px] overflow-auto">
                {trEvs.filter((e) => e.at <= ii).slice(-14).reverse().map((e, k) => {
                  const pnl = Number(e.t[T_GROSS]) || 0;
                  return (
                    <div key={k} className="flex items-center gap-2 px-3 py-1 text-[11px] border-b border-slate-100">
                      <span className="w-[42px] text-slate-500">{m.times[e.at]}</span>
                      <span className="w-[46px] font-semibold" style={{ color: e.kind === 'ENTRY' ? '#2563EB' : (pnl >= 0 ? GREEN : RED) }}>{e.kind}</span>
                      <span className="truncate flex-1 text-slate-700" title={nm(e.si)}>{nm(e.si) + '  ' + String(e.t[T_TICK] || '')}</span>
                      <span className="whitespace-nowrap text-slate-500">{(e.kind === 'ENTRY' ? Number(e.t[T_EP]) : Number(e.t[T_XP])).toFixed(2)}</span>
                      {e.kind === 'EXIT' ? <span className="w-[74px] text-right font-semibold" style={{ color: pnl >= 0 ? GREEN : RED }}>{inr(pnl)}</span> : <span className="w-[74px]" />}
                      <span className="w-[96px] truncate text-slate-400">{e.kind === 'EXIT' ? String(e.t[T_REASON] || '') : ''}</span>
                    </div>
                  );
                })}
                {!trEvs.some((e) => e.at <= ii) ? <div className="px-3 py-3 text-[11px] text-slate-400">No trade has started yet.</div> : null}
              </div>
            </div>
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
                <button type="button" onClick={() => pickSet(list.slice(0, 5))} className={btn(false)}>Best 5</button>
                <button type="button" onClick={() => pickSet(list.slice(-5))} className={btn(false)}>Worst 5</button>
                <button type="button" onClick={() => pickSet(shown)} className={btn(false)}>All shown</button>
                <button type="button" onClick={() => setSel(new Set())} className={btn(false)}>Clear</button>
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
