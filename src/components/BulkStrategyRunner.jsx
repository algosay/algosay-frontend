// [bulk_runner v3] Bulk strategy checker. Every strategy is read by the SAME AI parser and run with the SAME payload logic as the normal screen (see bulkPipeline.js).
import React, { useState, useRef, useMemo, useEffect } from 'react';
import { deductUserCredit, getUserStrategies, saveBulkStrategy, getBulkStrategies } from '../firebase'; // [MULTIDEL_BULKLIB_V1]
import { DEFAULT_STRATEGIES } from '../MyStrategiesModal'; /* PATCH_MYLIB_V1 */
import { collection, doc, getDocs, getCountFromServer, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { buildRun, gzip, fpHash } from './PortfolioView';
import FastLaneHelp from './FastLaneHelp'; /* FASTLANE_HELP_V2 */
import { API, promptFor, prepareRun, previewReading, detectIndex, extractPeriod, extractTimes, fetchParse, postProcessParsed, mapParsedToState, resolveDates } from './bulkPipeline'; /* PATCH_BULKPRO_V1 */ // [bulk v4]

const STRIKE_STEP = 100; // Sensex strike gap in points (quick preview reader only)
const PNL_KEYS = ['Net Real PnL', 'Net_Real_PnL', 'Net P&L', 'Net PnL', 'Net_PnL'];
const NAVY = '#0B1530';
const MAX_STRATEGIES = 2000;
const PORTFOLIO_MAX = 2000; // keep equal to MAX_SAVED in PortfolioView
const MAX_FOLDERS = 200; // keep equal to MAX_FOLDERS in PortfolioView
const PORTFOLIO_CHUNK = 700000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const DTE_LIST = [0, 1, 2, 3, 4];
const SETTINGS_KEY = 'algosay_bulk_settings_v5'; /* PATCH_TF_V1 */
const ACCEPT = '.txt,.md,.csv,.json,.docx,.log,.text';

// PARSE-START
const pad2 = (n) => String(n).padStart(2, '0');

export function parseStrategies(text) {
  const t = String(text || '').replace(/\r/g, '').replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u20b9/g, ' Rs ');
  const starts = [];
  const re = /Entry Rule:/gi;
  const hdrRe = /^[ \t]*[#*]*[ \t]*Asset\b[^\n]*$/gim;
  let m;
  let prevEnd = 0;
  while ((m = re.exec(t)) !== null) {
    // [asset-header fix] the "Asset & Timeframe: ..." line is written ABOVE its Entry Rule, so it belongs to THIS strategy
    let st0 = m.index;
    const gap = t.slice(prevEnd, m.index);
    let hm;
    let lastH = -1;
    hdrRe.lastIndex = 0;
    while ((hm = hdrRe.exec(gap)) !== null) {
      lastH = hm.index;
      if (hm[0].length === 0) hdrRe.lastIndex++;
    }
    if (lastH >= 0) st0 = prevEnd + lastH;
    starts.push(st0);
    prevEnd = m.index + 11;
  }

  // [bulk v5] a strategy written WITHOUT an "Entry Rule:" line starts right after the previous strategy's Period line
  const perRe = /^[ \t#*]*(?:backtest[ \t]+)?(?:period|date[ \t]*range|dates?)\b[^\n]*$/gim;
  const baseStarts = starts.slice();
  let pm;
  while ((pm = perRe.exec(t)) !== null) {
    const pEnd = pm.index + pm[0].length;
    const nx = baseStarts.find((x) => x >= pEnd);
    const region = t.slice(pEnd, nx === undefined ? t.length : nx);
    let off = 0;
    const regionLines = region.split('\n');
    for (let li = 0; li < regionLines.length; li++) {
      const ln = regionLines[li];
      const tl = ln.trim();
      const noise = !tl || /^[-=_*#~\s]{2,}$/.test(tl) || /^[#*\s]*(strategy|strat|test|case|set|no\.?)\s*[#:.\-]?\s*\d+\s*[:.\-)]?\s*$/i.test(tl);
      if (!noise) {
        if (!/^(entry|leg|risk|exit|stop|target|square|re-?entry|re-?execute)\b/i.test(tl)) starts.push(pEnd + off);
        break;
      }
      off += ln.length + 1;
    }
  }
  starts.sort((a, b) => a - b);
  for (let si = starts.length - 1; si > 0; si--) { if (starts[si] === starts[si - 1]) starts.splice(si, 1); }

  // PATCH_SPLIT_V9: paragraphs written WITHOUT an Entry Rule line are split one strategy per paragraph (blank line, --, Strategy 2, 2. between them), alone or mixed with Entry Rule strategies in any order
  {
    const hasEntry = /Entry Rule:/i.test(t);
    const isSep = (l) => { const x = l.trim(); return !x || /^[-=_*#~]{2,}$/.test(x.replace(/\s+/g, '')) || /^\d{1,3}\s*[.):\-]?\s*$/.test(x) || /^[#*\s]*(strategy|strat|test|case|set|no\.?)\s*[#:.\-]?\s*\d+\s*[:.\-)]?\s*$/i.test(x); };
    const kw = /\b(?:sell|buy|short|long|leg|entry|CE|PE|ATM|ITM|OTM|straddle|strangle)\b/i;
    const closedRe = /square[- ]?off|\bexit\b|\bperiod\b|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2}/i;
    const sectionRe = /^[#*\s]*(?:entry|leg|risk|exit|stop|target|square|re-?entry|re-?execute|period|date)\b/i;
    const splitFree = (lo, hi, seeded) => {
      const out = [];
      const blocks = [];
      let off = lo;
      let inBlock = false;
      let bStart = lo;
      t.slice(lo, hi).split('\n').forEach((ln) => {
        const sep = isSep(ln);
        if (!sep && !inBlock) { inBlock = true; bStart = off; }
        if (sep && inBlock) { blocks.push([bStart, off]); inBlock = false; }
        off += ln.length + 1;
      });
      if (inBlock) blocks.push([bStart, hi]);
      let cur = '';
      let have = seeded;
      blocks.forEach((b) => {
        const bt = t.slice(b[0], b[1]);
        if (have && !closedRe.test(cur)) { cur += '\n' + bt; return; }
        if (seeded && sectionRe.test(bt)) { cur += '\n' + bt; return; }
        if (kw.test(bt)) { out.push(b[0]); cur = bt; have = true; }
        else if (have) cur += '\n' + bt;
      });
      return out;
    };
    if (!hasEntry) {
      starts.length = 0;
      splitFree(0, t.length, false).forEach((x) => starts.push(x));
    } else {
      const firstS = Math.min.apply(null, starts);
      const lastE = Math.max.apply(null, baseStarts);
      splitFree(0, firstS, false).forEach((x) => starts.push(x));
      splitFree(lastE, t.length, true).forEach((x) => starts.push(x));
    }
    starts.sort((a, b) => a - b);
    for (let si = starts.length - 1; si > 0; si--) { if (starts[si] === starts[si - 1]) starts.splice(si, 1); }
  }

  return starts.map((st, k) => {
    const chunk = t.slice(st, k + 1 < starts.length ? starts[k + 1] : t.length);
    const warn = [];

    const em = chunk.match(/entry at\s*(\d{1,2}):(\d{2})/i) || chunk.match(/(?:starts?\s+checking\s+from|checking\s+from)\s*(\d{1,2}):(\d{2})/i) || chunk.match(/entry\s+(?:starts?\s+)?at\s*(\d{1,2}):(\d{2})/i) || chunk.match(/from\s+(\d{1,2}):(\d{2})\s*(?:am|pm)?\s+to/i);
    const xm = chunk.match(/Square-off all open positions at\s*(\d{1,2}):(\d{2})/i) || chunk.match(/square-?\s?off[^\n]*?\bat\s*(\d{1,2}):(\d{2})/i);
    const mm = chunk.match(/Overall MTM Stop Loss\s*(?:Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i) || chunk.match(/(?:total|overall)\s+mtm\s+stop\s*loss\s*(?:of|:|=)?\s*(?:Rs\.?|INR)?\s*([\d,]+(?:\.\d+)?)/i);
    const mt = chunk.match(/Overall MTM Target\s*(?:Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i) || chunk.match(/(?:total|overall)\s+mtm\s+target\s*(?:of|:|=)?\s*(?:Rs\.?|INR)?\s*([\d,]+(?:\.\d+)?)/i);
    const sp = chunk.match(/slippage\s*(?:of|:|=)?\s*(\d+(?:\.\d+)?)\s*%?/i);
    const entry = em ? pad2(em[1]) + ':' + em[2] : extractTimes(chunk).entry;
    const exit = xm ? pad2(xm[1]) + ':' + xm[2] : extractTimes(chunk).exit;
    if (!entry) warn.push('entry time missing');
    if (!exit) warn.push('exit time missing');

    const marks = [];
    const legRe = /Leg\s*(\d+)\s*\((CE|PE)\)\s*:/gi;
    let lm;
    while ((lm = legRe.exec(chunk)) !== null) marks.push({ i: lm.index, type: lm[2].toUpperCase() });
    const rmIdx = chunk.search(/Risk Management:/i);

    const legs = marks.map((mk, j) => {
      const endIdx = j + 1 < marks.length ? marks[j + 1].i : (rmIdx >= 0 ? rmIdx : chunk.length);
      const seg = chunk.slice(mk.i, endIdx);

      const sm = seg.match(/(?:Sell|Short|Buy|Long)\s+ATM\s*(?:([+-])\s*(\d+))?/i);
      const legSide = /\b(?:Buy|Long)\b/i.test(seg.split(/\r?\n/)[0]) ? 'BUY' : 'SELL'; // LABELBUY_V1
      const pcm = sm ? null : /premium\s+(?:closest\s+to|near|around|of)\s*~?\s*(?:rs\.?\s*)?(\d+(?:\.\d+)?)/i.exec(seg);
      if (!sm && !pcm) warn.push('leg ' + (j + 1) + ': strike not found');
      const points = sm && sm[1] ? (sm[1] === '-' ? -1 : 1) * Number(sm[2]) : 0;
      const steps = Math.round(Math.abs(points) / STRIKE_STEP);
      let strikeType = 'ATM';
      if (steps > 0) {
        const lower = points < 0;
        strikeType = mk.type === 'CE' ? (lower ? 'ITM' : 'OTM') : (lower ? 'OTM' : 'ITM');
      }

      let tm = null; let tgtTxt = null;
      /* PATCH_TARGET_V2: flexible per-leg Target parsing (%, points, Rs, none); ignores Overall / Combined / MTM lines */
      {
        const lab = /\b(?:target|tgt|take[\s-]*profit|tp)\b\s*[:=\-]\s*(.*)$/i;
        const tl = seg.split(/\r?\n/);
        for (let li = 0; li < tl.length && tgtTxt === null; li++) {
          const m = lab.exec(tl[li]);
          if (!m) continue;
          const lastPart = tl[li].slice(0, m.index).split(/[|;,]/).pop();
          if (/overall|combined|mtm|total|premium|strategy/i.test(lastPart)) continue;
          tgtTxt = m[1].split(/\s*[;|]\s*|,\s*(?=[a-z])|\s+(?=stop\s*loss|sl\s*[:=]|re-?ex|re-?ent)/i)[0].replace(/[\s.]+$/, '').trim();
        }
        if (tgtTxt !== null) {
          const v = tgtTxt;
          const nn = (x) => String(x).replace(/,/g, '');
          let pm;
          if (/^(?:no\b|none\b|nil\b|n\/?a\b|off\b|disabled?\b|not\s+(?:set|used|applicable)\b|-+$|0+(?:\.0+)?\s*%?$)/i.test(v)) tm = [''];
          else if ((pm = /(\d[\d,]*(?:\.\d+)?)\s*(?:%|percent\b|pct\b|per\s*cent\b)/i.exec(v))) tm = ['', nn(pm[1]), '%'];
          else if ((pm = /(\d[\d,]*(?:\.\d+)?)\s*(?:points?|pts?)\b/i.exec(v))) tm = ['', nn(pm[1]), 'Pts'];
          else if ((pm = /(?:rs\.?|inr|\u20b9)\s*(\d[\d,]*(?:\.\d+)?)/i.exec(v)) || (pm = /(\d[\d,]*(?:\.\d+)?)\s*(?:rs\b\.?|inr\b|rupees?)/i.exec(v))) tm = ['', nn(pm[1]), 'Rs'];
          else if (/^\d+(?:\.\d+)?$/.test(v)) tm = ['', v, '%'];
        }
      }
      const sl = seg.match(/Stop Loss:\s*(?:No stop loss|(\d+(?:\.\d+)?)\s*%)/i);
      if (tgtTxt !== null && !tm) warn.push('leg ' + (j + 1) + ': target not understood ("' + tgtTxt + '")');
      if (/Stop Loss:/i.test(seg) && !sl) warn.push('leg ' + (j + 1) + ': stop loss not understood');
      const re1 = seg.match(/Re-entry\s*(\d+)x\s*after\s*SL/i);
      const re2 = seg.match(/Re-execute\s*(\d+)x\s*after\s*TP/i);

      const off = points === 0 ? 'ATM' : 'ATM' + (points < 0 ? '-' : '+') + Math.abs(points);
      return {
        type: mk.type,
        strikeType,
        steps,
        target: tm && tm[1] ? Number(tm[1]) : 0,
                targetUnit: (tm && tm[2]) || '%',
        stopLoss: sl && sl[1] ? Number(sl[1]) : 0,
        slReentry: re1 ? Number(re1[1]) : 0,
        tgtReexecute: re2 ? Number(re2[1]) : 0,
        label: pcm ? legSide + ' PREM~' + pcm[1] + ' ' + mk.type : legSide + ' ' + off + ' ' + mk.type,
      };
    });
    if (!legs.length && /ATM/i.test(chunk) && /\bCE\b/.test(chunk) && /\bPE\b/.test(chunk)) {
      ['CE', 'PE'].forEach((tp) => legs.push({ type: tp, strikeType: 'ATM', steps: 0, target: 0, stopLoss: 0, slReentry: 0, tgtReexecute: 0, label: 'SELL ATM ' + tp }));
    }
    if (!legs.length) {
      const seen = [];
      chunk.replace(/\b(CE|PE)\b/g, (x) => { if (seen.indexOf(x) < 0) seen.push(x); return x; });
      const pos = /\b(?:sell|short)\b/i.test(chunk) ? 'SELL' : /\b(?:buy|long)\b/i.test(chunk) ? 'BUY' : 'SELL';
      seen.forEach((tp) => legs.push({ type: tp, strikeType: 'ATM', steps: 0, target: 0, stopLoss: 0, slReentry: 0, tgtReexecute: 0, label: pos + ' ' + tp }));
    }
    if (!legs.length) warn.push('no legs found');
    if (!detectIndex(chunk)) warn.push('index not written in this strategy (AI will guess)');
    if (entry && exit && exit <= entry) warn.push('exit is not after entry');

    return {
      no: k + 1,
      raw: chunk.trim(),
      entry,
      exit,
      mtmSL: mm ? Number(mm[1].replace(/,/g, '')) : 0,
      mtmTP: mt ? Number(mt[1].replace(/,/g, '')) : 0,
      slip: sp ? Number(sp[1]) : null,
      ticker: detectIndex(chunk),
      pFrom: (extractPeriod(chunk) || {}).from || '',
      pTo: (extractPeriod(chunk) || {}).to || '',
      legs,
      warn,
      name: entry + '-' + exit + ' | ' + legs.map((l) => l.label).join(' + '),
    };
  });
}
// PARSE-END

const num = (v) => {
  const n = parseFloat(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

function findLedger(o, depth) {
  if (!o || typeof o !== 'object' || depth > 4) return null;
  if (Array.isArray(o)) {
    if (o.length && o[0] && typeof o[0] === 'object' && PNL_KEYS.some((k) => k in o[0])) return o;
    return null;
  }
  for (const v of Object.values(o)) {
    const r = findLedger(v, depth + 1);
    if (r) return r;
  }
  return null;
}

function summarize(data) {
  const res = (data && data.results) || data || {};
  const ledger = findLedger(res, 0) || [];
  const first = ledger[0] || {};
  const pk = PNL_KEYS.find((k) => k in first);
  const pnls = ledger.map((r) => num(r[pk]));
  const total = pnls.reduce((a, b) => a + b, 0);
  const wins = pnls.filter((p) => p > 0).length;
  const dateKey = Object.keys(first).find((k) => /^date$/i.test(k)) || Object.keys(first).find((k) => /date/i.test(k));

  let dayWin = null;
  let seq = pnls;
  if (dateKey) {
    const byDay = {};
    const order = [];
    ledger.forEach((r, i) => {
      const d = String(r[dateKey]);
      if (!(d in byDay)) { byDay[d] = 0; order.push(d); }
      byDay[d] += pnls[i];
    });
    seq = order.map((d) => byDay[d]);
    dayWin = order.length ? Math.round((seq.filter((p) => p > 0).length / order.length) * 100) : null;
  }

  const stats = res.Strategy_Stats || res.metrics || {};
  let dd = stats['Max Drawdown'] ?? stats.Max_Drawdown;
  dd = dd !== undefined && dd !== null && Number.isFinite(Number(dd)) ? Number(dd) : null;
  if (dd === null) {
    let cum = 0, peak = 0, worst = 0;
    seq.forEach((p) => { cum += p; if (cum > peak) peak = cum; if (cum - peak < worst) worst = cum - peak; });
    dd = worst;
  }

  /* BULKMX_V1: day-basis metrics from the ledger already in hand (small numbers only, nothing big is kept) */
  let ext = {};
  try {
    const isoDay = (d) => { const s = String(d); if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10); const t = new Date(s); return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10); };
    if (dateKey && ledger.length) {
      const byD = {};
      let okD = true;
      for (let i = 0; i < ledger.length; i++) { const k = isoDay(ledger[i][dateKey]); if (!k) { okD = false; break; } byD[k] = (byD[k] || 0) + pnls[i]; }
      if (okD) {
        const days = Object.keys(byD).sort();
        const vals = days.map((k) => byD[k]);
        let w = 0, l = 0, wn = 0, ln = 0, worstD = Infinity;
        vals.forEach((v) => { if (v > 0) { w += v; wn += 1; } else if (v < 0) { l += v; ln += 1; } if (v < worstD) worstD = v; });
        let cumD = 0, pkD = 0, runD = 0, bestRun = 0;
        const mon = {}; const yr = {};
        days.forEach((k, i) => {
          const v = vals[i];
          cumD += v;
          if (cumD >= pkD) { pkD = cumD; runD = 0; } else { runD += 1; if (runD > bestRun) bestRun = runD; }
          const m = k.slice(0, 7); mon[m] = (mon[m] || 0) + v;
          const y = k.slice(0, 4); const o = yr[y] || (yr[y] = { pnl: 0, c: 0, p: 0, dd: 0 });
          o.pnl += v; o.c += v; if (o.c > o.p) o.p = o.c; if (o.c - o.p < o.dd) o.dd = o.c - o.p;
        });
        const monthly = {};
        Object.keys(mon).forEach((m) => { monthly[m] = Math.round(mon[m]); });
        ext = {
          expDay: Math.round(total / vals.length), expRatio: (ln > 0 && l < 0) ? Math.round(((total / vals.length) / (Math.abs(l) / ln)) * 100) / 100 : null,
          pf: l < 0 ? Math.round((w / Math.abs(l)) * 100) / 100 : null,
          worstDay: Math.round(worstD),
          avgWinD: wn ? Math.round(w / wn) : null,
          avgLossD: ln ? Math.round(l / ln) : null,
          ddDays: bestRun,
          daily: days.map((k, i) => [k, Math.round(vals[i] * 100) / 100]), /* COMBINED_V1 */
          monthly,
          yearly: Object.keys(yr).sort().map((y) => ({ y, pnl: Math.round(yr[y].pnl), dd: Math.round(yr[y].dd), rm: yr[y].dd < 0 ? Math.round((yr[y].pnl / Math.abs(yr[y].dd)) * 100) / 100 : null })),
        };
      }
    }
  } catch (e) { ext = {}; }
  const rmddV = dd ? Math.round((total / Math.abs(dd)) * 100) / 100 : null;
  const hasNet = ledger.some((r) => r && r.net_pnl !== undefined && r.net_pnl !== null);
  return {
    trades: ledger.length,
    pnl: Math.round(total),
    afterCharges: hasNet ? Math.round(ledger.reduce((a, r) => a + num(r.net_pnl), 0)) : null,
    tradeWin: ledger.length ? Math.round((wins / ledger.length) * 100) : null,
    dayWin,
    maxDD: Math.round(dd),
    rmdd: rmddV,
    ...ext,
  };
}

/* COMBINED_V1: all strategies together, same day-basis formulas as PortfolioView.analyze */
export function CombinedMatrix({ rows }) {
  const list = Object.values(rows).filter((r) => r && r.status === 'done' && r.res && r.res.trades > 0);
  const have = list.filter((r) => Array.isArray(r.res.daily));
  if (!have.length) return null;
  const by = {};
  let nTrades = 0;
  have.forEach((r) => { nTrades += r.res.trades; r.res.daily.forEach(([d, v]) => { by[d] = (by[d] || 0) + v; }); });
  const dates = Object.keys(by).sort();
  const nets = dates.map((d) => by[d]);
  const n = nets.length;
  if (!n) return null;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const net = sum(nets);
  const wins = nets.filter((v) => v > 0);
  const losses = nets.filter((v) => v < 0);
  const sw = sum(wins);
  const sl = Math.abs(sum(losses));
  const avgWin = wins.length ? sw / wins.length : 0;
  const avgLoss = losses.length ? -sl / losses.length : 0;
  const pf = sl ? sw / sl : null;
  const winRate = (100 * wins.length) / n;
  const mean = net / n;
  let cum = 0, peak = 0, maxDd = 0, run = 0, dip = 0;
  nets.forEach((v) => { cum += v; if (cum >= peak) { peak = cum; run = 0; } else { run += 1; if (run > dip) dip = run; } if (cum - peak < maxDd) maxDd = cum - peak; });
  const sdv = n > 1 ? Math.sqrt(sum(nets.map((v) => (v - mean) * (v - mean))) / (n - 1)) : 0;
  const sharpe = n > 1 && sdv ? (mean / sdv) * Math.sqrt(252) : null;
  const expRatio = avgLoss ? mean / Math.abs(avgLoss) : null;
  const recov = maxDd ? net / Math.abs(maxDd) : null;
  const c01 = (x) => Math.max(0, Math.min(1, x));
  const edge = n < 2 ? null : Math.min(net > 0 ? 100 : 39, Math.round( /* EDGE7_V1 */
    25 * (recov === null ? (net > 0 ? 1 : 0) : c01(recov / 5)) +
    20 * (pf === null ? (wins.length ? 1 : 0) : c01((pf - 1) / 2)) +
    15 * c01(winRate / 100) +
    10 * (expRatio === null ? (net > 0 ? 1 : 0) : c01(expRatio)) +
    10 * ((avgLoss ? avgWin / Math.abs(avgLoss) : null) === null ? (wins.length ? 1 : 0) : c01(((avgLoss ? avgWin / Math.abs(avgLoss) : null)) / 2)) +
    10 * (sharpe === null ? 0 : c01(sharpe / 4)) +
    10 * c01(Math.min(nTrades / 100, n / 60))
  ));
  const grade = edge === null ? '' : edge >= 75 ? 'Elite' : edge >= 60 ? 'Strong' : edge >= 40 ? 'Average' : 'Weak';
  let bi = 0, wi = 0;
  nets.forEach((v, i) => { if (v > nets[bi]) bi = i; if (v < nets[wi]) wi = i; });
  const day = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-');
  const cards = [
    ['Net P&L', inr(Math.round(net)), n + ' day(s), ' + nTrades + ' trades'],
    ['Max drawdown', inr(Math.round(maxDd)), 'Longest dip ' + dip + ' day(s)'],
    ['Edge score', edge === null ? '-' : edge + ' / 100', edge === null ? 'Not scored: only 1 trading day (needs 2+)' : grade + ' | day basis'],
    ['Win rate (days)', Math.round(winRate) + '%', wins.length + ' of ' + n + ' days'],
    ['Profit factor', pf === null ? '-' : pf.toFixed(2), 'Day basis'],
    ['Expectancy / day', inr(Math.round(mean)), 'Average result of one day'],
    ['Expectancy ratio', expRatio === null ? '-' : expRatio.toFixed(2), 'Avg day / avg loss day'],
    ['Risk : reward', avgLoss ? '1 : ' + (avgWin / Math.abs(avgLoss)).toFixed(2) : '-', 'Day basis'],
    ['Recovery factor', recov === null ? '-' : recov.toFixed(2), 'Net / max drawdown'],
    ['Avg win day', inr(Math.round(avgWin)), ''],
    ['Avg loss day', inr(Math.round(avgLoss)), ''],
    ['Best day (net)', inr(Math.round(nets[bi])), day(dates[bi])],
    ['Worst day (net)', inr(Math.round(nets[wi])), day(dates[wi])],
    ['Losing days', String(losses.length), ''],
  ];
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-3">
      <div className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-slate-600">Combined portfolio ({have.length} strategies)</div>
      {have.length < list.length ? <div className="mb-2 text-[11px] text-amber-700">{list.length - have.length} strategies have no day-wise data and are not included. Run them again.</div> : null}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
        {cards.map((c) => (
          <div key={c[0]} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <div className="text-[10px] uppercase text-slate-500">{c[0]}</div>
            <div className="text-[15px] font-bold text-slate-800">{c[1]}</div>
            <div className="text-[10px] text-slate-400">{c[2]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function describeCfg(cfg, ai) {
  const slip = cfg.slippage !== '' ? Number(cfg.slippage) : (ai && ai.slip !== '' && ai.slip !== undefined ? Number(ai.slip) : 0);
  return (ai && ai.from ? ai.from + ' to ' + ai.to + ' (date from ' + (ai.dateSrc === 'prompt' ? 'prompt' : ai.dateSrc === 'AI' ? 'AI reading' : 'settings') + ')' : cfg.fromDate + ' to ' + cfg.toDate) + ' | timeframe ' + (cfg.timeframe === 'auto' ? 'from AI' : cfg.timeframe) + ' | slippage ' + (slip ? slip + '%' : 'none') + ' | days ' + (cfg.weekdays.length ? cfg.weekdays.join(',') : 'all') + ' | DTE ' + (cfg.dtes.length ? cfg.dtes.join(',') : 'all');
}

// saves one finished backtest into the user's Portfolio, same format the Portfolio screen uses
async function saveToPortfolio(uid, s, data, folderId) {
  const res = (data && data.results) || data || {};
  const result = { ...res, Strategy_Meta: { ...(res.Strategy_Meta || {}), strategy_text: s.raw || s.name } };
  const cur = buildRun(result);
  if (!cur) throw new Error('No trades to save');
  const sm = cur.summary;
  const docId = 'run_' + (sm.recordId || 'x') + '_' + fpHash([sm.ticker, sm.start, sm.end, sm.tradesCount, Math.round(sm.totalPnl), sm.strategyText].join('|')) + (folderId ? '_f' + folderId : '');
  const packed = await gzip(JSON.stringify(cur.payload));
  const chunks = [];
  for (let i = 0; i < packed.length; i += PORTFOLIO_CHUNK) chunks.push(packed.slice(i, i + PORTFOLIO_CHUNK));
  if (chunks.length > 12) throw new Error('Too large to save');
  const base = ['users', uid, 'portfolio_runs', docId];
  const rest = { ...sm };
  delete rest.defaultName;
  const batch = writeBatch(db);
  batch.set(doc(db, ...base), { ...rest, name: ('#' + s.no + ' ' + s.name).slice(0, 80), folder: folderId || '', version: 2, chunks: chunks.length, savedAt: serverTimestamp() });
  chunks.forEach((c, i) => batch.set(doc(db, ...base, 'parts', String(i).padStart(3, '0')), { i, data: c }));
  await batch.commit();
}

/* PATCH_SAVEPF_V1: save one finished backtest (kept in memory) into the Portfolio */
async function saveCurToPortfolio(uid, no, k, folderId, copyName) { /* BULKSAVE_V1 */
  const cur = k.cur;
  const sm = cur.summary;
  const cpTag = (copyName || '').trim() ? '_n' + fpHash((copyName || '').trim()) : '';
  const docId = 'run_' + (sm.recordId || 'x') + '_' + fpHash([sm.ticker, sm.start, sm.end, sm.tradesCount, Math.round(sm.totalPnl), sm.strategyText].join('|')) + (folderId ? '_f' + folderId : '') + cpTag;
  const packed = await gzip(JSON.stringify(cur.payload));
  const chunks = [];
  for (let i = 0; i < packed.length; i += PORTFOLIO_CHUNK) chunks.push(packed.slice(i, i + PORTFOLIO_CHUNK));
  if (chunks.length > 12) throw new Error('Too large to save');
  const base = ['users', uid, 'portfolio_runs', docId];
  const rest = { ...sm };
  delete rest.defaultName;
  const batch = writeBatch(db);
  batch.set(doc(db, ...base), { ...rest, name: ((copyName || '').trim() ? (copyName || '').trim() : '#' + no + ' ' + k.name).slice(0, 80), folder: folderId || '', version: 2, chunks: chunks.length, savedAt: serverTimestamp() });
  chunks.forEach((c, i) => batch.set(doc(db, ...base, 'parts', String(i).padStart(3, '0')), { i, data: c }));
  await batch.commit();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// payload is built by bulkPipeline.prepareRun (same as the normal screen)
async function runOne(payload, onProgress, cancelRef, onResult) {
  const body = JSON.stringify(payload);
  const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body };
  const start = await fetch(API + '/run_strategy_async', opts);

  if (start.status === 404 || start.status === 405) {
    const r = await fetch(API + '/run_strategy', opts);
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || j.error || 'Backtest failed');
    if (onResult) await onResult(j);
    return summarize(j);
  }
  if (!start.ok) {
    let msg = 'Could not start (' + start.status + ')';
    try { const j = await start.json(); msg = j.detail || j.error || msg; } catch (e) { /* ignore */ }
    throw new Error(msg);
  }
  const job = await start.json();
  if (!job || !job.job_id) throw new Error('Server did not return a job id');

  const began = Date.now();
  let failures = 0;
  for (;;) {
    if (cancelRef.current) throw new Error('Cancelled');
    await sleep(2000);
    if (Date.now() - began > 25 * 60 * 1000) throw new Error('Timed out');
    let st;
    try {
      const r = await fetch(API + '/run_strategy_progress/' + job.job_id, { cache: 'no-store' });
      if (r.status === 404) throw new Error('Job expired or server restarted');
      st = await r.json();
      failures = 0;
    } catch (e) {
      if (String(e.message).indexOf('expired') >= 0) throw e;
      failures += 1;
      if (failures >= 10) throw new Error('Lost connection to server');
      continue;
    }
    if (st.status === 'done') { if (onResult) await onResult(st.result); return summarize(st.result); }
    if (st.status === 'error') throw new Error(st.error || 'Backtest failed');
    onProgress(st.percent || 0, st.message || '');
  }
}

/* BULK_FAST_UI_V1: one request for the whole list. Strategies the fast lane cannot do exactly come back as "engine" and run the normal way. */
/* CANON_V1: any wording -> AI reads it (same request as Analyze) -> code writes the exact template text the Fast lane parser reads. Anything not simple stays in the normal engine. */
let CANON_TOK = 0; /* CANON_AUTO_V1 */
const CANON = {};
const CANON_NO = {};
const canonRaw = (raw) => CANON[raw] || raw;
/* INDEXSWITCH_V1: change the index written in a prompt */
const IDX_LIST = [['NIFTY', 'Nifty'], ['SENSEX', 'Sensex'], ['BANKNIFTY', 'Bank Nifty'], ['FINNIFTY', 'Fin Nifty'], ['MIDCPNIFTY', 'Midcap Nifty'], ['BANKEX', 'Bankex']];
const IDX_WEEKLY = ['NIFTY', 'SENSEX'];
const IDX_RE = /\b(NIFTY\s*MIDCAP(\s*SELECT)?|MIDCP\s*NIFTY|MIDCAP(\s*NIFTY|\s*SELECT)?|FIN\s*NIFTY|BANK\s*NIFTY|NIFTY\s*BANK|BANKEX|SENSEX|NIFTY(\s*50\b(?!\s*(points?|pts|%)))?)\b/gi;
const switchIndex = (raw, to) => {
  const from = detectIndex(raw);
  if (!from || from === to) return raw;
  let out = String(raw).replace(IDX_RE, to);
  if (!IDX_WEEKLY.includes(to)) out = out.replace(/\bweekly(\s+expiry)/gi, 'Monthly$1');
  else if (!IDX_WEEKLY.includes(from)) out = out.replace(/\bmonthly(\s+expiry)/gi, 'Weekly$1');
  return out;
};

const cnN = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const cnU = (v) => { const t = String(v == null ? '' : v).toLowerCase(); if (t.indexOf('%') >= 0 || t.indexOf('percent') >= 0) return '%'; if (/^(pt|point)/.test(t)) return 'p'; return ''; };
const cnF = (n, u) => String(n) + (u === '%' ? '%' : ' points');
const cnT = (t) => {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10); const mi = parseInt(m[2], 10);
  if (h > 23 || mi > 59) return null;
  return { k: (h < 10 ? '0' : '') + h + ':' + m[2], txt: (((h + 11) % 12) + 1) + ':' + m[2] + ' ' + (h >= 12 ? 'PM' : 'AM') };
};
const cnD = (d) => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? m[3] + '.' + m[2] + '.' + m[1] : ''; };

function canonicalFromState(st, data, dd) {
  const no = (w) => ({ why: w });
  if (!st || !Array.isArray(st.legs) || st.legs.length < 1 || st.legs.length > 50) return no('legs'); /* CANON_LEGS50_V1 */
  if (st.isDynamic || String(st.strategyType || '').toLowerCase() === 'dynamic') return no('dynamic entry');
  if ((st.indicators || []).length) return no('indicators');
  if (data && data.filters && data.filters.dte && String(data.filters.dte).toLowerCase() !== 'all') return no('dte filter in text');
  if (cnN(st.timeLoopLimit || 1) !== 1) return no('time loop');
  if (st.slippage) return no('slippage in text');
  if (cnN(st.combinedPremiumTarget) || cnN(st.combinedPremiumSL)) return no('combined premium');
  const rxo = st.riskExtra || {};
  if (Object.keys(rxo).some((k) => !/Unit$/.test(k) && rxo[k])) return no('overall lock / combined trail');
  const asset = String(st.ticker || '').toUpperCase();
  if (asset !== 'NIFTY' && asset !== 'SENSEX') return no('ticker ' + asset);
  const osl = cnN(st.overallStrategySL); const otp = cnN(st.overallStrategyTarget);
  if ((osl && String(st.overallStrategySLUnit).toLowerCase() !== 'rs') || (otp && String(st.overallStrategyTargetUnit).toLowerCase() !== 'rs')) return no('overall MTM unit');
  const g0 = st.legs[0];
  const tf = String(st.timeframe || g0.timeframe || '1m').toLowerCase().replace(/\s/g, '');
  if (!/^(1m|1min|1minute|1)$/.test(tf)) return no('timeframe ' + tf);
  const tm = cnT(g0.entryTime || st.entryTime); const tx = cnT(g0.exitTime || st.exitTime);
  if (!tm || !tx) return no('entry / exit time');
  if (tm.k >= tx.k) return no('exit not after entry');
  const per1 = cnD(dd && dd.from); const per2 = cnD(dd && dd.to);
  if (!per1 || !per2) return no('dates');
  const legLines = []; const sides = []; const expLegs = [];
  for (let i = 0; i < st.legs.length; i++) {
    const g = st.legs[i];
    if (String(g.ticker || '').toUpperCase() !== asset) return no('leg ticker');
    if (String(g.segment || '').toUpperCase() !== 'OPTIONS') return no('not options');
    const cnBuy = String(g.position || '').toUpperCase() === 'BUY'; /* BUYFEAT_FE2_V1: buy leg allowed, same template as sell with Buy / Long */
    if (!cnBuy && String(g.position || '').toUpperCase() !== 'SELL') return no('position ' + String(g.position || ''));
    const ot = String(g.optionType || '').toUpperCase();
    if (ot !== 'CE' && ot !== 'PE') return no('option type');
    const exTxt = String(g.expiryType || ''); /* CANON_WEEKLY_V1: expiry not written = weekly */
    if (exTxt !== 'CURRENT_WEEK' && !(exTxt === '' && !/month|next[\s-]*week|far[\s-]*week/i.test(String(st.promptText || '')))) return no('expiry ' + exTxt);
    const cpCrit = String(g.strikeCriteria || '').toLowerCase(); /* CANON_PREM_V1: premium / premium range / % of spot / straddle width strikes */
    const cpWd = ot === 'CE' ? 'CALL (CE)' : 'PUT (PE)';
    const cpSgn = ot === 'CE' ? 1 : -1;
    const cpSide = String(g.strikeType || 'OTM').toUpperCase() === 'ITM' ? -1 : 1;
    let cpSpec = null;
    if (cpCrit === 'closest premium') {
      const ppt = cnN(g.targetPremium);
      if (!(ppt > 0)) return no('premium target');
      cpSpec = { off: 10000000 + Math.round(ppt * 100), pt: ppt, txt: cpWd + ' at strike with premium closest to ~' + ppt + ' points' };
    } else if (cpCrit === 'premium range') {
      const plo = cnN(g.lowerPremium); const phi = cnN(g.upperPremium);
      const rl = Math.round(plo * 100); const rh = Math.round(phi * 100);
      if (!(plo > 0 && rl <= rh && rh < 10000000)) return no('premium range values');
      cpSpec = { off: 1000000000000000 + rl * 10000000 + rh, pt: 0, txt: cpWd + ' at strike with premium range ' + plo + ' to ' + phi + ' points' };
    } else if (cpCrit === '% of spot') {
      const pp = cnN(g.spotPercent);
      if (!(pp > 0)) return no('spot percent');
      cpSpec = { off: 1000000000000 + 1000000000 + Math.round(cpSgn * cpSide * pp * 10000), pt: 0, txt: cpWd + ' at ' + pp + '% of spot ' + (cpSide > 0 ? 'OTM' : 'ITM') };
    } else if (cpCrit === 'straddle width') {
      const smx = cnN(g.straddleMultiplier);
      if (!(smx > 0)) return no('straddle multiplier');
      cpSpec = { off: 2000000000000 + 1000000000 + Math.round(cpSgn * cpSide * smx * 100), pt: 0, txt: cpWd + ' at ' + smx + 'x straddle width ' + (cpSide > 0 ? 'OTM' : 'ITM') };
    } else if (cpCrit !== 'strike type') return no('strike rule ' + cpCrit);
    const sty = cpSpec ? 'ATM' : String(g.strikeType || '').toUpperCase(); const sdist = cpSpec ? 0 : cnN(g.strikeDistance); /* CANON_PREM_V1 */
    let off = 0;
    if (sty === 'ATM') { if (sdist) return no('ATM with distance'); }
    else if (sty === 'OTM' || sty === 'ITM') {
      if (!(Number.isInteger(sdist) && sdist >= 1 && sdist <= 10)) return no('strike distance ' + g.strikeDistance + ' is not 1 to 10 strikes');
      off = (ot === 'CE' ? 1 : -1) * (sty === 'OTM' ? 1 : -1) * sdist * (asset === 'SENSEX' ? 100 : 50); /* CANON_OTM_STEP_V1: Fast engine adds off in points */
    } else return no('strike type ' + sty);
    const offTxt = off ? (off > 0 ? '+' : '') + off : '';
    const a = cnT(g.entryTime || st.entryTime); const b = cnT(g.exitTime || st.exitTime);
    if (!a || !b || a.k !== tm.k || b.k !== tx.k) return no('legs have different times');
    const lots = parseInt(g.lots, 10);
    if (!(lots >= 1)) return no('lots');
    if (cnN(g.spotSL) || cnN(g.spotTarget) || g.slOnClose || g.waitForCandleClose || g.waitAndTrade || g.costToCost || g.moveToStoploss || g.moveOtherToCost) return no('spot SL / candle close / other leg option');
    if (g.noProfitExitTime || cnN(g.noProfitMin) || cnN(g.exit_after_minutes) || (g.phase_risk || []).length || cnN(g.leg_mtm_sl)) return no('no-profit exit / phase / leg MTM');
    if (g.condition || g.trigger_condition || g.is_recurring || g.entry_on_open) return no('condition / recurring');
    const slv = cnN(g.stopLoss); const tgv = cnN(g.target);
    const slu = cnU(g.slUnit); const tgu = cnU(g.targetUnit);
    if ((slv && !slu) || (tgv && !tgu)) return no('SL / target unit');
    let ln = '   - Target: ' + (tgv ? cnF(tgv, tgu).replace('%', '% of premium') : 'No target') + ' | Stop Loss: ' + (slv ? cnF(slv, slu).replace('%', '% of premium') : 'No stop loss');
    const trx = cnN(g.trailX); const try_ = cnN(g.trailY);
    if (trx || try_) {
      const ux = cnU(g.trailUnitX); const uy = cnU(g.trailUnitY);
      if (!(trx > 0 && try_ > 0) || !slv || !ux || ux !== uy) return no('trailing needs SL + same unit');
      ln += ' | Trailing SL: every ' + cnF(trx, ux) + ', SL moves ' + cnF(try_, uy);
    }
    const cv = cnN(g.slToCostTrigger); const cu = cnU(g.slToCostUnit);
    if (cv) {
      if (!cu || !slv) return no('SL to cost needs SL + unit');
      ln += ' | SL to cost: once profit reaches ' + cnF(cv, cu);
    }
    const lkOk = /lock/i.test(String(st.promptText || '')); /* LOCKGUARD_V1: AI lock fields count only if the user wrote lock */
    const lt = lkOk ? cnN(g.lockTrigger) : 0; const lp = lkOk ? cnN(g.lockProfit) : 0; const lx = lkOk ? cnN(g.lockTrailX) : 0; const ly = lkOk ? cnN(g.lockTrailY) : 0; const lu = cnU(g.lockUnit);
    if (lt || lp || lx || ly) {
      if (!(lt > 0 && lp > 0 && lx > 0 && ly > 0) || !lu || !slv) return no('lock and trail incomplete');
      ln += ' | Lock and trail: at profit ' + cnF(lt, lu) + ' lock ' + cnF(lp, lu) + ', then for every ' + cnF(lx, lu) + ' more profit, move the lock ' + cnF(ly, lu);
    }
    const r1 = parseInt(g.sl_reentry_count, 10) || 0; const r2 = parseInt(g.target_reexecute, 10) || 0;
    const r3 = parseInt(g.sl_reexecute, 10) || 0; const r4 = parseInt(g.target_reentry, 10) || 0;
    const rp = [];
    if (r1) rp.push('Re-entry ' + r1 + 'x after SL');
    if (r3) rp.push('Re-execute ' + r3 + 'x after SL');
    if (r2) rp.push('Re-execute ' + r2 + 'x after TP');
    if (r4) rp.push('Re-entry ' + r4 + 'x after TP');
    if (rp.length) ln += ' | ' + rp.join('; ');
    const lotTxt = lots + ' Lot' + (lots > 1 ? 's' : '');
    legLines.push('Leg ' + (i + 1) + ' (' + ot + '): ' + (cnBuy ? 'Buy ' : 'Sell ') + (cpSpec ? cpSpec.txt : 'ATM' + offTxt + ' ' + (ot === 'CE' ? 'CALL (CE)' : 'PUT (PE)')) + ', ' + lotTxt + '.');
    legLines.push(ln);
    sides.push(ot + (cnBuy ? ' Long' : ' Short'));
    expLegs.push({ ty: ot === 'CE' ? 0 : 1, off: cpSpec ? cpSpec.off : off, pt: cpSpec ? cpSpec.pt : 0, lots, sl: slv, slu: slu === '%' ? 0 : 1, tp: tgv, tpu: tgu === '%' ? 0 : 1, re: r1, rx: r2, sx: r3, te: r4, trx, cx: cv, lkt: lt, dr: cnBuy ? 1 : 0 });
  }
  const l0 = parseInt(g0.lots, 10);
  const text = [
    'Asset & Timeframe: ' + (asset === 'SENSEX' ? 'Sensex' : 'Nifty') + ' | Weekly expiry | Intraday | ' + l0 + ' Lot' + (l0 > 1 ? 's' : '') + ' (' + sides.join(' + ') + ') | All days (4 DTE to 0 DTE)',
    'Entry Rule: Exact Time Entry. Enter at ' + tm.k + ' (' + tm.txt + ') on every trading day, at current price, ATM from Spot.',
    ...legLines,
    'Risk Management: ' + (osl ? 'Overall MTM Stop Loss Rs ' + osl : 'no overall MTM stop loss') + '; ' + (otp ? 'Overall MTM Target Rs ' + otp : 'no overall MTM target') + '.',
    'Exit Rule: Square-off all open positions at ' + tx.k + ' (' + tx.txt + ').',
    'Period: ' + per1 + ' to ' + per2,
  ].join('\n');
  return { text, exp: { legs: expLegs, osl, otp, asset } };
}

/* WORDGUARD_V1: the rewrite must not contain a feature the user never wrote, and day / expiry / premium wording stays in the normal engine */
function wordGuard(raw, text) {
  const r = String(raw || ''); const t = String(text || '');
  if (!t) return '';
  if (/expiry\s*day|\b(?:mon|tues|wednes|thurs|fri)day\b|\bdte\b|weekday/i.test(r)) return 'day / expiry filter written in the text';
  if (/lock and trail/i.test(t) && !/lock/i.test(r)) return 'lock and trail not written in the text';
  if (/SL to cost/i.test(t) && !/cost/i.test(r)) return 'SL to cost not written in the text';
  if (/Trailing SL/i.test(t) && !/trail/i.test(r)) return 'trailing not written in the text';
  if (/Re-(?:entry|execute)/i.test(t) && !/re[\s-]*(?:entry|execute)|marubadi|thirumba|again|pudhu/i.test(r)) return 're-entry not written in the text';
  if (/premium/i.test(r) && !/premium (?:closest|range)|straddle width/i.test(t)) return 'premium wording in the text but strike is plain';
  return '';
}

function canonMatches(exp, p) {
  if (!p || !Array.isArray(p.legs) || p.legs.length !== exp.legs.length) return false;
  const eq = (a, b) => Math.abs(cnN(a) - cnN(b)) < 1e-6;
  for (let i = 0; i < exp.legs.length; i++) {
    const e = exp.legs[i]; const q = p.legs[i];
    if (!(eq(q.ty, e.ty) && eq(q.off, e.off) && eq(q.pt, e.pt) && eq(q.lots, e.lots) && eq(q.sl, e.sl) && eq(q.tp, e.tp) && eq(q.re, e.re) && eq(q.rx, e.rx) && eq(q.sx, e.sx) && eq(q.te, e.te) && eq(q.trx, e.trx) && eq(q.cx, e.cx) && eq(q.lkt, e.lkt) && eq(q.dr, e.dr))) return false;
    if (e.sl && !eq(q.slu, e.slu)) return false;
    if (e.tp && !eq(q.tpu, e.tpu)) return false;
  }
  if (p.mtm !== undefined && !eq(p.mtm, exp.osl)) return false;
  if (p.mtp !== undefined && !eq(p.mtp, exp.otp)) return false;
  if (p.asset !== undefined && String(p.asset).toUpperCase() !== exp.asset) return false;
  return true;
}

async function canonCheck(items) {
  const r = await fetch(API + '/bulk_fast_check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompts: items }) });
  const j = await r.json();
  return (j && j.results) || [];
}

/* CANON_AUTO_V1: at Read strategies time: free gate -> parser check -> AI read only if parser cannot read -> box text becomes the template */
/* REFLOW_V1: template text that lost its line breaks (copied from chat / markdown) gets its lines back, so the Fast lane parser can read it */
function reflowTemplate(src) {
  const s = String(src || '');
  if (!/Exact Time Entry/i.test(s) || !/Entry Rule:/i.test(s)) return s;
  let t = s.replace(/\r\n/g, '\n');
  t = t.replace(/(\S)[ \t]+(?=(?:Asset & Timeframe:|Entry Rule:|Leg \d+ \((?:CE|PE)\):|Risk Management:|Exit Rule:|Period:))/g, '$1\n');
  t = t.replace(/([^\n\s-])[ \t]+(?:-[ \t]+)?(?=Target: (?:\d|No target))/g, '$1\n   - ');
  return t;
}
const CANON_IND = /\b(rsi|ema|sma|wma|macd|supertrend|bollinger|vwap|adx|stochastic|crossover|moving average|indicator)\b/i;
async function canonAuto(list, cfg, live, onItem) {
  const st = { total: list.length, fast: 0, converted: 0, gate: 0, normal: 0 };
  const log = [];
  const pass = [];
  list.forEach((s) => {
    const raw = String(s.raw || '');
    let w = '';
    if (CANON_IND.test(raw.replace(/\b(?:no|without|not|nor)\b[^.\n]{0,60}?\bindicators?\b(?:\s+conditions?)?/gi, ' '))) w = 'not time-based (indicator words)'; /* CANON_NEGIND_V1 */
    else if (!extractTimes(raw).entry) w = 'no fixed entry time found';
    else if (!detectIndex(raw)) w = 'index not written';
    if (w) { st.gate += 1; log.push('#' + s.no + ' ' + w); } else pass.push(s);
  });
  if (!pass.length || !live()) { console.log('[CANON] read-time', st, log); return st; }
  let res = [];
  try { res = await canonCheck(pass.map((s) => ({ no: s.no, raw: s.raw }))); } catch (e) { return null; }
  const ok = {};
  res.forEach((x) => { ok[x.no] = !!x.fast; });
  const need = [];
  pass.forEach((s) => {
    if (ok[s.no]) st.fast += 1;
    else if (CANON[s.raw]) { st.converted += 1; onItem(s, CANON[s.raw]); }
    else if (CANON_NO[s.raw]) st.normal += 1;
    else need.push(s);
  });
  const work = need.slice(0, 150);
  st.normal += need.length - work.length;
  let idx = 0;
  const w1 = async () => {
    while (idx < work.length && live()) {
      const s = work[idx++];
      try {
        const prompt = promptFor(s.raw);
        const data = await fetchParse(prompt, null);
        if (!data || data.status !== 'success') { CANON_NO[s.raw] = 1; st.normal += 1; log.push('#' + s.no + ' AI not usable: ' + String((data && (data.message || data.detail || data.status)) || 'no response')); /* CANON_LOGMSG_V1 */ continue; }
        postProcessParsed(data, prompt);
        const stt = mapParsedToState(data, prompt);
        const dd = resolveDates(prompt, stt, cfg);
        let c = canonicalFromState(stt, data, dd); { const gw = wordGuard(s.raw, c.text); if (gw) c = { text: '', why: gw }; }
        if (!c.text) { CANON_NO[s.raw] = 1; st.normal += 1; log.push('#' + s.no + ' normal engine: ' + c.why); continue; }
        const chk = (await canonCheck([{ no: 0, raw: c.text, parsed: true }]))[0];
        if (chk && chk.fast && canonMatches(c.exp, chk.parsed)) {
          CANON[s.raw] = c.text; st.converted += 1; onItem(s, c.text);
        } else { CANON_NO[s.raw] = 1; st.normal += 1; log.push('#' + s.no + ' normal engine: parser read different values (' + ((chk && chk.reason) || 'mismatch') + ')'); }
      } catch (e) { st.normal += 1; log.push('#' + s.no + ' error: ' + String((e && e.message) || e)); console.log('[CANON] error', e); } /* CANON_ERRLOG_V1 */
    }
  };
  await Promise.all([w1(), w1(), w1()]);
  console.log('[CANON] read-time', st, log);
  return st;
}

async function canonPrepass(list, cfg, cancelRef, setRow, onJob) { /* CANON_V1 */
  let fin = 0; /* PREPASS_PROG_V1 */
  if (onJob) onJob(2, 'Checking which strategies can use Fast lane');
  let need = [];
  try {
    const res = await canonCheck(list.map((s) => ({ no: s.no, raw: s.raw })));
    const ok = {};
    res.forEach((x) => { ok[x.no] = !!x.fast; });
    need = list.filter((s) => !ok[s.no] && !CANON[s.raw] && !CANON_NO[s.raw]).slice(0, 150);
  } catch (e) { return; }
  if (onJob && need.length) onJob(4, 'AI reading ' + need.length + ' strategies for Fast lane');
  let idx = 0;
  const work = async () => {
    while (idx < need.length && !(cancelRef && cancelRef.current)) {
      const s = need[idx++];
      try {
        setRow(s.no, { msg: 'AI reading for Fast lane' });
        const prompt = promptFor(s.raw);
        const data = await fetchParse(prompt, cancelRef);
        if (!data || data.status !== 'success') { CANON_NO[s.raw] = 1; continue; }
        postProcessParsed(data, prompt);
        const st = mapParsedToState(data, prompt);
        const dd = resolveDates(prompt, st, cfg);
        let c = canonicalFromState(st, data, dd); { const gw = wordGuard(s.raw, c.text); if (gw) c = { text: '', why: gw }; }
        if (!c.text) { CANON_NO[s.raw] = 1; console.log('[CANON] #' + s.no + ' stays in normal engine: ' + c.why); continue; }
        const chk = (await canonCheck([{ no: 0, raw: c.text, parsed: true }]))[0];
        if (chk && chk.fast && canonMatches(c.exp, chk.parsed)) { CANON[s.raw] = c.text; console.log('[CANON] #' + s.no + ' rewritten for Fast lane:\n' + c.text); } else { CANON_NO[s.raw] = 1; console.log('[CANON] #' + s.no + ' stays in normal engine: parser read different values or refused (' + ((chk && chk.reason) || 'mismatch') + ')'); }
      } catch (e) { /* stays in the normal engine */ } finally { fin += 1; if (onJob) onJob(4 + Math.round((fin / Math.max(1, need.length)) * 11), 'AI reading strategy ' + Math.min(fin, need.length) + ' of ' + need.length); }
    }
  };
  await Promise.all([work(), work(), work(), work(), work()]);
  if (onJob) onJob(15, 'Starting Fast lane');
}

async function fastPass(list, cfg, cancelRef, setRow, onFinished, wantRuns, onJob) { /* FASTSAVE_V1 */
  const all = { left: list.slice(), done: 0, note: '' };
  try {
    const sj = await (await fetch(API + '/bulk_fast_status', { cache: 'no-store' })).json();
    if (!sj || !sj.available) return { ...all, note: 'Fast mode is not available on the server' + (sj && sj.reason ? ' (' + sj.reason + ')' : '') + '. Running normally.' };
    if (((cfg.weekdays || []).length || (cfg.dtes || []).length) && !sj.dayFilter) return { ...all, note: 'Server is not updated for day filters. Running normally.' }; /* FASTDTE_V1 */
    list.forEach((s) => setRow(s.no, { status: 'running', pct: 0, stage: 'run', msg: 'Fast lane' }));
    await canonPrepass(list, cfg, cancelRef, setRow, onJob); /* CANON_V1 */
    const body = JSON.stringify({ portfolio: !!wantRuns, weekdays: cfg.weekdays || [], dtes: cfg.dtes || [], prompts: list.map((s) => ({ no: s.no, raw: canonRaw(s.raw) })), fromDate: cfg.fromDate, toDate: cfg.toDate, dateMode: cfg.dateMode, slippage: cfg.slippage === '' ? 0 : Number(cfg.slippage) });
    const start = await fetch(API + '/bulk_fast_async', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!start.ok) throw new Error('could not start (' + start.status + ')');
    const job = await start.json();
    if (!job || !job.job_id) throw new Error('no job id');
    const began = Date.now();
    let failures = 0;
    let st = null;
    for (;;) {
      if (cancelRef.current) throw new Error('Cancelled');
      await sleep(1500);
      if (Date.now() - began > 15 * 60 * 1000) throw new Error('timed out');
      try {
        const r = await fetch(API + '/run_strategy_progress/' + job.job_id, { cache: 'no-store' });
        if (r.status === 404) throw new Error('job expired');
        st = await r.json();
        failures = 0;
      } catch (e) {
        if (String(e.message).indexOf('expired') >= 0) throw e;
        failures += 1;
        if (failures >= 10) throw new Error('lost connection');
        continue;
      }
      if (st.status === 'done' || st.status === 'error') break;
      if (onJob) onJob(st.percent || 0, st.message || ''); /* FASTPROG_V1 */
    }
    if (st.status === 'error') throw new Error(st.error || 'failed');
    if (onJob) onJob(null); /* FASTPROG_V1 */
    const byNo = {}; const runs = {};
    ((st.result && st.result.results) || []).forEach((x) => { byNo[x.no] = x; });
    const left = [];
    let done = 0;
    list.forEach((s) => {
      const x = byNo[s.no];
      if (x && x.status === 'done' && x.res) {
        done += 1;
        if (x.run && x.run.summary && x.run.payload) runs[s.no] = { cur: { summary: x.run.summary, payload: x.run.payload }, name: x.run.name || ('fast #' + s.no) };
        setRow(s.no, { status: 'done', pct: 100, msg: '', err: '', res: x.res, noTrades: !(x.res.trades > 0), fast: true, used: describeCfg(cfg) + ' | fast lane' });
      } else {
        setRow(s.no, { status: 'queued', pct: 0, msg: '', fastWhy: (x && x.reason) || '' });
        left.push(s);
      }
    });
    if (onFinished) onFinished(done);
    return { left, done, note: '', runs };
  } catch (e) {
    if (onJob) onJob(null); /* FASTPROG_V1 */
    list.forEach((s) => setRow(s.no, { status: 'queued', pct: 0, msg: '' }));
    if (e && e.message === 'Cancelled') return { ...all, note: '' };
    return { ...all, note: 'Fast mode skipped (' + ((e && e.message) || e) + '). Running normally.' };
  }
}

/* QUICKTWEAK_V1: change Target / SL / Re-entry / Re-execute / MTM SL of an exact-time prompt without typing, then press Re-test */ /* QUICKTWEAK2_V1: Re-entry 0-10, Re-execute 0-10 */
/* QTMTP_V1: overall MTM target (Rs) box in Quick tweak */
const QT_TGT = /overall MTM target\s*(?:Rs\.?\s*|INR\s*|\u20B9\s*)?(\d+(?:,\d+)*(?:\.\d+)?)(?![\d,]|\.\d|\s*(?:%|percent|pct|pts|point|k\b|lakh))/i;
const QT_NO_TGT = /no overall MTM target/i;
function qtTarget(text) {
  const t = String(text || '');
  const m = t.match(QT_TGT);
  if (m) return { value: m[1].replace(/,/g, ''), custom: false };
  return { value: '', custom: !QT_NO_TGT.test(t) && /overall MTM target(?!\.)/i.test(t) };
}
function qtSetTarget(text, v) {
  const t = String(text || '');
  const next = v ? 'overall MTM target Rs ' + v : 'no overall MTM target';
  if (QT_TGT.test(t)) return t.replace(QT_TGT, next);
  if (!v) return t;
  if (QT_NO_TGT.test(t)) return t.replace(QT_NO_TGT, next);
  return t.replace(/(Risk Management:[^\r\n]*?)(\.?[ \t]*)(?=\r?\n|$)/i, '$1; ' + next + '$2');
}
/* QTSL_V1: overall MTM SL box is always shown */
const QT_SL = /overall MTM stop loss\s*(?:Rs\.?\s*|INR\s*|\u20B9\s*)?(\d+(?:,\d+)*(?:\.\d+)?)(?![\d,]|\.\d|\s*(?:%|percent|pct|pts|point|k\b|lakh))/i;
const QT_NO_SL = /no overall MTM stop loss/i;
function qtStop(text) {
  const t = String(text || '');
  const m = t.match(QT_SL);
  if (m) return { value: m[1].replace(/,/g, ''), custom: false };
  return { value: '', custom: !QT_NO_SL.test(t) && /overall MTM stop loss(?!\.)/i.test(t) };
}
function qtSetStop(text, v) {
  const t = String(text || '');
  const next = v ? 'Overall MTM Stop Loss Rs ' + v : 'No overall MTM stop loss';
  if (QT_SL.test(t)) return t.replace(QT_SL, next);
  if (!v) return t;
  if (QT_NO_SL.test(t)) return t.replace(QT_NO_SL, next);
  return t.replace(/(Risk Management:[ \t]*)/i, '$1' + next + '; ');
}
/* QTSTRIKE_V1: strike selection in Quick tweak */
const QT_HEAD = /^(\s*Leg\s+\d+\s*\((CE|PE)\)\s*:\s*)(.*)$/i;
function qtStrikeInfo(line) { /* QTSTRIKE_V2 */
  const m = line.match(QT_HEAD);
  if (!m || !/Sell/i.test(m[3])) return null;
  const lots = (m[3].match(/(\d+) Lot/i) || [])[1];
  if (!lots) return null;
  const base = { lead: m[1], type: m[2].toUpperCase(), lots, side: 'OTM', hi: '' };
  let p = m[3].match(/at (\d+(?:\.\d+)?)% of spot (OTM|ITM)/i);
  if (p) return { ...base, mode: 'pct', value: p[1], side: p[2].toUpperCase() };
  p = m[3].match(/at (\d+(?:\.\d+)?)x straddle width (OTM|ITM)/i);
  if (p) return { ...base, mode: 'str', value: p[1], side: p[2].toUpperCase() };
  p = m[3].match(/premium range (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)/i);
  if (p) return { ...base, mode: 'range', value: p[1], hi: p[2] };
  p = m[3].match(/premium closest to ~?\s*(\d+(?:\.\d+)?)/i);
  if (p) return { ...base, mode: 'prem', value: p[1] };
  p = m[3].match(/Sell ATM([+-]\d+)? /i);
  return p ? { ...base, mode: 'atm', value: String(Number(p[1] || 0)) } : null;
}
function qtStrikeLine(s) {
  const name = s.type === 'CE' ? 'CALL (CE)' : 'PUT (PE)';
  const lots = ', ' + s.lots + ' Lot.';
  const head = s.lead + 'Sell ' + name;
  if (s.mode === 'pct') return head + ' at ' + s.value + '% of spot ' + s.side + lots;
  if (s.mode === 'str') return head + ' at ' + s.value + 'x straddle width ' + s.side + lots;
  if (s.mode === 'range') return head + ' with premium range ' + s.value + ' to ' + s.hi + lots;
  if (s.mode === 'prem') return head + ' with premium closest to ~' + s.value + lots;
  const n = Number(s.value);
  if (!n) return s.lead + 'Sell ATM (at the money) ' + name + lots;
  return s.lead + 'Sell ATM' + (n > 0 ? '+' + n : n) + ' (' + Math.abs(n) + ' points ' + (n > 0 ? 'above' : 'below') + ' ATM) ' + name + lots;
}
const QT_MODES = { atm: { value: '0' }, prem: { value: '100' }, range: { value: '50', hi: '100' }, pct: { value: '1', side: 'OTM' }, str: { value: '1', side: 'OTM' } };
function QtStrike({ text, leg, onChange, disabled, inp }) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  const at = lines.map((l, k) => (QT_HEAD.test(l) ? k : -1)).filter((k) => k >= 0)[leg];
  const s = at === undefined ? null : qtStrikeInfo(lines[at]);
  if (!s) return null;
  const step = /Asset & Timeframe:\s*(Sensex|Bank)/i.test(text) ? 100 : 50;
  const set = (patch) => { const next = lines.slice(); next[at] = qtStrikeLine({ ...s, ...patch }); onChange(next.join(eol)); };
  const pick = (list) => (list.includes(Number(s.value)) ? list : list.concat(Number(s.value))).slice().sort((a, b) => a - b);
  const num = (key) => (
    <input type="number" min="1" step="1" disabled={disabled} value={s[key]} onChange={(e) => { const v = qtWhole(e.target.value); if (v) set({ [key]: v }); }} className={inp} />
  );
  return (
    <>
      <label className="flex items-center gap-1">Strike by
        <select disabled={disabled} value={s.mode} onChange={(e) => set({ mode: e.target.value, ...QT_MODES[e.target.value] })} className={inp + ' w-36'}>
          <option value="atm">ATM offset</option><option value="prem">Premium closest</option><option value="range">Premium range</option><option value="pct">% of spot</option><option value="str">Straddle width</option>
        </select>
      </label>
      {s.mode === 'atm' ? (
        <select disabled={disabled} value={s.value} onChange={(e) => set({ value: e.target.value })} className={inp + ' w-28'}>
          {pick(Array.from({ length: 21 }, (_, k) => (k - 10) * step)).map((n) => <option key={n} value={String(n)}>{n === 0 ? 'ATM' : 'ATM' + (n > 0 ? '+' : '') + n}</option>)}
        </select>
      ) : null}
      {s.mode === 'prem' ? <label className="flex items-center gap-1">Rs{num('value')}</label> : null}
      {s.mode === 'range' ? <label className="flex items-center gap-1">Rs{num('value')}to{num('hi')}</label> : null}
      {s.mode === 'pct' || s.mode === 'str' ? (
        <>
          <select disabled={disabled} value={s.value} onChange={(e) => set({ value: e.target.value })} className={inp + ' w-20'}>
            {pick(s.mode === 'pct' ? [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5] : [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3]).map((n) => <option key={n} value={String(n)}>{n + (s.mode === 'pct' ? '%' : 'x')}</option>)}
          </select>
          <select disabled={disabled} value={s.side} onChange={(e) => set({ side: e.target.value })} className={inp}>
            <option value="OTM">OTM</option><option value="ITM">ITM</option>
          </select>
        </>
      ) : null}
    </>
  );
}
function qtParse(text) {
  const lines = String(text || '').split(/\r?\n/);
  const legs = [];
  let cur = null;
  lines.forEach((ln, i) => {
    if (/Risk Management/i.test(ln)) { cur = null; return; }
    if (/^\s*Leg\s+\d+\s*\((CE|PE)\)\s*:/i.test(ln)) { cur = { title: ln.trim().replace(/\s+/g, ' ').slice(0, 90), line: -1 }; legs.push(cur); return; }
    if (cur && cur.line < 0 && /Target:/.test(ln)) cur.line = i;
  });
  legs.forEach((g) => {
    if (g.line < 0) { g.ok = false; return; }
    const ln = lines[g.line];
    /* QTOPT_V1: %, points, Rs + all four re-entry / re-execute options */
    const num = '(\\d+(?:\\.\\d+)?)';
    const read = (label, none) => {
      const m = ln.match(new RegExp(label + ':\\s*(?:' + num + '%\\s*of premium|' + num + '\\s*points|Rs\\.?\\s*' + num + '|' + none + ')', 'i'));
      return m ? { v: m[1] || m[2] || m[3] || '', u: m[2] ? 'pts' : m[3] ? 'rs' : 'pct' } : null;
    };
    const mt = read('Target', 'No target');
    const ms = read('Stop Loss', 'No stop loss');
    g.ok = !!mt && !!ms;
    g.tp = mt ? mt.v : ''; g.tpu = mt ? mt.u : 'pct';
    g.sl = ms ? ms.v : ''; g.slu = ms ? ms.u : 'pct';
    const cnt = (re) => { const m = ln.match(re); return m ? m[1] : '0'; };
    g.re = cnt(/Re-entry\s+(\d+)x after SL/i);
    g.sx = cnt(/Re-execute\s+(\d+)x after SL/i);
    g.te = cnt(/Re-entry\s+(\d+)x after TP/i);
    g.rx = cnt(/Re-execute\s+(\d+)x after TP/i);
    { const tm_ = ln.match(/Trailing SL: every (\d+(?:\.\d+)?)\s*(points?|%)(?: of premium)?,?\s*SL moves (\d+(?:\.\d+)?)\s*(points?|%)(?: of premium)?/i); g.trx = tm_ ? tm_[1] : ''; g.tr_y = tm_ ? tm_[3] : ''; g.tru = tm_ && tm_[2] === '%' ? 'pct' : 'pts'; g.trCustom = !!tm_ && ((tm_[2] === '%') !== (tm_[4] === '%')); } /* TRAILPCT_FAST_V1 */ /* TRAIL_P_V1 */
    qtExtras(ln, g); /* QTPANEL_V2 */
  });
  const mm = String(text || '').match(/Overall MTM Stop Loss Rs\s*([\d.]+)/i);
  return { legs, mtm: mm ? mm[1] : null, tgt: qtTarget(text) };
}
function qtBuildLine(ln, g) {
  const lead = (ln.match(/^\s*-?\s*/) || [''])[0];
  const body = ln.slice(lead.length);
  const any = [g.re, g.sx, g.te, g.rx].some((n) => Number(n) > 0);
  const kept = body.split('|').map((x) => x.replace(g.cxCustom ? /$^/ : QT_COST, '').replace(g.lkCustom ? /$^/ : QT_LOCK, '').trim()).filter((x) => x && x !== '.').join('|'); /* QTPANEL_V2 */
  const rest = kept.split('|').filter((x) => x && !/^(Target:|Stop Loss:|Re-entry\s|Re-execute\s)/i.test(x) && !(!g.trCustom && /^Trailing SL:/i.test(x)) && !(any && /^No re-entry/i.test(x)));
  const val = (v, u, none) => (!v ? none : u === 'pts' ? v + ' points' : u === 'rs' ? 'Rs ' + v : v + '% of premium');
  const segs = ['Target: ' + val(g.tp, g.tpu, 'No target'), 'Stop Loss: ' + val(g.sl, g.slu, 'No stop loss')];
  if (g.sl && Number(g.re) > 0) segs.push('Re-entry ' + Number(g.re) + 'x after SL');
  if (g.sl && Number(g.sx) > 0) segs.push('Re-execute ' + Number(g.sx) + 'x after SL');
  if (Number(g.te) > 0) segs.push('Re-entry ' + Number(g.te) + 'x after TP');
  if (Number(g.rx) > 0) segs.push('Re-execute ' + Number(g.rx) + 'x after TP');
  if (g.sl && !g.trCustom && Number(g.trx) > 0 && Number(g.tr_y) > 0) { const tu_ = g.tru === 'pct' ? '% of premium' : ' points'; segs.push('Trailing SL: every ' + Number(g.trx) + tu_ + ', SL moves ' + Number(g.tr_y) + tu_); }
  if (g.cx && !g.cxCustom) segs.push(qtCostText(g.cx, g.cxu)); /* QTPANEL_V2 */
  if (g.lkt && g.lkp && g.lkx && g.lky && !g.lkCustom) segs.push(qtLockText(g.lkt, g.lkp, g.lkx, g.lky, g.lku));
  return lead + segs.concat(rest).join(' | ');
}
function qtSetLeg(text, i, patch) {
  const info = qtParse(text);
  const g = info.legs[i];
  if (!g || !g.ok) return text;
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  lines[g.line] = qtBuildLine(lines[g.line], { ...g, ...patch });
  return lines.join(eol);
}
function qtWhole(v) {
  if (v === '' || v === null || v === undefined) return '';
  const n = Math.max(0, Math.floor(Number(v)));
  return Number.isFinite(n) && n > 0 ? String(n) : '';
}
/* QTPANEL_V2: all leg options in Quick tweak */
const QT_COST = /(?<!ove )SL to cost:\s*(?:move SL to entry price\s*)?(?:once|at|after)\s+profit\s+(?:(?:of|reaches)\s+)?(?:(the SL distance)|(\d+(?:\.\d+)?)\s*(points?|pts|%)(?: of premium)?)/i;
const QT_LOCK = /Lock and trail:\s*at profit (\d+(?:\.\d+)?)\s*(points?|pts|%)(?: of premium)?\s*lock (\d+(?:\.\d+)?)\s*(points?|pts|%)(?: of premium)?,?\s*then for every (\d+(?:\.\d+)?)\s*(points?|pts|%)(?: of premium)?\s*more profit,?\s*move the lock (\d+(?:\.\d+)?)\s*(points?|pts|%)(?: of premium)?/i;
const qtCostText = (v, u) => 'SL to cost: move SL to entry price once profit reaches ' + (u === 'sl' ? 'the SL distance' : v + (u === 'pct' ? '% of premium' : ' points'));
const qtLockText = (t, l, x, y, u) => { const s = u === 'pct' ? '% of premium' : ' points'; return 'Lock and trail: at profit ' + t + s + ' lock ' + l + s + ', then for every ' + x + s + ' more profit move the lock ' + y + s; };
function qtExtras(ln, g) {
  const c = ln.match(QT_COST);
  g.cxu = c ? (c[1] ? 'sl' : c[3] === '%' ? 'pct' : 'pts') : 'pts';
  g.cx = c ? (c[1] ? 'sl' : c[2]) : '';
  g.cxCustom = !c && /(?<!ove )SL[\s-]*to[\s-]*cost/i.test(ln);
  const m = ln.match(QT_LOCK);
  g.lkt = m ? m[1] : ''; g.lkp = m ? m[3] : ''; g.lkx = m ? m[5] : ''; g.lky = m ? m[7] : '';
  g.lku = m && m[2] === '%' ? 'pct' : 'pts';
  g.lkCustom = m ? new Set([m[2], m[4], m[6], m[8]].map((u) => (u === '%' ? '%' : 'p'))).size > 1 : /Lock and trail|Lock & trail/i.test(ln);
}

/* why this prompt cannot use Fast lane (same rules as backend bulk_parse.py) */ /* FASTREENTRY_V1 */
function qtFastIssues(text, info) {
  const out = [];
  const lots = [];
  if (info.legs.length > 2) out.push('More than 2 legs.');
  info.legs.forEach((g, i) => {
    const m = g.title.match(/(\d+) Lot/i); if (m) lots.push(m[1]);
    if (!g.ok) return;
    const n = 'Leg ' + (i + 1) + ': ';
    const re = Number(g.re) > 0, sx = Number(g.sx) > 0, te = Number(g.te) > 0, rx = Number(g.rx) > 0;
    const cost = !!g.cx, lock = !!g.lkt, trail = Number(g.trx) > 0;
    if ((re && sx) || (rx && te)) out.push(n + 'Use either Re-entry or Re-execute for the same exit, not both.');
    /* COMBO2_V1: trail / SL to cost / lock and trail now run in Fast lane with SL re-entry / re-execute */
    if ((cost || lock || trail) && !g.sl) out.push(n + 'Trailing, SL to cost and Lock and trail need a Stop Loss.');
    if (g.trCustom) out.push(n + 'Trailing every / SL moves must use the same unit for Fast lane.');
  });
  if (new Set(lots).size > 1) out.push('Legs have different lots.');
  return out;
}

/* add / remove a leg by copying or deleting its block of lines */
function qtBlocks(lines) {
  const out = [];
  lines.forEach((l, i) => {
    if (!QT_HEAD.test(l)) return;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() && !QT_HEAD.test(lines[j]) && !/Risk Management/i.test(lines[j])) j += 1;
    out.push([i, j]);
  });
  return out;
}
function qtRenumber(lines) {
  let n = 0;
  return lines.map((l) => (QT_HEAD.test(l) ? l.replace(/Leg\s+\d+/i, 'Leg ' + (++n)) : l));
}
function qtAddLeg(text) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  const bl = qtBlocks(lines);
  if (!bl.length) return text;
  const [s, e] = bl[bl.length - 1];
  const copy = lines.slice(s, e);
  const wasCE = /\(CE\)/i.test(copy[0]);
  copy[0] = copy[0].replace(/(Leg\s+\d+\s*)\((CE|PE)\)/i, '$1(' + (wasCE ? 'PE' : 'CE') + ')').replace(/(CALL|PUT) \((CE|PE)\)/i, wasCE ? 'PUT (PE)' : 'CALL (CE)');
  lines.splice(e, 0, ...copy);
  return qtRenumber(lines).join(eol);
}
function qtRemoveLeg(text, i) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  const bl = qtBlocks(lines);
  if (bl.length < 2 || !bl[i]) return text;
  lines.splice(bl[i][0], bl[i][1] - bl[i][0]);
  return qtRenumber(lines).join(eol);
}
function qtSetLots(text, i, v) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  const bl = qtBlocks(lines);
  if (!bl[i]) return text;
  lines[bl[i][0]] = lines[bl[i][0]].replace(/\d+ Lot/i, v + ' Lot');
  return lines.join(eol);
}

/* number box that lets you clear and retype; writes only values above 0 */
function QtNum({ value, onCommit, disabled, allowEmpty }) {
  const [t, setT] = useState(null);
  return (
    <input type="number" min="0" step="1" disabled={disabled} value={t === null ? value : t} placeholder="0"
      onChange={(e) => { setT(e.target.value); const v = qtWhole(e.target.value); if (v || allowEmpty) onCommit(v); }}
      onBlur={() => setT(null)} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[12px] disabled:opacity-50" />
  );
}
const QtField = ({ label, children }) => (<label className="block min-w-0"><span className="mb-0.5 block text-[11px] text-slate-500">{label}</span>{children}</label>);
const QtCard = ({ title, hint, on, onToggle, disabled, children }) => (
  <div className="rounded-lg border border-slate-200 bg-white p-2">
    <div className="mb-1 flex items-center justify-between gap-2">
      <span className="text-[12px] font-bold text-slate-700">{title}</span>
      {onToggle ? <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />On</label> : null}
    </div>
    {hint ? <div className="mb-1 text-[10.5px] text-slate-400">{hint}</div> : null}
    {children}
  </div>
);

/* QTTIME_V2: entry / exit time in Quick tweak */
const QT_ENTRY = [/(Enter at\s*)(\d{1,2}):(\d{2})([ \t]*[ap]m)?([ \t]*\(\d{1,2}:\d{2}[ \t]*[ap]m\))?/i, /((?:entry|enter|start|begin)[^\n]{0,60}?)(\d{1,2}):(\d{2})([ \t]*[ap]m)?([ \t]*\(\d{1,2}:\d{2}[ \t]*[ap]m\))?/i];
const QT_EXIT = [/(Square-off all open positions at\s*)(\d{1,2}):(\d{2})([ \t]*[ap]m)?([ \t]*\(\d{1,2}:\d{2}[ \t]*[ap]m\))?/i, /((?:square[- ]?off|sq[- ]?off|exit)[^\n]{0,60}?)(\d{1,2}):(\d{2})([ \t]*[ap]m)?([ \t]*\(\d{1,2}:\d{2}[ \t]*[ap]m\))?/i];
const qtPad = (n) => String(n).padStart(2, '0');
const qtAmPm = (h, m) => qtPad(h % 12 || 12) + ':' + qtPad(m) + ' ' + (h >= 12 ? 'PM' : 'AM');
function qtReadTime(text, list) {
  const re = list.find((r) => r.test(text));
  if (!re) return '';
  const m = String(text).match(re);
  let h = Number(m[2]);
  if (m[4]) h = (h % 12) + (/pm/i.test(m[4]) ? 12 : 0);
  return qtPad(h) + ':' + m[3];
}
function qtSetTime(text, list, value) {
  const re = list.find((r) => r.test(text));
  if (!re) return text;
  const [h, mi] = value.split(':').map(Number);
  return String(text).replace(re, (all, lead, oh, om, ap, paren) => lead + (ap ? qtAmPm(h, mi) : qtPad(h) + ':' + qtPad(mi)) + (paren ? ' (' + qtAmPm(h, mi) + ')' : ''));
}
function QtWhen({ text, onChange, disabled }) {
  const [tm, setTm] = useState({});
  const entry = qtReadTime(text, QT_ENTRY);
  const exit = qtReadTime(text, QT_EXIT);
  const setTime = (key, list, v) => {
    setTm((p) => ({ ...p, [key]: v }));
    if (/^\d{2}:\d{2}$/.test(v)) onChange(qtSetTime(text, list, v));
  };
  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-2">
      <div className="mb-1 text-[12px] font-bold text-indigo-900">Time</div>
      <div className="grid grid-cols-2 gap-2">
        {[['Entry time', 'entry', entry, QT_ENTRY], ['Exit time', 'exit', exit, QT_EXIT]].map(([name, key, val, list]) => (
          <label key={key} className="block min-w-0"><span className="mb-0.5 block text-[11px] text-slate-500">{name}</span>
            <input type="time" className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[12px] disabled:opacity-50" disabled={disabled || !val} value={tm[key] !== undefined ? tm[key] : val} onChange={(e) => setTime(key, list, e.target.value)} onBlur={() => setTm({})} />
          </label>
        ))}
      </div>
      {!entry || !exit ? <div className="mt-1 text-[11px] text-amber-700">Time not found. Write "Enter at HH:MM" and "Square-off all open positions at HH:MM" in the prompt.</div> : null}
      {entry && exit && exit <= entry ? <div className="mt-1 text-[11px] text-rose-700">Exit time must be after entry time.</div> : null}
    </div>
  );
}

/* QTTYPE_V1: switch a leg between CE and PE in the prompt */
function qtSetType(text, i, type) {
  const eol = String(text).indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  const heads = [];
  lines.forEach((ln, k) => { if (QT_HEAD.test(ln)) heads.push(k); });
  const at = heads[i];
  if (at === undefined) return text;
  lines[at] = lines[at].replace(/(Leg\s+\d+\s*)\((CE|PE)\)/i, '$1(' + type + ')').replace(/(CALL|PUT) \((CE|PE)\)/i, type === 'CE' ? 'CALL (CE)' : 'PUT (PE)');
  return lines.join(eol);
}
function QuickTweak({ text, onChange, disabled }) {
  const info = qtParse(text);
  if (!info.legs.length) return <div className="mx-4 mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-800">Quick tweak needs lines like "Leg 1 (CE): ..." in the prompt. Edit this strategy in the prompt box.</div>;
  const stop = qtStop(text);
  const issues = qtFastIssues(text, info);
  const sel = 'w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[12px] disabled:opacity-50';
  const inp = 'w-16 rounded border border-slate-300 bg-white px-1.5 py-1 text-[12px] disabled:opacity-50';
  const stepBtn = 'h-6 w-6 cursor-pointer rounded border border-slate-300 bg-white text-[13px] leading-none disabled:opacity-40';
  return (
    <div className="mx-3 mb-3 space-y-3">
      <div className="text-[13px] font-bold text-indigo-800">Quick tweak <span className="text-[11px] font-normal text-slate-500">edits the prompt, then press Re-test</span></div>
      <QtWhen text={text} onChange={onChange} disabled={disabled} />
      {issues.length ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
          <b>Runs in the normal engine, not Fast lane:</b>
          {issues.map((x) => <div key={x}>{x}</div>)}
        </div>
      ) : <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-[11px] text-emerald-800">No Fast lane blocker found in these leg settings.</div>}

      {info.legs.map((g, i) => {
        const set = (patch) => onChange(qtSetLeg(text, i, patch));
        const lots = (g.title.match(/(\d+) Lot/i) || [])[1];
        const lockOn = !!g.lkt;
        const costOn = !!g.cx;
        const trailOn = Number(g.trx) > 0 && !g.trCustom;
        return (
          <div key={i} className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-2">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-bold text-indigo-900">Leg {i + 1}</span><span className="flex overflow-hidden rounded border border-slate-300">{['CE', 'PE'].map((t) => (<button type="button" key={t} disabled={disabled} onClick={() => onChange(qtSetType(text, i, t))} className={'px-2 py-0.5 text-[11px] font-bold disabled:opacity-50 ' + ((((g.title.match(/\((CE|PE)\)/i) || [])[1] || '').toUpperCase() === t) ? (t === 'CE' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white') : 'bg-white text-slate-600')}>{t}</button>))}</span>
              <span className="min-w-0 flex-1 truncate text-[10.5px] text-slate-500" title={g.title}>{g.title}</span>
              {info.legs.length > 1 ? <button type="button" disabled={disabled} onClick={() => onChange(qtRemoveLeg(text, i))} className="cursor-pointer text-[11px] font-semibold text-rose-600 hover:underline">Remove</button> : null}
            </div>
            <QtCard title="Strike and lots">
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-700">
                <QtStrike text={text} leg={i} onChange={onChange} disabled={disabled} inp={inp} />
                {lots ? <label className="flex items-center gap-1">Lots<span className="w-16"><QtNum value={lots} disabled={disabled} onCommit={(v) => onChange(qtSetLots(text, i, v))} /></span></label> : null}
              </div>
            </QtCard>
            {!g.ok ? <div className="text-[12px] text-amber-700">Custom risk line. Edit it in the prompt text.</div> : (
              <>
                <QtCard title="Stop loss and target">
                  <div className="grid grid-cols-2 gap-2">
                    {[['Stop loss (0 = none)', 'sl', 'slu'], ['Target (0 = none)', 'tp', 'tpu']].map(([name, k, u]) => (
                      <React.Fragment key={k}>
                        <QtField label={name}><QtNum value={g[k]} allowEmpty disabled={disabled} onCommit={(v) => set({ [k]: v })} /></QtField>
                        <QtField label="Unit"><select className={sel} disabled={disabled || !g[k]} value={g[u]} onChange={(e) => set({ [u]: e.target.value })}><option value="pct">%</option><option value="pts">Pts</option><option value="rs">Rs</option></select></QtField>
                      </React.Fragment>
                    ))}
                  </div>
                </QtCard>
                <QtCard title="Trailing SL" hint={g.trCustom ? 'Custom wording in the prompt. Edit it there.' : (g.sl ? 'Move SL as profit grows' : 'Set a Stop loss first')} on={trailOn} disabled={disabled || !g.sl || g.trCustom} onToggle={(v) => set({ trx: v ? '10' : '', tr_y: v ? '5' : '', tru: 'pct' })}>
                  {trailOn ? (
                    <div className="grid grid-cols-2 gap-2">
                      <QtField label={g.tru === 'pct' ? 'Trail every (%)' : 'Trail every (pts)'}><QtNum value={g.trx} disabled={disabled} onCommit={(v) => set({ trx: v })} /></QtField>
                      <QtField label={g.tru === 'pct' ? 'SL moves (%)' : 'SL moves (pts)'}><QtNum value={g.tr_y} disabled={disabled} onCommit={(v) => set({ tr_y: v })} /></QtField>
                      <QtField label="Unit"><select className={sel} disabled={disabled} value={g.tru === 'pct' ? 'pct' : 'pts'} onChange={(e) => set({ tru: e.target.value })}><option value="pct">%</option><option value="pts">Pts</option></select></QtField>
                    </div>
                  ) : null}
                </QtCard>
                <QtCard title="SL to cost" hint="Move SL to entry once profit reaches the trigger" on={costOn} disabled={disabled || g.cxCustom} onToggle={(v) => set({ cx: v ? '10' : '', cxu: 'pct' }) /* QTPCT_V1 */}>
                  {g.cxCustom ? <div className="text-[11px] text-amber-700">Custom wording in the prompt. Edit it there.</div> : null}
                  {costOn ? (
                    <div className="grid grid-cols-2 gap-2">
                      <QtField label="Trigger">{g.cxu === 'sl' ? <div className="py-1 text-[12px]">SL distance</div> : <QtNum value={g.cx} disabled={disabled} onCommit={(v) => set({ cx: v })} />}</QtField>
                      <QtField label="Unit"><select className={sel} disabled={disabled} value={g.cxu} onChange={(e) => set(e.target.value === 'sl' ? { cxu: 'sl', cx: 'sl' } : { cxu: e.target.value, cx: g.cx === 'sl' ? '20' : g.cx })}><option value="pct">%</option><option value="pts">Pts</option><option value="sl">SL distance</option></select></QtField>
                    </div>
                  ) : null}
                </QtCard>
                <QtCard title="Lock and trail" hint="At profit, lock; then for every + more, move the lock" on={lockOn} disabled={disabled || g.lkCustom} onToggle={(v) => set(v ? { lkt: '15', lkp: '5', lkx: '5', lky: '3', lku: 'pct' } : { lkt: '', lkp: '', lkx: '', lky: '' })}>
                  {g.lkCustom ? <div className="text-[11px] text-amber-700">Custom wording in the prompt. Edit it there.</div> : null}
                  {lockOn ? (
                    <div className="grid grid-cols-2 gap-2">
                      {[['At profit', 'lkt'], ['Lock', 'lkp'], ['Every +', 'lkx'], ['Move lock', 'lky']].map(([name, k]) => (
                        <QtField key={k} label={name}><QtNum value={g[k]} disabled={disabled} onCommit={(v) => set({ [k]: v })} /></QtField>
                      ))}
                      <QtField label="Unit (all 4)"><select className={sel} disabled={disabled} value={g.lku} onChange={(e) => set({ lku: e.target.value })}><option value="pct">%</option><option value="pts">Pts</option></select></QtField>
                    </div>
                  ) : null}
                </QtCard>
                <QtCard title="Re-entry / re-execute (times)">
                  <div className="space-y-1">
                    {[['Re-entry after SL', 're', 'sx', 'sl'], ['Re-execute after SL', 'sx', 're', 'sl'], ['Re-entry after TP', 'te', 'rx', 'tp'], ['Re-execute after TP', 'rx', 'te', 'tp']].map(([name, k, other, need]) => {
                      const v = Number(g[k]) || 0;
                      const go = (n) => set(n === 0 ? { [k]: '0' } : { [k]: String(n), [other]: '0' });
                      return (
                        <div key={k} className="flex items-center gap-2 text-[12px] text-slate-700">
                          <span className="flex-1">{name}</span>
                          <button type="button" className={stepBtn} disabled={disabled || !g[need] || v <= 0} onClick={() => go(v - 1)}>-</button>
                          <span className="w-5 text-center font-bold tabular-nums">{v}</span>
                          <button type="button" className={stepBtn} disabled={disabled || !g[need] || v >= 10} onClick={() => go(v + 1)}>+</button>
                        </div>
                      );
                    })}
                  </div>
                </QtCard>
              </>
            )}
          </div>
        );
      })}

      <button type="button" disabled={disabled} onClick={() => onChange(qtAddLeg(text))} className="w-full cursor-pointer rounded-lg border border-dashed border-indigo-300 py-1.5 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">+ Add Leg {info.legs.length + 1}</button>

      <QtCard title="Overall MTM (Rs)">
        <div className="grid grid-cols-2 gap-2">
          {stop.custom ? <div className="text-[11px] text-amber-700">SL is in % or points. Edit the prompt.</div> : <QtField label="Stop loss"><QtNum value={stop.value} allowEmpty disabled={disabled} onCommit={(v) => onChange(qtSetStop(text, v))} /></QtField>}
          {info.tgt.custom ? <div className="text-[11px] text-amber-700">Target is in % or points. Edit the prompt.</div> : <QtField label="Target"><QtNum value={info.tgt.value} allowEmpty disabled={disabled} onCommit={(v) => onChange(qtSetTarget(text, v))} /></QtField>}
        </div>
      </QtCard>
    </div>
  );
}

/* TWEAKLAB_V2: Tweak lab with grouped matrix, verdict, full screen */
const TW_GROUPS = [
  ['Returns', [['Net P&L', 'net', 'inr', 1], ['Max profit (1 trade)', 'maxProfit', 'inr', 1], ['Max loss (1 trade)', 'maxLoss', 'inr', 1], ['Best day', 'bestDay', 'inr', 1], ['Worst day', 'worstDay', 'inr', 1]]],
  ['Risk', [['Max drawdown', 'maxDD', 'inr', 1], ['Longest DD (days)', 'ddDays', 'int', -1], ['R / MDD', 'rmdd', 'dec', 1], ['Profit factor', 'pf', 'dec', 1]]],
  ['Trade quality', [['Trades', 'trades', 'int', 0], ['Win %', 'winPct', 'pct', 1], ['Day win %', 'dayWin', 'pct', 1], ['Avg win', 'avgWin', 'inr', 1], ['Avg loss', 'avgLoss', 'inr', -1], ['Risk : reward', 'rr', 'rr', 1], ['Expectancy / trade', 'expectancy', 'inr', 1], ['Expectancy ratio', 'expRatio', 'dec', 1]]],
];
function twMetrics(rows) {
  const n = rows.length;
  if (!n) return { trades: 0, net: 0, winPct: null, dayWin: null, pf: null, maxDD: 0, ddDays: 0, rmdd: null, maxProfit: null, maxLoss: null, bestDay: null, worstDay: null, avgWin: null, avgLoss: null, rr: null, expectancy: null, expRatio: null, exits: {} };
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const nets = rows.map((r) => r.net);
  const w = nets.filter((x) => x > 0); const l = nets.filter((x) => x < 0);
  const daily = {};
  rows.forEach((r) => { const d = String(r.d).slice(0, 10); daily[d] = (daily[d] || 0) + r.net; });
  const days = Object.keys(daily).sort(); const dv = days.map((d) => daily[d]);
  let cum = 0; let peak = 0; let dd = 0; let run = 0; let bestRun = 0;
  dv.forEach((v) => { cum += v; if (cum >= peak) { peak = cum; run = 0; } else { run += 1; if (run > bestRun) bestRun = run; } if (cum - peak < dd) dd = cum - peak; });
  const net = sum(nets); const avgWin = w.length ? sum(w) / w.length : 0; const avgLoss = l.length ? -sum(l) / l.length : 0; const exp = net / n;
  const exits = {};
  rows.forEach((r) => { exits[r.rsn] = (exits[r.rsn] || 0) + 1; });
  return { trades: n, net, winPct: (100 * w.length) / n, dayWin: (100 * dv.filter((x) => x > 0).length) / dv.length, pf: l.length ? sum(w) / Math.abs(sum(l)) : null, maxDD: dd, ddDays: bestRun, rmdd: dd ? net / Math.abs(dd) : null, maxProfit: Math.max(...nets), maxLoss: Math.min(...nets), bestDay: Math.max(...dv), worstDay: Math.min(...dv), avgWin, avgLoss, rr: avgLoss ? avgWin / avgLoss : null, expectancy: exp, expRatio: avgLoss ? exp / avgLoss : null, exits };
}
async function twFast(baseline, variant, cfg) {
  const body = JSON.stringify({ baseline, variant, fromDate: cfg.fromDate, toDate: cfg.toDate, dateMode: cfg.dateMode, slippage: cfg.slippage === '' ? 0 : Number(cfg.slippage), weekdays: cfg.weekdays || [], dtes: cfg.dtes || [] });
  const r = await fetch(API + '/bulk/tweak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  if (r.status === 404) throw new Error('Server is not updated for /bulk/tweak (restart the backend after git pull)');
  if (!r.ok) throw new Error('Server could not start the tweak run (' + r.status + ')');
  const job = await r.json();
  if (!job || !job.job_id) throw new Error('Server did not return a job id');
  const began = Date.now();
  let failures = 0;
  for (;;) {
    await sleep(1500);
    if (Date.now() - began > 10 * 60 * 1000) throw new Error('Tweak run timed out');
    let st;
    try {
      const pr = await fetch(API + '/run_strategy_progress/' + job.job_id, { cache: 'no-store' });
      if (pr.status === 404) throw new Error('Tweak job expired');
      st = await pr.json();
      failures = 0;
    } catch (e) {
      if (String((e && e.message) || e).indexOf('expired') >= 0) throw e;
      failures += 1;
      if (failures >= 10) throw new Error('Lost connection to server');
      continue;
    }
    if (st.status === 'done') return st.result;
    if (st.status === 'error') throw new Error(st.error || 'Tweak failed');
  }
}
async function twNormal(prompt, cfg, cancelRef) {
  const prep = await prepareRun(prompt, cfg, cancelRef);
  let data = null;
  await runOne(prep.payload, () => {}, cancelRef, async (d) => { data = d; });
  const res = (data && data.results) || data || {};
  const ledger = findLedger(res, 0) || [];
  const first = ledger[0] || {};
  const pk = PNL_KEYS.find((k) => k in first);
  const dk = Object.keys(first).find((k) => /^date$/i.test(k)) || Object.keys(first).find((k) => /date/i.test(k));
  const rk = Object.keys(first).find((k) => /reason/i.test(k));
  return twMetrics(ledger.map((r) => ({ d: dk ? String(r[dk]) : '', net: num(r[pk]), rsn: rk ? String(r[rk]) : '?' })));
}
function twFmt(kind, v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  if (kind === 'inr') return (v < 0 ? '\u2212' : '') + '\u20B9' + Math.abs(Math.round(v)).toLocaleString('en-IN');
  if (kind === 'int') return String(Math.round(v));
  if (kind === 'pct') return Number(v).toFixed(2) + '%';
  if (kind === 'rr') return '1 : ' + Number(v).toFixed(2);
  return Number(v).toFixed(2);
}
function TweakCompare({ baseText, variantText, cfg, uid, isSubscribed, disabled, signal, onSignalUsed }) {
  const rootRef = useRef(null); /* FULLVIEW_V1 */
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [cur, setCur] = useState(null);
  const [hist, setHist] = useState([]);
  const [baseOv, setBaseOv] = useState(null);
  const [fs, setFs] = useState(false);
  const cancel = useRef(false);
  const baseline = baseOv ? baseOv.text : baseText;
  useEffect(() => {
    if (!fs) return undefined;
    const h = (e) => { if (e.key === 'Escape') setFs(false); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [fs]);
  const chipCls = (v) => (v === null || v === undefined ? 'bg-slate-100 text-slate-500' : v >= 0.3 ? 'bg-emerald-100 text-emerald-800' : v >= 0 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800');
  const go = async () => {
    if (busy) return;
    setBusy(true); setMsg('Running...'); setCur(null);
    try {
      const res = await twFast(baseline, variantText, cfg);
      const sides = res.sides.slice();
      const need = [0, 1].filter((i) => sides[i].engine === 'normal');
      if (need.length) {
        if (!uid) throw new Error('Please log in to use the normal engine.');
        const same = baseline.trim() === variantText.trim();
        if (!window.confirm('Fast lane cannot do ' + (need.length === 2 ? 'both' : 'one') + ' of these exactly (' + need.map((i) => sides[i].reason).join(' / ') + '). Run it in the normal engine? This uses ' + (isSubscribed ? 'no credit (subscribed)' : '1 credit') + '.')) { setMsg('Cancelled. Nothing was run in the normal engine.'); setCur({ b: sides[0], v: sides[1] }); setBusy(false); return; }
        cancel.current = false;
        for (let k = 0; k < need.length; k++) {
          const i = need[k];
          setMsg('Normal engine: ' + (i === 0 ? 'baseline' : 'variant') + '...');
          if (same && k === 1) { sides[i] = { engine: 'normal', reason: sides[i].reason, metrics: sides[need[0]].metrics }; continue; }
          sides[i] = { engine: 'normal', reason: sides[i].reason, metrics: await twNormal(i === 0 ? baseline : variantText, cfg, cancel) };
        }
        // [CREDIT_AFTER_SUCCESS_V1]
        if (!isSubscribed) { const d = await deductUserCredit(uid); if (!d) throw new Error('Could not deduct the credit.'); }
      }
      setCur({ b: sides[0], v: sides[1] });
      setHist((h) => [{ t: new Date().toLocaleTimeString(), text: variantText, engine: sides[1].engine, m: sides[1].metrics }].concat(h).slice(0, 15));
      setMsg('');
    } catch (e) { setMsg('Failed: ' + ((e && e.message) || e)); }
    setBusy(false);
  };
  useEffect(() => { /* FULLVIEW_V1 */
    if (!signal) return;
    if (onSignalUsed) onSignalUsed();
    if (rootRef.current) rootRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    go();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signal]);
  const bm = cur && cur.b.metrics; const vm = cur && cur.v.metrics;
  let better = 0; let worse = 0; let tot = 0;
  if (bm && vm) {
    TW_GROUPS.forEach((g) => g[1].forEach(([, k, , dir]) => {
      const a = bm[k]; const b = vm[k];
      if (!dir || a === null || a === undefined || b === null || b === undefined) return;
      const d = b - a;
      if (Math.abs(d) < 1e-9) return;
      tot += 1;
      if (d * dir > 0) better += 1; else worse += 1;
    }));
  }
  const netD = bm && vm ? vm.net - bm.net : 0;
  return (
    <div ref={rootRef} className={fs ? 'fixed inset-0 z-[10020] overflow-y-auto bg-white p-5' : 'rounded-xl border border-emerald-200 bg-emerald-50/40 p-3'}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-bold text-emerald-800">Tweak lab</span>
        <span className="text-[11px] text-slate-500">Baseline = {baseOv ? 'saved baseline' : 'original prompt'} | Variant = the prompt in the box above</span>
        <div className="ml-auto flex items-center gap-2">
          {baseOv ? <button type="button" onClick={() => setBaseOv(null)} className="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline">Back to original baseline</button> : null}
          <button type="button" onClick={() => setFs((v) => !v)} className="cursor-pointer rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[12px] font-semibold text-slate-700 hover:bg-slate-100">{fs ? 'Close full screen' : 'Full screen'}</button>
          <button type="button" disabled={busy || disabled || !variantText.trim()} onClick={go} className="cursor-pointer rounded-lg bg-emerald-600 px-4 py-1 text-[12px] font-semibold text-white disabled:opacity-40">{busy ? 'Working...' : 'Compare'}</button>
        </div>
      </div>
      {msg ? <div className="mb-2 text-[12px] text-slate-600">{msg}</div> : null}
      {cur ? (
        <div className="mb-2 flex flex-wrap gap-2 text-[11px] font-semibold">
          {[['Baseline', cur.b], ['Variant', cur.v]].map(([nm, s]) => (
            <span key={nm} className={'rounded-full border bg-white px-2 py-0.5 ' + (s.engine === 'fast' ? 'border-emerald-300 text-emerald-700' : 'border-amber-300 text-amber-800')}>{nm}: {s.engine === 'fast' ? '\u26A1 Fast lane' : '\u21A9 Normal engine \u00B7 ' + (s.reason || 'ran in normal engine')}</span>
          ))}
        </div>
      ) : null}
      {bm && vm ? (
        <>
          <div className={'mb-2 rounded-lg border px-3 py-2 text-[13px] font-bold ' + (tot === 0 ? 'border-slate-200 bg-white text-slate-700' : better >= worse ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-rose-300 bg-rose-50 text-rose-800')}>
            {tot === 0 ? 'No difference. \u0394 = 0 on every metric.' : (better >= worse ? '\u25B2 ' : '\u25BC ') + 'Variant is better on ' + better + ' of ' + tot + ' metrics | Net ' + (netD >= 0 ? '+' : '\u2212') + '\u20B9' + Math.abs(Math.round(netD)).toLocaleString('en-IN')}
          </div>
          <table className="min-w-full text-[12px]">
            <thead className="text-left text-slate-500"><tr><th className="py-1 pr-3">Metric</th><th className="py-1 pr-3">Baseline</th><th className="py-1 pr-3">Variant</th><th className="py-1">{'\u0394'}</th></tr></thead>
            <tbody>
              {TW_GROUPS.map(([gn, rows]) => (
                <React.Fragment key={gn}>
                  <tr><td colSpan={4} className="bg-slate-100 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{gn}</td></tr>
                  {rows.map(([lab, k, kind, dir]) => {
                    const a = bm[k]; const b = vm[k];
                    const ok = a !== null && a !== undefined && b !== null && b !== undefined && !Number.isNaN(a) && !Number.isNaN(b);
                    const d = ok ? b - a : null;
                    const zero = ok && Math.abs(d) < 1e-9;
                    const cls = !ok || zero || dir === 0 ? 'text-slate-500' : d * dir > 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold';
                    const pc = ok && !zero && kind === 'inr' && a !== 0 ? ' (' + (d > 0 ? '+' : '') + ((d / Math.abs(a)) * 100).toFixed(1) + '%)' : '';
                    const cell = (v) => (k === 'expRatio' ? <span className={'rounded px-1.5 py-0.5 font-semibold ' + chipCls(v)}>{twFmt(kind, v)}</span> : twFmt(kind, v));
                    return (
                      <tr key={k} className="border-t border-emerald-100">
                        <td className="py-1 pr-3 text-slate-600">{lab}</td>
                        <td className="py-1 pr-3">{cell(a)}</td>
                        <td className="py-1 pr-3">{cell(b)}</td>
                        <td className={'py-1 ' + cls}>{!ok ? '-' : zero ? '0' : (d > 0 ? '+' : '') + (kind === 'inr' ? Math.round(d).toLocaleString('en-IN') : kind === 'int' ? String(Math.round(d)) : d.toFixed(2)) + pc}</td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          <div className="mt-1 text-[11px] text-slate-500">Exit mix (variant): {Object.keys(vm.exits || {}).map((k) => k + ' ' + vm.exits[k]).join(' | ') || '-'}. Drawdown, best / worst day and day win % are on a day basis. R / MDD = Net / Max drawdown.</div>
        </>
      ) : null}
      {hist.length ? (
        <div className="mt-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Tweak history</div>
          {hist.map((h, i) => (
            <div key={i} className="flex items-center gap-2 border-t border-emerald-100 py-1 text-[11px] text-slate-600">
              <span>{h.t}</span><span>{h.engine === 'fast' ? '\u26A1' : '\u21A9'}</span>
              <span>Net {h.m ? twFmt('inr', h.m.net) : '-'} | Trades {h.m ? h.m.trades : '-'} | PF {h.m ? twFmt('dec', h.m.pf) : '-'} | R/MDD {h.m ? twFmt('dec', h.m.rmdd) : '-'}</span>
              <button type="button" onClick={() => { setBaseOv({ text: h.text }); setCur(null); setMsg('Baseline set. Press Compare.'); }} className="ml-auto cursor-pointer font-semibold text-indigo-600 hover:underline">Set as baseline</button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* SAVEWAIT_V1: spinner, running seconds and server step, so the screen never looks stuck */
function SaveWait({ prep }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  const key = Object.keys(prep || {}).map(Number).sort((a, b) => a - b).find((k) => prep[k].pct < 100);
  const c = key === undefined ? null : prep[key];
  return (
    <div className="mt-3 flex items-center gap-2 text-[12px] text-slate-700">
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
      <span>{c ? 'Preparing ' + (key + 1) + ' to ' + (key + c.size) + ' on server: ' + (c.msg || 'working') + ' (' + Math.round(c.pct) + '%)' : 'Saving to portfolio'} · {secs}s</span>
    </div>
  );
}

/* FASTRUNS_V1: rebuild trades + minute MTM on the server for fast-lane rows that were not kept in memory */
async function fetchFastRuns(items, cfg, isCancelled, onProg) { /* SAVEWAIT_V1 */
  const out = {};
  const SIZE = 40; /* FASTPIPE_V1 */
  for (let i = 0; i < items.length; i += SIZE) {
    if (isCancelled()) break;
    const part = items.slice(i, i + SIZE);
    const body = JSON.stringify({ portfolio: true, rebuildOnly: true, weekdays: cfg.weekdays || [], dtes: cfg.dtes || [], prompts: part.map((s) => ({ no: s.no, raw: canonRaw(s.raw) })), fromDate: cfg.fromDate, toDate: cfg.toDate, dateMode: cfg.dateMode, slippage: cfg.slippage === '' ? 0 : Number(cfg.slippage) });
    const start = await fetch(API + '/bulk_fast_async', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!start.ok) throw new Error('Server could not start the rebuild (' + start.status + ')');
    const job = await start.json();
    if (!job || !job.job_id) throw new Error('Server did not return a job id');
    const began = Date.now();
    let failures = 0;
    let st = null;
    for (;;) {
      if (isCancelled()) return out;
      await sleep(1500);
      if (Date.now() - began > 15 * 60 * 1000) throw new Error('Rebuild timed out');
      try {
        const r = await fetch(API + '/run_strategy_progress/' + job.job_id, { cache: 'no-store' });
        if (r.status === 404) throw new Error('Rebuild job expired');
        st = await r.json();
        failures = 0;
      } catch (e) {
        if (String((e && e.message) || e).indexOf('expired') >= 0) throw e;
        failures += 1;
        if (failures >= 10) throw new Error('Lost connection to server');
        continue;
      }
      if (onProg) onProg(Number(st.percent) || 0, st.message || '');
      if (st.status === 'done' || st.status === 'error') break;
    }
    if (st.status === 'error') throw new Error(st.error || 'Rebuild failed');
    ((st.result && st.result.results) || []).forEach((x) => {
      if (x && x.run && x.run.summary && x.run.payload) out[x.no] = { cur: { summary: x.run.summary, payload: x.run.payload }, name: x.run.name || ('fast #' + x.no) };
    });
  }
  return out;
}
/* ---------- file reading: txt, md, csv, json, docx, log ---------- */
function decodeBytes(buf) {
  const u = new Uint8Array(buf);
  if (u.length >= 2 && u[0] === 0xff && u[1] === 0xfe) return new TextDecoder('utf-16le').decode(u.subarray(2));
  if (u.length >= 2 && u[0] === 0xfe && u[1] === 0xff) return new TextDecoder('utf-16be').decode(u.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u).replace(/^\uFEFF/, '');
  } catch (e) {
    return new TextDecoder('windows-1252').decode(u);
  }
}

function xmlToText(xml) {
  return xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

async function readDocx(buf) {
  const u = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u.length - 22; i >= Math.max(0, u.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a valid .docx file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const elen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nlen));
    if (name === 'word/document.xml') {
      const ln = dv.getUint16(lho + 26, true);
      const le = dv.getUint16(lho + 28, true);
      const start = lho + 30 + ln + le;
      const data = u.subarray(start, start + csize);
      let xml;
      if (method === 0) xml = new TextDecoder().decode(data);
      else {
        const ds = new DecompressionStream('deflate-raw');
        const w = ds.writable.getWriter();
        w.write(data);
        w.close();
        xml = new TextDecoder().decode(await new Response(ds.readable).arrayBuffer());
      }
      return xmlToText(xml);
    }
    p += 46 + nlen + elen + clen;
  }
  throw new Error('word/document.xml not found');
}

function collectStrings(v, out, depth) {
  if (depth > 6) return;
  if (typeof v === 'string') { if (/Entry Rule:/i.test(v)) out.push(v); }
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out, depth + 1));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => collectStrings(x, out, depth + 1));
}

function jsonToText(text) {
  const out = [];
  collectStrings(JSON.parse(text), out, 0);
  return out.length ? out.join('\n\n') : text;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function csvToText(text) {
  const out = [];
  parseCsv(text).forEach((r) => r.forEach((c) => { if (/Entry Rule:/i.test(c)) out.push(c); }));
  return out.length ? out.join('\n\n') : text;
}

async function readAnyFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (['doc', 'xls', 'xlsx', 'pdf'].indexOf(ext) >= 0) throw new Error('.' + ext + ' is not supported. Save it as .docx, .txt or .csv');
  const buf = await file.arrayBuffer();
  if (ext === 'docx') return readDocx(buf);
  const text = decodeBytes(buf);
  if (ext === 'json') { try { return jsonToText(text); } catch (e) { return text; } }
  if (ext === 'csv') return csvToText(text);
  return text;
}

/* ---------- small helpers ---------- */
const inr = (v) => (v === null || v === undefined || v === '' ? '-' : Number(v).toLocaleString('en-IN'));
const pnlColor = (v) => (v > 0 ? 'text-emerald-700' : v < 0 ? 'text-rose-700' : 'text-slate-600');
const q = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
const fmtEta = (sec) => (sec === null || sec === undefined ? '-' : sec >= 3600 ? Math.floor(sec / 3600) + 'h ' + Math.round((sec % 3600) / 60) + 'm' : sec >= 60 ? Math.round(sec / 60) + ' min' : sec + ' s');

const loadSettings = () => {
  try {
    const j = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return j && typeof j === 'object' ? j : {};
  } catch (e) {
    return {};
  }
};

const statusOf = (s, r) => {
  const st = r && r.status;
  if (!st) return 'Ready';
  if (st === 'queued') return 'Queued';
  if (st === 'running') return 'Running';
  if (st === 'done') return r.noTrades ? 'No trades' : 'Done';
  if (st === 'error') return 'Failed';
  if (st === 'stopped') return 'Stopped';
  if (st === 'edited') return 'Edited';
  return st;
};
const GROUPS = { ready: ['Ready', 'Edited'], active: ['Queued', 'Running'], done: ['Done', 'No trades'], failed: ['Failed', 'Stopped'] };
const BADGE = {
  Ready: 'bg-slate-50 text-slate-600 border-slate-200',
  Queued: 'bg-sky-50 text-sky-700 border-sky-200',
  Running: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Done: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Failed: 'bg-rose-50 text-rose-700 border-rose-200',
  Stopped: 'bg-slate-100 text-slate-600 border-slate-300',
  Edited: 'bg-violet-50 text-violet-700 border-violet-200',
  'No trades': 'bg-amber-50 text-amber-800 border-amber-200',
};

// before a run: quick preview from the text. after a run (or "Check AI reading"): what the AI really read
const fieldsOf = (s, r) => {
  const ai = r && r.ai;
  if (ai) return { entry: ai.entry || s.entry || '-', exit: ai.exit || s.exit || '-', legTimes: ai.legTimes || [], legsTxt: ai.legs.join(' + '), legCount: ai.legs.length, mtmSL: ai.mtmSL ? Number(ai.mtmSL) : 0, ticker: ai.ticker || '?', period: ai.from ? (ai.from === ai.to ? ai.from : ai.from + ' to ' + ai.to) : '-' };
  return { entry: s.entry || '-', exit: s.exit || '-', legTimes: [], legsTxt: s.legs.map((l) => l.label).join(' + '), legCount: s.legs.length, mtmSL: s.mtmSL || 0, ticker: s.ticker || '?', period: s.pFrom ? (s.pFrom === s.pTo ? s.pFrom : s.pFrom + ' to ' + s.pTo) : 'from settings' };
};

const sortVal = (s, r, key) => {
  const x = (r && r.res) || {};
  const f = fieldsOf(s, r);
  if (key === 'no') return s.no;
  if (key === 'entry') return f.entry;
  if (key === 'exit') return f.exit;
  if (key === 'legs') return f.legCount;
  if (key === 'mtmSL') return f.mtmSL;
  if (key === 'ticker') return f.ticker;
  if (key === 'period') return f.period;
  if (key === 'status') return statusOf(s, r);
  const v = x[key];
  return v === null || v === undefined ? -Infinity : v;
};
const isOk = (s) => !!s.raw && s.raw.length > 10;
const idxOfRow = (s, r) => { const t = fieldsOf(s, r).ticker; return t && t !== '-' && t !== '?' ? t : 'Unknown'; };

const COLS = [
  ['no', '#'], ['ticker', 'Index'], ['period', 'Date'], ['entry', 'Entry'], ['exit', 'Exit'], ['legs', 'Legs'], ['mtmSL', 'MTM SL'],
  ['trades', 'Trades'], ['pnl', 'P&L'], ['afterCharges', 'After charges'],
  ['tradeWin', 'Trade win %'], ['dayWin', 'Day win %'], ['maxDD', 'Max DD'], ['expDay', 'Expect/day'], ['expRatio', 'Exp. ratio'], ['rmdd', 'R/MDD'], ['pf', 'PF (days)'], ['status', 'Status'],
];

const fieldCls = 'border border-slate-300 rounded-lg px-2.5 py-1.5 text-[12px] bg-white text-slate-800 outline-none focus:border-indigo-400 disabled:opacity-60 disabled:bg-slate-50';
const btnCls = 'px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const btnPrimary = 'px-3.5 py-1.5 text-[12px] font-semibold rounded-lg text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const btnDanger = 'px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-rose-300 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

const Section = ({ n, title, sub, right, children }) => (
  <section className="rounded-xl border border-slate-200 bg-white">
    <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5">
      <span className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ background: NAVY }}>{n}</span>
      <div><h3 className="text-[13px] font-semibold" style={{ color: NAVY }}>{title}</h3>{sub ? <div className="text-[11px] font-normal text-slate-500">{sub}</div> : null}</div>
      <div className="ml-auto flex items-center gap-2">{right}</div>
    </div>
    <div className="p-4">{children}</div>
  </section>
);
const TimeChip = ({ v, kind }) => {
  if (!v || v === '-') return <span className="inline-block rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600" title="Time not found in the prompt or in the AI reading">not found</span>;
  const cls = kind === 'entry' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800';
  return <span className="inline-flex flex-wrap gap-1">{String(v).split(' / ').map((p, i) => <span key={i} className={'inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-bold tabular-nums ' + cls}>{p}</span>)}</span>;
};
const Tile = ({ label, value, tone, hint }) => {
  const c = tone === 'bad' ? 'border-rose-200 bg-rose-50 text-rose-700' : tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-800' : tone === 'good' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-800';
  return (
    <div className={'rounded-lg border px-3 py-2 ' + c} title={hint || ''}>
      <div className="text-[10px] font-semibold uppercase tracking-wider opacity-70">{label}</div>
      <div className="mt-0.5 text-[16px] font-bold">{value}</div>
      {hint ? <div className="mt-0.5 text-[10px] opacity-80">{hint}</div> : null}
    </div>
  );
};
const Lbl = ({ children }) => <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{children}</div>;
const Stat = ({ label, value, cls }) => (
  <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2">
    <div className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
    <div className={'mt-0.5 truncate text-[15px] font-semibold ' + (cls || 'text-slate-800')}>{value}</div>
  </div>
);

/* FULLVIEW_V1: grouped full matrix, with Before -> After after an edit and re-test */
const FM_GROUPS = [
  ['Returns', [['P&L', 'pnl', 'inr', 1], ['After charges', 'afterCharges', 'inr', 1], ['Expectancy / day', 'expDay', 'inr', 1], ['Avg win day', 'avgWinD', 'inr', 1], ['Avg loss day', 'avgLossD', 'inr', 1]]],
  ['Risk', [['Max DD', 'maxDD', 'inr', 1], ['Worst day', 'worstDay', 'inr', 1], ['Longest DD (days)', 'ddDays', 'num', -1], ['R / MDD', 'rmdd', 'num', 1]]],
  ['Trade quality', [['Trades', 'trades', 'num', 0], ['Trade win %', 'tradeWin', 'num', 1], ['Day win %', 'dayWin', 'num', 1], ['Profit factor (days)', 'pf', 'num', 1], ['Expectancy ratio', 'expRatio', 'num', 1]]],
];
function FullMatrix({ res, before, stale }) {
  const has = (v) => v !== undefined && v !== null && v !== '';
  const show = (kind, v) => (!has(v) ? '-' : kind === 'inr' ? inr(v) : String(Math.round(Number(v) * 100) / 100));
  return (
    <div className={'space-y-2 ' + (stale ? 'opacity-60' : '')}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-bold text-slate-800">Full matrix</div>
        {stale ? <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Old result (before your edit). Press Re-test.</span> : null}
        {before ? <span className="text-[11px] text-slate-500">Small line = value before your edit</span> : null}
      </div>
      <div className="grid gap-3 xl:grid-cols-3">
        {FM_GROUPS.map(([title, list]) => (
          <div key={title} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="mb-1 text-[12px] font-bold text-slate-700">{title}</div>
            {list.map(([label, k, kind, dir]) => {
              const v = res[k];
              const old = before ? before[k] : undefined;
              const d = has(v) && has(old) ? Number(v) - Number(old) : 0;
              const tone = kind === 'inr' && has(v) ? pnlColor(v) : 'text-slate-800';
              return (
                <div key={k} className="flex items-start justify-between gap-2 border-t border-slate-100 py-1.5">
                  <span className="text-[12px] text-slate-500">{label}</span>
                  <span className="text-right">
                    <span className={'block text-[14px] font-bold tabular-nums ' + tone}>{show(kind, v)}</span>
                    {before ? <span className={'block text-[11px] tabular-nums ' + (!d || !dir ? 'text-slate-400' : d * dir > 0 ? 'text-emerald-700' : 'text-rose-700')}>{'before ' + show(kind, old)}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ENGINE_FILTER_V1: which engine ran a row, and a small .xlsx writer (no extra package) */
const engineOf = (r) => (r && (r.status === 'done' || r.status === 'error') ? (r.fast ? 'fast' : 'normal') : '');
const XL_CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const xlCrc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i += 1) c = XL_CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const xlHead = (spec) => { const out = []; spec.forEach(([size, v]) => { for (let i = 0; i < size; i += 1) out.push((v >>> (8 * i)) & 255); }); return new Uint8Array(out); };
function xlZip(files) {
  const enc = new TextEncoder();
  const parts = []; const central = []; let off = 0; let cdSize = 0;
  files.forEach(([name, text]) => {
    const n = enc.encode(name); const d = enc.encode(text);
    const com = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 33], [4, xlCrc(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
    const lh = xlHead([[4, 0x04034b50], ...com]);
    const ch = xlHead([[4, 0x02014b50], [2, 20], ...com, [2, 0], [2, 0], [2, 0], [4, 0], [4, off]]);
    parts.push(lh, n, d); central.push(ch, n);
    off += lh.length + n.length + d.length; cdSize += ch.length + n.length;
  });
  const end = xlHead([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, cdSize], [4, off], [2, 0]]);
  return [...parts, ...central, end];
}
const xlEsc = (v) => String(v).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xlCol = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));
function xlsxParts(sheetName, head, data, widths) {
  const cell = (v, c, r, style) => {
    if (v === null || v === undefined || v === '') return '';
    const at = ' r="' + xlCol(c) + r + '"' + (style ? ' s="1"' : '');
    if (typeof v === 'number' && Number.isFinite(v)) return '<c' + at + '><v>' + v + '</v></c>';
    return '<c' + at + ' t="inlineStr"><is><t xml:space="preserve">' + xlEsc(String(v).slice(0, 32000)) + '</t></is></c>';
  };
  const rowsXml = [head, ...data].map((row, i) => '<row r="' + (i + 1) + '">' + row.map((v, c) => cell(v, c, i + 1, i === 0)).join('') + '</row>').join('');
  const top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  return xlZip([
    ['[Content_Types].xml', top + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' + type + 'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + type + 'worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="' + type + 'styles+xml"/></Types>'],
    ['_rels/.rels', top + '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', top + '<workbook ' + ns + ' xmlns:r="' + rel + '"><sheets><sheet name="' + xlEsc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', top + '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', top + '<styleSheet ' + ns + '><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml', top + '<worksheet ' + ns + '><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' + rowsXml + '</sheetData></worksheet>'],
  ]);
}

export default function BulkStrategyRunner({ user, isSubscribed, userCredits }) {
  const init = useRef(loadSettings()).current;
  const uid = user && user.uid;

  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [ml, setMl] = useState({ open: false, tab: 'my', loading: false, list: [], sel: new Set(), err: '' }); /* PATCH_MYLIB_V1 */
  const [mySv, setMySv] = useState({ busy: false, msg: '' });
  const [saveAsk, setSaveAsk] = useState(false); /* [MULTIDEL_BULKLIB_V1] save as: single strategies or portfolio */
  const [bulkFolder, setBulkFolder] = useState(''); /* [BULKFOLDER_V2] */
  const [bulkFolders, setBulkFolders] = useState([]);
  const [mlFolder, setMlFolder] = useState(null); /* [BULKPICK_FOLDERS_V4] open folder in the picker */
  const openSaveAsk = () => {
    setBulkFolder('Bulk ' + new Date().toISOString().slice(0, 10) + ' (' + parsed.length + ')');
    setSaveAsk(true);
    if (uid) getBulkStrategies(uid).then((arr) => setBulkFolders(Array.from(new Set(arr.map((s) => s.folder).filter(Boolean))).sort())).catch(() => {});
  };
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState([]);
  const [rows, setRows] = useState({});
  const [running, setRunning] = useState(false);
  const [prog, setProg] = useState({ total: 0, finished: 0 }); const [fastP, setFastP] = useState(null); /* FASTPROG_V1 */
  const [sel, setSel] = useState(() => new Set());
  const [sort, setSort] = useState({ key: 'no', dir: 1 });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [statusF, setStatusF] = useState('all');
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState('all');
  const [indexF, setIndexF] = useState('all');
  const [resultF, setResultF] = useState('all');
  const [engineF, setEngineF] = useState('all'); // ENGINE_FILTER_V1
  const [scopeIndex, setScopeIndex] = useState('');
  const [startNo, setStartNo] = useState(1);
  const [count, setCount] = useState(10);
  const [fromDate, setFromDate] = useState(init.fromDate || '2026-11-01');
  const [toDate, setToDate] = useState(init.toDate || '2026-11-27');
  const [dateMode, setDateMode] = useState(init.dateMode || 'prompt');
  const [timeframe, setTimeframe] = useState(init.timeframe || 'auto'); /* PATCH_TF_AUTO_V2 */
  const [conc, setConc] = useState(init.conc || 2);
  const [fastMode, setFastMode] = useState(true); // BULK_FAST_UI_V1 / FAST_AUTO_V1: Auto = exact-time strategies run in Fast lane, the rest in the normal engine
  const [fastChk, setFastChk] = useState({}); // FAST_CHECK_UI_V1: which prompts Fast lane can run (parse only, no data)
  useEffect(() => { // FAST_CHECK_UI_V1
    if (!fastMode || !parsed.length) return undefined;
    const ctl = { dead: false };
    const t = setTimeout(async () => {
      try {
        const r = await fetch(API + '/bulk_fast_check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompts: parsed.map((s) => ({ no: s.no, raw: s.raw })) }) });
        if (!r.ok) return;
        const j = await r.json();
        if (ctl.dead) return;
        const m = {};
        ((j && j.results) || []).forEach((x) => { m[x.no] = { fast: !!x.fast, reason: x.reason || '' }; });
        setFastChk(m);
      } catch (e) { /* pre-check is optional */ }
    }, 600);
    return () => { ctl.dead = true; clearTimeout(t); };
  }, [parsed, fastMode]);
  const [slippage, setSlippage] = useState(init.slippage || '');
  const [weekdays, setWeekdays] = useState(Array.isArray(init.weekdays) ? init.weekdays : []);
  const [dtes, setDtes] = useState(Array.isArray(init.dtes) ? init.dtes : []);
  const [saveP, setSaveP] = useState(false);
  const [saveMode, setSaveMode] = useState('all');
  /* PATCH_SAVEPF_V1: save to portfolio after the run */
  const keepRef = useRef({}); const cfgRef = useRef(null); /* FASTRUNS_V1 */
  const svRef = useRef({ cancel: false });
  const [sv, setSv] = useState({ open: false, step: 'setup', src: 'profit', topN: 50, folder: '', newName: '', done: 0, total: 0, ok: 0, fail: [], used: null, err: '', cancelled: false, savedTo: '' });
  const [folders, setFolders] = useState([]);
  const [folderSel, setFolderSel] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [notice, setNotice] = useState(null);
  const [pillOff, setPillOff] = useState(0); /* PATCH_BULKPILL_V1 */
  const [detailNo, setDetailNo] = useState(null);
  const [prevRes, setPrevRes] = useState(null); /* FULLVIEW_V1 */
  const [cmpSig, setCmpSig] = useState(0); /* FULLVIEW_V1 */
  const [draft, setDraft] = useState('');
  const [checkBusy, setCheckBusy] = useState(false);
  const cancelRef = useRef(false);
  const lastPct = useRef({});
  const startedAt = useRef(0);
  const wakeRef = useRef(null);

  const flash = (type, msg) => setNotice({ type, msg });
  const setRow = (no, patch) => setRows((p) => ({ ...p, [no]: { ...(p[no] || {}), ...patch } }));
  /* PATCH_BULKFOLDER_V1: remember which folders each row was saved to */
  const markSaved = (no, fid) => setRows((p) => { const o = p[no] || {}; const a = o.savedIn || []; const f = fid || ''; return { ...p, [no]: { ...o, saved: true, saveErr: '', savedIn: a.includes(f) ? a : a.concat([f]) } }; });

  // [bulk v6] Portfolio -> Bulk Check: strategies sent from a Portfolio folder
  const loadRef = useRef(null);
  loadRef.current = (d) => {
    const items = (d && d.items) || [];
    if (!items.length) return;
    if (running) { setOpen(true); setFull(true); /* FULLOPEN_V1 */ flash('err', 'A run is in progress. Wait or press Stop, then send again.'); return; }
    if (parsed.length > 0 && !window.confirm('Bulk Check already has ' + parsed.length + ' strategies. Replace them with ' + items.length + ' from "' + (d.label || 'Portfolio') + '"?')) return;
    const tmin = (s) => { let best = 9999; const re = /(\d{1,2}):(\d{2})/g; let m; while ((m = re.exec(String(s || ''))) !== null) { const v = Number(m[1]) * 60 + Number(m[2]); if (v < best) best = v; } return best; };
    const tfirst = (s) => { const m = /(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : 9999; };
    const keyed = items.map((it, k) => { const t0 = String(it.text || '').trim(); const b0 = parseStrategies(t0)[0]; let t = tmin(b0 && b0.entry); if (t === 9999) t = tfirst(t0); return { it, k, t }; });
    keyed.sort((a, b) => (a.t - b.t) || ((a.it.at || 0) - (b.it.at || 0)) || (a.k - b.k));
    const list = keyed.map((x) => x.it).slice(0, MAX_STRATEGIES).map((it, i) => {
      const txt = String(it.text || '').trim();
      const base = parseStrategies(txt)[0] || { entry: '', exit: '', mtmSL: 0, mtmTP: 0, slip: null, legs: [], warn: [], name: '' };
      const per = extractPeriod(txt) || {};
      return { ...base, no: i + 1, raw: txt, ticker: detectIndex(txt), pFrom: per.from || '', pTo: per.to || '' };
    });
    setText(list.map((s) => s.raw).join('\n\n'));
    setParsed(list);
    setRows({}); setSel(new Set()); setPage(0); setStatusF('all'); setIndexF('all'); setEngineF('all'); setSearch(''); setScope('all'); setDetailNo(null);
    const froms = list.map((s) => s.pFrom).filter(Boolean).sort();
    const tos = list.map((s) => s.pTo).filter(Boolean).sort();
    if (froms.length) setFromDate(froms[0]);
    if (tos.length) setToDate(tos[tos.length - 1]);
    setDateMode('settings');
    setOpen(true); setFull(true);
    flash('ok', 'Loaded ' + list.length + ' strateg' + (list.length === 1 ? 'y' : 'ies') + ' from "' + (d.label || 'Portfolio') + '". Now set the From / To dates in step 2 (they apply to every strategy), then press Run.' + (d.skipped ? ' ' + d.skipped + ' had no saved prompt and were skipped.' : ''));
  };
  useEffect(() => {
    const h = (e) => { if (loadRef.current) loadRef.current(e.detail); };
    window.addEventListener('algosay-bulk-load', h);
    return () => window.removeEventListener('algosay-bulk-load', h);
  }, []);

  /* PATCH_MYLIB_V1: pick strategies from My strategies / Default templates, and save the whole Bulk list into My strategies */
  const mlName = (s) => (s && (s.name || (s.data && (s.data.name || s.data.strategyName)))) || 'Untitled strategy';
  const mlPrompt = (s) => String((s && (s.prompt || (s.data && s.data.aiPrompt) || s.text)) || '').trim();
  const mlKey = (s, i) => String(s && s.id !== undefined && s.id !== null ? s.id : 'i' + i);
  const mlOpen = async (tab) => {
    setMl({ open: true, tab, loading: tab !== 'default', list: tab === 'default' ? DEFAULT_STRATEGIES : [], sel: new Set(), err: '' });
    setMlFolder(null);
    if (tab === 'default') return;
    if (!uid) { setMl((p) => ({ ...p, loading: false, err: 'Please log in to see My strategies.' })); return; }
    try {
      const arr = tab === 'bulk' ? await getBulkStrategies(uid) : await getUserStrategies(uid);
      setMl((p) => (p.tab === tab ? { ...p, loading: false, list: arr } : p));
    } catch (e) { setMl((p) => ({ ...p, loading: false, err: (e && e.message) || 'Could not load My strategies' })); }
  };
  const mlApply = (mode) => {
    if (running) { flash('err', 'A run is in progress. Wait or press Stop first.'); return; }
    let texts = ml.list.filter((s, i) => ml.sel.has(mlKey(s, i))).map(mlPrompt).filter(Boolean);
    /* PATCH_MLSORT_V1: picked strategies are loaded in ENTRY-TIME order (earliest first) */
    {
      const tmin = (s) => { let best = 9999; const re = /(\d{1,2}):(\d{2})/g; let m; while ((m = re.exec(String(s || ''))) !== null) { const v = Number(m[1]) * 60 + Number(m[2]); if (v < best) best = v; } return best; };
      const tfirst = (s) => { const m = /(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : 9999; };
      const tentry = (s) => { const m = /entry[^\n\d]{0,40}(\d{1,2}):(\d{2})/i.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : 9999; };
      const kd = texts.map((tx, k) => { const b0 = parseStrategies(tx)[0]; let t = tmin(b0 && b0.entry); if (t === 9999) t = tentry(tx); if (t === 9999) t = tfirst(tx); return { tx, k, t }; });
      kd.sort((a, b) => (a.t - b.t) || (a.k - b.k));
      texts = kd.map((x) => x.tx);
    }
    if (!texts.length) { flash('err', 'Tick at least one strategy that has a saved prompt.'); return; }
    if (mode === 'replace' && parsed.length > 0 && !window.confirm('Replace the ' + parsed.length + ' strategies in Bulk Check with the ' + texts.length + ' selected ones?')) return;
    const keep = mode === 'add' ? parsed : [];
    const maxNo = keep.reduce((m, q) => Math.max(m, q.no || 0), 0);
    const mk = (txt, no) => {
      const b0 = parseStrategies(txt)[0] || { entry: '', exit: '', mtmSL: 0, mtmTP: 0, slip: null, legs: [], warn: [], name: '' };
      const per = extractPeriod(txt) || {};
      return { ...b0, no, raw: txt, ticker: detectIndex(txt), pFrom: per.from || '', pTo: per.to || '' };
    };
    const added = texts.map((t, k) => mk(t, maxNo + k + 1));
    const next = keep.concat(added).slice(0, MAX_STRATEGIES);
    setParsed(next);
    setText(next.map((q) => q.raw).join('\n\n'));
    if (mode !== 'add') { setRows({}); setSel(new Set()); setDetailNo(null); }
    setPage(0);
    setMl((p) => ({ ...p, open: false }));
    flash('ok', (mode === 'add' ? 'Added ' : 'Loaded ') + added.length + ' strateg' + (added.length === 1 ? 'y' : 'ies') + '. Total in the list: ' + next.length + '. Check the From / To dates in step 2, then press Run.');
  };
  const saveAllMy = async () => {
    if (running || mySv.busy) return;
    if (!uid) { flash('err', 'Please log in to save to My strategies.'); return; }
    const list = parsed.filter((q) => String(q.raw || '').trim());
    if (!list.length) { flash('err', 'There are no strategies in the list to save.'); return; }
    if (!window.confirm('Save ' + list.length + ' strateg' + (list.length === 1 ? 'y' : 'ies') + ' from this list into Bulk strategies (kept separate from My strategies)?\nStrategies already saved with the same prompt are skipped.')) return;
    const fName = (bulkFolder || '').trim().slice(0, 50) || ('Bulk ' + new Date().toISOString().slice(0, 10));
    setMySv({ busy: true, msg: '0 / ' + list.length });
    let ok = 0; let fail = 0; let dup = 0;
    try {
      const have = new Set();
      (await getBulkStrategies(uid)).forEach((q) => { if ((q.folder || '') !== fName) return; const p = mlPrompt(q); if (p) have.add(p); });
      const todo = [];
      list.forEach((q) => { const p = String(q.raw).trim(); if (have.has(p)) { dup += 1; return; } have.add(p); todo.push(q); });
      for (let i = 0; i < todo.length; i += 10) {
        const chunk = todo.slice(i, i + 10);
        const rs = await Promise.all(chunk.map((q) => {
          const nm = ((q.name && String(q.name).trim()) || ('Bulk ' + (q.ticker || '') + ' ' + (q.entry || '') + '-' + (q.exit || '') + ' #' + q.no)).slice(0, 60);
          return saveBulkStrategy(uid, nm, { aiPrompt: String(q.raw).trim(), aiExplanation: '', source: 'bulk_check' }, fName);
        }));
        rs.forEach((r) => { if (r && r.success) ok += 1; else fail += 1; });
        setMySv({ busy: true, msg: (ok + fail + dup) + ' / ' + list.length });
      }
    } catch (e) {
      flash('err', 'Save stopped: ' + ((e && e.message) || e));
      setMySv({ busy: false, msg: '' });
      return;
    }
    setMySv({ busy: false, msg: '' });
    flash(fail ? 'err' : 'ok', ok + ' saved to Bulk strategies folder "' + fName + '"' + (dup ? ', ' + dup + ' already there (skipped)' : '') + (fail ? ', ' + fail + ' failed' : '') + '. Open My strategies > Bulk strategies tab to see them.');
  };

  // remember the run settings
  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ dateMode, fromDate, toDate, timeframe, conc, slippage, weekdays, dtes })); } catch (e) { /* ignore */ }
  }, [dateMode, fromDate, toDate, timeframe, conc, slippage, weekdays, dtes]);

  // lock the page behind the panel
  useEffect(() => {
    if (!open) return undefined;
    const b = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; };
  }, [open]);

  // Esc: close the editor first, then leave full screen
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => {
      if (e.key !== 'Escape') return;
      if (detailNo !== null) setDetailNo(null);
      else if (full) setFull(false);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, full, detailNo]);

  // warn before the tab is closed while a run is going
  useEffect(() => {
    if (!running) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [running]);

  // portfolio folders for the "save to" list
  useEffect(() => {
    if (!open || !uid) return undefined;
    let dead = false;
    (async () => {
      try {
        const fs = await getDocs(collection(db, 'users', uid, 'portfolio_folders'));
        const fa = [];
        fs.forEach((x) => fa.push({ id: x.id, ...x.data() }));
        fa.sort((a, b) => String(a.name).localeCompare(String(b.name)));
        if (!dead) setFolders(fa);
      } catch (e) { /* folders are optional */ }
    })();
    return () => { dead = true; };
  }, [open, uid]);

  // editor opens with the saved prompt of the clicked strategy
  useEffect(() => {
    const s = parsed.find((x) => x.no === detailNo);
    setDraft(s ? s.raw : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailNo]);

  const detected = useMemo(() => parseStrategies(text).length, [text]);

  const stats = useMemo(() => {
    const c = { done: 0, error: 0, active: 0, stopped: 0, bestNo: null, bestPnl: -Infinity, worstNo: null, worstPnl: Infinity };
    parsed.forEach((s) => {
      const r = rows[s.no];
      if (!r || !r.status) return;
      if (r.status === 'done') {
        c.done += 1;
        const p = r.res && r.res.pnl;
        if (typeof p === 'number') {
          if (p > c.bestPnl) { c.bestPnl = p; c.bestNo = s.no; }
          if (p < c.worstPnl) { c.worstPnl = p; c.worstNo = s.no; }
        }
      } else if (r.status === 'error') c.error += 1;
      else if (r.status === 'queued' || r.status === 'running') c.active += 1;
      else if (r.status === 'stopped') c.stopped += 1;
    });
    return c;
  }, [parsed, rows]);

  const indexStats = useMemo(() => {
    const m = {};
    parsed.forEach((s) => {
      const r = rows[s.no];
      const k = idxOfRow(s, r);
      const o = m[k] || (m[k] = { name: k, n: 0, done: 0, failed: 0, pnl: 0 });
      o.n += 1;
      if (r && r.status === 'done') { o.done += 1; o.pnl += (r.res && r.res.pnl) || 0; }
      else if (r && r.status === 'error') o.failed += 1;
    });
    return Object.values(m).sort((a, b) => b.n - a.n);
  }, [parsed, rows]);

  const scopeList = useMemo(() => {
    const st = (s) => (rows[s.no] || {}).status;
    let l;
    if (scope === 'selected') l = parsed.filter((s) => sel.has(s.no));
    else if (scope === 'index') l = parsed.filter((s) => idxOfRow(s, rows[s.no]) === scopeIndex);
    else if (scope === 'range') l = parsed.filter((s) => s.no >= startNo).slice(0, Math.max(1, count));
    else if (scope === 'pending') l = parsed.filter((s) => !st(s) || st(s) === 'stopped' || st(s) === 'edited');
    else if (scope === 'failed') l = parsed.filter((s) => st(s) === 'error' || st(s) === 'stopped');
    else l = parsed;
    return l.filter(isOk);
  }, [parsed, rows, sel, scope, startNo, count, scopeIndex]);

  const view = useMemo(() => {
    const qq = search.trim().toLowerCase();
    const list = parsed.filter((s) => {
      const r = rows[s.no];
      const lab = statusOf(s, r);
      if (statusF !== 'all' && (GROUPS[statusF] || []).indexOf(lab) < 0) return false;
      if (indexF !== 'all' && idxOfRow(s, r) !== indexF) return false;
      if (engineF !== 'all' && engineOf(r) !== engineF) return false; // ENGINE_FILTER_V1
      if (resultF !== 'all') {
        const rr = r || {};
        if (rr.status !== 'done') return false;
        if (resultF === 'notrades') { if (!rr.noTrades) return false; }
        else {
          if (rr.noTrades || !rr.res) return false;
          if (resultF === 'profit' && !(rr.res.pnl > 0)) return false;
          if (resultF === 'loss' && !(rr.res.pnl < 0)) return false;
        }
      }
      if (qq && (String(s.no) + ' ' + fieldsOf(s, r).legsTxt).toLowerCase().indexOf(qq) < 0) return false;
      return true;
    });
    return list.sort((a, b) => {
      const x = sortVal(a, rows[a.no], sort.key);
      const y = sortVal(b, rows[b.no], sort.key);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [parsed, rows, statusF, search, sort, indexF, resultF, engineF]);

  const pages = Math.max(1, Math.ceil(view.length / pageSize));
  const pg = Math.min(page, pages - 1);
  const pageRows = view.slice(pg * pageSize, (pg + 1) * pageSize);
  const allSelected = view.length > 0 && view.every((s) => sel.has(s.no));

  const detail = detailNo !== null ? parsed.find((s) => s.no === detailNo) || null : null;
  const detailRow = detail ? rows[detail.no] || {} : {};
  const dIdx = detail ? view.findIndex((s) => s.no === detail.no) : -1;
  const prevS = dIdx > 0 ? view[dIdx - 1] : null;
  const nextS = dIdx >= 0 && dIdx < view.length - 1 ? view[dIdx + 1] : null;

  /* ---------- actions ---------- */
  const canonRun = (items) => { /* CANON_AUTO_V1 */
    const tok = ++CANON_TOK;
    const cfgNow = { dateMode, fromDate, toDate, timeframe };
    canonAuto(items, cfgNow, () => tok === CANON_TOK, (s, txt) => {
      setText((t) => t.replace(String(s.raw), () => txt));
      setParsed((p) => p.map((x) => {
        if (x.no !== s.no || x.raw !== s.raw) return x;
        const b = parseStrategies(txt)[0] || x;
        const per = extractPeriod(txt) || {};
        return { ...b, no: x.no, raw: txt, raw0: x.raw0, idxTo: x.idxTo, orig: x.orig || x.raw, ticker: detectIndex(txt), pFrom: per.from || '', pTo: per.to || '' };
      }));
    }).then((r) => {
      if (!r || tok !== CANON_TOK) return;
      flash('ok', 'Fast lane format: ' + r.converted + ' rewritten, ' + r.fast + ' already readable, ' + (r.gate + r.normal) + ' stay in the normal engine.');
    }).catch(() => { /* optional */ });
  };
  const convertIndex = (to) => { /* INDEXSWITCH_V1 */
    if (running || !parsed.length) return;
    if (Object.keys(rows).length > 0 && !window.confirm('Changing the index clears the results shown below. Continue?')) return;
    const next = parsed.map((x) => {
      const raw0 = x.raw0 || x.raw;
      const txt = to === 'asis' ? raw0 : switchIndex(raw0, to);
      const b = parseStrategies(txt)[0] || x;
      const per = extractPeriod(txt) || {};
      return { ...b, no: x.no, raw: txt, orig: undefined, raw0, idxTo: to === 'asis' ? '' : to, ticker: detectIndex(txt), pFrom: per.from || '', pTo: per.to || '' };
    });
    setParsed(next);
    setText(next.map((q) => q.raw).join('\n\n'));
    setRows({}); setSel(new Set()); setPage(0); setStatusF('all'); setIndexF('all'); setDetailNo(null);
    canonRun(next);
    const skipped = to === 'asis' ? 0 : next.filter((q) => q.ticker !== to).length;
    flash(skipped ? 'info' : 'ok', to === 'asis' ? 'Original prompts restored.' : (next.length - skipped) + ' strategies changed to ' + to + (skipped ? '. ' + skipped + ' have no index name and were not changed.' : '.'));
  };
  const readText = (src) => {
    if (running) return;
    if (Object.keys(rows).length > 0 && !window.confirm('Reading the strategies again clears the results shown below. Continue?')) return;
    const src0 = reflowTemplate(src); /* REFLOW_V1 */
    if (src0 !== src) setText(src0);
    const list = parseStrategies(src0);
    setRows({}); setSel(new Set()); setPage(0); setStatusF('all'); setSearch(''); setScope('all'); setDetailNo(null);
    if (!list.length) {
      setParsed([]);
      flash('err', 'No strategy found in this text. Write each strategy as its own paragraph and leave a blank line between strategies.');
      return;
    }
    const cut = list.length > MAX_STRATEGIES;
    setParsed(cut ? list.slice(0, MAX_STRATEGIES) : list);
    canonRun(cut ? list.slice(0, MAX_STRATEGIES) : list); /* CANON_AUTO_V1 */
    flash(cut ? 'info' : 'ok', cut ? 'Found ' + list.length + ' strategies. Only the first ' + MAX_STRATEGIES + ' are kept.' : 'Found ' + list.length + ' strategies. The AI reads each one when you press Run, same as Analyze on the normal screen.');
  };

  const handleFiles = async (fl) => {
    const files = Array.from(fl || []);
    if (!files.length || running) return;
    const out = [];
    const bad = [];
    for (const f of files) {
      try { out.push(await readAnyFile(f)); } catch (e) { bad.push(f.name + ': ' + ((e && e.message) || e)); }
    }
    if (out.length) {
      const joined = out.join('\n\n');
      setText(joined);
      readText(joined);
    }
    if (bad.length) flash('err', 'Could not read: ' + bad.join(' | '));
  };

  const clearAll = () => {
    if (running) return;
    if ((text || parsed.length) && !window.confirm('Clear the text, the strategy list and all results?')) return;
    setText(''); setParsed([]); setRows({}); setSel(new Set()); setDetailNo(null); setPage(0); setNotice(null);
  };

  const clearResults = () => {
    if (running) return;
    if (!window.confirm('Clear all results? The strategies stay in the list.')) return;
    setRows({});
  };

  const deleteNos = (nos) => {
    if (running) { flash('err', 'Stop the run first, then delete.'); return; }
    if (!nos.length) return;
    if (!window.confirm('Delete ' + nos.length + ' strateg' + (nos.length === 1 ? 'y' : 'ies') + ' from this list? The text box is not changed.')) return;
    const set = new Set(nos);
    setParsed((p) => p.filter((s) => !set.has(s.no)));
    setRows((p) => { const n = { ...p }; nos.forEach((k) => { delete n[k]; }); return n; });
    setSel((p) => { const n = new Set(p); nos.forEach((k) => n.delete(k)); return n; });
    if (detailNo !== null && set.has(detailNo)) setDetailNo(null);
  };

  const toggleAll = () => setSel((prev) => {
    const n = new Set(prev);
    if (allSelected) view.forEach((s) => n.delete(s.no)); else view.forEach((s) => n.add(s.no));
    return n;
  });
  const toggleOne = (no) => setSel((prev) => { const n = new Set(prev); if (n.has(no)) n.delete(no); else n.add(no); return n; });

  const countRuns = async () => {
    try {
      const c = await getCountFromServer(collection(db, 'users', uid, 'portfolio_runs'));
      return c.data().count;
    } catch (e) {
      const snap = await getDocs(collection(db, 'users', uid, 'portfolio_runs'));
      return snap.size;
    }
  };

  const resolveFolder = async () => {
    if (folderSel === '__new__') {
      const nm = (newFolderName || '').trim().slice(0, 40) || 'Bulk ' + new Date().toISOString().slice(0, 10);
      const exist = folders.find((f) => String(f.name).toLowerCase() === nm.toLowerCase());
      if (exist) return exist.id;
      if (folders.length >= MAX_FOLDERS) throw new Error('Maximum ' + MAX_FOLDERS + ' folders reached.');
      const ref = doc(collection(db, 'users', uid, 'portfolio_folders'));
      const b = writeBatch(db);
      b.set(ref, { name: nm, createdAt: serverTimestamp() });
      await b.commit();
      setFolders((f) => f.concat([{ id: ref.id, name: nm }]));
      setFolderSel(ref.id);
      return ref.id;
    }
    return folderSel || '';
  };

  const run = async (list, single) => {
    if (running) { flash('err', 'A run is already in progress. Wait for it to finish or press Stop.'); return; }
    if (!list.length) { flash('err', 'No strategies to run. Load or paste strategies in step 1, then press Run.'); return; }
    if (!isSubscribed && userCredits <= 0) { flash('err', 'Insufficient credits and no active subscription. Please recharge first.'); return; }
    if (!fromDate || !toDate || fromDate > toDate) { flash('err', 'Check the dates: From must be on or before To.'); return; }
    if (slippage !== '' && (!Number.isFinite(Number(slippage)) || Number(slippage) < 0)) { flash('err', 'Slippage must be a number, 0 or more.'); return; }
    if (saveP) {
      if (!uid) { flash('err', 'Please log in to save results to your Portfolio.'); return; }
      let used = 0;
      try { used = await countRuns(); } catch (e) { flash('err', 'Could not check your Portfolio: ' + ((e && e.message) || e)); return; }
      const room = PORTFOLIO_MAX - used;
      if (list.length > room) {
        flash('err', 'Your Portfolio holds ' + PORTFOLIO_MAX + ' strategies and has ' + used + ' now, so only ' + Math.max(0, room) + ' more can be saved. Run fewer strategies or untick "Save each result to My Portfolio".');
        return;
      }
    }
    const cost = isSubscribed ? 'no credit (subscribed)' : '1 credit per successful strategy';
    const ask = single
      ? 'Re-test strategy #' + list[0].no + (fastMode ? '? Fast lane runs it in seconds when it can do it exactly, otherwise the AI reads it again and runs it normally. This uses ' : '? The AI reads it again and runs it. This uses ') + cost + '.'
      : 'Run ' + list.length + ' strategies? The AI reads each one first, same as Analyze on the normal screen. This uses ' + cost + '. Keep this tab open until it finishes (you can close this panel, the run continues).';
    if (!window.confirm(ask)) return;
    let folderId = '';
    if (saveP) {
      try { folderId = await resolveFolder(); } catch (e) { flash('err', 'Could not prepare the folder: ' + ((e && e.message) || e)); return; }
    }
    // [CREDIT_AFTER_SUCCESS_V1] one credit per run, only if at least one strategy succeeds
    let chargeP = null;
    let chargeFailed = false;
    const chargeOnce = () => {
      if (isSubscribed) return Promise.resolve();
      if (!chargeP) chargeP = Promise.resolve(deductUserCredit(uid)).catch(() => false).then((d) => { if (!d) chargeFailed = true; });
      return chargeP;
    };

    const cfg = { uid, dateMode, fromDate, toDate, timeframe, slippage, weekdays, dtes };
    cfgRef.current = cfg; /* FASTRUNS_V1 */
    cancelRef.current = false;
    lastPct.current = {};
    startedAt.current = Date.now();
    setProg({ total: list.length, finished: 0 });
    setRunning(true);
    setNotice(null);
    setRows((p) => {
      const n = { ...p };
      list.forEach((s) => { n[s.no] = { status: 'queued', pct: 0, msg: '', err: '', saved: false, savedIn: [], saveErr: '', used: '' }; });
      return n;
    });
    try { if (navigator.wakeLock) wakeRef.current = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }

    let okN = 0;
    let errN = 0; /* PATCH_RUNFIX_V1 */
    const failList = [];
    let crash = '';
    let queue = list.slice();
    if (fastMode) { /* FASTRETEST_V1: Re-test (single) tries the fast lane first too */ /* BULK_FAST_UI_V1 */
      const fp = await fastPass(list, cfg, cancelRef, setRow, (n) => setProg((p) => ({ ...p, finished: p.finished + n })), saveP, (pc, ms) => setFastP(pc == null ? null : { pct: pc, msg: ms }));
      queue = fp.left.slice();
      okN += fp.done;
      if (fp.done > 0) await chargeOnce();
      if (saveP) { /* FASTSAVE_V1: save fast-lane results exactly like the normal path */
        const fruns = fp.runs || {};
        for (const s of list) {
          if (cancelRef.current) break;
          const k = fruns[s.no];
          if (!k) continue;
          const sm = k.cur.summary;
          if (!(sm.tradesCount > 0)) continue;
          keepRef.current[s.no] = k;
          if (saveMode === 'profit' && !(sm.totalPnl > 0)) { setRow(s.no, { saved: false, saveErr: '', skipped: true }); continue; }
          try { await saveCurToPortfolio(uid, s.no, k, folderId, ''); markSaved(s.no, folderId); } catch (e) { setRow(s.no, { saveErr: (e && e.message) || 'save failed' }); }
        }
      }
      if (fp.note) flash('err', fp.note);
    }
    const worker = async () => {
      while (queue.length && !cancelRef.current) {
        const s = queue.shift();
        setRow(s.no, { status: 'running', pct: 0, stage: 'ai' });
        try {
          const prep = await prepareRun(s.raw, cfg, cancelRef);
          setRow(s.no, { stage: 'run', ai: prep.ai, used: describeCfg(cfg, prep.ai), payloadText: JSON.stringify(prep.payload, null, 1) });
          const aiName = prep.ai.entry + '-' + prep.ai.exit + ' | ' + prep.ai.legs.join(' + ');
          const onRes0 = saveP ? async (data) => {
            try { const sm0 = summarize(data); if (!sm0.trades) { setRow(s.no, { saved: false, saveErr: '', noTrades: true }); return; } if (saveMode === 'profit' && sm0.pnl <= 0) { setRow(s.no, { saved: false, saveErr: '', skipped: true }); return; } await saveToPortfolio(uid, { ...s, name: aiName, raw: prep.prompt }, data, folderId); markSaved(s.no, folderId); } catch (e) { setRow(s.no, { saveErr: (e && e.message) || 'save failed' }); }
          } : null;
          const r = await runOne(prep.payload, (pct, msg) => {
            const k = Math.floor(pct / 5);
            if (lastPct.current[s.no] !== k) { lastPct.current[s.no] = k; setRow(s.no, { pct, msg }); }
          }, cancelRef, async (data) => {
            try {
              const res0 = (data && data.results) || data || {};
              const cur0 = buildRun({ ...res0, Strategy_Meta: { ...(res0.Strategy_Meta || {}), strategy_text: prep.prompt } });
              if (cur0) keepRef.current[s.no] = { cur: cur0, name: aiName };
            } catch (e) { /* keeping the result for later saving is optional */ }
            if (onRes0) await onRes0(data);
          });
          await chargeOnce();
          setRow(s.no, { status: 'done', res: r, err: '', noTrades: !(r && r.trades > 0) });
          okN += 1;
        } catch (e) {
          setRow(s.no, { status: 'error', err: (e && e.message) || 'Failed' });
          errN += 1;
          if (!(e && e.message === 'Cancelled')) failList.push('#' + s.no + ': ' + ((e && e.message) || 'Failed'));
        }
        setProg((p) => ({ ...p, finished: p.finished + 1 }));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(3, Number(conc) || 1)) }, () => worker().catch((e) => { crash = (e && e.message) || String(e); })));
    if (crash) {
      setRows((p) => {
        const n = { ...p };
        Object.keys(n).forEach((k) => { if (n[k] && n[k].status === 'running') n[k] = { ...n[k], status: 'error', err: 'Unexpected error: ' + crash }; });
        return n;
      });
    }
    if (cancelRef.current) {
      setRows((p) => {
        const n = { ...p };
        Object.keys(n).forEach((k) => {
          const r = n[k];
          if (r.status === 'queued' || (r.status === 'error' && r.err === 'Cancelled')) n[k] = { ...r, status: 'stopped', err: '' };
        });
        return n;
      });
    }
    try { if (wakeRef.current) { await wakeRef.current.release(); wakeRef.current = null; } } catch (e) { /* ignore */ }
    setRunning(false);
    if (chargeFailed) crash = crash || 'Could not deduct the credit';
    if (failList.length || crash) setOpen(true); setFull(true);
    flash(failList.length || crash ? 'err' : (errN ? 'info' : 'ok'), (cancelRef.current ? 'Stopped. ' : 'Finished. ') + okN + ' done, ' + errN + ' failed.' + (crash ? ' Unexpected error: ' + crash + '.' : '') + (failList.length ? ' Failed: ' + failList.slice(0, 5).join(' | ') + (failList.length > 5 ? ' | +' + (failList.length - 5) + ' more (see Status column)' : '') : '') + (okN ? ' Use "Save to Portfolio" to keep the ones you want.' : ''));
  };

  // the edited text becomes the prompt that is sent to the AI (unchanged text keeps the old result)
  const applyEdit = (no, val) => {
    const txt = String(val || '').trim();
    if (!txt) { flash('err', 'The prompt is empty.'); return null; }
    const old = parsed.find((s) => s.no === no);
    if (!old) return null;
    if (txt === String(old.raw || '').trim()) return old;
    const list = parseStrategies(txt);
    if (list.length > 1) flash('info', 'The edit has ' + list.length + ' strategies. Only the first one is used here.');
    const base = list[0] || old;
    const ns = { ...base, no, raw: list.length > 1 ? list[0].raw : txt, orig: old.orig || old.raw, warn: [], ticker: detectIndex(txt), pFrom: (extractPeriod(txt) || {}).from || '', pTo: (extractPeriod(txt) || {}).to || '' };
    if (rows[no] && rows[no].res) setPrevRes({ key: old.orig || old.raw, res: rows[no].res }); /* FULLVIEW_V1 */
    setParsed((p) => p.map((s) => (s.no === no ? ns : s)));
    setRows((p) => { const n = { ...p }; if (n[no]) n[no] = { status: 'edited' }; return n; });
    return ns;
  };

  const retest = () => {
    if (running) { flash('err', 'A run is in progress. Wait or press Stop first.'); return; }
    const ns = applyEdit(detailNo, draft);
    if (!ns) return;
    if (detailRow.res) setPrevRes({ key: ns.orig || ns.raw, res: detailRow.res }); /* FULLVIEW_V1 */
    run([ns], true);
  };

  // parse only: free, no backtest
  const checkReading = async () => {
    if (detailNo === null || checkBusy) return;
    const no = detailNo;
    const ns = applyEdit(no, draft);
    if (!ns) return;
    setCheckBusy(true);
    try {
      const ai = await previewReading(ns.raw, { dateMode, fromDate, toDate });
      setRow(no, { ai });
    } catch (e) {
      flash('err', 'AI check failed: ' + ((e && e.message) || e));
    }
    setCheckBusy(false);
  };

  /* PATCH_SAVEPF_V1: save to portfolio after the run */
  const saveable = useMemo(() => parsed.filter((s) => {
    const r = rows[s.no] || {};
    return r.status === 'done' && !r.noTrades && (!!keepRef.current[s.no] || !!r.fast) && r.res && typeof r.res.pnl === 'number';
  }), [parsed, rows]);
  const svTargetId = sv.folder === '__new__' ? ((folders.find((f) => String(f.name).toLowerCase() === (sv.newName || '').trim().toLowerCase()) || {}).id ?? null) : (sv.folder || '');
  const svAvail = useMemo(() => saveable.filter((s) => (sv.copyName || '').trim() !== '' || svTargetId === null || !(((rows[s.no] || {}).savedIn) || []).includes(svTargetId)), [saveable, rows, svTargetId, sv.copyName]);
  const svList = useMemo(() => {
    let l = svAvail;
    if (sv.src === 'selected') l = l.filter((s) => sel.has(s.no));
    else if (sv.src === 'profit') l = l.filter((s) => rows[s.no].res.pnl > 0);
    else if (sv.src === 'top') l = l.slice().sort((a, b) => rows[b.no].res.pnl - rows[a.no].res.pnl).slice(0, Math.max(1, Number(sv.topN) || 1));
    return l;
  }, [svAvail, rows, sel, sv.src, sv.topN]);
  const svCounts = useMemo(() => ({
    selected: svAvail.filter((s) => sel.has(s.no)).length,
    profit: svAvail.filter((s) => rows[s.no].res.pnl > 0).length,
    all: svAvail.length,
  }), [svAvail, rows, sel]);
  const svTotals = useMemo(() => {
    let t = 0; let w = 0;
    svList.forEach((s) => { const p = rows[s.no].res.pnl; t += p; if (p > 0) w += 1; });
    return { total: t, wins: w };
  }, [svList, rows]);
  const svFolderName = sv.folder === '__new__' ? (sv.newName || '').trim() : sv.folder === '' ? 'Unfiled' : ((folders.find((f) => f.id === sv.folder) || {}).name || 'Unfiled');
  const svNewExists = sv.folder === '__new__' && !!(sv.newName || '').trim() && folders.some((f) => String(f.name).toLowerCase() === (sv.newName || '').trim().toLowerCase());
  const svRoom = sv.used === null ? null : PORTFOLIO_MAX - sv.used;

  const closeSave = () => setSv((p) => ({ ...p, open: false }));
  const openSave = async (src) => {
    if (running) { flash('err', 'Wait for the run to finish (or press Stop), then save.'); return; }
    if (!saveable.length) { flash('info', 'Nothing to save yet. Run strategies first. Only finished strategies with trades can be saved.'); return; }
    const pick = src || (saveable.some((s) => sel.has(s.no)) ? 'selected' : 'profit');
    setSv((p) => ({ ...p, open: true, step: 'setup', src: pick, err: '', done: 0, total: 0, ok: 0, fail: [], cancelled: false }));
    if (uid) { try { const n = await countRuns(); setSv((p) => ({ ...p, used: n })); } catch (e) { /* capacity check is optional */ } }
  };
  const svReview = () => {
    if (!uid) { setSv((p) => ({ ...p, err: 'Please log in to save to your Portfolio.' })); return; }
    if (!svList.length) { setSv((p) => ({ ...p, err: (svAvail.length === 0 && saveable.length > 0) ? 'All of these are already saved in this folder. Pick another folder, or type a name in "Save as new name" to save a copy.' : 'No strategy matches this choice.' })); return; }
    if (sv.folder === '__new__' && !(sv.newName || '').trim()) { setSv((p) => ({ ...p, err: 'Type a name for the new folder.' })); return; }
    if (svRoom !== null && svList.length > svRoom) { setSv((p) => ({ ...p, err: 'Your Portfolio has space for only ' + Math.max(0, svRoom) + ' more (limit ' + PORTFOLIO_MAX + '). Choose fewer strategies or delete old ones.' })); return; }
    setSv((p) => ({ ...p, step: 'confirm', err: '' }));
  };
  const svResolveFolder = async () => {
    if (sv.folder === '__new__') {
      const nm = (sv.newName || '').trim().slice(0, 40);
      if (!nm) throw new Error('Type a name for the new folder.');
      const exist = folders.find((f) => String(f.name).toLowerCase() === nm.toLowerCase());
      if (exist) return exist.id;
      if (folders.length >= MAX_FOLDERS) throw new Error('Maximum ' + MAX_FOLDERS + ' folders reached.');
      const ref = doc(collection(db, 'users', uid, 'portfolio_folders'));
      const b = writeBatch(db);
      b.set(ref, { name: nm, createdAt: serverTimestamp() });
      await b.commit();
      setFolders((f) => f.concat([{ id: ref.id, name: nm }]));
      return ref.id;
    }
    return sv.folder || '';
  };
  const svRun = async () => {
    svRef.current.cancel = false;
    let fid = '';
    try { fid = await svResolveFolder(); } catch (e) { setSv((p) => ({ ...p, step: 'setup', err: (e && e.message) || 'Could not prepare the folder.' })); return; }
    const list = svList.slice();
    setSv((p) => ({ ...p, step: 'saving', prep: {}, done: 0, total: list.length, ok: 0, fail: [], err: '', cancelled: false, savedTo: p.folder === '__new__' ? (p.newName || '').trim() : svFolderName }));
    let prepErr = ''; /* FASTRUNS_V1 */
    /* FASTPIPE_V1: rebuild 40 at a time, save each chunk as soon as it is ready, prepare the next chunk while saving */
    const PCH = 40;
    const prepCfg = cfgRef.current || { dateMode, fromDate, toDate, slippage, weekdays, dtes };
    const prepChunk = (idx) => {
      const part = list.slice(idx, idx + PCH).filter((s) => !keepRef.current[s.no] && (rows[s.no] || {}).fast);
      const size = list.slice(idx, idx + PCH).length;
      const mark = (pct, msg) => setSv((p) => ({ ...p, prep: { ...(p.prep || {}), [idx]: { pct, msg, size } } }));
      if (!part.length) { if (size) mark(100, ''); return Promise.resolve(''); }
      mark(0, 'Starting');
      return fetchFastRuns(part, prepCfg, () => svRef.current.cancel, mark)
        .then((got) => { Object.keys(got).forEach((n) => { keepRef.current[n] = got[n]; }); mark(100, ''); return ''; })
        .catch((e) => (e && e.message) || 'Rebuild failed');
    };
    let nextPrep = prepChunk(0);
    let ok = 0; let done = 0;
    const fail = [];
    /* SAVEPAR_V1: several Firestore saves in flight at once */
    const PAR = 6;
    const saveOne = async (s) => {
      try {
        if (!keepRef.current[s.no]) throw new Error(prepErr || 'Could not rebuild this run on the server. Run it in the normal engine.');
        await saveCurToPortfolio(uid, s.no, keepRef.current[s.no], fid, (sv.copyName || '').trim() ? (list.length === 1 ? (sv.copyName || '').trim() : (sv.copyName || '').trim() + ' #' + s.no) : '');
        if (!(sv.copyName || '').trim()) markSaved(s.no, fid); else setRow(s.no, { saved: true, saveErr: '' });
        if ((rows[s.no] || {}).fast) delete keepRef.current[s.no]; /* FASTPIPE_V1: free the rebuilt run once it is saved */
        ok += 1;
      } catch (e) {
        const m = (e && e.message) || 'save failed';
        fail.push({ no: s.no, msg: m });
        setRow(s.no, { saveErr: m });
      }
      done += 1;
      setSv((p) => ({ ...p, done, ok, fail: fail.slice() }));
    };
    for (let li = 0; li < list.length; li += PCH) {
      if (svRef.current.cancel) break;
      prepErr = await nextPrep; nextPrep = prepChunk(li + PCH); /* FASTPIPE_V1 */
      const queue = list.slice(li, li + PCH);
      await Promise.all(Array.from({ length: PAR }, async () => {
        while (queue.length && !svRef.current.cancel) await saveOne(queue.shift());
      }));
    }
    setSv((p) => ({ ...p, step: 'done', cancelled: svRef.current.cancel, folder: fid }));
    setSel(new Set());
  };

  /* PATCH_BULKPRO_V1: summary numbers, readiness, selection helpers */
  const agg = useMemo(() => {
    const a = { ran: 0, profit: 0, loss: 0, flat: 0, noTrades: 0, total: 0, saved: 0, bestNo: null, bestPnl: -Infinity, worstNo: null, worstPnl: Infinity };
    parsed.forEach((s) => {
      const r = rows[s.no];
      if (!r || r.status !== 'done') return;
      a.ran += 1;
      if (r.saved) a.saved += 1;
      if (r.noTrades) { a.noTrades += 1; return; }
      const p = r.res && r.res.pnl;
      if (typeof p !== 'number') return;
      a.total += p;
      if (p > 0) a.profit += 1; else if (p < 0) a.loss += 1; else a.flat += 1;
      if (p > a.bestPnl) { a.bestPnl = p; a.bestNo = s.no; }
      if (p < a.worstPnl) { a.worstPnl = p; a.worstNo = s.no; }
    });
    a.withTrades = a.profit + a.loss + a.flat;
    a.avg = a.withTrades ? a.total / a.withTrades : 0;
    a.hit = a.withTrades ? Math.round((a.profit / a.withTrades) * 100) : null;
    return a;
  }, [parsed, rows]);

  const idxTable = useMemo(() => {
    const m = {};
    parsed.forEach((s) => {
      const r = rows[s.no];
      const k = idxOfRow(s, r);
      const o = m[k] || (m[k] = { name: k, n: 0, done: 0, failed: 0, noTrades: 0, profit: 0, pnl: 0 });
      o.n += 1;
      if (r && r.status === 'done') {
        if (r.noTrades) o.noTrades += 1;
        else { o.done += 1; const p = (r.res && r.res.pnl) || 0; o.pnl += p; if (p > 0) o.profit += 1; }
      } else if (r && r.status === 'error') o.failed += 1;
    });
    return Object.values(m).sort((a, b) => b.n - a.n);
  }, [parsed, rows]);

  const readiness = useMemo(() => {
    const o = { noEntry: 0, noExit: 0, noIndex: 0, noDate: 0, late: 0 };
    parsed.forEach((s) => {
      if (!s.entry) o.noEntry += 1;
      if (!s.exit) o.noExit += 1;
      if (!s.ticker) o.noIndex += 1;
      if (!s.pFrom) o.noDate += 1;
      if (s.entry && s.entry >= '15:00') o.late += 1;
    });
    return o;
  }, [parsed]);

  const selectBy = (kind, n) => {
    const okRow = (s) => { const r = rows[s.no] || {}; return r.status === 'done' && !r.noTrades && r.res && typeof r.res.pnl === 'number'; };
    let list = [];
    if (kind === 'profit') list = parsed.filter((s) => okRow(s) && rows[s.no].res.pnl > 0);
    else if (kind === 'loss') list = parsed.filter((s) => okRow(s) && rows[s.no].res.pnl < 0);
    else if (kind === 'notrades') list = parsed.filter((s) => (rows[s.no] || {}).noTrades);
    else if (kind === 'failed') list = parsed.filter((s) => { const st = (rows[s.no] || {}).status; return st === 'error' || st === 'stopped'; });
    else if (kind === 'top') list = parsed.filter(okRow).sort((a, b) => rows[b.no].res.pnl - rows[a.no].res.pnl).slice(0, n || 10);
    else list = view;
    setSel(new Set(list.map((s) => s.no)));
    flash('info', list.length + ' strateg' + (list.length === 1 ? 'y' : 'ies') + ' selected.');
  };

  const selPrompts = () => parsed.filter((s) => sel.has(s.no)).map((s) => s.raw).join('\n\n');
  const copySel = () => {
    try { navigator.clipboard.writeText(selPrompts()); flash('ok', sel.size + ' prompts copied.'); } catch (e) { flash('err', 'Could not copy.'); }
  };
  const downloadSel = () => {
    const blob = new Blob([selPrompts()], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'algosay_selected_strategies.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const downloadCsv = () => {
    const head = ['No', 'Index', 'Date', 'Entry', 'Exit', 'Legs', 'MTM SL', 'Trades', 'P&L', 'After charges', 'Trade win %', 'Day win %', 'Max DD', 'Status', 'Error', 'Ran with'];
    const lines = [head.map(q).join(',')];
    view.forEach((s) => {
      const r = rows[s.no] || {};
      const x = r.res || {};
      const f = fieldsOf(s, r);
      lines.push([s.no, f.ticker, periodOf(s, r), f.entry, f.exit, f.legsTxt, f.mtmSL, x.trades, x.pnl, x.afterCharges, x.tradeWin, x.dayWin, x.maxDD, statusOf(s, r), r.err || '', r.used || ''].map(q).join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'algosay_bulk_check.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  /* ENGINE_FILTER_V1: one click Excel of every strategy that ran in the normal engine (other filters do not matter) */
  const normalList = parsed.filter((s) => engineOf(rows[s.no]) === 'normal');
  const fastCount = parsed.filter((s) => engineOf(rows[s.no]) === 'fast').length;
  const downloadNormalXlsx = () => {
    const head = ['No', 'Index', 'Date', 'Entry', 'Exit', 'Legs', 'MTM SL', 'Status', 'Why normal engine', 'Trades', 'P&L', 'After charges', 'Trade win %', 'Day win %', 'Max DD', 'R/MDD', 'PF', 'Error', 'Strategy text'];
    const widths = [6, 12, 24, 8, 8, 40, 10, 10, 45, 8, 12, 14, 12, 11, 12, 8, 8, 30, 100];
    const data = normalList.map((s) => {
      const r = rows[s.no] || {};
      const x = r.res || {};
      const f = fieldsOf(s, r);
      const c = fastChk[s.no];
      const why = r.fastWhy || (c && !c.fast && c.reason) || (c && c.fast ? 'Fast lane can read it, but it ran in normal engine (Fast lane off, or data gap)' : 'Reason not reported');
      return [s.no, f.ticker, periodOf(s, r), f.entry, f.exit, f.legsTxt, f.mtmSL, statusOf(s, r), why, x.trades, x.pnl, x.afterCharges, x.tradeWin, x.dayWin, x.maxDD, x.rmdd, x.pf, r.err || '', s.raw];
    });
    const blob = new Blob(xlsxParts('Normal engine', head, data, widths), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'algosay_normal_engine.xlsx';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const elapsed = running ? (Date.now() - startedAt.current) / 1000 : 0;
  const eta = running && prog.finished > 0 ? Math.round((elapsed / prog.finished) * (prog.total - prog.finished)) : null;
  const pct = fastP ? fastP.pct : (prog.total ? Math.round((prog.finished / prog.total) * 100) : 0); /* FASTPROG_V1 */
  const chip = (on, tone) => 'px-2.5 py-0.5 text-[11px] font-semibold rounded-full border cursor-pointer disabled:cursor-not-allowed ' + (on ? tone : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400');
  // [bulk v8] Date column shows the dates that will really be used
  const periodOf = (s, r) => {
    const f = fieldsOf(s, r);
    if (r && r.ai) return f.period;
    if (s.pFrom && dateMode !== 'settings') return f.period;
    return fromDate === toDate ? fromDate : fromDate + ' to ' + toDate;
  };
  const noticeCls = notice ? (notice.type === 'err' ? 'bg-rose-50 border-rose-200 text-rose-700' : notice.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-sky-50 border-sky-200 text-sky-700') : '';
  const aiLines = detailRow.ai && detailRow.ai.explanation ? String(detailRow.ai.explanation).split('\n').filter((l) => l.trim()).map((l) => l.replace(/^[\s*\-\d.]+\s*/, '')) : [];

  const warnList = parsed.filter((s) => s.warn && s.warn.length);
  const pageMax = Math.max(1, ...pageRows.map((s) => Math.abs((((rows[s.no] || {}).res || {}).pnl) || 0)));
  const stepOn = [parsed.length > 0, parsed.length > 0, running || stats.done + stats.error > 0, stats.done > 0 && !running];
  const stepNames = ['Load', 'Settings', 'Run', 'Review'];
  const cntBy = (g) => parsed.filter((s) => (GROUPS[g] || []).indexOf(statusOf(s, rows[s.no])) >= 0).length;
  const folderLabel = folderSel === '' ? 'Unfiled' : folderSel === '__new__' ? 'New folder "' + (newFolderName.trim() || 'Bulk date') + '"' : ((folders.find((f) => f.id === folderSel) || {}).name || 'Unfiled');
  // eslint-disable-next-line no-unused-vars -- FASTLANE_HELP_V3
  const example = ['SENSEX', 'Entry at 09:20, sell ATM CE and sell ATM PE', 'Stop loss 30% on each leg, Overall MTM Stop Loss Rs 1500', 'Square-off all open positions at 15:15', 'Period: 01.11.2026 to 27.11.2026'].join('\n');
  const resChip = (k, lbl, n) => (
    <button key={k} type="button" onClick={() => { setResultF(k); setPage(0); }} className={chip(resultF === k, 'bg-slate-800 text-white border-slate-800')}>{lbl}{n !== undefined ? ' ' + n : ''}</button>
  );

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen(true); setFull(true); }}
        className="fixed bottom-[68px] right-4 sm:bottom-4 sm:right-[200px] z-[89] flex cursor-pointer items-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2.5 text-[13px] font-semibold shadow-[0_8px_24px_rgba(15,27,45,0.25)] transition hover:scale-[1.03] active:scale-[0.98]"
        style={{ color: NAVY }}
        title="Run many strategies at once"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
        Bulk Check
        {running ? <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">{prog.finished}/{prog.total}</span> : null}
      </button>

      {!open && (running || (prog.total > 0 && startedAt.current > pillOff)) ? (
        <div className="fixed left-1/2 top-3 z-[10050] -translate-x-1/2" role="status">
          <div onClick={() => { setOpen(true); setFull(true); }} className={'flex cursor-pointer items-center gap-3 rounded-full border px-4 py-2 text-[12.5px] font-semibold shadow-2xl ' + (running ? 'border-indigo-300 bg-white text-indigo-800' : (stats.error + stats.stopped) ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-emerald-300 bg-emerald-50 text-emerald-700')} title="Click to open Bulk Check">
            <span>{running ? 'Bulk Check running ' + prog.finished + '/' + prog.total + ((stats.error + stats.stopped) ? ' | ' + (stats.error + stats.stopped) + ' failed' : '') : 'Bulk Check finished: ' + stats.done + ' done, ' + (stats.error + stats.stopped) + ' failed'}</span>
            <span className="underline">Open</span>
            {!running ? <button type="button" aria-label="Dismiss" onClick={(e) => { e.stopPropagation(); setPillOff(Date.now()); }} className="cursor-pointer font-bold opacity-70 hover:opacity-100">x</button> : null}
          </div>
        </div>
      ) : null}

      {open ? (
        <div className={'fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 ' + (full ? '' : 'p-3 sm:p-6')}>
          <div className={'flex flex-col overflow-hidden bg-[#EEF1F6] shadow-2xl ' + (full ? 'h-full w-full rounded-none' : 'h-[92vh] w-full max-w-7xl rounded-xl')}>
            <div className="shrink-0 text-white" style={{ background: 'linear-gradient(100deg,#070D1F 0%,#0B1530 50%,#0F2547 100%)' }}>
              <div className="flex h-14 items-center gap-3 px-4 md:px-6">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
                </div>
                <div className="leading-tight">
                  <div className="text-[16px] font-bold tracking-tight">Bulk Strategy Check</div>
                  <div className="hidden text-[11px] text-slate-400 sm:block">Same AI reading and same run as the normal screen | up to {MAX_STRATEGIES} strategies</div>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  {running ? <span className="rounded-full bg-indigo-500/30 px-3 py-1 text-[11px] font-semibold text-indigo-100">Running {prog.finished}/{prog.total}</span> : null}
                  <button type="button" onClick={() => setFull((v) => !v)} className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/20 px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-white/10" title="Switch between normal and full screen">
                    {full ? (
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3v4a2 2 0 0 1-2 2H3M15 3v4a2 2 0 0 0 2 2h4M9 21v-4a2 2 0 0 0-2-2H3M15 21v-4a2 2 0 0 1 2-2h4" /></svg>
                    ) : (
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" /></svg>
                    )}
                    <span className="hidden sm:inline">{full ? 'Exit full screen' : 'Full screen'}</span>
                  </button>
                  <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="cursor-pointer rounded-lg border border-white/20 p-2 text-white transition hover:bg-white/10">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
                  </button>
                </div>
              </div>
              <div className="h-[3px]" style={{ background: 'linear-gradient(90deg,#2563EB,#38BDF8,#22C55E)' }} />
              <div className="flex items-center gap-2 overflow-x-auto bg-black/25 px-4 py-2 md:px-6">
                {stepNames.map((nm, i) => (
                  <React.Fragment key={nm}>
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <span className={'flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ' + (stepOn[i] ? 'bg-emerald-400 text-slate-900' : 'bg-white/15 text-white')}>{stepOn[i] ? '\u2713' : i + 1}</span>
                      <span className={'text-[11px] font-semibold ' + (stepOn[i] ? 'text-white' : 'text-slate-400')}>{nm}</span>
                    </div>
                    {i < 3 ? <span className="h-px w-8 bg-white/20" /> : null}
                  </React.Fragment>
                ))}
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 md:p-5">
              {notice ? (
                <div className={'sticky top-0 z-20 flex items-start gap-3 rounded-lg border px-3 py-2 text-[12px] font-semibold shadow-md ' + noticeCls}>
                  <span className="flex-1 break-words">{notice.msg}</span>
                  <button type="button" onClick={() => setNotice(null)} className="cursor-pointer font-bold opacity-70 hover:opacity-100" aria-label="Dismiss">x</button>
                </div>
              ) : null}

              <Section n="1" title="Load strategies" sub="Paste text or drop a file. One strategy per paragraph, blank line between strategies." right={<span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">{detected} block(s) detected</span>}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <button type="button" disabled={running} onClick={() => mlOpen('my')} className={btnCls}>My strategies</button>
                  <button type="button" disabled={running} onClick={() => mlOpen('default')} className={btnCls}>Default templates</button>
                  <button type="button" disabled={running || mySv.busy || !parsed.length} onClick={openSaveAsk} className={btnCls}>{mySv.busy ? 'Saving ' + mySv.msg : 'Save all (' + parsed.length + ')...'}</button>
                  {saveAsk ? (
                    <div className="fixed inset-0 z-[10003] flex items-center justify-center bg-black/55 p-4" onClick={() => setSaveAsk(false)}>
                      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <div className="text-[15px] font-bold text-slate-800">Save {parsed.length} strateg{parsed.length === 1 ? 'y' : 'ies'} as...</div>
                        <div className="mt-1 text-[12px] text-slate-500">Choose where they should go.</div>
                        <div className="mt-4">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Bulk folder name</div>
                          <input list="algosay-bulk-folders" value={bulkFolder} maxLength={50} onChange={(e) => setBulkFolder(e.target.value)} placeholder="Folder name" className={fieldCls + ' mt-1 w-full'} />
                          <datalist id="algosay-bulk-folders">{bulkFolders.map((f) => <option key={f} value={f} />)}</datalist>
                          <div className="mt-1 text-[11px] text-slate-400">Same name as an existing folder adds them into that folder.</div>
                        </div>
                        <button type="button" onClick={() => { setSaveAsk(false); saveAllMy(); }} className="mt-4 w-full rounded-lg border border-slate-300 px-4 py-3 text-left hover:border-indigo-400 hover:bg-indigo-50 cursor-pointer">
                          <div className="text-[13px] font-semibold text-slate-800">Single strategies (Bulk strategies list)</div>
                          <div className="text-[11px] text-slate-500">Only the prompts. Saved separately, not mixed with My strategies.</div>
                        </button>
                        <button type="button" disabled={!saveable.length} onClick={() => { setSaveAsk(false); openSave(); }} className="mt-2 w-full rounded-lg border border-slate-300 px-4 py-3 text-left hover:border-emerald-400 hover:bg-emerald-50 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50">
                          <div className="text-[13px] font-semibold text-slate-800">Portfolio (with backtest results)</div>
                          <div className="text-[11px] text-slate-500">{saveable.length ? saveable.length + ' finished strategies with trades can be saved.' : 'Run the strategies first. Only finished runs with trades can go to Portfolio.'}</div>
                        </button>
                        <button type="button" onClick={() => setSaveAsk(false)} className="mt-3 w-full rounded-lg px-4 py-2 text-[12px] font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer">Cancel</button>
                      </div>
                    </div>
                  ) : null}
                </div>
                <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}>
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={full ? 9 : 6}
                    placeholder="Paste strategies here (one paragraph per strategy, blank line between them) or drop a file here..."
                    className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[11px] text-slate-800 outline-none focus:border-indigo-400"
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className={btnCls + ' inline-flex items-center'}>
                    Choose file(s)
                    <input type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }} />
                  </label>
                  <span className="text-[11px] text-slate-500">.txt .md .csv .json .docx .log or drag and drop</span>
                  <div className="ml-auto flex gap-2">
                    <select
                      value={parsed.length && parsed.every((q) => q.idxTo && q.idxTo === parsed[0].idxTo) ? parsed[0].idxTo : 'asis'}
                      disabled={running || !parsed.length}
                      onChange={(e) => convertIndex(e.target.value)}
                      className={btnCls}
                      title="Change the index in all loaded strategies (press Read strategies first)"
                    >{/* INDEXSWITCH_V1 */}
                      <option value="asis">Index: As pasted</option>
                      {IDX_LIST.map((o) => <option key={o[0]} value={o[0]}>Index: {o[1]}</option>)}
                    </select>
                    <FastLaneHelp setText={setText} flash={flash} running={running} btnCls={btnCls} /> {/* FASTLANE_HELP_V4 */}
                    <button type="button" disabled={running || !text.trim()} onClick={() => readText(text)} className={btnPrimary} style={{ background: NAVY }}>Read strategies</button>
                    <button type="button" disabled={running || (!text && !parsed.length)} onClick={clearAll} className={btnDanger}>Clear all</button>
                  </div>
                </div>
                {parsed.length > 0 ? (
                  <>
                    <div className="mt-3 text-[12px] font-semibold text-slate-700">Quick check of what was read</div>
                    <div className="mt-1.5 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                      <Tile label="Strategies" value={parsed.length} tone="good" hint="read from the text" />
                      <Tile label="Index found" value={(parsed.length - readiness.noIndex) + ' / ' + parsed.length} tone={readiness.noIndex ? 'warn' : 'good'} hint={readiness.noIndex ? 'AI will guess the rest' : 'all detected'} />
                      <Tile label="Entry time" value={(parsed.length - readiness.noEntry) + ' / ' + parsed.length} tone={readiness.noEntry ? 'warn' : 'good'} hint={readiness.noEntry ? 'AI reads the rest at run' : 'all detected'} />
                      <Tile label="Exit time" value={(parsed.length - readiness.noExit) + ' / ' + parsed.length} tone={readiness.noExit ? 'warn' : 'good'} hint={readiness.noExit ? 'AI reads the rest at run' : 'all detected'} />
                      <Tile label="Date in prompt" value={(parsed.length - readiness.noDate) + ' / ' + parsed.length} tone={readiness.noDate ? 'warn' : 'good'} hint={readiness.noDate ? 'From / To of step 2 is used' : 'all have a Period'} />
                      <Tile label="Entry after 15:00" value={readiness.late} tone="neutral" hint="allowed, cutoff moves to 15:29" />
                    </div>
                    {warnList.length ? (
                      <details className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                        <summary className="cursor-pointer font-semibold">{warnList.length} strateg{warnList.length === 1 ? 'y has' : 'ies have'} warnings (click a line to open it)</summary>
                        <div className="mt-2 max-h-40 space-y-1 overflow-auto">
                          {warnList.slice(0, 100).map((s) => (
                            <div key={s.no} onClick={() => setDetailNo(s.no)} className="cursor-pointer rounded border border-amber-200 bg-white px-2 py-1 text-[11px] hover:bg-amber-100">#{s.no}: {s.warn.join('; ')}</div>
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </>
                ) : null}
              </Section>

              <Section n="2" title="Run settings" sub="Dates, timeframe, filters, slippage and where results are saved." right={<span className="text-[11px] text-slate-500">Same options as the normal Run</span>}>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {[['prompt', 'Use the date written in each strategy', 'Reads the Period line (or a date range inside the sentence). If a strategy has no date, From / To below are used.'], ['settings', 'Use From / To below for every strategy', 'Ignores dates written in the prompts. Best to test all strategies on the same days.']].map((o) => (
                    <button key={o[0]} type="button" disabled={running} onClick={() => setDateMode(o[0])} className={'rounded-lg border px-3 py-2 text-left transition ' + (dateMode === o[0] ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-300' : 'border-slate-200 bg-white hover:border-slate-400')}>
                      <div className="text-[12px] font-bold text-slate-800">{o[1]}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">{o[2]}</div>
                    </button>
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                  <div><Lbl>{dateMode === 'prompt' ? 'From (if prompt has no date)' : 'From'}</Lbl><input type="date" disabled={running} value={fromDate} onChange={(e) => { setFromDate(e.target.value); setDateMode('settings'); }} className={fieldCls + ' w-full'} /></div>
                  <div><Lbl>{dateMode === 'prompt' ? 'To (if prompt has no date)' : 'To'}</Lbl><input type="date" disabled={running} value={toDate} onChange={(e) => { setToDate(e.target.value); setDateMode('settings'); }} className={fieldCls + ' w-full'} /></div>
                  <div>
                    <Lbl>Timeframe</Lbl>
                    <select disabled={running} value={timeframe} onChange={(e) => setTimeframe(e.target.value)} className={fieldCls + ' w-full'}>
                      <option value="auto">Auto (from prompt, else 1m)</option>
                      <option value="1m">1 Min</option>
                      <option value="5m">5 Min</option>
                      <option value="15m">15 Min</option>
                      <option value="30m">30 Min</option>
                      <option value="45m">45 Min</option>
                      <option value="1h">1 Hour</option>
                      <option value="3h">3 Hours</option>
                      <option value="6h">6 Hours</option>
                      <option value="12h">12 Hours</option>
                    </select>
                  </div>
                  <div>
                    <Lbl>Parallel runs</Lbl>
                    <select disabled={running} value={conc} onChange={(e) => setConc(Number(e.target.value))} className={fieldCls + ' w-full'}>
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                      <option value={3}>3</option>
                    </select>
                  </div>
                  <div><Lbl>Slippage (%)</Lbl><input type="number" min="0" step="0.05" placeholder="0" disabled={running} value={slippage} onChange={(e) => setSlippage(e.target.value)} className={fieldCls + ' w-full'} /></div>
                  <div>
                    <Lbl>Fast mode</Lbl>
                    <label className="flex items-center gap-2 text-xs text-slate-700" title="Exact-time Nifty and Sensex strategies are calculated in seconds. Works with Weekday / DTE filters and Save to Portfolio. Also used by Re-test when ticked. Anything it cannot do exactly runs the normal way.">
                      <input type="checkbox" disabled={running} checked={fastMode} onChange={(e) => setFastMode(e.target.checked)} />
                      Auto: Fast lane for exact-time strategies, normal engine for the rest
                    </label>
                    {fastMode && parsed.length > 0 && Object.keys(fastChk).length > 0 ? (() => { /* FAST_CHECK_UI_V1 */
                      let nf = 0; let nn = 0; let nu = 0;
                      parsed.forEach((s) => { const c = fastChk[s.no]; if (!c) nu += 1; else if (c.fast) nf += 1; else nn += 1; });
                      return <div className="mt-1 text-[11px] text-slate-600">{'\u26A1'} {nf} Fast lane | {'\u2699'} {nn} Normal engine{nu ? ' | ' + nu + ' checking' : ''}</div>;
                    })() : null}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Weekday</span>
                    {WEEKDAYS.map((w) => {
                      const on = weekdays.indexOf(w) >= 0;
                      return <button key={w} type="button" disabled={running} onClick={() => setWeekdays((p) => (on ? p.filter((x) => x !== w) : p.concat([w])))} className={chip(on, 'bg-indigo-50 text-indigo-700 border-indigo-300')}>{w}</button>;
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">DTE</span>
                    {DTE_LIST.map((n) => {
                      const on = dtes.indexOf(n) >= 0;
                      return <button key={n} type="button" disabled={running} onClick={() => setDtes((p) => (on ? p.filter((x) => x !== n) : p.concat([n])))} className={chip(on, 'bg-violet-50 text-violet-700 border-violet-300')}>{n} DTE</button>;
                    })}
                  </div>
                  {weekdays.length || dtes.length ? <button type="button" disabled={running} onClick={() => { setWeekdays([]); setDtes([]); }} className="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:text-indigo-800">Clear filters</button> : null}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] font-semibold text-slate-700">
                    <input type="checkbox" checked={saveP} disabled={running} onChange={(e) => setSaveP(e.target.checked)} />
                    Save results to My Portfolio
                  </label>
                  {saveP ? (
                    <>
                      <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-[12px]">
                        {[['all', 'All with trades'], ['profit', 'Only profitable']].map((o) => (
                          <button key={o[0]} type="button" disabled={running} onClick={() => setSaveMode(o[0])} className={'px-3 py-1.5 font-semibold cursor-pointer ' + (saveMode === o[0] ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-100')}>{o[1]}</button>
                        ))}
                      </div>
                      <select disabled={running} value={folderSel} onChange={(e) => setFolderSel(e.target.value)} className={fieldCls}>
                        <option value="">Unfiled</option>
                        {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                        <option value="__new__">+ New folder...</option>
                      </select>
                    </>
                  ) : null}
                  {saveP && folderSel === '__new__' ? <input disabled={running} value={newFolderName} maxLength={40} onChange={(e) => setNewFolderName(e.target.value)} placeholder="New folder name (blank = Bulk date)" className={fieldCls + ' w-56'} /> : null}
                  <span className="text-[11px] text-slate-400">Portfolio holds up to {PORTFOLIO_MAX} strategies, any number per folder. Strategies with 0 trades are never saved.</span>
                </div>
                <div className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-[12px] text-indigo-950">
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-700">Run plan (what will happen when you press Run)</div>
                  <div className="grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">
                    <div><b>Strategies:</b> {scopeList.length} in scope</div>
                    <div><b>Dates:</b> {dateMode === 'prompt' ? 'Period in each strategy (fallback ' + fromDate + ' to ' + toDate + ')' : fromDate + ' to ' + toDate + ' for every strategy'}</div>
                    <div><b>Timeframe:</b> {timeframe === 'auto' ? 'as the AI reads it' : timeframe}</div>
                    <div><b>Slippage:</b> {slippage === '' ? 'from prompt, else none' : slippage + '%'}</div>
                    <div><b>Days:</b> {weekdays.length ? weekdays.join(', ') : 'all weekdays'} | DTE {dtes.length ? dtes.join(', ') : 'all'}</div>
                    <div><b>Parallel:</b> {conc} at a time</div>
                    <div><b>Save:</b> {saveP ? folderLabel + (saveMode === 'profit' ? ' (only profitable)' : ' (all with trades)') : 'not saved'}</div>
                    <div><b>Cost:</b> {isSubscribed ? 'no credit (subscribed)' : '1 credit per successful strategy'}</div>
                  </div>
                </div>
              </Section>

              <Section
                n="3"
                title="Run and results"
                sub="Pick what to run, watch progress, then review, filter and act on the results."
                right={(
                  <>
                    <button type="button" disabled={running || !saveable.length} onClick={() => openSave()} className={btnPrimary} style={{ background: '#059669' }} title="After the run, choose which strategies go to My Portfolio">{'Save to Portfolio (' + saveable.length + ')'}</button>
                    <button type="button" disabled={!parsed.length} onClick={downloadCsv} className={btnCls}>Download CSV</button>
                    <button type="button" disabled={running || !normalList.length} onClick={downloadNormalXlsx} className={btnCls}>{'Normal engine Excel (' + normalList.length + ')'}</button>
                    <button type="button" disabled={running || !Object.keys(rows).length} onClick={clearResults} className={btnDanger}>Clear results</button>
                  </>
                )}
              >
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Run</span>
                  <select disabled={running || !parsed.length} value={scope} onChange={(e) => setScope(e.target.value)} className={fieldCls}>
                    <option value="all">All strategies</option>
                    <option value="selected">Selected rows ({sel.size})</option>
                    <option value="index">Only one index</option>
                    <option value="range">Range (start # and how many)</option>
                    <option value="pending">Not run yet</option>
                    <option value="failed">Failed or stopped</option>
                  </select>
                  {scope === 'index' ? (
                    <select disabled={running} value={scopeIndex} onChange={(e) => setScopeIndex(e.target.value)} className={fieldCls}>
                      <option value="">Choose index...</option>
                      {indexStats.map((o) => <option key={o.name} value={o.name}>{o.name} ({o.n})</option>)}
                    </select>
                  ) : null}
                  {scope === 'range' ? (
                    <>
                      <label className="flex items-center gap-1 text-[12px] text-slate-600">Start at # <input type="number" min={1} value={startNo} onChange={(e) => setStartNo(Math.max(1, Number(e.target.value) || 1))} className={fieldCls + ' w-20'} /></label>
                      <label className="flex items-center gap-1 text-[12px] text-slate-600">How many <input type="number" min={1} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} className={fieldCls + ' w-20'} /></label>
                    </>
                  ) : null}
                  <button type="button" disabled={running} onClick={() => { if (!scopeList.length) { flash('err', parsed.length ? 'Nothing to run with this choice. Change "Run" to All strategies, or tick some rows first.' : 'No strategies loaded. Paste or load strategies in step 1 first.'); return; } run(scopeList, false); }} className={btnPrimary + ' !px-5 !py-2 !text-[13px]'} style={{ background: running ? '#818CF8' : '#4F46E5' }}>
                    {running ? 'Running ' + prog.finished + '/' + prog.total + '...' : 'Run ' + scopeList.length + ' ' + (scopeList.length === 1 ? 'strategy' : 'strategies')}
                  </button>
                  {running ? <button type="button" onClick={() => { cancelRef.current = true; }} className={btnDanger + ' !py-2'}>Stop</button> : null}
                  <span className="ml-auto text-[11px] text-slate-500">{isSubscribed ? 'Subscribed: no credit used.' : 'Uses 1 credit per successful strategy.'}</span>
                </div>

                {running || prog.total ? (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex flex-wrap items-baseline gap-3">
                      <span className="text-[22px] font-bold" style={{ color: NAVY }}>{pct}%</span>
                      <span className="text-[12px] text-slate-600">{fastP ? ((fastP.msg || 'Fast lane') + ' ' + fastP.pct + '%') : (prog.finished + ' of ' + prog.total + ' finished')}</span>
                      {running ? <span className="text-[12px] text-slate-500">time left about {fmtEta(eta)}</span> : <span className="text-[12px] font-semibold text-emerald-700">Run finished</span>}
                      <span className="ml-auto text-[11px] text-slate-500">{stats.active} running / queued | {stats.error + stats.stopped} failed</span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: pct + '%' }} /></div>
                  </div>
                ) : null}

                {parsed.length ? (
                  <>
                    <CombinedMatrix rows={rows} />
                    <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
                      <Stat label="Strategies" value={parsed.length} />
                      <Stat label="Done with trades" value={agg.withTrades} cls="text-emerald-700" />
                      <Stat label="No trades" value={agg.noTrades} cls={agg.noTrades ? 'text-amber-700' : ''} />
                      <Stat label="Failed" value={stats.error + stats.stopped} cls={stats.error + stats.stopped ? 'text-rose-700' : ''} />
                      <Stat label="Saved to portfolio" value={saveP || agg.saved ? agg.saved : '-'} />
                      <Stat label="Profitable" value={agg.withTrades ? agg.profit + ' (' + agg.hit + '%)' : '-'} cls="text-emerald-700" />
                      <Stat label="Losing" value={agg.withTrades ? agg.loss : '-'} cls={agg.loss ? 'text-rose-700' : ''} />
                      <Stat label="Total P&L" value={agg.withTrades ? inr(Math.round(agg.total)) : '-'} cls={pnlColor(agg.total)} />
                      <Stat label="Best" value={agg.bestNo !== null ? '#' + agg.bestNo + '  ' + inr(agg.bestPnl) : '-'} cls="text-emerald-700" />
                      <Stat label="Worst" value={agg.worstNo !== null ? '#' + agg.worstNo + '  ' + inr(agg.worstPnl) : '-'} cls="text-rose-700" />
                    </div>

                    {idxTable.length ? (
                      <details className="mt-3 rounded-lg border border-slate-200" open>
                        <summary className="cursor-pointer bg-slate-50 px-3 py-2 text-[12px] font-semibold text-slate-700">Index-wise summary (click a row to filter the table)</summary>
                        <div className="overflow-auto">
                          <table className="min-w-full text-[11px]">
                            <thead className="bg-slate-50 text-left text-slate-600">
                              <tr><th className="px-2 py-1.5">Index</th><th className="px-2 py-1.5">Strategies</th><th className="px-2 py-1.5">Done</th><th className="px-2 py-1.5">No trades</th><th className="px-2 py-1.5">Failed</th><th className="px-2 py-1.5">Profitable</th><th className="px-2 py-1.5">P&L</th></tr>
                            </thead>
                            <tbody>
                              {idxTable.map((o) => (
                                <tr key={o.name} onClick={() => { setIndexF(indexF === o.name ? 'all' : o.name); setPage(0); }} className={'cursor-pointer border-t border-slate-100 hover:bg-indigo-50/50 ' + (indexF === o.name ? 'bg-indigo-50' : '')}>
                                  <td className="px-2 py-1.5 font-semibold">{o.name}</td><td className="px-2 py-1.5">{o.n}</td><td className="px-2 py-1.5">{o.done}</td>
                                  <td className="px-2 py-1.5 text-amber-700">{o.noTrades || '-'}</td><td className="px-2 py-1.5 text-rose-700">{o.failed || '-'}</td>
                                  <td className="px-2 py-1.5">{o.done ? o.profit + ' / ' + o.done : '-'}</td>
                                  <td className={'px-2 py-1.5 font-semibold ' + pnlColor(o.pnl)}>{o.done ? inr(Math.round(o.pnl)) : '-'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    ) : null}

                    <div className="mt-3 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Status</span>
                        {[['all', 'All', parsed.length], ['ready', 'Ready', cntBy('ready')], ['active', 'Running', cntBy('active')], ['done', 'Done', cntBy('done')], ['failed', 'Failed', cntBy('failed')]].map((o) => (
                          <button key={o[0]} type="button" onClick={() => { setStatusF(o[0]); setPage(0); }} className={chip(statusF === o[0], 'bg-slate-800 text-white border-slate-800')}>{o[1]} {o[2]}</button>
                        ))}
                        <span className="ml-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Result</span>
                        {resChip('all', 'Any')}
                        {resChip('profit', 'Profitable', agg.profit)}
                        {resChip('loss', 'Losing', agg.loss)}
                        {resChip('notrades', 'No trades', agg.noTrades)}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Engine</span>
                        {[['all', 'All', parsed.length], ['fast', '\u26A1 Fast lane', fastCount], ['normal', '\u2699 Normal engine', normalList.length]].map((o) => (
                          <button key={o[0]} type="button" onClick={() => { setEngineF(o[0]); setPage(0); }} className={chip(engineF === o[0], 'bg-slate-800 text-white border-slate-800')}>{o[1]} {o[2]}</button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Index</span>
                        <button type="button" onClick={() => { setIndexF('all'); setPage(0); }} className={chip(indexF === 'all', 'bg-slate-800 text-white border-slate-800')}>All {parsed.length}</button>
                        {indexStats.map((o) => (
                          <button key={o.name} type="button" onClick={() => { setIndexF(o.name); setPage(0); }} className={chip(indexF === o.name, 'bg-indigo-50 text-indigo-700 border-indigo-300')} title={o.name + ': ' + o.n + ' strategies'}>{o.name} {o.n}</button>
                        ))}
                        <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Search # or legs (example: OTM 2 CE)" className={fieldCls + ' ml-auto w-64'} />
                        <span className="text-[11px] text-slate-500">{view.length} shown</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Select</span>
                        <button type="button" onClick={() => selectBy('all')} className={btnCls + ' !py-1'}>All shown</button>
                        <button type="button" disabled={!agg.profit} onClick={() => selectBy('profit')} className={btnCls + ' !py-1'}>Profitable</button>
                        <button type="button" disabled={!agg.loss} onClick={() => selectBy('loss')} className={btnCls + ' !py-1'}>Losing</button>
                        <button type="button" disabled={!agg.noTrades} onClick={() => selectBy('notrades')} className={btnCls + ' !py-1'}>No trades</button>
                        <button type="button" disabled={!stats.error && !stats.stopped} onClick={() => selectBy('failed')} className={btnCls + ' !py-1'}>Failed</button>
                        <button type="button" disabled={!agg.withTrades} onClick={() => selectBy('top', 10)} className={btnCls + ' !py-1'}>Top 10 P&L</button>
                        <button type="button" disabled={!agg.withTrades} onClick={() => selectBy('top', 50)} className={btnCls + ' !py-1'}>Top 50 P&L</button>
                        {sel.size ? (
                          <div className="ml-auto flex flex-wrap items-center gap-1.5">
                            <span className="text-[12px] font-semibold text-slate-700">{sel.size} selected</span>
                            <button type="button" disabled={running || !saveable.some((s) => sel.has(s.no))} onClick={() => openSave('selected')} className={btnPrimary + ' !py-1'} style={{ background: '#059669' }}>Save selected to Portfolio</button>
                            <button type="button" onClick={copySel} className={btnCls + ' !py-1'}>Copy prompts</button>
                            <button type="button" onClick={downloadSel} className={btnCls + ' !py-1'}>Download prompts (.txt)</button>
                            <button type="button" disabled={running} onClick={() => deleteNos(Array.from(sel))} className={btnDanger + ' !py-1'}>Delete selected</button>
                            <button type="button" onClick={() => setSel(new Set())} className={btnCls + ' !py-1'}>Unselect</button>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div className={'mt-2 overflow-auto rounded-lg border border-slate-200 ' + (full ? 'max-h-[58vh]' : 'max-h-[46vh]')}>
                      <table className="min-w-full text-xs">
                        <thead className="sticky top-0 z-10 bg-slate-100 text-left text-slate-700">
                          <tr>
                            <th className="px-2 py-1.5"><input type="checkbox" checked={allSelected} onChange={toggleAll} title="Select all shown" /></th>
                            {COLS.map((c) => (
                              <th key={c[0]} onClick={() => { setSort((p) => ({ key: c[0], dir: p.key === c[0] ? -p.dir : 1 })); setPage(0); }} className="cursor-pointer whitespace-nowrap px-2 py-1.5 font-semibold">
                                {c[1]}{sort.key === c[0] ? (sort.dir === 1 ? ' ^' : ' v') : ''}
                              </th>
                            ))}
                            <th className="px-2 py-1.5" />
                          </tr>
                        </thead>
                        <tbody>
                          {pageRows.map((s) => {
                            const r = rows[s.no] || {};
                            const x = r.res || {};
                            const f = fieldsOf(s, r);
                            const lab = statusOf(s, r);
                            return (
                              <tr key={s.no} onClick={() => setDetailNo(s.no)} className={'cursor-pointer border-t border-slate-100 hover:bg-indigo-50/50 ' + (lab === 'Failed' ? 'bg-rose-50/40' : lab === 'No trades' ? 'bg-amber-50/40' : sel.has(s.no) ? 'bg-indigo-50/60' : '')}>
                                <td className="px-2 py-1.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(s.no)} onChange={() => toggleOne(s.no)} /></td>
                                <td className="px-2 py-1.5 font-semibold">{s.no}</td>
                                <td className={'px-2 py-1.5 font-semibold ' + (f.ticker === '?' ? 'text-rose-600' : 'text-slate-800')} title={f.ticker === '?' ? 'Index not written in this strategy. The AI will guess.' : ''}>{f.ticker}</td>
                                <td className="whitespace-nowrap px-2 py-1.5" title={r.ai ? 'Date this strategy was read / run with' : dateMode === 'settings' ? 'From / To of run settings' : 'Date written in the strategy'}>{periodOf(s, r)}</td>
                                <td className="whitespace-nowrap px-2 py-1.5"><TimeChip v={f.entry} kind="entry" /></td>
                                <td className="whitespace-nowrap px-2 py-1.5"><TimeChip v={f.exit} kind="exit" /></td>
                                <td className="max-w-[300px] truncate whitespace-nowrap px-2 py-1.5" title={f.legsTxt}>{f.legsTxt || '-'}</td>
                                <td className="px-2 py-1.5">{f.mtmSL || '-'}</td>
                                <td className="px-2 py-1.5">{x.trades ?? '-'}</td>
                                <td className="px-2 py-1.5">
                                  <div className={'font-semibold ' + pnlColor(x.pnl)}>{inr(x.pnl)}</div>
                                  {typeof x.pnl === 'number' && x.trades ? <div className="mt-0.5 h-1 w-20 overflow-hidden rounded bg-slate-100"><div className={'h-full ' + (x.pnl >= 0 ? 'bg-emerald-500' : 'bg-rose-500')} style={{ width: Math.min(100, (Math.abs(x.pnl) / pageMax) * 100) + '%' }} /></div> : null}
                                </td>
                                <td className={'px-2 py-1.5 ' + pnlColor(x.afterCharges)}>{inr(x.afterCharges)}</td>
                                <td className="px-2 py-1.5">{x.tradeWin ?? '-'}</td>
                                <td className="px-2 py-1.5">{x.dayWin ?? '-'}</td>
                                <td className="px-2 py-1.5 text-rose-700">{inr(x.maxDD)}</td>
                  <td className={'px-2 py-1.5 ' + pnlColor(x.expDay)}>{x.expDay === undefined || x.expDay === null ? '-' : inr(x.expDay)}</td>
                  <td className={'px-2 py-1.5 ' + pnlColor(x.expRatio)}>{x.expRatio === undefined || x.expRatio === null ? '-' : Number(x.expRatio).toFixed(2)}</td>
                  <td className={'px-2 py-1.5 font-semibold ' + (x.rmdd >= 3 ? 'text-emerald-700' : x.rmdd < 1 ? 'text-rose-700' : 'text-slate-800')}>{x.rmdd === undefined || x.rmdd === null ? '-' : x.rmdd}</td>
                  <td className="px-2 py-1.5">{x.pf === undefined || x.pf === null ? '-' : x.pf}</td>
                                <td className="whitespace-nowrap px-2 py-1.5">
                                  <span className={'inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ' + (BADGE[lab] || '')} title={r.err || (lab === 'No trades' ? 'No trade fired on these dates, nothing to save' : '')}>{lab === 'Running' ? (r.stage === 'ai' ? 'AI reading' : 'Running ' + (r.pct || 0) + '%') : lab}</span>
                                  {r.status === 'done' && r.saved ? <span className="ml-1 text-[10px] font-semibold text-emerald-700">saved</span> : null}
                                  {r.status === 'done' && r.skipped ? <span className="ml-1 text-[10px] font-semibold text-slate-500" title="Only profitable results are saved">not saved (loss)</span> : null}
                                  {r.status === 'done' && r.saveErr && !r.noTrades ? <span className="ml-1 text-[10px] font-semibold text-rose-700" title={r.saveErr}>save failed</span> : null}
                                  {lab === 'Failed' ? <span className="ml-1 text-[10px] text-rose-700">{String(r.err || '').slice(0, 40)}</span> : null}
                                  {(() => { /* FAST_CHECK_UI_V1 */
                                    const c = fastChk[s.no];
                                    const cls = 'ml-1 inline-block rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ';
                                    if (r.status === 'done' && r.fast) return <span className={cls + 'border-emerald-300 bg-emerald-50 text-emerald-700'} title="Ran in Fast lane">{'\u26A1'} Fast</span>;
                                    if (r.status === 'done') return <span className={cls + 'border-amber-300 bg-amber-50 text-amber-800'} title="Ran in the normal engine">{'\u2699'} Normal engine</span>;
                                    if (!fastMode || !c) return null;
                                    return c.fast
                                      ? <span className={cls + 'border-emerald-300 bg-emerald-50 text-emerald-700'} title="Fast lane can run this. If the data has a gap on a day, that strategy runs in the normal engine instead.">{'\u26A1'} Fast lane</span>
                                      : <span className={cls + 'border-amber-300 bg-amber-50 text-amber-800'} title={'Normal engine: ' + (c.reason || 'not supported by Fast lane')}>{'\u2699'} Normal engine</span>;
                                  })()}
                                </td>
                                <td className="whitespace-nowrap px-2 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                                  <button type="button" onClick={() => setDetailNo(s.no)} className="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline">View / edit</button>
                                  <button type="button" disabled={running} onClick={() => deleteNos([s.no])} className="ml-2 cursor-pointer text-[11px] font-semibold text-rose-600 hover:underline disabled:opacity-40">Delete</button>
                                </td>
                              </tr>
                            );
                          })}
                          {!pageRows.length ? <tr><td colSpan={COLS.length + 2} className="px-3 py-8 text-center text-[12px] text-slate-400">Nothing matches this filter.</td></tr> : null}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-slate-600">
                      <button type="button" disabled={pg <= 0} onClick={() => setPage(pg - 1)} className={btnCls}>Prev</button>
                      <span>Page {pg + 1} of {pages}</span>
                      <button type="button" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)} className={btnCls}>Next</button>
                      <label className="ml-auto flex items-center gap-1">Rows per page
                        <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }} className={fieldCls}>
                          <option value={25}>25</option>
                          <option value={50}>50</option>
                          <option value={100}>100</option>
                          <option value={200}>200</option>
                        </select>
                      </label>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">Entry (green) and Exit (amber) are a quick preview from the text until the AI has read the strategy; after that they show what the AI read. Strategies with different times per leg show every time (09:20 / 09:30). P&L is the sum of the trade ledger. Click a row to see and edit its prompt. Results stay here until you refresh the page.</p>
                  </>
                ) : (
                  <p className="mt-3 text-[12px] text-slate-500">Load strategies in step 1 and press Read strategies. They will appear here.</p>
                )}
              </Section>
            </div>
          </div>

          {ml.open ? (
            <div className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/55 p-4" onClick={() => setMl((p) => ({ ...p, open: false }))}>
              <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
                  <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-[12px]">
                    {[['my', 'My strategies'], ['bulk', 'Bulk strategies'], ['default', 'Default templates']].map((o) => (
                      <button key={o[0]} type="button" onClick={() => mlOpen(o[0])} className={'cursor-pointer px-3 py-1.5 font-semibold ' + (ml.tab === o[0] ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-100')}>{o[1]}</button>
                    ))}
                  </div>
                  <span className="text-[11px] text-slate-500">{ml.sel.size} selected of {ml.list.length}</span>
                  <button type="button" onClick={() => setMl((p) => ({ ...p, open: false }))} aria-label="Close" className="ml-auto cursor-pointer rounded-lg border border-slate-300 px-2.5 py-1 text-[12px] font-semibold text-slate-600 hover:bg-slate-100">Close</button>
                </div>
                <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
                  {ml.tab === 'bulk' && !ml.loading && ml.list.length ? (() => { /* [BULKPICK_FOLDERS_V4] folder view in the picker */
                    const fOf = (s) => (s && s.folder) || 'Unfiled';
                    const keysIn = (fn) => ml.list.map((s, i) => (fOf(s) === fn ? mlKey(s, i) : null)).filter(Boolean);
                    const tickFolder = (fn, on) => setMl((p) => { const n = new Set(p.sel); keysIn(fn).forEach((k) => { if (on) n.add(k); else n.delete(k); }); return { ...p, sel: n }; });
                    const icon = (sz) => <svg width={sz} height={sz} viewBox="0 0 24 24" fill="#FBBF24" stroke="#D97706" strokeWidth="1.2"><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
                    if (mlFolder === null) {
                      const m = {};
                      ml.list.forEach((s, i) => { const k = fOf(s); const o = m[k] || (m[k] = { name: k, n: 0, on: 0, at: 0 }); o.n += 1; if (ml.sel.has(mlKey(s, i))) o.on += 1; o.at = Math.max(o.at, (s.createdAt && s.createdAt.seconds) || 0); });
                      const fl = Object.values(m).sort((a, b) => (a.name === 'Unfiled' ? 1 : b.name === 'Unfiled' ? -1 : b.at - a.at));
                      return (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {fl.map((f) => (
                            <div key={f.name} className={'flex items-center gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ' + (f.on ? 'border-indigo-300 bg-indigo-50/60' : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-slate-50')}>
                              <input type="checkbox" title="Tick every strategy in this folder" className="h-4 w-4 cursor-pointer" checked={f.on === f.n} ref={(el) => { if (el) el.indeterminate = f.on > 0 && f.on < f.n; }} onChange={() => tickFolder(f.name, f.on !== f.n)} />
                              <button type="button" onClick={() => setMlFolder(f.name)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left">
                                {icon(26)}
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-[12.5px] font-semibold text-slate-800">{f.name}</div>
                                  <div className="text-[11px] text-slate-500">{f.n} strateg{f.n === 1 ? 'y' : 'ies'}{f.on ? ' | ' + f.on + ' ticked' : ''}{f.at ? ' | ' + new Date(f.at * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}</div>
                                </div>
                                <span className="text-[18px] leading-none text-slate-400">&rsaquo;</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      );
                    }
                    const ks = keysIn(mlFolder);
                    const allOn = ks.length > 0 && ks.every((k) => ml.sel.has(k));
                    return (
                      <div className="sticky top-0 z-10 -mx-3 -mt-3 mb-1 flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
                        <button type="button" onClick={() => setMlFolder(null)} className={btnCls + ' !py-1'}>&larr; All folders</button>
                        {icon(20)}
                        <span className="text-[13px] font-semibold text-slate-800">{mlFolder}</span>
                        <span className="text-[11px] text-slate-500">{ks.length} strateg{ks.length === 1 ? 'y' : 'ies'}</span>
                        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[12px] font-semibold text-slate-700"><input type="checkbox" checked={allOn} onChange={() => tickFolder(mlFolder, !allOn)} />Select all in folder</label>
                      </div>
                    );
                  })() : null}
                  {ml.loading ? <div className="py-8 text-center text-[12px] text-slate-500">Loading...</div> : null}
                  {ml.err ? <div className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-[12px] text-rose-700">{ml.err}</div> : null}
                  {!ml.loading && !ml.err && !ml.list.length ? <div className="py-8 text-center text-[12px] text-slate-400">Nothing here yet.</div> : null}
                  {ml.list.map((s, i) => { if (ml.tab === 'bulk' && (mlFolder === null || ((s && s.folder) || 'Unfiled') !== mlFolder)) return null;
                    const k = mlKey(s, i);
                    const pr = mlPrompt(s);
                    return (
                      <label key={k} className={'flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ' + (ml.sel.has(k) ? 'border-indigo-300 bg-indigo-50/60' : 'border-slate-200 hover:bg-slate-50')}>
                        <input type="checkbox" className="mt-1" checked={ml.sel.has(k)} onChange={() => setMl((p) => { const n = new Set(p.sel); if (n.has(k)) n.delete(k); else n.add(k); return { ...p, sel: n }; })} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px] font-semibold text-slate-800">{mlName(s)}</div>
                          <div className="line-clamp-2 text-[11px] text-slate-500">{pr ? pr.slice(0, 220) : 'No prompt saved for this strategy.'}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-3">
                  <button type="button" onClick={() => setMl((p) => ({ ...p, sel: new Set(p.list.map((s, i) => mlKey(s, i))) }))} className={btnCls}>Select all</button>
                  <button type="button" onClick={() => setMl((p) => ({ ...p, sel: new Set() }))} className={btnCls}>Clear</button>
                  <span className="ml-auto" />
                  <button type="button" disabled={!ml.sel.size} onClick={() => mlApply('add')} className={btnCls}>Add to list</button>
                  <button type="button" disabled={!ml.sel.size} onClick={() => mlApply('replace')} className="cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40">Replace list</button>
                </div>
              </div>
            </div>
          ) : null}
          {sv.open ? (
            <div className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/55 p-4" onClick={() => { if (sv.step !== 'saving') closeSave(); }}>
              <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="text-white" style={{ background: 'linear-gradient(100deg,#070D1F 0%,#0B1530 50%,#0F2547 100%)' }}>
                  <div className="flex items-center gap-3 px-5 py-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><path d="M17 21v-8H7v8M7 3v5h8" /></svg>
                    </div>
                    <div className="leading-tight">
                      <div className="text-[15px] font-bold">Save to My Portfolio</div>
                      <div className="text-[11px] text-slate-400">Keep the strategies you want, in the folder you want</div>
                    </div>
                    {sv.step !== 'saving' ? <button type="button" onClick={closeSave} aria-label="Close" className="ml-auto cursor-pointer rounded-lg border border-white/20 p-1.5 text-white hover:bg-white/10"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg></button> : null}
                  </div>
                  <div className="flex items-center gap-2 bg-black/25 px-5 py-2">
                    {[['setup', 'Choose'], ['confirm', 'Confirm'], ['saving', 'Save']].map((o, i) => {
                      const order = { setup: 0, confirm: 1, saving: 2, done: 2 };
                      const on = order[sv.step] >= i;
                      return (
                        <React.Fragment key={o[0]}>
                          <div className="flex items-center gap-1.5 whitespace-nowrap">
                            <span className={'flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ' + (on ? 'bg-emerald-400 text-slate-900' : 'bg-white/15 text-white')}>{sv.step === 'done' && i === 2 ? '\u2713' : i + 1}</span>
                            <span className={'text-[11px] font-semibold ' + (on ? 'text-white' : 'text-slate-400')}>{o[1]}</span>
                          </div>
                          {i < 2 ? <span className="h-px w-8 bg-white/20" /> : null}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto p-5">
                  {sv.err ? <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700">{sv.err}</div> : null}

                  {sv.step === 'setup' ? (
                    <>
                      <div>
                        <Lbl>1. Which strategies?</Lbl>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {[
                            ['selected', 'Selected rows', svCounts.selected + ' of your ticked rows can be saved'],
                            ['profit', 'All profitable', svCounts.profit + ' strategies with P&L above 0'],
                            ['all', 'All with trades', svCounts.all + ' finished strategies not saved yet'],
                            ['top', 'Top N by P&L', 'The best N strategies by P&L'],
                          ].map((o) => (
                            <button key={o[0]} type="button" onClick={() => setSv((p) => ({ ...p, src: o[0], err: '' }))} className={'rounded-lg border px-3 py-2 text-left transition ' + (sv.src === o[0] ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-300' : 'border-slate-200 bg-white hover:border-slate-400')}>
                              <div className="text-[12px] font-bold text-slate-800">{o[1]}</div>
                              <div className="mt-0.5 text-[11px] text-slate-500">{o[2]}</div>
                            </button>
                          ))}
                        </div>
                        {sv.src === 'top' ? (
                          <label className="mt-2 flex items-center gap-2 text-[12px] text-slate-600">How many (N)
                            <input type="number" min={1} value={sv.topN} onChange={(e) => setSv((p) => ({ ...p, topN: Math.max(1, Number(e.target.value) || 1) }))} className={fieldCls + ' w-24'} />
                          </label>
                        ) : null}
                        {sv.src === 'selected' && !svCounts.selected ? <div className="mt-2 text-[11px] text-amber-700">No saveable rows are ticked. Tick rows in the table first, or pick another option.</div> : null}
                      </div>

                      <div>
                        <Lbl>Save as new name (optional)</Lbl>
              <input value={sv.copyName || ''} maxLength={60} onChange={(e) => setSv((p) => ({ ...p, copyName: e.target.value, err: '' }))} placeholder="Blank = normal save. Type a name to save a separate copy" className={fieldCls + ' w-full'} />
              <div className="mb-3 mt-1 text-[11px] text-slate-500">{(sv.copyName || '').trim() ? 'Saved as a NEW copy with this name (one strategy = this exact name, many = name + #no). Already saved ones are allowed.' : 'Blank: the same result saved again in the same folder just replaces itself.'}</div>
              <Lbl>2. Save into which folder?</Lbl>
                        <select value={sv.folder} onChange={(e) => setSv((p) => ({ ...p, folder: e.target.value, err: '' }))} className={fieldCls + ' w-full'}>
                          <option value="">Unfiled (no folder)</option>
                          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                          <option value="__new__">+ Create a new folder...</option>
                        </select>
                        {sv.folder === '__new__' ? (
                          <div className="mt-2">
                            <input autoFocus value={sv.newName} maxLength={40} onChange={(e) => setSv((p) => ({ ...p, newName: e.target.value, err: '' }))} placeholder="New folder name, example: Sensex 1337 CE" className={fieldCls + ' w-full'} />
                            <div className="mt-1 text-[11px] text-slate-500">{svNewExists ? 'A folder with this name already exists, so it will be used (no duplicate folder).' : 'This folder will be created when you confirm. A folder can hold any number of strategies.'}</div>
                          </div>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                        <Tile label="To save" value={svList.length} tone={svList.length ? 'good' : 'warn'} />
                        <Tile label="Net P&L" value={inr(Math.round(svTotals.total))} tone={svTotals.total >= 0 ? 'good' : 'bad'} />
                        <Tile label="Profitable" value={svTotals.wins + ' / ' + svList.length} />
                        <Tile label="Portfolio space" value={svRoom === null ? '...' : (sv.used + ' / ' + PORTFOLIO_MAX)} tone={svRoom !== null && svList.length > svRoom ? 'bad' : 'neutral'} hint={svRoom === null ? 'checking' : svRoom + ' free'} />
                      </div>

                      {svList.length ? (
                        <div>
                          <Lbl>Preview</Lbl>
                          <div className="max-h-44 overflow-auto rounded-lg border border-slate-200">
                            <table className="min-w-full text-[11px]">
                              <thead className="sticky top-0 bg-slate-50 text-left text-slate-600"><tr><th className="px-2 py-1.5">#</th><th className="px-2 py-1.5">Strategy</th><th className="px-2 py-1.5">Trades</th><th className="px-2 py-1.5">P&L</th></tr></thead>
                              <tbody>
                                {svList.slice(0, 8).map((s) => {
                                  const r = rows[s.no]; const f = fieldsOf(s, r);
                                  return <tr key={s.no} className="border-t border-slate-100"><td className="px-2 py-1 font-semibold">{s.no}</td><td className="max-w-[300px] truncate px-2 py-1" title={f.legsTxt}>{f.entry} - {f.exit} | {f.legsTxt}</td><td className="px-2 py-1">{r.res.trades}</td><td className={'px-2 py-1 font-semibold ' + pnlColor(r.res.pnl)}>{inr(r.res.pnl)}</td></tr>;
                                })}
                              </tbody>
                            </table>
                            {svList.length > 8 ? <div className="border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500">+ {svList.length - 8} more</div> : null}
                          </div>
                        </div>
                      ) : null}
                    </>
                  ) : null}

                  {sv.step === 'confirm' ? (
                    <>
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-4 text-[13px] text-indigo-950">
                        You are about to save <b>{svList.length}</b> strateg{svList.length === 1 ? 'y' : 'ies'} into <b>{svFolderName || 'Unfiled'}</b>{sv.folder === '__new__' && !svNewExists ? ' (new folder)' : ''}.
                      </div>
                      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                        <Tile label="Strategies" value={svList.length} />
                        <Tile label="Net P&L" value={inr(Math.round(svTotals.total))} tone={svTotals.total >= 0 ? 'good' : 'bad'} />
                        <Tile label="Profitable" value={svTotals.wins + ' / ' + svList.length} />
                        <Tile label="After saving" value={svRoom === null ? '-' : ((sv.used + svList.length) + ' / ' + PORTFOLIO_MAX)} />
                      </div>
                      <ul className="list-disc space-y-1 pl-5 text-[12px] text-slate-600">
                        <li>Trades, minute MTM and the prompt are saved, same as the Portfolio screen.</li>
                        <li>The same result saved twice replaces itself, so no duplicates.</li>
                        <li>Strategies with 0 trades or failed runs are never saved.</li>
                        <li>You can move, rename or delete them later in My Portfolio.</li>
                      </ul>
                    </>
                  ) : null}

                  {sv.step === 'saving' ? (
                    <div className="py-4">
                      <div className="flex items-baseline gap-3">
                        <span className="text-[26px] font-bold" style={{ color: NAVY }}>{(sv.total ? Math.min(100, Math.round(((sv.done + Object.values(sv.prep || {}).reduce((a, c) => a + (c.size * c.pct) / 100, 0)) / (2 * sv.total)) * 100)) : 0)}%</span>
                        <span className="text-[12px] text-slate-600">{sv.done} of {sv.total} saved to <b>{sv.savedTo || 'Unfiled'}</b></span>
                      </div>
                      <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: (sv.total ? Math.min(100, Math.round(((sv.done + Object.values(sv.prep || {}).reduce((a, c) => a + (c.size * c.pct) / 100, 0)) / (2 * sv.total)) * 100)) : 0) + '%' }} /></div>
                      <SaveWait prep={sv.prep} />
                      <div className="mt-2 text-[11px] text-slate-500">{sv.fail.length ? sv.fail.length + ' failed so far. ' : ''}Keep this tab open until it finishes.</div>
                    </div>
                  ) : null}

                  {sv.step === 'done' ? (
                    <div>
                      <div className={'rounded-lg border p-4 text-[13px] ' + (sv.fail.length ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900')}>
                        <div className="text-[15px] font-bold">{sv.cancelled ? 'Stopped' : sv.fail.length ? 'Saved with some errors' : 'Saved successfully'}</div>
                        <div className="mt-1"><b>{sv.ok}</b> saved to <b>{sv.savedTo || 'Unfiled'}</b>{sv.fail.length ? ', ' : ''}{sv.fail.length ? <b>{sv.fail.length}</b> : null}{sv.fail.length ? ' failed' : ''}{sv.cancelled ? ', the rest were not saved' : ''}. Open My Portfolio to see them.</div>
                      </div>
                      {sv.fail.length ? (
                        <div className="mt-3 max-h-40 space-y-1 overflow-auto">
                          {sv.fail.map((f) => <div key={f.no} className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">#{f.no}: {f.msg}</div>)}
                        </div>
                      ) : null}
                      {sv.fail.length || sv.cancelled ? <div className="mt-2 text-[11px] text-slate-500">Press Save more to try the unsaved ones again. Saved ones are skipped automatically.</div> : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                  {sv.step === 'setup' ? (
                    <>
                      <button type="button" onClick={closeSave} className={btnCls}>Cancel</button>
                      <button type="button" disabled={!svList.length} onClick={svReview} className={btnPrimary + ' ml-auto'} style={{ background: '#4F46E5' }}>Review and confirm</button>
                    </>
                  ) : null}
                  {sv.step === 'confirm' ? (
                    <>
                      <button type="button" onClick={() => setSv((p) => ({ ...p, step: 'setup' }))} className={btnCls}>Back</button>
                      <button type="button" onClick={svRun} className={btnPrimary + ' ml-auto'} style={{ background: '#059669' }}>{'Confirm and save ' + svList.length}</button>
                    </>
                  ) : null}
                  {sv.step === 'saving' ? <button type="button" onClick={() => { svRef.current.cancel = true; }} className={btnDanger + ' ml-auto'}>Stop saving</button> : null}
                  {sv.step === 'done' ? (
                    <>
                      <button type="button" disabled={!saveable.length} onClick={() => setSv((p) => ({ ...p, step: 'setup', src: 'all', err: '' }))} className={btnCls}>Save more</button>
                      <button type="button" onClick={closeSave} className={btnPrimary + ' ml-auto'} style={{ background: NAVY }}>Done</button>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {detail ? (() => { /* FULLVIEW_V1: View / edit opens one strategy in full screen */
            const sKey = detail.orig || detail.raw;
            const before = prevRes && prevRes.key === sKey ? prevRes.res : null;
            const shownRes = detailRow.res || before;
            const stale = !detailRow.res && !!before;
            return (
            <div className="fixed inset-0 z-[10000] flex flex-col bg-slate-100">
              <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-white" style={{ background: NAVY }}>
                <div className="min-w-0 flex-1">
                  <div className="text-[16px] font-bold">Strategy #{detail.no}</div>
                  <div className="truncate text-[12px] text-slate-300" title={fieldsOf(detail, detailRow).legsTxt || ''}>{fieldsOf(detail, detailRow).legsTxt || '-'}</div>
                </div>
                <button type="button" disabled={!prevS} onClick={() => setDetailNo(prevS.no)} className={btnCls}>Prev</button>
                <button type="button" disabled={!nextS} onClick={() => setDetailNo(nextS.no)} className={btnCls}>Next</button>
                <button type="button" onClick={() => setDetailNo(null)} className={btnCls}>Close</button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto lg:flex lg:overflow-hidden">
                <div className="min-w-0 space-y-4 p-4 lg:flex-1 lg:overflow-y-auto">
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <div>
                    <span className={'inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ' + (BADGE[statusOf(detail, detailRow)] || '')}>{statusOf(detail, detailRow)}</span>
                    {detailRow.err ? <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-[12px] text-rose-700">{detailRow.err}</div> : null}
                    {detailRow.used ? <div className="mt-2 text-[11px] text-slate-500">Ran with: {detailRow.used}</div> : null}
                    {detailRow.payloadText ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-[11px] font-semibold text-indigo-600">Exact request sent to the backtest engine</summary>
                        <pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-900 p-2 text-[10px] text-slate-100">{detailRow.payloadText}</pre>
                      </details>
                    ) : null}
                  </div>

                  </div>
                  {shownRes ? <FullMatrix res={shownRes} before={stale ? null : before} stale={stale} /> : (
                    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-4 text-[12px] text-slate-500">No result yet. Press Re-test to fill the matrix.</div>
                  )}
                  <div className="rounded-lg bg-white">
                  {shownRes && shownRes.monthly ? (() => {
                    const mo = shownRes.monthly;
                    const yl = shownRes.yearly || [];
                    const ys = Array.from(new Set(Object.keys(mo).map((k) => k.slice(0, 4)))).sort();
                    const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                    const fm = (v) => (v === undefined || v === null || v === 0 ? '-' : Math.round(v).toLocaleString('en-IN'));
                    return (
                      <div className="rounded-lg border border-slate-200">
                        <div className="px-3 pt-2"><Lbl>Monthly P&L matrix (day basis)</Lbl></div>
                        <div className="overflow-x-auto">
                          <table className="min-w-full text-[12px]">
                            <thead className="bg-slate-50 text-slate-600">
                              <tr><th className="px-2 py-1 text-left">Year</th>{MN.map((m) => <th key={m} className="px-1.5 py-1 text-right">{m}</th>)}<th className="px-2 py-1 text-right">Total</th><th className="px-2 py-1 text-right">Max DD</th><th className="px-2 py-1 text-right">R/MDD</th></tr>
                            </thead>
                            <tbody>
                              {ys.map((y) => {
                                const yr = yl.find((o) => o.y === y) || {};
                                return (
                                  <tr key={y} className="border-t border-slate-100">
                                    <td className="px-2 py-1 font-semibold">{y}</td>
                                    {MN.map((m, i) => { const v = mo[y + '-' + String(i + 1).padStart(2, '0')]; return <td key={m} className={'px-1.5 py-1 text-right tabular-nums ' + (v ? pnlColor(v) : 'text-slate-300')}>{fm(v)}</td>; })}
                                    <td className={'px-2 py-1 text-right font-semibold tabular-nums ' + pnlColor(yr.pnl)}>{fm(yr.pnl)}</td>
                                    <td className="px-2 py-1 text-right tabular-nums text-rose-700">{fm(yr.dd)}</td>
                                    <td className="px-2 py-1 text-right tabular-nums font-semibold">{yr.rm === undefined || yr.rm === null ? '-' : yr.rm}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })() : null}

                  </div>
                  {shownRes && !shownRes.monthly ? <div className="rounded-lg border border-slate-200 bg-white p-3 text-[12px] text-slate-500">This result has no month-wise data. Press Re-test to build the monthly matrix.</div> : null}
                  {detailRow.noTrades ? (() => {
                    const ff = fieldsOf(detail, detailRow);
                    const lastEntry = String(ff.entry || '').split(' / ').pop();
                    return (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-900">
                        <div className="mb-1 font-bold">Why 0 trades? Things to check</div>
                        <div className="space-y-1">
                          {lastEntry >= '15:00' ? <div>Entry {lastEntry} is after 15:00. Bulk now sends cutoff 15:29, so this is allowed. If it is still 0, the backend may block late entries.</div> : null}
                          {weekdays.length || dtes.length ? <div>Weekday / DTE filter is ON ({weekdays.length ? weekdays.join(',') : 'all days'} | DTE {dtes.length ? dtes.join(',') : 'all'}). Only matching days ran. Clear the filters in step 2 to test every day.</div> : null}
                          {/"timeframe":\s*"(?!1m")[^"]+"/.test(String(detailRow.payloadText || '')) ? <div>Timeframe is not 1m in the request above. An exact-time entry (example 13:37 or 15:01) cannot fire on a 15m candle. Set Timeframe to 1m in step 2 and re-test.</div> : null}
                          <div>Check that the date range has trading days with the expiry this strategy needs (current week / next week).</div>
                          <div>Open "Exact request sent to the backtest engine" above and compare entry time, strike and expiry with your prompt.</div>
                        </div>
                      </div>
                    );
                  })() : null}

                  <TweakCompare key={detail.no} signal={cmpSig} onSignalUsed={() => setCmpSig(0)} baseText={detail.orig || detail.raw} variantText={draft} cfg={{ uid, dateMode, fromDate, toDate, timeframe, slippage, weekdays, dtes }} uid={uid} isSubscribed={isSubscribed} disabled={running} />
                  <div className="bg-white">
                  {(() => {
                    const ff = fieldsOf(detail, detailRow);
                    const lt = ff.legTimes || [];
                    const lg = (detailRow.ai && detailRow.ai.legs) || detail.legs.map((l) => l.label);
                    return (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <Lbl>{'Trade timing ' + (detailRow.ai ? '(as the AI read it)' : '(quick preview from the prompt text)')}</Lbl>
                        <div className="flex flex-wrap items-center gap-3">
                          <div><div className="mb-0.5 text-[10px] font-semibold uppercase text-slate-500">Entry</div><TimeChip v={ff.entry} kind="entry" /></div>
                          <span className="text-slate-400">to</span>
                          <div><div className="mb-0.5 text-[10px] font-semibold uppercase text-slate-500">Exit</div><TimeChip v={ff.exit} kind="exit" /></div>
                          <div className="ml-auto text-right"><div className="mb-0.5 text-[10px] font-semibold uppercase text-slate-500">Date</div><div className="text-[12px] font-semibold text-slate-700">{periodOf(detail, detailRow)}</div></div>
                        </div>
                        {lt.length > 0 ? (
                          <div className="mt-2 space-y-1">
                            {lg.map((l, i) => (
                              <div key={i} className="flex items-center gap-2 text-[11px] text-slate-600">
                                <span className="w-44 truncate font-semibold" title={l}>{'Leg ' + (i + 1) + ' ' + l}</span>
                                <TimeChip v={(lt[i] || [])[0] || ff.entry} kind="entry" />
                                <span>to</span>
                                <TimeChip v={(lt[i] || [])[1] || ff.exit} kind="exit" />
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })()}

                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <Lbl>Prompt (edit here, this exact text goes to the AI)</Lbl>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => { try { navigator.clipboard.writeText(draft); flash('ok', 'Prompt copied.'); } catch (e) { flash('err', 'Could not copy.'); } }} className="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline">Copy</button>
                        <button type="button" disabled={!(detail.orig && detail.orig !== draft)} onClick={() => setDraft(detail.orig)} className="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline disabled:opacity-40">Reset to original</button>
                      </div>
                    </div>
                    <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={Math.max(14, Math.min(40, draft.split('\n').length + 3))} spellCheck={false} className="w-full rounded-lg border border-slate-300 p-2.5 bg-white font-mono text-[12.5px] leading-relaxed text-slate-800 outline-none focus:border-indigo-400" />
                    <div className="mt-1 text-[11px] text-slate-400">Sent to the AI: {promptFor(draft).length} characters.</div>
                  </div>

                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <Lbl>How the AI reads this prompt</Lbl>
                      <button type="button" disabled={checkBusy || !draft.trim()} onClick={checkReading} className={btnCls}>{checkBusy ? 'Reading...' : 'Check AI reading (free)'}</button>
                    </div>
                    {detailRow.ai ? (
                      <div className="space-y-1.5 text-[12px] text-slate-700">
                        {detailRow.ai.general ? (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap gap-1.5">
                              {detailRow.ai.general.map((p) => (
                                <span key={p[0]} className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600">{p[0]}: <b className="text-slate-800">{p[1]}</b></span>
                              ))}
                            </div>
                            {detailRow.ai.indicators && detailRow.ai.indicators.length ? <div className="text-[11px] text-slate-600">Indicators: <b>{detailRow.ai.indicators.join(' | ')}</b></div> : null}
                            {detailRow.ai.dateSrc ? <div className="text-[11px] text-slate-500">Dates taken from: <b>{detailRow.ai.dateSrc === 'prompt' ? 'the Period written in the prompt' : detailRow.ai.dateSrc === 'AI' ? 'the AI reading' : 'the From / To in run settings'}</b></div> : null}
                          </div>
                        ) : (
                          <div>Index <b>{detailRow.ai.ticker || '?'}</b> | Entry <b>{detailRow.ai.entry || '?'}</b> | Exit <b>{detailRow.ai.exit || '?'}</b> | Overall MTM SL <b>{detailRow.ai.mtmSL || 'none'}</b> | Overall MTM target <b>{detailRow.ai.mtmTP || 'none'}</b> | Slippage in prompt <b>{detailRow.ai.slip || 'none'}</b></div>
                        )}
                        {detailRow.ai.legs.map((l, i) => (
                          <div key={i} className="rounded border border-slate-200 bg-white px-2 py-1">
                            <div><b>Leg {i + 1}</b> {l}</div>
                            {detailRow.ai.legsFull && detailRow.ai.legsFull[i] ? (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {detailRow.ai.legsFull[i].map((p) => <span key={p[0]} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{p[0]}: <b className="text-slate-800">{p[1]}</b></span>)}
                              </div>
                            ) : null}
                          </div>
                        ))}
                        {aiLines.length ? (
                          <div className="mt-1 space-y-1">
                            {aiLines.map((l, i) => <div key={i} className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] leading-relaxed text-slate-600">{i + 1}. {l}</div>)}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="text-[12px] text-slate-500">Press "Check AI reading" to see what the AI understood. It does not run a backtest and uses no credit.</div>
                    )}
                  </div>
                </div>

                <aside className="flex flex-col border-t border-slate-200 bg-white lg:w-[420px] lg:shrink-0 lg:border-l lg:border-t-0">
                  <div className="min-h-0 flex-1 pt-3 lg:overflow-y-auto">
                    <QuickTweak key={detail.no} text={draft} onChange={setDraft} disabled={running} />
                  </div>
                  <div className="space-y-2 border-t border-slate-200 p-4">
                    {draft !== detail.raw ? <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-800">Prompt changed. Press Re-test to update the matrix.</div> : null}
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" disabled={running || !draft.trim()} onClick={retest} className={btnPrimary} style={{ background: '#4F46E5' }}>{detailRow.status === 'running' ? 'Running ' + (detailRow.pct || 0) + '%' : 'Re-test'}</button>
                      <button type="button" disabled={running || !draft.trim()} onClick={() => setCmpSig((n) => n + 1)} className={btnPrimary} style={{ background: '#059669' }}>Compare</button>
                      <button type="button" disabled={running || !draft.trim()} onClick={() => { const ns = applyEdit(detail.no, draft); if (ns) flash('ok', 'Edit saved for #' + detail.no + '. Press Re-test to run it.'); }} className={btnCls}>Save edit only</button>
                      <button type="button" disabled={running} onClick={() => deleteNos([detail.no])} className={btnDanger}>Delete</button>
                    </div>
                <div className="text-[11px] leading-relaxed text-slate-400">Re-test reads the prompt with the AI again, then runs only this strategy with the settings in step 2. If Fast lane is ticked and the prompt is an exact-time one, it runs in seconds without the AI. {isSubscribed ? 'No credit used (subscribed).' : 'It uses 1 credit.'}{running ? ' A run is in progress, wait or press Stop.' : ''}</div>
                  </div>
                </aside>
              </div>
            </div>
            );
          })() : null}
        </div>
      ) : null}
    </>
  );
}
