// [replay_player v24 novoicevideo]
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ReferenceDot } from 'recharts';

// [replay_player v16] (v16: video hook on the intro card, call-to-action on the end card, clearer disclaimer, reel-ready defaults in the sheet, copy caption button)
// [replay_player v15] (v15: embedded prop for the full-screen sheet - no duplicate title, taller chart, bigger numbers, export closed by default)
// [replay_player v14] (v14: no order comments - only profit / loss special moments; closing profit / loss + 'See you tomorrow' is a real comment at the last minute (screen + voice); flat-line check under the chart)
// [replay_player v13] (v13: HYBRID sync - chart slows while a comment is spoken so every comment completes in sync with the chart, at any speed and any number of trades; chart stops exactly at each comment minute; closing line plays after the last comment, nothing is cut; same in video export)
// [replay_player v12] (v12: voice always in sync with chart - new line interrupts old one, stale lines skipped, chart end cancels backlog and speaks only a short closing line; defaultOpen prop for the Day Replay panel)
// [replay_player v11] (v11: closing line = exact profit / loss at close time + 'See you tomorrow', in live replay and in video)
// [replay_player v10] (v10: speed 7x added and default, male voice preferred, timeline shows only comments that already happened)
// [replay_player v9] Day replay: light theme, narration in English / Hindi, live voice-over.
// v9 changes:
//  - minimum 10 comments (live + video). If there are not enough orders, MTM moments
//    (new high / new low / green-red turn / profit giveback / comeback) fill the gap
//  - comments describe ONLY what is already live on the chart (no future talk), with the current MTM
//  - cinematic, emotional lines: loss = shock / fear, profit = joy (2 variants per type, EN + HI)
//  - Indian English (en-IN) voice auto-picked, plus a voice dropdown to choose any local voice
//  - voice tone changes with emotion (pitch + speed); stale lines are skipped so voice never lags behind
//  - video export uses the same voice + emotion
// v8 (kept): Tamil removed, chart never stops for the voice, no CE / PE tags in video, crisp MTM text, 10x speed

// [replay_player v18 caption] (v18: subtitle caption on the chart + editable post caption)
// [replay_player v21 smooth] [replay_player v20 savevideo] [replay_player v19 flowvideo] (v19: video export runs at one constant speed, no slow-down / stop at comments)
// [replay_player v17 autoflow] (v17: autoPlay + onFinish props for Replay Studio, shared exports for Equity replay)
// [logo v1] AlgoSay logo for the video canvas (falls back to the old 'A' box if the image is not loaded)
let LOGO_IMG = null;
let LOGO_OK = false;
if (typeof window !== 'undefined') {
  LOGO_IMG = new window.Image();
  LOGO_IMG.onload = () => { LOGO_OK = true; };
  LOGO_IMG.src = '/image/logo.png';
}
export const drawLogo = (ctx, x, y, size, radius) => {
  if (!LOGO_OK || !LOGO_IMG) return false;
  try {
    const nw = LOGO_IMG.naturalWidth || 1;
    const nh = LOGO_IMG.naturalHeight || 1;
    const s = Math.min(nw, nh);
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, size, size, radius); else ctx.rect(x, y, size, size);
    ctx.clip();
    ctx.drawImage(LOGO_IMG, (nw - s) / 2, (nh - s) / 2, s, s, x, y, size, size);
    ctx.restore();
    return true;
  } catch (e) {
    try { ctx.restore(); } catch (e2) { /* ignore */ }
    return false;
  }
};
const SPEEDS = [1, 5, 7, 10, 20, 60];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LIVE_COMMENTS = 10;
const SLOW_FACTOR = 0.15; // chart speed while a comment is being spoken (slow motion)
const VID_SECS = [15, 30, 60, 90];
const videoCount = (sec) => Math.max(6, Math.round(sec / 4));

const pick = (t, keys) => {
  for (const k of keys) {
    if (t[k] !== undefined && t[k] !== null && t[k] !== '') return t[k];
  }
  return undefined;
};

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

const sideOf = (t) => {
  const lid = String(pick(t, ['Leg_ID', 'Leg ID']) ?? '').split('_')[0].toUpperCase();
  if (lid === 'BUY' || lid === 'SELL') return lid;
  for (const k of ['Position', 'Action', 'Direction', 'Side']) {
    const v = String(t[k] ?? '').toUpperCase();
    if (v === 'BUY' || v === 'LONG') return 'BUY';
    if (v === 'SELL' || v === 'SHORT') return 'SELL';
  }
  return '';
};

const dateKeyOf = (s) => {
  const str = String(s ?? '');
  const m = str.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(str);
  if (isNaN(d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const minOf = (s) => {
  const m = String(s ?? '').match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const hhmm = (m) => {
  const r = Math.round(m);
  return String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
};

const inr = (n) => (n < 0 ? '-' : n > 0 ? '+' : '') + '\u20B9' + Math.round(Math.abs(n)).toLocaleString('en-IN');
const absInr = (n) => '\u20B9' + Math.round(Math.abs(n)).toLocaleString('en-IN');

const compact = (n) => {
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e5) return s + (a / 1e5).toFixed(1) + 'L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'k';
  return s + Math.round(a);
};

const dowOf = (key) => {
  const d = new Date(key + 'T00:00:00');
  return isNaN(d) ? '' : DOW[d.getDay()];
};

const toSeries = (rec, key) => {
  if (!rec || !Array.isArray(rec[key])) return [];
  return rec[key]
    .filter(([, v]) => v !== null && v !== '') // an empty value must not be drawn as 0
    .map(([t, v]) => ({ m: minOf(t), v: Number(v) }))
    .filter((p) => p.m !== null && Number.isFinite(p.v));
};

const valueAt = (arr, m) => {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].m <= m) return arr[i].v;
  }
  return null;
};

const range = (arr) => {
  if (!arr.length) return [0, 1];
  let lo = Infinity;
  let hi = -Infinity;
  arr.forEach((p) => {
    if (p.v < lo) lo = p.v;
    if (p.v > hi) hi = p.v;
  });
  const pad = Math.max(0.5, (hi - lo) * 0.1);
  return [lo - pad, hi + pad];
};

const parseTrades = (ledger) => {
  const byDay = {};
  (Array.isArray(ledger) ? ledger : []).forEach((t, i) => {
    if (!t || typeof t !== 'object') return;
    const entryRaw = pick(t, ['Entry_Time', 'Entry Time']);
    const exitRaw = pick(t, ['Exit_Time', 'Exit Time']);
    const et = minOf(entryRaw);
    const xt = minOf(exitRaw);
    if (et === null || xt === null) return;
    const dk = dateKeyOf(entryRaw) || dateKeyOf(pick(t, ['Date', 'Trade Date', 'date']));
    if (!dk) return;
    const side = sideOf(t);
    const ep = num(pick(t, ['Entry_Price', 'Entry Price']));
    const xp = num(pick(t, ['Exit_Price', 'Exit Price']));
    const qty = num(pick(t, ['Qty', 'Quantity', 'qty']));
    const sign = side === 'BUY' ? 1 : -1;
    const gross = num(pick(t, ['Gross PnL (No Tax)', 'Gross PnL', 'Gross_PnL']));
    const realized = gross !== null ? gross : (ep !== null && xp !== null && qty !== null ? sign * (xp - ep) * qty : 0);
    if (!byDay[dk]) byDay[dk] = [];
    byDay[dk].push({
      id: i,
      sym: String(pick(t, ['Ticker', 'Symbol', 'ticker', 'symbol']) ?? ''),
      side, qty, ep, xp, et, xt, realized,
      reason: String(pick(t, ['Exit_Reason', 'Reason']) ?? ''),
    });
  });
  Object.values(byDay).forEach((a) => a.sort((p, q) => p.et - q.et || p.id - q.id));
  return byDay;
};

// ---------- narration (EN / HI), voice, pro video export ----------
const WM_NAME = 'AlgoSay';
const WM_SITE = 'algosay.com';
const ASPECTS = { '16:9': { w: 1920, h: 1080 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 } };
const QUALITY = {
  '1080p': { s: 1, br: 14e6 },
  '1440p': { s: 4 / 3, br: 24e6 },
  '2160p': { s: 2, br: 46e6 },
};
const VLANG = { en: 'en-IN', hi: 'hi-IN' };
const VNAME = { en: 'English', hi: 'Hindi' };

// Voice emotion: pitch + speed per comment tone
const TONES = {
  intro: { rate: 1.18, pitch: 1.1 },
  neutral: { rate: 1.15, pitch: 1.0 },
  win: { rate: 1.22, pitch: 1.2 },
  bigwin: { rate: 1.3, pitch: 1.32 },
  tense: { rate: 1.1, pitch: 0.9 },
  loss: { rate: 1.05, pitch: 0.85 },
  shock: { rate: 1.0, pitch: 0.72 },
};

const normLang = (l) => String(l || '').replace('_', '-').toLowerCase();
const VOICE_PREF = /neerja|prabhat|heera|ravi|swara|madhur|rishi|veena|kalpana|hemant|google/i;
// male voices are preferred (Prabhat / Ravi / Hemant / Madhur / Rishi ...); female names are pushed to the end
const MALE_RE = /prabhat|ravi|hemant|madhur|rishi|\bmale\b|david|mark|james|george|daniel|aaron|ryan|guy|alex|fred/i;
const FEMALE_RE = /neerja|heera|swara|veena|kalpana|female|zira|samantha|karen|moira|tessa|susan|hazel|aria|jenny/i;

// All voices for a language. Indian voices (en-IN / hi-IN) come first, then other regional ones.
const voicesFor = (lang) => {
  try {
    if (typeof window === 'undefined' || !window.speechSynthesis) return [];
    const vs = window.speechSynthesis.getVoices();
    const want = (VLANG[lang] || 'en-IN').toLowerCase();
    const exact = vs.filter((v) => normLang(v.lang) === want);
    const others = vs.filter((v) => normLang(v.lang).startsWith(lang) && normLang(v.lang) !== want);
    return exact.concat(others);
  } catch (e) {
    return [];
  }
};

