// [bulk_pipeline v1] Bulk Check runs every strategy through the SAME steps as the normal screen:
//  1) POST /parse_strategy (AI)          -> same call as AIParseSection
//  2) risk / unit post-processing        -> copy of AIParseSection.handleAIParse
//  3) mapping to screen values           -> copy of useAppLogic.handleParsedDataSuccess
//  4) run payload                        -> copy of useAppLogic.runBacktest
// Pure functions, no React state. If that normal-screen logic ever changes, change it here too.
import { normalizeCriteria } from './utils';

export const API = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';

const INDEX_STEP_SIZES = {
  "NIFTY 50": 50,
  "NIFTY": 50,
  "BANKNIFTY": 100,
  "FINNIFTY": 50,
  "MIDCPNIFTY": 25,
  "SENSEX": 100,
  "BANKEX": 100
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [bulk v4] helpers: index from text, date from the prompt, label/value pairs for the detail panel
export function detectIndex(raw) {
  const up = String(raw || '').toUpperCase();
  if (up.includes('MIDCPNIFTY') || up.includes('MIDCAP')) return 'MIDCPNIFTY';
  if (up.includes('FINNIFTY') || up.includes('FIN NIFTY')) return 'FINNIFTY';
  if (up.includes('BANKNIFTY') || up.includes('BANK NIFTY')) return 'BANKNIFTY';
  if (up.includes('BANKEX')) return 'BANKEX';
  if (up.includes('SENSEX')) return 'SENSEX';
  if (up.includes('NIFTY')) return 'NIFTY';
  return '';
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const isoDate = (y, m, d) => {
  y = Number(y); m = Number(m); d = Number(d);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (!(y > 2000 && y < 2100) || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
};

// reads the "Period: ..." (or "Date: ...") line of a strategy. returns { from, to } as yyyy-mm-dd, or null
// [bulk v7] a date range written inside the sentence, e.g. "... 01.01.2026 to 03.12.2026 ..." (no "Period:" word needed)
const DATE_TOK = '(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4}|\\d{1,2}(?:st|nd|rd|th)?[ \\t]+[A-Za-z]{3,9}\\.?,?[ \\t]+\\d{4}|[A-Za-z]{3,9}\\.?[ \\t]+\\d{1,2}(?:st|nd|rd|th)?,?[ \\t]+\\d{4})';
function extractRange(t) { // [bulk v7]
  const re = new RegExp('(' + DATE_TOK + ')[ \\t]*(?:to|till|until|through|-|\\u2013)[ \\t]*(' + DATE_TOK + ')', 'i');
  const m = t.match(re);
  return m ? extractPeriod('Period: ' + m[0], true) : null;
}

export function extractPeriod(raw, nf) {
  const t = String(raw || '').replace(/[\u00a0\u2007\u202f]/g, ' ');
  const lm = t.match(/^[ \t#*]*(?:backtest[ \t]+)?(?:period|date[ \t]*range|dates?)\b[^\n]*$/im);
  if (!lm) return nf ? null : extractRange(t);
  const line = lm[0];
  const found = [];
  let m;
  const r1 = /(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/g;
  while ((m = r1.exec(line)) !== null) found.push({ i: m.index, v: isoDate(m[1], m[2], m[3]) });
  const r2 = /(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/g;
  while ((m = r2.exec(line)) !== null) found.push({ i: m.index, v: isoDate(m[3], m[2], m[1]) });
  const r3 = /(\d{1,2})(?:st|nd|rd|th)?[ \t]+([A-Za-z]{3,9})\.?,?[ \t]+(\d{4})/g;
  while ((m = r3.exec(line)) !== null) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mo) found.push({ i: m.index, v: isoDate(m[3], mo, m[1]) });
  }
  const r4 = /([A-Za-z]{3,9})\.?[ \t]+(\d{1,2})(?:st|nd|rd|th)?,?[ \t]+(\d{4})/g;
  while ((m = r4.exec(line)) !== null) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo) found.push({ i: m.index, v: isoDate(m[3], mo, m[2]) });
  }
  const vals = found.filter((x) => x.v).sort((a, b) => a.i - b.i).map((x) => x.v);
  if (!vals.length) return nf ? null : extractRange(t);
  let from = vals[0];
  let to = vals[1] || vals[0];
  if (from > to) { const x = from; from = to; to = x; }
  return { from, to };
}

// which dates the run uses: the prompt's Period first (default), then the AI's dates, then the From/To of the run settings
export function resolveDates(prompt, st, cfg) {
  if (cfg.dateMode !== 'settings') {
    const p = extractPeriod(prompt);
    if (p) return { from: p.from, to: p.to, src: 'prompt' };
    const isoOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
    if (isoOk(st.fromDate) && isoOk(st.toDate)) return { from: st.fromDate, to: st.toDate, src: 'AI' };
  }
  return { from: cfg.fromDate, to: cfg.toDate, src: 'settings' };
}

const nz = (v) => v !== '' && v !== null && v !== undefined && v !== 0 && v !== false && v !== '0';
const pair = (k, v, u) => (nz(v) ? [k, String(v) + (u ? ' ' + u : '')] : null);

// the text sent to the AI: the strategy block without a trailing "Strategy 2" style heading that belongs to the next one
export function promptFor(raw) {
  const lines = String(raw || '').replace(/\r/g, '').split('\n');
  const isNoise = (l) => {
    const t = l.trim();
    if (!t) return true;
    if (/^[-=_*#~\s]{2,}$/.test(t)) return true;
    if (/^[#*\s]*(strategy|strat|test|case|set|no\.?)\s*[#:.\-]?\s*\d+\s*[:.\-)]?\s*$/i.test(t)) return true;
    return false;
  };
  while (lines.length && isNoise(lines[lines.length - 1])) lines.pop();
  return lines.join('\n').trim();
}

// same request the Analyze button sends; retries on busy / network errors
/* PARSECACHE_V1: same prompt -> AI is called once, later calls reuse the result (prepass, Run, re-run) */
const PARSE_CACHE = {};
export async function fetchParse(prompt, cancelRef) {
  const k = String(prompt);
  if (PARSE_CACHE[k]) return JSON.parse(PARSE_CACHE[k]);
  const d = await fetchParseRaw(prompt, cancelRef);
  try { if (d && d.status === 'success') PARSE_CACHE[k] = JSON.stringify(d); } catch (e) { /* cache is optional */ }
  return d;
}
async function fetchParseRaw(prompt, cancelRef) {
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (cancelRef && cancelRef.current) throw new Error('Cancelled');
    try {
      const r = await fetch(API + '/parse_strategy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) });
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (r.ok && j) return j;
      const msg = (j && (j.detail || j.error || j.message)) || ('AI parse failed (' + r.status + ')');
      lastErr = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      if (r.status !== 429 && r.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
    await sleep(3000 * (attempt + 1));
  }
  throw lastErr || new Error('AI parse failed');
}

/* ---------- step 2: copy of AIParseSection post-processing ---------- */
const isFilled = (v) => {
  if (v === null || v === undefined) return false;
  const s = String(v).trim();
  if (s === '') return false;
  const n = parseFloat(s);
  if (!isNaN(n)) return n !== 0;
  return true;
};

const toNumberIfPossible = (v) => {
  if (typeof v !== 'string') return v;
  const n = parseFloat(v);
  return isNaN(n) ? v : n;
};

const parseValueUnit = (rawValue, rawUnit, defaultUnit) => {
  let value = rawValue ?? '';
  let unit = rawUnit || '';
  if (typeof value === 'string') {
    const lower = value.toLowerCase();
    if (lower.includes('%')) unit = '%';
    else if (lower.includes('pt') || lower.includes('point')) unit = 'Pts';
    else if (lower.includes('rs') || lower.includes('rupee') || lower.includes('\u20b9')) unit = 'Rs';
    value = toNumberIfPossible(value);
  }
  return { value, unit: unit || defaultUnit };
};

export function postProcessParsed(data, promptText) {
  const promptUp = String(promptText || '').toUpperCase();
  const riskObj = data.risk_management || {};

  const combT = parseValueUnit(
    data.combinedPremiumTarget ?? data.combined_premium_target ?? riskObj.combinedPremiumTarget ?? riskObj.combined_premium_target ?? '',
    data.combinedPremiumTargetUnit ?? data.combined_premium_target_unit ?? riskObj.combinedPremiumTargetUnit ?? riskObj.combined_premium_target_unit ?? '',
    ''
  );
  let rawCombTarget = combT.value;
  let combTargetUnit = combT.unit;

  const combS = parseValueUnit(
    data.combinedPremiumSL ?? data.combined_premium_sl ?? riskObj.combinedPremiumSL ?? riskObj.combined_premium_sl ?? '',
    data.combinedPremiumSLUnit ?? data.combined_premium_sl_unit ?? riskObj.combinedPremiumSLUnit ?? riskObj.combined_premium_sl_unit ?? '',
    ''
  );
  let rawCombSL = combS.value;
  let combSLUnit = combS.unit;

  const hasPts = /\b(PT|PTS|POINT|POINTS)\b/.test(promptUp);
  const hasRs = /\b(RS|RUPEE|RUPEES)\b/.test(promptUp);
  const hasPercent = /(%|\bPERCENT\b)/.test(promptUp);

  if (hasPts && !hasPercent) {
    if (isFilled(rawCombTarget)) combTargetUnit = 'Pts';
    if (isFilled(rawCombSL)) combSLUnit = 'Pts';
  } else if (hasRs && !hasPercent) {
    if (isFilled(rawCombTarget)) combTargetUnit = 'Rs';
    if (isFilled(rawCombSL)) combSLUnit = 'Rs';
  }

  combTargetUnit = combTargetUnit || 'Pts';
  combSLUnit = combSLUnit || 'Pts';

  const overT = parseValueUnit(
    data.overallStrategyTarget ?? data.overall_strategy_target ?? data.overallTarget ?? data.overall_target ?? riskObj.overallTarget ?? riskObj.overallStrategyTarget ?? riskObj.overall_strategy_target ?? riskObj.overall_target ?? '',
    data.overallStrategyTargetUnit ?? data.overall_strategy_target_unit ?? data.overallTargetUnit ?? data.overall_target_unit ?? riskObj.overallTargetUnit ?? riskObj.overallStrategyTargetUnit ?? riskObj.overall_strategy_target_unit ?? riskObj.overall_target_unit ?? '',
    'Rs'
  );
  const rawOverallTarget = overT.value;
  const overallTargetUnit = overT.unit;

  const overS = parseValueUnit(
    data.overallStrategySL ?? data.overall_strategy_sl ?? data.overallSL ?? data.overall_sl ?? riskObj.overallSL ?? riskObj.overallStrategySL ?? riskObj.overall_strategy_sl ?? riskObj.overall_sl ?? '',
    data.overallStrategySLUnit ?? data.overall_strategy_sl_unit ?? data.overallSLUnit ?? data.overall_sl_unit ?? riskObj.overallSLUnit ?? riskObj.overallStrategySLUnit ?? riskObj.overall_strategy_sl_unit ?? riskObj.overall_sl_unit ?? '',
    'Rs'
  );
  const rawOverallSL = overS.value;
  const overallSLUnit = overS.unit;

  data.combined_premium_target = rawCombTarget;
  data.combined_premium_target_unit = combTargetUnit;
  data.combinedPremiumTarget = rawCombTarget;
  data.combinedPremiumTargetUnit = combTargetUnit;

  data.combined_premium_sl = rawCombSL;
  data.combined_premium_sl_unit = combSLUnit;
  data.combinedPremiumSL = rawCombSL;
  data.combinedPremiumSLUnit = combSLUnit;

  if (!data.risk_management) data.risk_management = {};
  data.risk_management.combined_premium_target = rawCombTarget;
  data.risk_management.combined_premium_target_unit = combTargetUnit;
  data.risk_management.combinedPremiumTarget = rawCombTarget;
  data.risk_management.combinedPremiumTargetUnit = combTargetUnit;

  data.risk_management.combined_premium_sl = rawCombSL;
  data.risk_management.combined_premium_sl_unit = combSLUnit;
  data.risk_management.combinedPremiumSL = rawCombSL;
  data.risk_management.combinedPremiumSLUnit = combSLUnit;

  data.overall_strategy_target = rawOverallTarget;
  data.overallStrategyTarget = rawOverallTarget;
  data.overall_strategy_target_unit = overallTargetUnit;
  data.overallStrategyTargetUnit = overallTargetUnit;

  data.overall_strategy_sl = rawOverallSL;
  data.overallStrategySL = rawOverallSL;
  data.overall_strategy_sl_unit = overallSLUnit;
  data.overallStrategySLUnit = overallSLUnit;

  data.risk_management.overall_strategy_target = rawOverallTarget;
  data.risk_management.overallStrategyTarget = rawOverallTarget;
  data.risk_management.overall_target = rawOverallTarget;
  data.risk_management.overallTarget = rawOverallTarget;
  data.risk_management.overall_strategy_target_unit = overallTargetUnit;
  data.risk_management.overallStrategyTargetUnit = overallTargetUnit;
  data.risk_management.overallTargetUnit = overallTargetUnit;

  data.risk_management.overall_strategy_sl = rawOverallSL;
  data.risk_management.overallStrategySL = rawOverallSL;
  data.risk_management.overall_sl = rawOverallSL;
  data.risk_management.overallSL = rawOverallSL;
  data.risk_management.overall_strategy_sl_unit = overallSLUnit;
  data.risk_management.overallStrategySLUnit = overallSLUnit;
  data.risk_management.overallSLUnit = overallSLUnit;

  return data;
}

/* ---------- step 3: copy of useAppLogic.handleParsedDataSuccess (returns the values instead of setting state) ---------- */
export function mapParsedToState(data, promptText) {
  let extractedTicker = '';
  const promptUp = String(promptText || '').toUpperCase();

  if (promptUp.includes('MIDCPNIFTY') || promptUp.includes('MIDCAP')) extractedTicker = 'MIDCPNIFTY';
  else if (promptUp.includes('FINNIFTY') || promptUp.includes('FIN NIFTY')) extractedTicker = 'FINNIFTY';
  else if (promptUp.includes('BANKNIFTY') || promptUp.includes('BANK NIFTY')) extractedTicker = 'BANKNIFTY';
  else if (promptUp.includes('BANKEX')) extractedTicker = 'BANKEX';
  else if (promptUp.includes('SENSEX')) extractedTicker = 'SENSEX';
  else if (promptUp.includes('NIFTY')) extractedTicker = 'NIFTY';

  const inst = data.instrument_settings || {};
  const entry = data.entry_settings || {};
  const risk = data.risk_management || {};
  const dates = data.date_settings || {};

  const isDynamicFlag = data.is_dynamic || entry.is_dynamic || (entry.strategyType && String(entry.strategyType).toLowerCase() === 'dynamic') || (entry.entryTime && String(entry.entryTime).toLowerCase() === 'dynamic') || !!data.strategy_function || false;

  const finalTicker = extractedTicker || inst.ticker || '';

  const globalTrailX = risk.trailMoveX ?? risk.trail_x ?? risk.trailX ?? data.trailMoveX ?? data.trailX ?? data.trail_x ?? '';
  const globalTrailY = risk.trailPointY ?? risk.trailMoveY ?? risk.trail_y ?? risk.trailY ?? data.trailMoveY ?? data.trailPointY ?? data.trailY ?? data.trail_y ?? '';
  // [TRAILUNIT_V1] global trail unit from extractor (risk_management.trailUnitX / trailUnitY)
  const _trUnitNorm = (v) => { const s = String(v ?? '').trim().toLowerCase(); if (!s) return ''; if (s.includes('%') || s.startsWith('pct') || s.includes('percent')) return '%'; if (s.startsWith('pt') || s.includes('point')) return 'Pts'; return ''; };
  const globalTrailUnitX = _trUnitNorm(risk.trailUnitX ?? risk.trail_unit_x ?? risk.trailUnit ?? data.trailUnitX ?? data.trailUnit ?? '');
  const globalTrailUnitY = _trUnitNorm(risk.trailUnitY ?? risk.trail_unit_y ?? risk.trailUnit ?? data.trailUnitY ?? data.trailUnit ?? '') || globalTrailUnitX;

  const timeLoopLimit = risk.timeLoopLimit ?? risk.time_loop_limit ?? data.timeLoopLimit ?? data.time_loop_limit ?? 1;
  const slNum = Number(data.slippage);
  const slippage = data.slippage !== null && data.slippage !== undefined && data.slippage !== '' && !isNaN(slNum) && slNum > 0 ? String(slNum) : '';

  const extractUnit = (val, defaultUnit = 'Pts') => {
    if (val === null || val === undefined || val === '') return defaultUnit;
    const strVal = String(val).toLowerCase();
    if (strVal.includes('%') || strVal.includes('percent')) return '%';
    if (strVal.includes('rs') || strVal.includes('rupee') || strVal.includes('inr')) return 'Rs';
    if (strVal.includes('pt') || strVal.includes('point')) return 'Pts';
    return defaultUnit;
  };

  let rawOverallTarget = risk.overallTarget ?? risk.overallStrategyTarget ?? risk.overall_strategy_target ?? risk.overall_target ?? data.overallTarget ?? data.overallStrategyTarget ?? data.overall_strategy_target ?? data.overall_target ?? '';
  let rawOverallSL = risk.overallSL ?? risk.overallStrategySL ?? risk.overall_strategy_sl ?? risk.overall_sl ?? data.overallSL ?? data.overallStrategySL ?? data.overall_strategy_sl ?? data.overall_sl ?? '';

  let rawCombinedTarget = data.combinedPremiumTarget ?? data.combined_premium_target ?? risk.combinedPremiumTarget ?? risk.combined_premium_target ?? risk.combinedTarget ?? data.combinedTarget ?? risk.combined_target ?? data.combined_target ?? '';
  let rawCombinedSL = data.combinedPremiumSL ?? data.combined_premium_sl ?? risk.combinedPremiumSL ?? risk.combined_premium_sl ?? risk.combinedSL ?? data.combinedSL ?? risk.combined_sl ?? data.combined_sl ?? risk.combinedPremiumStopLoss ?? risk.combined_premium_stop_loss ?? risk.combinedStopLoss ?? risk.combined_stop_loss ?? data.combinedStopLoss ?? data.combined_stop_loss ?? '';

  const overallTargetUnitVal = risk.overallTargetUnit ?? risk.overallStrategyTargetUnit ?? risk.overall_strategy_target_unit ?? risk.overall_target_unit ?? extractUnit(rawOverallTarget, 'Rs');
  const overallSLUnitVal = risk.overallSLUnit ?? risk.overallStrategySLUnit ?? risk.overall_strategy_sl_unit ?? risk.overall_sl_unit ?? extractUnit(rawOverallSL, 'Rs');

  const combinedTargetUnitVal = data.combinedPremiumTargetUnit || data.combined_premium_target_unit || risk.combinedPremiumTargetUnit || risk.combined_premium_target_unit || extractUnit(rawCombinedTarget, 'Pts');
  const combinedSLUnitVal = data.combinedPremiumSLUnit || data.combined_premium_sl_unit || risk.combinedPremiumSLUnit || risk.combined_premium_sl_unit || extractUnit(rawCombinedSL, 'Pts');

  const extractNumber = (val) => {
    if (val === null || val === undefined || val === '') return '';
    return String(val).replace(/[^0-9.]/g, '');
  };

  const valCombinedTarget = extractNumber(rawCombinedTarget);
  const valCombinedSL = extractNumber(rawCombinedSL);

  const hasCombined = (valCombinedTarget !== '' && parseFloat(valCombinedTarget) > 0) ||
                      (valCombinedSL !== '' && parseFloat(valCombinedSL) > 0);

  const cleanOverallTarget = extractNumber(rawOverallTarget);
  const cleanOverallSL = extractNumber(rawOverallSL);

  const rxNum = (...vals) => { for (const v of vals) { const n = parseFloat(v); if (!isNaN(n) && n > 0) return String(n); } return ''; };
  const rxUnit = (v, d) => { const s = String(v ?? '').toLowerCase(); if (s.includes('%') || s.includes('percent')) return '%'; if (s.includes('rs') || s.includes('rupee') || s.includes('inr')) return 'Rs'; if (s.includes('pt') || s.includes('point')) return 'Pts'; return d; };
  const riskExtra = {
    overallLockTrigger: rxNum(risk.overallLockTrigger, risk.overall_lock_trigger),
    overallLockProfit: rxNum(risk.overallLockProfit, risk.overall_lock_profit),
    overallLockTrailX: rxNum(risk.overallLockTrailX, risk.overall_lock_trail_x),
    overallLockTrailY: rxNum(risk.overallLockTrailY, risk.overall_lock_trail_y),
    overallLockUnit: rxUnit(risk.overallLockUnit ?? risk.overall_lock_unit, 'Rs'),
    overallIntrabar: Boolean(risk.overallIntrabar ?? risk.overall_intrabar ?? false),
    combinedLockTrigger: rxNum(risk.combinedLockTrigger, risk.combined_lock_trigger),
    combinedLockProfit: rxNum(risk.combinedLockProfit, risk.combined_lock_profit),
    combinedLockTrailX: rxNum(risk.combinedLockTrailX, risk.combined_lock_trail_x),
    combinedLockTrailY: rxNum(risk.combinedLockTrailY, risk.combined_lock_trail_y),
    combinedTrailX: rxNum(risk.combinedTrailX, risk.combined_trail_x),
    combinedTrailY: rxNum(risk.combinedTrailY, risk.combined_trail_y),
    combinedLockUnit: rxUnit(risk.combinedLockUnit ?? risk.combined_lock_unit, 'Pts')
  };

  let indicators = [];
  if (data.indicators && Array.isArray(data.indicators)) {
    indicators = data.indicators.map((ind, idx) => {
      let parsedSettings = '';
      if (ind.settings) {
        parsedSettings = typeof ind.settings === 'object' ? JSON.stringify(ind.settings).replace(/["{}]/g, '').replace(/:/g, ': ') : ind.settings;
      } else {
        const { name, indicator, ...rest } = ind;
        parsedSettings = Object.entries(rest).map(([k, v]) => `${k}: ${v}`).join(', ');
      }
      return { id: Date.now() + idx, name: ind.name || ind.indicator || 'Unknown', settings: parsedSettings || '' };
    });
  }

  let legs = [];
  if (data.legs && Array.isArray(data.legs)) {
    legs = data.legs.map((leg, idx) => {
      let rawSlVal = leg.stopLoss ?? leg.stop_loss ?? '';
      let extractedSlUnit = leg.slUnit || leg.sl_unit || leg.stopLossUnit || leg.stop_loss_unit || '';

      if (typeof rawSlVal === 'string') {
        if (rawSlVal.toLowerCase().includes('pt') || rawSlVal.toLowerCase().includes('point')) extractedSlUnit = 'Pts';
        else if (rawSlVal.includes('%')) extractedSlUnit = '%';
        rawSlVal = parseFloat(rawSlVal) || '';
      }

      let rawTargetVal = leg.target ?? '';
      let extractedTargetUnit = leg.targetUnit || leg.target_unit || '';

      if (typeof rawTargetVal === 'string') {
        if (rawTargetVal.toLowerCase().includes('pt') || rawTargetVal.toLowerCase().includes('point')) extractedTargetUnit = 'Pts';
        else if (rawTargetVal.includes('%')) extractedTargetUnit = '%';
        rawTargetVal = parseFloat(rawTargetVal) || '';
      }

      const trailSlObj = leg.trail_sl || {};

      let rawTrailX = leg.trailX ?? leg.trailMoveX ?? trailSlObj.x ?? trailSlObj.trailMoveX ?? leg.trail_x ?? leg.trailMove ?? leg.trail_move ?? leg.move ?? leg.trail_points ?? globalTrailX ?? '';
      let extractedTrailUnitX = leg.trailUnitX ?? leg.trail_unit_x ?? leg.trailUnit ?? (globalTrailUnitX || '');
      if (typeof rawTrailX === 'string') {
        if (rawTrailX.includes('%')) extractedTrailUnitX = '%';
        else if (rawTrailX.toLowerCase().includes('pt') || rawTrailX.toLowerCase().includes('point')) extractedTrailUnitX = 'Pts';
        rawTrailX = parseFloat(rawTrailX) || '';
      }

      let rawTrailY = leg.trailY ?? leg.trailMoveY ?? leg.trailPointY ?? trailSlObj.y ?? trailSlObj.trailMoveY ?? trailSlObj.trailPointY ?? leg.trail_y ?? leg.stopLossMove ?? leg.stop_loss_move ?? leg.slMove ?? leg.sl_move ?? globalTrailY ?? '';
      let extractedTrailUnitY = leg.trailUnitY ?? leg.trail_unit_y ?? leg.trailUnit ?? (globalTrailUnitY || '');
      if (typeof rawTrailY === 'string') {
        if (rawTrailY.includes('%')) extractedTrailUnitY = '%';
        else if (rawTrailY.toLowerCase().includes('pt') || rawTrailY.toLowerCase().includes('point')) extractedTrailUnitY = 'Pts';
        rawTrailY = parseFloat(rawTrailY) || '';
      }

      let strictPosition = (leg.position || leg.action || '').toString().toUpperCase();

      let resolvedExpiryType = leg.expiryType || leg.expiry_type || leg.expiry || '';
      if (resolvedExpiryType) {
        const expStr = resolvedExpiryType.toString().toUpperCase();
        if (expStr.includes('MONTH')) {
          resolvedExpiryType = expStr.includes('NEXT') ? 'NEXT_MONTH' : 'CURRENT_MONTH';
        } else if (expStr.includes('NEXT') || expStr.includes('FAR')) {
          resolvedExpiryType = 'NEXT_WEEK';
        } else if (expStr.includes('CURRENT')) {
          resolvedExpiryType = 'CURRENT_WEEK';
        }
      }

      const resolvedSegment = leg.segment || inst.underlyingFrom || inst.segment || '';
      const isOptions = resolvedSegment.toUpperCase() === 'OPTIONS';

      const currentAsset = finalTicker || leg.ticker || leg.asset || 'NIFTY';
      const stepSize = INDEX_STEP_SIZES[currentAsset] || 50;
      const resolvedCriteria = isOptions ? normalizeCriteria(leg.strikeCriteria || leg.strike_criteria) : '';

      let resolvedDistance = leg.distance !== undefined ? leg.distance : (leg.strikeDistance !== undefined ? leg.strikeDistance : (leg.strike_distance !== undefined ? leg.strike_distance : ''));

      if ((leg.strike_offset || leg.strikeOffset) && (resolvedDistance === '' || resolvedDistance === null)) {
        resolvedDistance = Math.max(1, Math.round(Math.abs(leg.strike_offset || leg.strikeOffset) / stepSize));
      } else if (resolvedDistance !== '' && resolvedDistance > 30) {
        resolvedDistance = Math.max(1, Math.round(resolvedDistance / stepSize));
      }

      return {
        id: leg.id || Date.now() + idx,
        ticker: finalTicker || leg.ticker || leg.asset || '',
        timeframe: leg.timeframe || inst.timeframe || '',
        entryTime: leg.entryTime || leg.entry_time || entry.entryTime || '',
        exitTime: leg.exitTime || leg.exit_time || entry.exitTime || '',

        segment: resolvedSegment,
        position: strictPosition,
        lots: leg.lots !== undefined ? parseInt(leg.lots, 10) : '',

        optionType: isOptions ? (leg.optionType || leg.option_type || '') : '',
        expiry: isOptions ? resolvedExpiryType : '',
        expiryType: isOptions ? resolvedExpiryType : '',
        strikeCriteria: resolvedCriteria,
        targetPremium: isOptions ? (leg.targetPremium || leg.target_premium || leg.premium || '') : '',
        lowerPremium: isOptions ? (leg.lowerPremium || leg.lower_premium || '') : '',
        upperPremium: isOptions ? (leg.upperPremium || leg.upper_premium || '') : '',
        spotPercent: isOptions ? (leg.spotPercent ?? leg.spot_percent ?? '') : '',
        straddleMultiplier: isOptions ? (leg.straddleMultiplier ?? leg.straddle_multiplier ?? 1) : '',

        strikeType: isOptions ? (leg.strikeType || leg.strike_type || (resolvedCriteria === '% of Spot' || resolvedCriteria === 'Straddle Width' ? 'OTM' : '')) : '',
        strikeDistance: isOptions ? resolvedDistance : '',
        strike_offset: 0,

        stopLoss: hasCombined ? "" : rawSlVal,
        target: hasCombined ? "" : rawTargetVal,

        slUnit: extractedSlUnit,
        targetUnit: extractedTargetUnit,

        spotSL: leg.spotSL ?? leg.spot_sl ?? leg.spotSl ?? 0,
        spotSLUnit: leg.spotSLUnit || leg.spot_sl_unit || 'Pts',
        spotTarget: leg.spotTarget ?? leg.spot_target ?? 0,
        spotTargetUnit: leg.spotTargetUnit || leg.spot_target_unit || 'Pts',

        lockTrigger: leg.lockTrigger ?? leg.lock_trigger ?? 0,
        lockProfit: leg.lockProfit ?? leg.lock_profit ?? 0,
        lockTrailX: leg.lockTrailX ?? leg.lock_trail_x ?? 0,
        lockTrailY: leg.lockTrailY ?? leg.lock_trail_y ?? 0,
        lockUnit: leg.lockUnit || leg.lock_unit || 'Pts',

        slToCostTrigger: leg.slToCostTrigger ?? leg.sl_to_cost_trigger ?? 0,
        slToCostUnit: leg.slToCostUnit || leg.sl_to_cost_unit || 'Pts',

        trailX: rawTrailX,
        trailY: rawTrailY,
        trailUnitX: extractedTrailUnitX,
        trailUnitY: extractedTrailUnitY,

        sl_reentry_count: leg.sl_reentry_count ?? leg.sl_reentry ?? leg.slReentry ?? 0,
        slReentry: leg.sl_reentry_count ?? leg.sl_reentry ?? leg.slReentry ?? 0,
        sl_reexecute: leg.sl_reexecute ?? leg.sl_reexecute_count ?? leg.slReexecute ?? 0,
        slReexecute: leg.sl_reexecute ?? leg.sl_reexecute_count ?? leg.slReexecute ?? 0,
        target_reexecute: leg.target_reexecute ?? leg.targetReexecute ?? 0,
        targetReexecute: leg.target_reexecute ?? leg.targetReexecute ?? 0,
        target_reentry: leg.target_reentry ?? leg.targetReentry ?? 0,
        targetReentry: leg.target_reentry ?? leg.targetReentry ?? 0,

        waitForCandleClose: leg.wait_for_candle_close || leg.waitForCandleClose || false,
        waitAndTrade: leg.wait_and_trade || leg.waitAndTrade || false,
        costToCost: leg.cost_to_cost || leg.costToCost || false,
        moveToStoploss: leg.move_to_stoploss || leg.moveToStoploss || false,

        slOnClose: leg.slOnClose ?? leg.sl_on_close ?? false,
        noProfitExitTime: leg.noProfitExitTime ?? leg.no_profit_exit_time ?? '',
        noProfitMin: leg.noProfitMin ?? leg.no_profit_min ?? 0,
        noProfitUnit: leg.noProfitUnit || leg.no_profit_unit || 'Pts',
        moveOtherToCost: leg.moveOtherToCost ?? leg.move_other_to_cost ?? false,
        exit_after_minutes: leg.exit_after_minutes ?? leg.exitAfterMinutes ?? 0,
        phase_risk: Array.isArray(leg.phase_risk) ? leg.phase_risk : (Array.isArray(leg.phaseRisk) ? leg.phaseRisk : []),
        leg_mtm_sl: leg.leg_mtm_sl ?? leg.legMtmSl ?? 0,
        leg_mtm_sl_unit: leg.leg_mtm_sl_unit || 'Rs',

        condition: leg.condition || leg.trigger_condition || '',
        trigger_condition: leg.trigger_condition || leg.condition || '',
        is_recurring: leg.is_recurring !== undefined ? leg.is_recurring : (Boolean(leg.condition || leg.trigger_condition)),
        cutoff_time: cutoffFor(leg.cutoff_time, leg.entryTime || leg.entry_time || entry.entryTime),
        entry_on_open: leg.entry_on_open !== undefined ? leg.entry_on_open : (Boolean(leg.condition || leg.trigger_condition))
      };
    });
  }

  return {
    isDynamic: isDynamicFlag,
    promptText: String(promptText || ''),
    ticker: finalTicker,
    timeframe: inst.timeframe || '',
    underlyingFrom: inst.underlyingFrom || inst.segment || '',
    qty: inst.qty !== undefined ? inst.qty : '',
    transactionType: inst.transactionType || '',
    strategyType: entry.strategyType || '',
    entryTime: entry.entryTime || '',
    exitTime: entry.exitTime || '',
    fromDate: dates.fromDate || '',
    toDate: dates.toDate || '',
    trailMoveX: globalTrailX,
    trailPointY: globalTrailY,
    timeLoopLimit,
    slippage,
    overallStrategyTarget: parseFloat(cleanOverallTarget) > 0 ? cleanOverallTarget : '',
    overallStrategyTargetUnit: overallTargetUnitVal,
    overallStrategySL: parseFloat(cleanOverallSL) > 0 ? cleanOverallSL : '',
    overallStrategySLUnit: overallSLUnitVal,
    combinedPremiumTarget: valCombinedTarget,
    combinedPremiumTargetUnit: combinedTargetUnitVal,
    combinedPremiumSL: valCombinedSL,
    combinedPremiumSLUnit: combinedSLUnitVal,
    riskExtra,
    indicators,
    legs
  };
}

/* ---------- step 4: copy of useAppLogic.runBacktest payload ---------- */
export function buildRunPayload(st, promptText, cfg) {
  const conditionBasedLoop = st.isDynamic || String(st.entryTime).toLowerCase() === 'dynamic' || String(st.strategyType).toLowerCase() === 'dynamic';

  const formattedLegs = st.legs.map((leg) => ({
    id: leg.id,
    ticker: leg.ticker || st.ticker,
    timeframe: leg.timeframe || st.timeframe,
    entry_time: String(leg.entryTime).toLowerCase() === 'dynamic' ? 'dynamic' : leg.entryTime,
    exit_time: leg.exitTime,
    segment: leg.segment,
    position: leg.position ? leg.position.toString().toUpperCase() : '',
    option_type: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (leg.option_type || leg.optionType || "").toString().toUpperCase() : '',
    strike_type: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (leg.strike_type || leg.strikeType || "").toString().toUpperCase() : '',
    strike_criteria: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (leg.strikeCriteria || 'Strike Type') : '',
    strikeCriteria: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (leg.strikeCriteria || 'Strike Type') : '',
    spotPercent: Number(leg.spotPercent) || 0,
    targetPremium: Number(leg.targetPremium ?? leg.target_premium) || 0,
    lowerPremium: Number(leg.lowerPremium) || 0,
    upperPremium: Number(leg.upperPremium) || 0,
    straddleMultiplier: Number(leg.straddleMultiplier) || 1,
    expiry: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (leg.expiry || leg.expiryType || '') : '',
    expiry_type: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (leg.expiryType || leg.expiry || '') : '',

    lots: parseInt(leg.lots, 10) || 1,
    strike_distance: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (parseInt(leg.strikeDistance || leg.strike_offset) || 0) : 0,
    strike_offset: leg.segment && leg.segment.toUpperCase() === 'OPTIONS' ? (parseInt(leg.strike_offset || leg.strikeDistance || leg.strikeOffset) || 0) : 0,

    target: leg.target || 0,
    target_unit: leg.target_unit || leg.targetUnit || '%',
    stop_loss: leg.stopLoss || 0,
    sl_unit: leg.sl_unit || leg.slUnit || '%',

    spot_sl: Number(leg.spotSL ?? leg.spot_sl) || 0,
    spot_sl_unit: leg.spotSLUnit || leg.spot_sl_unit || 'Pts',
    spot_target: Number(leg.spotTarget ?? leg.spot_target) || 0,
    spot_target_unit: leg.spotTargetUnit || leg.spot_target_unit || 'Pts',

    lock_trigger: Number(leg.lockTrigger ?? leg.lock_trigger) || 0,
    lock_profit: Number(leg.lockProfit ?? leg.lock_profit) || 0,
    lock_trail_x: Number(leg.lockTrailX ?? leg.lock_trail_x) || 0,
    lock_trail_y: Number(leg.lockTrailY ?? leg.lock_trail_y) || 0,
    lock_unit: leg.lockUnit || leg.lock_unit || 'Pts',

    sl_to_cost_trigger: Number(leg.slToCostTrigger ?? leg.sl_to_cost_trigger) || 0,
    sl_to_cost_unit: leg.slToCostUnit || leg.sl_to_cost_unit || 'Pts',

    trail_sl: { x: leg.trailX || 0, y: leg.trailY || 0, unit_x: leg.trailUnitX || 'Pts', unit_y: leg.trailUnitY || 'Pts' },

    sl_reentry_count: parseInt(leg.sl_reentry_count || leg.sl_reentry || leg.slReentry || 0, 10),
    sl_reexecute: parseInt(leg.sl_reexecute || leg.sl_reexecute_count || leg.slReexecute || 0, 10),
    target_reexecute: parseInt(leg.target_reexecute || leg.targetReexecute || 0, 10),
    target_reentry: parseInt((leg.target_reexecute || leg.targetReexecute) ? 0 : (leg.target_reentry || leg.targetReentry || 0), 10),

    wait_for_candle_close: leg.waitForCandleClose || false,
    wait_and_trade: leg.waitAndTrade || false,
    cost_to_cost: leg.costToCost || false,
    move_to_stoploss: leg.moveToStoploss || false,

    sl_on_close: !!leg.slOnClose,
    no_profit_exit_time: leg.noProfitExitTime || '',
    no_profit_min: Number(leg.noProfitMin) || 0,
    no_profit_unit: leg.noProfitUnit || 'Pts',
    move_other_to_cost: !!leg.moveOtherToCost,
    exit_after_minutes: Number(leg.exit_after_minutes ?? leg.exitAfterMinutes) || 0,
    phase_risk: Array.isArray(leg.phase_risk) ? leg.phase_risk : [],
    leg_mtm_sl: Number(leg.leg_mtm_sl ?? leg.legMtmSl) || 0,
    leg_mtm_sl_unit: leg.leg_mtm_sl_unit || 'Rs',

    condition: leg.condition || leg.trigger_condition || '',
    trigger_condition: leg.trigger_condition || leg.condition || '',
    is_recurring: leg.is_recurring !== undefined ? leg.is_recurring : (Boolean(leg.condition || leg.trigger_condition)),
    cutoff_time: cutoffFor(leg.cutoff_time, leg.entryTime),
    entry_on_open: leg.entry_on_open !== undefined ? leg.entry_on_open : (Boolean(leg.condition || leg.trigger_condition))
  }));

  const slipVal = cfg.slippage !== '' && cfg.slippage !== null && cfg.slippage !== undefined
    ? Number(cfg.slippage)
    : (st.slippage === '' ? null : Number(st.slippage));

  return {
    user_id: cfg.uid || 'guest_123',
    data_source: 's3',
    fyers_access_token: null,
    strategy_text: promptText,
    day_filters: { weekdays: cfg.weekdays.slice(), dtes: cfg.dtes.slice() },
    slippage: slipVal,
    is_dynamic: conditionBasedLoop,
    timeframe: st.timeframe,
    instrument_settings: { ticker: st.ticker, timeframe: st.timeframe, underlyingFrom: st.underlyingFrom, qty: st.qty, transactionType: st.transactionType },
    date_settings: { fromDate: st.fromDate, toDate: st.toDate },
    entry_settings: { strategyType: st.strategyType, timeframe: st.timeframe, entryTime: st.entryTime, exitTime: st.exitTime },
    risk_management: {
      trailMoveX: st.trailMoveX,
      trailPointY: st.trailPointY,
      time_loop_limit: st.timeLoopLimit ? Number(st.timeLoopLimit) : 1,
      overall_strategy_target: st.overallStrategyTarget ? parseFloat(st.overallStrategyTarget) : null,
      overall_strategy_target_unit: st.overallStrategyTargetUnit,
      overall_strategy_sl: st.overallStrategySL ? parseFloat(st.overallStrategySL) : null,
      overall_strategy_sl_unit: st.overallStrategySLUnit,
      combined_premium_target: st.combinedPremiumTarget ? parseFloat(st.combinedPremiumTarget) : null,
      combined_premium_target_unit: st.combinedPremiumTargetUnit,
      combined_premium_sl: st.combinedPremiumSL ? parseFloat(st.combinedPremiumSL) : null,
      combined_premium_sl_unit: st.combinedPremiumSLUnit,
      overall_lock_trigger: parseFloat(st.riskExtra.overallLockTrigger) || 0,
      overall_lock_profit: parseFloat(st.riskExtra.overallLockProfit) || 0,
      overall_lock_trail_x: parseFloat(st.riskExtra.overallLockTrailX) || 0,
      overall_lock_trail_y: parseFloat(st.riskExtra.overallLockTrailY) || 0,
      overall_lock_unit: st.riskExtra.overallLockUnit,
      overall_intrabar: !!st.riskExtra.overallIntrabar,
      combined_lock_trigger: parseFloat(st.riskExtra.combinedLockTrigger) || 0,
      combined_lock_profit: parseFloat(st.riskExtra.combinedLockProfit) || 0,
      combined_lock_trail_x: parseFloat(st.riskExtra.combinedLockTrailX) || 0,
      combined_lock_trail_y: parseFloat(st.riskExtra.combinedLockTrailY) || 0,
      combined_trail_x: parseFloat(st.riskExtra.combinedTrailX) || 0,
      combined_trail_y: parseFloat(st.riskExtra.combinedTrailY) || 0,
      combined_lock_unit: st.riskExtra.combinedLockUnit
    },
    indicators: st.indicators.map((i) => {
      let parsedSettings = {};

      if (typeof i.settings === 'string' && i.settings.trim() !== '') {
        i.settings.split(',').forEach((pair) => {
          const [key, val] = pair.split(':').map((s) => s.trim());
          if (key && val !== undefined && val !== '') {
            const keyLower = key.toLowerCase();
            let finalVal = val;

            if (['period', 'window', 'fast', 'slow', 'signal', 'length'].some((k) => keyLower.includes(k))) {
              finalVal = parseInt(val, 10);
            } else if (['multiplier', 'std', 'deviation'].some((k) => keyLower.includes(k))) {
              finalVal = parseFloat(val);
            } else if (!isNaN(val)) {
              finalVal = Number(val);
            }

            parsedSettings[key] = finalVal;
          }
        });
      } else if (typeof i.settings === 'object' && i.settings !== null) {
        parsedSettings = { ...i.settings };
        Object.keys(parsedSettings).forEach((key) => {
          const val = parsedSettings[key];
          const keyLower = key.toLowerCase();
          if (['period', 'window', 'fast', 'slow', 'signal', 'length'].some((k) => keyLower.includes(k))) {
            parsedSettings[key] = parseInt(val, 10);
          } else if (['multiplier', 'std', 'deviation'].some((k) => keyLower.includes(k))) {
            parsedSettings[key] = parseFloat(val);
          }
        });
      }

      return {
        name: i.name,
        settings: Object.keys(parsedSettings).length > 0 ? parsedSettings : i.settings
      };
    }),
    legs: formattedLegs
  };
}

/* PATCH_BULKPRO_V1: entry / exit time reader + cutoff fix */
export function normTime(h, m, ap) {
  let H = Number(h);
  const M = Number(m);
  const a = String(ap || '').toLowerCase();
  if (a === 'pm' && H < 12) H += 12;
  if (a === 'am' && H === 12) H = 0;
  if (!(H >= 0 && H <= 23 && M >= 0 && M <= 59)) return '';
  return String(H).padStart(2, '0') + ':' + String(M).padStart(2, '0');
}

export function extractTimes(raw) {
  const t = String(raw || '').replace(/[\u00a0\u2007\u202f]/g, ' ');
  let entry = '';
  let exit = '';
  let m = t.match(/(?:entry|enter|start|begin|checking)[^\n]{0,60}?(\d{1,2}):(\d{2})(?:[ \t]*([ap]m))?/i);
  if (m) entry = normTime(m[1], m[2], m[3]);
  m = t.match(/(?:square[- ]?off|sq[- ]?off|exit)[^\n]{0,60}?(\d{1,2}):(\d{2})(?:[ \t]*([ap]m))?/i);
  if (m) exit = normTime(m[1], m[2], m[3]);
  if (!entry || !exit) {
    const r = t.match(/(\d{1,2}):(\d{2})(?:[ \t]*([ap]m))?[ \t]*(?:to|till|until|-|\u2013)[ \t]*(\d{1,2}):(\d{2})(?:[ \t]*([ap]m))?/i);
    if (r) {
      if (!entry) entry = normTime(r[1], r[2], r[3]);
      if (!exit) exit = normTime(r[4], r[5], r[6]);
    }
  }
  if (!entry || !exit) { /* TANGLISH_TIME_V1: 9.20 ku / 9.50 ku exit (dot times). Dates like 01.11.2026 are skipped by the look-arounds. */
    const re = /(?<![\d.:])(\d{1,2})([.:])(\d{2})(?![\d:]|\.\d)(?:[ \t]*([ap]m))?/gi;
    const found = [];
    let q;
    while ((q = re.exec(t)) !== null) {
      const tm = normTime(q[1], q[3], q[4]);
      if (!tm) continue;
      const before = t.slice(Math.max(0, q.index - 30), q.index);
      const after = t.slice(q.index + q[0].length, q.index + q[0].length + 14);
      const isExit = /(?:square[- ]?off|sq[- ]?off|exit)[^\n\d]{0,25}$/i.test(before) || /^[ \t]*(?:ku|kku|la)?[ \t]*(?:exit|square|sq[- ]?off)/i.test(after);
      const isEntry = /(?:entry|enter|start|begin)[^\n\d]{0,25}$/i.test(before);
      const ok = q[2] === ':' || Boolean(q[4]) || /^[ \t]*(?:ku|kku|la)\b/i.test(after) || isExit || isEntry;
      if (ok) found.push({ tm, isExit });
    }
    if (!exit) { const x = found.find((f) => f.isExit); if (x) exit = x.tm; }
    if (!entry) { const e = found.find((f) => !f.isExit && f.tm !== exit); if (e) entry = e.tm; }
  }
  return { entry, exit };
}

function fixT(s) {
  const x = String(s || '').trim();
  const m = x.match(/^(\d{1,2}):(\d{2})$/);
  return m ? normTime(m[1], m[2], '') || x : x;
}

// 15:00 cutoff fix: an entry at or after the cutoff used to be blocked (0 trades). Now the cutoff moves to 15:29.
export function cutoffFor(cut, entryT) {
  const c = String(cut || '15:00');
  const e = fixT(entryT);
  if (/^\d{2}:\d{2}$/.test(e) && /^\d{2}:\d{2}$/.test(c) && c <= e) return '15:29';
  return c;
}

// global time of the strategy, else the legs' own times (shown as 09:20 / 09:30), else the prompt text
function pickTime(st, which) {
  const key = which === 'entry' ? 'entryTime' : 'exitTime';
  const g = fixT(st[key]);
  const legs = Array.from(new Set((st.legs || []).map((l) => fixT(l[key])).filter(Boolean)));
  if (legs.length > 1) return legs.join(' / ');
  if (g) return g;
  if (legs.length === 1) return legs[0];
  return extractTimes(st.promptText)[which] || '';
}

/* ---------- what the AI understood, for the table and the editor ---------- */
export function summarizeAi(data, st) {
  const ex = typeof data.explanation === 'string' ? data.explanation : (Array.isArray(data.explanation) ? data.explanation.join('\n') : '');
  const label = (l) => [
    String(l.position || '?'),
    String(l.strikeType || ''),
    l.strikeDistance ? String(l.strikeDistance) : '',
    String(l.optionType || (l.segment && String(l.segment).toUpperCase() !== 'OPTIONS' ? 'FUT' : ''))
  ].filter(Boolean).join(' ');
  return {
    explanation: ex,
    entry: pickTime(st, 'entry'),
    exit: pickTime(st, 'exit'),
    legs: st.legs.map(label),
    legTimes: st.legs.map((l) => [fixT(l.entryTime) || pickTime(st, 'entry'), fixT(l.exitTime) || pickTime(st, 'exit')]),
    mtmSL: st.overallStrategySL || '',
    mtmTP: st.overallStrategyTarget || '',
    slip: st.slippage,
    ticker: st.ticker,
    from: st.fromDate || '',
    to: st.toDate || '',
    general: [
      pair('Index', st.ticker), pair('Timeframe', st.timeframe), pair('Segment', st.underlyingFrom), pair('Quantity', st.qty),
      pair('Transaction', st.transactionType), pair('Strategy type', st.strategyType), pair('Dynamic loop', st.isDynamic ? 'yes' : ''),
      pair('Entry', pickTime(st, 'entry')), pair('Exit', pickTime(st, 'exit')), pair('From', st.fromDate), pair('To', st.toDate),
      pair('Overall SL', st.overallStrategySL, st.overallStrategySLUnit), pair('Overall target', st.overallStrategyTarget, st.overallStrategyTargetUnit),
      pair('Combined SL', st.combinedPremiumSL, st.combinedPremiumSLUnit), pair('Combined target', st.combinedPremiumTarget, st.combinedPremiumTargetUnit),
      pair('Slippage in prompt', st.slippage ? st.slippage + '%' : '')
    ].filter(Boolean),
    indicators: (st.indicators || []).map((i) => i.name + (i.settings ? ' (' + i.settings + ')' : '')),
    legsFull: st.legs.map((l) => [
      pair('Position', l.position), pair('Segment', l.segment), pair('Option', l.optionType), pair('Strike by', l.strikeCriteria),
      pair('Strike type', l.strikeType), pair('Distance (steps)', l.strikeDistance), pair('Premium', l.targetPremium), pair('Spot %', l.spotPercent),
      pair('Expiry', l.expiryType), pair('Lots', l.lots), pair('Stop loss', l.stopLoss, l.slUnit), pair('Target', l.target, l.targetUnit),
      pair('Trail X', l.trailX, l.trailUnitX), pair('Trail Y', l.trailY, l.trailUnitY),
      pair('SL re-entry', l.sl_reentry_count), pair('SL re-execute', l.sl_reexecute), pair('Target re-execute', l.target_reexecute), pair('Target re-entry', l.target_reentry),
      pair('Entry', l.entryTime), pair('Exit', l.exitTime), pair('Condition', l.condition), pair('Cutoff', l.condition ? l.cutoff_time : ''),
      pair('Recurring', l.is_recurring ? 'yes' : ''), pair('Wait candle close', l.waitForCandleClose ? 'yes' : ''), pair('Cost to cost', l.costToCost ? 'yes' : ''),
      pair('Spot SL', l.spotSL, l.spotSLUnit), pair('Spot target', l.spotTarget, l.spotTargetUnit), pair('Leg MTM SL', l.leg_mtm_sl, l.leg_mtm_sl_unit),
      pair('Lock trigger', l.lockTrigger, l.lockUnit), pair('Lock profit', l.lockProfit, l.lockUnit), pair('SL to cost', l.slToCostTrigger, l.slToCostUnit),
      pair('Exit after min', l.exit_after_minutes)
    ].filter(Boolean))
  };
}

/* PATCH_TF_V1: timeframe default 1m + retry when the AI asks for confirmation */
// TF_AUTO_BEGIN PATCH_TF_AUTO_V2: Auto timeframe = the one written in the prompt (same values as the normal screen), else 1m
const TF_SUPPORTED = ['1m', '5m', '15m', '30m', '45m', '1h', '3h', '6h', '12h'];
const TF_UNIT = '(minutes|minute|mins|min|hours|hour|hrs|hr|m|h)';
const tfNorm = (n, u) => { const v = Number(n) + (/^h/i.test(u) ? 'h' : 'm'); return TF_SUPPORTED.indexOf(v) >= 0 ? v : ''; };
const detectTf = (p) => {
  const s = String(p || '');
  const pats = [
    new RegExp('\\b(?:time\\s?frame|tf)\\s*(?:is|of)?\\s*[:=\\-]?\\s*(\\d{1,2})\\s?-?\\s?' + TF_UNIT + '\\b', 'i'),
    new RegExp('\\b(\\d{1,2})\\s?-?\\s?' + TF_UNIT + '\\s*(?:time\\s?frame|tf|candles?|chart|bars?)\\b', 'i'),
  ];
  for (let i = 0; i < pats.length; i++) { const m = s.match(pats[i]); if (m) return tfNorm(m[1], m[2]); }
  return '';
};
const hasTfInPrompt = (p) => /\b(?:1|3|5|10|15|30|45)\s?-?\s?(?:m|min|mins|minute|minutes)\b/i.test(String(p || '')) || /\b(?:1|2|3|6|12)\s?-?\s?(?:h|hr|hrs|hour|hours)\b/i.test(String(p || '')) || /\b(?:timeframe|tf)\s*[:=]?\s*\d/i.test(String(p || ''));
const pickTf = (sel, p) => ((sel && sel !== 'auto') ? sel : (detectTf(p) || (hasTfInPrompt(p) ? '' : '1m')));
// TF_AUTO_END

async function parseWithRetry(prompt, cancelRef) {
  const data = await fetchParse(prompt, cancelRef);
  if (data && data.status === 'success') return data;
  const extra = '\n\nNote: The entry and exit times written above are exact and intentional (entries after 15:00 are allowed). Do not ask for confirmation, use these values as given.';
  const d2 = await fetchParse(prompt + extra, cancelRef);
  return d2 && d2.status === 'success' ? d2 : (d2 || data);
}

// full path used by the runner: AI parse -> same post-processing -> same mapping -> same payload
export async function prepareRun(raw, cfg, cancelRef) {
  const prompt = promptFor(raw);
  const data = await parseWithRetry(prompt, cancelRef);
  if (!data || data.status !== 'success') throw new Error('AI needs more info: ' + ((data && data.message) || 'strategy not clear'));
  postProcessParsed(data, prompt);
  const st = mapParsedToState(data, prompt);
  if (!st.legs.length) throw new Error('AI found no legs in this strategy');
  const tfUse = pickTf(cfg.timeframe, prompt);
  if (tfUse) {
    st.timeframe = tfUse;
    st.legs.forEach((l) => { l.timeframe = tfUse; });
  }
  const dd = resolveDates(prompt, st, cfg);
  st.fromDate = dd.from;
  st.toDate = dd.to;
  const payload = buildRunPayload(st, prompt, cfg);
  const ai = summarizeAi(data, st);
  ai.dateSrc = dd.src;
  return { payload, ai, prompt };
}

// parse only (no backtest, no credit): shows how the AI reads a prompt
export async function previewReading(raw, cfg) {
  const prompt = promptFor(raw);
  const data = await parseWithRetry(prompt, null);
  if (!data || data.status !== 'success') throw new Error('AI needs more info: ' + ((data && data.message) || 'strategy not clear'));
  postProcessParsed(data, prompt);
  const st = mapParsedToState(data, prompt);
  const dd = resolveDates(prompt, st, cfg || { dateMode: 'prompt', fromDate: '', toDate: '' });
  st.fromDate = dd.from;
  st.toDate = dd.to;
  const ai = summarizeAi(data, st);
  ai.dateSrc = dd.src;
  return ai;
}
