// [bulk_runner v3] Bulk strategy checker. Every strategy is read by the SAME AI parser and run with the SAME payload logic as the normal screen (see bulkPipeline.js).
import React, { useState, useRef, useMemo, useEffect } from 'react';
import { deductUserCredit } from '../firebase';
import { collection, doc, getDocs, getCountFromServer, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { buildRun, gzip, fpHash } from './PortfolioView';
import { API, promptFor, prepareRun, previewReading, detectIndex, extractPeriod } from './bulkPipeline'; // [bulk v4]

const STRIKE_STEP = 100; // Sensex strike gap in points (quick preview reader only)
const PNL_KEYS = ['Net Real PnL', 'Net_Real_PnL', 'Net P&L', 'Net PnL', 'Net_PnL'];
const NAVY = '#0B1530';
const MAX_STRATEGIES = 1000;
const PORTFOLIO_MAX = 1000; // keep equal to MAX_SAVED in PortfolioView
const MAX_FOLDERS = 200; // keep equal to MAX_FOLDERS in PortfolioView
const PORTFOLIO_CHUNK = 700000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const DTE_LIST = [0, 1, 2, 3, 4];
const SETTINGS_KEY = 'algosay_bulk_settings_v3';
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
      const noise = !tl || /^[-=_*#~\s]{3,}$/.test(tl) || /^[#*\s]*(strategy|strat|test|case|set|no\.?)\s*[#:.\-]?\s*\d+\s*[:.\-)]?\s*$/i.test(tl);
      if (!noise) {
        if (!/^(entry|leg|risk|exit|stop|target|square|re-?entry|re-?execute)\b/i.test(tl)) starts.push(pEnd + off);
        break;
      }
      off += ln.length + 1;
    }
  }
  starts.sort((a, b) => a - b);
  for (let si = starts.length - 1; si > 0; si--) { if (starts[si] === starts[si - 1]) starts.splice(si, 1); }

  // [bulk v7] free-form text with NO "Entry Rule:" line: one strategy per paragraph (blank line / "Strategy 2" / "---" between them)
  if (!/Entry Rule:/i.test(t)) {
    starts.length = 0;
    const isSep = (l) => { const x = l.trim(); return !x || /^[-=_*#~\s]{3,}$/.test(x) || /^[#*\s]*(strategy|strat|test|case|set|no\.?)\s*[#:.\-]?\s*\d+\s*[:.\-)]?\s*$/i.test(x); };
    const kw = /\b(?:sell|buy|short|long|leg|entry|CE|PE|ATM|ITM|OTM|straddle|strangle)\b/i;
    const closedRe = /square[- ]?off|\bexit\b|\bperiod\b|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2}/i;
    const blocks = [];
    let off = 0;
    let inBlock = false;
    let bStart = 0;
    t.split('\n').forEach((ln) => {
      const sep = isSep(ln);
      if (!sep && !inBlock) { inBlock = true; bStart = off; }
      if (sep && inBlock) { blocks.push([bStart, off]); inBlock = false; }
      off += ln.length + 1;
    });
    if (inBlock) blocks.push([bStart, t.length]);
    let cur = '';
    blocks.forEach((b) => {
      const bt = t.slice(b[0], b[1]);
      if (starts.length && !closedRe.test(cur)) { cur += '\n' + bt; return; }
      if (kw.test(bt)) { starts.push(b[0]); cur = bt; }
      else if (starts.length) cur += '\n' + bt;
    });
  }

  return starts.map((st, k) => {
    const chunk = t.slice(st, k + 1 < starts.length ? starts[k + 1] : t.length);
    const warn = [];

    const em = chunk.match(/entry at\s*(\d{1,2}):(\d{2})/i) || chunk.match(/(?:starts?\s+checking\s+from|checking\s+from)\s*(\d{1,2}):(\d{2})/i) || chunk.match(/entry\s+(?:starts?\s+)?at\s*(\d{1,2}):(\d{2})/i) || chunk.match(/from\s+(\d{1,2}):(\d{2})\s*(?:am|pm)?\s+to/i);
    const xm = chunk.match(/Square-off all open positions at\s*(\d{1,2}):(\d{2})/i) || chunk.match(/square-?\s?off[^\n]*?\bat\s*(\d{1,2}):(\d{2})/i);
    const mm = chunk.match(/Overall MTM Stop Loss\s*(?:Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i) || chunk.match(/(?:total|overall)\s+mtm\s+stop\s*loss\s*(?:of|:|=)?\s*(?:Rs\.?|INR)?\s*([\d,]+(?:\.\d+)?)/i);
    const mt = chunk.match(/Overall MTM Target\s*(?:Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i) || chunk.match(/(?:total|overall)\s+mtm\s+target\s*(?:of|:|=)?\s*(?:Rs\.?|INR)?\s*([\d,]+(?:\.\d+)?)/i);
    const sp = chunk.match(/slippage\s*(?:of|:|=)?\s*(\d+(?:\.\d+)?)\s*%?/i);
    const entry = em ? pad2(em[1]) + ':' + em[2] : '';
    const exit = xm ? pad2(xm[1]) + ':' + xm[2] : '';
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

      const sm = seg.match(/(?:Sell|Short)\s+ATM\s*(?:([+-])\s*(\d+))?/i);
      if (!sm) warn.push('leg ' + (j + 1) + ': strike not found');
      const points = sm && sm[1] ? (sm[1] === '-' ? -1 : 1) * Number(sm[2]) : 0;
      const steps = Math.round(Math.abs(points) / STRIKE_STEP);
      let strikeType = 'ATM';
      if (steps > 0) {
        const lower = points < 0;
        strikeType = mk.type === 'CE' ? (lower ? 'ITM' : 'OTM') : (lower ? 'OTM' : 'ITM');
      }

      const tm = seg.match(/Target:\s*(?:No target|(\d+(?:\.\d+)?)\s*%)/i);
      const sl = seg.match(/Stop Loss:\s*(?:No stop loss|(\d+(?:\.\d+)?)\s*%)/i);
      if (/Target:/i.test(seg) && !tm) warn.push('leg ' + (j + 1) + ': target not understood');
      if (/Stop Loss:/i.test(seg) && !sl) warn.push('leg ' + (j + 1) + ': stop loss not understood');
      const re1 = seg.match(/Re-entry\s*(\d+)x\s*after\s*SL/i);
      const re2 = seg.match(/Re-execute\s*(\d+)x\s*after\s*TP/i);

      const off = points === 0 ? 'ATM' : 'ATM' + (points < 0 ? '-' : '+') + Math.abs(points);
      return {
        type: mk.type,
        strikeType,
        steps,
        target: tm && tm[1] ? Number(tm[1]) : 0,
        stopLoss: sl && sl[1] ? Number(sl[1]) : 0,
        slReentry: re1 ? Number(re1[1]) : 0,
        tgtReexecute: re2 ? Number(re2[1]) : 0,
        label: 'SELL ' + off + ' ' + mk.type,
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

  const hasNet = ledger.some((r) => r && r.net_pnl !== undefined && r.net_pnl !== null);
  return {
    trades: ledger.length,
    pnl: Math.round(total),
    afterCharges: hasNet ? Math.round(ledger.reduce((a, r) => a + num(r.net_pnl), 0)) : null,
    tradeWin: ledger.length ? Math.round((wins / ledger.length) * 100) : null,
    dayWin,
    maxDD: Math.round(dd),
  };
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
  const docId = 'run_' + (sm.recordId || 'x') + '_' + fpHash([sm.ticker, sm.start, sm.end, sm.tradesCount, Math.round(sm.totalPnl), sm.strategyText].join('|'));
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
  if (st === 'done') return 'Done';
  if (st === 'error') return 'Failed';
  if (st === 'stopped') return 'Stopped';
  if (st === 'edited') return 'Edited';
  return st;
};
const GROUPS = { ready: ['Ready', 'Edited'], active: ['Queued', 'Running'], done: ['Done'], failed: ['Failed', 'Stopped'] };
const BADGE = {
  Ready: 'bg-slate-50 text-slate-600 border-slate-200',
  Queued: 'bg-sky-50 text-sky-700 border-sky-200',
  Running: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Done: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Failed: 'bg-rose-50 text-rose-700 border-rose-200',
  Stopped: 'bg-slate-100 text-slate-600 border-slate-300',
  Edited: 'bg-violet-50 text-violet-700 border-violet-200',
};

// before a run: quick preview from the text. after a run (or "Check AI reading"): what the AI really read
const fieldsOf = (s, r) => {
  const ai = r && r.ai;
  if (ai) return { entry: ai.entry || '-', exit: ai.exit || '-', legsTxt: ai.legs.join(' + '), legCount: ai.legs.length, mtmSL: ai.mtmSL ? Number(ai.mtmSL) : 0, ticker: ai.ticker || '?', period: ai.from ? (ai.from === ai.to ? ai.from : ai.from + ' to ' + ai.to) : '-' };
  return { entry: s.entry || '-', exit: s.exit || '-', legsTxt: s.legs.map((l) => l.label).join(' + '), legCount: s.legs.length, mtmSL: s.mtmSL || 0, ticker: s.ticker || '?', period: s.pFrom ? (s.pFrom === s.pTo ? s.pFrom : s.pFrom + ' to ' + s.pTo) : 'from settings' };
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
  ['tradeWin', 'Trade win %'], ['dayWin', 'Day win %'], ['maxDD', 'Max DD'], ['status', 'Status'],
];

const fieldCls = 'border border-slate-300 rounded-lg px-2.5 py-1.5 text-[12px] bg-white text-slate-800 outline-none focus:border-indigo-400 disabled:opacity-60 disabled:bg-slate-50';
const btnCls = 'px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const btnPrimary = 'px-3.5 py-1.5 text-[12px] font-semibold rounded-lg text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const btnDanger = 'px-3 py-1.5 text-[12px] font-semibold rounded-lg bg-white border border-rose-300 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

const Section = ({ n, title, right, children }) => (
  <section className="rounded-xl border border-slate-200 bg-white">
    <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5">
      <span className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ background: NAVY }}>{n}</span>
      <h3 className="text-[13px] font-semibold" style={{ color: NAVY }}>{title}</h3>
      <div className="ml-auto flex items-center gap-2">{right}</div>
    </div>
    <div className="p-4">{children}</div>
  </section>
);
const Lbl = ({ children }) => <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{children}</div>;
const Stat = ({ label, value, cls }) => (
  <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2">
    <div className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
    <div className={'mt-0.5 truncate text-[15px] font-semibold ' + (cls || 'text-slate-800')}>{value}</div>
  </div>
);

export default function BulkStrategyRunner({ user, isSubscribed, userCredits }) {
  const init = useRef(loadSettings()).current;
  const uid = user && user.uid;

  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState([]);
  const [rows, setRows] = useState({});
  const [running, setRunning] = useState(false);
  const [prog, setProg] = useState({ total: 0, finished: 0 });
  const [sel, setSel] = useState(() => new Set());
  const [sort, setSort] = useState({ key: 'no', dir: 1 });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [statusF, setStatusF] = useState('all');
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState('all');
  const [indexF, setIndexF] = useState('all');
  const [scopeIndex, setScopeIndex] = useState('');
  const [startNo, setStartNo] = useState(1);
  const [count, setCount] = useState(10);
  const [fromDate, setFromDate] = useState(init.fromDate || '2026-11-01');
  const [toDate, setToDate] = useState(init.toDate || '2026-11-27');
  const [dateMode, setDateMode] = useState(init.dateMode || 'prompt');
  const [timeframe, setTimeframe] = useState(init.timeframe || 'auto');
  const [conc, setConc] = useState(init.conc || 2);
  const [slippage, setSlippage] = useState(init.slippage || '');
  const [weekdays, setWeekdays] = useState(Array.isArray(init.weekdays) ? init.weekdays : []);
  const [dtes, setDtes] = useState(Array.isArray(init.dtes) ? init.dtes : []);
  const [saveP, setSaveP] = useState(false);
  const [folders, setFolders] = useState([]);
  const [folderSel, setFolderSel] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [notice, setNotice] = useState(null);
  const [detailNo, setDetailNo] = useState(null);
  const [draft, setDraft] = useState('');
  const [checkBusy, setCheckBusy] = useState(false);
  const cancelRef = useRef(false);
  const lastPct = useRef({});
  const startedAt = useRef(0);
  const wakeRef = useRef(null);

  const flash = (type, msg) => setNotice({ type, msg });
  const setRow = (no, patch) => setRows((p) => ({ ...p, [no]: { ...(p[no] || {}), ...patch } }));

  // [bulk v6] Portfolio -> Bulk Check: strategies sent from a Portfolio folder
  const loadRef = useRef(null);
  loadRef.current = (d) => {
    const items = (d && d.items) || [];
    if (!items.length) return;
    if (running) { setOpen(true); flash('err', 'A run is in progress. Wait or press Stop, then send again.'); return; }
    if (parsed.length > 0 && !window.confirm('Bulk Check already has ' + parsed.length + ' strategies. Replace them with ' + items.length + ' from "' + (d.label || 'Portfolio') + '"?')) return;
    const list = items.slice(0, MAX_STRATEGIES).map((it, i) => {
      const txt = String(it.text || '').trim();
      const base = parseStrategies(txt)[0] || { entry: '', exit: '', mtmSL: 0, mtmTP: 0, slip: null, legs: [], warn: [], name: '' };
      const per = extractPeriod(txt) || {};
      return { ...base, no: i + 1, raw: txt, ticker: detectIndex(txt), pFrom: per.from || '', pTo: per.to || '' };
    });
    setText(list.map((s) => s.raw).join('\n\n'));
    setParsed(list);
    setRows({}); setSel(new Set()); setPage(0); setStatusF('all'); setIndexF('all'); setSearch(''); setScope('all'); setDetailNo(null);
    const froms = list.map((s) => s.pFrom).filter(Boolean).sort();
    const tos = list.map((s) => s.pTo).filter(Boolean).sort();
    if (froms.length) setFromDate(froms[0]);
    if (tos.length) setToDate(tos[tos.length - 1]);
    setDateMode('settings');
    setOpen(true);
    flash('ok', 'Loaded ' + list.length + ' strateg' + (list.length === 1 ? 'y' : 'ies') + ' from "' + (d.label || 'Portfolio') + '". Now set the From / To dates in step 2 (they apply to every strategy), then press Run.' + (d.skipped ? ' ' + d.skipped + ' had no saved prompt and were skipped.' : ''));
  };
  useEffect(() => {
    const h = (e) => { if (loadRef.current) loadRef.current(e.detail); };
    window.addEventListener('algosay-bulk-load', h);
    return () => window.removeEventListener('algosay-bulk-load', h);
  }, []);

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
      if (qq && (String(s.no) + ' ' + fieldsOf(s, r).legsTxt).toLowerCase().indexOf(qq) < 0) return false;
      return true;
    });
    return list.sort((a, b) => {
      const x = sortVal(a, rows[a.no], sort.key);
      const y = sortVal(b, rows[b.no], sort.key);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [parsed, rows, statusF, search, sort, indexF]);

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
  const readText = (src) => {
    if (running) return;
    if (Object.keys(rows).length > 0 && !window.confirm('Reading the strategies again clears the results shown below. Continue?')) return;
    const list = parseStrategies(src);
    setRows({}); setSel(new Set()); setPage(0); setStatusF('all'); setSearch(''); setScope('all'); setDetailNo(null);
    if (!list.length) {
      setParsed([]);
      flash('err', 'No strategy found in this text. Write each strategy as its own paragraph and leave a blank line between strategies.');
      return;
    }
    const cut = list.length > MAX_STRATEGIES;
    setParsed(cut ? list.slice(0, MAX_STRATEGIES) : list);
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
    if (!list.length || running) return;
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
    const cost = isSubscribed ? 'no credit (subscribed)' : '1 credit';
    const ask = single
      ? 'Re-test strategy #' + list[0].no + '? The AI reads it again and runs it. This uses ' + cost + '.'
      : 'Run ' + list.length + ' strategies? The AI reads each one first, same as Analyze on the normal screen. This uses ' + cost + ' for the whole run. Keep this tab open until it finishes (you can close this panel, the run continues).';
    if (!window.confirm(ask)) return;
    let folderId = '';
    if (saveP) {
      try { folderId = await resolveFolder(); } catch (e) { flash('err', 'Could not prepare the folder: ' + ((e && e.message) || e)); return; }
    }
    if (!isSubscribed) {
      const done = await deductUserCredit(uid);
      if (!done) { flash('err', 'Could not deduct the credit. Check your connection and try again.'); return; }
    }

    const cfg = { uid, dateMode, fromDate, toDate, timeframe, slippage, weekdays, dtes };
    cancelRef.current = false;
    lastPct.current = {};
    startedAt.current = Date.now();
    setProg({ total: list.length, finished: 0 });
    setRunning(true);
    setNotice(null);
    setRows((p) => {
      const n = { ...p };
      list.forEach((s) => { n[s.no] = { status: 'queued', pct: 0, msg: '', err: '', saved: false, saveErr: '', used: '' }; });
      return n;
    });
    try { if (navigator.wakeLock) wakeRef.current = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }

    let okN = 0;
    let errN = 0;
    const queue = list.slice();
    const worker = async () => {
      while (queue.length && !cancelRef.current) {
        const s = queue.shift();
        setRow(s.no, { status: 'running', pct: 0, stage: 'ai' });
        try {
          const prep = await prepareRun(s.raw, cfg, cancelRef);
          setRow(s.no, { stage: 'run', ai: prep.ai, used: describeCfg(cfg, prep.ai), payloadText: JSON.stringify(prep.payload, null, 1) });
          const aiName = prep.ai.entry + '-' + prep.ai.exit + ' | ' + prep.ai.legs.join(' + ');
          const onRes = saveP ? async (data) => {
            try { await saveToPortfolio(uid, { ...s, name: aiName, raw: prep.prompt }, data, folderId); setRow(s.no, { saved: true, saveErr: '' }); } catch (e) { setRow(s.no, { saveErr: (e && e.message) || 'save failed' }); }
          } : null;
          const r = await runOne(prep.payload, (pct, msg) => {
            const k = Math.floor(pct / 5);
            if (lastPct.current[s.no] !== k) { lastPct.current[s.no] = k; setRow(s.no, { pct, msg }); }
          }, cancelRef, onRes);
          setRow(s.no, { status: 'done', res: r, err: '' });
          okN += 1;
        } catch (e) {
          setRow(s.no, { status: 'error', err: (e && e.message) || 'Failed' });
          errN += 1;
        }
        setProg((p) => ({ ...p, finished: p.finished + 1 }));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(3, Number(conc) || 1)) }, worker));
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
    flash(errN ? 'info' : 'ok', (cancelRef.current ? 'Stopped. ' : 'Finished. ') + okN + ' done, ' + errN + ' failed.');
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
    setParsed((p) => p.map((s) => (s.no === no ? ns : s)));
    setRows((p) => { const n = { ...p }; if (n[no]) n[no] = { status: 'edited' }; return n; });
    return ns;
  };

  const retest = () => {
    if (running) { flash('err', 'A run is in progress. Wait or press Stop first.'); return; }
    const ns = applyEdit(detailNo, draft);
    if (!ns) return;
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

  const elapsed = running ? (Date.now() - startedAt.current) / 1000 : 0;
  const eta = running && prog.finished > 0 ? Math.round((elapsed / prog.finished) * (prog.total - prog.finished)) : null;
  const pct = prog.total ? Math.round((prog.finished / prog.total) * 100) : 0;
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

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-[84px] right-6 z-[89] flex cursor-pointer items-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2.5 text-[13px] font-semibold shadow-[0_8px_24px_rgba(15,27,45,0.25)] transition hover:scale-[1.03] active:scale-[0.98]"
        style={{ color: NAVY }}
        title="Run many strategies at once"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
        Bulk Check
        {running ? <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">{prog.finished}/{prog.total}</span> : null}
      </button>

      {open ? (
        <div className={'fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 ' + (full ? '' : 'p-3 sm:p-6')}>
          <div className={'flex flex-col overflow-hidden bg-[#EEF1F6] shadow-2xl ' + (full ? 'h-full w-full rounded-none' : 'h-[90vh] w-full max-w-6xl rounded-xl')}>
            <div className="shrink-0 text-white" style={{ background: 'linear-gradient(100deg,#070D1F 0%,#0B1530 50%,#0F2547 100%)' }}>
              <div className="flex h-14 items-center gap-3 px-4 md:px-6">
                <div className="leading-tight">
                  <div className="text-[16px] font-bold tracking-tight">Bulk Strategy Check</div>
                  <div className="hidden text-[11px] text-slate-400 sm:block">Same AI reading and same run as the normal screen, for up to {MAX_STRATEGIES} strategies</div>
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
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 md:p-5">
              {notice ? (
                <div className={'flex items-start gap-3 rounded-lg border px-3 py-2 text-[12px] font-medium ' + noticeCls}>
                  <span className="flex-1 break-words">{notice.msg}</span>
                  <button type="button" onClick={() => setNotice(null)} className="cursor-pointer font-bold opacity-70 hover:opacity-100" aria-label="Dismiss">x</button>
                </div>
              ) : null}

              <Section n="1" title="Load strategies" right={<span className="text-[11px] text-slate-500">{detected} strategy block(s) found in the text</span>}>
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
                  <span className="text-[11px] text-slate-500">Accepted: .txt .md .csv .json .docx .log (or drag and drop on the box)</span>
                  <div className="ml-auto flex gap-2">
                    <button type="button" disabled={running || !text.trim()} onClick={() => readText(text)} className={btnPrimary} style={{ background: NAVY }}>Read strategies</button>
                    <button type="button" disabled={running || (!text && !parsed.length)} onClick={clearAll} className={btnDanger}>Clear all</button>
                  </div>
                </div>
                {parsed.length > 0 ? (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[12px] text-slate-700">
                    Found <b>{parsed.length}</b> strategies. Each one is read by the AI when you run it, exactly like pressing Analyze on the normal screen. Open any row to see how the AI read it.
                  </div>
                ) : null}
              </Section>

              <Section n="2" title="Run settings" right={<span className="text-[11px] text-slate-500">Same options as the normal Run</span>}>
                <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[12px] text-slate-700">
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Which dates to test?</div>
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="radio" name="bulkDateMode" disabled={running} checked={dateMode === 'prompt'} onChange={() => setDateMode('prompt')} className="mt-0.5" />
                    <span><b>Use the date written in each strategy</b> (the Period line). If a strategy has no date, the From / To below are used. Same as the normal screen.</span>
                  </label>
                  <label className="mt-1.5 flex cursor-pointer items-start gap-2">
                    <input type="radio" name="bulkDateMode" disabled={running} checked={dateMode === 'settings'} onChange={() => setDateMode('settings')} className="mt-0.5" />
                    <span><b>Use the From / To below for every strategy</b> (the date written in the prompt is ignored).</span>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                  <div><Lbl>{dateMode === 'prompt' ? 'From (only if prompt has no date)' : 'From'}</Lbl><input type="date" disabled={running} value={fromDate} onChange={(e) => { setFromDate(e.target.value); setDateMode('settings'); }} className={fieldCls + ' w-full'} /></div>
                  <div><Lbl>{dateMode === 'prompt' ? 'To (only if prompt has no date)' : 'To'}</Lbl><input type="date" disabled={running} value={toDate} onChange={(e) => { setToDate(e.target.value); setDateMode('settings'); }} className={fieldCls + ' w-full'} /></div>
                  <div>
                    <Lbl>Timeframe</Lbl>
                    <select disabled={running} value={timeframe} onChange={(e) => setTimeframe(e.target.value)} className={fieldCls + ' w-full'}>
                      <option value="auto">Auto (as the AI reads it)</option>
                      <option value="1m">1m</option>
                      <option value="5m">5m</option>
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
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {weekdays.length === 0 && dtes.length === 0 ? 'No filter: every trading day in the date range runs.' : 'Only days matching the selected weekday AND DTE run (faster).'}
                  {slippage === '' ? ' Slippage empty: the AI uses slippage written inside the strategy, otherwise none.' : ' Slippage is % of price, against you on every entry and exit.'}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] font-semibold text-slate-700">
                    <input type="checkbox" checked={saveP} disabled={running} onChange={(e) => setSaveP(e.target.checked)} />
                    Save each result to My Portfolio
                  </label>
                  {saveP ? (
                    <select disabled={running} value={folderSel} onChange={(e) => setFolderSel(e.target.value)} className={fieldCls}>
                      <option value="">Unfiled</option>
                      {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                      <option value="__new__">+ New folder...</option>
                    </select>
                  ) : null}
                  {saveP && folderSel === '__new__' ? <input disabled={running} value={newFolderName} maxLength={40} onChange={(e) => setNewFolderName(e.target.value)} placeholder="New folder name (blank = Bulk date)" className={fieldCls + ' w-56'} /> : null}
                  <span className="text-[11px] text-slate-400">Portfolio holds up to {PORTFOLIO_MAX} strategies.</span>
                </div>
                <p className="mt-2 text-[11px] text-slate-400">Index, legs, strikes, expiry, quantity, SL / target and every other detail come from the AI reading, exactly as on the normal screen. Dates (only when you choose so, or when a strategy has none), filters and slippage come from here.</p>
              </Section>

              <Section
                n="3"
                title="Run and results"
                right={(
                  <>
                    <button type="button" disabled={!parsed.length} onClick={downloadCsv} className={btnCls}>Download CSV</button>
                    <button type="button" disabled={running || !Object.keys(rows).length} onClick={clearResults} className={btnDanger}>Clear results</button>
                  </>
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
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
                  <button type="button" disabled={running || !scopeList.length} onClick={() => run(scopeList, false)} className={btnPrimary} style={{ background: '#4F46E5' }}>
                    Run {scopeList.length} {scopeList.length === 1 ? 'strategy' : 'strategies'}
                  </button>
                  {running ? <button type="button" onClick={() => { cancelRef.current = true; }} className={btnDanger}>Stop</button> : null}
                  <span className="text-[11px] text-slate-500">{isSubscribed ? 'Subscribed: no credit used.' : 'Uses 1 credit for the whole run.'}</span>
                </div>

                {running || prog.total ? (
                  <div className="mt-3">
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: pct + '%' }} /></div>
                    <div className="mt-1 text-[11px] text-slate-500">{prog.finished} of {prog.total} finished{running ? ' | time left about ' + fmtEta(eta) : ''}</div>
                  </div>
                ) : null}

                {parsed.length ? (
                  <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                    <Stat label="Strategies" value={parsed.length} />
                    <Stat label="Done" value={stats.done} cls="text-emerald-700" />
                    <Stat label="Failed" value={stats.error + stats.stopped} cls={stats.error + stats.stopped ? 'text-rose-700' : ''} />
                    <Stat label="Running / queued" value={stats.active} />
                    <Stat label="Best P&L" value={stats.bestNo !== null ? '#' + stats.bestNo + '  ' + inr(stats.bestPnl) : '-'} cls="text-emerald-700" />
                    <Stat label="Worst P&L" value={stats.worstNo !== null ? '#' + stats.worstNo + '  ' + inr(stats.worstPnl) : '-'} cls="text-rose-700" />
                  </div>
                ) : null}

                {parsed.length ? (
                  <>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <div className="flex w-full flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Index wise</span>
                        <button type="button" onClick={() => { setIndexF('all'); setPage(0); }} className={chip(indexF === 'all', 'bg-slate-800 text-white border-slate-800')}>All {parsed.length}</button>
                        {indexStats.map((o) => (
                          <button key={o.name} type="button" onClick={() => { setIndexF(o.name); setPage(0); }} className={chip(indexF === o.name, 'bg-indigo-50 text-indigo-700 border-indigo-300')} title={o.name + ': ' + o.n + ' strategies, ' + o.done + ' done, ' + o.failed + ' failed'}>
                            {o.name} {o.n}{o.done ? ' | done ' + o.done + ' | P&L ' + inr(Math.round(o.pnl)) : ''}
                          </button>
                        ))}
                      </div>
                      <select value={statusF} onChange={(e) => { setStatusF(e.target.value); setPage(0); }} className={fieldCls}>
                        <option value="all">All status</option>
                        <option value="ready">Ready</option>
                        <option value="active">Queued / running</option>
                        <option value="done">Done</option>
                        <option value="failed">Failed / stopped</option>
                      </select>
                      <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Search # or legs (example: OTM 2 CE)" className={fieldCls + ' w-64'} />
                      <span className="text-[11px] text-slate-500">{view.length} shown</span>
                      {sel.size ? (
                        <div className="ml-auto flex items-center gap-2">
                          <span className="text-[12px] font-semibold text-slate-700">{sel.size} selected</span>
                          <button type="button" disabled={running} onClick={() => deleteNos(Array.from(sel))} className={btnDanger}>Delete selected</button>
                          <button type="button" onClick={() => setSel(new Set())} className={btnCls}>Unselect</button>
                        </div>
                      ) : null}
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
                              <tr key={s.no} onClick={() => setDetailNo(s.no)} className={'cursor-pointer border-t border-slate-100 hover:bg-indigo-50/50 ' + (lab === 'Failed' ? 'bg-rose-50/40' : sel.has(s.no) ? 'bg-indigo-50/60' : '')}>
                                <td className="px-2 py-1.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(s.no)} onChange={() => toggleOne(s.no)} /></td>
                                <td className="px-2 py-1.5 font-semibold">{s.no}</td>
                                <td className={'px-2 py-1.5 font-semibold ' + (f.ticker === '?' ? 'text-rose-600' : 'text-slate-800')} title={f.ticker === '?' ? 'Index not written in this strategy. The AI will guess.' : ''}>{f.ticker}</td>
                                <td className="whitespace-nowrap px-2 py-1.5" title={r.ai ? 'Date this strategy was read / run with' : dateMode === 'settings' ? 'From / To of run settings' : 'Date written in the strategy'}>{periodOf(s, r)}</td>
                                <td className="px-2 py-1.5">{f.entry}</td>
                                <td className="px-2 py-1.5">{f.exit}</td>
                                <td className="max-w-[300px] truncate whitespace-nowrap px-2 py-1.5" title={f.legsTxt}>{f.legsTxt || '-'}</td>
                                <td className="px-2 py-1.5">{f.mtmSL || '-'}</td>
                                <td className="px-2 py-1.5">{x.trades ?? '-'}</td>
                                <td className={'px-2 py-1.5 font-semibold ' + pnlColor(x.pnl)}>{inr(x.pnl)}</td>
                                <td className={'px-2 py-1.5 ' + pnlColor(x.afterCharges)}>{inr(x.afterCharges)}</td>
                                <td className="px-2 py-1.5">{x.tradeWin ?? '-'}</td>
                                <td className="px-2 py-1.5">{x.dayWin ?? '-'}</td>
                                <td className="px-2 py-1.5 text-rose-700">{inr(x.maxDD)}</td>
                                <td className="whitespace-nowrap px-2 py-1.5">
                                  <span className={'inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ' + (BADGE[lab] || '')} title={r.err || ''}>{lab === 'Running' ? (r.stage === 'ai' ? 'AI reading' : 'Running ' + (r.pct || 0) + '%') : lab}</span>
                                  {lab === 'Done' && r.saved ? <span className="ml-1 text-[10px] font-semibold text-emerald-700">saved</span> : null}
                                  {lab === 'Done' && r.saveErr ? <span className="ml-1 text-[10px] font-semibold text-rose-700" title={r.saveErr}>not saved</span> : null}
                                  {lab === 'Failed' ? <span className="ml-1 text-[10px] text-rose-700">{String(r.err || '').slice(0, 40)}</span> : null}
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
                    <p className="mt-1 text-[11px] text-slate-500">Entry, Exit, Legs and MTM SL are a quick preview from the text until the AI has read the strategy; after that they show what the AI read. P&L is the sum of the trade ledger. Click a row to see and edit its prompt. Results stay here until you refresh the page.</p>
                  </>
                ) : (
                  <p className="mt-3 text-[12px] text-slate-500">Load strategies in step 1 and press Read strategies. They will appear here.</p>
                )}
              </Section>
            </div>
          </div>

          {detail ? (
            <div className="fixed inset-0 z-[10000] flex justify-end bg-black/30" onClick={() => setDetailNo(null)}>
              <div className="flex h-full w-full max-w-[600px] flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-bold" style={{ color: NAVY }}>Strategy #{detail.no}</div>
                    <div className="truncate text-[11px] text-slate-500">{fieldsOf(detail, detailRow).entry} - {fieldsOf(detail, detailRow).exit} | {fieldsOf(detail, detailRow).legsTxt || '-'}</div>
                  </div>
                  <button type="button" disabled={!prevS} onClick={() => setDetailNo(prevS.no)} className={btnCls}>Prev</button>
                  <button type="button" disabled={!nextS} onClick={() => setDetailNo(nextS.no)} className={btnCls}>Next</button>
                  <button type="button" onClick={() => setDetailNo(null)} aria-label="Close" className="cursor-pointer rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-100">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
                  </button>
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto p-4">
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

                  {detailRow.res ? (
                    <div className="grid grid-cols-3 gap-2">
                      <Stat label="Trades" value={detailRow.res.trades} />
                      <Stat label="P&L" value={inr(detailRow.res.pnl)} cls={pnlColor(detailRow.res.pnl)} />
                      <Stat label="After charges" value={inr(detailRow.res.afterCharges)} cls={pnlColor(detailRow.res.afterCharges)} />
                      <Stat label="Trade win %" value={detailRow.res.tradeWin ?? '-'} />
                      <Stat label="Day win %" value={detailRow.res.dayWin ?? '-'} />
                      <Stat label="Max DD" value={inr(detailRow.res.maxDD)} cls="text-rose-700" />
                    </div>
                  ) : null}

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <Lbl>Prompt (edit here, this exact text goes to the AI)</Lbl>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => { try { navigator.clipboard.writeText(draft); flash('ok', 'Prompt copied.'); } catch (e) { flash('err', 'Could not copy.'); } }} className="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline">Copy</button>
                        <button type="button" disabled={!(detail.orig && detail.orig !== draft)} onClick={() => setDraft(detail.orig)} className="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline disabled:opacity-40">Reset to original</button>
                      </div>
                    </div>
                    <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={13} spellCheck={false} className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[11px] text-slate-800 outline-none focus:border-indigo-400" />
                    <div className="mt-1 text-[11px] text-slate-400">Sent to the AI: {promptFor(draft).length} characters.</div>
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

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-3">
                  <button type="button" disabled={running || !draft.trim()} onClick={retest} className={btnPrimary} style={{ background: '#4F46E5' }}>Re-test this strategy</button>
                  <button type="button" disabled={running || !draft.trim()} onClick={() => { const ns = applyEdit(detail.no, draft); if (ns) flash('ok', 'Edit saved for #' + detail.no + '. Press Re-test to run it.'); }} className={btnCls}>Save edit only</button>
                  <button type="button" disabled={running} onClick={() => deleteNos([detail.no])} className={btnDanger + ' ml-auto'}>Delete</button>
                </div>
                <div className="px-4 pb-3 text-[11px] text-slate-400">Re-test reads the prompt with the AI again, then runs only this strategy with the settings in step 2. {isSubscribed ? 'No credit used (subscribed).' : 'It uses 1 credit.'}{running ? ' A run is in progress, wait or press Stop.' : ''}</div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