// Auto pick: chosen name -> Indian natural/neural -> known Indian voice names -> local voice -> first
const pickVoice = (lang, name) => {
  const list = voicesFor(lang);
  if (!list.length) return null;
  if (name) {
    const f = list.find((v) => v.name === name);
    if (f) return f;
  }
  const want = (VLANG[lang] || 'en-IN').toLowerCase();
  const ind = list.filter((v) => normLang(v.lang) === want);
  const base = ind.length ? ind : list;
  const males = base.filter((v) => MALE_RE.test(v.name) && !FEMALE_RE.test(v.name));
  const pool = males.length ? males : base;
  return (
    pool.find((v) => /natural|neural|online/i.test(v.name)) ||
    pool.find((v) => VOICE_PREF.test(v.name)) ||
    pool.find((v) => v.localService) ||
    pool[0]
  );
};

// Voice (browser text-to-speech) - queued, never cut. busy.n = number of lines still being spoken.
const busy = { n: 0, gen: 0 };
const alive = new Set(); // Chrome can silently drop a queued line if nothing holds a reference to it
const isSpeaking = () => busy.n > 0;

// opts: { queue, tone, voiceName, maxQueue }  (maxQueue: skip the line if that many are already waiting, so voice never lags)
const speakText = (text, lang, opts = {}) => {
  try {
    if (typeof window === 'undefined' || !window.speechSynthesis || !text) return false;
    const { queue = true, tone: toneKey = 'neutral', voiceName = '', maxQueue = 0 } = opts;
    const synth = window.speechSynthesis;
    if (!queue) {
      synth.cancel();
      busy.gen += 1;
      busy.n = 0;
    }
    if (maxQueue && busy.n >= maxQueue) return false;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = VLANG[lang] || 'en-IN';
    const v = pickVoice(lang, voiceName);
    if (v) {
      u.voice = v;
      u.lang = v.lang || u.lang;
    }
    const tp = TONES[toneKey] || TONES.neutral;
    u.rate = tp.rate;
    u.pitch = tp.pitch;
    const myGen = busy.gen;
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      alive.delete(u);
      if (myGen === busy.gen) busy.n = Math.max(0, busy.n - 1);
    };
    u.onend = fin;
    u.onerror = fin;
    setTimeout(fin, Math.min(12000, 1200 + (text.length * 85) / Math.max(0.5, tp.rate))); // safety: if the browser never says 'ended'
    busy.n += 1;
    alive.add(u);
    synth.resume();
    synth.speak(u);
    return true;
  } catch (e) {
    return false;
  }
};

const stopSpeech = () => {
  try {
    busy.gen += 1;
    busy.n = 0;
    if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
  } catch (e) { /* ignore */ }
};

const NEG = { en: 'minus ', hi: '\u092E\u093E\u0907\u0928\u0938 ' };
const RUP = { en: ' rupees', hi: ' \u0930\u0941\u092A\u092F\u0947' };
const amtSay = (v, lang) => (v < 0 ? NEG[lang] : '') + Math.round(Math.abs(v));
const fill = (tpl, vals) => tpl.replace(/\{(\w+)\}/g, (_, k) => (vals[k] !== undefined ? vals[k] : ''));

// Only MTM moments (no order comments). Each key has 2 variants: [text on screen, text spoken].
const TPL = {
  en: {
    newPeak: [['New high! {res} {amt}!', 'New high! {res} {amt}!'], ['Climbing! New high, {res} {amt}!', 'Climbing fast! New high, {res} {amt}!']],
    newLow: [['New low! {res} {amt}.', 'Danger! New low. {res} {amt}.'], ['Falling! New low, {res} {amt}.', 'Falling hard! New low, {res} {amt}.']],
    turnProfit: [['Into profit! {res} {amt}!', 'Into profit! {res} {amt}!'], ['Back in green! {res} {amt}!', 'Back in the green! {res} {amt}!']],
    turnLoss: [['Into loss. {res} {amt}.', 'Red alert! Into loss. {res} {amt}.'], ['Slipped into red. {res} {amt}.', 'Slipped into the red. {res} {amt}.']],
    giveback: [['Profit melting! {res} {amt} now.', 'Profit is melting! {res} {amt} now.'], ['Gains slipping! {res} {amt} now.', 'Gains are slipping! {res} {amt} now.']],
    recover: [['Comeback! {res} {amt} now.', 'What a comeback! {res} {amt} now.'], ['Recovering! {res} {amt} now.', 'Recovering well! {res} {amt} now.']],
  },
  hi: {
    newPeak: [['Naya high! {res} {amt}!', 'नया हाई! {res} {amt}!'], ['Tezi se upar! {res} {amt}!', 'तेज़ी से ऊपर! {res} {amt}!']],
    newLow: [['Naya low! {res} {amt}.', 'नया लो! {res} {amt}।'], ['Gir raha hai! {res} {amt}.', 'गिर रहा है! {res} {amt}।']],
    turnProfit: [['Profit me aa gaye! {res} {amt}!', 'ग्रीन हो गया! {res} {amt}!'], ['Zero cross! {res} {amt}!', 'ज़ीरो क्रॉस! {res} {amt}!']],
    turnLoss: [['Loss me chale gaye. {res} {amt}.', 'रेड अलर्ट! {res} {amt}।'], ['Red me phisal gaya! {res} {amt}.', 'रेड में फिसल गया! {res} {amt}।']],
    giveback: [['Profit pighal raha hai! {res} {amt}.', 'मुनाफ़ा पिघल रहा है! {res} {amt}।'], ['Profit haath se ja raha hai! {res} {amt}.', 'मुनाफ़ा हाथ से जा रहा है! {res} {amt}।']],
    recover: [['Kya comeback! {res} {amt}!', 'क्या कमबैक! {res} {amt}!'], ['Recovery! {res} {amt}.', 'रिकवरी! {res} {amt}।']],
  },
};
const RES_N = { en: { p: 'Profit', l: 'Loss' }, hi: { p: 'Profit', l: 'Loss' } };
const RES_S = { en: { p: 'profit', l: 'loss' }, hi: { p: 'मुनाफ़ा', l: 'नुकसान' } };

// spoken clock time, e.g. 15:30 -> "3:30 P M" / "3:30 बजे"
const timeSay = (m, lang) => {
  const r = Math.round(m);
  const h = Math.floor(r / 60);
  const mi = r % 60;
  const h12 = ((h + 11) % 12) + 1;
  const clock = mi ? `${h12}:${String(mi).padStart(2, '0')}` : `${h12}`;
  return lang === 'hi' ? `${clock} \u092C\u091C\u0947` : `${clock} ${h >= 12 ? 'P M' : 'A M'}`;
};

// Closing line (short, so it ends right when the chart ends): exact profit / loss at the closing time, then "See you tomorrow"
const finalSayText = (v, lang, endM) => {
  const t = timeSay(endM === undefined ? 930 : endM, lang);
  const amt = Math.round(Math.abs(v));
  if (lang === 'hi') {
    return v >= 0
      ? `\u0926\u093F\u0928 \u0916\u0924\u094D\u092E, ${t}\u0964 \u092B\u093E\u0907\u0928\u0932 \u092E\u0941\u0928\u093E\u092B\u093C\u093E ${amt} \u0930\u0941\u092A\u092F\u0947! \u0915\u0932 \u092E\u093F\u0932\u0924\u0947 \u0939\u0948\u0902!`
      : `\u0926\u093F\u0928 \u0916\u0924\u094D\u092E, ${t}\u0964 \u092B\u093E\u0907\u0928\u0932 \u0928\u0941\u0915\u0938\u093E\u0928 ${amt} \u0930\u0941\u092A\u092F\u0947\u0964 \u0915\u0932 \u092E\u093F\u0932\u0924\u0947 \u0939\u0948\u0902!`;
  }
  return v >= 0
    ? `Day closed at ${t}. Final profit, ${amt} rupees. See you tomorrow!`
    : `Day closed at ${t}. Final loss, ${amt} rupees. See you tomorrow!`;
};

// Builds the comments from the minute-wise MTM only: new high, new low, into profit / loss,
// profit giveback, comeback. The last comment is always the closing profit / loss at the last minute.
// Every comment is about something that has ALREADY happened at that minute (live).
const buildNarration = (pts, lang, maxN = LIVE_COMMENTS) => {
  const L = TPL[lang] ? lang : 'en';
  if (!pts.length) return [];
  const first = pts[0].m;
  const endM = pts[pts.length - 1].m;
  const finalV = pts[pts.length - 1].v;
  const amp = Math.max(1, ...pts.map((p) => Math.abs(p.v)));
  const hiV = Math.max(...pts.map((p) => p.v));
  const loV = Math.min(...pts.map((p) => p.v));
  const TONE = { newPeak: 'win', turnProfit: 'bigwin', recover: 'win', newLow: 'shock', turnLoss: 'shock', giveback: 'tense' };
  const BASE = { turnProfit: 60, turnLoss: 60, giveback: 55, recover: 55, newPeak: 40, newLow: 40 };
  const cands = [];
  let pk = 0;
  let lw = 0;
  let annPk = 0;
  let annLw = 0;
  let side = 0; // +1 in profit, -1 in loss (tiny moves around zero are ignored)
  let gbDone = false;
  let rcDone = false;
  pts.forEach((p) => {
    const cv = p.v;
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
    if (!st || p.m >= endM - 2) return;
    const score = (dayHigh || dayLow ? 100 : BASE[st]) + 30 * (Math.abs(cv) / amp);
    cands.push({ m: p.m, st, v: cv, score });
  });

  // keep the most important ones, spread out so the voice never piles up
  const gap = Math.max(5, (endM - first) / (maxN * 2));
  const chosen = [];
  cands.sort((p, q) => q.score - p.score).forEach((c) => {
    if (chosen.length >= maxN - 1) return;
    if (chosen.some((x) => Math.abs(x.m - c.m) < gap)) return;
    chosen.push(c);
  });
  chosen.sort((p, q) => p.m - q.m);

  let vi = 0;
  const out = chosen.map((c) => {
    const t = TPL[L][c.st][(vi++) % 2];
    const pr = c.v >= 0 ? 'p' : 'l';
    return {
      m: c.m, kind: 'MOMENT', state: c.st, tone: TONE[c.st],
      pnl: c.v >= 0 && c.st !== 'giveback' ? 1 : -1,
      narr: fill(t[0], { res: RES_N[L][pr], amt: absInr(c.v) }),
      say: fill(t[1], { res: RES_S[L][pr], amt: amtSay(Math.abs(c.v), L) + RUP[L] }),
    };
  });

  const win = finalV >= 0;
  out.push({
    m: endM, kind: 'CLOSE', state: 'close', tone: win ? 'bigwin' : 'loss', pnl: win ? 1 : -1,
    narr: L === 'hi'
      ? `Din khatam ${hhmm(endM)}. Final ${win ? 'profit' : 'loss'} ${absInr(finalV)}. Kal milte hain!`
      : `Day closed at ${hhmm(endM)}. Final ${win ? 'profit' : 'loss'} ${absInr(finalV)}. See you tomorrow!`,
    say: finalSayText(finalV, L, endM),
  });
  return out;
};

