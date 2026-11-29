// PORTFOLIO_VIEW_V2
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { collection, doc, getDocs, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

const MIN_S = 2;
const MAX_S = 6;
const CHUNK = 700000;
const NAVY = '#0F1B2D';
const GREEN = '#1F9D6B';
const RED = '#D64545';
const COLORS = ['#2563EB', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// trade row layout (compact arrays stored in Firestore)
const T_DATE = 0, T_TICK = 1, T_DTE = 2, T_QTY = 3, T_ET = 4, T_EP = 5, T_XT = 6, T_XP = 7, T_REASON = 8, T_GROSS = 9, T_CHG = 10, T_NET = 11, T_DIR = 12;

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
const gzip = async (str) => {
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
        if (tm && val !== null && val !== undefined && isFinite(Number(val))) rows.push([tm, Math.round(Number(val))]);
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
    trades.push([d, String(r.Ticker || ''), num(r.DTE), num(r.Qty), hhmm(r.Entry_Time), num(r.Entry_Price), hhmm(r.Exit_Time), num(r.Exit_Price), String(r.Exit_Reason || ''), gross, chg, net, /short|sell/i.test(String(r.Direction || '')) ? 'S' : 'B']);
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
      strategyText: text.slice(0, 400),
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
  const lines = list.map((p) => {
    const map = new Map(p.ser.map((x) => [x[0], x[1]]));
    let last = 0;
    const v = times.map((tm) => { if (map.has(tm)) last = map.get(tm); return last; });
    return { si: p.si, v };
  });
  const total = times.map((_, i) => lines.reduce((a, l) => a + l.v[i], 0));
  return { times, lines, total };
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
  const byDay = {};
  dates.forEach((d) => { byDay[d] = { date: d, trades: 0, gross: 0, chg: 0, net: 0, dte: null, first: '', last: '', cum: 0, c2c: 0 }; });
  all.forEach(({ si, t }) => {
    const r = byDay[t[T_DATE]];
    r.trades += 1; r.gross += t[T_GROSS]; r.chg += t[T_CHG]; r.net += t[T_NET];
    if (r.dte === null) r.dte = t[T_DTE];
    if (!r.first || (t[T_ET] && t[T_ET] < r.first)) r.first = t[T_ET];
    if (t[T_XT] > r.last) r.last = t[T_XT];
    sd[si][t[T_DATE]] = (sd[si][t[T_DATE]] || 0) + t[T_NET];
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
  if (!mtmDays) { maxDd = c2cMax; ddAt = ''; }

  const dayRows = dates.map((d) => byDay[d]);
  const dayNets = dayRows.map((r) => r.net);
  const net = sum(dayNets);
  const gross = sum(dayRows.map((r) => r.gross));
  const chg = sum(dayRows.map((r) => r.chg));
  const capital = capOverride > 0 ? capOverride : sum(strats.map((s) => num(s.margin)));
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
  const corr = arrs.map((a) => arrs.map((b) => pearson(a, b)));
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
  if (tS.pf !== null) ins.push([tS.pf >= 1.5 ? 'GOOD' : tS.pf < 1 ? 'WATCH' : 'INFO', 'Profit factor ' + tS.pf.toFixed(2) + ': for every Rs 1 lost, the portfolio earned Rs ' + tS.pf.toFixed(2) + '. (Above 1.5 is healthy.)']);
  else ins.push(['GOOD', 'No losing trades in this period.']);
  ins.push(['INFO', 'Trade win rate ' + tS.winRate.toFixed(0) + '% with average win ' + inr(tS.avgWin) + ' vs average loss ' + inr(Math.abs(tS.avgLoss)) + '. Expectancy = ' + inr(tS.n ? tS.net / tS.n : 0) + ' per trade.']);
  if (maxDd < 0) ins.push(['INFO', 'Worst drawdown (peak to bottom) was ' + inr(Math.abs(maxDd)) + (ddAt ? ' (low on ' + fmtDate(ddAt.slice(0, 10)) + ')' : '') + (net > 0 ? '. Net profit is ' + (net / Math.abs(maxDd)).toFixed(1) + 'x the worst drawdown.' : '.') + (mtmDays ? '' : ' (closed-trade basis, no minute data)')]);
  ins.push(['INFO', 'Longest winning streak ' + st.mw + ' trades, longest losing streak ' + st.ml + ' trades.']);
  if (sumDd < 0 && maxDd < 0) {
    const ben = (1 - Math.abs(maxDd) / Math.abs(sumDd)) * 100;
    ins.push([ben > 0 ? 'GOOD' : 'WATCH', 'Portfolio max drawdown is ' + Math.abs(ben).toFixed(0) + '% ' + (ben > 0 ? 'lower' : 'higher') + ' than the sum of the individual strategy drawdowns.']);
  }
  if (offd.length) ins.push([avgCorr > 0.6 ? 'WATCH' : 'GOOD', 'Average daily P&L correlation between strategies is ' + avgCorr.toFixed(2) + (avgCorr > 0.6 ? '. They move together, so diversification is limited.' : '. Good diversification.')]);
  const topS = sStats.slice().sort((a, b) => b.net - a.net)[0];
  if (net > 0 && topS && topS.contrib > 60) ins.push(['WATCH', topS.name + ' contributes ' + topS.contrib.toFixed(0) + '% of the total profit. The portfolio depends heavily on it.']);
  sStats.filter((s) => s.net < 0).forEach((s) => ins.push(['WATCH', s.name + ' lost ' + inr(Math.abs(s.net)) + ' in this period and is dragging the portfolio.']));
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
    maxDd, ddAt, ddMin: mtmDays ? longest : null, ddSource, c2cMax, mtmDays,
    recovery: maxDd ? net / Math.abs(maxDd) : null,
    cumC, c2c, strats: sStats, corr, avgCorr, sumDd,
    ddBenefit: sumDd && maxDd ? (1 - Math.abs(maxDd) / Math.abs(sumDd)) * 100 : null,
    weekday, dte, hours, sides, reasons, monthly, calendar, yearly, years: yearsList,
    mtmDay, trades, insights: ins,
    expectancyDay: nD ? net / nD : 0,
  };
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
  <Card className="p-4">
    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
    <div className="mt-1.5 text-[21px] font-semibold tracking-tight" style={{ color: t === 'pos' ? GREEN : t === 'neg' ? RED : NAVY }}>{value}</div>
    {sub ? <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div> : null}
  </Card>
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

const LineChart = ({ labels, series, h = 300, fmt }) => {
  const W = 900; const H = h; const L = 64; const R = 16; const T = 14; const B = 28;
  const [hv, setHv] = useState(null);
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
      {xl.map((i) => <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#7A869A">{f(labels[i])}</text>)}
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
          <text x={tx + 12} y={T + 20} fontSize="11" fill="#9FB0C8">{labels[hv]}</text>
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
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' }));
  a.download = fileName;
  a.click();
};

const TABS = ['Overview', 'Insights', 'Day-wise', 'Calendar', 'Monthly', 'Breakdown', 'Strategies', 'All Trades', 'Day MTM'];
const INS_STYLE = { GOOD: 'bg-emerald-50 text-emerald-700 border-emerald-200', WATCH: 'bg-amber-50 text-amber-700 border-amber-200', INFO: 'bg-sky-50 text-sky-700 border-sky-200' };

/* ---------- full report (same sections as a single-strategy report) ---------- */
export const ReportBody = ({ A, strats }) => {
  const [tab, setTab] = useState('Overview');
  const [showStrat, setShowStrat] = useState(true);
  const [daySel, setDaySel] = useState('');
  const [tf, setTf] = useState('all');

  const mtmDates = useMemo(() => Object.keys(A.mtmDay || {}).sort(), [A]);
  const deepest = useMemo(() => {
    let best = null; let bv = Infinity;
    mtmDates.forEach((d) => { const v = Math.min.apply(null, A.mtmDay[d].total); if (v < bv) { bv = v; best = d; } });
    return best;
  }, [A, mtmDates]);
  const day = daySel && A.mtmDay[daySel] ? daySel : deepest;

  const calMonths = useMemo(() => Array.from(new Set(A.dates.map((d) => d.slice(0, 7)))).sort(), [A]);
  const calMax = useMemo(() => Math.max(1, ...Object.values(A.calendar).map((v) => Math.abs(v))), [A]);
  const monMax = useMemo(() => Math.max(1, ...Object.values(A.monthly).map((v) => Math.abs(v))), [A]);

  const verdict = A.net >= 0 ? 'PROFITABLE' : 'LOSS-MAKING';
  const dStat = A.dS;
  const dayPf = dStat.pf;

  const tradeRows = tf === 'all' ? A.trades : A.trades.filter((r) => String(r.si) === tf);

  const dayCsv = () => downloadCsv('Portfolio_Daywise.csv',
    ['Date', 'Day', 'DTE', 'Trades', 'Gross', 'Charges', 'Net', 'Cumulative', 'Close-to-close DD', 'Max profit MTM', 'At', 'Max loss MTM', 'At', 'First entry', 'Last exit'],
    A.days.map((r) => [r.date, DOW[dowOf(r.date)].slice(0, 3), r.dte, r.trades, round2(r.gross), round2(r.chg), round2(r.net), round2(r.cum), round2(r.c2c), r.mtmMax, r.mtmMaxT, r.mtmMin, r.mtmMinT, r.first, r.last]));
  const tradeCsv = () => downloadCsv('Portfolio_Trades.csv',
    ['#', 'Date', 'Strategy', 'Instrument', 'Qty', 'Entry time', 'Entry price', 'Exit time', 'Exit price', 'Exit reason', 'Gross', 'Charges', 'Net', 'Cumulative'],
    A.trades.map((r) => [r.n, r.t[T_DATE], strats[r.si].name, r.t[T_TICK], r.t[T_QTY], r.t[T_ET], r.t[T_EP], r.t[T_XT], r.t[T_XP], r.t[T_REASON], r.t[T_GROSS], r.t[T_CHG], r.t[T_NET], round2(r.cum)]));

  return (
    <div className="space-y-5 min-w-0">
      <div className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={'px-3.5 py-1.5 rounded-full text-[12px] font-semibold border cursor-pointer transition ' + (tab === t ? 'text-white border-transparent' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100')} style={tab === t ? { background: NAVY } : undefined}>{t}</button>
        ))}
      </div>

      <div className="text-[12px] text-slate-500">
        {fmtDate(A.lo)} to {fmtDate(A.hi)} | {A.nDays} trading day(s) | {A.nTrades} trades | {A.strats.length} strategies | Drawdown basis: {A.ddSource === 'minute' ? 'minute-by-minute MTM' : A.ddSource === 'mixed' ? 'minute MTM where available' : 'closed trades only'}
      </div>

      {tab === 'Overview' ? (
        <>
          <div className="rounded-xl px-5 py-3 text-[13px] font-semibold text-white" style={{ background: NAVY }}>
            {verdict} | Net {inr(A.net)}{A.roc !== null ? ' (' + (A.roc >= 0 ? '+' : '') + A.roc.toFixed(2) + '%)' : ''} | Day win rate {pct(dStat.winRate, 0)} | Profit factor {A.tS.pf !== null ? A.tS.pf.toFixed(2) : 'n/a'} | Max drawdown {inr(A.maxDd)}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Kpi label="Net P&L" value={inr(A.net)} t={tone(A.net)} sub={'Gross ' + inr(A.gross) + ' | Charges ' + inr(A.chg)} />
            <Kpi label="Win rate (days)" value={pct(dStat.winRate, 0)} sub={dStat.wins + ' of ' + dStat.n + ' days'} />
            <Kpi label="Profit factor (days)" value={dayPf !== null ? dayPf.toFixed(2) : 'No losing days'} sub="Profit per Rs 1 lost" />
            <Kpi label="Max drawdown" value={inr(A.maxDd)} t={tone(A.maxDd)} sub={A.ddMin !== null ? 'Longest dip ' + A.ddMin + ' min' : 'Closed-trade basis'} />
            <Kpi label="Expectancy / day" value={inr(A.expectancyDay)} t={tone(A.expectancyDay)} sub="Average result of one day" />
            <Kpi label="Return on capital" value={A.roc !== null ? pct(A.roc) : '-'} t={tone(A.roc)} sub={'Capital ' + inr(A.capital)} />
            <Kpi label="Avg win day" value={inr(dStat.avgWin)} t="pos" />
            <Kpi label="Avg loss day" value={inr(dStat.avgLoss)} t={dStat.avgLoss < 0 ? 'neg' : ''} />
            <Kpi label="Risk : reward (days)" value={dStat.avgLoss ? '1 : ' + (dStat.avgWin / Math.abs(dStat.avgLoss)).toFixed(2) : 'n/a'} />
            <Kpi label="Best day (net)" value={inr(A.best.net)} t="pos" sub={fmtDate(A.best.date)} />
            <Kpi label="Worst day (net)" value={inr(A.worst.net)} t={tone(A.worst.net)} sub={fmtDate(A.worst.date)} />
            <Kpi label="Losing days" value={String(dStat.losses)} />
          </div>

          <Card>
            <Title right={<label className="flex items-center gap-2 text-[12px] text-slate-600 cursor-pointer"><input type="checkbox" checked={showStrat} onChange={(e) => setShowStrat(e.target.checked)} />Show individual strategies</label>}>Equity curve (daily, net of charges)</Title>
            <div className="px-3 pb-2">
              <LineChart labels={A.dates} series={[{ name: 'Portfolio', color: NAVY, bold: true, area: true, values: A.cumC }].concat(showStrat ? A.strats.map((s) => ({ name: s.name, color: s.color, values: s.cum })) : [])} />
            </div>
            <div className="flex flex-wrap gap-4 px-5 pb-4">
              <span className="flex items-center gap-1.5 text-[11px] text-slate-600"><span className="w-3 h-1 rounded" style={{ background: NAVY }} />Portfolio</span>
              {showStrat ? A.strats.map((s) => <span key={s.name} className="flex items-center gap-1.5 text-[11px] text-slate-600"><span className="w-3 h-1 rounded" style={{ background: s.color }} />{s.name}</span>) : null}
            </div>
          </Card>
          <Card>
            <Title>Drawdown (underwater, close-to-close)</Title>
            <div className="px-3 pb-3"><LineChart labels={A.dates} h={200} series={[{ name: 'Drawdown', color: RED, bold: true, area: true, values: A.c2c }]} /></div>
          </Card>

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
              <Row k="Average win (trade)" v={inr(A.tS.avgWin)} t="pos" />
              <Row k="Average loss (trade)" v={inr(A.tS.avgLoss)} t={A.tS.avgLoss < 0 ? 'neg' : ''} />
              <Row k="Expectancy / trade" v={inr(A.tS.n ? A.tS.net / A.tS.n : 0)} />
              <Row k="Expectancy ratio" v={A.tS.avgLoss ? ((A.tS.net / A.tS.n) / Math.abs(A.tS.avgLoss)).toFixed(2) : '-'} />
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
              <Row k="Longest drawdown" v={A.ddMin !== null ? A.ddMin + ' min' : '-'} />
              <Row k="Recovery factor (net / max DD)" v={A.recovery !== null ? A.recovery.toFixed(2) : '-'} />
              <Row k="Risk : reward (trades)" v={A.tS.avgLoss ? '1 : ' + (A.tS.avgWin / Math.abs(A.tS.avgLoss)).toFixed(2) : '-'} />
              <Row k="Profit factor (trades)" v={A.tS.pf !== null ? A.tS.pf.toFixed(2) : 'n/a'} />
              <Row k="Sharpe (daily, annualised)" v={A.sharpe !== null ? A.sharpe.toFixed(2) : '-'} />
              <Row k="Sortino" v={A.sortino !== null ? A.sortino.toFixed(2) : '-'} />
              <Row k="DD vs sum of individual" v={A.ddBenefit !== null ? (A.ddBenefit >= 0 ? pct(A.ddBenefit, 0) + ' lower' : pct(-A.ddBenefit, 0) + ' higher') : '-'} t={A.ddBenefit > 0 ? 'pos' : ''} />
              <Row k="Avg strategy correlation" v={A.strats.length > 1 ? A.avgCorr.toFixed(2) : '-'} />
            </Card>
          </div>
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
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>Strategy</Th><Th right>Net P&amp;L</Th><Th>Contribution</Th><Th right>Trades</Th><Th right>Trade win %</Th><Th right>Day win %</Th><Th right>Profit factor</Th><Th right>Max DD</Th><Th right>Margin</Th><Th right>ROI</Th></tr></thead>
                <tbody>
                  {A.strats.map((s) => {
                    const c = Math.max(-100, Math.min(100, s.contrib));
                    return (
                      <tr key={s.name} className="border-b border-slate-100">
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
          </Card>
        </>
      ) : null}

      {tab === 'All Trades' ? (
        <Card>
          <Title right={
            <div className="flex items-center gap-2">
              <select value={tf} onChange={(e) => setTf(e.target.value)} className="px-2 py-1.5 text-[12px] rounded-lg border border-slate-300 bg-white">
                <option value="all">All strategies</option>
                {strats.map((s, i) => <option key={i} value={String(i)}>{s.name}</option>)}
              </select>
              <button type="button" onClick={tradeCsv} className="px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer">Download CSV</button>
            </div>
          }>Every trade in entry-time order</Title>
          <div className="overflow-auto max-h-[640px]">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-slate-50 text-slate-500 border-y border-slate-200"><tr><Th>#</Th><Th>Date</Th><Th>Strategy</Th><Th>Instrument</Th><Th right>Qty</Th><Th>Entry</Th><Th right>Entry price</Th><Th>Exit</Th><Th right>Exit price</Th><Th>Exit reason</Th><Th right>Gross</Th><Th right>Charges</Th><Th right>Net</Th><Th right>Cumulative</Th></tr></thead>
              <tbody>
                {tradeRows.slice(0, 1500).map((r) => (
                  <tr key={r.n} className="border-b border-slate-100 hover:bg-slate-50">
                    <Td>{r.n}</Td><Td>{fmtDate(r.t[T_DATE])}</Td>
                    <td className="px-3 py-2 whitespace-nowrap"><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: strats[r.si].color }} />{String(strats[r.si].name).slice(0, 24)}</td>
                    <Td>{r.t[T_TICK]}</Td><Td right>{r.t[T_QTY]}</Td><Td>{r.t[T_ET]}</Td><Td right>{r.t[T_EP].toFixed(2)}</Td><Td>{r.t[T_XT]}</Td><Td right>{r.t[T_XP].toFixed(2)}</Td><Td>{r.t[T_REASON]}</Td>
                    <Td right>{inr(r.t[T_GROSS])}</Td><Td right>{inr(r.t[T_CHG])}</Td><Td right t={tone(r.t[T_NET])} bold>{inr(r.t[T_NET])}</Td><Td right>{inr(r.cum)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {tradeRows.length > 1500 ? <p className="px-5 py-3 text-[11px] text-slate-400">Showing the first 1,500 of {tradeRows.length} trades. Download the CSV for all.</p> : null}
        </Card>
      ) : null}

      {tab === 'Day MTM' ? (
        !day ? (
          <Card className="py-14 text-center text-[13px] text-slate-500 px-6">Minute-by-minute MTM data is not available for these saved strategies. Re-run and save them again to capture it.</Card>
        ) : (() => {
          const m = A.mtmDay[day];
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
                  {mtmDates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
                </select>
                <span className="text-[11px] text-slate-400">Opens on the day with the deepest MTM. MTM is before charges.</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                <Kpi label="Highest MTM" value={inr(hi)} t={tone(hi)} sub={'at ' + m.times[m.total.indexOf(hi)]} />
                <Kpi label="Lowest MTM" value={inr(lo)} t={tone(lo)} sub={'at ' + m.times[m.total.indexOf(lo)]} />
                <Kpi label="Max drawdown (day)" value={inr(dd)} t={tone(dd)} sub="peak to trough" />
                <Kpi label="MTM at close" value={inr(close)} t={tone(close)} sub="before charges" />
                <Kpi label="Charges & taxes" value={inr(row ? row.chg : 0)} />
                <Kpi label="Net P&L" value={inr(row ? row.net : 0)} t={tone(row ? row.net : 0)} sub="after charges" />
              </div>
              <Card>
                <Title right={<label className="flex items-center gap-2 text-[12px] text-slate-600 cursor-pointer"><input type="checkbox" checked={showStrat} onChange={(e) => setShowStrat(e.target.checked)} />Show individual strategies</label>}>Day MTM, minute by minute</Title>
                <div className="px-3 pb-3">
                  <LineChart labels={m.times} fmt={(s) => s} series={[{ name: 'Portfolio', color: NAVY, bold: true, area: true, values: m.total }].concat(showStrat ? m.lines.map((l) => ({ name: A.strats[l.si].name, color: A.strats[l.si].color, values: l.v })) : [])} />
                </div>
              </Card>
            </>
          );
        })()
      ) : null}

      <p className="text-[11px] text-slate-400">Simulated backtest results. Past performance does not guarantee future results; slippage and liquidity limits are not included. Capital = sum of strategy margins unless you change it.</p>
    </div>
  );
};

/* ---------- panel (Firestore save / load / select) ---------- */
const PortfolioView = ({ user, result }) => {
  const uid = user && user.uid;
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState([]);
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
    setLoading(false);
  };
  useEffect(() => { if (open) load(); /* eslint-disable-next-line */ }, [open, uid]);

  const docId = current ? (current.summary.recordId ? 'run_' + current.summary.recordId : 'run_' + Date.now()) : null;
  const savedRun = current && current.summary.recordId ? runs.find((r) => r.id === docId) : null;
  const upToDate = !!savedRun && (savedRun.version || 1) >= 2;

  const save = async () => {
    if (!current || !uid) return;
    setSaving(true); setErr(''); setMsg('');
    try {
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
      batch.set(doc(db, ...base), { ...rest, name: (name || '').trim() || defaultName, version: 2, chunks: chunks.length, savedAt: serverTimestamp() });
      chunks.forEach((c, i) => batch.set(doc(db, ...base, 'parts', ids[i]), { i, data: c }));
      await batch.commit();
      setFull((f) => { const n = { ...f }; delete n[docId]; return n; });
      setMsg('Saved to your portfolio.');
      await load();
    } catch (e) {
      setErr('Save failed: ' + (e.message || e));
    }
    setSaving(false);
  };

  const remove = async (id) => {
    if (!window.confirm('Remove this strategy from your portfolio?')) return;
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
  const strats = ready.map((x) => ({ name: x.r.name, color: COLORS[x.i % COLORS.length], margin: x.r.margin, trades: full[x.r.id].trades || [], mtm: full[x.r.id].mtm || {} }));
  const A = useMemo(() => (strats.length >= MIN_S && !pending.length ? analyze(strats, common, Number(capInput) || 0) : null), [full, selected, runs, common, capInput]); // eslint-disable-line

  const pill = 'px-2 py-0.5 text-[11px] font-semibold rounded-md border ';

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="fixed bottom-6 right-6 z-[90] flex items-center gap-2 px-5 py-3 rounded-full text-white text-[13px] font-semibold shadow-[0_8px_24px_rgba(15,27,45,0.35)] hover:scale-[1.03] active:scale-[0.98] transition cursor-pointer" style={{ background: NAVY }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>
        My Portfolio
        {current && !upToDate ? <span className="w-2 h-2 rounded-full bg-emerald-400" title="Latest backtest is ready to save" /> : null}
      </button>

      {open ? (
        <div className="fixed inset-0 z-[998] bg-[#F4F5F7] overflow-y-auto">
          <div className="max-w-[1600px] mx-auto px-4 md:px-8 pb-12">
            <div className="sticky top-0 z-40 flex items-center justify-between py-4 mb-5 bg-[#F4F5F7]/90 backdrop-blur-md border-b border-slate-200">
              <div>
                <h1 className="text-xl md:text-2xl font-semibold tracking-tight" style={{ color: NAVY }}>My Portfolio</h1>
                <p className="text-xs md:text-sm text-slate-500 mt-0.5">Save backtests, pick {MIN_S} to {MAX_S}, and get a full combined report instantly. Free, no extra credits.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-2 rounded-lg text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 cursor-pointer">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-5 items-start">
              <div className="space-y-4 lg:sticky lg:top-24">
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
                      <div className="text-[11px] mt-1" style={{ color: current.summary.mtmDays ? '#047857' : '#B45309' }}>{current.summary.mtmDays ? 'Minute MTM captured for ' + current.summary.mtmDays + ' day(s)' : 'No minute MTM in this result (drawdown will use closed trades)'}</div>
                      {upToDate ? (
                        <div className="mt-3 text-[12px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">Already saved in portfolio</div>
                      ) : (
                        <>
                          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Strategy name" className="w-full mt-3 mb-2 px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                          <button type="button" disabled={saving} onClick={save} className="w-full py-2.5 rounded-lg text-white text-[13px] font-semibold cursor-pointer active:scale-[0.99] disabled:opacity-60" style={{ background: NAVY }}>{saving ? 'Saving...' : savedRun ? 'Update saved copy (full detail)' : 'Save to portfolio'}</button>
                        </>
                      )}
                    </div>
                  ) : (
                    <p className="text-[12px] text-slate-500 leading-relaxed">Run a backtest first. When the result appears you can save it here.</p>
                  )}
                  {msg ? <div className="mt-2 text-[12px] font-medium text-emerald-700">{msg}</div> : null}
                </Card>

                <Card>
                  <Title>{'Saved strategies (' + selected.length + '/' + MAX_S + ' selected)'}</Title>
                  <div className="px-3 pb-3 space-y-2 max-h-[420px] overflow-y-auto">
                    {loading ? <p className="px-2 pb-2 text-[12px] text-slate-500">Loading...</p> : null}
                    {!loading && runs.length === 0 ? <p className="px-2 pb-2 text-[12px] text-slate-500">Nothing saved yet.</p> : null}
                    {runs.map((r) => {
                      const on = selected.includes(r.id);
                      const idx = selected.indexOf(r.id);
                      const old = (r.version || 1) < 2;
                      return (
                        <div key={r.id} onClick={() => toggle(r.id)} className={'flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition ' + (on ? 'border-indigo-400 bg-indigo-50/50' : 'border-slate-200 hover:border-slate-300 bg-white')}>
                          <div className="mt-0.5 w-5 h-5 shrink-0 rounded-md flex items-center justify-center text-[11px] font-bold text-white" style={{ background: on ? COLORS[idx % COLORS.length] : '#E2E8F0' }}>{on ? idx + 1 : ''}</div>
                          <div className="flex-1 min-w-0">
                            <div className="text-[13px] font-semibold truncate" style={{ color: NAVY }}>{r.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">{r.ticker} | {r.start} to {r.end}</div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-semibold" style={{ color: num(r.totalPnl) >= 0 ? GREEN : RED }}>{inr(num(r.totalPnl))}</span>
                              {old ? <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5">old format</span> : null}
                            </div>
                          </div>
                          <button type="button" onClick={(e) => { e.stopPropagation(); remove(r.id); }} className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer" title="Remove">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </Card>

                <Card className="p-4 space-y-3">
                  <label className="flex items-center gap-2 text-[12px] font-semibold text-slate-700 cursor-pointer"><input type="checkbox" checked={common} onChange={(e) => setCommon(e.target.checked)} />Common period only</label>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Capital for ROI (optional)</div>
                    <input value={capInput} onChange={(e) => setCapInput(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Default = sum of strategy margins" className="w-full px-3 py-2 text-[13px] rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400" />
                  </div>
                </Card>
              </div>

              <div className="space-y-5 min-w-0">
                {err ? <div className="bg-[#FDECEC] text-[#B42F2F] p-3 rounded-lg border border-[#F5C2C2] text-[13px] font-semibold break-words">{err}</div> : null}
                {legacy.length ? (
                  <div className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-lg text-[12px] leading-relaxed">
                    {legacy.map((r) => r.name).join(', ')} {legacy.length > 1 ? 'were' : 'was'} saved in the old format (daily P&amp;L only), so {legacy.length > 1 ? 'they are' : 'it is'} left out of the report. Run {legacy.length > 1 ? 'them' : 'it'} again and save to get the full detail.
                  </div>
                ) : null}

                {selected.length < MIN_S ? (
                  <Card className="flex flex-col items-center justify-center text-center py-24 px-6">
                    <div className="text-[16px] font-semibold" style={{ color: NAVY }}>Combined report appears here</div>
                    <p className="text-[13px] text-slate-500 mt-1 max-w-md">Tick {MIN_S} to {MAX_S} saved strategies on the left. The report updates instantly.</p>
                  </Card>
                ) : pending.length ? (
                  <Card className="flex flex-col items-center justify-center py-24">
                    <div className="animate-spin h-9 w-9 border-4 border-t-transparent rounded-full mb-3" style={{ borderColor: NAVY, borderTopColor: 'transparent' }} />
                    <div className="text-[13px] text-slate-600">Loading saved strategies...</div>
                  </Card>
                ) : !A ? (
                  <Card className="py-16 text-center text-[13px] text-slate-500 px-6">Select at least {MIN_S} strategies in the new format.</Card>
                ) : A.empty ? (
                  <Card className="py-16 text-center text-[13px] text-slate-500">No common period. Turn off "Common period only".</Card>
                ) : (
                  <ReportBody A={A} strats={A.strats} />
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
