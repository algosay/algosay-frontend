// PORTFOLIO_VIEW_V3
// PORTFOLIO_UI_V10 (fix: false 'Already saved in portfolio' when record_id is reused)
// PORTFOLIO_UI_V11 (fix: even a small prompt change counts as a new strategy, not 'Already saved')
// PORTFOLIO_UI_V4 (logo theme, edge sample size, per-strategy MTM chips)
// PORTFOLIO_UI_V5 (compact folders: rename, drag and drop, bulk delete; equity strategy chips)
// PORTFOLIO_UI_V9 (simulator: all metrics, original vs simulated)
// PORTFOLIO_UI_V8 (use a saved prompt in the strategy box)
// PORTFOLIO_UI_V7 (view and copy the strategy prompt)
// PORTFOLIO_UI_V6 (sidebar: top-to-bottom dropdown folders with strategies inside)
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { collection, doc, getDocs, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import PortfolioReplay from './PortfolioReplay'; // PORTFOLIO_REPLAY_V1

const MIN_S = 1; // PFONE_V1: one strategy is enough for the full report
const MAX_S = 2000; // PATCH_BULKPRO_V1
const MAX_SAVED = 2000; // [portfolio_2000]
const MAX_FOLDERS = 200;
const CHUNK = 700000;
const NAVY = '#0B1530';
const GREEN = '#1F9D6B';
const RED = '#D64545';
const COLORS = ['#2563EB', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9'];
const strategyColor = (i) => (i < COLORS.length ? COLORS[i] : 'hsl(' + ((i * 47) % 360) + ',62%,46%)');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// trade row layout (compact arrays stored in Firestore)
const T_DATE = 0, T_TICK = 1, T_DTE = 2, T_QTY = 3, T_ET = 4, T_EP = 5, T_XT = 6, T_XP = 7, T_REASON = 8, T_GROSS = 9, T_CHG = 10, T_NET = 11, T_DIR = 12, T_TYPE = 13, T_LEG = 14, T_CSEQ = 15;  // [PATCH_ENGINE_CHAINS_V1]

const PNL_KEYS = ['Net Real PnL', 'Net PnL', 'Net_PnL', 'Net_Real_PnL'];
const GROSS_KEYS = ['Gross PnL (No Tax)', 'Gross PnL', 'Gross_PnL'];
const CHG_KEYS = ['Tax & Charges', 'Charges', 'Tax_Charges'];

/* ---------- small helpers ---------- */
const num = (v) => { const x = Number(v); return isFinite(x) ? x : 0; };
const round2 = (x) => Math.round(x * 100) / 100;
const pad2 = (n) => String(n).padStart(2, '0');
const sum = (a) => a.reduce((s, v) => s + v, 0);
const inr = (v, d = 0) => {
  if (v === null || v === undefined || isNaN(v)) return '-';
  return (v < 0 ? '-' : '') + '\u20B9' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const pct = (v, d = 2) => (v === null || v === undefined || isNaN(v) ? '-' : v.toFixed(d) + '%');
const compact = (v) => {
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '';
  if (a >= 1e7) return s + (a / 1e7).toFixed(2) + 'Cr';
  if (a >= 1e5) return s + (a / 1e5).toFixed(2) + 'L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'K';
  return s + a.toFixed(0);
};
const tone = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const dowOf = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
const fmtDate = (d) => { const p = String(d).split('-'); return p.length === 3 ? p[2] + '-' + MONTHS[Number(p[1]) - 1] + '-' + p[0] : d; };
const minsOf = (hm) => { const m = /^(\d{2}):(\d{2})$/.exec(hm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const hhmm = (v) => { const m = String(v || '').match(/(\d{1,2}):(\d{2})/); return m ? pad2(m[1]) + ':' + m[2] : ''; };
const INF = '\u221E';

/* ---------- gzip + base64 (keeps big backtests under Firestore limits) ---------- */
const toB64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64) => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
export const gzip = async (str) => {
  if (typeof CompressionStream === 'undefined') return 'RAW:' + str;
  const cs = new CompressionStream('gzip');
  const w = cs.writable.getWriter();
  w.write(new TextEncoder().encode(str));
  w.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return 'GZ:' + toB64(new Uint8Array(buf));
};
const gunzip = async (s) => {
  if (s.startsWith('RAW:')) return s.slice(4);
  const ds = new DecompressionStream('gzip');
  const w = ds.writable.getWriter();
  w.write(fromB64(s.slice(3)));
  w.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new TextDecoder().decode(buf);
};

/* ---------- backtest result -> compact record ---------- */
const parseMtm = (dm) => {
  const out = {};
  if (!dm || typeof dm !== 'object') return out;
  Object.keys(dm).forEach((day) => {
    const key = String(day).slice(0, 10);
    const v = dm[day];
    const s = v && (v.series || v.Series || v);
    const _hlMap = (arr) => new Map((Array.isArray(arr) ? arr : []).filter((p) => Array.isArray(p)).map((p) => [hhmm(p[0]), Number(p[1])])); // [INTRABAR_SERIES_V1]
    const loM = _hlMap(v && v.series_lo); const hiM = _hlMap(v && v.series_hi);
    if (!s) return;
    const rows = [];
    if (Array.isArray(s)) {
      s.forEach((p) => {
        let tm = null;
        let val = null;
        if (Array.isArray(p)) { tm = hhmm(p[0]); val = p[1]; }
        else if (p && typeof p === 'object') {
          tm = hhmm(p.time || p.Time || p.t || p.minute || p.Minute);
          val = p.mtm !== undefined ? p.mtm : p.MTM !== undefined ? p.MTM : p.mtm_value !== undefined ? p.mtm_value : p.pnl;
        }
        if (tm && val !== null && val !== undefined && isFinite(Number(val))) {
          const r0 = Math.round(Number(val));
          if (loM.has(tm) && hiM.has(tm) && isFinite(loM.get(tm)) && isFinite(hiM.get(tm))) rows.push([tm, r0, Math.round(loM.get(tm)), Math.round(hiM.get(tm))]); // [INTRABAR_SERIES_V1]
          else rows.push([tm, r0]);
        }
      });
    } else if (typeof s === 'object') {
      const times = s.time || s.times || s.Time || s.t;
      const vals = s.mtm || s.MTM || s.mtm_value || s.pnl;
      if (Array.isArray(times) && Array.isArray(vals)) {
        times.forEach((t, i) => {
          const tm = hhmm(t);
          if (tm && isFinite(Number(vals[i]))) rows.push([tm, Math.round(Number(vals[i]))]);
        });
      }
    }
    if (rows.length) { rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); out[key] = rows; }
  });
  return out;
};

export const buildRun = (result) => {
  if (!result) return null;
  const ledger = result.Trade_Ledger || result.trade_ledger || result.trades || [];
  if (!Array.isArray(ledger) || !ledger.length) return null;
  const keys = Object.keys(ledger[0] || {});
  const pk = PNL_KEYS.find((k) => keys.includes(k)) || keys.find((k) => /net.*pnl/i.test(k));
  const gk = GROSS_KEYS.find((k) => keys.includes(k));
  const ck = CHG_KEYS.find((k) => keys.includes(k));
  if (!pk || !keys.includes('Date')) return null;
  const trades = [];
  ledger.forEach((r) => {
    const d = String(r.Date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const net = round2(num(r[pk]));
    const gross = gk ? round2(num(r[gk])) : net;
    const chg = ck ? round2(num(r[ck])) : round2(gross - net);
    trades.push([d, String(r.Ticker || ''), num(r.DTE), num(r.Qty), hhmm(r.Entry_Time), num(r.Entry_Price), hhmm(r.Exit_Time), num(r.Exit_Price), String(r.Exit_Reason || ''), gross, chg, net, /short|sell/i.test(String(r.Direction || '')) ? 'S' : 'B', String(r.Trade_Type || r['Trade Type'] || ''), String(r.Leg_ID || ''), (r.Chain_Seq === undefined || r.Chain_Seq === null || r.Chain_Seq === '') ? -1 : num(r.Chain_Seq)]);  // [PATCH_ENGINE_CHAINS_V1]
  });
  if (!trades.length) return null;
  const dates = Array.from(new Set(trades.map((t) => t[T_DATE]))).sort();
  const mtm = parseMtm(result.Day_MTM);
  const meta = result.Strategy_Meta || {};
  const text = String(meta.strategy_text || '').replace(/\s+/g, ' ').trim();
  const ticker = String(trades[0][T_TICK] || '').split(' ')[0] || '-';
  return {
    summary: {
      recordId: result.record_id || null,
      ticker,
      timeframe: meta.timeframe || result.timeframe || '',
      strategyText: String(meta.strategy_text || '').trim().slice(0, 5000),
      defaultName: text ? text.slice(0, 44) : ticker + ' strategy',
      start: dates[0],
      end: dates[dates.length - 1],
      days: dates.length,
      tradesCount: trades.length,
      mtmDays: Object.keys(mtm).length,
      totalPnl: round2(sum(trades.map((t) => t[T_NET]))),
      margin: num(result.Estimated_Margin || result.estimated_margin),
    },
    payload: { v: 2, trades, mtm },
  };
};

/* [PORTFOLIO_PEAK_CAP v1] time-aware peak concurrent margin of the combined portfolio (mirrors margin_calculator.py) */
const PF_LOT = { NIFTY: 65, BANKNIFTY: 30, FINNIFTY: 60, MIDCPNIFTY: 120, MIDCAPNIFTY: 120, SENSEX: 20, BANKEX: 30 };
const PF_NAKED = { NIFTY: 188698, BANKNIFTY: 165000, FINNIFTY: 135000, MIDCPNIFTY: 110000, MIDCAPNIFTY: 110000, SENSEX: 185000, BANKEX: 175000 };
const PF_HEDGED = { NIFTY: 226000, BANKNIFTY: 195000, FINNIFTY: 155000, MIDCPNIFTY: 130000, MIDCAPNIFTY: 130000, SENSEX: 228000, BANKEX: 200000 };
const PF_KEYS = Object.keys(PF_LOT).sort((a, b) => b.length - a.length);
const pfIndex = (up) => {
  for (let i = 0; i < PF_KEYS.length; i++) if (up.indexOf(PF_KEYS[i]) >= 0) return PF_KEYS[i];
  return up.split(/\s+/)[0] || 'NIFTY';
};
const pfMargin = (legs) => {
  const by = {};
  legs.forEach((g) => { (by[g.tk] = by[g.tk] || []).push(g); });
  let total = 0;
  Object.keys(by).forEach((tk) => {
    const lot = PF_LOT[tk] || 65;
    const nk = PF_NAKED[tk] || 176042;
    const hp = PF_HEDGED[tk] || 207238;
    let ce = 0; let pe = 0;
    by[tk].forEach((g) => {
      if (g.sell) {
        if (g.opt === 'PE') pe += g.lots;
        else if (g.opt === 'CE') ce += g.lots;
        else total += g.lots * nk;
      } else {
        total += g.prem > 0 ? g.prem * lot * g.lots : 5000 * g.lots;
      }
    });
    const pairs = Math.min(ce, pe);
    total += pairs * hp + (ce - pairs) * nk + (pe - pairs) * nk;
  });
  return total;
};
const pfPeakMargin = (strats) => {
  try {
    const byDay = {};
    strats.forEach((s) => (s.trades || []).forEach((t) => {
      const up = String(t[T_TICK] || '').trim().toUpperCase();
      const tk = pfIndex(up);
      const lot = PF_LOT[tk] || 65;
      const raw = Math.abs(num(t[T_QTY]));
      const lots = raw >= lot ? Math.floor(raw / lot) : raw;
      const a = minsOf(t[T_ET]);
      if (!lots || a === null) return;
      const bx = minsOf(t[T_XT]);
      const b = bx === null ? 1440 : Math.max(bx, a);
      const opt = /(^|[^A-Z])(CE|CALL)([^A-Z]|$)/.test(up) ? 'CE' : (/(^|[^A-Z])(PE|PUT)([^A-Z]|$)/.test(up) ? 'PE' : '');
      (byDay[t[T_DATE]] = byDay[t[T_DATE]] || []).push({ tk, opt, lots, a, b, sell: t[T_DIR] === 'S', prem: num(t[T_EP]) });
    }));
    let peak = 0;
    Object.keys(byDay).forEach((d) => {
      const legs = byDay[d];
      const times = Array.from(new Set(legs.map((g) => g.a))).sort((x, y) => x - y);
      times.forEach((T) => {
        const open = legs.filter((g) => g.a <= T && (g.b > T || (g.b === g.a && g.a === T)));
        const m = pfMargin(open);
        if (m > peak) peak = m;
      });
    });
    return peak;
  } catch (e) {
    return 0;
  }
};

/* ---------- analytics ---------- */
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

const closedDd = (vals) => {
  let c = 0; let p = 0; let m = 0;
  vals.forEach((v) => { c += v; p = Math.max(p, c); m = Math.min(m, c - p); });
  return m;
};

const tstats = (arr) => {
  const wins = arr.filter((v) => v > 0);
  const losses = arr.filter((v) => v < 0);
  const sw = sum(wins);
  const sl = Math.abs(sum(losses));
  return {
    n: arr.length, wins: wins.length, losses: losses.length,
    winRate: arr.length ? (100 * wins.length) / arr.length : 0,
    avgWin: wins.length ? sw / wins.length : 0,
    avgLoss: losses.length ? -sl / losses.length : 0,
    pf: sl ? sw / sl : null,
    net: sum(arr),
  };
};

const streaks = (arr) => {
  let w = 0; let l = 0; let mw = 0; let ml = 0;
  arr.forEach((v) => {
    if (v > 0) { w += 1; l = 0; } else if (v < 0) { l += 1; w = 0; } else { w = 0; l = 0; }
    mw = Math.max(mw, w); ml = Math.max(ml, l);
  });
  return { mw, ml };
};

const combineSeries = (list) => {
  const tset = new Set();
  list.forEach((p) => p.ser.forEach((x) => tset.add(x[0])));
  const times = Array.from(tset).sort();
  const lines = list.map((p) => { // [INTRABAR_SERIES_V1]
    const map = new Map(p.ser.map((x) => [x[0], x]));
    const hasHL = p.ser.some((x) => typeof x[2] === 'number' && typeof x[3] === 'number');
    let last = 0; let lLo = 0; let lHi = 0;
    const v = []; const lo = []; const hi = [];
    times.forEach((tm) => {
      if (map.has(tm)) { const r = map.get(tm); last = r[1]; lLo = typeof r[2] === 'number' ? r[2] : r[1]; lHi = typeof r[3] === 'number' ? r[3] : r[1]; }
      v.push(last); lo.push(lLo); hi.push(lHi);
    });
    return hasHL ? { si: p.si, v, lo, hi } : { si: p.si, v };
  });
  const total = times.map((_, i) => lines.reduce((a, l) => a + l.v[i], 0));
  return { times, lines, total };
};

// when a day has no saved minute MTM, build a step curve from closed trades (realised, before charges)
const estSeries = (arr) => {
  const ev = arr.filter((t) => t[T_XT]).map((t) => [t[T_XT], t[T_GROSS]]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (!ev.length) return [];
  const st = arr.map((t) => t[T_ET]).filter(Boolean).sort()[0] || ev[0][0];
  const out = [[st, 0]];
  let c = 0;
  ev.forEach((e) => { c += e[1]; out.push([e[0], Math.round(c)]); });
  return out;
};

const groupStats = (rows, keyFn) => {
  const m = {};
  rows.forEach((r) => { const k = keyFn(r); (m[k] = m[k] || []).push(r.t[T_NET]); });
  return Object.keys(m).map((k) => { const s = tstats(m[k]); return { key: k, trades: s.n, winRate: s.winRate, net: s.net, avg: s.n ? s.net / s.n : 0 }; });
};

export const analyze = (strats, common, capOverride) => {
  if (!strats || !strats.length) return { empty: true };
  const rng = strats.map((s) => {
    const ds = s.trades.map((t) => t[T_DATE]).sort();
    return { start: ds[0], end: ds[ds.length - 1] };
  });
  const mismatch = rng.some((r) => r.start !== rng[0].start || r.end !== rng[0].end);
  let lo = '0000-00-00';
  let hi = '9999-99-99';
  if (common && mismatch) {
    lo = rng.map((r) => r.start).sort().pop();
    hi = rng.map((r) => r.end).sort()[0];
  }
  const all = [];
  strats.forEach((s, si) => s.trades.forEach((t) => { if (t[T_DATE] >= lo && t[T_DATE] <= hi) all.push({ si, t }); }));
  if (!all.length) return { empty: true };
  all.sort((a, b) => (a.t[T_DATE] < b.t[T_DATE] ? -1 : a.t[T_DATE] > b.t[T_DATE] ? 1 : a.t[T_ET] < b.t[T_ET] ? -1 : a.t[T_ET] > b.t[T_ET] ? 1 : 0));
  const dates = Array.from(new Set(all.map((x) => x.t[T_DATE]))).sort();

  const sd = strats.map(() => ({}));
  const tb = strats.map(() => ({}));
  const tradesByDay = {};
  const byDay = {};
  dates.forEach((d) => { byDay[d] = { date: d, trades: 0, gross: 0, chg: 0, net: 0, dte: null, first: '', last: '', cum: 0, c2c: 0 }; });
  all.forEach(({ si, t }) => {
    const r = byDay[t[T_DATE]];
    r.trades += 1; r.gross += t[T_GROSS]; r.chg += t[T_CHG]; r.net += t[T_NET];
    if (r.dte === null) r.dte = t[T_DTE];
    if (!r.first || (t[T_ET] && t[T_ET] < r.first)) r.first = t[T_ET];
    if (t[T_XT] > r.last) r.last = t[T_XT];
    sd[si][t[T_DATE]] = (sd[si][t[T_DATE]] || 0) + t[T_NET];
    (tb[si][t[T_DATE]] = tb[si][t[T_DATE]] || []).push(t);
    (tradesByDay[t[T_DATE]] = tradesByDay[t[T_DATE]] || []).push(t);
  });

  // minute-by-minute combined MTM per day (only when every active strategy has minute data)
  const mtmDay = {};
  dates.forEach((d) => {
    const parts = [];
    let ok = true;
    strats.forEach((s, si) => {
      if (sd[si][d] === undefined) return;
      const ser = s.mtm && s.mtm[d];
      if (!ser || !ser.length) ok = false; else parts.push({ si, ser });
    });
    if (ok && parts.length) mtmDay[d] = combineSeries(parts);
  });
  const mtmDays = Object.keys(mtmDay).length;

  // estimated curve for days without full minute data (closed-trade steps)
  const estDay = {};
  dates.forEach((d) => {
    if (mtmDay[d]) return;
    const parts = [];
    const names = [];
    strats.forEach((s, si) => {
      if (sd[si][d] === undefined) return;
      const real = s.mtm && s.mtm[d];
      if (real && real.length) parts.push({ si, ser: real });
      else {
        const es = estSeries(tb[si][d] || []);
        if (es.length) { parts.push({ si, ser: es }); names.push(s.name); }
      }
    });
    if (parts.length) estDay[d] = Object.assign(combineSeries(parts), { est: true, names });
  });

  // drawdown walk (intraday where minute data exists)
  let cum = 0; let peak = 0; let maxDd = 0; let ddAt = '';
  let below = 0; let longest = 0;
  let cc = 0; let cp = 0; let c2cMax = 0;
  const cumC = []; const c2c = [];
  dates.forEach((d) => {
    const r = byDay[d];
    const m = mtmDay[d];
    if (m) {
      r.mtmMax = Math.max.apply(null, m.total);
      r.mtmMin = Math.min.apply(null, m.total);
      r.mtmMaxT = m.times[m.total.indexOf(r.mtmMax)];
      r.mtmMinT = m.times[m.total.indexOf(r.mtmMin)];
      m.total.forEach((v, i) => {
        const eq = cum + v;
        if (eq > peak) { peak = eq; below = 0; } else { below += 1; if (below > longest) longest = below; }
        if (eq - peak < maxDd) { maxDd = eq - peak; ddAt = d + ' ' + m.times[i]; }
      });
    }
    cum += r.net;
    r.cum = cum;
    if (cum > peak) { peak = cum; below = 0; }
    if (cum - peak < maxDd) { maxDd = cum - peak; ddAt = d; }
    cc += r.net; cp = Math.max(cp, cc);
    r.c2c = cc - cp;
    c2cMax = Math.min(c2cMax, r.c2c);
    cumC.push(cc); c2c.push(r.c2c);
  });
  const ddSource = mtmDays === dates.length ? 'minute' : mtmDays ? 'mixed' : 'closed';
  // [DAYBASIS_DD_V1] max drawdown always on DAY basis (close-to-close net P&L), same as bulk check
  { let ddW = 0; let ddD = ''; dates.forEach((d, i) => { if (c2c[i] < ddW) { ddW = c2c[i]; ddD = d; } }); maxDd = ddW; ddAt = ddD; }

  const dayRows = dates.map((d) => byDay[d]);
  const dayNets = dayRows.map((r) => r.net);
  const net = sum(dayNets);
  const gross = sum(dayRows.map((r) => r.gross));
  const chg = sum(dayRows.map((r) => r.chg));
  const pfSum = sum(strats.map((s) => num(s.margin)));
  const pfPeak = pfPeakMargin(strats);
  const capital = capOverride > 0 ? capOverride : (pfPeak > 0 ? (pfSum > 0 ? Math.min(pfPeak, pfSum) : pfPeak) : pfSum); // [PORTFOLIO_PEAK_CAP v1]
  const roc = capital ? (100 * net) / capital : null;

  const dStats = tstats(dayNets);
  const nets = all.map((x) => x.t[T_NET]);
  const tS = tstats(nets);
  const st = streaks(nets);
  const durs = all.map((x) => { const a = minsOf(x.t[T_ET]); const b = minsOf(x.t[T_XT]); return a !== null && b !== null && b >= a ? b - a : null; }).filter((v) => v !== null);
  const avgTradeMin = durs.length ? sum(durs) / durs.length : null;
  const mean = dayNets.length ? net / dayNets.length : 0;
  const sdv = dayNets.length > 1 ? Math.sqrt(sum(dayNets.map((v) => (v - mean) * (v - mean))) / (dayNets.length - 1)) : 0;
  const dsd = Math.sqrt(sum(dayNets.map((v) => Math.min(0, v) * Math.min(0, v))) / (dayNets.length || 1));
  const sharpe = dayNets.length > 1 && sdv ? (mean / sdv) * Math.sqrt(252) : null;
  const sortino = dayNets.length > 1 && dsd ? (mean / dsd) * Math.sqrt(252) : null;
  const best = dayRows.reduce((a, r) => (!a || r.net > a.net ? r : a), null);
  const worst = dayRows.reduce((a, r) => (!a || r.net < a.net ? r : a), null);

  // expectancy ratio + Edge score (0-100)
  /* PFDAY_V1 */ // longest stretch (trading days) the closed-day equity stayed under its peak
  let ddDays = 0; let ddRun = 0; let ddPk = 0; let ddCc = 0;
  dayNets.forEach((v) => { ddCc += v; if (ddCc >= ddPk) { ddPk = ddCc; ddRun = 0; } else { ddRun += 1; if (ddRun > ddDays) ddDays = ddRun; } });
  const expRatio = dStats.avgLoss ? mean / Math.abs(dStats.avgLoss) : null; // day basis
  const recov = maxDd ? net / Math.abs(maxDd) : null;
  const c01 = (x) => Math.max(0, Math.min(1, x));
  const edge = dates.length < 2 ? null : Math.min(net > 0 ? 100 : 39, Math.round( /* EDGE7_V1 */
    25 * (recov === null ? (net > 0 ? 1 : 0) : c01(recov / 5)) +
    20 * (dStats.pf === null ? (dStats.wins ? 1 : 0) : c01((dStats.pf - 1) / 2)) +
    15 * c01(dStats.winRate / 100) +
    10 * (expRatio === null ? (net > 0 ? 1 : 0) : c01(expRatio)) +
    10 * ((dStats.avgLoss ? dStats.avgWin / Math.abs(dStats.avgLoss) : null) === null ? (dStats.wins ? 1 : 0) : c01(((dStats.avgLoss ? dStats.avgWin / Math.abs(dStats.avgLoss) : null)) / 2)) +
    10 * (sharpe === null ? 0 : c01(sharpe / 4)) +
    10 * c01(Math.min(all.length / 100, dates.length / 60))
  ));
  const edgeGrade = edge === null ? 'Not scored: needs 2+ trading days' : edge >= 75 ? 'Elite' : edge >= 60 ? 'Strong' : edge >= 40 ? 'Average' : 'Weak';

  // per strategy
  let running = 0;
  const arrs = strats.map((s, si) => dates.map((d) => num(sd[si][d])));
  const sStats = strats.map((s, si) => {
    const tr = all.filter((x) => x.si === si).map((x) => x.t[T_NET]);
    const ts = tstats(tr);
    const arr = arrs[si];
    running = 0;
    const cumS = arr.map((v) => (running += v));
    const total = sum(arr);
    const traded = dates.filter((d) => sd[si][d] !== undefined);
    const wd = traded.filter((d) => sd[si][d] > 0).length;
    return {
      name: s.name, color: s.color, margin: num(s.margin), net: total, trades: ts.n,
      tradeWinRate: ts.winRate, pf: ts.pf, dd: closedDd(arr), arr, cum: cumS,
      dayWinRate: traded.length ? (100 * wd) / traded.length : 0, activeDays: traded.length,
      roi: num(s.margin) ? (100 * total) / num(s.margin) : null,
      contrib: net ? (100 * total) / net : 0,
    };
  });
  const sumDd = sum(sStats.map((s) => s.dd));
  const corr = arrs.map(() => new Array(arrs.length).fill(0));
  for (let ci = 0; ci < arrs.length; ci++) { corr[ci][ci] = 1; for (let cj = ci + 1; cj < arrs.length; cj++) { const cv = pearson(arrs[ci], arrs[cj]); corr[ci][cj] = cv; corr[cj][ci] = cv; } }
  const offd = [];
  corr.forEach((row, i) => row.forEach((v, j) => { if (j > i) offd.push(v); }));
  const avgCorr = offd.length ? sum(offd) / offd.length : 0;

  // breakdowns
  const weekday = groupStats(all, (r) => DOW[dowOf(r.t[T_DATE])]).sort((a, b) => DOW.indexOf(a.key) - DOW.indexOf(b.key));
  const dte = groupStats(all, (r) => r.t[T_DTE]).sort((a, b) => Number(a.key) - Number(b.key));
  const hours = groupStats(all.filter((r) => r.t[T_ET]), (r) => r.t[T_ET].slice(0, 2)).sort((a, b) => (a.key < b.key ? -1 : 1));
  const sides = groupStats(all, (r) => (/CE$/.test(r.t[T_TICK]) ? 'CE' : /PE$/.test(r.t[T_TICK]) ? 'PE' : 'Other'));
  const rc = {};
  all.forEach((r) => { const k = r.t[T_REASON] || 'Unknown'; rc[k] = (rc[k] || 0) + 1; });
  const reasons = Object.keys(rc).map((k) => ({ key: k, count: rc[k], share: (100 * rc[k]) / all.length })).sort((a, b) => b.count - a.count);

  // monthly / yearly / calendar
  const monthly = {};
  const calendar = {};
  dayRows.forEach((r) => { const k = r.date.slice(0, 7); monthly[k] = (monthly[k] || 0) + r.net; calendar[r.date] = r.net; });
  const yearsList = Array.from(new Set(dates.map((d) => d.slice(0, 4)))).sort();
  const yearly = yearsList.map((y) => {
    const rows = dayRows.filter((r) => r.date.startsWith(y));
    const vals = rows.map((r) => r.net);
    let c = 0; let p = 0; let dd = 0; let inDd = 0;
    vals.forEach((v) => { c += v; p = Math.max(p, c); dd = Math.min(dd, c - p); if (c < p) inDd += 1; });
    const n = sum(vals);
    return { year: y, net: n, roi: capital ? (100 * n) / capital : null, ddPct: capital ? (100 * dd) / capital : null, dd, daysInDd: inDd, retDd: dd ? n / Math.abs(dd) : null };
  });

  // cumulative per trade
  let rc2 = 0;
  const trades = all.map((x, i) => { rc2 += x.t[T_NET]; return { n: i + 1, si: x.si, t: x.t, cum: rc2 }; });

  // insights
  const ins = [];
  const nTr = all.length;
  const nD = dates.length;
  ins.push([net >= 0 ? 'GOOD' : 'WATCH', 'The portfolio ' + (net >= 0 ? 'made ' : 'lost ') + inr(Math.abs(net)) + ' after all charges over ' + nTr + ' trades on ' + nD + ' trading day(s), combining ' + strats.length + ' strategies.']);
  if (nD < 60) ins.push(['WATCH', 'Small sample (' + nTr + ' trades, ' + nD + ' day(s)). Results can be luck. Test at least 6-12 months before trusting them.']);
  if (dStats.pf !== null) ins.push([dStats.pf >= 1.5 ? 'GOOD' : dStats.pf < 1 ? 'WATCH' : 'INFO', 'Profit factor (day basis) ' + dStats.pf.toFixed(2) + ': for every Rs 1 lost on losing days, the portfolio earned Rs ' + dStats.pf.toFixed(2) + ' on winning days. (Above 1.5 is healthy.)']);
  else ins.push(['GOOD', 'No losing days in this period.']);
  ins.push(['INFO', 'Day win rate ' + dStats.winRate.toFixed(0) + '% with average win day ' + inr(dStats.avgWin) + ' vs average loss day ' + inr(Math.abs(dStats.avgLoss)) + '. Expectancy = ' + inr(mean) + ' per day.']);
  if (edge === null) ins.push(['INFO', 'Edge Score not given: only 1 trading day. It needs 2 or more trading days.']);
  else ins.push([edge >= 60 ? 'GOOD' : edge < 40 ? 'WATCH' : 'INFO', 'Edge Score ' + edge + '/100 (' + edgeGrade + ') on ' + nD + ' trading day(s), all on day basis. Built from recovery factor (net / max drawdown), profit factor, day win rate, expectancy ratio and Sharpe.']);
  if (maxDd < 0) ins.push(['INFO', 'Worst drawdown (peak to bottom) was ' + inr(Math.abs(maxDd)) + (ddAt ? ' (low on ' + fmtDate(ddAt.slice(0, 10)) + ')' : '') + (net > 0 ? '. Net profit is ' + (net / Math.abs(maxDd)).toFixed(1) + 'x the worst drawdown.' : '.') + ' (day basis, close-to-close)']);
  ins.push(['INFO', 'Longest winning streak ' + st.mw + ' trades, longest losing streak ' + st.ml + ' trades.']);
  if (strats.length > 1 && sumDd < 0 && maxDd < 0) {
    const ben = (1 - Math.abs(maxDd) / Math.abs(sumDd)) * 100;
    ins.push([ben > 0 ? 'GOOD' : 'WATCH', 'Portfolio max drawdown is ' + Math.abs(ben).toFixed(0) + '% ' + (ben > 0 ? 'lower' : 'higher') + ' than the sum of the individual strategy drawdowns.']);
  }
  if (offd.length) ins.push([avgCorr > 0.6 ? 'WATCH' : 'GOOD', 'Average daily P&L correlation between strategies is ' + avgCorr.toFixed(2) + (avgCorr > 0.6 ? '. They move together, so diversification is limited.' : '. Good diversification.')]);
  const topS = sStats.slice().sort((a, b) => b.net - a.net)[0];
  if (strats.length > 1 && net > 0 && topS && topS.contrib > 60) ins.push(['WATCH', topS.name + ' contributes ' + topS.contrib.toFixed(0) + '% of the total profit. The portfolio depends heavily on it.']);
  if (strats.length > 1) sStats.filter((s) => s.net < 0).forEach((s) => ins.push(['WATCH', s.name + ' lost ' + inr(Math.abs(s.net)) + ' in this period and is dragging the portfolio.']));
  if (hours.length > 1) {
    const bh = hours.slice().sort((a, b) => b.net - a.net)[0];
    const wh = hours.slice().sort((a, b) => a.net - b.net)[0];
    ins.push(['INFO', 'Best entry hour: ' + bh.key + ':00-' + bh.key + ':59 (' + inr(bh.net) + '). Weakest entry hour: ' + wh.key + ':00-' + wh.key + ':59 (' + inr(wh.net) + ').']);
  }
  const ce = sides.find((s) => s.key === 'CE');
  const pe = sides.find((s) => s.key === 'PE');
  if (ce && pe) ins.push(['INFO', 'PE legs earned ' + inr(pe.net) + ' (' + pe.winRate.toFixed(0) + '% win) vs CE legs ' + inr(ce.net) + ' (' + ce.winRate.toFixed(0) + '% win).']);
  if (reasons.length) ins.push(['INFO', 'How trades ended: ' + reasons.map((r) => r.key + ' ' + r.share.toFixed(0) + '%').join(', ') + '.']);
  if (mismatch && !(common && mismatch)) ins.push(['WATCH', 'The strategies cover different date ranges, so the combined curve is not a true same-period portfolio. Use "Common period only".']);

  return {
    empty: false, dates, days: dayRows, mismatch, lo: dates[0], hi: dates[dates.length - 1],
    net, gross, chg, capital, roc, nTrades: nTr, nDays: nD,
    tS, dS: dStats, st, avgTradeMin, sharpe, sortino, best, worst,
    maxDd, ddAt, ddMin: mtmDays ? longest : null, ddDays, ddSource, c2cMax, mtmDays,
    recovery: recov,
    expRatio, edge, edgeGrade,
    cumC, c2c, strats: sStats, corr, avgCorr, sumDd,
    ddBenefit: sumDd && maxDd ? (1 - Math.abs(maxDd) / Math.abs(sumDd)) * 100 : null,
    weekday, dte, hours, sides, reasons, monthly, calendar, yearly, years: yearsList,
    mtmDay, estDay, tradesByDay, tbS: tb, trades, insights: ins,
    expectancyDay: nD ? net / nD : 0,
  };
};

/* ---------- overall MTM stop-loss / target simulator (combined portfolio) ---------- */
export const simulateOverall = (A, sl, tp) => { /* SIM_CSV_V2 */
  const slv = Number(sl) > 0 ? Number(sl) : 0;
  const tpv = Number(tp) > 0 ? Number(tp) : 0;
  const active = !!(slv || tpv);
  let cum = 0; let peak = 0; let dd = 0;
  let slDays = 0; let tpDays = 0; let simDays = 0;
  let below = 0; let longest = 0;
  const rows = [];
  const cumSim = [];
  A.days.forEach((r) => {
    const m = A.mtmDay[r.date];
    let net = r.net; let hit = ''; let at = ''; let sim = false;
    let chg = r.chg; let trades = r.trades; let xm = null;
    if (m) {
      let idx = -1;
      if (active) {
        for (let i = 0; i < m.total.length; i++) {
          const v = m.total[i];
          if (slv && v <= -slv) { idx = i; hit = 'SL'; break; }
          if (tpv && v >= tpv) { idx = i; hit = 'TP'; break; }
        }
        sim = true;
      }
      const end = idx >= 0 ? idx : m.total.length - 1;
      for (let i = 0; i <= end; i++) {
        const eq = cum + (i === idx ? (hit === 'SL' ? -slv : tpv) : m.total[i]); // EXACT_EXIT_V1
        if (eq > peak) { peak = eq; below = 0; } else { below += 1; if (below > longest) longest = below; }
        if (eq - peak < dd) dd = eq - peak;
      }
      if (idx >= 0) {
        at = m.times[idx]; xm = hit === 'SL' ? -slv : tpv;
        const taken = (A.tradesByDay[r.date] || []).filter((t) => !t[T_ET] || t[T_ET] <= at);
        chg = taken.reduce((s, t) => s + t[T_CHG], 0);
        trades = taken.length;
        net = xm - chg;
        if (hit === 'SL') slDays += 1; else tpDays += 1;
      }
      if (sim) simDays += 1;
    }
    cum += net;
    if (cum > peak) { peak = cum; below = 0; }
    if (cum - peak < dd) dd = cum - peak;
    cumSim.push(cum);
    rows.push({ date: r.date, orig: r.net, net, delta: net - r.net, hit, at, sim, cum, chg, trades, gross: net + chg, origChg: r.chg, origGross: r.net + r.chg, origTrades: r.trades, mtmAt: xm });
  });
  const ds = tstats(rows.map((x) => x.net));
  return { active, slv, tpv, rows, cumSim, dip: A.mtmDays ? longest : null, net: cum, maxDd: dd, slDays, tpDays, simDays, totalDays: A.days.length, winRate: ds.winRate, pf: ds.pf, losses: ds.losses };
};

// DEEP_SWEEP_V1: dense SL / target levels (start, start+step, ...), max 14 per side
export const sweepLevels = (maxVal, start, step, cap) => { // DEEP_SWEEP_V2: even steps, max 20 levels
  const lim = cap || 20;
  const s0 = Math.max(500, Number(start) || 1000);
  const st = Math.max(500, Number(step) || 1000);
  const top = Math.max(maxVal || 0, s0);
  const out = [0];
  for (let v = s0; v < top + st - 1e-9 && out.length <= lim; v += st) out.push(v);
  return out;
};

// STRAT_SIM_V1: per-strategy MTM stop-loss / target simulator (uses the strategy's own minute line)
export const simulateStrategy = (A, si, sl, tp) => {
  const slv = Number(sl) > 0 ? Number(sl) : 0;
  const tpv = Number(tp) > 0 ? Number(tp) : 0;
  const active = !!(slv || tpv);
  const tbd = (A.tbS && A.tbS[si]) || {};
  let cum = 0; let peak = 0; let dd = 0;
  let slDays = 0; let tpDays = 0; let simDays = 0;
  const rows = [];
  let usedHL = false; // [INTRABAR_SERIES_V1]
  A.days.forEach((r) => {
    const trs = tbd[r.date] || [];
    if (!trs.length) return;
    const origChg = trs.reduce((s, t) => s + t[T_CHG], 0);
    const origNet = trs.reduce((s, t) => s + t[T_NET], 0);
    let net = origNet; let chg = origChg; let trades = trs.length;
    let hit = ''; let at = ''; let xm = null; let sim = false;
    const m = A.mtmDay[r.date];
    const ln = m && m.lines ? m.lines.find((l) => l.si === si) : null;
    const v = ln && ln.v && m.times && ln.v.length === m.times.length ? ln.v : null;
    if (v) {
      let idx = -1;
      if (active) {
        sim = true;
        const _lo = ln.lo && ln.lo.length === v.length ? ln.lo : null; // [INTRABAR_SERIES_V1] engine-style worst / best MTM
        const _hi = ln.hi && ln.hi.length === v.length ? ln.hi : null;
        if (_lo && _hi) usedHL = true;
        for (let i = 0; i < v.length; i++) {
          const x = v[i];
          if (typeof x !== 'number' || !isFinite(x)) continue;
          const xl = _lo && typeof _lo[i] === 'number' ? _lo[i] : x;
          const xh = _hi && typeof _hi[i] === 'number' ? _hi[i] : x;
          if (slv && xl <= -slv) { idx = i; hit = 'SL'; break; }
          if (tpv && xh >= tpv) { idx = i; hit = 'TP'; break; }
        }
      }
      const end = idx >= 0 ? idx : v.length - 1;
      for (let i = 0; i <= end; i++) {
        const x = v[i];
        if (typeof x !== 'number' || !isFinite(x)) continue;
        const eq = cum + (i === idx ? (hit === 'SL' ? -slv : tpv) : x);
        if (eq > peak) peak = eq;
        if (eq - peak < dd) dd = eq - peak;
      }
      if (idx >= 0) {
        at = m.times[idx]; xm = hit === 'SL' ? -slv : tpv;
        const taken = trs.filter((t) => !t[T_ET] || t[T_ET] <= at);
        chg = taken.reduce((s, t) => s + t[T_CHG], 0);
        trades = taken.length;
        net = xm - chg;
        if (hit === 'SL') slDays += 1; else tpDays += 1;
      }
      if (sim) simDays += 1;
    }
    cum += net;
    if (cum > peak) peak = cum;
    if (cum - peak < dd) dd = cum - peak;
    rows.push({ date: r.date, orig: origNet, net, delta: net - origNet, hit, at, sim, chg, trades, origTrades: trs.length, mtmAt: xm, cum });
  });
  return { active, slv, tpv, rows, net: cum, maxDd: dd, slDays, tpDays, simDays, days: rows.length, intrabar: usedHL }; // [INTRABAR_SERIES_V1]
};

// RULES_FIX_V2: strategy exits after the overall exit are dropped; gross MTM + charges exposed per day
export const simulateRules = (A, rules, osl, otp) => {
  const oslv = Number(osl) > 0 ? Number(osl) : 0;
  const otpv = Number(otp) > 0 ? Number(otp) : 0;
  const ruled = Object.keys(rules || {}).filter((k) => rules[k] && (Number(rules[k].sl) > 0 || Number(rules[k].tp) > 0)).map(Number);
  const active = ruled.length > 0 || !!oslv || !!otpv;
  let cum = 0; let peak = 0; let dd = 0;
  let stratExitDays = 0; let ovSl = 0; let ovTp = 0; let simDays = 0;
  const hits = {};
  const rows = [];
  A.days.forEach((r) => {
    const m = A.mtmDay[r.date];
    let net = r.net; let chg = r.chg; let trades = r.trades;
    let gross = r.net + r.chg;
    let hit = ''; let at = ''; let xm = null; let sim = false; let exitsTxt = '';
    if (m && active && m.total && m.times) {
      sim = true; simDays += 1;
      const n = m.total.length;
      const adj = m.total.slice();
      const found = [];
      ruled.forEach((si) => {
        const ln = m.lines ? m.lines.find((l) => l.si === si) : null;
        if (!ln || !ln.v || ln.v.length !== n) return;
        const rl = rules[si];
        const sl = Number(rl.sl) || 0; const tp = Number(rl.tp) || 0;
        let e = -1; let why = '';
        const _lo = ln.lo && ln.lo.length === n ? ln.lo : null; // [INTRABAR_SERIES_V1]
        const _hi = ln.hi && ln.hi.length === n ? ln.hi : null;
        for (let i = 0; i < n; i++) {
          const x = ln.v[i];
          if (typeof x !== 'number' || !isFinite(x)) continue;
          const xl = _lo && typeof _lo[i] === 'number' ? _lo[i] : x;
          const xh = _hi && typeof _hi[i] === 'number' ? _hi[i] : x;
          if (sl && xl <= -sl) { e = i; why = 'SL'; break; }
          if (tp && xh >= tp) { e = i; why = 'TP'; break; }
        }
        if (e < 0) return;
        const fz = why === 'SL' ? -sl : tp;
        for (let i = e; i < n; i++) { const x = ln.v[i]; if (typeof x === 'number' && isFinite(x)) adj[i] += fz - x; }
        found.push({ si, e, why });
      });
      let idx = -1;
      for (let i = 0; i < n; i++) {
        if (oslv && adj[i] <= -oslv) { idx = i; hit = 'SL'; break; }
        if (otpv && adj[i] >= otpv) { idx = i; hit = 'TP'; break; }
      }
      // a strategy exit that would happen after the overall exit never happens
      const kept = (idx >= 0 ? found.filter((x) => x.e <= idx) : found).sort((a, b) => a.e - b.e);
      const exitAt = {};
      const parts = [];
      kept.forEach((x) => {
        exitAt[x.si] = m.times[x.e];
        const h = hits[x.si] || { sl: 0, tp: 0 };
        if (x.why === 'SL') h.sl += 1; else h.tp += 1;
        hits[x.si] = h;
        parts.push((A.strats[x.si] ? A.strats[x.si].name : x.si) + ' ' + x.why + ' ' + m.times[x.e]);
      });
      const end = idx >= 0 ? idx : n - 1;
      for (let i = 0; i <= end; i++) {
        const eq = cum + (i === idx ? (hit === 'SL' ? -oslv : otpv) : adj[i]);
        if (eq > peak) peak = eq;
        if (eq - peak < dd) dd = eq - peak;
      }
      if (idx >= 0) { at = m.times[idx]; xm = hit === 'SL' ? -oslv : otpv; if (hit === 'SL') ovSl += 1; else ovTp += 1; }
      if (kept.length) stratExitDays += 1;
      exitsTxt = parts.join('; ');
      if (kept.length || idx >= 0) {
        chg = 0; trades = 0;
        Object.keys(A.tbS || {}).forEach((k) => {
          const trs = (A.tbS[k] && A.tbS[k][r.date]) || [];
          let cut = exitAt[k];
          if (at && (!cut || at < cut)) cut = at;
          const taken = cut ? trs.filter((t) => !t[T_ET] || t[T_ET] <= cut) : trs;
          chg += taken.reduce((s, t) => s + t[T_CHG], 0);
          trades += taken.length;
        });
        gross = idx >= 0 ? xm : adj[end];
        net = gross - chg;
      }
    }
    cum += net;
    if (cum > peak) peak = cum;
    if (cum - peak < dd) dd = cum - peak;
    rows.push({ date: r.date, orig: r.net, net, delta: net - r.net, hit, at, sim, chg, gross, trades, origTrades: r.trades, mtmAt: xm, cum, exits: exitsTxt });
  });
  return { active, rows, net: cum, maxDd: dd, stratExitDays, ovSl, ovTp, simDays, hits, ruled };
};

export const sweepStrategy = (A, si, gStart, gStep) => {
  const lows = []; const highs = [];
  Object.keys(A.mtmDay || {}).forEach((d) => {
    const m = A.mtmDay[d];
    const ln = m && m.lines ? m.lines.find((l) => l.si === si) : null;
    if (!ln || !ln.v || !ln.v.length) return;
    const vv = ln.v.filter((x) => typeof x === 'number' && isFinite(x));
    if (!vv.length) return;
    const _okn = (x) => typeof x === 'number' && isFinite(x); // [INTRABAR_SERIES_V1]
    lows.push(Math.min.apply(null, vv.concat(ln.lo ? ln.lo.filter(_okn) : [])));
    highs.push(Math.max.apply(null, vv.concat(ln.hi ? ln.hi.filter(_okn) : [])));
  });
  if (!lows.length) return null;
  const bs = Math.abs(Math.min(0, Math.min.apply(null, lows)));
  const bt = Math.max(0, Math.max.apply(null, highs));
  const sls = sweepLevels(bs, gStart, gStep);
  const tps = sweepLevels(bt, gStart, gStep);
  const cells = sls.map((s) => tps.map((t) => simulateStrategy(A, si, s, t)));
  let best = cells[0][0].net; let bi = 0; let bj = 0;
  cells.forEach((row, i) => row.forEach((c, j) => { if (c.net > best) { best = c.net; bi = i; bj = j; } }));
  return { sls, tps, cells, best, bestS: sls[bi], bestT: tps[bj], bestCell: cells[bi][bj], base: cells[0][0] };
};

/* ---------- minimal .xlsx writer (no extra npm package needed) ---------- */
const CRC_T = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const u16 = (v) => [v & 255, (v >>> 8) & 255];
const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

const zipStore = (files) => {
  const enc = new TextEncoder();
  const parts = []; const central = [];
  let offset = 0;
  files.forEach((f) => {
    const nm = enc.encode(f.name);
    const data = enc.encode(f.text);
    const crc = crc32(data);
    const head = Uint8Array.from([0x50, 0x4b, 3, 4].concat(u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(nm.length), u16(0)));
    parts.push(head, nm, data);
    central.push(Uint8Array.from([0x50, 0x4b, 1, 2].concat(u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(nm.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset))), nm);
    offset += head.length + nm.length + data.length;
  });
  let csz = 0;
  central.forEach((c) => { csz += c.length; });
  const end = Uint8Array.from([0x50, 0x4b, 5, 6].concat(u16(0), u16(0), u16(files.length), u16(files.length), u32(csz), u32(offset), u16(0)));
  return new Blob(parts.concat(central, [end]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
};

const colName = (i) => { let s = ''; let n = i + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const xesc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

// cell = plain value | { v, s }  (s: 1 header, 2 money 0.00, 3 bold)
const sheetXml = (sh) => {
  let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
  x += '<sheetViews><sheetView workbookViewId="0">' + (sh.head ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '') + '</sheetView></sheetViews>';
  if (sh.widths) x += '<cols>' + sh.widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>';
  x += '<sheetData>';
  sh.rows.forEach((row, ri) => {
    x += '<row r="' + (ri + 1) + '">';
    row.forEach((c, ci) => {
      if (c === null || c === undefined || c === '') return;
      let v = c; let st = 0;
      if (c && typeof c === 'object') { v = c.v; st = c.s || 0; }
      if (sh.head && ri === 0 && st === 0) st = 1;
      const ref = colName(ci) + (ri + 1);
      if (typeof v === 'number' && isFinite(v)) x += '<c r="' + ref + '" s="' + st + '"><v>' + v + '</v></c>';
      else x += '<c r="' + ref + '" s="' + st + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(v) + '</t></is></c>';
    });
    x += '</row>';
  });
  return x + '</sheetData></worksheet>';
};

const buildXlsx = (sheets) => {
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const names = sheets.map((s, i) => String(s.name).replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet' + (i + 1));
  const files = [];
  files.push({ name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' });
  files.push({ name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' });
  files.push({ name: 'xl/workbook.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook ' + NS + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + names.map((n, i) => '<sheet name="' + xesc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>' });
  files.push({ name: 'xl/_rels/workbook.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' });
  files.push({ name: 'xl/styles.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet ' + NS + '><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F1B2D"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' });
  sheets.forEach((s, i) => files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: sheetXml(s) }));
  return zipStore(files);
};

// [dl_progress v1] download button: spinner + seconds timer, ignores repeat clicks while the file is being built
const DlButton = ({ onRun, label, busyLabel, className, style }) => {
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const [lock] = useState(() => ({ on: false, gone: false }));
  useEffect(() => {
    lock.gone = false;
    return () => { lock.gone = true; };
  }, [lock]);
  useEffect(() => {
    if (!busy) { setSecs(0); return undefined; }
    const t0 = Date.now();
    const id = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);
  const click = async () => {
    if (lock.on) return;
    lock.on = true;
    setBusy(true);
    try { await onRun(); } finally { lock.on = false; if (!lock.gone) setBusy(false); }
  };
  return (
    <button type="button" onClick={click} disabled={busy} aria-busy={busy} className={className + (busy ? ' opacity-70' : '')} style={style}>
      {busy ? (<span className="inline-flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-full border-2 border-current border-t-transparent animate-spin" />{(busyLabel || 'Preparing file...') + ' ' + secs + 's'}</span>) : label}
    </button>
  );
};

const saveBlob = (fileName, blob) => {
  const a = document.createElement('a');
  const href = URL.createObjectURL(blob);
  a.href = href;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
};

const nv = (v, d = 2) => (v === null || v === undefined || isNaN(v) ? 'n/a' : Math.round(v * Math.pow(10, d)) / Math.pow(10, d));
const mc = (v) => ({ v: round2(num(v)), s: 2 });

const fullSheets = (A) => {
  const basis = A.ddSource === 'minute' ? 'minute-by-minute MTM' : A.ddSource === 'mixed' ? 'minute MTM where available' : 'closed trades only';
  const summary = [
    ['Metric', 'Value'],
    ['Period', fmtDate(A.lo) + ' to ' + fmtDate(A.hi)],
    ['Trading days', A.nDays], ['Strategies combined', A.strats.length], ['Total trades', A.nTrades],
    ['Net P&L', mc(A.net)], ['Gross P&L', mc(A.gross)], ['Charges & taxes', mc(A.chg)], ['Capital used', mc(A.capital)],
    ['Return on capital %', nv(A.roc)],
    ['Max drawdown', mc(A.maxDd)], ['Max drawdown % of capital', A.capital ? nv((100 * A.maxDd) / A.capital) : 'n/a'],
    ['Recovery factor (net / max DD)', nv(A.recovery)],
    ['Edge Score (0-100)', A.edge], ['Edge grade', A.edgeGrade], ['Edge score sample size', A.nTrades + ' trades / ' + A.nDays + ' day(s)' + (A.nDays < 60 ? ' (small sample)' : '')],
    ['Day win rate %', nv(A.dS.winRate)], ['Winning days', A.dS.wins], ['Losing days', A.dS.losses],
    ['Profit factor (days)', A.dS.pf === null ? 'No losing days' : nv(A.dS.pf)],
    ['Profit factor (trades)', A.tS.pf === null ? 'No losing trades' : nv(A.tS.pf)],
    ['Expectancy / day', mc(A.expectancyDay)], ['Expectancy / trade', mc(A.tS.n ? A.tS.net / A.tS.n : 0)],
    ['Expectancy ratio (days)', A.expRatio === null ? 'No losing days' : nv(A.expRatio)], ['Longest drawdown (trading days)', A.ddDays],
    ['Average win (trade)', mc(A.tS.avgWin)], ['Average loss (trade)', mc(A.tS.avgLoss)],
    ['Average win day', mc(A.dS.avgWin)], ['Average loss day', mc(A.dS.avgLoss)],
    ['Best day', mc(A.best.net)], ['Best day date', A.best.date], ['Worst day', mc(A.worst.net)], ['Worst day date', A.worst.date],
    ['Sharpe (daily, annualised)', nv(A.sharpe)], ['Sortino', nv(A.sortino)],
    ['Longest win streak (trades)', A.st.mw], ['Longest loss streak (trades)', A.st.ml],
    ['Avg strategy correlation', A.strats.length > 1 ? nv(A.avgCorr) : 'n/a'],
    ['Drawdown basis', basis ? 'Day close (net, close-to-close)' : 'Day close (net, close-to-close)'],
  ];
  const dayRows = [['Date', 'Day', 'DTE', 'Trades', 'Gross', 'Charges', 'Net', 'Cumulative', 'Close-to-close DD', 'Max profit MTM', 'At', 'Max loss MTM', 'At', 'First entry', 'Last exit']]
    .concat(A.days.map((r) => [r.date, DOW[dowOf(r.date)].slice(0, 3), r.dte === null ? '' : r.dte, r.trades, mc(r.gross), mc(r.chg), mc(r.net), mc(r.cum), mc(r.c2c), r.mtmMax === undefined ? '' : mc(r.mtmMax), r.mtmMaxT || '', r.mtmMin === undefined ? '' : mc(r.mtmMin), r.mtmMinT || '', r.first, r.last]))
    .concat([[{ v: 'TOTAL', s: 3 }, '', '', { v: A.nTrades, s: 3 }, mc(A.gross), mc(A.chg), mc(A.net)]]);
  const tradeRows = [['#', 'Date', 'Strategy', 'Instrument', 'Qty', 'Entry time', 'Entry price', 'Exit time', 'Exit price', 'Exit reason', 'Gross', 'Charges', 'Net', 'Cumulative']]
    .concat(A.trades.map((r) => [r.n, r.t[T_DATE], A.strats[r.si].name, r.t[T_TICK], r.t[T_QTY], r.t[T_ET], r.t[T_EP], r.t[T_XT], r.t[T_XP], r.t[T_REASON], mc(r.t[T_GROSS]), mc(r.t[T_CHG]), mc(r.t[T_NET]), mc(r.cum)]));
  const stratRows = [['Strategy', 'Net P&L', 'Contribution %', 'Trades', 'Trade win %', 'Day win %', 'Profit factor', 'Max DD (closed)', 'Margin', 'ROI %']]
    .concat(A.strats.map((s) => [s.name, mc(s.net), nv(s.contrib, 1), s.trades, nv(s.tradeWinRate, 1), nv(s.dayWinRate, 1), s.pf === null ? 'n/a' : nv(s.pf), mc(s.dd), mc(s.margin), nv(s.roi)]));
  const monthRows = [['Month', 'Net P&L', 'ROI %']].concat(Object.keys(A.monthly).sort().map((k) => [k, mc(A.monthly[k]), A.capital ? nv((100 * A.monthly[k]) / A.capital) : 'n/a']));
  const yearRows = [['Year', 'Net P&L', 'ROI %', 'Max DD', 'Max DD %', 'Days in DD', 'Return / DD']].concat(A.yearly.map((y) => [y.year, mc(y.net), nv(y.roi), mc(y.dd), nv(y.ddPct), y.daysInDd, nv(y.retDd)]));
  const brk = [['Section', 'Key', 'Trades', 'Win %', 'Net P&L', 'Avg / trade']];
  [['Weekday', A.weekday], ['DTE', A.dte], ['Entry hour', A.hours], ['Option side', A.sides]].forEach((b) => b[1].forEach((r) => brk.push([b[0], r.key, r.trades, nv(r.winRate, 1), mc(r.net), mc(r.avg)])));
  A.reasons.forEach((r) => brk.push(['Exit reason', r.key, r.count, '', '', nv(r.share, 1) + '%']));
  const insRows = [['Level', 'Insight']].concat(A.insights.map((x) => [x[0], x[1]]));
  const out = [
    { name: 'Summary', rows: summary, head: true, widths: [34, 32] },
    { name: 'Day-wise', rows: dayRows, head: true, widths: [13, 7, 6, 8, 12, 11, 12, 13, 16, 14, 8, 14, 8, 11, 10] },
    { name: 'All Trades', rows: tradeRows, head: true, widths: [7, 12, 28, 26, 7, 10, 11, 10, 11, 14, 12, 11, 12, 13] },
    { name: 'Strategies', rows: stratRows, head: true, widths: [34, 13, 14, 8, 11, 10, 12, 15, 13, 9] },
    { name: 'Monthly', rows: monthRows, head: true, widths: [12, 14, 10] },
    { name: 'Yearly', rows: yearRows, head: true, widths: [8, 14, 10, 14, 10, 11, 12] },
    { name: 'Breakdown', rows: brk, head: true, widths: [14, 14, 9, 9, 14, 12] },
    { name: 'Insights', rows: insRows, head: true, widths: [9, 120] },
  ];
  if (A.strats.length <= 40) {
    out.push({ name: 'Correlation', head: true, widths: [34].concat(A.strats.map(() => 9)), rows: [[''].concat(A.strats.map((s, i) => (i + 1) + '. ' + String(s.name).slice(0, 14)))].concat(A.strats.map((s, i) => [(i + 1) + '. ' + s.name].concat(A.corr[i].map((v) => nv(v)))))});
  }
  return out;
};

const mtmSheets = (A) => {
  const dates = Array.from(new Set(Object.keys(A.mtmDay).concat(Object.keys(A.estDay || {})))).sort();
  const sumRows = [['Date', 'Day', 'Source', 'Highest MTM', 'At', 'Lowest MTM', 'At', 'Max DD (day)', 'MTM at close', 'Charges', 'Net P&L']];
  const minRows = [['Date', 'Time', 'Source', 'Portfolio MTM'].concat(A.strats.map((s) => s.name))];
  dates.forEach((d) => {
    const real = !!A.mtmDay[d];
    const m = real ? A.mtmDay[d] : A.estDay[d];
    const src = real ? 'Minute MTM' : 'Estimated (closed trades)';
    const hi = Math.max.apply(null, m.total);
    const lo = Math.min.apply(null, m.total);
    let pk = 0; let dd = 0;
    m.total.forEach((v) => { pk = Math.max(pk, v); dd = Math.min(dd, v - pk); });
    const row = A.days.find((r) => r.date === d);
    sumRows.push([d, DOW[dowOf(d)].slice(0, 3), src, mc(hi), m.times[m.total.indexOf(hi)], mc(lo), m.times[m.total.indexOf(lo)], mc(dd), mc(m.total[m.total.length - 1]), mc(row ? row.chg : 0), mc(row ? row.net : 0)]);
    const by = {};
    m.lines.forEach((l) => { by[l.si] = l.v; });
    m.times.forEach((tm, i) => {
      minRows.push([d, tm, src, m.total[i]].concat(A.strats.map((s, si) => (by[si] ? by[si][i] : ''))));
    });
  });
  return [
    { name: 'MTM Summary', rows: sumRows, head: true, widths: [13, 7, 26, 14, 8, 14, 8, 14, 14, 11, 12] },
    { name: 'Minute MTM', rows: minRows, head: true, widths: [13, 8, 26, 14].concat(A.strats.map(() => 16)) },
  ];
};

/* MTMBIG_V1: too many cells for one in-browser Excel sheet */
const mtmCells = (A) => {
  let n = 0;
  Object.keys(Object.assign({}, A.estDay, A.mtmDay)).forEach((d) => { n += (A.mtmDay[d] || A.estDay[d]).times.length; });
  return n * (A.strats.length + 4);
};

// CSV is returned as many small strings, so no single huge string is ever built
const mtmCsvParts = (A) => {
  const q = (v) => { const t = String(v === null || v === undefined ? '' : v); return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const parts = ['\uFEFF' + ['Date', 'Time', 'Source', 'Portfolio MTM'].concat(A.strats.map((s) => s.name)).map(q).join(',') + '\r\n'];
  Object.keys(Object.assign({}, A.estDay, A.mtmDay)).sort().forEach((d) => {
    const real = !!A.mtmDay[d];
    const m = real ? A.mtmDay[d] : A.estDay[d];
    const src = real ? 'Minute MTM' : 'Estimated (closed trades)';
    const by = {};
    m.lines.forEach((l) => { by[l.si] = l.v; });
    const lines = m.times.map((tm, i) => {
      const cells = [d, tm, src, m.total[i]];
      for (let si = 0; si < A.strats.length; si++) cells.push(by[si] ? by[si][i] : '');
      return cells.join(',');
    });
    parts.push(new Blob([lines.join('\r\n') + '\r\n'])); // one Blob per day keeps memory low
  });
  return parts;
};

/* ---------- UI atoms ---------- */
const Card = ({ children, className = '' }) => <div className={'bg-white rounded-xl border border-slate-200 ' + className}>{children}</div>;
const Title = ({ children, right }) => (
  <div className="flex items-center justify-between px-5 pt-4 pb-2">
    <h3 className="text-[13px] font-semibold uppercase tracking-wider text-slate-600">{children}</h3>
    {right}
  </div>
);
const Kpi = ({ label, value, sub, t }) => (
  <div className="bg-white rounded-xl border border-slate-200 px-3 py-2.5 min-w-0 hover:shadow-md hover:-translate-y-px transition">
    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">{label}</div>
    <div className="mt-1 text-[17px] leading-tight font-semibold tracking-tight truncate" style={{ color: t === 'pos' ? GREEN : t === 'neg' ? RED : NAVY }}>{value}</div>
    {sub ? <div className="mt-0.5 text-[10px] text-slate-400 truncate" title={sub}>{sub}</div> : null}
  </div>
);
const Row = ({ k, v, t }) => (
  <div className="flex items-center justify-between py-1.5 border-b border-slate-100 text-[12px]">
    <span className="text-slate-500">{k}</span>
    <span className="font-semibold text-right" style={{ color: t === 'pos' ? GREEN : t === 'neg' ? RED : NAVY }}>{v}</span>
  </div>
);
const Th = ({ children, right }) => <th className={'px-3 py-2 font-semibold whitespace-nowrap ' + (right ? 'text-right' : 'text-left')}>{children}</th>;
const Td = ({ children, right, t, bold }) => (
  <td className={'px-3 py-2 whitespace-nowrap ' + (right ? 'text-right ' : '') + (bold ? 'font-semibold ' : '')} style={{ color: t === 'pos' ? GREEN : t === 'neg' ? RED : '#334155' }}>{children}</td>
);

const AlgoLogo = ({ size = 38 }) => (
  <img src="/image/logo.png" alt="AlgoSay" width={size} height={size} style={{ width: size, height: size, borderRadius: Math.round(size * 0.26), objectFit: 'cover', boxShadow: '0 0 0 1px rgba(255,255,255,0.12)' }} />
);

const EquityLineCard = ({ labels, A, showStrat, setShowStrat, legend, tight }) => {
  const [off, setOff] = useState({});
  const [pOff, setPOff] = useState(false);
  const isOn = (si) => showStrat && !off[si];
  const clickStrat = (si) => {
    if (!showStrat) {
      const o = {};
      A.strats.forEach((s, i) => { if (i !== si) o[i] = true; });
      setOff(o);
      setShowStrat(true);
      return;
    }
    setOff((p) => ({ ...p, [si]: !p[si] }));
  };
  const allOn = () => { setOff({}); setPOff(false); setShowStrat(true); };
  const onlyPortfolio = () => { setOff({}); setPOff(false); setShowStrat(false); };
  const series = [];
  if (!pOff) series.push({ name: 'Portfolio', color: NAVY, bold: true, area: true, posneg: true, values: A.cumC });
  A.strats.forEach((s, si) => { if (isOn(si)) series.push({ name: s.name, color: s.color, values: s.cum }); });
  const chipCls = 'px-2.5 py-1 text-[11px] font-semibold rounded-full border cursor-pointer transition max-w-[220px] truncate ';
  const chipStyle = (on, color) => ({ background: on ? color : '#FFFFFF', color: on ? '#FFFFFF' : '#64748B', borderColor: on ? color : '#CBD5E1' });
  const btn = 'px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer';
  return (
    <Card>
      <Title right={<div className="flex gap-1.5"><button type="button" onClick={allOn} className={btn}>All lines</button><button type="button" onClick={onlyPortfolio} className={btn}>Portfolio only</button></div>}>Equity curve (daily, net of charges)</Title>
      <div className={(tight ? 'px-3 pb-1 ' : 'px-5 pb-2 ') + 'flex flex-wrap gap-1.5'}>
        <button type="button" onClick={() => setPOff((v) => !v)} className={chipCls} style={chipStyle(!pOff, NAVY)} title="Show or hide the combined portfolio line">Portfolio {inr(A.net)}</button>
        {A.strats.map((s, si) => (
          <button key={si} type="button" onClick={() => clickStrat(si)} className={chipCls} style={chipStyle(isOn(si), s.color)} title="Click to show or hide this strategy">
            {String(s.name).slice(0, 26) + '  ' + inr(s.net)}
          </button>
        ))}
      </div>
      <div className="px-3 pb-2">
        {series.length ? <LineChart labels={labels} series={series} w={tight ? 560 : 900} h={tight ? 200 : 300} /> : <div className="py-10 text-center text-[12px] text-slate-400">Select at least one line above.</div>}
      </div>
      <div className={tight ? 'hidden' : 'flex flex-wrap gap-4 px-5 pb-4'}>
        <span className="flex items-center gap-1.5 text-[11px] text-slate-600"><span className="w-3 h-1 rounded" style={{ background: GREEN }} /><span className="w-3 h-1 rounded -ml-1" style={{ background: RED }} />Portfolio (green above 0, red below 0)</span>
        <span className="text-[11px] text-slate-400">Click a strategy chip to show or hide its line.{legend && legend.length ? '' : ''}</span>
      </div>
    </Card>
  );
};

const MtmLineCard = ({ m, isEst, A, showStrat, setShowStrat }) => {
  const [off, setOff] = useState({});
  const [pOff, setPOff] = useState(false);
  const have = {};
  m.lines.forEach((l) => { have[l.si] = l; });
  const isOn = (si) => showStrat && !off[si];
  const clickStrat = (si) => {
    if (!have[si]) return;
    if (!showStrat) {
      const o = {};
      m.lines.forEach((l) => { if (l.si !== si) o[l.si] = true; });
      setOff(o);
      setShowStrat(true);
      return;
    }
    setOff((p) => ({ ...p, [si]: !p[si] }));
  };
  const allOn = () => { setOff({}); setPOff(false); setShowStrat(true); };
  const onlyPortfolio = () => { setOff({}); setPOff(false); setShowStrat(false); };
  const series = [];
  if (!pOff) series.push({ name: 'Portfolio', color: NAVY, bold: true, area: true, posneg: true, values: m.total });
  m.lines.forEach((l) => { if (isOn(l.si) && A.strats[l.si]) series.push({ name: A.strats[l.si].name, color: A.strats[l.si].color, values: l.v }); });
  const chipCls = 'px-2.5 py-1 text-[11px] font-semibold rounded-full border cursor-pointer transition max-w-[220px] truncate ';
  const chipStyle = (on, color) => ({ background: on ? color : '#FFFFFF', color: on ? '#FFFFFF' : '#64748B', borderColor: on ? color : '#CBD5E1' });
  const btn = 'px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer';
  return (
    <Card>
      <Title right={<div className="flex gap-1.5"><button type="button" onClick={allOn} className={btn}>All lines</button><button type="button" onClick={onlyPortfolio} className={btn}>Portfolio only</button></div>}>{isEst ? 'Day curve (estimated from closed trades)' : 'Day MTM, minute by minute'}</Title>
      <div className="px-5 pb-2 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setPOff((v) => !v)} className={chipCls} style={chipStyle(!pOff, NAVY)} title="Show or hide the combined portfolio line">Portfolio</button>
        {A.strats.map((s, si) => {
          const l = have[si];
          const last = l && l.v && l.v.length ? Number(l.v[l.v.length - 1]) : null;
          const on = !!l && isOn(si);
          return (
            <button key={si} type="button" onClick={() => clickStrat(si)} className={chipCls} style={{ ...chipStyle(on, s.color), opacity: l ? 1 : 0.45, cursor: l ? 'pointer' : 'not-allowed' }} title={l ? 'Click to show or hide this strategy' : 'No MTM line for this strategy on this day'}>
              {String(s.name).slice(0, 26) + (last !== null && isFinite(last) ? '  ' + inr(last) : '')}
            </button>
          );
        })}
      </div>
      <div className="px-3 pb-3">
        {series.length ? <LineChart labels={m.times} fmt={(s) => s} series={series} /> : <div className="py-10 text-center text-[12px] text-slate-400">Select at least one line above.</div>}
      </div>
      <div className="px-5 pb-4 text-[11px] text-slate-500 flex items-center gap-1.5"><span className="w-3 h-1 rounded" style={{ background: GREEN }} /><span className="w-3 h-1 rounded -ml-1" style={{ background: RED }} />Portfolio line: green above 0, red below 0. Click a strategy chip to show or hide its line.</div>
    </Card>
  );
};

const Gauge = ({ score, color }) => {
  const R = 34; const C = 2 * Math.PI * R;
  return (
    <svg width="92" height="92" viewBox="0 0 92 92">
      <circle cx="46" cy="46" r={R} stroke="rgba(255,255,255,0.14)" strokeWidth="8" fill="none" />
      <circle cx="46" cy="46" r={R} stroke={color} strokeWidth="8" fill="none" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(0, Math.min(100, score)) / 100)} transform="rotate(-90 46 46)" />
      <text x="46" y="51" textAnchor="middle" fontSize="22" fontWeight="700" fill="#fff">{score}</text>
    </svg>
  );
};

const Spark = ({ vals, color }) => {
  if (!vals || vals.length < 2) return null;
  const w = 260; const h = 64;
  const mn = Math.min(0, Math.min.apply(null, vals));
  const mx = Math.max(0, Math.max.apply(null, vals));
  const rg = mx - mn || 1;
  const pts = vals.map((v, i) => ((i * (w - 4)) / (vals.length - 1) + 2).toFixed(1) + ',' + (h - 4 - ((v - mn) / rg) * (h - 8)).toFixed(1));
  const zero = (h - 4 - ((0 - mn) / rg) * (h - 8)).toFixed(1);
  return (
    <svg viewBox={'0 0 ' + w + ' ' + h} width="260" height="64" className="max-w-full">
      <line x1="0" x2={w} y1={zero} y2={zero} stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
};

const LineChart = ({ labels, series, h = 300, fmt, w = 900 }) => {
  const W = w; const H = h; const L = 64; const R = 16; const T = 14; const B = 28;
  const [hv, setHv] = useState(null);
  const cid = useRef('lc' + Math.random().toString(36).slice(2, 8)).current;
  const n = labels.length;
  if (!n) return null;
  const f = fmt || ((s) => String(s).slice(5));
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
  const shown = series.slice(0, 8);
  const tw = 214; const th = 24 + shown.length * 15 + (series.length > shown.length ? 14 : 0);
  const tx = hv !== null ? (x(hv) > W / 2 ? x(hv) - tw - 10 : x(hv) + 10) : 0;
  const zy = y(0);
  return (
    <svg viewBox={'0 0 ' + W + ' ' + H} className="w-full h-auto select-none" style={w < 900 ? { maxHeight: Math.round(H * 1.2) } : undefined} onMouseMove={onMove} onMouseLeave={() => setHv(null)}>
      {ticks.map((tv, i) => (
        <g key={i}>
          <line x1={L} x2={W - R} y1={y(tv)} y2={y(tv)} stroke="#E5E9F0" />
          <text x={L - 8} y={y(tv) + 4} textAnchor="end" fontSize="11" fill="#7A869A">{compact(tv)}</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={zy} y2={zy} stroke="#B8C1CF" strokeDasharray="4 3" />
      {xl.map((i) => <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#7A869A">{f(labels[i])}</text>)}
      {series.map((s, si) => {
        if (s.posneg) {
          const d = path(s.values);
          const area = d + ' L' + x(n - 1) + ' ' + zy + ' L' + x(0) + ' ' + zy + ' Z';
          const idp = cid + 'p' + si; const idn = cid + 'n' + si;
          const sw = s.bold ? 2.6 : 1.4;
          return (
            <g key={si}>
              <defs>
                <clipPath id={idp}><rect x={L} y={T} width={W - L - R} height={Math.max(0, zy - T)} /></clipPath>
                <clipPath id={idn}><rect x={L} y={zy} width={W - L - R} height={Math.max(0, H - B - zy)} /></clipPath>
              </defs>
              {s.area ? <path d={area} fill={GREEN} opacity="0.14" clipPath={'url(#' + idp + ')'} /> : null}
              {s.area ? <path d={area} fill={RED} opacity="0.14" clipPath={'url(#' + idn + ')'} /> : null}
              <path d={d} fill="none" stroke={GREEN} strokeWidth={sw} strokeLinejoin="round" clipPath={'url(#' + idp + ')'} />
              <path d={d} fill="none" stroke={RED} strokeWidth={sw} strokeLinejoin="round" clipPath={'url(#' + idn + ')'} />
            </g>
          );
        }
        return (
          <g key={si}>
            {s.area ? <path d={path(s.values) + ' L' + x(n - 1) + ' ' + y(0) + ' L' + x(0) + ' ' + y(0) + ' Z'} fill={s.color} opacity="0.10" /> : null}
            <path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={s.bold ? 2.6 : 1.4} strokeLinejoin="round" opacity={s.bold ? 1 : 0.85} />
          </g>
        );
      })}
      {hv !== null ? (
        <g>
          <line x1={x(hv)} x2={x(hv)} y1={T} y2={H - B} stroke="#94A3B8" />
          {series.map((s, si) => <circle key={si} cx={x(hv)} cy={y(s.values[hv])} r="3.5" fill={s.posneg ? (s.values[hv] >= 0 ? GREEN : RED) : s.color} stroke="#fff" strokeWidth="1.5" />)}
          <rect x={tx} y={T + 4} width={tw} height={th} rx="8" fill={NAVY} opacity="0.96" />
          <text x={tx + 12} y={T + 20} fontSize="11" fill="#9FB0C8">{labels[hv]}</text>
          {shown.map((s, si) => (
            <g key={si}>
              <circle cx={tx + 16} cy={T + 33 + si * 15} r="3" fill={s.posneg ? (s.values[hv] >= 0 ? '#34D399' : '#F87171') : s.color} />
              <text x={tx + 26} y={T + 37 + si * 15} fontSize="11" fill="#fff">{String(s.name).slice(0, 18)}</text>
              <text x={tx + tw - 12} y={T + 37 + si * 15} fontSize="11" fill="#fff" textAnchor="end" fontWeight="600">{inr(s.values[hv])}</text>
            </g>
          ))}
          {series.length > shown.length ? <text x={tx + 12} y={T + 37 + shown.length * 15} fontSize="10" fill="#9FB0C8">{'+' + (series.length - shown.length) + ' more lines'}</text> : null}
        </g>
      ) : null}
    </svg>
  );
};

const MonthCal = ({ ym, dayNet, maxAbs }) => {
  const p = ym.split('-').map(Number);
  const first = new Date(Date.UTC(p[0], p[1] - 1, 1)).getUTCDay();
  const lead = (first + 6) % 7;
  const dim = new Date(Date.UTC(p[0], p[1], 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= dim; d++) cells.push({ d, v: dayNet[ym + '-' + pad2(d)] });
  let tot = 0; let cnt = 0;
  cells.forEach((c) => { if (c && c.v !== undefined) { tot += c.v; cnt += 1; } });
  return (
    <div className="border border-slate-200 rounded-lg p-3 bg-white">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[12px] font-semibold" style={{ color: NAVY }}>{MONTHS[p[1] - 1]} {p[0]}</span>
        <span className="text-[11px] font-semibold" style={{ color: tot >= 0 ? GREEN : RED }}>{cnt ? inr(tot) : ''}</span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-[9px] text-slate-400 mb-1 text-center">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => <span key={i}>{x}</span>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((c, i) => {
          if (!c) return <div key={i} />;
          const has = c.v !== undefined;
          const a = has ? Math.min(0.9, 0.2 + (Math.abs(c.v) / maxAbs) * 0.7) : 0;
          return (
            <div key={i} title={has ? ym + '-' + pad2(c.d) + ': ' + inr(c.v) : ''} className="h-7 rounded text-[10px] flex items-center justify-center font-medium" style={{ background: has ? (c.v >= 0 ? 'rgba(31,157,107,' + a + ')' : 'rgba(214,69,69,' + a + ')') : '#F1F5F9', color: has ? '#0F1B2D' : '#94A3B8' }}>{c.d}</div>
          );
        })}
      </div>
    </div>
  );
};

const downloadCsv = (fileName, header, rows) => {
  const q = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const body = [header.map(q).join(',')].concat(rows.map((r) => r.map(q).join(','))).join('\n');
  saveBlob(fileName, new Blob([body], { type: 'text/csv' }));
};

const TABS = ['Overview', 'Insights', 'Day-wise', 'Calendar', 'Monthly', 'Breakdown', 'Strategies', 'All Trades', 'Day MTM', 'Replay', 'Simulator'];
const INS_STYLE = { GOOD: 'bg-emerald-50 text-emerald-700 border-emerald-200', WATCH: 'bg-amber-50 text-amber-700 border-amber-200', INFO: 'bg-sky-50 text-sky-700 border-sky-200' };

/* ---------- overall MTM SL / Target simulator tab ---------- */
// day-basis metrics: the same function is used for both columns, so they compare like for like
const dayMetrics = (rows, maxDd, dip, capital) => {
  const nets = rows.map((r) => r.net);
  const n = nets.length;
  const net = sum(nets);
  const chg = sum(rows.map((r) => r.chg));
  const d = tstats(nets);
  const st = streaks(nets);
  const mean = n ? net / n : 0;
  const sdv = n > 1 ? Math.sqrt(sum(nets.map((v) => (v - mean) * (v - mean))) / (n - 1)) : 0;
  const dsd = Math.sqrt(sum(nets.map((v) => Math.min(0, v) * Math.min(0, v))) / (n || 1));
  const sharpe = n > 1 && sdv ? (mean / sdv) * Math.sqrt(252) : null;
  const recov = maxDd ? net / Math.abs(maxDd) : null;
  const expRatio = d.avgLoss ? mean / Math.abs(d.avgLoss) : null;
  const c01 = (x) => Math.max(0, Math.min(1, x));
  const edge = Math.round(
    30 * (recov === null ? (net > 0 ? 1 : 0) : c01(recov / 5)) +
    25 * (d.pf === null ? (d.wins ? 1 : 0) : c01((d.pf - 1) / 2)) +
    20 * c01(d.winRate / 100) +
    15 * (expRatio === null ? (net > 0 ? 1 : 0) : c01(expRatio)) +
    10 * (sharpe === null ? 0 : c01(sharpe / 4))
  );
  return {
    net, gross: net + chg, chg, roc: capital ? (100 * net) / capital : null,
    maxDd, ddPct: capital ? (100 * maxDd) / capital : null, dip, recov, edge,
    days: n, trades: sum(rows.map((r) => r.trades)), wins: d.wins, losses: d.losses, winRate: d.winRate,
    pf: d.pf, mean, expRatio, rr: d.avgLoss ? d.avgWin / Math.abs(d.avgLoss) : null,
    avgWin: d.wins ? d.avgWin : null, avgLoss: d.losses ? d.avgLoss : null,
    best: n ? Math.max(...nets) : null, worst: n ? Math.min(...nets) : null,
    mw: st.mw, ml: st.ml, sharpe, sortino: n > 1 && dsd ? (mean / dsd) * Math.sqrt(252) : null,
  };
};

// [key, label, format, better: 1 = higher is better, -1 = lower is better, 0 = neutral]
const SIM_METRICS = [
  ['net', 'Net P&L', 'inr', 1], ['gross', 'Gross P&L', 'inr', 1], ['chg', 'Charges & taxes', 'inr', -1], ['roc', 'Return on capital', 'pct', 1],
  ['maxDd', 'Max drawdown', 'inr', 1], ['ddPct', 'Max drawdown % of capital', 'pct', 1], ['dip', 'Longest dip (minutes)', 'int', -1], ['recov', 'Recovery factor', 'dec', 1],
  ['edge', 'Edge score (day basis, of 100)', 'int', 1], ['days', 'Trading days', 'int', 0], ['trades', 'Trades taken', 'int', 0], ['wins', 'Winning days', 'int', 1],
  ['losses', 'Losing days', 'int', -1], ['winRate', 'Win rate (days)', 'pct', 1], ['pf', 'Profit factor (days)', 'inf', 1], ['mean', 'Expectancy / day', 'inr', 1],
  ['expRatio', 'Expectancy ratio (days)', 'inf', 1], ['rr', 'Risk : reward (days)', 'rr', 1], ['avgWin', 'Average win day', 'inr', 1], ['avgLoss', 'Average loss day', 'inr', 1],
  ['best', 'Best day', 'inr', 1], ['worst', 'Worst day', 'inr', 1], ['mw', 'Longest win streak (days)', 'int', 1], ['ml', 'Longest loss streak (days)', 'int', -1],
  ['sharpe', 'Sharpe (daily, annualised)', 'dec', 1], ['sortino', 'Sortino', 'dec', 1],
];

const SimCompare = ({ A, sim }) => {
  const a = dayMetrics(A.days, A.maxDd, A.ddMin, A.capital);
  const b = dayMetrics(sim.rows, sim.maxDd, sim.dip, A.capital);
  const show = (v, f) => {
    if (v === null || v === undefined) return f === 'inf' || f === 'rr' ? INF : '-';
    if (f === 'inr') return inr(v);
    if (f === 'pct') return pct(v);
    if (f === 'int') return String(v);
    if (f === 'rr') return '1 : ' + v.toFixed(2);
    return v.toFixed(2);
  };
  const diff = (x, y, f) => {
    if (x === null || y === null || x === undefined || y === undefined) return null;
    const d = y - x;
    return Math.abs(d) < (f === 'int' ? 0.5 : 0.005) ? 0 : d;
  };
  const showDiff = (d, f) => {
    if (!d) return '-';
    const sign = d > 0 ? '+' : '';
    if (f === 'inr') return sign + inr(d);
    if (f === 'pct') return sign + d.toFixed(2) + '%';
    if (f === 'int') return sign + d;
    return sign + d.toFixed(2);
  };
  return (
    <Card>
      <Title>All metrics: original vs simulated</Title>
      <div className="overflow-x-auto pb-2">
        <table className="w-full text-[12px]">
          <thead className="bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Metric</Th><Th right>Original</Th><Th right>Simulated</Th><Th right>Change</Th></tr></thead>
          <tbody>
            {SIM_METRICS.map(([k, label, f, better]) => {
              const d = diff(a[k], b[k], f);
              return (
                <tr key={k} className="border-b border-slate-100 hover:bg-slate-50">
                  <Td>{label}</Td><Td right>{show(a[k], f)}</Td><Td right bold>{show(b[k], f)}</Td>
                  <Td right t={d && better ? (d * better > 0 ? 'pos' : 'neg') : ''}>{showDiff(d, f)}</Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-5 pb-4 text-[11px] text-slate-400">All figures here are day basis, calculated the same way in both columns, so edge score, expectancy ratio and risk : reward can differ from the Overview tab (trade basis). Per-trade results are not shown because the simulator closes the whole portfolio at one MTM value.</p>
    </Card>
  );
};

const StrategySweep = ({ A, gStart, gStep, rules, setRules }) => { // STRAT_SIM_V1
  const strats = A.strats || [];
  const [pick, setPick] = useState(0);
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const sweeps = useMemo(() => strats.map((s, i) => sweepStrategy(A, i, gStart, gStep)), [A, gStart, gStep]);
  const si = pick < strats.length ? pick : 0;
  const cur = sweeps[si] || null;
  const sim = useMemo(() => simulateStrategy(A, si, sl, tp), [A, si, sl, tp]);
  if (!strats.length) return null;
  const choose = (i) => { setPick(i); setSl(''); setTp(''); };
  const have = sweeps.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  const sumBase = have.reduce((a, i) => a + sweeps[i].base.net, 0);
  const sumBest = have.reduce((a, i) => a + sweeps[i].best, 0);
  const sumCsv = () => {
    const hd = ['Strategy', 'Original net', 'Best SL (Rs)', 'Best target (Rs)', 'Best net', 'Change', 'Original max DD', 'Best max DD'];
    const body = have.map((i) => { const s = sweeps[i]; return [strats[i].name, round2(s.base.net), s.bestS || '', s.bestT || '', round2(s.best), round2(s.best - s.base.net), round2(s.base.maxDd), round2(s.bestCell.maxDd)]; });
    body.push(['TOTAL (each tuned separately, optimistic)', round2(sumBase), '', '', round2(sumBest), round2(sumBest - sumBase), '', '']);
    downloadCsv('Strategywise_Best_SL_Target.csv', hd, body);
  };
  const dayCsv = () => {
    const hd = ['Date', 'SL set (Rs)', 'Target set (Rs)', 'Original net', 'Simulated net', 'Change', 'Trades original', 'Trades simulated', 'Exit by', 'Exit at', 'MTM at exit', 'Cumulative simulated'];
    const body = sim.rows.map((r) => [r.date, sim.slv || '', sim.tpv || '', round2(r.orig), round2(r.net), round2(r.delta), r.origTrades, r.trades, r.hit, r.at, r.mtmAt === null ? '' : round2(r.mtmAt), round2(r.cum)]);
    downloadCsv('Strategy_' + String(strats[si].name).replace(/[^A-Za-z0-9_-]+/g, '_') + '_SL_Target_Sim.csv', hd, body);
  };
  const dN = sim.net - (cur ? cur.base.net : sim.net);
  return (
    <Card>
      <Title right={have.length ? <button type="button" onClick={sumCsv} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download CSV</button> : null}>Individual Strategy: SL / Target</Title>
      <div className="px-5 pb-4 space-y-4">
        <p className="text-[11px] text-slate-500 leading-relaxed">
          Each strategy is replayed on its own minute MTM. When its own SL or target is touched, only that strategy exits for the day and its later trades are skipped. Only days where the whole portfolio has minute MTM are simulated. SL / target are checked on the intrabar High/Low worst / best MTM (same rule as the engine) when the saved run has it; runs saved earlier use the minute close only, so re-run and re-save them.
        </p>
        <details className="rounded-lg border border-slate-200"><summary className="cursor-pointer px-3 py-2 text-[12px] font-semibold text-slate-700">All strategies summary (open to see every strategy)</summary>
        <div className="overflow-auto max-h-[360px]">
          <table className="w-full text-[12px]">
            <thead className="bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Strategy</Th><Th right>Original net</Th><Th right>Best SL</Th><Th right>Best target</Th><Th right>Best net</Th><Th right>Change</Th><Th right>Max DD (orig / best)</Th></tr></thead>
            <tbody>
              {strats.map((s, i) => {
                const w = sweeps[i];
                return (
                  <tr key={i} onClick={() => choose(i)} className={'border-b border-slate-100 cursor-pointer hover:bg-slate-50 ' + (i === si ? 'bg-indigo-50' : '')}>
                    <Td bold>{s.name}</Td>
                    {w ? (
                      <>
                        <Td right t={tone(w.base.net)}>{inr(w.base.net)}</Td>
                        <Td right>{w.bestS ? inr(w.bestS) : 'None'}</Td>
                        <Td right>{w.bestT ? inr(w.bestT) : 'None'}</Td>
                        <Td right t={tone(w.best)} bold>{inr(w.best)}</Td>
                        <Td right t={tone(w.best - w.base.net)}>{w.best - w.base.net ? inr(w.best - w.base.net) : '-'}</Td>
                        <Td right>{inr(w.base.maxDd) + ' / ' + inr(w.bestCell.maxDd)}</Td>
                      </>
                    ) : (<Td right>No minute MTM</Td>)}
                  </tr>
                );
              })}
              {have.length > 1 ? (
                <tr className="bg-slate-50 font-semibold"><Td bold>Total</Td><Td right t={tone(sumBase)}>{inr(sumBase)}</Td><Td right /><Td right /><Td right t={tone(sumBest)} bold>{inr(sumBest)}</Td><Td right t={tone(sumBest - sumBase)}>{sumBest - sumBase ? inr(sumBest - sumBase) : '-'}</Td><Td right /></tr>
              ) : null}
            </tbody>
          </table>
        </div></details>
        <p className="text-[11px] text-slate-400">Each strategy is tuned separately on the same days, so the total is optimistic and can be over-fitted. Prefer a setting that also works for the neighbouring cells.</p>

        {cur ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Select individual strategy</span>
              <select value={si} onChange={(e) => choose(Number(e.target.value))} className="min-w-[220px] max-w-full px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white">
                {strats.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
              </select>
              <span className="text-[12px] text-slate-500">Net P&amp;L for each SL (rows) / Target (columns) pair. Dark border = best. Click a cell to load it.</span>
            </div>
            <div className="overflow-x-auto">
              <table className="text-[12px]">
                <thead>
                  <tr><th className="pr-3 pb-1 text-left text-slate-500 font-semibold">SL \ Target</th>{cur.tps.map((t) => <th key={t} className="px-1 pb-1 text-slate-500 font-semibold">{t ? compact(t) : 'None'}</th>)}</tr>
                </thead>
                <tbody>
                  {cur.sls.map((s, ri) => (
                    <tr key={s}>
                      <td className="pr-3 py-0.5 font-semibold text-slate-600 whitespace-nowrap">{s ? compact(s) : 'None'}</td>
                      {cur.tps.map((t, ci) => {
                        const c = cur.cells[ri][ci];
                        const isBest = c.net === cur.best;
                        return (
                          <td key={t} className="px-0.5 py-0.5">
                            <button type="button" title={'Max DD ' + inr(c.maxDd)} onClick={() => { setSl(s ? String(s) : ''); setTp(t ? String(t) : ''); }} className="w-[68px] h-8 text-[11px] rounded-md font-semibold cursor-pointer border" style={{ background: c.net >= 0 ? 'rgba(31,157,107,0.14)' : 'rgba(214,69,69,0.14)', color: c.net >= 0 ? '#14744F' : '#B42F2F', borderColor: isBest ? NAVY : 'transparent', borderWidth: isBest ? 2 : 1 }}>{compact(c.net)}</button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Strategy SL (Rs)</div>
                <input value={sl} onChange={(e) => setSl(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 5000" className="w-36 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Strategy target (Rs)</div>
                <input value={tp} onChange={(e) => setTp(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 10000" className="w-36 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
              </div>
              <button type="button" onClick={() => { setSl(''); setTp(''); }} className="px-3 py-2 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Reset</button>
              {sim.active ? <button type="button" onClick={() => setRules((r) => ({ ...r, [si]: { sl: sim.slv, tp: sim.tpv } }))} className="px-3 py-2 text-[12px] font-semibold rounded-lg text-white cursor-pointer active:scale-[0.98]" style={{ background: NAVY }}>{rules && rules[si] ? 'Update lock in portfolio' : 'Lock into portfolio'}</button> : null}
              {sim.active ? <button type="button" onClick={dayCsv} className="px-3 py-2 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download this strategy CSV</button> : null}
            </div>
            {sim.active ? (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <Kpi label="Simulated net" value={inr(sim.net)} t={tone(sim.net)} sub={'Original ' + inr(cur.base.net)} />
                <Kpi label="Change vs original" value={inr(dN)} t={tone(dN)} />
                <Kpi label="Max drawdown" value={inr(sim.maxDd)} t={tone(sim.maxDd)} sub={'Original ' + inr(cur.base.maxDd)} />
                <Kpi label="SL hit days" value={String(sim.slDays)} t={sim.slDays ? 'neg' : ''} />
                <Kpi label="Target hit days" value={String(sim.tpDays)} t={sim.tpDays ? 'pos' : ''} />
              </div>
            ) : null}
          </>
        ) : (<div className="text-[12px] text-slate-500">No minute MTM for this strategy, so it cannot be simulated.</div>)}
      </div>
    </Card>
  );
};

const RulesPortfolio = ({ A, rules, setRules, gStart, gStep }) => { // RULES_LOCK_V1
  const strats = A.strats || [];
  const [draft, setDraft] = useState({});
  const [osl, setOsl] = useState('');
  const [otp, setOtp] = useState('');
  const sim = useMemo(() => simulateRules(A, rules, osl, otp), [A, rules, osl, otp]);
  if (!strats.length) return null;
  const val = (i, k) => (draft[i] && draft[i][k] !== undefined ? draft[i][k] : (rules[i] && rules[i][k]) || '');
  const setD = (i, k, v) => setDraft((d) => ({ ...d, [i]: { sl: val(i, 'sl'), tp: val(i, 'tp'), [k]: v.replace(/[^0-9.]/g, '') } }));
  const lock = (i) => {
    const sl = Number(val(i, 'sl')) || 0; const tp = Number(val(i, 'tp')) || 0;
    setRules((r) => { const n = { ...r }; if (sl || tp) n[i] = { sl, tp }; else delete n[i]; return n; });
    setDraft((d) => { const n = { ...d }; delete n[i]; return n; });
  };
  const unlock = (i) => { setRules((r) => { const n = { ...r }; delete n[i]; return n; }); setDraft((d) => { const n = { ...d }; delete n[i]; return n; }); };
  const lockBest = () => {
    const n = {};
    strats.forEach((s, i) => { const w = sweepStrategy(A, i, gStart, gStep); if (w && (w.bestS || w.bestT)) n[i] = { sl: w.bestS, tp: w.bestT }; });
    setRules(n); setDraft({});
  };
  const clearAll = () => { setRules({}); setDraft({}); setOsl(''); setOtp(''); };
  const dNet = sim.net - A.net;
  const csv = () => {
    const hd = ['Date', 'Original net', 'Simulated gross (before charges)', 'Charges', 'Simulated net', 'Change', 'Trades original', 'Trades simulated', 'Strategy exits', 'Overall exit', 'Overall exit at', 'Gross MTM at overall exit', 'Cumulative simulated'];
    const body = sim.rows.map((r) => [r.date, round2(r.orig), round2(r.gross), round2(r.chg), round2(r.net), round2(r.delta), r.origTrades, r.trades, r.exits, r.hit, r.at, r.mtmAt === null ? '' : round2(r.mtmAt), round2(r.cum)]);
    body.push(['TOTAL', round2(A.net), round2(sum(sim.rows.map((r) => r.gross))), round2(sum(sim.rows.map((r) => r.chg))), round2(sim.net), round2(dNet), '', '', 'Strategy exit days ' + sim.stratExitDays, 'SL ' + sim.ovSl + ' / TP ' + sim.ovTp, '', '', '']);
    body.push(['MAX DRAWDOWN', round2(A.maxDd), '', '', round2(sim.maxDd), round2(sim.maxDd - A.maxDd), '', '', '', '', '', '', '']);
    strats.forEach((s, i) => { if (rules[i]) body.push(['RULE: ' + s.name, '', '', '', '', '', '', '', 'SL ' + (rules[i].sl || 'none') + ' / Target ' + (rules[i].tp || 'none'), '', '', '', '']); });
    downloadCsv('Portfolio_With_Locked_Strategy_Rules.csv', hd, body);
  };
  return (
    <Card>
      <Title right={<div className="flex gap-1.5"><button type="button" onClick={lockBest} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Lock best of every strategy</button><button type="button" onClick={clearAll} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Clear all</button></div>}>Combined Portfolio + locked individual rules</Title>
      <div className="px-5 pb-4 space-y-4">
        <p className="text-[11px] text-slate-500 leading-relaxed">
          Set SL / target for each strategy and press Lock (or lock from the strategy grid above). Each locked strategy exits alone when its own MTM touches its level; the others keep running. The whole portfolio result below uses all locked rules together. You can also add an overall portfolio SL / target on top.
        </p>
        <div className="overflow-auto max-h-[360px]">
          <table className="w-full text-[12px]">
            <thead className="bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Strategy</Th><Th>SL (Rs)</Th><Th>Target (Rs)</Th><Th>Status</Th><Th right>Exit days (SL / TP)</Th></tr></thead>
            <tbody>
              {strats.map((s, i) => {
                const locked = !!rules[i];
                const h = sim.hits[i];
                return (
                  <tr key={i} className="border-b border-slate-100">
                    <Td bold>{s.name}</Td>
                    <Td><input value={val(i, 'sl')} onChange={(e) => setD(i, 'sl', e.target.value)} placeholder="none" className="w-28 px-2 py-1.5 text-[12px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" /></Td>
                    <Td><input value={val(i, 'tp')} onChange={(e) => setD(i, 'tp', e.target.value)} placeholder="none" className="w-28 px-2 py-1.5 text-[12px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" /></Td>
                    <Td>
                      <button type="button" onClick={() => lock(i)} className="px-2.5 py-1 text-[11px] font-semibold rounded-md text-white cursor-pointer mr-1.5" style={{ background: NAVY }}>{locked ? 'Update lock' : 'Lock'}</button>
                      {locked ? <button type="button" onClick={() => unlock(i)} className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white border border-slate-300 text-slate-700 cursor-pointer">Unlock</button> : null}
                      {locked ? <span className="ml-2 text-[11px] text-emerald-700 font-semibold">Locked: SL {rules[i].sl ? inr(rules[i].sl) : 'none'} / T {rules[i].tp ? inr(rules[i].tp) : 'none'}</span> : null}
                    </Td>
                    <Td right>{h ? h.sl + ' / ' + h.tp : '-'}</Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Overall portfolio SL on top (Rs, optional)</div>
            <input value={osl} onChange={(e) => setOsl(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="none" className="w-40 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Overall portfolio target on top (Rs, optional)</div>
            <input value={otp} onChange={(e) => setOtp(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="none" className="w-40 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
          </div>
          {sim.active ? <button type="button" onClick={csv} className="px-3 py-2 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download CSV</button> : null}
        </div>
        {sim.active ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <Kpi label="Portfolio net (with rules)" value={inr(sim.net)} t={tone(sim.net)} sub={'Original ' + inr(A.net)} />
              <Kpi label="Change vs original" value={inr(dNet)} t={tone(dNet)} sub={A.net ? (dNet >= 0 ? '+' : '') + ((100 * dNet) / Math.abs(A.net)).toFixed(1) + '%' : ''} />
              <Kpi label="Max drawdown" value={inr(sim.maxDd)} t={tone(sim.maxDd)} sub={'Original ' + inr(A.maxDd)} />
              <Kpi label="Days a strategy exited" value={String(sim.stratExitDays)} sub={sim.simDays + ' day(s) simulated'} />
              <Kpi label="Overall SL days" value={String(sim.ovSl)} t={sim.ovSl ? 'neg' : ''} />
              <Kpi label="Overall target days" value={String(sim.ovTp)} t={sim.ovTp ? 'pos' : ''} />
            </div>
            <div>
              <div className="text-[12px] font-semibold text-slate-700 mb-1">Equity curve: original vs locked rules</div>
              <LineChart labels={A.dates} series={[{ name: 'Original', color: '#94A3B8', values: A.cumC }, { name: 'With locked rules', color: NAVY, bold: true, area: true, posneg: true, values: sim.rows.map((r) => r.cum) }]} />
            </div>
            <div className="overflow-auto max-h-[420px]">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Date</Th><Th right>Original net</Th><Th right>With rules</Th><Th right>Change</Th><Th>Strategy exits</Th><Th>Overall exit</Th><Th right>Gross (before charges)</Th><Th right>Charges</Th><Th right>Gross at overall exit</Th><Th right>Cumulative</Th></tr></thead>
                <tbody>
                  {sim.rows.map((r) => (
                    <tr key={r.date} className="border-b border-slate-100 hover:bg-slate-50">
                      <Td>{fmtDate(r.date)}</Td><Td right t={tone(r.orig)}>{inr(r.orig)}</Td><Td right t={tone(r.net)} bold>{inr(r.net)}</Td><Td right t={tone(r.delta)}>{r.delta ? inr(r.delta) : '-'}</Td>
                      <Td>{r.sim ? (r.exits || '-') : 'No minute data'}</Td><Td>{r.hit ? (r.hit === 'SL' ? 'SL ' : 'Target ') + r.at : '-'}</Td><Td right>{r.sim ? inr(r.gross) : '-'}</Td><Td right>{r.sim ? inr(r.chg) : '-'}</Td><Td right>{r.mtmAt !== null && r.mtmAt !== undefined ? inr(r.mtmAt) : '-'}</Td><Td right t={tone(r.cum)}>{inr(r.cum)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (<div className="text-[12px] text-slate-500">No rules locked yet. Lock at least one strategy (or use "Lock best of every strategy") to see the portfolio result.</div>)}
      </div>
    </Card>
  );
};

const SimTab = ({ A, sl, tp, setSl, setTp }) => {
  const [gStart, setGStart] = useState(5000); // DEEP_SWEEP_V1
  const [gStep, setGStep] = useState(5000);
  const [rules, setRules] = useState({}); // RULES_LOCK_V1
  const [view, setView] = useState('combined'); // SIM_VIEW_V1
  const sim = useMemo(() => simulateOverall(A, sl, tp), [A, sl, tp]);
  const grid = useMemo(() => {
    const ds = Object.keys(A.mtmDay);
    if (!ds.length) return null;
    const lows = ds.map((d) => Math.min.apply(null, A.mtmDay[d].total));
    const highs = ds.map((d) => Math.max.apply(null, A.mtmDay[d].total));
    const bs = Math.abs(Math.min(0, Math.min.apply(null, lows)));
    const bt = Math.max(0, Math.max.apply(null, highs));
    const sls = sweepLevels(bs, gStart, gStep);
    const tps = sweepLevels(bt, gStart, gStep);
    const cells = sls.map((s) => tps.map((t) => simulateOverall(A, s, t)));
    let best = -Infinity;
    cells.forEach((row) => row.forEach((c) => { if (c.net > best) best = c.net; }));
    return { sls, tps, cells, best };
  }, [A, gStart, gStep]);

  if (!A.mtmDays) {
    return (
      <Card className="py-14 px-6 text-center text-[13px] text-slate-500">
        Simulator needs minute-by-minute MTM. No saved strategy has it for this period, so there is nothing to replay. Re-run the backtests (with Day MTM) and save them again.
      </Card>
    );
  }
  const dNet = sim.net - A.net;
  const simXlsx = async () => { /* SIM_XLSX_V1 */
    try {
      const mtm = {};
      Object.keys(A.mtmDay || {}).forEach((d) => {
        const m = A.mtmDay[d];
        if (m && m.times && m.total) mtm[d] = { est: false, times: m.times, total: m.total };
      });
      const body = {
        period: [A.lo, A.hi],
        capital: A.capital,
        sim: { sl: sim.slv, tp: sim.tpv, rows: sim.rows, maxDd: sim.maxDd, origMaxDd: A.maxDd, simDays: sim.simDays, totalDays: sim.totalDays },
        mtm,
      };
      const base = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';
      const res = await fetch(base + '/portfolio_sim_report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) {
        let msg = 'server ' + res.status;
        try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (e2) { /* ignore */ }
        throw new Error(msg);
      }
      saveBlob('Portfolio_Simulation_' + A.lo + '_to_' + A.hi + '.xlsx', await res.blob());
    } catch (e) {
      window.alert('Simulation report failed: ' + (e.message || e));
    }
  };
  const simCsv = () => {
    const hd = ['Date', 'SL set (Rs)', 'Target set (Rs)', 'Original gross', 'Original charges', 'Original net', 'Simulated gross', 'Simulated charges', 'Simulated net', 'Change', 'Trades original', 'Trades simulated', 'Exit by', 'Exit at', 'MTM at exit (before charges)', 'Simulated', 'Cumulative simulated'];
    const body = sim.rows.map((r) => [r.date, sim.slv || '', sim.tpv || '', round2(r.origGross), round2(r.origChg), round2(r.orig), round2(r.gross), round2(r.chg), round2(r.net), round2(r.delta), r.origTrades, r.trades, r.hit, r.at, r.mtmAt === null ? '' : round2(r.mtmAt), r.sim ? 'yes' : 'no (no minute data)', round2(r.cum)]);
    const sm = (f) => round2(sim.rows.reduce((s, r) => s + f(r), 0));
    body.push(['TOTAL', sim.slv || '', sim.tpv || '', sm((r) => r.origGross), sm((r) => r.origChg), sm((r) => r.orig), sm((r) => r.gross), sm((r) => r.chg), sm((r) => r.net), sm((r) => r.delta), sm((r) => r.origTrades), sm((r) => r.trades), 'SL days ' + sim.slDays, 'TP days ' + sim.tpDays, '', '', '']);
    body.push(['MAX DRAWDOWN', '', '', '', '', round2(A.maxDd), '', '', round2(sim.maxDd), round2(sim.maxDd - A.maxDd), '', '', '', '', '', '', '']);
    downloadCsv('Portfolio_MTM_SL_Target_Simulation.csv', hd, body);
  };
  return (
    <div className="space-y-4">
      <Card className="p-4"> {/* SIM_VIEW_V1 */}
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">What do you want to simulate?</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {[['combined', 'Combined Portfolio', 'All ' + A.strats.length + ' strategies together as one portfolio'], ['strategy', 'Individual Strategy', 'Pick one strategy from a list and test it alone'], ['rules', 'Combined + Locked Rules', 'Lock SL / Target per strategy, see the whole portfolio result']].map((o) => (
            <button key={o[0]} type="button" onClick={() => setView(o[0])} className="text-left px-4 py-3 rounded-lg border cursor-pointer" style={{ background: view === o[0] ? NAVY : '#fff', color: view === o[0] ? '#fff' : '#334155', borderColor: view === o[0] ? NAVY : '#CBD5E1' }}>
              <div className="text-[13px] font-semibold">{o[1]}</div>
              <div className="text-[11px] opacity-80 mt-0.5">{o[2]}</div>
            </button>
          ))}
        </div>
      </Card>
      {view === 'combined' ? (<>
      <Card className="p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Combined portfolio stop-loss (Rs)</div>
            <input value={sl} onChange={(e) => setSl(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 20000" className="w-44 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Combined portfolio target (Rs)</div>
            <input value={tp} onChange={(e) => setTp(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 40000" className="w-44 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
          </div>
          <button type="button" onClick={() => { setSl(''); setTp(''); }} className="px-3 py-2 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Reset</button>
          {sim.active ? <button type="button" onClick={simCsv} className="px-3 py-2 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download simulation CSV</button> : null}
          {sim.active ? <DlButton onRun={simXlsx} label="Download simulation report (.xlsx)" busyLabel="Preparing simulation..." className="px-3 py-2 text-[12px] font-semibold rounded-lg text-white cursor-pointer active:scale-[0.98]" style={{ background: GREEN }} /> : null}
        </div>
        <p className="mt-3 text-[11px] text-slate-500 leading-relaxed">
          Combined portfolio MTM (all strategies together) is replayed minute by minute. The first minute it touches the stop-loss or target, every open trade is closed at that MTM and the remaining trades of that day are skipped. Charges are counted only for trades entered before the exit. Days without minute MTM stay unchanged ({sim.simDays} of {sim.totalDays} day(s) can be simulated).
        </p>
      </Card>

      {sim.active ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
            <Kpi label="Simulated net" value={inr(sim.net)} t={tone(sim.net)} sub={'Original ' + inr(A.net)} />
            <Kpi label="Change vs original" value={inr(dNet)} t={tone(dNet)} sub={A.net ? (dNet >= 0 ? '+' : '') + ((100 * dNet) / Math.abs(A.net)).toFixed(1) + '%' : ''} />
            <Kpi label="Max drawdown" value={inr(sim.maxDd)} t={tone(sim.maxDd)} sub={'Original ' + inr(A.maxDd)} />
            <Kpi label="Day win rate" value={pct(sim.winRate, 0)} sub={'Original ' + pct(A.dS.winRate, 0)} />
            <Kpi label="Profit factor (days)" value={sim.pf !== null ? sim.pf.toFixed(2) : INF} sub={'Original ' + (A.dS.pf !== null ? A.dS.pf.toFixed(2) : INF)} />
            <Kpi label="SL hit days" value={String(sim.slDays)} t={sim.slDays ? 'neg' : ''} />
            <Kpi label="Target hit days" value={String(sim.tpDays)} t={sim.tpDays ? 'pos' : ''} />
          </div>
          <SimCompare A={A} sim={sim} />
          <Card>
            <Title>Equity curve: original vs simulated</Title>
            <div className="px-3 pb-2">
              <LineChart labels={A.dates} series={[{ name: 'Original', color: '#94A3B8', values: A.cumC }, { name: 'Simulated', color: NAVY, bold: true, area: true, posneg: true, values: sim.cumSim }]} />
            </div>
            <div className="flex flex-wrap gap-4 px-5 pb-4 text-[11px] text-slate-600">
              <span className="flex items-center gap-1.5"><span className="w-3 h-1 rounded" style={{ background: '#94A3B8' }} />Original</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-1 rounded" style={{ background: GREEN }} /><span className="w-3 h-1 rounded -ml-1" style={{ background: RED }} />Simulated (green above 0, red below 0)</span>
            </div>
          </Card>
          <Card>
            <Title>Day by day result</Title>
            <div className="overflow-auto max-h-[420px]">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Date</Th><Th right>Original net</Th><Th right>Simulated net</Th><Th right>Change</Th><Th>Exit by</Th><Th>At</Th><Th right>Cumulative</Th></tr></thead>
                <tbody>
                  {sim.rows.map((r) => (
                    <tr key={r.date} className="border-b border-slate-100 hover:bg-slate-50">
                      <Td>{fmtDate(r.date)}</Td><Td right t={tone(r.orig)}>{inr(r.orig)}</Td><Td right t={tone(r.net)} bold>{inr(r.net)}</Td><Td right t={tone(r.delta)}>{r.delta ? inr(r.delta) : '-'}</Td>
                      <Td>{r.hit ? (r.hit === 'SL' ? 'Stop-loss' : 'Target') : r.sim ? 'Held to close' : 'No minute data'}</Td><Td>{r.at}</Td><Td right t={tone(r.cum)}>{inr(r.cum)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}
      </>) : null}

      <Card className="p-4"> {/* DEEP_SWEEP_V2 */}
        <div className="flex flex-wrap items-end gap-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Start from (Rs)</div>
            <select value={gStart} onChange={(e) => setGStart(Number(e.target.value))} className="w-36 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white">
              {[500, 1000, 2500, 5000, 10000].map((v) => <option key={v} value={v}>{v.toLocaleString('en-IN')}</option>)}
            </select>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Step (Rs)</div>
            <select value={gStep} onChange={(e) => setGStep(Number(e.target.value))} className="w-36 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white">
              {[500, 1000, 2500, 5000, 10000].map((v) => <option key={v} value={v}>{v.toLocaleString('en-IN')}</option>)}
            </select>
          </div>
          <div className="text-[12px] text-slate-600 pb-2">
            Levels: <b>{[0, 1, 2, 3].map((k) => compact(gStart + k * gStep)).join(', ')} ...</b> up to 20 per side
          </div>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">Each level is tested as SL (rows) and Target (columns). If your losses or profits are bigger than 20 levels, raise the Step.</p>
      </Card>
      {view === 'strategy' ? <StrategySweep A={A} gStart={gStart} gStep={gStep} rules={rules} setRules={setRules} /> : null}
      {view === 'rules' ? <RulesPortfolio A={A} rules={rules} setRules={setRules} gStart={gStart} gStep={gStep} /> : null}

      {view === 'combined' && grid ? (
        <Card>
          <Title>Combined Portfolio: net P&amp;L for different SL / target pairs</Title>
          <div className="px-5 pb-4 overflow-x-auto">
            <table className="text-[12px]">
              <thead>
                <tr><th className="pr-3 pb-1 text-left text-slate-500 font-semibold">SL \ Target</th>{grid.tps.map((t) => <th key={t} className="px-1 pb-1 text-slate-500 font-semibold">{t ? compact(t) : 'None'}</th>)}</tr>
              </thead>
              <tbody>
                {grid.sls.map((s, ri) => (
                  <tr key={s}>
                    <td className="pr-3 py-0.5 font-semibold text-slate-600 whitespace-nowrap">{s ? compact(s) : 'None'}</td>
                    {grid.tps.map((t, ci) => {
                      const c = grid.cells[ri][ci];
                      const isBest = c.net === grid.best;
                      return (
                        <td key={t} className="px-0.5 py-0.5">
                          <button type="button" title={'Max DD ' + inr(c.maxDd)} onClick={() => { setSl(s ? String(s) : ''); setTp(t ? String(t) : ''); }} className="w-[68px] h-8 text-[11px] rounded-md font-semibold cursor-pointer border" style={{ background: c.net >= 0 ? 'rgba(31,157,107,0.14)' : 'rgba(214,69,69,0.14)', color: c.net >= 0 ? '#14744F' : '#B42F2F', borderColor: isBest ? NAVY : 'transparent', borderWidth: isBest ? 2 : 1 }}>{compact(c.net)}</button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-slate-400">Click a cell to load that SL / target above. Dark border = best net in this grid. Levels are picked from your own deepest and highest MTM.</p>
          </div>
        </Card>
      ) : null}
    </div>
  );
};

/* ---------- full report (same sections as a single-strategy report) ---------- */
export const ReportBody = ({ A, strats, tight }) => { // TBCOMPACT_V1
  const [tab, setTab] = useState('Overview');
  const [showStrat, setShowStrat] = useState(A.strats.length <= 6);
  const [daySel, setDaySel] = useState('');
  const [tf, setTf] = useState('all');
  const [slIn, setSlIn] = useState('');
  const [tpIn, setTpIn] = useState('');

  const mtmDates = useMemo(() => Object.keys(A.mtmDay || {}).sort(), [A]);
  const estDates = useMemo(() => Object.keys(A.estDay || {}).sort(), [A]);
  const deepest = useMemo(() => {
    let best = null; let bv = Infinity;
    mtmDates.forEach((d) => { const v = Math.min.apply(null, A.mtmDay[d].total); if (v < bv) { bv = v; best = d; } });
    return best;
  }, [A, mtmDates]);
  const day = daySel && (A.mtmDay[daySel] || (A.estDay && A.estDay[daySel])) ? daySel : (deepest || estDates[0] || '');

  const calMonths = useMemo(() => Array.from(new Set(A.dates.map((d) => d.slice(0, 7)))).sort(), [A]);
  const calMax = useMemo(() => Math.max(1, ...Object.values(A.calendar).map((v) => Math.abs(v))), [A]);
  const monMax = useMemo(() => Math.max(1, ...Object.values(A.monthly).map((v) => Math.abs(v))), [A]);

  const verdict = A.net >= 0 ? 'PROFITABLE' : 'LOSS-MAKING';
  const dStat = A.dS;
  const dayPf = dStat.pf;

  const tradeRows = useMemo(() => (tf === 'all' ? A.trades : A.trades.filter((r) => String(r.si) === tf)), [A, tf]);
  const dayTot = useMemo(() => {
    const m = {};
    tradeRows.forEach((r) => {
      const k = r.t[T_DATE];
      const o = m[k] || (m[k] = { n: 0, gross: 0, chg: 0, net: 0 });
      o.n += 1; o.gross += r.t[T_GROSS]; o.chg += r.t[T_CHG]; o.net += r.t[T_NET];
    });
    return m;
  }, [tradeRows]);
  const shownRows = tradeRows.slice(0, 1500);

  const dayCsv = () => downloadCsv('Portfolio_Daywise.csv',
    ['Date', 'Day', 'DTE', 'Trades', 'Gross', 'Charges', 'Net', 'Cumulative', 'Close-to-close DD', 'Max profit MTM', 'At', 'Max loss MTM', 'At', 'First entry', 'Last exit'],
    A.days.map((r) => [r.date, DOW[dowOf(r.date)].slice(0, 3), r.dte, r.trades, round2(r.gross), round2(r.chg), round2(r.net), round2(r.cum), round2(r.c2c), r.mtmMax, r.mtmMaxT, r.mtmMin, r.mtmMinT, r.first, r.last]));
  const tradeCsv = () => downloadCsv('Portfolio_Trades.csv',
    ['#', 'Date', 'Strategy', 'Instrument', 'Qty', 'Entry time', 'Entry price', 'Exit time', 'Exit price', 'Exit reason', 'Gross', 'Charges', 'Net', 'Cumulative'],
    A.trades.map((r) => [r.n, r.t[T_DATE], strats[r.si].name, r.t[T_TICK], r.t[T_QTY], r.t[T_ET], r.t[T_EP], r.t[T_XT], r.t[T_XP], r.t[T_REASON], r.t[T_GROSS], r.t[T_CHG], r.t[T_NET], round2(r.cum)]));
  // PORTFOLIO_PRO_V2: Excel comes from the backend (same engine as the single-strategy report); old local export is the fallback
  const PF_API = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';
  const pfPayload = () => {
    const mtm = {};
    const putMtm = (src, est) => Object.keys(src || {}).forEach((d) => {
      const m = src[d];
      if (!m || !m.times || !m.total) return;
      mtm[d] = { est, times: m.times, total: m.total, lines: (m.lines || []).map((l) => ({ name: (A.strats[l.si] || {}).name || String(l.si), v: l.v })) };
    });
    putMtm(A.estDay, true);
    putMtm(A.mtmDay, false);
    return {
      period: [fmtDate(A.lo), fmtDate(A.hi)],
      capital: A.capital,
      strategies: A.strats.map((s) => ({ name: s.name, net: s.net, contrib: s.contrib, trades: s.trades, tradeWinRate: s.tradeWinRate, dayWinRate: s.dayWinRate, pf: s.pf, dd: s.dd, margin: s.margin, roi: s.roi })),
      corr: A.strats.length <= 40 ? A.corr : null,
      days: A.days.map((r) => ({ date: r.date, dow: DOW[dowOf(r.date)].slice(0, 3), dte: r.dte, trades: r.trades, gross: r.gross, chg: r.chg, net: r.net })),
      trades: A.trades.map((r) => ({ n: r.n, si: r.si, strategy: (A.strats[r.si] || {}).name, date: r.t[T_DATE], ticker: r.t[T_TICK], qty: r.t[T_QTY], et: r.t[T_ET], ep: r.t[T_EP], xt: r.t[T_XT], xp: r.t[T_XP], reason: r.t[T_REASON], gross: r.t[T_GROSS], chg: r.t[T_CHG], net: r.t[T_NET], ttype: r.t[T_TYPE] || '', leg: r.t[T_LEG] || '', cseq: (r.t[T_CSEQ] === undefined ? -1 : r.t[T_CSEQ]) })),
      mtm,
    };
  };
  /* [pf_gzip v1] gzip the JSON body of /portfolio_report in the browser (about 10x smaller upload) */
  const pfGzInit = async (json, path) => {
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json };
    try {
      if (path === '/portfolio_report' && typeof CompressionStream !== 'undefined' && json.length > 200000) {
        const gz = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
        init.headers = { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' };
        init.body = gz;
      }
    } catch (e) { console.warn('gzip skipped', e); }
    return init;
  };
  const pfDownload = async (path, fileName, localFn, what) => {
    try {
      const res = await fetch(PF_API + path, await pfGzInit(JSON.stringify(((pl) => {
        /* REPORTSLIM_V1: /portfolio_report reads only the portfolio total of real minute days */
        if (path === '/portfolio_report') Object.keys(pl.mtm).forEach((d) => { if (pl.mtm[d].est) delete pl.mtm[d]; else delete pl.mtm[d].lines; });
        return pl;
      })(pfPayload())), path));
      if (!res.ok) throw new Error('server ' + res.status);
      saveBlob(fileName, await res.blob());
    } catch (e) {
      console.warn(what + ': server export failed, using local export', e);
      localFn();
    }
  };
  const dlFull = () => pfDownload('/portfolio_report', 'Portfolio_Report_' + A.lo + '_to_' + A.hi + '.xlsx', dlFullLocal, 'Portfolio report');
  const dlMtm = () => {
    /* MTMBIG_V1 */
    if (mtmCells(A) <= 6000000) return pfDownload('/portfolio_mtm_report', 'Portfolio_Daily_MTM_Report_' + A.lo + '_to_' + A.hi + '.xlsx', dlMtmLocal, 'Portfolio MTM report');
    try {
      saveBlob('Portfolio_Daily_MTM_Report_' + A.lo + '_to_' + A.hi + '.xlsx', buildXlsx(mtmSheets({ ...A, strats: [] })));
      saveBlob('Portfolio_Strategy_Minute_MTM_' + A.lo + '_to_' + A.hi + '.csv', new Blob(mtmCsvParts(A), { type: 'text/csv' }));
    } catch (e) { window.alert('MTM export failed: ' + (e.message || e)); }
    return undefined;
  };
  const dlFullLocal = () => {
    try { saveBlob('Portfolio_Report_' + A.lo + '_to_' + A.hi + '.xlsx', buildXlsx(fullSheets(A))); } catch (e) { window.alert('Excel export failed: ' + (e.message || e)); }
  };
  const dlMtmLocal = () => {
    try { saveBlob('Portfolio_Daily_MTM_Report_' + A.lo + '_to_' + A.hi + '.xlsx', buildXlsx(mtmSheets(A))); } catch (e) { window.alert('MTM export failed: ' + (e.message || e)); }
  };

  // KPI helpers (loss-day safe)
  const pfBox = dayPf !== null ? { v: dayPf.toFixed(2), s: 'Day basis' } : A.tS.pf !== null ? { v: A.tS.pf.toFixed(2), s: 'Trade basis (no losing day)' } : { v: INF, s: 'No losing trade' };
  const rrBox = dStat.avgLoss ? { v: '1 : ' + (dStat.avgWin / Math.abs(dStat.avgLoss)).toFixed(2), s: 'Day basis' } : A.tS.avgLoss ? { v: '1 : ' + (A.tS.avgWin / Math.abs(A.tS.avgLoss)).toFixed(2), s: 'Trade basis (no losing day)' } : { v: INF, s: 'No losing trade' };
  const edgeCol = A.edge >= 60 ? '#34D399' : A.edge >= 40 ? '#FBBF24' : '#F87171';
  const legendShow = showStrat ? A.strats.slice(0, 12) : [];

  return (
    <div className="space-y-5 min-w-0">
      <div className="sticky top-0 z-30 -mx-1 px-1 py-2 bg-[#EEF1F6]/90 backdrop-blur flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5 flex-1 min-w-0">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={'px-3.5 py-1.5 rounded-full text-[12px] font-semibold border cursor-pointer transition ' + (tab === t ? 'text-white border-transparent shadow' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100')} style={tab === t ? { background: NAVY } : undefined}>{t}</button>
          ))}
        </div>
        <div className="flex gap-2">
          <DlButton onRun={dlFull} label="Download full report (.xlsx)" busyLabel="Preparing report..." className="px-3 py-1.5 text-[12px] font-semibold rounded-lg text-white cursor-pointer active:scale-[0.98]" style={{ background: GREEN }} />
          <DlButton onRun={dlMtm} label="Download MTM report (.xlsx)" busyLabel="Preparing MTM..." className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer" />
        </div>
      </div>

      <div className="text-[12px] text-slate-500">
        {fmtDate(A.lo)} to {fmtDate(A.hi)} | {A.nDays} trading day(s) | {A.nTrades} trades | {A.strats.length} strategies | Drawdown basis: day close (net, close-to-close)
      </div>

      {tab === 'Overview' ? (
        <>
          <div className="rounded-2xl p-5 text-white flex flex-wrap items-center gap-x-8 gap-y-4" style={{ background: 'linear-gradient(120deg,#0B1424 0%,#0F1B2D 50%,#0E3B45 100%)' }}>
            <div className="min-w-[230px]">
              <div className="flex items-center gap-2">
                <span className="text-[10px] tracking-[0.25em] text-slate-400 font-semibold">COMBINED PORTFOLIO</span>
                <span className={'px-2 py-0.5 rounded-full text-[10px] font-bold ' + (A.net >= 0 ? 'bg-emerald-400/20 text-emerald-300' : 'bg-rose-400/20 text-rose-300')}>{verdict}</span>
              </div>
              <div className="mt-1 text-[34px] leading-none font-bold tracking-tight" style={{ color: A.net >= 0 ? '#6EE7B7' : '#FCA5A5' }}>{inr(A.net)}</div>
              <div className="mt-2 text-[12px] text-slate-300">
                {A.roc !== null ? (A.roc >= 0 ? '+' : '') + A.roc.toFixed(2) + '% on ' + inr(A.capital) : 'Capital not set'} | Day win {pct(dStat.winRate, 0)} | PF {pfBox.v} | Max DD {inr(A.maxDd)}
              </div>
            </div>
            <div className="hidden md:block flex-1 min-w-[200px]"><Spark vals={A.cumC} color={A.net >= 0 ? '#34D399' : '#F87171'} /></div>
            <div className="flex items-center gap-3">
              <Gauge score={A.edge} color={edgeCol} />
              <div>
                <div className="text-[10px] tracking-[0.2em] text-slate-400 font-semibold">EDGE SCORE</div>
                <div className="text-[18px] font-bold" style={{ color: edgeCol }}>{A.edgeGrade}</div>
                <div className="text-[10px] text-slate-400">out of 100 | {A.nTrades} trades, {A.nDays} day(s)</div>
                {A.nDays < 60 ? <div className="mt-0.5 text-[10px] font-semibold text-amber-400">Low sample, read with caution</div> : null}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5">
            <Kpi label="Net P&L" value={inr(A.net)} t={tone(A.net)} sub={'Gross ' + inr(A.gross) + ' | Chg ' + inr(A.chg)} />
            <Kpi label="Return on capital" value={A.roc !== null ? pct(A.roc) : '-'} t={tone(A.roc)} sub={'Capital ' + inr(A.capital)} />
            <Kpi label="Max drawdown" value={inr(A.maxDd)} t={tone(A.maxDd)} sub={'Longest dip ' + A.ddDays + ' day(s)'} />
            <Kpi label="Edge score" value={A.edge === null ? '-' : A.edge + ' / 100'} t={A.edge === null ? '' : A.edge >= 60 ? 'pos' : A.edge < 40 ? 'neg' : ''} sub={A.edgeGrade + ' | day basis, ' + A.nDays + ' day(s)' + (A.nDays < 60 ? ' (low sample)' : '')} />
            <Kpi label="Win rate (days)" value={pct(dStat.winRate, 0)} sub={dStat.wins + ' of ' + dStat.n + ' days'} />
            <Kpi label="Profit factor" value={pfBox.v} sub={pfBox.s} />
            <Kpi label="Expectancy / day" value={inr(A.expectancyDay)} t={tone(A.expectancyDay)} sub="Average result of one day" />
            <Kpi label="Expectancy ratio" value={A.expRatio !== null ? A.expRatio.toFixed(2) : INF} sub={A.expRatio !== null ? 'Day basis: avg day / avg loss day' : 'No losing day'} />
            <Kpi label="Risk : reward" value={rrBox.v} sub={rrBox.s} />
            <Kpi label="Recovery factor" value={A.recovery !== null ? A.recovery.toFixed(2) : '-'} sub="Net / max drawdown" />
            <Kpi label="Avg win day" value={inr(dStat.avgWin)} t="pos" />
            <Kpi label="Avg loss day" value={dStat.avgLoss ? inr(dStat.avgLoss) : '-'} t={dStat.avgLoss < 0 ? 'neg' : ''} sub={dStat.avgLoss ? '' : 'No losing day'} />
            <Kpi label="Best day (net)" value={inr(A.best.net)} t="pos" sub={fmtDate(A.best.date)} />
            <Kpi label="Worst day (net)" value={inr(A.worst.net)} t={tone(A.worst.net)} sub={fmtDate(A.worst.date)} />
            <Kpi label="Losing days" value={String(dStat.losses)} />
          </div>

          {tight ? (<div className="grid grid-cols-1 gap-3 lg:grid-cols-2"><EquityLineCard tight labels={A.dates} A={A} showStrat={showStrat} setShowStrat={setShowStrat} legend={legendShow} /><Card><Title>Drawdown (underwater, close-to-close)</Title><div className="px-3 pb-2"><LineChart labels={A.dates} w={560} h={200} series={[{ name: 'Drawdown', color: RED, bold: true, area: true, values: A.c2c }]} /></div></Card></div>) : (<><EquityLineCard labels={A.dates} A={A} showStrat={showStrat} setShowStrat={setShowStrat} legend={legendShow} />
          <Card>
            <Title>Drawdown (underwater, close-to-close)</Title>
            <div className="px-3 pb-3"><LineChart labels={A.dates} h={200} series={[{ name: 'Drawdown', color: RED, bold: true, area: true, values: A.c2c }]} /></div>
          </Card></>)}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="px-5 py-3">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-slate-600 mb-1">Profit &amp; loss</h3>
              <Row k="Overall profit (net)" v={inr(A.net)} t={tone(A.net)} />
              <Row k="Gross profit" v={inr(A.gross)} />
              <Row k="Charges & taxes" v={inr(A.chg)} />
              <Row k="Return on capital" v={A.roc !== null ? pct(A.roc) : '-'} />
              <Row k="Avg day profit" v={inr(A.expectancyDay)} t={tone(A.expectancyDay)} />
              <Row k={'Best day (' + A.best.date + ')'} v={inr(A.best.net)} t="pos" />
              <Row k={'Worst day (' + A.worst.date + ')'} v={inr(A.worst.net)} t={tone(A.worst.net)} />
              <Row k="Average win (day)" v={inr(A.dS.avgWin)} t="pos" />
              <Row k="Average loss (day)" v={A.dS.avgLoss ? inr(A.dS.avgLoss) : '-'} t={A.dS.avgLoss < 0 ? 'neg' : ''} />
              
              <Row k="Expectancy ratio" v={A.expRatio !== null ? A.expRatio.toFixed(2) : INF} />
            </Card>
            <Card className="px-5 py-3">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-slate-600 mb-1">Days &amp; trades</h3>
              <Row k="Trading days" v={String(A.nDays)} />
              <Row k="Winning days" v={dStat.wins + ' of ' + dStat.n + ' (' + pct(dStat.winRate, 0) + ')'} />
              <Row k="Losing days" v={dStat.losses + ' of ' + dStat.n + ' (' + pct(dStat.n ? (100 * dStat.losses) / dStat.n : 0, 0) + ')'} />
              <Row k="Total trades" v={String(A.nTrades)} />
              <Row k="Win rate (trades)" v={pct(A.tS.winRate, 1)} />
              <Row k="Longest win streak" v={String(A.st.mw)} />
              <Row k="Longest loss streak" v={String(A.st.ml)} />
              <Row k="Average trade time" v={A.avgTradeMin !== null ? Math.round(A.avgTradeMin) + ' min' : '-'} />
              <Row k="Strategies combined" v={String(A.strats.length)} />
            </Card>
            <Card className="px-5 py-3">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-slate-600 mb-1">Risk</h3>
              <Row k="Max drawdown" v={inr(A.maxDd)} t={tone(A.maxDd)} />
              <Row k="Max drawdown % of capital" v={A.capital ? pct((100 * A.maxDd) / A.capital) : '-'} />
              <Row k="Longest drawdown" v={A.ddDays + ' day(s)'} />
              <Row k="Recovery factor (net / max DD)" v={A.recovery !== null ? A.recovery.toFixed(2) : '-'} />
              <Row k="Edge score" v={(A.edge === null ? '- (' : A.edge + ' / 100 (') + A.edgeGrade + ')'} />
              <Row k="Risk : reward (days)" v={A.dS.avgLoss ? '1 : ' + (A.dS.avgWin / Math.abs(A.dS.avgLoss)).toFixed(2) : '-'} />
              <Row k="Profit factor (days)" v={A.dS.pf !== null ? A.dS.pf.toFixed(2) : INF} />
              <Row k="Sharpe (daily, annualised)" v={A.sharpe !== null ? A.sharpe.toFixed(2) : '-'} />
              <Row k="Sortino" v={A.sortino !== null ? A.sortino.toFixed(2) : '-'} />
              {A.strats.length > 1 ? <Row k="DD vs sum of individual" v={A.ddBenefit !== null ? (A.ddBenefit >= 0 ? pct(A.ddBenefit, 0) + ' lower' : pct(-A.ddBenefit, 0) + ' higher') : '-'} t={A.ddBenefit > 0 ? 'pos' : ''} /> : null}
              <Row k="Avg strategy correlation" v={A.strats.length > 1 ? A.avgCorr.toFixed(2) : '-'} />
            </Card>
          </div>
          <p className="text-[11px] text-slate-400">Edge Score (0-100), day basis: recovery 25%, profit factor 20%, win days 15%, expectancy ratio 10%, risk:reward 10%, Sharpe 10%, sample size 10%. Losing strategy capped at 39. Not scored for a single trading day.{A.nDays < 60 ? ' Small sample, so the score can swing a lot. 60+ trading days gives a more reliable score.' : ''}</p>
        </>
      ) : null}

      {tab === 'Insights' ? (
        <Card>
          <Title>What the numbers say</Title>
          <div className="px-5 pb-5 space-y-2">
            {A.insights.map((x, i) => (
              <div key={i} className="flex items-start gap-3">
                <span className={'shrink-0 mt-0.5 px-2 py-0.5 text-[10px] font-bold rounded border ' + INS_STYLE[x[0]]}>{x[0]}</span>
                <span className="text-[13px] text-slate-700 leading-relaxed">{x[1]}</span>
              </div>
            ))}
            <p className="pt-2 text-[11px] text-slate-400">Auto-generated, plain language. GOOD = strength, WATCH = look into it, INFO = just a fact.</p>
          </div>
        </Card>
      ) : null}

      {tab === 'Day-wise' ? (
        <Card>
          <Title right={<button type="button" onClick={dayCsv} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download CSV</button>}>Day-wise result</Title>
          <div className="overflow-auto max-h-[620px]">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-slate-50 text-slate-500 border-y border-slate-200">
                <tr><Th>Date</Th><Th>Day</Th><Th right>DTE</Th><Th right>Trades</Th><Th right>Gross</Th><Th right>Charges</Th><Th right>Net</Th><Th right>Cumulative</Th><Th right>Close DD</Th><Th right>Max profit</Th><Th>At</Th><Th right>Max loss</Th><Th>At</Th><Th>First entry</Th><Th>Last exit</Th></tr>
              </thead>
              <tbody>
                {A.days.map((r) => (
                  <tr key={r.date} className="border-b border-slate-100 hover:bg-slate-50">
                    <Td>{fmtDate(r.date)}</Td><Td>{DOW[dowOf(r.date)].slice(0, 3)}</Td><Td right>{r.dte === null ? '-' : r.dte}</Td><Td right>{r.trades}</Td>
                    <Td right>{inr(r.gross)}</Td><Td right>{inr(r.chg)}</Td><Td right t={tone(r.net)} bold>{inr(r.net)}</Td><Td right>{inr(r.cum)}</Td><Td right t={tone(r.c2c)}>{inr(r.c2c)}</Td>
                    <Td right>{r.mtmMax !== undefined ? inr(r.mtmMax) : '-'}</Td><Td>{r.mtmMaxT || ''}</Td><Td right>{r.mtmMin !== undefined ? inr(r.mtmMin) : '-'}</Td><Td>{r.mtmMinT || ''}</Td>
                    <Td>{r.first}</Td><Td>{r.last}</Td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <Td bold>TOTAL</Td><Td /><Td /><Td right bold>{A.nTrades}</Td><Td right bold>{inr(A.gross)}</Td><Td right bold>{inr(A.chg)}</Td><Td right bold t={tone(A.net)}>{inr(A.net)}</Td><Td /><Td /><Td /><Td /><Td /><Td /><Td /><Td />
                </tr>
              </tbody>
            </table>
          </div>
          <p className="px-5 py-3 text-[11px] text-slate-400">Max profit / max loss = best and worst running combined MTM while trades were open, before charges. Source: {A.mtmDays} day(s) minute-by-minute, {A.nDays - A.mtmDays} day(s) closed trades only.</p>
        </Card>
      ) : null}

      {tab === 'Calendar' ? (
        <div>
          <p className="text-[12px] text-slate-500 mb-3">Each square is one trading day. Green = profit, red = loss, grey = no trade. Hover to read the P&amp;L.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {calMonths.map((ym) => <MonthCal key={ym} ym={ym} dayNet={A.calendar} maxAbs={calMax} />)}
          </div>
        </div>
      ) : null}

      {tab === 'Monthly' ? (
        <>
          <Card>
            <Title>Month-wise P&amp;L and ROI (net of charges)</Title>
            <div className="px-5 pb-4 overflow-x-auto">
              <table className="text-[11px] w-full">
                <thead><tr className="text-slate-500"><th className="text-left pb-1">Year</th>{MONTHS.map((m) => <th key={m} className="pb-1 font-semibold">{m}</th>)}<th className="pb-1 font-semibold">Total</th></tr></thead>
                <tbody>
                  {A.years.map((yr) => {
                    let tot = 0;
                    return (
                      <React.Fragment key={yr}>
                        <tr>
                          <td className="pr-2 py-0.5 font-semibold text-slate-600">{yr} P&amp;L</td>
                          {MONTHS.map((m, mi) => {
                            const v = A.monthly[yr + '-' + pad2(mi + 1)];
                            if (v === undefined) return <td key={m} className="px-1 py-0.5"><div className="h-8 rounded bg-slate-50" /></td>;
                            tot += v;
                            const a = Math.min(0.55, 0.12 + (Math.abs(v) / monMax) * 0.43);
                            return <td key={m} className="px-1 py-0.5"><div className="h-8 rounded flex items-center justify-center font-semibold" style={{ background: v >= 0 ? 'rgba(31,157,107,' + a + ')' : 'rgba(214,69,69,' + a + ')', color: NAVY }}>{compact(v)}</div></td>;
                          })}
                          <td className="px-1 py-0.5 text-center font-bold" style={{ color: tot >= 0 ? GREEN : RED }}>{compact(tot)}</td>
                        </tr>
                        <tr>
                          <td className="pr-2 py-0.5 text-slate-500">{yr} ROI</td>
                          {MONTHS.map((m, mi) => {
                            const v = A.monthly[yr + '-' + pad2(mi + 1)];
                            return <td key={m} className="px-1 py-0.5 text-center text-slate-600">{v === undefined || !A.capital ? '-' : ((100 * v) / A.capital).toFixed(2) + '%'}</td>;
                          })}
                          <td className="px-1 py-0.5 text-center font-semibold text-slate-700">{A.capital ? ((100 * tot) / A.capital).toFixed(2) + '%' : '-'}</td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <Card>
            <Title>Yearly summary</Title>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Year</Th><Th right>Net P&amp;L</Th><Th right>ROI %</Th><Th right>Max DD</Th><Th right>Max DD %</Th><Th right>Days in DD</Th><Th right>Return / DD</Th></tr></thead>
                <tbody>
                  {A.yearly.map((y) => (
                    <tr key={y.year} className="border-b border-slate-100">
                      <Td bold>{y.year}</Td><Td right t={tone(y.net)} bold>{inr(y.net)}</Td><Td right>{y.roi !== null ? pct(y.roi) : '-'}</Td><Td right t={tone(y.dd)}>{inr(y.dd)}</Td><Td right>{y.ddPct !== null ? pct(y.ddPct) : '-'}</Td><Td right>{y.daysInDd}</Td><Td right>{y.retDd !== null ? y.retDd.toFixed(2) : '-'}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}

      {tab === 'Breakdown' ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {[['By weekday', A.weekday, 'Weekday'], ['By days to expiry (DTE)', A.dte, 'DTE'], ['By entry hour', A.hours, 'Hour'], ['By option side', A.sides, 'Side']].map((blk) => {
            const mx = Math.max(1, ...blk[1].map((r) => Math.abs(r.net)));
            return (
              <Card key={blk[0]}>
                <Title>{blk[0]}</Title>
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>{blk[2]}</Th><Th right>Trades</Th><Th right>Win %</Th><Th right>Net P&amp;L</Th><Th right>Avg / trade</Th><Th>Bar</Th></tr></thead>
                    <tbody>
                      {blk[1].map((r) => (
                        <tr key={r.key} className="border-b border-slate-100">
                          <Td bold>{blk[2] === 'DTE' ? r.key + ' DTE' : blk[2] === 'Hour' ? r.key + ':00' : r.key}</Td><Td right>{r.trades}</Td><Td right>{pct(r.winRate, 0)}</Td><Td right t={tone(r.net)} bold>{inr(r.net)}</Td><Td right>{inr(r.avg)}</Td>
                          <td className="px-3 py-2 w-[120px]"><div className="h-2 rounded bg-slate-100 overflow-hidden"><div className="h-full rounded" style={{ width: (100 * Math.abs(r.net)) / mx + '%', background: r.net >= 0 ? GREEN : RED }} /></div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            );
          })}
          <Card>
            <Title>How trades ended</Title>
            <div className="px-5 pb-4">
              {A.reasons.map((r) => (
                <div key={r.key} className="flex items-center gap-3 py-1.5 text-[12px]">
                  <span className="w-40 text-slate-600">{r.key}</span>
                  <div className="flex-1 h-2 rounded bg-slate-100 overflow-hidden"><div className="h-full rounded" style={{ width: r.share + '%', background: NAVY }} /></div>
                  <span className="w-20 text-right text-slate-600">{r.count} ({r.share.toFixed(0)}%)</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      ) : null}

      {tab === 'Strategies' ? (
        <>
          <Card>
            <Title>Strategy contribution</Title>
            <div className="overflow-auto max-h-[560px]">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Strategy</Th><Th right>Net P&amp;L</Th><Th>Contribution</Th><Th right>Trades</Th><Th right>Trade win %</Th><Th right>Day win %</Th><Th right>Profit factor</Th><Th right>Max DD</Th><Th right>Margin</Th><Th right>ROI</Th></tr></thead>
                <tbody>
                  {A.strats.map((s) => {
                    const c = Math.max(-100, Math.min(100, s.contrib));
                    return (
                      <tr key={s.name + s.color} className="border-b border-slate-100">
                        <td className="px-3 py-2.5 font-semibold whitespace-nowrap" style={{ color: NAVY }}><span className="inline-block w-2.5 h-2.5 rounded-full mr-2 align-middle" style={{ background: s.color }} />{s.name}</td>
                        <Td right t={tone(s.net)} bold>{inr(s.net)}</Td>
                        <td className="px-3 py-2.5 w-[190px]"><div className="flex items-center gap-2"><div className="flex-1 h-2 rounded bg-slate-100 overflow-hidden"><div className="h-full rounded" style={{ width: Math.abs(c) + '%', background: c >= 0 ? s.color : RED }} /></div><span className="w-12 text-right text-slate-600">{pct(s.contrib, 1)}</span></div></td>
                        <Td right>{s.trades}</Td><Td right>{pct(s.tradeWinRate, 0)}</Td><Td right>{pct(s.dayWinRate, 0)}</Td><Td right>{s.pf !== null ? s.pf.toFixed(2) : 'n/a'}</Td><Td right t={tone(s.dd)}>{inr(s.dd)}</Td><Td right>{inr(s.margin)}</Td><Td right>{s.roi !== null ? pct(s.roi) : '-'}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <Card>
            <Title>Diversification (daily P&amp;L correlation)</Title>
            {A.strats.length <= 15 ? (
              <div className="px-5 pb-4 overflow-x-auto">
                <table className="text-[11px]">
                  <thead><tr><th />{A.strats.map((s, i) => <th key={i} className="px-2 pb-1 font-semibold text-slate-500">{i + 1}</th>)}</tr></thead>
                  <tbody>
                    {A.strats.map((a, i) => (
                      <tr key={i}>
                        <td className="pr-3 py-0.5 text-slate-600 whitespace-nowrap"><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: a.color }} />{i + 1}. {String(a.name).slice(0, 30)}</td>
                        {A.strats.map((b, j) => {
                          const v = A.corr[i][j];
                          const bg = i === j ? '#E2E8F0' : v > 0.6 ? 'rgba(214,69,69,0.18)' : v > 0.3 ? 'rgba(245,158,11,0.20)' : 'rgba(31,157,107,0.18)';
                          return <td key={j} className="w-14 h-8 text-center font-semibold rounded" style={{ background: bg, color: NAVY }}>{v.toFixed(2)}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[11px] text-slate-400">Green = low correlation (good diversification). Red = strategies move together.</p>
              </div>
            ) : (() => {
              const pairs = [];
              A.corr.forEach((row, i) => row.forEach((v, j) => { if (j > i) pairs.push({ i, j, v }); }));
              pairs.sort((a, b) => b.v - a.v);
              return (
                <div className="px-5 pb-4">
                  <p className="text-[11px] text-slate-500 mb-2">With {A.strats.length} strategies a full matrix is too wide. These are the most correlated pairs (they move together, so they add less diversification). Full matrix is in the Excel report.</p>
                  {pairs.slice(0, 10).map((p) => (
                    <div key={p.i + '-' + p.j} className="flex items-center justify-between py-1 border-b border-slate-100 text-[12px]">
                      <span className="text-slate-600 truncate pr-3">{String(A.strats[p.i].name).slice(0, 28)} + {String(A.strats[p.j].name).slice(0, 28)}</span>
                      <span className="font-semibold" style={{ color: p.v > 0.6 ? RED : NAVY }}>{p.v.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </Card>
        </>
      ) : null}

      {tab === 'All Trades' ? (
        <Card>
          <Title right={
            <div className="flex items-center gap-2">
              <select value={tf} onChange={(e) => setTf(e.target.value)} className="px-2 py-1.5 text-[12px] rounded-lg border border-slate-300 bg-white max-w-[220px]">
                <option value="all">All strategies</option>
                {strats.map((s, i) => <option key={i} value={String(i)}>{s.name}</option>)}
              </select>
              <button type="button" onClick={tradeCsv} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download CSV</button>
            </div>
          }>Every trade in entry-time order</Title>
          <div className="overflow-auto max-h-[640px]">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>#</Th><Th>Date</Th><Th>Strategy</Th><Th>Side</Th><Th>Instrument</Th><Th right>Qty</Th><Th>Entry</Th><Th right>Entry price</Th><Th>Exit</Th><Th right>Exit price</Th><Th>Exit reason</Th><Th right>Gross</Th><Th right>Charges</Th><Th right>Net</Th><Th right>Cumulative</Th></tr></thead>
              <tbody>
                {shownRows.map((r, i) => {
                  const nxt = shownRows[i + 1];
                  const last = !nxt || nxt.t[T_DATE] !== r.t[T_DATE];
                  const dt = dayTot[r.t[T_DATE]];
                  return (
                    <React.Fragment key={r.n}>
                      <tr className="border-b border-slate-100 hover:bg-slate-50">
                        <Td>{r.n}</Td><Td>{fmtDate(r.t[T_DATE])}</Td>
                        <td className="px-3 py-2 whitespace-nowrap" title={String(strats[r.si].name)}><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: strats[r.si].color }} />{String(strats[r.si].name).slice(0, 24)}</td>
                        <td className="px-3 py-2 whitespace-nowrap"><span className={'inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ' + (r.t[T_DIR] === 'B' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600')}>{r.t[T_DIR] === 'B' ? 'BUY' : 'SELL'}</span></td> {/* SIDECOL_V1 */}
                        <Td>{r.t[T_TICK]}</Td><Td right>{r.t[T_QTY]}</Td><Td>{r.t[T_ET]}</Td><Td right>{r.t[T_EP].toFixed(2)}</Td><Td>{r.t[T_XT]}</Td><Td right>{r.t[T_XP].toFixed(2)}</Td><Td>{r.t[T_REASON]}</Td>
                        <Td right>{inr(r.t[T_GROSS])}</Td><Td right>{inr(r.t[T_CHG])}</Td><Td right t={tone(r.t[T_NET])} bold>{inr(r.t[T_NET])}</Td><Td right>{inr(r.cum)}</Td>
                      </tr>
                      {last && dt ? (
                        <tr className="bg-slate-100 border-b border-slate-200">
                          <td colSpan={11} className="px-3 py-2 text-[12px] font-bold whitespace-nowrap" style={{ color: NAVY }}>{'Day total | ' + fmtDate(r.t[T_DATE]) + ' | ' + dt.n + ' trades'}</td>
                          <Td right bold>{inr(dt.gross)}</Td><Td right bold>{inr(dt.chg)}</Td><Td right bold t={tone(dt.net)}>{inr(dt.net)}</Td><Td right bold>{inr(r.cum)}</Td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {tradeRows.length > 1500 ? <p className="px-5 py-3 text-[11px] text-slate-400">Showing the first 1,500 of {tradeRows.length} trades. Download the CSV / Excel for all.</p> : null}
        </Card>
      ) : null}

      {tab === 'Day MTM' ? (
        !day ? (
          <Card className="py-14 text-center text-[13px] text-slate-500 px-6">No MTM data for these saved strategies. Re-run and save them again to capture it.</Card>
        ) : (() => {
          const isEst = !A.mtmDay[day];
          const m = isEst ? A.estDay[day] : A.mtmDay[day];
          const hi = Math.max.apply(null, m.total);
          const lo = Math.min.apply(null, m.total);
          let pk = 0; let dd = 0;
          m.total.forEach((v) => { pk = Math.max(pk, v); dd = Math.min(dd, v - pk); });
          const row = A.days.find((r) => r.date === day);
          const close = m.total[m.total.length - 1];
          return (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-[12px] font-semibold text-slate-600">Pick a day</label>
                <select value={day} onChange={(e) => setDaySel(e.target.value)} className="px-3 py-1.5 text-[13px] rounded-lg border border-slate-300 bg-white">
                  {mtmDates.length ? <optgroup label="Minute-by-minute MTM">{mtmDates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}</optgroup> : null}
                  {estDates.length ? <optgroup label="Estimated (closed-trade steps)">{estDates.map((d) => <option key={d} value={d}>{fmtDate(d) + ' (est.)'}</option>)}</optgroup> : null}
                </select>
                <span className="text-[11px] text-slate-400">Opens on the day with the deepest MTM. MTM is before charges.</span>
              </div>
              {isEst ? (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-lg text-[12px] leading-relaxed">
                  Minute-by-minute MTM was not saved for this day{m.names && m.names.length ? ' (missing for: ' + m.names.slice(0, 6).join(', ') + (m.names.length > 6 ? ' +' + (m.names.length - 6) + ' more' : '') + ')' : ''}. This chart is an estimate built from closed trades: it only moves when a trade exits, so real intraday highs and lows are not shown. Drawdown and the SL / target simulator ignore estimated days.
                </div>
              ) : null}
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
                <Kpi label={isEst ? 'Highest (est.)' : 'Highest MTM'} value={inr(hi)} t={tone(hi)} sub={'at ' + m.times[m.total.indexOf(hi)]} />
                <Kpi label={isEst ? 'Lowest (est.)' : 'Lowest MTM'} value={inr(lo)} t={tone(lo)} sub={'at ' + m.times[m.total.indexOf(lo)]} />
                <Kpi label="Max drawdown (day)" value={inr(dd)} t={tone(dd)} sub="peak to trough" />
                <Kpi label="MTM at close" value={inr(close)} t={tone(close)} sub="before charges" />
                <Kpi label="Charges & taxes" value={inr(row ? row.chg : 0)} />
                <Kpi label="Net P&L" value={inr(row ? row.net : 0)} t={tone(row ? row.net : 0)} sub="after charges" />
              </div>
              <MtmLineCard m={m} isEst={isEst} A={A} showStrat={showStrat} setShowStrat={setShowStrat} />
            </>
          );
        })()
      ) : null}

      {tab === 'Simulator' ? <SimTab A={A} sl={slIn} tp={tpIn} setSl={setSlIn} setTp={setTpIn} /> : null}
                    {tab === 'Replay' ? <PortfolioReplay A={A} /> : null}

      <p className="text-[11px] text-slate-400">Simulated backtest results. Past performance does not guarantee future results; slippage and liquidity limits are not included. Capital = peak concurrent margin of the combined portfolio unless you change it.</p>
    </div>
  );
};

/* ---------- panel (Firestore save / load / select / folders) ---------- */
export const fpHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const normTxt = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 5000);
const sameRun = (r, s) => r.start === s.start && r.end === s.end && num(r.tradesCount) === s.tradesCount && Math.abs(num(r.totalPnl) - s.totalPnl) < 1 && (!normTxt(r.strategyText) || normTxt(r.strategyText) === normTxt(s.strategyText));

const PortfolioView = ({ user, result, onUsePrompt }) => {
  const uid = user && user.uid;
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState([]);
  const [folders, setFolders] = useState([]);
  const [openF, setOpenF] = useState({});
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState('');
  const [promptId, setPromptId] = useState('');
  const [copied, setCopied] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [saveFolder, setSaveFolder] = useState('');
  const [search, setSearch] = useState('');
  const [sideHidden, setSideHidden] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState([]);
  const [full, setFull] = useState({});
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [common, setCommon] = useState(false);
  const [capInput, setCapInput] = useState('');
  const fetching = useRef({});

  const current = useMemo(() => buildRun(result), [result]);
  useEffect(() => { if (current) setName(current.summary.defaultName); }, [current]);

  // one scrollbar only: lock the page behind the panel
  useEffect(() => {
    if (!open) return undefined;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);
  useEffect(() => {
    const on = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFs = () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    } catch (e) { /* ignore */ }
  };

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
      setErr('Could not load the portfolio: ' + (e.message || e));
    }
    try {
      const fs = await getDocs(collection(db, 'users', uid, 'portfolio_folders'));
      const fa = [];
      fs.forEach((d) => fa.push({ id: d.id, ...d.data() }));
      fa.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      setFolders(fa);
    } catch (e) {
      setErr((p) => p || 'Could not load folders: ' + (e.message || e));
    }
    setLoading(false);
  };
  useEffect(() => { if (open) load(); /* eslint-disable-next-line */ }, [open, uid]);

  const oldId = current && current.summary.recordId ? 'run_' + current.summary.recordId : null;
  const fpId = current ? 'run_' + (current.summary.recordId || 'x') + '_' + fpHash([current.summary.ticker, current.summary.start, current.summary.end, current.summary.tradesCount, Math.round(current.summary.totalPnl), current.summary.strategyText].join('|')) : null;
  const savedRun = current ? (runs.find((r) => r.id === fpId) || (oldId ? runs.find((r) => r.id === oldId && sameRun(r, current.summary)) : null) || null) : null;
  const docId = savedRun ? savedRun.id : fpId;
  const upToDate = !!savedRun && (savedRun.version || 1) >= 2;

  useEffect(() => { if (savedRun) setSaveFolder(savedRun.folder || ''); }, [savedRun && savedRun.id]); // eslint-disable-line

  const save = async () => {
    if (!current || !uid) return;
    setSaving(true); setErr(''); setMsg('');
    try {
      if (!savedRun && runs.length >= MAX_SAVED) throw new Error('You already have ' + MAX_SAVED + ' saved strategies. Remove one to save a new one.');
      const raw = JSON.stringify(current.payload);
      const packed = await gzip(raw);
      const chunks = [];
      for (let i = 0; i < packed.length; i += CHUNK) chunks.push(packed.slice(i, i + CHUNK));
      if (chunks.length > 12) throw new Error('This backtest is too large to save. Try a shorter period.');
      const base = ['users', uid, 'portfolio_runs', docId];
      const old = await getDocs(collection(db, ...base, 'parts'));
      const ids = chunks.map((_, i) => String(i).padStart(3, '0'));
      const batch = writeBatch(db);
      old.forEach((d) => { if (!ids.includes(d.id)) batch.delete(d.ref); });
      const { defaultName, ...rest } = current.summary;
      batch.set(doc(db, ...base), { ...rest, name: (name || '').trim() || defaultName, folder: saveFolder || '', version: 2, chunks: chunks.length, savedAt: serverTimestamp() });
      chunks.forEach((c, i) => batch.set(doc(db, ...base, 'parts', ids[i]), { i, data: c }));
      await batch.commit();
      setFull((f) => { const n = { ...f }; delete n[docId]; return n; });
      setMsg('Saved to your portfolio.');
      setOpenF((o) => ({ ...o, [saveFolder || 'none']: true }));
      await load();
    } catch (e) {
      setErr('Save failed: ' + (e.message || e));
    }
    setSaving(false);
  };

  const removeRaw = async (id) => {
    try {
      const base = ['users', uid, 'portfolio_runs', id];
      const parts = await getDocs(collection(db, ...base, 'parts'));
      const batch = writeBatch(db);
      parts.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(db, ...base));
      await batch.commit();
      setSelected((s) => s.filter((x) => x !== id));
      setRuns((r) => r.filter((x) => x.id !== id));
    } catch (e) {
      setErr('Delete failed: ' + (e.message || e));
    }
  };
  const remove = async (id) => {
    if (!window.confirm('Remove this strategy from your portfolio?')) return;
    await removeRaw(id);
  };

  // [bulk v6] send strategies of a folder to Bulk Check, and delete the ticked ones of one folder
  const sendToBulk = (list, label) => {
    const items = list.filter((r) => String(r.strategyText || '').trim()).map((r) => ({ text: String(r.strategyText).trim(), name: r.name || '', at: (r.savedAt && r.savedAt.seconds) || 0 })); /* BULKSAVE_V1 */
    if (!items.length) { setErr('None of these strategies has a saved prompt, so nothing can go to Bulk Check.'); return; }
    window.dispatchEvent(new CustomEvent('algosay-bulk-load', { detail: { items, label, skipped: list.length - items.length } }));
    setMenu('');
    setOpen(false);
  };

  const deleteTicked = async (g) => {
    const ids = g.all.filter((r) => selected.includes(r.id)).map((r) => r.id);
    if (!ids.length) return;
    if (!window.confirm('Permanently delete ' + ids.length + ' selected strateg' + (ids.length === 1 ? 'y' : 'ies') + ' from "' + g.name + '"? This cannot be undone.')) return;
    for (const id of ids) { await removeRaw(id); }
    setMsg(ids.length + ' strateg' + (ids.length === 1 ? 'y' : 'ies') + ' deleted.');
  };

  const createFolder = async () => {
    const nm = newFolder.trim().slice(0, 40);
    if (!nm || !uid) return;
    if (folders.some((f) => String(f.name).toLowerCase() === nm.toLowerCase())) { setErr('Folder already exists: ' + nm); return; }
    if (folders.length >= MAX_FOLDERS) { setErr('Maximum ' + MAX_FOLDERS + ' folders.'); return; }
    try {
      const ref = doc(collection(db, 'users', uid, 'portfolio_folders'));
      const b = writeBatch(db);
      b.set(ref, { name: nm, createdAt: serverTimestamp() });
      await b.commit();
      setFolders((f) => f.concat([{ id: ref.id, name: nm }]).sort((a, c) => String(a.name).localeCompare(String(c.name))));
      setNewFolder('');
      setAdding(false);
      setOpenF((o) => ({ ...o, [ref.id]: true }));
      setSaveFolder(ref.id);
      setErr('');
    } catch (e) {
      setErr('Could not create folder: ' + (e.message || e));
    }
  };

  const removeFolder = async (f) => {
    if (!window.confirm('Delete folder "' + f.name + '"? Strategies inside are NOT deleted; they move to Unfiled.')) return;
    try {
      const b = writeBatch(db);
      runs.filter((r) => r.folder === f.id).forEach((r) => b.update(doc(db, 'users', uid, 'portfolio_runs', r.id), { folder: '' }));
      b.delete(doc(db, 'users', uid, 'portfolio_folders', f.id));
      await b.commit();
      setFolders((x) => x.filter((y) => y.id !== f.id));
      setRuns((rs) => rs.map((r) => (r.folder === f.id ? { ...r, folder: '' } : r)));
      setMenu('');
      if (saveFolder === f.id) setSaveFolder('');
    } catch (e) {
      setErr('Could not delete folder: ' + (e.message || e));
    }
  };

  const moveRun = async (id, fid) => {
    try {
      const b = writeBatch(db);
      b.update(doc(db, 'users', uid, 'portfolio_runs', id), { folder: fid });
      await b.commit();
      setRuns((rs) => rs.map((r) => (r.id === id ? { ...r, folder: fid } : r)));
    } catch (e) {
      setErr('Could not move strategy: ' + (e.message || e));
    }
  };

  // [rename_strategy v1] rename a saved strategy (Firestore name field)
  const [runRenaming, setRunRenaming] = useState('');
  const [runRenameVal, setRunRenameVal] = useState('');
  const renameRun = async (r, nm0) => {
    const nm = String(nm0 || '').trim().slice(0, 60);
    if (!nm || !uid) return;
    if (nm === r.name) { setRunRenaming(''); return; }
    if (runs.some((x) => x.id !== r.id && (x.folder || '') === (r.folder || '') && String(x.name || '').toLowerCase() === nm.toLowerCase())) { setErr('A strategy named "' + nm + '" already exists in this folder'); return; }
    try {
      const b = writeBatch(db);
      b.update(doc(db, 'users', uid, 'portfolio_runs', r.id), { name: nm });
      await b.commit();
      setRuns((rs) => rs.map((x) => (x.id === r.id ? { ...x, name: nm } : x)));
      setRunRenaming('');
      setErr('');
    } catch (e) {
      setErr('Could not rename strategy: ' + (e.message || e));
    }
  };

  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_S ? s : [...s, id]));

  // fetch full detail (trades + minute MTM) for the selected runs
  useEffect(() => {
    selected.forEach((id) => {
      const r = runs.find((x) => x.id === id);
      if (!r || (r.version || 1) < 2 || full[id] || fetching.current[id]) return;
      fetching.current[id] = true;
      (async () => {
        try {
          const snap = await getDocs(collection(db, 'users', uid, 'portfolio_runs', id, 'parts'));
          const parts = [];
          snap.forEach((d) => parts.push(d.data()));
          parts.sort((a, b) => a.i - b.i);
          const data = JSON.parse(await gunzip(parts.map((p) => p.data).join('')));
          setFull((f) => ({ ...f, [id]: data }));
        } catch (e) {
          setErr('Could not read saved data: ' + (e.message || e));
        }
        fetching.current[id] = false;
      })();
    });
  }, [selected, runs, full, uid]);

  const chosen = selected.map((id) => runs.find((r) => r.id === id)).filter(Boolean);
  const legacy = chosen.filter((r) => (r.version || 1) < 2);
  const pending = chosen.filter((r) => (r.version || 1) >= 2 && !full[r.id]);
  const ready = chosen.map((r, i) => ({ r, i })).filter((x) => (x.r.version || 1) >= 2 && full[x.r.id]);
  const strats = ready.map((x) => ({ name: x.r.name, color: strategyColor(x.i), margin: x.r.margin, trades: full[x.r.id].trades || [], mtm: full[x.r.id].mtm || {} }));
  const A = useMemo(() => (strats.length >= MIN_S && !pending.length ? analyze(strats, common, Number(capInput) || 0) : null), [full, selected, runs, common, capInput]); // eslint-disable-line

  const q = search.trim().toLowerCase();
  const matches = (r) => !q || (String(r.name) + ' ' + String(r.ticker)).toLowerCase().includes(q);
  const selectable = (list) => list.filter((r) => (r.version || 1) >= 2).map((r) => r.id);
  const toggleMany = (ids) => setSelected((s) => (ids.every((id) => s.includes(id)) ? s.filter((x) => !ids.includes(x)) : s.concat(ids.filter((id) => !s.includes(id))).slice(0, MAX_S)));

  const [dragId, setDragId] = useState('');
  const [lim, setLim] = useState({});
  const [overId, setOverId] = useState('');
  const [renaming, setRenaming] = useState('');
  const [renameVal, setRenameVal] = useState('');
  /* PFFOLDELALL_V1: multi-folder delete */
  const [fMode, setFMode] = useState(false);
  const [fPick, setFPick] = useState([]);
  const [fBusy, setFBusy] = useState('');

  const renameFolder = async (f, nm0) => {
    const nm = String(nm0 || '').trim().slice(0, 40);
    if (!nm || !uid) return;
    if (nm === f.name) { setRenaming(''); return; }
    if (folders.some((x) => x.id !== f.id && String(x.name).toLowerCase() === nm.toLowerCase())) { setErr('Folder already exists: ' + nm); return; }
    try {
      const b = writeBatch(db);
      b.update(doc(db, 'users', uid, 'portfolio_folders', f.id), { name: nm });
      await b.commit();
      setFolders((fs) => fs.map((x) => (x.id === f.id ? { ...x, name: nm } : x)).sort((a, c) => String(a.name).localeCompare(String(c.name))));
      setRenaming('');
      setErr('');
    } catch (e) {
      setErr('Could not rename folder: ' + (e.message || e));
    }
  };

  const dropOn = (e, fid) => {
    e.preventDefault();
    setOverId('');
    const id = e.dataTransfer.getData('text/plain') || dragId;
    setDragId('');
    if (!id) return;
    const to = fid === 'none' ? '' : fid;
    const run = runs.find((r) => r.id === id);
    if (run && (run.folder || '') === to) return;
    moveRun(id, to);
  };

  const bulkDelete = async (list, label) => {
    if (!list.length) return;
    if (!window.confirm('Permanently delete ' + list.length + ' saved strateg' + (list.length === 1 ? 'y' : 'ies') + ' in "' + label + '"? This cannot be undone.')) return;
    for (const r of list) { await removeRaw(r.id); }
    setMenu('');
    await load();
  };

  const toggleFolderPick = (id) => setFPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.concat([id])));
  const deleteFolders = async () => {
    const fl = folders.filter((f) => fPick.includes(f.id));
    if (!fl.length || fBusy) return;
    const rs = runs.filter((r) => fPick.includes(r.folder));
    if (!window.confirm('Permanently delete ' + fl.length + ' folder' + (fl.length === 1 ? '' : 's') + ' and the ' + rs.length + ' strateg' + (rs.length === 1 ? 'y' : 'ies') + ' inside ' + (fl.length === 1 ? 'it' : 'them') + '? This cannot be undone.')) return;
    try {
      for (let i = 0; i < rs.length; i++) {
        setFBusy('Deleting ' + (i + 1) + '/' + rs.length + '...');
        await removeRaw(rs[i].id);
      }
      setFBusy('Deleting folders...');
      for (let i = 0; i < fl.length; i += 400) {
        const b = writeBatch(db);
        fl.slice(i, i + 400).forEach((f) => b.delete(doc(db, 'users', uid, 'portfolio_folders', f.id)));
        await b.commit();
      }
      const gone = fl.map((f) => f.id);
      setFolders((x) => x.filter((y) => !gone.includes(y.id)));
      setRuns((r0) => r0.filter((r) => !gone.includes(r.folder)));
      if (gone.includes(saveFolder)) setSaveFolder('');
      setFPick([]);
      setFMode(false);
      setMenu('');
      setErr('');
      setMsg(fl.length + ' folder' + (fl.length === 1 ? '' : 's') + ' and ' + rs.length + ' strateg' + (rs.length === 1 ? 'y' : 'ies') + ' deleted.');
    } catch (e) {
      setErr('Could not delete folders: ' + (e.message || e));
    }
    setFBusy('');
    await load();
  };

  const pill = 'px-2 py-0.5 text-[11px] font-semibold rounded-md border ';
  const smallBtn = 'px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer';
  const dangerBtn = 'px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white border border-rose-300 text-rose-600 hover:bg-rose-50 cursor-pointer';

  // folders first, Unfiled always last
  const groups = folders.map((f) => ({ id: f.id, name: f.name, real: f })).concat([{ id: 'none', name: 'Unfiled', real: null }]).map((g) => {
    const all = runs.filter((r) => (g.real ? r.folder === g.id : !r.folder || !folders.some((f) => f.id === r.folder)));
    const nameHit = q && String(g.name).toLowerCase().includes(q);
    return { ...g, all, list: nameHit ? all : all.filter(matches) };
  }).filter((g) => !q || g.list.length);
  const visibleIds = selectable(groups.reduce((a, g) => a.concat(g.list), []));
  const allVisibleOn = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
  const anyOpen = groups.some((g) => openF[g.id]);
  const setAllOpen = (v) => setOpenF(groups.reduce((o, g) => ({ ...o, [g.id]: v }), {}));

  const dots = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" /></svg>
  );

  const checkBox = (state, onClick, label, color) => (
    <button type="button" role="checkbox" aria-checked={state === 'some' ? 'mixed' : state === 'all'} aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={'w-[18px] h-[18px] shrink-0 rounded-[5px] border flex items-center justify-center text-[10px] font-bold text-white cursor-pointer ' + (state === 'off' ? 'bg-white border-slate-300 hover:border-slate-500' : 'border-transparent')}
      style={state === 'off' ? undefined : { background: color || NAVY }}>
      {state === 'all' ? <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5 9-10" /></svg> : state === 'some' ? <span className="w-2 h-[2px] bg-white rounded" /> : null}
    </button>
  );

  const copyPrompt = async (key, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(''), 1500);
    } catch (e) {
      setErr('Could not copy. Select the text and copy it.');
    }
  };

  const promptBlock = (key, saved) => {
    const isOpen = promptId === key;
    // the backend may wrap the typed text with settings: keep only what the user typed
    const raw = String(saved || '');
    const wrapped = raw.startsWith('User Strategy: ');
    const end = raw.search(/\.\s+Global Entry Fallback:/);
    const value = wrapped ? raw.slice(15, end > 0 ? end : raw.length) : raw;
    const maybeCut = raw.length === 400 && end < 0;
    const applyPrompt = () => {
      if (maybeCut && !window.confirm('This older prompt may be cut off at 400 characters. Check it before running. Continue?')) return;
      onUsePrompt(value);
      setOpen(false);
    };
    return (
      <div onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => setPromptId(isOpen ? '' : key)} aria-expanded={isOpen} className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer">
          {isOpen ? 'Hide prompt' : 'View prompt'}
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className={isOpen ? 'rotate-180' : ''}><path d="M6 9l6 6 6-6" /></svg>
        </button>
        {isOpen ? (
          <div className="mt-1.5 rounded-lg border border-slate-200 bg-white p-2.5 cursor-auto">
            {value ? (
              <>
                <div className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-700 select-text">{value}</div>
                <button type="button" onClick={() => copyPrompt(key, value)} className="mt-2 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">{copied === key ? 'Copied' : 'Copy'}</button>
                {onUsePrompt ? <button type="button" onClick={applyPrompt} className="mt-2 ml-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md text-white cursor-pointer" style={{ background: GREEN }}>Use this prompt</button> : null}
              </>
            ) : (
              <div className="text-[11px] text-slate-400">Prompt was not saved for this strategy.</div>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  const strategyRow = (r) => {
    const on = selected.includes(r.id);
    const old = (r.version || 1) < 2;
    const key = 'r:' + r.id;
    return (
      <div key={r.id} className={'border-t border-slate-100 ' + (on ? 'bg-indigo-50/60' : 'bg-white hover:bg-slate-50') + (dragId === r.id ? ' opacity-40' : '')}>
        <div draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move'; setDragId(r.id); }} onDragEnd={() => { setDragId(''); setOverId(''); }} onClick={() => toggle(r.id)} className="flex items-start gap-2.5 pl-4 pr-1.5 py-2.5 cursor-pointer">
          <div className="pt-0.5">{checkBox(on ? 'all' : 'off', () => toggle(r.id), 'Select ' + r.name, on ? strategyColor(selected.indexOf(r.id)) : undefined)}</div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[12px] font-semibold truncate" style={{ color: NAVY }} title={r.name}>{r.name}</span>
              {old ? <span className="text-[9px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1">old</span> : null}
            </div>
            <div className="mt-0.5 text-[10px] text-slate-500 truncate">{r.ticker} | {fmtDate(r.start)} to {fmtDate(r.end)}</div>
            <div className="mt-0.5 text-[12px] font-semibold tabular-nums" style={{ color: num(r.totalPnl) >= 0 ? GREEN : RED }}>{inr(num(r.totalPnl))}</div>
            {promptBlock(r.id, r.strategyText)}
          </div>
          <button type="button" onClick={(e) => { e.stopPropagation(); setMenu(menu === key ? '' : key); setRunRenaming(''); }} className="p-1 rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-200/70 cursor-pointer" title="Rename, move or remove" aria-expanded={menu === key}>{dots}</button>
        </div>
        {menu === key ? (
          <div className="pl-11 pr-3 pb-2.5 space-y-1.5">
            {runRenaming === r.id ? (
              <div className="flex gap-1.5">
                <input autoFocus value={runRenameVal} maxLength={60} onChange={(e) => setRunRenameVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') renameRun(r, runRenameVal); if (e.key === 'Escape') setRunRenaming(''); }} className="flex-1 min-w-0 px-2 py-1 text-[12px] rounded-md border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                <button type="button" onClick={() => renameRun(r, runRenameVal)} className="px-2.5 py-1 text-[11px] font-semibold rounded-md text-white cursor-pointer" style={{ background: GREEN }}>Save</button>
                <button type="button" onClick={() => setRunRenaming('')} className={smallBtn}>Cancel</button>
              </div>
            ) : (
              <button type="button" onClick={() => { setRunRenaming(r.id); setRunRenameVal(r.name || ''); }} className={smallBtn}>Rename</button>
            )}
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Move to folder</label>
            <div className="flex gap-1.5">
              <select value={r.folder || ''} onChange={(e) => { moveRun(r.id, e.target.value); setOpenF((o) => ({ ...o, [e.target.value || 'none']: true })); setMenu(''); }} className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded-md border border-slate-300 bg-white text-slate-700">
                <option value="">Unfiled</option>
                {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <button type="button" onClick={() => remove(r.id)} className={dangerBtn}>Remove</button>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const folderBlock = (g) => {
    const isOpen = q ? true : !!openF[g.id];
    const ids = selectable(g.list);
    const picked = g.all.filter((r) => selected.includes(r.id)).length;
    const pickedShown = ids.filter((id) => selected.includes(id)).length;
    const state = !pickedShown ? 'off' : pickedShown === ids.length ? 'all' : 'some';
    const key = 'f:' + g.id;
    const total = sum(g.all.map((r) => num(r.totalPnl)));
    const flip = () => setOpenF((o) => ({ ...o, [g.id]: !o[g.id] }));
    return (
      <div key={g.id} onDragOver={(e) => { e.preventDefault(); if (overId !== g.id) setOverId(g.id); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOverId(''); }} onDrop={(e) => dropOn(e, g.id)}
        className={'rounded-xl border bg-white overflow-hidden transition ' + (overId === g.id ? 'border-indigo-500 ring-2 ring-indigo-300' : picked ? 'border-indigo-300' : 'border-slate-200')}>
        <div className={'flex items-center gap-2.5 pl-3 pr-1.5 py-2.5 ' + (isOpen ? 'bg-slate-50' : 'hover:bg-slate-50')}>
          {fMode ? (g.real ? checkBox(fPick.includes(g.id) ? 'all' : 'off', () => toggleFolderPick(g.id), 'Select folder ' + g.name + ' for delete', '#DC2626') : <span className="w-[18px] shrink-0" />) : checkBox(state, () => toggleMany(ids), 'Select all in ' + g.name)}
          <button type="button" onClick={flip} aria-expanded={isOpen} className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer">
            <svg width="18" height="18" viewBox="0 0 24 24" className="shrink-0" fill={g.real ? '#DBEAFE' : '#F1F5F9'} stroke={g.real ? '#2563EB' : '#94A3B8'} strokeWidth="1.8" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-semibold truncate" style={{ color: NAVY }}>{g.name}</span>
              <span className="block text-[10px] text-slate-500 truncate">
                {g.all.length} strateg{g.all.length === 1 ? 'y' : 'ies'}
                {g.all.length ? <span className="font-semibold" style={{ color: total >= 0 ? GREEN : RED }}>{' | ' + inr(total)}</span> : null}
              </span>
            </span>
            {picked ? <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-bold text-white" style={{ background: NAVY }}>{picked}</span> : null}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={'shrink-0 text-slate-400 transition-transform ' + (isOpen ? 'rotate-180' : '')}><path d="M6 9l6 6 6-6" /></svg>
          </button>
          {g.all.length ? <button type="button" onClick={(e) => { e.stopPropagation(); sendToBulk(g.all, g.name); }} className="px-2 py-1 rounded-md text-[11px] font-semibold border border-indigo-300 text-indigo-700 bg-white hover:bg-indigo-50 cursor-pointer whitespace-nowrap" title="Load every strategy of this folder into Bulk Check (then just change the date)">Bulk Check</button> : null}
          <button type="button" onClick={() => { setMenu(menu === key ? '' : key); setRenaming(''); }} className={'p-1 rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-200/70 cursor-pointer ' + (g.real || g.all.length ? '' : 'invisible')} title="Folder options" aria-expanded={menu === key}>{dots}</button>
        </div>

        {menu === key ? (
          <div className="px-3 py-2 border-t border-slate-100 bg-slate-50">
            {g.real && renaming === g.id ? (
              <div className="flex gap-1.5">
                <input autoFocus value={renameVal} onChange={(e) => setRenameVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') renameFolder(g.real, renameVal); if (e.key === 'Escape') setRenaming(''); }} className="flex-1 min-w-0 px-2 py-1 text-[12px] rounded-md border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                <button type="button" onClick={() => renameFolder(g.real, renameVal)} className="px-2.5 py-1 text-[11px] font-semibold rounded-md text-white cursor-pointer" style={{ background: GREEN }}>Save</button>
                <button type="button" onClick={() => setRenaming('')} className={smallBtn}>Cancel</button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {g.real ? <button type="button" onClick={() => { setRenaming(g.id); setRenameVal(g.name); }} className={smallBtn}>Rename</button> : null}
                {g.real ? <button type="button" onClick={() => removeFolder(g.real)} className={smallBtn} title="Strategies inside move to Unfiled">Delete folder</button> : null}
                {g.all.length ? <button type="button" onClick={() => bulkDelete(g.all, g.name)} className={dangerBtn} title="Permanently deletes the strategies in this folder">Delete all strategies</button> : null}
              </div>
            )}
          </div>
        ) : null}

        {isOpen && picked ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-indigo-100 bg-indigo-50/70 px-3 py-2">
            <span className="text-[11px] font-semibold text-indigo-900">{picked} selected</span>
            <button type="button" onClick={() => sendToBulk(g.all.filter((r) => selected.includes(r.id)), g.name + ' (selected)')} className={smallBtn}>Send selected to Bulk Check</button>
            <button type="button" onClick={() => deleteTicked(g)} className={dangerBtn}>{'Delete selected (' + picked + ')'}</button>
          </div>
        ) : null}
        {isOpen ? (
          g.list.length ? <>{g.list.slice(0, lim[g.id] || 200).map(strategyRow)}{g.list.length > (lim[g.id] || 200) ? <button type="button" onClick={() => setLim((p) => ({ ...p, [g.id]: (p[g.id] || 200) + 300 }))} className="w-full cursor-pointer border-t border-slate-100 px-4 py-2 text-[11px] font-semibold text-indigo-600 hover:bg-slate-50">{'Show more (' + (g.list.length - (lim[g.id] || 200)) + ' hidden)'}</button> : null}</> : <div className="border-t border-slate-100 px-4 py-4 text-center text-[11px] text-slate-400">Empty folder. Drag a strategy here.</div>
        ) : null}
      </div>
    );
  };

  const iconBtn = 'flex items-center gap-2 px-3 py-2 rounded-lg text-[12px] font-semibold border border-white/20 text-white hover:bg-white/10 cursor-pointer transition';

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="fixed bottom-4 right-4 z-[90] flex items-center gap-2 px-5 py-3 rounded-full text-white text-[13px] font-semibold shadow-[0_8px_24px_rgba(15,27,45,0.35)] hover:scale-[1.03] active:scale-[0.98] transition cursor-pointer" style={{ background: NAVY }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>
        My Portfolio
        {current && !upToDate ? <span className="w-2 h-2 rounded-full bg-emerald-400" title="Latest backtest is ready to save" /> : null}
      </button>

      {open ? (
        <div className="fixed inset-0 z-[998] flex flex-col bg-[#EEF1F6]">
          <header className="shrink-0 text-white" style={{ background: 'linear-gradient(100deg,#070D1F 0%,#0B1530 50%,#0F2547 100%)' }}>
            <div className="flex items-center gap-4 px-4 md:px-6 h-16">
              <AlgoLogo />
              <div className="leading-none">
                <div className="text-[19px] font-bold tracking-tight">Algo<span style={{ color: '#34D399' }}>Say</span></div>
                <div className="mt-1 text-[9px] tracking-[0.3em] text-slate-400 font-semibold">PORTFOLIO LAB</div>
              </div>
              <div className="hidden md:block mx-2 h-8 w-px bg-white/15" />
              <div className="hidden md:block">
                <div className="text-[15px] font-semibold">My Portfolio</div>
                <div className="text-[11px] text-slate-400">Save, group in folders, combine up to {MAX_S} strategies, simulate overall MTM SL / target</div>
              </div>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" onClick={() => setSideHidden((v) => !v)} className={iconBtn} title="Show or hide the saved strategies column">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>
                  <span className="hidden sm:inline">{sideHidden ? 'Show strategies' : 'Hide strategies'}</span>
                </button>
                <button type="button" onClick={toggleFs} className={iconBtn} title="Browser full screen">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" /></svg>
                  <span className="hidden sm:inline">{isFs ? 'Exit full screen' : 'Full screen'}</span>
                </button>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-2 rounded-lg border border-white/20 text-white hover:bg-white/10 cursor-pointer">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
                </button>
              </div>
            </div>
            <div className="h-[3px]" style={{ background: 'linear-gradient(90deg,#2563EB,#38BDF8,#22C55E)' }} />
          </header>

          <div className="flex flex-1 min-h-0">
            {!sideHidden ? (
              <aside className="w-full lg:w-[370px] shrink-0 overflow-y-auto border-r border-slate-200 bg-[#F6F8FB] relative">
                <div className="p-4 space-y-4">
                  <Card className="p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">Latest backtest</div>
                    {current ? (
                      <div>
                        <div className="flex flex-wrap gap-1.5 mb-2">
                          <span className={pill + 'bg-sky-50 text-sky-700 border-sky-200'}>{current.summary.ticker}</span>
                          {current.summary.timeframe ? <span className={pill + 'bg-violet-50 text-violet-700 border-violet-200'}>{current.summary.timeframe}</span> : null}
                          <span className={pill + 'bg-emerald-50 text-emerald-700 border-emerald-200'}>{current.summary.days} days</span>
                          <span className={pill + 'bg-slate-50 text-slate-600 border-slate-200'}>{current.summary.tradesCount} trades</span>
                        </div>
                        <div className="text-[12px] text-slate-500">{current.summary.start} to {current.summary.end}</div>
                        <div className="text-[15px] font-semibold mt-1" style={{ color: current.summary.totalPnl >= 0 ? GREEN : RED }}>{inr(current.summary.totalPnl)}</div>
                        <div className="text-[11px] mt-1" style={{ color: current.summary.mtmDays ? '#047857' : '#B45309' }}>{current.summary.mtmDays ? 'Minute MTM captured for ' + current.summary.mtmDays + ' of ' + current.summary.days + ' day(s)' : 'No minute MTM in this result (drawdown will use closed trades)'}</div>
                        {promptBlock('latest', current.summary.strategyText)}
                        {upToDate ? (
                          <div className="mt-3 text-[12px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">Already saved in portfolio</div>
                        ) : (
                          <>
                            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Strategy name" className="w-full mt-3 mb-2 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                            <select value={saveFolder} onChange={(e) => setSaveFolder(e.target.value)} className="w-full mb-2 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white">
                              <option value="">Save in: Unfiled</option>
                              {folders.map((f) => <option key={f.id} value={f.id}>{'Save in: ' + f.name}</option>)}
                            </select>
                            <button type="button" disabled={saving} onClick={save} className="w-full py-2.5 rounded-lg text-white text-[13px] font-semibold cursor-pointer active:scale-[0.99] disabled:opacity-60" style={{ background: NAVY }}>{saving ? 'Saving...' : savedRun ? 'Update saved copy (full detail)' : 'Save to portfolio'}</button>
                          </>
                        )}
                      </div>
                    ) : (
                      <p className="text-[12px] text-slate-500 leading-relaxed">Run a backtest first. When the result appears you can save it here.</p>
                    )}
                    {msg ? <div className="mt-2 text-[12px] font-medium text-emerald-700">{msg}</div> : null}
                  </Card>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div>
                        <div className="text-[14px] font-bold" style={{ color: NAVY }}>My strategies</div>
                        <div className="text-[11px] text-slate-500">{runs.length}/{MAX_SAVED} saved | {selected.length} selected</div>
                      </div>
                      <button type="button" onClick={() => { setAdding((v) => !v); setNewFolder(''); }} className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold rounded-lg text-white cursor-pointer" style={{ background: NAVY }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                        New folder
                      </button>
                    </div>
                    {adding ? (
                      <div className="flex gap-1.5 mb-2 p-2 rounded-xl border border-slate-200 bg-white">
                        <input autoFocus value={newFolder} maxLength={40} onChange={(e) => setNewFolder(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') createFolder(); if (e.key === 'Escape') setAdding(false); }} placeholder="Folder name" className="flex-1 min-w-0 px-2.5 py-1.5 text-[12px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                        <button type="button" onClick={createFolder} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg text-white cursor-pointer" style={{ background: GREEN }}>Create</button>
                        <button type="button" onClick={() => setAdding(false)} className={smallBtn}>Cancel</button>
                      </div>
                    ) : null}
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search folder, name or ticker" className="w-full px-3 py-2 text-[12px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                    <div className="flex items-center justify-between py-2 text-[11px] font-semibold text-slate-600">
                      <button type="button" disabled={!visibleIds.length} onClick={() => toggleMany(visibleIds)} className="hover:text-slate-900 cursor-pointer disabled:opacity-40">{allVisibleOn ? 'Unselect all' : 'Select all'}</button>
                      <div className="flex gap-3">
                        {selected.length ? <button type="button" onClick={() => setSelected([])} className="hover:text-slate-900 cursor-pointer">Clear</button> : null}
                        {!q ? <button type="button" onClick={() => setAllOpen(!anyOpen)} className="hover:text-slate-900 cursor-pointer">{anyOpen ? 'Collapse all' : 'Expand all'}</button> : null}
                      </div>
                    </div>
                    {folders.length ? (
                      <div className="flex flex-wrap items-center gap-2 pb-2">
                        {!fMode ? (
                          <button type="button" onClick={() => { setFMode(true); setFPick([]); }} className={dangerBtn}>Select folders to delete</button>
                        ) : (
                          <>
                            <button type="button" disabled={!!fBusy} onClick={() => setFPick(fPick.length === folders.length ? [] : folders.map((f) => f.id))} className={smallBtn}>{fPick.length === folders.length ? 'Unselect all folders' : 'Select all folders'}</button>
                            <button type="button" disabled={!fPick.length || !!fBusy} onClick={deleteFolders} className={dangerBtn + ' disabled:opacity-40'}>{fBusy || ('Delete ' + fPick.length + ' folder' + (fPick.length === 1 ? '' : 's') + ' + strategies')}</button>
                            <button type="button" disabled={!!fBusy} onClick={() => { setFMode(false); setFPick([]); }} className={smallBtn}>Cancel</button>
                            <span className="text-[10px] text-slate-500">{runs.filter((r) => fPick.includes(r.folder)).length + ' strategies inside will also be deleted'}</span>
                          </>
                        )}
                      </div>
                    ) : null}
                    {loading ? <p className="py-2 text-[12px] text-slate-500">Loading...</p> : null}
                    {!loading && q && !groups.length ? <p className="py-2 text-[12px] text-slate-500">No match found.</p> : null}
                    <div className="flex flex-col gap-2">{groups.map(folderBlock)}</div>
                    <p className="mt-2 text-[10px] text-slate-400">Tip: drag a strategy onto a folder to move it.</p>
                  </div>

                  <Card className="p-4 space-y-3">
                    <label className="flex items-center gap-2 text-[12px] font-semibold text-slate-700 cursor-pointer"><input type="checkbox" checked={common} onChange={(e) => setCommon(e.target.checked)} />Common period only</label>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Capital for ROI (optional)</div>
                      <input value={capInput} onChange={(e) => setCapInput(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Default = peak combined margin" className="w-full px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                    </div>
                  </Card>
                </div>
                {selected.length >= MIN_S ? (
                  <div className="sticky bottom-0 z-10 p-3 bg-gradient-to-t from-[#F6F8FB] via-[#F6F8FB] to-transparent">
                    <button type="button" onClick={() => setSideHidden(true)} className="w-full py-2.5 rounded-lg text-white text-[13px] font-semibold cursor-pointer shadow-lg active:scale-[0.99]" style={{ background: 'linear-gradient(90deg,#0F1B2D,#10445A)' }}>{'View report (' + selected.length + ' selected)'}</button>
                  </div>
                ) : null}
              </aside>
            ) : null}

            <main className="flex-1 min-w-0 overflow-y-auto">
              <div className="max-w-[1700px] mx-auto px-4 md:px-8 py-4 pb-12 space-y-5">
                {err ? <div className="bg-[#FDECEC] text-[#B42F2F] p-3 rounded-lg border border-[#F5C2C2] text-[13px] font-semibold break-words">{err}</div> : null}
                {legacy.length ? (
                  <div className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-lg text-[12px] leading-relaxed">
                    {legacy.map((r) => r.name).join(', ')} {legacy.length > 1 ? 'were' : 'was'} saved in the old format (daily P&amp;L only), so {legacy.length > 1 ? 'they are' : 'it is'} left out of the report. Run {legacy.length > 1 ? 'them' : 'it'} again and save to get the full detail.
                  </div>
                ) : null}

                {selected.length < MIN_S ? (
                  <Card className="flex flex-col items-center justify-center text-center py-24 px-6">
                    <AlgoLogo size={54} />
                    <div className="text-[18px] font-semibold mt-4" style={{ color: NAVY }}>Combined report appears here</div>
                    <p className="text-[13px] text-slate-500 mt-1 max-w-md">Tick one or more (up to {MAX_S}) saved strategies on the left (use folders to keep them neat). One strategy gives its full report too. The report updates instantly. Free, no extra credits.</p>
                  </Card>
                ) : pending.length ? (
                  <Card className="flex flex-col items-center justify-center py-24">
                    <div className="animate-spin h-9 w-9 border-4 border-t-transparent rounded-full mb-3" style={{ borderColor: NAVY, borderTopColor: 'transparent' }} />
                    <div className="text-[13px] text-slate-600">Loading saved strategies...</div>
                  </Card>
                ) : !A ? (
                  <Card className="py-16 text-center text-[13px] text-slate-500 px-6">Select at least {MIN_S} strategy in the new format.</Card>
                ) : A.empty ? (
                  <Card className="py-16 text-center text-[13px] text-slate-500">No common period. Turn off "Common period only".</Card>
                ) : (
                  <ReportBody A={A} strats={A.strats} />
                )}
              </div>
            </main>
          </div>
        </div>
      ) : null}
    </>
  );
};

export default PortfolioView;