// Flat stretches (MTM unchanged for 3+ minutes) and minutes missing from the data
const flatCheck = (arr, trades) => {
  const flats = [];
  let missing = 0;
  let i = 0;
  for (let k = 1; k < arr.length; k++) missing += Math.max(0, arr[k].m - arr[k - 1].m - 1);
  while (i < arr.length) {
    let j = i;
    while (j + 1 < arr.length && Math.abs(arr[j + 1].v - arr[i].v) < 0.005) j++;
    const a = arr[i].m;
    const b = arr[j].m;
    if (b - a >= 3) flats.push({ a, b, open: trades.some((t) => t.et < b && t.xt > a) });
    i = j + 1;
  }
  return { flats, missing };
};

// ---------- audio: soft music bed + gentle sound effects (captured into the video) ----------
const tone = (actx, dest, { f, f2, t0, dur, type = 'sine', g = 0.05 }) => {
  const o = actx.createOscillator();
  const gn = actx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  gn.gain.setValueAtTime(0.0001, t0);
  gn.gain.exponentialRampToValueAtTime(g, t0 + 0.04);
  gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(gn);
  gn.connect(dest);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
};

const playSfx = (actx, dest, kind, pnl) => {
  try {
    const t = actx.currentTime + 0.01;
    if (kind === 'ENTRY') {
      tone(actx, dest, { f: 740, t0: t, dur: 0.22, g: 0.035 });
    } else if (pnl >= 0) {
      tone(actx, dest, { f: 784, t0: t, dur: 0.3, g: 0.04 });
      tone(actx, dest, { f: 1175, t0: t + 0.12, dur: 0.45, g: 0.035 });
    } else {
      tone(actx, dest, { f: 300, f2: 210, t0: t, dur: 0.6, g: 0.04 });
    }
  } catch (e) { /* ignore */ }
};

const startMusic = (actx, dest, level = 0.028) => {
  const master = actx.createGain();
  master.gain.value = 0.0001;
  master.connect(dest);
  master.gain.setTargetAtTime(level, actx.currentTime, 2.5);
  const lp = actx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 520;
  lp.Q.value = 0.3;
  lp.connect(master);
  const oscs = [130.81, 196, 261.63, 329.63].map((f, i) => {
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    o.detune.value = (i - 1.5) * 3;
    g.gain.value = [0.5, 0.35, 0.22, 0.14][i];
    o.connect(g);
    g.connect(lp);
    o.start();
    return o;
  });
  const lfo = actx.createOscillator();
  const lg = actx.createGain();
  lfo.frequency.value = 0.07;
  lg.gain.value = 110;
  lfo.connect(lg);
  lg.connect(lp.frequency);
  lfo.start();
  return {
    stop: () => {
      try { master.gain.setTargetAtTime(0.0001, actx.currentTime, 0.4); } catch (e) { /* ignore */ }
      setTimeout(() => {
        oscs.forEach((o) => { try { o.stop(); } catch (e) { /* ignore */ } });
        try { lfo.stop(); } catch (e) { /* ignore */ }
      }, 1500);
    },
  };
};

const pickMime = () => {
  if (typeof MediaRecorder === 'undefined') return null;
  const c = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const m of c) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { /* ignore */ }
  }
  return null;
};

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
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else { line = t; }
  }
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

const vfont = (px, w = 600) => `${w} ${px}px 'Segoe UI', Inter, Arial, sans-serif`;
const vmono = (px, w = 700) => `${w} ${px}px Consolas, 'Courier New', monospace`;

const glowBlob = (ctx, x, y, r, rgb, a) => {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb},${a})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
};

const drawFrame = (ctx, W, H, o, m, outroT, introT = -1) => {
  const wide = W > H;
  const square = W === H;
  const P = 56;
  const GREEN = '#34d399';
  const RED = '#fb7185';
  const IND = '#818cf8';
  const sgn = (v) => (v > 0 ? GREEN : v < 0 ? RED : '#94a3b8');
  const { pts, trades, evs, marks, start, end } = o;
  const clock = o.clock || 0;
  const ageOf = (e) => (e.t0 !== undefined ? clock - e.t0 : (m - e.m) * o.secPerMin);

  const shown = [];
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].m <= m) shown.push(pts[i]); else break;
  }
  let curV = shown.length ? shown[shown.length - 1].v : pts[0].v;
  let drawPts = shown;
  const nxt = pts[shown.length];
  if (shown.length && nxt && m > shown[shown.length - 1].m) {
    const l = shown[shown.length - 1];
    curV = l.v + (nxt.v - l.v) * ((m - l.m) / (nxt.m - l.m));
    drawPts = shown.concat([{ m, v: curV }]);
  }
  let pk = 0;
  let lo = 0;
  let run = 0;
  let dd = 0;
  drawPts.forEach((p) => {
    if (p.v > pk) pk = p.v;
    if (p.v < lo) lo = p.v;
    if (p.v > run) run = p.v;
    if (p.v - run < dd) dd = p.v - run;
  });
  const booked = trades.reduce((s, t) => (m >= t.xt ? s + t.realized : s), 0);
  const openPnl = curV - booked;
  const closedCnt = trades.filter((t) => m >= t.xt).length;
  const openCnt = trades.filter((t) => m >= t.et && m < t.xt).length;

  // background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070d1b');
  bg.addColorStop(1, '#0f1b36');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  glowBlob(ctx, W * 0.12, H * 0.08, Math.max(W, H) * 0.45, '99,102,241', 0.14);
  glowBlob(ctx, W * 0.92, H * 0.92, Math.max(W, H) * 0.45, '16,185,129', 0.1);

  // top progress bar
  const prog = Math.max(0, Math.min(1, (m - start) / ((end - start) || 1)));
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, 0, W, 8);
  const ac = ctx.createLinearGradient(0, 0, W, 0);
  ac.addColorStop(0, '#34d399');
  ac.addColorStop(0.5, '#0ea5e9');
  ac.addColorStop(1, '#6366f1');
  ctx.fillStyle = ac;
  ctx.fillRect(0, 0, W * prog, 8);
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
  ctx.fillText('Backtest day replay', P + 82, y + 50);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = vfont(28, 600);
  ctx.fillText(`${o.day} (${o.dow})`, W - P, y + 20);
  ctx.fillStyle = '#ffffff';
  ctx.font = vmono(36, 700);
  ctx.fillText(hhmm(m), W - P, y + 50);
  y += 64 + 26;

  // big MTM (crisp: no glow / shadow on text) + tiles
  ctx.textAlign = 'left';
  ctx.fillStyle = '#94a3b8';
  ctx.font = vfont(20, 600);
  ctx.fillText('MTM (before charges)', P, y + 14);
  ctx.fillStyle = sgn(curV);
  ctx.font = vfont(92, 800);
  ctx.fillText(inr(curV), P, y + 70);
  const tiles = [
    ['BOOKED', inr(booked), sgn(booked)],
    ['OPEN P&L', inr(openPnl), sgn(openPnl)],
    ['PEAK', inr(pk), sgn(pk)],
    ['LOW', inr(lo), sgn(lo)],
    ['MAX DD', inr(dd), sgn(dd)],
    ['OPEN / CLOSED', `${openCnt} / ${closedCnt}`, '#e2e8f0'],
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
    ctx.fillText(t[1], x + 16, ty + h - 26);
  };
  if (wide) {
    const x0 = P + 600;
    const gap = 12;
    const tw = (W - P - x0 - gap * 5) / 6;
    tiles.forEach((t, i) => drawTile(x0 + i * (tw + gap), y + 13, tw, 84, t));
    y += 110 + 16;
  } else {
    y += 110 + 10;
    const gap = 12;
    const tw = (W - 2 * P - gap * 2) / 3;
    tiles.forEach((t, i) => drawTile(P + (i % 3) * (tw + gap), y + Math.floor(i / 3) * (84 + gap), tw, 84, t));
    y += 84 * 2 + gap + 16;
  }

  // chart panel (banner is smaller now, so the chart gets more room)
  const bannerH = wide ? 130 : square ? 170 : 240;
  const footH = 56;
  const bannerY = H - footH - 12 - bannerH;
  const chartTop = y;
  const chartBot = bannerY - 16;
  const panel = ctx.createLinearGradient(0, chartTop, 0, chartBot);
  panel.addColorStop(0, 'rgba(255,255,255,0.07)');
  panel.addColorStop(1, 'rgba(255,255,255,0.025)');
  ctx.fillStyle = panel;
  rr(ctx, P, chartTop, W - 2 * P, chartBot - chartTop, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = vfont(18, 700);
  ctx.fillText('MINUTE-BY-MINUTE MTM', P + 26, chartTop + 28);

  const cx0 = P + 92;
  const cx1 = W - P - 24;
  const cy0 = chartTop + 56;
  const cy1 = chartBot - 44;
  const xs = (t) => cx0 + ((t - start) / (end - start || 1)) * (cx1 - cx0);
  const ys = (v) => cy1 - ((v - o.yl) / (o.yh - o.yl || 1)) * (cy1 - cy0);

  ctx.lineWidth = 1;
  ctx.font = vfont(18, 500);
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const v = o.yl + ((o.yh - o.yl) * i) / 4;
    const gy = ys(v);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(cx0, gy);
    ctx.lineTo(cx1, gy);
    ctx.stroke();
    ctx.fillText(compact(v), cx0 - 12, gy);
  }
  ctx.textAlign = 'center';
  for (let i = 0; i <= 6; i++) {
    const t = start + ((end - start) * i) / 6;
    ctx.fillText(hhmm(t), xs(t), cy1 + 24);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(cx0, ys(0));
  ctx.lineTo(cx1, ys(0));
  ctx.stroke();
  ctx.setLineDash([]);

  if (drawPts.length > 1) {
    const zy = ys(0);
    const frac = Math.max(0, Math.min(1, (zy - cy0) / ((cy1 - cy0) || 1)));
    const lineG = ctx.createLinearGradient(0, cy0, 0, cy1);
    lineG.addColorStop(0, GREEN);
    lineG.addColorStop(frac, GREEN);
    lineG.addColorStop(frac, RED);
    lineG.addColorStop(1, RED);
    const areaG = ctx.createLinearGradient(0, cy0, 0, cy1);
    areaG.addColorStop(0, 'rgba(52,211,153,0.24)');
    areaG.addColorStop(frac, 'rgba(52,211,153,0.03)');
    areaG.addColorStop(frac, 'rgba(251,113,133,0.03)');
    areaG.addColorStop(1, 'rgba(251,113,133,0.24)');
    ctx.beginPath();
    ctx.moveTo(xs(drawPts[0].m), zy);
    drawPts.forEach((p) => ctx.lineTo(xs(p.m), ys(p.v)));
    ctx.lineTo(xs(drawPts[drawPts.length - 1].m), zy);
    ctx.closePath();
    ctx.fillStyle = areaG;
    ctx.fill();
    ctx.save();
    ctx.shadowColor = curV >= 0 ? 'rgba(52,211,153,0.55)' : 'rgba(251,113,133,0.55)';
    ctx.shadowBlur = 12;
    ctx.lineWidth = 4.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = lineG;
    ctx.beginPath();
    drawPts.forEach((p, i) => { if (i) ctx.lineTo(xs(p.m), ys(p.v)); else ctx.moveTo(xs(p.m), ys(p.v)); });
    ctx.stroke();
    ctx.restore();
  }

  // order markers: clean dots + pulse ring only (no CE / PE text tags)
  marks.forEach((e) => {
    if (e.m > m || e.v === null) return;
    const ex = xs(e.m);
    const ey = ys(e.v);
    const col = e.kind === 'ENTRY' ? IND : e.pnl >= 0 ? GREEN : RED;
    const age = ageOf(e);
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

  if (drawPts.length) {
    const hx = xs(drawPts[drawPts.length - 1].m);
    const hy = ys(curV);
    const pulse = (Math.sin(clock * 4) + 1) / 2;
    ctx.strokeStyle = curV >= 0 ? GREEN : RED;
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

  // comment banner (short text, smaller font)
  const shownEv = evs.filter((e) => e.m <= m);
  const last = shownEv.length ? shownEv[shownEv.length - 1] : null;
  const prev = shownEv.length > 1 ? shownEv[shownEv.length - 2] : null;
  const bgrad = ctx.createLinearGradient(0, bannerY, 0, bannerY + bannerH);
  bgrad.addColorStop(0, 'rgba(255,255,255,0.09)');
  bgrad.addColorStop(1, 'rgba(255,255,255,0.04)');
  ctx.fillStyle = bgrad;
  rr(ctx, P, bannerY, W - 2 * P, bannerH, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const accent = last ? (last.kind === 'ENTRY' ? IND : last.pnl >= 0 ? GREEN : RED) : '#475569';
  ctx.fillStyle = accent;
  rr(ctx, P, bannerY, 10, bannerH, 5);
  ctx.fill();
  ctx.textAlign = 'left';
  const tx = P + 34;
  const nx = tx + 130;
  const fs = wide ? 28 : square ? 26 : 30;
  const lh = Math.round(fs * 1.32);
  const maxLines = Math.max(1, Math.floor((bannerH - 90) / lh) + 1);
  if (last) {
    const k = Math.min(1, Math.max(0, ageOf(last)) / 0.35);
    ctx.globalAlpha = k;
    ctx.fillStyle = accent;
    ctx.font = vmono(30, 700);
    ctx.fillText(hhmm(last.m), tx, bannerY + 36);
    ctx.font = vfont(16, 800);
    ctx.fillText('MTM ALERT', tx, bannerY + 68);
    ctx.fillStyle = '#f1f5f9';
    ctx.font = vfont(fs, 600);
    wrapText(ctx, last.narr, W - P - 28 - nx, maxLines).forEach((ln, i) => ctx.fillText(ln, nx + (1 - k) * 28, bannerY + 36 + i * lh));
    ctx.globalAlpha = 1;
    if (prev) {
      ctx.fillStyle = '#64748b';
      ctx.font = vfont(18, 500);
      ctx.fillText(fitText(ctx, `${hhmm(prev.m)}   ${prev.narr}`, W - 2 * P - 68), tx, bannerY + bannerH - 22);
    }
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(26, 500);
    ctx.fillText('Waiting for the first big move...', tx, bannerY + bannerH / 2);
  }

  // soft glow flash on screen edges when a comment appears
  if (last && introT < 0 && outroT < 0) {
    const gAge = ageOf(last);
    if (gAge >= 0 && gAge < 0.9) {
      const gc = last.kind === 'ENTRY' ? '99,102,241' : last.pnl >= 0 ? '52,211,153' : '251,113,133';
      const ga = 0.28 * (1 - gAge / 0.9);
      const gr = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      gr.addColorStop(0, `rgba(${gc},0)`);
      gr.addColorStop(1, `rgba(${gc},${ga})`);
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // intro card
  if (introT >= 0) {
    const fade = introT < 0.72 ? 1 : Math.max(0, 1 - (introT - 0.72) / 0.28);
    const pop = Math.min(1, introT * 3);
    const sc = 0.9 + 0.1 * (1 - Math.pow(1 - pop, 3));
    ctx.globalAlpha = fade;
    ctx.fillStyle = '#060b17';
    ctx.fillRect(0, 0, W, H);
    glowBlob(ctx, W / 2, H / 2 - 120, Math.max(W, H) * 0.5, '99,102,241', 0.2);
    glowBlob(ctx, W / 2, H / 2 + 200, Math.max(W, H) * 0.4, '16,185,129', 0.12);
    ctx.save();
    ctx.translate(W / 2, H / 2);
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
    ctx.fillText('Backtest Day Replay', 0, -40);
    const lw = 360 * Math.min(1, introT * 2.2);
    const lgr = ctx.createLinearGradient(-lw / 2, 0, lw / 2, 0);
    lgr.addColorStop(0, '#34d399');
    lgr.addColorStop(1, '#6366f1');
    ctx.fillStyle = lgr;
    ctx.fillRect(-lw / 2, 2, lw, 4);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = vfont(52, 700);
    ctx.fillText(`${o.day} (${o.dow})`, 0, 66);
    ctx.fillStyle = '#64748b';
    ctx.font = vfont(26, 500);
    ctx.fillText('Backtest | minute-by-minute MTM | before charges', 0, 124);
    ctx.fillStyle = '#ffffff';
    ctx.font = vfont(68, 800);
    ctx.fillText('Profit or Loss?', 0, 224);
    ctx.fillStyle = '#34d399';
    ctx.font = vfont(34, 700);
    ctx.fillText('Watch till the end', 0, 292);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // outro card (crisp text, no shadow)
  if (outroT >= 0) {
    const a = Math.min(1, outroT * 4);
    ctx.globalAlpha = a * 0.94;
    ctx.fillStyle = '#060b17';
    ctx.fillRect(0, 0, W, H);
    glowBlob(ctx, W / 2, H / 2 - 40, Math.max(W, H) * 0.45, curV >= 0 ? '16,185,129' : '244,63,94', 0.16);
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(36, 600);
    ctx.fillText(`Day closed  |  ${o.day} (${o.dow})`, W / 2, H / 2 - 150);
    ctx.fillStyle = sgn(curV);
    ctx.font = vfont(wide ? 150 : 128, 800);
    ctx.fillText(inr(curV), W / 2, H / 2 - 40);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = vfont(wide ? 32 : 26, 500);
    ctx.fillText(`Peak ${inr(pk)}    Low ${inr(lo)}    Max DD ${inr(dd)}`, W / 2, H / 2 + 70);
    ctx.fillStyle = '#64748b';
    ctx.font = vfont(26, 500);
    ctx.fillText('Final MTM before charges', W / 2, H / 2 + 125);
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(24, 500);
    ctx.fillText(`${trades.length} legs traded  |  Booked ${inr(booked)}`, W / 2, H / 2 + 168);
    ctx.fillStyle = '#ffffff';
    ctx.font = vfont(52, 800);
    ctx.fillText(WM_NAME, W / 2, H / 2 + 240);
    ctx.fillStyle = '#94a3b8';
    ctx.font = vfont(28, 500);
    ctx.fillText(WM_SITE, W / 2, H / 2 + 292);
    ctx.fillStyle = sgn(curV);
    ctx.font = vfont(34, 700);
    ctx.fillText('See you tomorrow!', W / 2, H / 2 + 350);
    ctx.fillStyle = '#ffffff';
    ctx.font = vfont(30, 700);
    ctx.fillText(`Replay your own strategy: ${WM_SITE}`, W / 2, H / 2 + 405);
    ctx.globalAlpha = 1;
  }

  // watermark (very light so it never blurs the text)
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.35);
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  ctx.font = vfont(170, 800);
  ctx.textAlign = 'center';
  ctx.fillText(WM_NAME, 0, 0);
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = vfont(18, 500);
  ctx.fillText(wide ? 'Backtest result, not live trading. Not investment advice. MTM before charges.' : 'Backtest | Not advice', P, H - 36);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = vfont(26, 800);
  ctx.fillText(`${WM_NAME}  |  ${WM_SITE}`, W - P, H - 36);
  ctx.globalAlpha = 1;
};

// sound: 'none' | 'soft' (music + effects) | 'voice' (music + effects + voice) | 'vonly' (voice only)
const recordReplayVideo = async ({ pts, trades, narr, day, dow, start, end, aspect, seconds, sound, quality, lang, voiceName = '', fps = 30, onProgress, shouldStop }) => {
  const mime = pickMime();
  if (!mime) throw new Error('This browser cannot record video. Use the latest Chrome or Edge.');
  const dim = ASPECTS[aspect] || ASPECTS['16:9'];
  const Q = QUALITY[quality] || QUALITY['1080p'];
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(dim.w * Q.s);
  canvas.height = Math.round(dim.h * Q.s);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(Q.s, 0, 0, Q.s, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const sp = pts.slice().sort((a, b) => a.m - b.m);
  let lo = 0;
  let hi = 0;
  sp.forEach((p) => { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; });
  const pad = Math.max(1, (hi - lo) * 0.1);
  const marks = [];
  trades.forEach((t) => {
    marks.push({ m: t.et, kind: 'ENTRY', pnl: 0, v: valueAt(sp, t.et) });
    marks.push({ m: t.xt, kind: 'EXIT', pnl: t.realized, v: valueAt(sp, t.xt) });
  });
  const o = {
    pts: sp, trades, day, dow, start, end,
    yl: lo - pad, yh: hi + pad,
    secPerMin: seconds / ((end - start) || 1),
    clock: 0,
    evs: narr.map((e) => ({ ...e, v: valueAt(sp, e.m) })),
    marks,
  };

  const wantMusic = sound === 'soft' || sound === 'voice';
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
  if (actx && dest && wantMusic) music = startMusic(actx, dest, voice ? 0.014 : 0.028);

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
      const name = `AlgoSay_replay_${day}_${aspect.replace(':', 'x')}_${quality}.${ext}`;
      resolve({ url: URL.createObjectURL(blob), name, file: new File([blob], name, { type }), ext });
    };
    // PATCH_TAIL_V2: flush encoder, stop tracks only after the recorder has finished
    const stopAll = () => {
      try { if (rec.state !== 'inactive') { try { rec.requestData(); } catch (e) { /* ignore */ } rec.stop(); } } catch (e) { /* ignore */ }
      setTimeout(() => { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ } }, 3000);
    };
    const introMs = 2200;
    const outroMs = 5300;
    const playMs = seconds * 1000;
    const total = introMs + playMs + outroMs;
    const span = (end - start) || 1;
    const finalV = sp.length ? sp[sp.length - 1].v : 0;
    let last = 0;
    let clock = 0;
    let introEl = 0;
    let pv = 0;
    let outroEl = 0;
    let lastPct = -1;
    let evI = 0;
    let outroFired = false;
    let tailEl = 0;
    const fire = (e) => {
      e.t0 = o.clock;
      if (actx && dest && wantFx) playSfx(actx, dest, e.kind, e.pnl);
      // queued: the chart keeps running; if 2 lines are already waiting, this one is skipped so voice never lags behind the chart
      if (voice) speakText(e.say, lang, { tone: e.tone, voiceName, maxQueue: 1 }); // skipped if the previous line is still being spoken
    };
    const frame = (now) => {
      if (!last) last = now;
      const dt = Math.min(1000, now - last); // real time clock, video length stays exact
      last = now;
      clock += dt;
      o.clock = clock / 1000;
      if (shouldStop && shouldStop()) { cancelled = true; stopAll(); return; }
      let m = start;
      let introT = -1;
      let outroT = -1;
      if (introEl < introMs) {
        introEl += dt;
        introT = Math.min(1, introEl / introMs);
      } else if (pv < playMs) {
        // hybrid: chart slows down while a comment is spoken, and stops exactly at the next comment minute
        pv = Math.min(playMs, pv + dt); // constant speed, never waits for the voice
        m = start + (pv / playMs) * span;
        while (evI < o.evs.length && o.evs[evI].m <= m + 1e-9) { fire(o.evs[evI]); evI++; }
      } else if (voice && isSpeaking() && !outroFired && (tailEl += dt) < 4000) {
        m = end; // chart is over: let the last comment finish, then the closing card
      } else {
        m = end;
        outroEl += dt;
        outroT = Math.min(1, outroEl / outroMs);
        if (!outroFired) {
          outroFired = true;
          if (actx && dest && wantFx) playSfx(actx, dest, 'EXIT', finalV);
          if (voice) speakText(finalSayText(finalV, lang, end), lang, { tone: finalV >= 0 ? 'bigwin' : 'loss', voiceName });
        }
      }
      try {
        drawFrame(ctx, dim.w, dim.h, o, m, outroT, introT);
      } catch (err) { cancelled = true; stopAll(); cleanup(); reject(err); return; }
      const pct = Math.min(99, Math.round(((introEl + pv + outroEl) / total) * 100));
      if (pct !== lastPct) { lastPct = pct; if ((pct % 5 === 0 || pct >= 99) && onProgress) onProgress(pct); }
      if (outroEl >= outroMs && (!(voice && isSpeaking()) || outroEl >= outroMs + 6000)) { stopAll(); return; }
      __tick(frame);
    };
    drawFrame(ctx, dim.w, dim.h, o, start, -1, 0);
    rec.start(250);
    __tick(frame);
  });
};

const useAnimNum = (target) => {
  const [val, setVal] = useState(target);
  const ref = useRef(target);
  useEffect(() => {
    const from = ref.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 250);
      const v = from + (target - from) * k;
      ref.current = v;
      setVal(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return val;
};

const Tile = ({ label, value, cls, style, tileCls }) => (
  <div className={`min-w-0 rounded-lg border px-2.5 py-1.5 ${tileCls}`} style={style}>
    <p className="truncate text-[9.5px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
    <p className={`truncate text-[16px] font-semibold leading-tight tabular-nums ${cls}`}>{value}</p>
  </div>
);

const Sep = () => <span className="mx-0.5 hidden h-5 w-px bg-slate-200 sm:inline-block" />;

const ReplayPlayer = ({ ledger, dayMtm, defaultOpen = false, embedded = false, autoPlay = false, onFinish = null }) => {
  const [open, setOpen] = useState(!!defaultOpen);
  const [day, setDay] = useState('');
  const [cur, setCur] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(7);
  const [showSpot, setShowSpot] = useState(false);
  const [showPrem, setShowPrem] = useState(false);
  const [showTL, setShowTL] = useState(true);
  const [showExp, setShowExp] = useState(true);
  const [chartOnly, setChartOnly] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const [flash, setFlash] = useState('');
  const [lang, setLang] = useState('en');
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceVer, setVoiceVer] = useState(0);
  const [voiceName, setVoiceName] = useState('');
  const [aspect, setAspect] = useState(embedded ? '9:16' : '16:9');
  const [vidSec, setVidSec] = useState(30);
  const [vFps, setVFps] = useState(30);
  const [vQuality, setVQuality] = useState('1080p');
  const [vSound, setVSound] = useState('soft');
  const [copied, setCopied] = useState(false);
  const [capEdit, setCapEdit] = useState({ day: '', text: '' });
  const [exp, setExp] = useState({ busy: false, pct: 0, url: '', name: '', err: '', file: null });
  const stopRef = useRef(false);
  const rootRef = useRef(null);
  const lastV = useRef(0);
  const spokenRef = useRef(0);
  const narrRef = useRef([]);
  const voiceOnRef = useRef(false);
  const actions = useRef({});
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const aliveRef = useRef(true);
  const autoUsed = useRef(false);

  const days = useMemo(
    () => Object.keys(dayMtm || {}).filter((d) => Array.isArray(dayMtm[d]?.series) && dayMtm[d].series.length > 1).sort(),
    [dayMtm]
  );
  const sel = days.includes(day) ? day : (days[0] || '');
  const rec = sel ? dayMtm[sel] : null;

  const pts = useMemo(() => toSeries(rec, 'series'), [rec]);
  const spotPts = useMemo(() => toSeries(rec, 'spot'), [rec]);
  const premData = useMemo(() => {
    const e = {};
    toSeries(rec, 'prem_entry').forEach((p) => { e[p.m] = p.v; });
    return toSeries(rec, 'premium').map((p) => ({ m: p.m, p: p.v, e: e[p.m] ?? null }));
  }, [rec]);

  const byDay = useMemo(() => parseTrades(ledger), [ledger]);
  const trades = byDay[sel] || [];

  const start = pts.length ? pts[0].m : 0;
  const end = pts.length ? pts[pts.length - 1].m : 0;
  const curM = Math.min(end, Math.max(start, cur));

  const events = useMemo(() => {
    const a = [];
    trades.forEach((t) => {
      a.push({ m: t.et, kind: 'ENTRY', pnl: 0, text: `${t.side === 'BUY' ? 'BOUGHT' : 'SOLD'} ${t.sym} @ ${t.ep !== null ? t.ep.toFixed(1) : '-'}` });
      a.push({ m: t.xt, kind: 'EXIT', pnl: t.realized, text: `CLOSED ${t.sym} @ ${t.xp !== null ? t.xp.toFixed(1) : '-'} (${inr(t.realized)})` });
    });
    return a.sort((p, q) => p.m - q.m);
  }, [trades]);

  useEffect(() => {
    setPlaying(false);
    setCur(-1);
    stopSpeech();
  }, [sel]);

  // playback clock (hybrid): normal speed, slow motion while a comment is spoken.
  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => {
      // hybrid: slow motion while a comment is being spoken (only when voice is ON)
      const slow = voiceOnRef.current && isSpeaking() ? SLOW_FACTOR : 1;
      const inc = (speed / 10) * slow;
      setCur((c) => {
        const base = Math.max(start, c);
        let nxt = base + inc;
        // stop exactly at the next comment minute, so the voice starts at the right moment at any speed
        const ev = narrRef.current.find((e) => e.m > base + 1e-9);
        if (ev && nxt > ev.m) nxt = ev.m;
        return Math.min(end, nxt);
      });
    }, 100);
    return () => clearInterval(id);
  }, [playing, speed, start, end]);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // studio flow: start playing by itself when opened from Replay Studio
  useEffect(() => {
    if (!autoPlay || autoUsed.current || pts.length < 2) return undefined;
    const id = setTimeout(() => { autoUsed.current = true; setCur(-1); setPlaying(true); }, 600);
    return () => clearTimeout(id);
  }, [autoPlay, pts.length]);

  // day closed: stop the clock. The closing comment is the last narration event, so it is shown and spoken like the others.
  useEffect(() => {
    if (playing && end > 0 && curM >= end) {
      setPlaying(false);
      if (onFinishRef.current) {
        const go = () => {
          if (!aliveRef.current || !onFinishRef.current) return;
          if (isSpeaking()) { setTimeout(go, 400); return; }
          onFinishRef.current();
        };
        setTimeout(go, 2500);
      }
    }
  }, [playing, curM, end]);

  const narrEvents = useMemo(() => buildNarration(pts, lang, LIVE_COMMENTS), [pts, lang]);
  narrRef.current = narrEvents;
  voiceOnRef.current = voiceOn;
  const shownNarr = narrEvents.filter((e) => e.m <= curM);
  const lastNarr = shownNarr.length ? shownNarr[shownNarr.length - 1] : null;

  useEffect(() => {
    const h = () => setVoiceVer((v) => v + 1);
    if (typeof window === 'undefined' || !window.speechSynthesis) return undefined;
    window.speechSynthesis.addEventListener('voiceschanged', h);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', h);
  }, []);
  const hasVoice = useMemo(() => {
    try {
      if (typeof window === 'undefined' || !window.speechSynthesis) return false;
      return window.speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith(lang));
    } catch (e) { return false; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, voiceVer]);

  // all voices for the selected language (Indian first) for the voice dropdown
  const voiceList = useMemo(() => voicesFor(lang),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lang, voiceVer]);

  // language changed -> go back to Auto (Indian voice)
  useEffect(() => { setVoiceName(''); }, [lang]);

  // live voice-over: every new comment is queued and spoken in order.
  // Old lines (after a slider jump or a lag) are skipped, so the voice only talks about what is live NOW.
  useEffect(() => {
    if (spokenRef.current > shownNarr.length) spokenRef.current = shownNarr.length;
    if (!voiceOn || !playing || exp.busy) {
      spokenRef.current = shownNarr.length;
      return;
    }
    const staleMin = Math.max(6, speed * 3); // only skips lines after a slider jump
    while (spokenRef.current < shownNarr.length) {
      const e = shownNarr[spokenRef.current];
      // full line is spoken; the chart slows down while it plays, so it always matches what is live NOW
      if (curM - e.m <= staleMin) speakText(e.say, lang, { tone: e.tone, voiceName });
      spokenRef.current += 1;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownNarr.length, voiceOn, playing]);

  // speech is cut only when the user turns voice off / pauses (never automatically at day end)
  useEffect(() => {
    if (!voiceOn) stopSpeech();
  }, [voiceOn]);

  useEffect(() => () => stopSpeech(), []);

  useEffect(() => () => {
    if (exp.url) { try { URL.revokeObjectURL(exp.url); } catch (e) { /* ignore */ } }
  }, [exp.url]);

  const shown = useMemo(() => pts.filter((p) => p.m <= curM), [pts, curM]);
  const curV = shown.length ? shown[shown.length - 1].v : (pts[0] ? pts[0].v : 0);

  useEffect(() => {
    const d = curV - lastV.current;
    lastV.current = curV;
    if (!d) return undefined;
    setFlash(d > 0 ? 'up' : 'down');
    const id = setTimeout(() => setFlash(''), 250);
    return () => clearTimeout(id);
  }, [curV]);

  const animV = useAnimNum(curV);

  const [yMin, yMax] = useMemo(() => {
    const [lo, hi] = range(pts);
    return [Math.min(lo, -1), Math.max(hi, 1)];
  }, [pts]);
  const [sMin, sMax] = useMemo(() => range(spotPts), [spotPts]);
  const [pMin, pMax] = useMemo(() => range(premData.map((d) => ({ v: d.p })).concat(premData.filter((d) => d.e !== null).map((d) => ({ v: d.e })))), [premData]);

  const stats = useMemo(() => {
    let pk = 0;
    let lo = 0;
    let run = 0;
    let dd = 0;
    shown.forEach((p) => {
      if (p.v > pk) pk = p.v;
      if (p.v < lo) lo = p.v;
      if (p.v > run) run = p.v;
      if (p.v - run < dd) dd = p.v - run;
    });
    return { pk, lo, dd };
  }, [shown]);

  const shownSpot = useMemo(() => spotPts.filter((p) => p.m <= curM), [spotPts, curM]);
  const shownPrem = useMemo(() => premData.filter((p) => p.m <= curM), [premData, curM]);
  const spotNow = shownSpot.length ? shownSpot[shownSpot.length - 1].v : null;

  const placed = trades.filter((t) => t.et <= curM);
  const rows = placed.map((t) => ({ ...t, closed: curM >= t.xt })).reverse();
  const closedCnt = trades.filter((t) => curM >= t.xt).length;
  const openCnt = trades.filter((t) => curM >= t.et && curM < t.xt).length;
  const booked = trades.reduce((s, t) => (curM >= t.xt ? s + t.realized : s), 0);
  const openPnl = curV - booked;
  const shownEvents = events.filter((e) => e.m <= curM);

  const done = pts.length > 0 && curM >= end;
  const flat = useMemo(() => flatCheck(shown, trades), [shown, trades]);
  const openFlats = flat.flats.filter((f) => f.open);
  const up = curV >= 0;

  const exportVideo = async () => {
    if (exp.busy || !pts.length) return;
    setPlaying(false);
    stopSpeech();
    stopRef.current = false;
    setExp({ busy: true, pct: 0, url: '', name: '', err: '', file: null });
    try {
      // longer videos allow more comments (up to about 1 per 4 sec)
      // the video has its own closing card + closing voice line, so CLOSE is left out here
      const videoNarr = buildNarration(pts, lang, videoCount(vidSec)).filter((e) => e.kind !== 'CLOSE');
      const out = await recordReplayVideo({
        pts, trades, narr: videoNarr, day: sel, dow: dowOf(sel), start, end, aspect, seconds: vidSec,
        sound: vSound, quality: vQuality, lang, voiceName, fps: vFps,
        onProgress: (pct) => setExp((x) => ({ ...x, pct })),
        shouldStop: () => stopRef.current,
      });
      setExp({ busy: false, pct: 100, url: out.url, name: out.name, err: '', file: out.file });
    } catch (e) {
      const msg = String((e && e.message) || e);
      setExp({ busy: false, pct: 0, url: '', name: '', err: msg === 'Cancelled' ? '' : msg, file: null });
    }
  };
  const canShare = typeof navigator !== 'undefined' && !!navigator.canShare && !!exp.file && navigator.canShare({ files: [exp.file] });
  const shareVideo = async () => {
    if (!exp.file || !navigator.share) return;
    try {
      await navigator.share({ files: [exp.file], title: 'AlgoSay day replay', text: caption });
    } catch (e) { /* cancelled */ }
  };

  // caption never promises returns
  const caption = `${sel} (${dowOf(sel)}) backtest day replay, minute by minute. Profit or loss? Watch till the end.\nBacktest result, not live trading. Not investment advice.\n${WM_SITE}\n#AlgoSay #backtest #optionstrading`;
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
      await navigator.clipboard.writeText(capEdit.day === sel ? capEdit.text : caption);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) { /* clipboard blocked */ }
  };

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      stopSpeech();
      return;
    }
    stopSpeech();
    if (curM >= end) { setCur(-1); spokenRef.current = 0; }
    setPlaying(true);
  };
  const step = (d) => {
    setPlaying(false);
    stopSpeech();
    setCur((c) => Math.min(end, Math.max(start, Math.max(start, c) + d)));
  };
  const toggleFs = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen();
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };
  const toggleChartOnly = () => {
    if (chartOnly) {
      setChartOnly(false);
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
    } else {
      setChartOnly(true);
      if (!document.fullscreenElement) toggleFs();
    }
  };
  actions.current = { togglePlay, step, toggleFs };

  useEffect(() => {
    const h = () => {
      const f = !!document.fullscreenElement;
      setIsFs(f);
      if (!f) setChartOnly(false);
    };
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        actions.current.togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        actions.current.step(e.shiftKey ? 5 : 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        actions.current.step(e.shiftKey ? -5 : -1);
      } else if (e.key === 'f' || e.key === 'F') {
        actions.current.toggleFs();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // theme (light)
  const card = 'border-slate-200 bg-white text-slate-800';
  const tile = embedded ? 'border-slate-200 bg-white shadow-sm' : 'border-slate-200 bg-slate-50/70';
  const box = 'border-slate-200 bg-slate-50/40';
  const head = 'text-[#0F1B2D]';
  const muted = 'text-slate-500';
  const btn = 'rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50';
  const chipOn = 'rounded-md border border-indigo-500 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-600';
  const tone = (v) => (v > 0 ? 'text-emerald-600' : v < 0 ? 'text-rose-600' : 'text-slate-500');
  const grid = '#e2e8f0';
  const tick = { fontSize: 10, fill: '#64748b' };
  const sheetH = embedded && !chartOnly ? 'max(320px, calc(100vh - 380px))' : null;
  const chartH = sheetH || (chartOnly ? (isFs ? 'calc(100vh - 250px)' : 480) : (isFs ? 340 : 230));
  const subH = isFs ? 190 : 150;
  const flashBg = flash === 'up' ? 'rgba(16,185,129,0.16)' : flash === 'down' ? 'rgba(244,63,94,0.16)' : undefined;
  const tipStyle = { fontSize: 11, borderRadius: 8, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(15,27,45,0.08)' };
  const selCls = 'rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700';

  return (
    <div
      ref={rootRef}
      style={{ background: '#ffffff' }}
      className={`relative overflow-auto border shadow-[0_1px_3px_rgba(15,27,45,0.06)] ${card} ${embedded ? 'rounded-xl' : isFs ? 'h-full w-full' : 'my-4 rounded-xl'}`}
    >
      <style>{'@keyframes rpPulse{0%,100%{opacity:1}50%{opacity:.35}} .rp-pulse{animation:rpPulse 1s infinite}'}</style>
      <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 via-sky-500 to-indigo-500" />

      <div className={isFs ? 'p-4' : 'p-3.5'}>
        {!embedded && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className={`text-[13px] font-semibold ${head}`}>Day replay</h3>
              {!chartOnly && (
                <p className={`mt-0.5 text-[10.5px] ${muted}`}>
                  Watch one backtest day like a live broker terminal. Orders place and close at their real time. MTM is before charges.
                </p>
              )}
            </div>
            <button type="button" onClick={() => setOpen((o) => !o)} className={btn}>
              {open ? 'Hide replay' : 'Open replay'}
            </button>
          </div>
        )}

        {open && !days.length && (
          <p className={`mt-3 text-[11px] ${muted}`}>
            No minute-wise MTM in this result. Re-run the backtest and make sure Day_MTM is returned.
          </p>
        )}

        {open && days.length > 0 && (
          <div className={embedded ? '' : 'mt-3'}>
            {/* toolbar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <select value={sel} onChange={(e) => setDay(e.target.value)} className={selCls}>
                {days.map((d) => (
                  <option key={d} value={d}>{d} ({dowOf(d)})</option>
                ))}
              </select>
              <Sep />
              <button type="button" onClick={togglePlay} className={playing ? chipOn : btn}>
                {playing ? '\u275A\u275A Pause' : '\u25B6 Play'}
              </button>
              <button type="button" onClick={() => { setPlaying(false); setCur(-1); spokenRef.current = 0; stopSpeech(); }} className={btn}>
                {'\u21BA Reset'}
              </button>
              <button type="button" onClick={() => { setPlaying(false); stopSpeech(); setCur(end); }} className={btn}>
                End {'\u00BB'}
              </button>
              <Sep />
              <div className="flex items-center gap-1">
                {SPEEDS.map((s) => (
                  <button key={s} type="button" onClick={() => setSpeed(s)} className={speed === s ? chipOn : btn}>
                    {s}x
                  </button>
                ))}
              </div>
              <Sep />
              {!chartOnly && (
                <>
                  <button type="button" onClick={() => setShowSpot((v) => !v)} className={showSpot ? chipOn : btn}>
                    Spot chart
                  </button>
                  <button type="button" onClick={() => setShowPrem((v) => !v)} className={showPrem ? chipOn : btn}>
                    Premium chart
                  </button>
                </>
              )}
              <button type="button" onClick={toggleChartOnly} className={chartOnly ? chipOn : btn}>
                {chartOnly ? 'Exit chart view' : 'Chart only (full)'}
              </button>
              <button type="button" onClick={toggleFs} className={btn}>
                {isFs ? 'Exit full' : 'Fullscreen'}
              </button>
              <div className="ml-auto flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                  {done ? 'Day closed' : playing ? 'Playing' : 'Paused'}
                </span>
                <span className="font-mono text-[12.5px] font-semibold tabular-nums text-slate-800">{hhmm(curM)}</span>
              </div>
            </div>
            {!chartOnly && (
              <p className="mt-1 text-[9.5px] text-slate-400">Keys: Space play/pause | Left/Right step 1 min (Shift = 5) | F fullscreen</p>
            )}

            {/* stat tiles */}
            {!chartOnly && (
              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
                <Tile tileCls={tile} label="MTM now" value={inr(animV)} cls={tone(curV)} style={flashBg ? { background: flashBg } : undefined} />
                <Tile tileCls={tile} label="Booked P&L" value={inr(booked)} cls={tone(booked)} />
                <Tile tileCls={tile} label="Open P&L" value={inr(openPnl)} cls={tone(openPnl)} />
                <Tile tileCls={tile} label="Legs open / closed" value={`${openCnt} / ${closedCnt}`} cls="text-slate-700" />
                <Tile tileCls={tile} label="Peak so far" value={inr(stats.pk)} cls={tone(stats.pk)} />
                <Tile tileCls={tile} label="Low so far" value={inr(stats.lo)} cls={tone(stats.lo)} />
                <Tile tileCls={tile} label="Max drawdown" value={inr(stats.dd)} cls={tone(stats.dd)} />
                <Tile tileCls={tile} label="Spot" value={spotNow !== null ? spotNow.toFixed(2) : '-'} cls="text-slate-700" />
              </div>
            )}
            {chartOnly && (
              <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                <Tile tileCls={tile} label="MTM now" value={inr(animV)} cls={tone(curV)} style={flashBg ? { background: flashBg } : undefined} />
                <Tile tileCls={tile} label="Booked P&L" value={inr(booked)} cls={tone(booked)} />
                <Tile tileCls={tile} label="Open P&L" value={inr(openPnl)} cls={tone(openPnl)} />
                <Tile tileCls={tile} label="Peak so far" value={inr(stats.pk)} cls={tone(stats.pk)} />
                <Tile tileCls={tile} label="Low so far" value={inr(stats.lo)} cls={tone(stats.lo)} />
              </div>
            )}

            {/* live narration (cinematic comments, only what is already live) */}
            <div
              className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5"
              style={{ borderLeft: '4px solid ' + (lastNarr ? (lastNarr.kind === 'ENTRY' ? '#6366f1' : lastNarr.pnl >= 0 ? '#10b981' : '#f43f5e') : '#cbd5e1') }}
            >
              <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-500">{lastNarr ? hhmm(lastNarr.m) : hhmm(curM)}</span>
              <p className="min-w-0 flex-1 break-words text-[11.5px] font-medium text-slate-800">
                {lastNarr ? lastNarr.narr : 'Press Play - live comments will appear here.'}
              </p>
              <button type="button" onClick={() => setLang('en')} className={lang === 'en' ? chipOn : btn}>EN</button>
              <button type="button" onClick={() => setLang('hi')} className={lang === 'hi' ? chipOn : btn}>HI</button>
              <button type="button" onClick={() => setVoiceOn((v) => !v)} className={voiceOn ? chipOn : btn}>
                {voiceOn ? 'Voice ON' : 'Voice OFF'}
              </button>
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                className={`${selCls} max-w-[200px]`}
                title="Choose the voice (Indian voices are listed first)"
              >
                <option value="">{lang === 'en' ? 'Auto (Indian English, male)' : 'Auto (Hindi, male)'}</option>
                {voiceList.map((v) => (
                  <option key={v.name + v.lang} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>
            {voiceOn && !hasVoice && (
              <p className="mt-1 text-[10px] text-amber-600">
                No {VNAME[lang]} voice found in this browser. Try Microsoft Edge (it has natural voices) or install the voice in Windows Settings &gt; Time &amp; language &gt; Speech.
              </p>
            )}

            {voiceOn && (
              <p className="mt-1 text-[10px] text-slate-400">
                Hybrid sync: the chart slows down while a comment is spoken, so every comment completes at its exact moment (any speed).
              </p>
            )}

            {/* MTM chart */}
            <div className={`relative mt-2 w-full rounded-lg border p-2 ${box}`} style={{ height: chartH }}>
              {lastNarr && (
                <div className="pointer-events-none absolute bottom-4 left-1/2 z-10 max-w-[92%] -translate-x-1/2 rounded-lg bg-slate-900/85 px-4 py-2 text-center text-[14px] font-semibold text-white shadow-lg">{lastNarr.narr}</div>
              )}
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={grid} />
                  <XAxis dataKey="m" type="number" domain={[start, end]} tickCount={7} tickFormatter={hhmm} tick={tick} />
                  <YAxis domain={[yMin, yMax]} allowDataOverflow tick={tick} width={56} tickFormatter={compact} />
                  <Tooltip formatter={(v) => [inr(v), 'MTM']} labelFormatter={(m) => hhmm(m)} contentStyle={tipStyle} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  {shownEvents.map((e, i) => {
                    const y = valueAt(pts, e.m);
                    if (y === null) return null;
                    return (
                      <ReferenceDot
                        key={`d${i}`}
                        x={e.m}
                        y={y}
                        r={4}
                        fill={e.kind === 'ENTRY' ? '#6366f1' : '#f43f5e'}
                        stroke="#ffffff"
                        ifOverflow="visible"
                      />
                    );
                  })}
                  <Line type="linear" dataKey="v" stroke={up ? '#10b981' : '#f43f5e'} strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            {!chartOnly && (
              <p className="mt-1 text-[9.5px] text-slate-400">Blue dot = order placed, red dot = order closed. Spot and Premium charts open from the buttons above.</p>
            )}

            {!chartOnly && (flat.flats.length > 0 || flat.missing > 0) && (
              <p className="mt-0.5 text-[9.5px] text-slate-500">
                Flat line check: {flat.flats.length - openFlats.length} flat part(s) with no open position (normal),{' '}
                <span className={openFlats.length ? 'font-semibold text-amber-600' : ''}>
                  {openFlats.length} with a position open
                  {openFlats.length ? ` (${openFlats.slice(-4).map((f) => `${hhmm(f.a)}-${hhmm(f.b)}`).join(', ')})` : ''}
                </span>
                , {flat.missing} minute(s) missing in data.
              </p>
            )}

            {!chartOnly && showSpot && (
              <div className="mt-2">
                <p className={`mb-1 text-[10.5px] font-semibold ${muted}`}>Spot (underlying)</p>
                {spotPts.length === 0 ? (
                  <p className="text-[11px] text-slate-400">No spot series stored for this day.</p>
                ) : (
                  <div className={`w-full rounded-lg border p-2 ${box}`} style={{ height: subH + 16 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={shownSpot} margin={{ top: 22, right: 12, bottom: 8, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={grid} />
                        <XAxis dataKey="m" type="number" domain={[start, end]} tickCount={7} tickFormatter={hhmm} tick={tick} />
                        <YAxis domain={[sMin, sMax]} allowDataOverflow tick={tick} width={56} tickFormatter={(v) => Math.round(v)} />
                        <Tooltip formatter={(v) => [Number(v).toFixed(2), 'Spot']} labelFormatter={(m) => hhmm(m)} contentStyle={tipStyle} />
                        {shownEvents.map((e, i) => {
                          const y = valueAt(spotPts, e.m);
                          if (y === null) return null;
                          return (
                            <ReferenceDot
                              key={`s${i}`}
                              x={e.m}
                              y={y}
                              r={4}
                              fill={e.kind === 'ENTRY' ? '#6366f1' : '#f43f5e'}
                              stroke="#ffffff"
                              ifOverflow="visible"
                            />
                          );
                        })}
                        <Line type="linear" dataKey="v" stroke="#0ea5e9" strokeWidth={1.75} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}

            {!chartOnly && showPrem && (
              <div className="mt-2">
                <p className={`mb-1 text-[10.5px] font-semibold ${muted}`}>Combined premium (solid) vs entry premium (dotted)</p>
                {premData.length === 0 ? (
                  <p className="text-[11px] text-slate-400">No premium series stored for this day.</p>
                ) : (
                  <div className={`w-full rounded-lg border p-2 ${box}`} style={{ height: subH }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={shownPrem} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={grid} />
                        <XAxis dataKey="m" type="number" domain={[start, end]} tickCount={7} tickFormatter={hhmm} tick={tick} />
                        <YAxis domain={[pMin, pMax]} allowDataOverflow tick={tick} width={56} tickFormatter={(v) => Math.round(v)} />
                        <Tooltip formatter={(v, n) => [Number(v).toFixed(2), n === 'e' ? 'Entry premium' : 'Premium']} labelFormatter={(m) => hhmm(m)} contentStyle={tipStyle} />
                        <Line type="linear" dataKey="e" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 4" dot={false} isAnimationActive={false} connectNulls />
                        <Line type="linear" dataKey="p" stroke="#8b5cf6" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}

            <input
              type="range"
              className="mt-2 w-full accent-indigo-500"
              min={start}
              max={end}
              step={1}
              value={Math.floor(curM)}
              onChange={(e) => setCur(Number(e.target.value))}
            />

            {/* key comments timeline (hide / show) */}
            {!chartOnly && (
              <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/40 p-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className={`text-[10.5px] font-semibold ${muted}`}>Key moments (click to jump)</p>
                  <button type="button" onClick={() => setShowTL((v) => !v)} className={btn}>
                    {showTL ? 'Hide timeline' : 'Show timeline'}
                  </button>
                </div>
                {showTL && (
                  narrEvents.length === 0 ? (
                    <p className="text-[11px] text-slate-400">No data for this day.</p>
                  ) : shownNarr.length === 0 ? (
                    <p className="text-[11px] text-slate-400">Press Play - moments appear here as they happen.</p>
                  ) : (
                    <div className="flex max-h-[150px] flex-col gap-0.5 overflow-auto">
                      {shownNarr.map((e, i) => (
                        <button
                          key={`${e.kind}-${e.m}-${i}`}
                          type="button"
                          onClick={() => { setPlaying(false); stopSpeech(); setCur(e.m); }}
                          className={`flex items-start gap-2 rounded px-1.5 py-0.5 text-left text-[11px] hover:bg-slate-100 ${e.m <= curM ? 'text-slate-800' : 'text-slate-400'}`}
                        >
                          <span className="font-mono tabular-nums text-slate-500">{hhmm(e.m)}</span>
                          <span className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: e.kind === 'ENTRY' ? '#6366f1' : e.pnl >= 0 ? '#10b981' : '#f43f5e' }} />
                          <span className="min-w-0 flex-1">{e.narr}</span>
                        </button>
                      ))}
                    </div>
                  )
                )}
              </div>
            )}

            {/* video export (hide / show) */}
            {!chartOnly && (
              <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/40 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className={`text-[10.5px] font-semibold ${muted}`}>Export HD video (AlgoSay watermark) - YouTube / X / Instagram / WhatsApp</p>
                  <button type="button" onClick={() => setShowExp((v) => !v)} className={btn}>
                    {showExp ? 'Hide export' : 'Show export'}
                  </button>
                </div>
                {showExp && (
                  <>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <select value={aspect} onChange={(e) => setAspect(e.target.value)} disabled={exp.busy} className={selCls}>
                        <option value="16:9">16:9 - landscape (YouTube / X)</option>
                        <option value="9:16">9:16 - portrait (Reels / Shorts)</option>
                        <option value="1:1">1:1 - square (Instagram / X)</option>
                      </select>
                      <select value={vQuality} onChange={(e) => setVQuality(e.target.value)} disabled={exp.busy} className={selCls}>
                        <option value="1080p">Full HD 1080p</option>
                        <option value="1440p">2K 1440p (sharper)</option>
                        <option value="2160p">4K 2160p (ultra sharp, heavy)</option>
                      </select>
                      <select value={vidSec} onChange={(e) => setVidSec(Number(e.target.value))} disabled={exp.busy} className={selCls}>
                        {VID_SECS.map((s) => (
                          <option key={s} value={s}>{s} sec (up to {videoCount(s)} comments)</option>
                        ))}
                      </select>
                      <select value={vFps} onChange={(e) => setVFps(Number(e.target.value))} disabled={exp.busy} className={selCls}>
                        <option value={30}>30 fps (standard)</option>
                        <option value={60}>60 fps (extra smooth)</option>
                      </select>
                      <select value={vSound} onChange={(e) => setVSound(e.target.value)} disabled={exp.busy} className={selCls}>
                        <option value="none">No sound (silent video)</option>
                        <option value="soft">Soft music + effects</option>
                        
                        
                      </select>
                      <button type="button" onClick={exportVideo} disabled={exp.busy} className={exp.busy ? chipOn : btn}>
                        {exp.busy ? `Recording ${exp.pct}%` : 'Record video'}
                      </button>
                      {exp.busy && (
                        <button type="button" onClick={() => { stopRef.current = true; }} className={btn}>Cancel</button>
                      )}
                      <button type="button" onClick={copyCaption} className={btn}>
                        {copied ? 'Caption copied' : 'Copy caption'}
                      </button>
                      {exp.file && !exp.busy && (
                        <button type="button" onClick={saveVideo} className={chipOn}>Download {exp.name}</button>
                      )}
                      {canShare && !exp.busy && (
                        <button type="button" onClick={shareVideo} className={btn}>Share</button>
                      )}
                    </div>
                    <p className="mt-1 text-[9.5px] text-slate-400">
                      Keep this tab in front while recording. If you switch tabs, the video will freeze. 1440p / 4K need a good PC: if it lags, use 1080p. Instagram needs MP4: if your browser gives you a WebM file, convert it to MP4.
                    </p>
                    {(vSound === 'voice' || vSound === 'vonly') && (
                      <p className="mt-0.5 text-[9.5px] text-slate-400">
                        Voice-over: when you press Record, the browser asks to share this tab. Choose &quot;This Tab&quot; and tick &quot;Share tab audio&quot;. Keep your speakers on and do not mute the tab. The chart keeps running, voice lines play one after another. The voice selected in the dropdown above is used.
                      </p>
                    )}
                    {exp.err && <p className="mt-1 text-[11px] text-rose-600">{exp.err}</p>}
                    <textarea
                      value={capEdit.day === sel ? capEdit.text : caption}
                      onChange={(e) => setCapEdit({ day: sel, text: e.target.value })}
                      rows={3}
                      className="mt-1.5 w-full rounded-md border border-slate-200 bg-white p-2 text-[11px] text-slate-700"
                    />
                  </>
                )}
              </div>
            )}

            {!chartOnly && done && (
              <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11.5px] text-slate-700">
                Day closed at {hhmm(end)}. Final MTM:{' '}
                <span className={`font-semibold ${tone(curV)}`}>{inr(curV)}</span> (before charges)
                {rec && rec.max_t && rec.max_t !== '-' ? ` | Peak ${inr(rec.max)} at ${rec.max_t}` : ''}
                {rec && rec.min_t && rec.min_t !== '-' ? ` | Low ${inr(rec.min)} at ${rec.min_t}` : ''}
                {' | See you tomorrow!'}
              </div>
            )}

            {!chartOnly && (
              <div className={`mt-2 overflow-auto rounded-lg border border-slate-200 ${isFs ? 'max-h-[300px]' : 'max-h-[220px]'}`}>
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-50 text-[9.5px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-2 py-1.5">Time</th>
                      <th className="px-2 py-1.5">Symbol</th>
                      <th className="px-2 py-1.5">Side</th>
                      <th className="px-2 py-1.5 text-right">Qty</th>
                      <th className="px-2 py-1.5 text-right">Entry</th>
                      <th className="px-2 py-1.5 text-right">Exit</th>
                      <th className="px-2 py-1.5 text-right">PnL</th>
                      <th className="px-2 py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-2 py-3 text-center text-slate-400">
                          {trades.length ? 'No orders placed yet. Press Play.' : 'No ledger rows matched this day.'}
                        </td>
                      </tr>
                    )}
                    {rows.map((r) => (
                      <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                        <td className="px-2 py-1 tabular-nums">{hhmm(r.et)}</td>
                        <td className="px-2 py-1">{r.sym}</td>
                        <td className={`px-2 py-1 font-semibold ${r.side === 'BUY' ? 'text-emerald-600' : 'text-rose-600'}`}>{r.side || '-'}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{r.qty ?? '-'}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{r.ep !== null ? r.ep.toFixed(1) : '-'}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{r.closed && r.xp !== null ? r.xp.toFixed(1) : '-'}</td>
                        <td className={`px-2 py-1 text-right font-semibold tabular-nums ${r.closed ? tone(r.realized) : 'text-slate-400'}`}>
                          {r.closed ? inr(r.realized) : '-'}
                        </td>
                        <td className="px-2 py-1">
                          {r.closed ? (
                            <span className="text-slate-600">CLOSED {hhmm(r.xt)}{r.reason ? ' | ' + r.reason : ''}</span>
                          ) : (
                            <span className="rp-pulse font-semibold text-indigo-500">OPEN</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReplayPlayer;

export {
  speakText, stopSpeech, isSpeaking, voicesFor, startMusic, playSfx, pickMime,
  SLOW_FACTOR, TPL, RES_N, RES_S, RUP, amtSay, fill, absInr, VNAME, videoCount, QUALITY,
};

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
