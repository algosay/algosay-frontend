import { useState, useEffect, useRef } from 'react';
import { auth, db, getUserCredits, deductUserCredit, saveUserStrategy, getUserStrategies, deleteUserStrategy } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore'; 
import { normalizeCriteria } from './components/utils';

// 🎯 INDEX STEP SIZE LOOKUP FOR DYNAMIC DISTANCE CALCULATIONS
const INDEX_STEP_SIZES = {
  "NIFTY 50": 50,
  "NIFTY": 50,
  "BANKNIFTY": 100,
  "FINNIFTY": 50,
  "MIDCPNIFTY": 25,
  "SENSEX": 100,
  "BANKEX": 100
};

const DEFAULT_RISK_EXTRA = {
  overallLockTrigger: '', overallLockProfit: '', overallLockTrailX: '', overallLockTrailY: '', overallLockUnit: 'Rs', overallIntrabar: false,
  combinedLockTrigger: '', combinedLockProfit: '', combinedLockTrailX: '', combinedLockTrailY: '', combinedTrailX: '', combinedTrailY: '', combinedLockUnit: 'Pts'
};

// [batch_queue v2] helpers: split pasted text into a queue, parse summary, payload builder, ledger summary
const Q_KEY = 'algosay_queue_v2';
const Q_API = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';
const Q_STEP = { SENSEX: 100, BANKEX: 100, BANKNIFTY: 100, NIFTY: 50, FINNIFTY: 50, MIDCPNIFTY: 25 };
const _qnum = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; };
const _qunit = (v, d) => {
  const s = String(v ?? '').toLowerCase();
  if (s.includes('%') || s.includes('percent')) return '%';
  if (s.includes('rs') || s.includes('rupee') || s.includes('inr')) return 'Rs';
  if (s.includes('pt') || s.includes('point')) return 'Pts';
  return d;
};
const _qpad = (s) => String(s).padStart(2, '0');

const queueHint = (ticker, from, to) => {
  const step = Q_STEP[ticker] || 100;
  return '\n\nNotes for parsing (everything needed is given, do not ask for more details): underlying ' + ticker +
    ', 1 minute timeframe, current weekly expiry, fixed time entry exactly as written (never Dynamic), exit at the square-off time, lots and Sell/Buy exactly as written' +
    (from && to ? ', backtest dates ' + from + ' to ' + to : '') +
    '. Entries after 15:00 are intentional and allowed. Strike step is ' + step + ': ATM-N points means CALL = ITM and PUT = OTM; ATM+N points means CALL = OTM and PUT = ITM; distance = N / ' + step +
    '. SL and Target are percent of that leg option premium; "No stop loss" or "No target" means 0 on purpose. "Re-entry Nx after SL" = sl_reentry_count N; "Re-execute Nx after TP" = target_reexecute N; "No re-entry / re-execute" = all four counts 0. ' +
    '"Overall MTM Stop Loss Rs N" = risk_management.overallSL N with overallSLUnit Rs and overallTarget 0; no combined premium.';
};

const splitQueueText = (raw) => {
  const text = String(raw || '').replace(/\r/g, '').trim();
  if (!text) return [];
  const hasEntry = /Entry Rule\s*:/i.test(text);
  let header = '';
  let blocks = [text];
  if (hasEntry) {
    const parts = text.split(/(?=Entry Rule\s*:)/i).map((p) => p.trim()).filter(Boolean);
    blocks = parts;
    if (parts.length && !/^Entry Rule\s*:/i.test(parts[0])) { header = parts[0]; blocks = parts.slice(1); }
  }
  let ticker = String(((header || text).match(/Asset\s*&?\s*Timeframe\s*:\s*([A-Za-z0-9]+)/i) || [])[1] || '').toUpperCase();
  if (!Q_STEP[ticker]) {
    const compact = text.toUpperCase().replace(/[^A-Z]/g, '');
    const guess = ['MIDCPNIFTY', 'FINNIFTY', 'BANKNIFTY', 'BANKEX', 'SENSEX', 'NIFTY'].find((t) => compact.includes(t));
    ticker = guess || 'SENSEX';
  }
  const per = (header || text).match(/Period[^:\n]*:\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*to\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/i);
  const from = per ? per[3] + '-' + _qpad(per[2]) + '-' + _qpad(per[1]) : '';
  const to = per ? per[6] + '-' + _qpad(per[5]) + '-' + _qpad(per[4]) : '';

  return blocks.map((b) => {
    const body = b.replace(/\s+(Leg\s*\d+\s*\()/g, '\n$1').replace(/\s+(Risk Management\s*:)/g, '\n$1').replace(/\s+(Exit Rule\s*:)/g, '\n$1');
    const en = (b.match(/entry at\s*(\d{1,2}:\d{2})/i) || [])[1] || '';
    const ex = (b.match(/Square-off[^.]*?\bat\s*(\d{1,2}:\d{2})/i) || [])[1] || '';
    const legs = [];
    const re = /Leg\s*\d+\s*\((CE|PE)\)\s*:\s*(Sell|Buy)\s+(ATM(?:[+-]\d+)?)/gi;
    let m;
    while ((m = re.exec(b)) !== null) legs.push(m[2].slice(0, 1).toUpperCase() + ' ' + m[1].toUpperCase() + ' ' + m[3].toUpperCase());
    const label = en ? (en + '-' + (ex || '?') + (legs.length ? ' | ' + legs.join(' + ') : '')) : b.replace(/\s+/g, ' ').slice(0, 70);
    return {
      label: label,
      raw: b,
      prompt: (header ? header + '\n\n' : '') + body + (hasEntry ? queueHint(ticker, from, to) : ''),
      ticker: ticker, from: from, to: to,
      status: 'pending', message: '', parsedText: ''
    };
  });
};

const summarizeParsed = (data) => {
  const d = data || {};
  const rm = d.risk_management || {};
  const legs = Array.isArray(d.legs) ? d.legs : [];
  const lines = legs.map((leg, i) => {
    const ot = String(leg.option_type || leg.optionType || '').toUpperCase();
    const pos = String(leg.position || leg.action || '').toUpperCase() === 'BUY' ? 'BUY' : 'SELL';
    const st = String(leg.strikeType || leg.strike_type || 'ATM').toUpperCase();
    const dist = Number(leg.distance ?? leg.strikeDistance ?? leg.strike_distance ?? 0) || 0;
    const strike = dist > 0 && st !== 'ATM' ? st + dist : 'ATM';
    const sl = _qnum(leg.stopLoss ?? leg.stop_loss);
    const tg = _qnum(leg.target);
    const slU = _qunit(leg.slUnit || leg.sl_unit || '', '%');
    const tgU = _qunit(leg.targetUnit || leg.target_unit || '', '%');
    const re = [];
    const a = parseInt(leg.sl_reentry_count ?? leg.sl_reentry ?? 0, 10) || 0;
    const b = parseInt(leg.sl_reexecute ?? 0, 10) || 0;
    const c = parseInt(leg.target_reentry ?? 0, 10) || 0;
    const e = parseInt(leg.target_reexecute ?? 0, 10) || 0;
    if (a) re.push('SL re-entry ' + a);
    if (b) re.push('SL re-execute ' + b);
    if (c) re.push('TP re-entry ' + c);
    if (e) re.push('TP re-execute ' + e);
    return 'L' + (i + 1) + ' ' + pos + ' ' + ot + ' ' + strike + ' | ' + (leg.entry_time || leg.entryTime || '?') + ' to ' + (leg.exit_time || leg.exitTime || '?') +
      ' | SL ' + (sl ? sl + ' ' + slU : 'none') + ' | TP ' + (tg ? tg + ' ' + tgU : 'none') + (re.length ? ' | ' + re.join(', ') : '');
  });
  const ov = _qnum(rm.overallSL ?? rm.overall_strategy_sl ?? d.overallSL ?? d.overall_strategy_sl);
  const ovt = _qnum(rm.overallTarget ?? rm.overall_strategy_target ?? d.overallTarget ?? d.overall_strategy_target);
  if (ov) lines.push('Overall SL ' + ov + ' ' + _qunit(rm.overallSLUnit || rm.overall_strategy_sl_unit || '', 'Rs'));
  if (ovt) lines.push('Overall Target ' + ovt + ' ' + _qunit(rm.overallTargetUnit || rm.overall_strategy_target_unit || '', 'Rs'));
  return lines.join('\n');
};

const queueParse = async (it, api) => {
  const pr = await fetch(api + '/parse_strategy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: it.prompt })
  });
  let data = null;
  try { data = await pr.json(); } catch (e) { data = null; }
  if (!pr.ok || !data || data.status !== 'success') {
    const err = new Error(String((data && (data.message || data.detail)) || 'Parse failed').slice(0, 400));
    err.parse = true;
    throw err;
  }
  return data;
};

const buildQueuePayload = (data, promptText, uid, item) => {
  const rm = data.risk_management || {};
  const dates = data.date_settings || {};
  const legsIn = Array.isArray(data.legs) ? data.legs : [];
  const first = legsIn[0] || {};
  const ticker = String(first.ticker || first.asset || data.ticker || item.ticker || 'SENSEX').toUpperCase();
  const timeframe = String(first.timeframe || data.timeframe || '1m');
  const step = INDEX_STEP_SIZES[ticker] || 100;
  const pick = (...vals) => { for (const v of vals) { const n = _qnum(v); if (n > 0) return n; } return null; };
  const ovT = pick(rm.overallTarget, rm.overallStrategyTarget, rm.overall_strategy_target, data.overallTarget, data.overall_strategy_target);
  const ovS = pick(rm.overallSL, rm.overallStrategySL, rm.overall_strategy_sl, data.overallSL, data.overall_strategy_sl);
  const cbT = pick(data.combinedPremiumTarget, data.combined_premium_target, rm.combinedPremiumTarget, rm.combined_premium_target);
  const cbS = pick(data.combinedPremiumSL, data.combined_premium_sl, rm.combinedPremiumSL, rm.combined_premium_sl);
  const hasCombined = !!(cbT || cbS);

  const legs = legsIn.map((leg, idx) => {
    const isOpt = String(leg.segment || 'Options').toUpperCase() === 'OPTIONS';
    let dist = Number(leg.distance ?? leg.strikeDistance ?? leg.strike_distance ?? 0) || 0;
    const off = Number(leg.strike_offset ?? leg.strikeOffset ?? 0) || 0;
    if (off && !dist) dist = Math.max(1, Math.round(Math.abs(off) / step));
    else if (dist > 30) dist = Math.max(1, Math.round(dist / step));
    let expiry = String(leg.expiryType || leg.expiry_type || leg.expiry || 'CURRENT_WEEK').toUpperCase();
    expiry = (expiry.includes('NEXT') || expiry.includes('MONTH') || expiry.includes('FAR')) ? 'NEXT_WEEK' : 'CURRENT_WEEK';
    const crit = isOpt ? (normalizeCriteria(leg.strikeCriteria || leg.strike_criteria) || 'Strike Type') : '';
    const rawSl = leg.stopLoss ?? leg.stop_loss;
    const rawTg = leg.target;
    const slUnit = _qunit((leg.slUnit || leg.sl_unit || leg.stopLossUnit || '') + ' ' + (typeof rawSl === 'string' ? rawSl : ''), '%');
    const tgUnit = _qunit((leg.targetUnit || leg.target_unit || '') + ' ' + (typeof rawTg === 'string' ? rawTg : ''), '%');
    const tReexec = parseInt(leg.target_reexecute ?? leg.targetReexecute ?? 0, 10) || 0;
    const tReentry = parseInt(leg.target_reentry ?? leg.targetReentry ?? 0, 10) || 0;
    const entryT = String(leg.entry_time || leg.entryTime || '');
    return {
      id: Date.now() + idx,
      ticker: String(leg.ticker || leg.asset || ticker).toUpperCase(),
      timeframe: leg.timeframe || timeframe,
      entry_time: entryT.toLowerCase() === 'dynamic' ? 'dynamic' : entryT,
      exit_time: leg.exit_time || leg.exitTime || '',
      segment: leg.segment || 'Options',
      position: String(leg.position || leg.action || 'SELL').toUpperCase(),
      option_type: isOpt ? String(leg.option_type || leg.optionType || '').toUpperCase() : '',
      strike_type: isOpt ? String(leg.strikeType || leg.strike_type || 'ATM').toUpperCase() : '',
      strike_criteria: crit,
      strikeCriteria: crit,
      spotPercent: Number(leg.spotPercent ?? leg.spot_percent) || 0,
      targetPremium: Number(leg.targetPremium ?? leg.target_premium) || 0,
      lowerPremium: Number(leg.lowerPremium ?? leg.lower_premium) || 0,
      upperPremium: Number(leg.upperPremium ?? leg.upper_premium) || 0,
      straddleMultiplier: Number(leg.straddleMultiplier ?? leg.straddle_multiplier) || 1,
      expiry: isOpt ? expiry : '',
      expiry_type: isOpt ? expiry : '',
      lots: parseInt(leg.lots, 10) || 1,
      strike_distance: isOpt ? dist : 0,
      strike_offset: isOpt ? dist : 0,
      target: hasCombined ? 0 : _qnum(rawTg),
      target_unit: tgUnit,
      stop_loss: hasCombined ? 0 : _qnum(rawSl),
      sl_unit: slUnit,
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
      trail_sl: { x: 0, y: 0, unit_x: 'Pts', unit_y: 'Pts' },
      sl_reentry_count: parseInt(leg.sl_reentry_count ?? leg.sl_reentry ?? leg.slReentry ?? 0, 10) || 0,
      sl_reexecute: parseInt(leg.sl_reexecute ?? leg.sl_reexecute_count ?? leg.slReexecute ?? 0, 10) || 0,
      target_reexecute: tReexec,
      target_reentry: tReexec ? 0 : tReentry,
      wait_for_candle_close: false,
      wait_and_trade: false,
      cost_to_cost: false,
      move_to_stoploss: false,
      sl_on_close: !!(leg.slOnClose ?? leg.sl_on_close),
      no_profit_exit_time: leg.noProfitExitTime || leg.no_profit_exit_time || '',
      no_profit_min: Number(leg.noProfitMin ?? leg.no_profit_min) || 0,
      no_profit_unit: leg.noProfitUnit || leg.no_profit_unit || 'Pts',
      move_other_to_cost: !!(leg.moveOtherToCost ?? leg.move_other_to_cost),
      exit_after_minutes: Number(leg.exit_after_minutes ?? leg.exitAfterMinutes) || 0,
      phase_risk: Array.isArray(leg.phase_risk) ? leg.phase_risk : [],
      leg_mtm_sl: Number(leg.leg_mtm_sl ?? leg.legMtmSl) || 0,
      leg_mtm_sl_unit: leg.leg_mtm_sl_unit || 'Rs',
      condition: leg.condition || leg.trigger_condition || '',
      trigger_condition: leg.trigger_condition || leg.condition || '',
      is_recurring: leg.is_recurring !== undefined ? !!leg.is_recurring : Boolean(leg.condition || leg.trigger_condition),
      cutoff_time: leg.cutoff_time || '15:00',
      entry_on_open: false
    };
  });

  return {
    user_id: uid || 'guest_123',
    data_source: 's3',
    fyers_access_token: null,
    strategy_text: promptText,
    day_filters: { weekdays: [], dtes: [] },
    slippage: null,
    is_dynamic: false,
    timeframe: timeframe,
    instrument_settings: { ticker: ticker, timeframe: timeframe, underlyingFrom: '', qty: '', transactionType: '' },
    date_settings: { fromDate: item.from || dates.fromDate || '', toDate: item.to || dates.toDate || '' },
    entry_settings: { strategyType: '', timeframe: timeframe, entryTime: '', exitTime: '' },
    risk_management: {
      trailMoveX: 0,
      trailPointY: 0,
      time_loop_limit: Number(rm.time_loop_limit ?? rm.timeLoopLimit) || 1,
      overall_strategy_target: ovT,
      overall_strategy_target_unit: _qunit(rm.overallTargetUnit ?? rm.overall_strategy_target_unit ?? '', 'Rs'),
      overall_strategy_sl: ovS,
      overall_strategy_sl_unit: _qunit(rm.overallSLUnit ?? rm.overall_strategy_sl_unit ?? '', 'Rs'),
      combined_premium_target: cbT,
      combined_premium_target_unit: _qunit(data.combinedPremiumTargetUnit ?? data.combined_premium_target_unit ?? '', 'Pts'),
      combined_premium_sl: cbS,
      combined_premium_sl_unit: _qunit(data.combinedPremiumSLUnit ?? data.combined_premium_sl_unit ?? '', 'Pts')
    },
    indicators: [],
    legs: legs
  };
};

const summarizeLedger = (res) => {
  const L = (res && (res.trade_ledger || res.Trade_Ledger || res.trades || res.execution_ledger ||
    (res.Strategy_Stats && (res.Strategy_Stats.trade_ledger || res.Strategy_Stats.trades)))) || [];
  const f = (v) => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
  if (!Array.isArray(L) || !L.length) return { trades: 0, net: 0, gross: 0, winPct: 0, maxDD: 0, days: 0 };
  const sorted = [...L].sort((a, b) => String(a.Exit_Time || '').localeCompare(String(b.Exit_Time || '')));
  let cum = 0, peak = 0, dd = 0, wins = 0, net = 0, gross = 0;
  const days = new Set();
  for (const t of sorted) {
    const n = f(t['Net Real PnL']);
    net += n;
    gross += f(t['Gross PnL (No Tax)']);
    if (n > 0) wins += 1;
    cum += n;
    peak = Math.max(peak, cum);
    dd = Math.min(dd, cum - peak);
    days.add(String(t.Entry_Time || '').slice(0, 10));
  }
  return { trades: L.length, net: net, gross: gross, winPct: (wins / L.length) * 100, maxDD: dd, days: days.size };
};

export const useAppLogic = () => {
  // --- Auth & Credits State ---
  const [user, setUser] = useState(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [userCredits, setUserCredits] = useState(0); 

  // 🚨 User Profile Data State (To store Name, Mobile, etc. from DB) 🚨
  const [userProfileData, setUserProfileData] = useState(null);

  // 🚨 Subscription States 🚨
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subscriptionPlan, setSubscriptionPlan] = useState('');

  // 🚨 Save & Load Strategy States 🚨
  const [showStrategiesModal, setShowStrategiesModal] = useState(false);
  const [savedStrategies, setSavedStrategies] = useState([]);
  const [isLoadingStrategies, setIsLoadingStrategies] = useState(false);
  const [modalTab, setModalTab] = useState('my_strategies'); 

  // 🚨 Pricing Modal State 🚨
  const [showPricingModal, setShowPricingModal] = useState(false);

  // 🚨 User Profile Modal State 🚨
  const [showProfileModal, setShowProfileModal] = useState(false);

  // ⚡ Fyers & Data Source States ⚡
  const [dataSource, setDataSource] = useState('s3'); // default to S3
  const [isFyersConnected, setIsFyersConnected] = useState(false);
  const [fyersToken, setFyersToken] = useState(null);

  // --- AI Input & Workflow State ---
  const [aiPrompt, setAiPrompt] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [aiMessage, setAiMessage] = useState('');
  const [aiExplanation, setAiExplanation] = useState(''); 
  const [isConfirmed, setIsConfirmed] = useState(false);   
  const [needsInfoQuestion, setNeedsInfoQuestion] = useState(''); 

  // --- Global Strategy State (Initial defaults kept simple for manual entry, but overridden by AI) ---
  const [ticker, setTicker] = useState(''); 
  const [timeframe, setTimeframe] = useState(''); 
  const [underlyingFrom, setUnderlyingFrom] = useState('');
  const [qty, setQty] = useState(''); 
  const [transactionType, setTransactionType] = useState('');
  const [strategyType, setStrategyType] = useState('');
  const [isDynamic, setIsDynamic] = useState(false); 
  const [entryTime, setEntryTime] = useState('');
  const [exitTime, setExitTime] = useState('');
  
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  
  const [trailMoveX, setTrailMoveX] = useState('');
  const [trailPointY, setTrailPointY] = useState('');

  // 🚀 NEW: TIME LOOP LIMIT STATE FOR MARGIN & ROI CALCULATION
  const [timeLoopLimit, setTimeLoopLimit] = useState(1);

  // 🟢 NEW UPDATE: Price-based Global/Combined Targets & SL States with Units 🟢
  const [overallStrategyTarget, setOverallStrategyTarget] = useState('');
  const [overallStrategyTargetUnit, setOverallStrategyTargetUnit] = useState('Rs'); // DEFAULT UNIT: Rs

  const [overallStrategySL, setOverallStrategySL] = useState('');
  const [overallStrategySLUnit, setOverallStrategySLUnit] = useState('Rs'); // DEFAULT UNIT: Rs
  
  // 🟢 A) STATE CREATION (Top Level) with Units 🟢
  const [combinedPremiumTarget, setCombinedPremiumTarget] = useState('');
  const [combinedPremiumTargetUnit, setCombinedPremiumTargetUnit] = useState('Pts'); // NEW UNIT STATE

  const [combinedPremiumSL, setCombinedPremiumSL] = useState('');
  const [combinedPremiumSLUnit, setCombinedPremiumSLUnit] = useState('Pts'); // NEW UNIT STATE

  const [riskExtra, setRiskExtra] = useState(DEFAULT_RISK_EXTRA);
  const [dayFilters, setDayFilters] = useState({ weekdays: [], dtes: [] }); // [day_filter v1]
  const [slippage, setSlippage] = useState(''); // [slippage pct v1]

  const [indicators, setIndicators] = useState([]);
  const [legs, setLegs] = useState([]); 

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [withTax, setWithTax] = useState(false);

  // ⚡ Fyers Login & Token Extraction Effect ⚡
  useEffect(() => {
    const storedToken = localStorage.getItem('fyers_access_token');
    if (storedToken) {
      setIsFyersConnected(true);
      setFyersToken(storedToken);
    }

    const urlParams = new URLSearchParams(window.location.search);
    const tokenFromUrl = urlParams.get('fyers_token');
    
    if (tokenFromUrl) {
      localStorage.setItem('fyers_access_token', tokenFromUrl);
      setIsFyersConnected(true);
      setFyersToken(tokenFromUrl);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  // ⚡ Trigger Fyers Auth Flow ⚡
  const handleFyersLogin = () => {
    window.location.href = `${process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com'}/fyers-login`;
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        const userRef = doc(db, 'users', currentUser.uid);
        const userSnap = await getDoc(userRef);
        
        if (userSnap.exists()) {
          const userData = userSnap.data();
          setUserCredits(userData.credits || 0);
          setUserProfileData(userData); 
          
          if (userData.subscription && userData.subscription.is_active) {
            const endDate = new Date(userData.subscription.end_date);
            if (endDate > new Date()) {
              setIsSubscribed(true);
              setSubscriptionPlan(userData.subscription.plan_type || 'Unlimited');
            } else {
              setIsSubscribed(false); 
            }
          }
        } else {
          const credits = await getUserCredits(currentUser.uid);
          setUserCredits(credits);
          setUserProfileData(null);
        }
      } else {
        setUserProfileData(null); 
      }
      setLoadingAuth(false);
    });
    return () => unsubscribe();
  }, []);

  // 🚨 100% PURE DYNAMIC PARSING FUNCTION (NO HARDCODED DEFAULTS) 🚨
  const handleParsedDataSuccess = (data) => {
    let extractedTicker = '';
    const promptText = (aiPrompt || '').toUpperCase();
    
    if (promptText.includes('MIDCPNIFTY') || promptText.includes('MIDCAP')) extractedTicker = 'MIDCPNIFTY';
    else if (promptText.includes('FINNIFTY') || promptText.includes('FIN NIFTY')) extractedTicker = 'FINNIFTY';
    else if (promptText.includes('BANKNIFTY') || promptText.includes('BANK NIFTY')) extractedTicker = 'BANKNIFTY';
    else if (promptText.includes('BANKEX')) extractedTicker = 'BANKEX';
    else if (promptText.includes('SENSEX')) extractedTicker = 'SENSEX';
    else if (promptText.includes('NIFTY')) extractedTicker = 'NIFTY';

    const inst = data.instrument_settings || {};
    const entry = data.entry_settings || {};
    const risk = data.risk_management || {};
    const dates = data.date_settings || {}; 

    const isDynamicFlag = data.is_dynamic || entry.is_dynamic || (entry.strategyType && String(entry.strategyType).toLowerCase() === 'dynamic') || (entry.entryTime && String(entry.entryTime).toLowerCase() === 'dynamic') || !!data.strategy_function || false;
    setIsDynamic(isDynamicFlag);

    const finalTicker = extractedTicker || inst.ticker || '';

    const globalTrailX = risk.trailMoveX ?? risk.trail_x ?? risk.trailX ?? data.trailMoveX ?? data.trailX ?? data.trail_x ?? '';
    const globalTrailY = risk.trailPointY ?? risk.trailMoveY ?? risk.trail_y ?? risk.trailY ?? data.trailMoveY ?? data.trailPointY ?? data.trailY ?? data.trail_y ?? '';

    // 🚀 NEW: Parse time_loop_limit
    const parsedTimeLoopLimit = risk.timeLoopLimit ?? risk.time_loop_limit ?? data.timeLoopLimit ?? data.time_loop_limit ?? 1;
    setTimeLoopLimit(parsedTimeLoopLimit);
    { const sl = Number(data.slippage); setSlippage(data.slippage !== null && data.slippage !== undefined && data.slippage !== '' && !isNaN(sl) && sl > 0 ? String(sl) : ''); } // [slippage pct v1]

    // 🎯 NO DEFAULTS HERE - STRICTLY TAKING WHAT AI PROVIDES 🎯
    setTicker(finalTicker);
    setTimeframe(inst.timeframe || ''); 
    setUnderlyingFrom(inst.underlyingFrom || inst.segment || '');
    setQty(inst.qty !== undefined ? inst.qty : ''); 
    setTransactionType(inst.transactionType || '');
    setStrategyType(entry.strategyType || '');
    setEntryTime(entry.entryTime || '');
    setExitTime(entry.exitTime || '');

    setFromDate(dates.fromDate || '');
    setToDate(dates.toDate || '');
    
    setTrailMoveX(globalTrailX);
    setTrailPointY(globalTrailY);

    // 🟢 B) AI DATA RECEIVER (Combined Target & SL Update) 🟢
    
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

    let valCombinedTarget = extractNumber(rawCombinedTarget);
    let valCombinedSL = extractNumber(rawCombinedSL);

    // 🚨 BUG FIX: Ensure it strictly checks if the extracted number is GREATER THAN 0
    // Prevent "0" from wiping out individual leg targets
    const hasCombined = (valCombinedTarget !== '' && parseFloat(valCombinedTarget) > 0) || 
                        (valCombinedSL !== '' && parseFloat(valCombinedSL) > 0);

    const cleanOverallTarget = extractNumber(rawOverallTarget);
    const cleanOverallSL = extractNumber(rawOverallSL);
    setOverallStrategyTarget(parseFloat(cleanOverallTarget) > 0 ? cleanOverallTarget : '');
    setOverallStrategyTargetUnit(overallTargetUnitVal);

    setOverallStrategySL(parseFloat(cleanOverallSL) > 0 ? cleanOverallSL : '');
    setOverallStrategySLUnit(overallSLUnitVal);

    setCombinedPremiumTarget(valCombinedTarget);
    setCombinedPremiumTargetUnit(combinedTargetUnitVal);

    setCombinedPremiumSL(valCombinedSL);
    setCombinedPremiumSLUnit(combinedSLUnitVal);

    const rxNum = (...vals) => { for (const v of vals) { const n = parseFloat(v); if (!isNaN(n) && n > 0) return String(n); } return ''; };
    const rxUnit = (v, d) => { const s = String(v ?? '').toLowerCase(); if (s.includes('%') || s.includes('percent')) return '%'; if (s.includes('rs') || s.includes('rupee') || s.includes('inr')) return 'Rs'; if (s.includes('pt') || s.includes('point')) return 'Pts'; return d; };
    setRiskExtra({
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
    });

    if (data.indicators && Array.isArray(data.indicators)) {
      const mappedIndicators = data.indicators.map((ind, idx) => {
        let parsedSettings = '';
        if (ind.settings) {
          parsedSettings = typeof ind.settings === 'object' ? JSON.stringify(ind.settings).replace(/["{}]/g, '').replace(/:/g, ': ') : ind.settings;
        } else {
          const { name, indicator, ...rest } = ind;
          parsedSettings = Object.entries(rest).map(([k, v]) => `${k}: ${v}`).join(', ');
        }
        return { id: Date.now() + idx, name: ind.name || ind.indicator || 'Unknown', settings: parsedSettings || '' };
      });
      setIndicators(mappedIndicators);
    } else {
      setIndicators([]);
    }
    
    if (data.legs && Array.isArray(data.legs)) {
      const mappedLegs = data.legs.map((leg, idx) => {
        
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
        let extractedTrailUnitX = leg.trailUnitX ?? leg.trail_unit_x ?? leg.trailUnit ?? '';
        if (typeof rawTrailX === 'string') {
            if (rawTrailX.includes('%')) extractedTrailUnitX = '%';
            else if (rawTrailX.toLowerCase().includes('pt') || rawTrailX.toLowerCase().includes('point')) extractedTrailUnitX = 'Pts';
            rawTrailX = parseFloat(rawTrailX) || '';
        }

        let rawTrailY = leg.trailY ?? leg.trailMoveY ?? leg.trailPointY ?? trailSlObj.y ?? trailSlObj.trailMoveY ?? trailSlObj.trailPointY ?? leg.trail_y ?? leg.stopLossMove ?? leg.stop_loss_move ?? leg.slMove ?? leg.sl_move ?? globalTrailY ?? '';
        let extractedTrailUnitY = leg.trailUnitY ?? leg.trail_unit_y ?? leg.trailUnit ?? '';
        if (typeof rawTrailY === 'string') {
            if (rawTrailY.includes('%')) extractedTrailUnitY = '%';
            else if (rawTrailY.toLowerCase().includes('pt') || rawTrailY.toLowerCase().includes('point')) extractedTrailUnitY = 'Pts';
            rawTrailY = parseFloat(rawTrailY) || '';
        }

        let strictPosition = (leg.position || leg.action || '').toString().toUpperCase();

        let resolvedExpiryType = leg.expiryType || leg.expiry_type || leg.expiry || '';
        if (resolvedExpiryType) {
            const expStr = resolvedExpiryType.toString().toUpperCase();
            if (expStr.includes('NEXT') || expStr.includes('MONTH') || expStr.includes('FAR')) {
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

          // 🟢 FIXED: Only empty these out if a valid > 0 Combined Target/SL was detected
          stopLoss: hasCombined ? "" : rawSlVal, 
          target: hasCombined ? "" : rawTargetVal,
          
          slUnit: extractedSlUnit,
          targetUnit: extractedTargetUnit,

          // 🎯 Spot / Underlying SL & Target (index price move)
          spotSL: leg.spotSL ?? leg.spot_sl ?? leg.spotSl ?? 0,
          spotSLUnit: leg.spotSLUnit || leg.spot_sl_unit || 'Pts',
          spotTarget: leg.spotTarget ?? leg.spot_target ?? 0,
          spotTargetUnit: leg.spotTargetUnit || leg.spot_target_unit || 'Pts',

          // 🔒 Leg Lock & Trail
          lockTrigger: leg.lockTrigger ?? leg.lock_trigger ?? 0,
          lockProfit: leg.lockProfit ?? leg.lock_profit ?? 0,
          lockTrailX: leg.lockTrailX ?? leg.lock_trail_x ?? 0,
          lockTrailY: leg.lockTrailY ?? leg.lock_trail_y ?? 0,
          lockUnit: leg.lockUnit || leg.lock_unit || 'Pts',

          // 🎯 SL to Cost trigger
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
          // [exit_rules ui v1]
          exit_after_minutes: leg.exit_after_minutes ?? leg.exitAfterMinutes ?? 0,
          phase_risk: Array.isArray(leg.phase_risk) ? leg.phase_risk : (Array.isArray(leg.phaseRisk) ? leg.phaseRisk : []),
          leg_mtm_sl: leg.leg_mtm_sl ?? leg.legMtmSl ?? 0,
          leg_mtm_sl_unit: leg.leg_mtm_sl_unit || 'Rs',

          condition: leg.condition || leg.trigger_condition || '',
          trigger_condition: leg.trigger_condition || leg.condition || '',
          is_recurring: leg.is_recurring !== undefined ? leg.is_recurring : (Boolean(leg.condition || leg.trigger_condition)),
          cutoff_time: leg.cutoff_time || '15:00',
          entry_on_open: leg.entry_on_open !== undefined ? leg.entry_on_open : (Boolean(leg.condition || leg.trigger_condition))
        };
      });
      setLegs(mappedLegs);
    } else {
      setLegs([]);
    }
    setIsConfirmed(true); 
  };

  const addLeg = () => { 
    setLegs([...legs, { 
      id: Date.now(), ticker: ticker, timeframe: timeframe, entryTime: '', exitTime: '', 
      segment: 'Options', position: 'BUY', 
      lots: 1, optionType: 'CE', expiry: 'CURRENT_WEEK', expiryType: 'CURRENT_WEEK', strikeType: 'ATM', 
      strikeCriteria: 'Strike Type', spotPercent: 1, targetPremium: 0, lowerPremium: 0, upperPremium: 0, straddleMultiplier: 1,
      strikeDistance: 0, strike_offset: 0, 
      stopLoss: '', target: '', slUnit: '%', targetUnit: '%', 
      spotSL: 0, spotSLUnit: 'Pts', spotTarget: 0, spotTargetUnit: 'Pts',
      lockTrigger: 0, lockProfit: 0, lockTrailX: 0, lockTrailY: 0, lockUnit: 'Pts',
      slToCostTrigger: 0, slToCostUnit: 'Pts',
      trailX: 0, trailY: 0, trailUnitX: 'Pts', trailUnitY: 'Pts', 
      sl_reentry_count: 0, target_reexecute: 0, slReentry: 0, targetReexecute: 0,
      sl_reexecute: 0, slReexecute: 0, target_reentry: 0, targetReentry: 0,
      waitForCandleClose: false, waitAndTrade: false, costToCost: false, moveToStoploss: false,
      slOnClose: false, noProfitExitTime: '', noProfitMin: 0, noProfitUnit: 'Pts', moveOtherToCost: false,
      exit_after_minutes: 0, phase_risk: [], leg_mtm_sl: 0, leg_mtm_sl_unit: 'Rs' // [exit_rules ui v1]
    }]); 
    setIsConfirmed(false); 
  };
  const updateLeg = (id, field, value) => { setLegs(prev => prev.map(leg => leg.id === id ? { ...leg, [field]: value } : leg)); setIsConfirmed(false); };
  const removeLeg = (id) => { setLegs(legs.filter(leg => leg.id !== id)); setIsConfirmed(false); };

  const addIndicator = () => { setIndicators([...indicators, { id: Date.now(), name: 'RSI', settings: 'Period: 14' }]); setIsConfirmed(false); };
  const updateIndicator = (id, field, value) => { setIndicators(indicators.map(ind => ind.id === id ? { ...ind, [field]: value } : ind)); setIsConfirmed(false); };
  const removeIndicator = (id) => { setIndicators(indicators.filter(ind => ind.id !== id)); setIsConfirmed(false); };

  const handleSaveStrategy = async () => {
    if (!user) return alert("Please login to save strategies.");
    const name = window.prompt("Enter a name for this strategy (e.g., Nifty Iron Condor):");
    if (!name) return;

    const strategyData = {
      aiPrompt, aiExplanation,
      ticker, timeframe, underlyingFrom, qty, transactionType,
      strategyType, isDynamic, entryTime, exitTime, fromDate, toDate,
      trailMoveX, trailPointY, timeLoopLimit,
      overallStrategyTarget, overallStrategyTargetUnit, 
      overallStrategySL, overallStrategySLUnit, 
      combinedPremiumTarget, combinedPremiumTargetUnit, 
      combinedPremiumSL, combinedPremiumSLUnit, 
      riskExtra,
      indicators, legs
    };

    const res = await saveUserStrategy(user.uid, name, strategyData);
    if (res.success) {
      alert("✅ Strategy saved successfully!");
    } else {
      alert("❌ Error saving strategy.");
    }
  };

  const openStrategiesModal = async (tabName = 'my_strategies') => {
    if (!user) return;
    setModalTab(tabName); 
    setIsLoadingStrategies(true);
    setShowStrategiesModal(true);
    const strats = await getUserStrategies(user.uid);
    setSavedStrategies(strats);
    setIsLoadingStrategies(false);
  };

  const loadStrategy = (strat) => {
    if (strat.isDefault) {
      setAiPrompt(strat.prompt);
      setAiExplanation(''); 
      setIsConfirmed(false);
      setShowStrategiesModal(false);
      alert(`🚀 Template "${strat.name}" loaded!\n\nClick the "Generate with AI" button to build the strategy legs.`);
      return;
    }

    const data = strat.data;
    setAiPrompt(data.aiPrompt || '');
    setAiExplanation(data.aiExplanation || 'Loaded from saved strategies.');
    setTicker(data.ticker || '');
    setTimeframe(data.timeframe || '');
    setUnderlyingFrom(data.underlyingFrom || '');
    setQty(data.qty || '');
    setTransactionType(data.transactionType || '');
    setStrategyType(data.strategyType || '');
    setIsDynamic(data.isDynamic || false); 
    setEntryTime(data.entryTime || '');
    setExitTime(data.exitTime || '');
    setFromDate(data.fromDate || '');
    setToDate(data.toDate || '');
    setTrailMoveX(data.trailMoveX || '');
    setTrailPointY(data.trailPointY || '');
    setTimeLoopLimit(data.timeLoopLimit || 1);

    setOverallStrategyTarget(data.overallStrategyTarget || '');
    setOverallStrategyTargetUnit(data.overallStrategyTargetUnit || 'Rs');
    setOverallStrategySL(data.overallStrategySL || '');
    setOverallStrategySLUnit(data.overallStrategySLUnit || 'Rs');

    setCombinedPremiumTarget(data.combinedPremiumTarget || '');
    setCombinedPremiumTargetUnit(data.combinedPremiumTargetUnit || 'Pts');
    setCombinedPremiumSL(data.combinedPremiumSL || '');
    setCombinedPremiumSLUnit(data.combinedPremiumSLUnit || 'Pts');

    setRiskExtra({ ...DEFAULT_RISK_EXTRA, ...(data.riskExtra || {}) });
    setIndicators(data.indicators || []);
    setLegs(data.legs || []); 

    setIsConfirmed(true); 
    setShowStrategiesModal(false); 
    alert(`🚀 Strategy "${strat.name}" loaded successfully!`);
  };

  const handleDeleteStrategy = async (strat) => {
    if (!user) return;
    const isConfirm = window.confirm(`Are you sure you want to delete "${strat.name}"?`);
    if (!isConfirm) return;

    try {
      const res = await deleteUserStrategy(strat.id);
      if (res && res.success) {
        setSavedStrategies(prevStrats => prevStrats.filter(s => s.id !== strat.id));
        alert("✅ Strategy deleted successfully!");
      } else {
        alert("❌ Error: Could not delete strategy from database.");
      }
    } catch (error) {
      console.error("Delete Error:", error);
      alert("❌ Error deleting strategy. Please try again.");
    }
  };

  // [progress v1] real progress bar: starts a background job on the server and polls it
  const [progress, setProgress] = useState({ percent: 0, message: "" });

  const progressFetch = async (url, opts) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const jsonResp = (obj, status) =>
      new Response(JSON.stringify(obj), { status: status, headers: { "Content-Type": "application/json" } });

    setProgress({ percent: 1, message: "Connecting to server (can take up to a minute if it was idle)..." });
    const startRes = await fetch(url + "_async", opts);

    if (startRes.status === 404 || startRes.status === 405) {
      // older backend without progress support: old single-request behaviour
      setProgress({ percent: 5, message: "Running backtest..." });
      return fetch(url, opts);
    }
    if (!startRes.ok) return startRes;

    let job = null;
    try { job = await startRes.json(); } catch (e) { job = null; }
    if (!job || !job.job_id) return jsonResp({ detail: "Server did not return a job id" }, 500);

    const pollUrl = url + "_progress/" + job.job_id;
    const started = Date.now();
    let failures = 0;
    for (;;) {
      await sleep(1000);
      if (Date.now() - started > 25 * 60 * 1000) {
        return jsonResp({ detail: "Backtest timed out. Please try a shorter date range." }, 500);
      }
      let st = null;
      try {
        const r = await fetch(pollUrl, { cache: "no-store" });
        if (r.status === 404) {
          return jsonResp({ detail: "Backtest job expired or the server restarted. Please run again." }, 500);
        }
        st = await r.json();
        failures = 0;
      } catch (e) {
        failures += 1;
        if (failures >= 10) {
          return jsonResp({ detail: "Lost connection to the server while the backtest was running." }, 500);
        }
        continue;
      }
      if (st.status === "done") {
        setProgress({ percent: 100, message: "Done" });
        return jsonResp(st.result, 200);
      }
      if (st.status === "error") {
        return jsonResp({ detail: st.error || "Backtest failed", error: st.error || "Backtest failed" }, 500);
      }
      setProgress({ percent: st.percent || 0, message: st.message || "Running backtest..." });
    }
  };


  // [batch_queue v2] strategy queue: paste many, parse all, open each in the builder, or run all
  const [queue, setQueue] = useState(() => {
    try {
      const raw = localStorage.getItem(Q_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map((x) => (x.status === 'parsing' || x.status === 'running' ? { ...x, status: 'pending' } : x)) : [];
    } catch (e) { return []; }
  });
  const [activeQueueId, setActiveQueueId] = useState(null);
  const [queueBusy, setQueueBusy] = useState('');
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const parsedRef = useRef({});
  const queueCtl = useRef({ stop: false });

  useEffect(() => {
    try { localStorage.setItem(Q_KEY, JSON.stringify(queue)); } catch (e) { /* storage full: list stays in memory only */ }
  }, [queue]);

  const patchQueueItem = (id, patch) => setQueue((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const loadQueue = (rawText, append) => {
    const items = splitQueueText(rawText);
    if (!items.length) return 0;
    const base = append ? queueRef.current : [];
    const offset = base.length;
    const stamp = Date.now().toString(36);
    const withIds = items.map((it, i) => ({ ...it, n: offset + i + 1, id: 'q' + stamp + '_' + (offset + i) }));
    setQueue([...base, ...withIds]);
    if (!append) { parsedRef.current = {}; setActiveQueueId(null); }
    return withIds.length;
  };

  const clearQueue = () => {
    if (!window.confirm('Clear the whole strategy list? Results shown in the list will be removed (saved backtests stay in your account).')) return;
    setQueue([]);
    parsedRef.current = {};
    setActiveQueueId(null);
  };

  const openQueueItem = (id) => {
    const it = queueRef.current.find((x) => x.id === id);
    if (!it) return;
    setActiveQueueId(id);
    setAiPrompt(it.prompt);
    setAiExplanation('');
    setAiMessage('');
    setNeedsInfoQuestion('');
    setIsConfirmed(false);
    setResult(null);
    setError('');
    setQueue((prev) => prev.map((x) => (x.id === id && x.status === 'pending' ? { ...x, status: 'opened' } : x)));
    setTimeout(() => {
      const el = document.getElementById('queue-link') || document.getElementById('strategy-box');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 200);
  };

  const unlinkQueue = () => setActiveQueueId(null);

  const retryQueueItem = (id) => patchQueueItem(id, { status: 'pending', message: '' });

  const queueMarkDone = (res) => {
    if (!activeQueueId) return;
    const s = summarizeLedger(res);
    patchQueueItem(activeQueueId, { status: 'done', message: '', recordId: res.record_id, source: 'builder', ...s });
  };

  const stopQueue = () => { queueCtl.current.stop = true; };

  const parseQueue = async () => {
    if (queueBusy) return;
    queueCtl.current.stop = false;
    setQueueBusy('parse');
    const ids = queueRef.current
      .filter((x) => (x.status === 'pending' || x.status === 'opened') && !parsedRef.current[x.id])
      .map((x) => x.id);
    for (const id of ids) {
      if (queueCtl.current.stop) break;
      const it = queueRef.current.find((x) => x.id === id);
      if (!it || it.status === 'done') continue;
      const prev = it.status;
      patchQueueItem(id, { status: 'parsing', message: '' });
      try {
        const data = await queueParse(it, Q_API);
        parsedRef.current[id] = data;
        patchQueueItem(id, { status: prev, parsedText: summarizeParsed(data), message: '' });
      } catch (err) {
        patchQueueItem(id, { status: 'needs_info', message: String((err && err.message) || err).slice(0, 400) });
      }
    }
    setQueueBusy('');
  };

  const runQueueAll = async () => {
    if (queueBusy) return;
    if (!user) { alert('Please login first.'); return; }
    queueCtl.current.stop = false;
    setQueueBusy('run');
    let creditsLeft = userCredits;
    const ids = queueRef.current.filter((x) => x.status === 'pending' || x.status === 'opened').map((x) => x.id);
    for (const id of ids) {
      if (queueCtl.current.stop) break;
      const it = queueRef.current.find((x) => x.id === id);
      if (!it || it.status === 'done') continue;
      try {
        let data = parsedRef.current[id];
        if (!data) {
          patchQueueItem(id, { status: 'parsing', message: '' });
          data = await queueParse(it, Q_API);
          parsedRef.current[id] = data;
          patchQueueItem(id, { parsedText: summarizeParsed(data) });
        }
        const payload = buildQueuePayload(data, it.prompt, user.uid, it);
        if (!payload.legs.length) throw new Error('AI returned no legs');
        if (!isSubscribed) {
          if (creditsLeft <= 0) { patchQueueItem(id, { status: 'pending', message: 'No credits left - stopped' }); break; }
          const ok = await deductUserCredit(user.uid);
          if (!ok) { patchQueueItem(id, { status: 'pending', message: 'Credit deduction failed - stopped' }); break; }
          creditsLeft -= 1;
          setUserCredits((p) => p - 1);
        }
        patchQueueItem(id, { status: 'running', message: '' });
        const resp = await progressFetch(Q_API + '/run_strategy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const txt = await resp.text();
        let out;
        try { out = JSON.parse(txt); } catch (e) { throw new Error('Invalid server response (' + resp.status + ')'); }
        if (!resp.ok) throw new Error(out.detail || out.error || 'Run failed');
        const res = out.results || out;
        patchQueueItem(id, { status: 'done', message: '', recordId: res.record_id, source: 'auto', ...summarizeLedger(res) });
      } catch (err) {
        patchQueueItem(id, { status: err && err.parse ? 'needs_info' : 'error', message: String((err && err.message) || err).slice(0, 400) });
      }
    }
    setQueueBusy('');
  };

  const runBacktest = async () => {
    if (!isConfirmed) return; 

    if (dataSource === 'fyers' && !isFyersConnected) {
      alert("⚠️ Fyers is not connected! Please click the 'Fyers Login' button at the top to connect your account before running live data backtests.");
      return;
    }

    if (!isSubscribed && userCredits <= 0) {
      alert("⚠️ Insufficient Credits & No Active Subscription! Please recharge your account.");
      setError('Insufficient Credits. Please upgrade your account.');
      setShowPricingModal(true);
      return;
    }

    setLoading(true); setError(''); setResult(null);

    if (!isSubscribed) {
      const deductionSuccess = await deductUserCredit(user?.uid);
      if (deductionSuccess) {
        setUserCredits(prev => prev - 1); 
      } else {
        setError('Failed to process credits. Please check your connection and try again.');
        setLoading(false);
        return;
      }
    }

    const conditionBasedLoop = isDynamic || String(entryTime).toLowerCase() === 'dynamic' || String(strategyType).toLowerCase() === 'dynamic';

    const formattedLegs = legs.map(leg => ({
        id: leg.id, 
        ticker: leg.ticker || ticker, 
        timeframe: leg.timeframe || timeframe, 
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

        // 🎯 Spot / Underlying SL & Target
        spot_sl: Number(leg.spotSL ?? leg.spot_sl) || 0,
        spot_sl_unit: leg.spotSLUnit || leg.spot_sl_unit || 'Pts',
        spot_target: Number(leg.spotTarget ?? leg.spot_target) || 0,
        spot_target_unit: leg.spotTargetUnit || leg.spot_target_unit || 'Pts',

        // 🔒 Leg Lock & Trail
        lock_trigger: Number(leg.lockTrigger ?? leg.lock_trigger) || 0,
        lock_profit: Number(leg.lockProfit ?? leg.lock_profit) || 0,
        lock_trail_x: Number(leg.lockTrailX ?? leg.lock_trail_x) || 0,
        lock_trail_y: Number(leg.lockTrailY ?? leg.lock_trail_y) || 0,
        lock_unit: leg.lockUnit || leg.lock_unit || 'Pts',

        // 🎯 SL to Cost trigger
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
        // [exit_rules ui v1]
        exit_after_minutes: Number(leg.exit_after_minutes ?? leg.exitAfterMinutes) || 0,
        phase_risk: Array.isArray(leg.phase_risk) ? leg.phase_risk : [],
        leg_mtm_sl: Number(leg.leg_mtm_sl ?? leg.legMtmSl) || 0,
        leg_mtm_sl_unit: leg.leg_mtm_sl_unit || 'Rs',

        condition: leg.condition || leg.trigger_condition || '',
        trigger_condition: leg.trigger_condition || leg.condition || '',
        is_recurring: leg.is_recurring !== undefined ? leg.is_recurring : (Boolean(leg.condition || leg.trigger_condition)),
        cutoff_time: leg.cutoff_time || '15:00',
        entry_on_open: leg.entry_on_open !== undefined ? leg.entry_on_open : (Boolean(leg.condition || leg.trigger_condition))
    }));

    const payload = {
      user_id: user?.uid || "guest_123", 
      data_source: dataSource,            
      fyers_access_token: fyersToken,     
      strategy_text: aiPrompt,
      day_filters: { weekdays: dayFilters.weekdays, dtes: dayFilters.dtes },
      slippage: slippage === '' ? null : Number(slippage),
      is_dynamic: conditionBasedLoop, 
      timeframe: timeframe, 
      instrument_settings: { ticker, timeframe, underlyingFrom, qty, transactionType },
      date_settings: { fromDate, toDate },
      entry_settings: { strategyType, timeframe, entryTime, exitTime },
      risk_management: { 
        trailMoveX, 
        trailPointY,
        time_loop_limit: timeLoopLimit ? Number(timeLoopLimit) : 1,
        overall_strategy_target: overallStrategyTarget ? parseFloat(overallStrategyTarget) : null,
        overall_strategy_target_unit: overallStrategyTargetUnit,
        overall_strategy_sl: overallStrategySL ? parseFloat(overallStrategySL) : null,
        overall_strategy_sl_unit: overallStrategySLUnit,
        combined_premium_target: combinedPremiumTarget ? parseFloat(combinedPremiumTarget) : null,
        combined_premium_target_unit: combinedPremiumTargetUnit,
        combined_premium_sl: combinedPremiumSL ? parseFloat(combinedPremiumSL) : null,
        combined_premium_sl_unit: combinedPremiumSLUnit,
        overall_lock_trigger: parseFloat(riskExtra.overallLockTrigger) || 0,
        overall_lock_profit: parseFloat(riskExtra.overallLockProfit) || 0,
        overall_lock_trail_x: parseFloat(riskExtra.overallLockTrailX) || 0,
        overall_lock_trail_y: parseFloat(riskExtra.overallLockTrailY) || 0,
        overall_lock_unit: riskExtra.overallLockUnit,
        overall_intrabar: !!riskExtra.overallIntrabar,
        combined_lock_trigger: parseFloat(riskExtra.combinedLockTrigger) || 0,
        combined_lock_profit: parseFloat(riskExtra.combinedLockProfit) || 0,
        combined_lock_trail_x: parseFloat(riskExtra.combinedLockTrailX) || 0,
        combined_lock_trail_y: parseFloat(riskExtra.combinedLockTrailY) || 0,
        combined_trail_x: parseFloat(riskExtra.combinedTrailX) || 0,
        combined_trail_y: parseFloat(riskExtra.combinedTrailY) || 0,
        combined_lock_unit: riskExtra.combinedLockUnit
      }, 
      indicators: indicators.map(i => {
        let parsedSettings = {};
        
        if (typeof i.settings === 'string' && i.settings.trim() !== '') {
          i.settings.split(',').forEach(pair => {
            const [key, val] = pair.split(':').map(s => s.trim());
            if (key && val !== undefined && val !== '') {
              const keyLower = key.toLowerCase();
              let finalVal = val;
              
              if (['period', 'window', 'fast', 'slow', 'signal', 'length'].some(k => keyLower.includes(k))) {
                finalVal = parseInt(val, 10);
              } else if (['multiplier', 'std', 'deviation'].some(k => keyLower.includes(k))) {
                finalVal = parseFloat(val);
              } else if (!isNaN(val)) {
                finalVal = Number(val);
              }
              
              parsedSettings[key] = finalVal;
            }
          });
        } else if (typeof i.settings === 'object' && i.settings !== null) {
          parsedSettings = { ...i.settings };
          Object.keys(parsedSettings).forEach(key => {
            const val = parsedSettings[key];
            const keyLower = key.toLowerCase();
            if (['period', 'window', 'fast', 'slow', 'signal', 'length'].some(k => keyLower.includes(k))) {
              parsedSettings[key] = parseInt(val, 10);
            } else if (['multiplier', 'std', 'deviation'].some(k => keyLower.includes(k))) {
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

    try {
      const response = await progressFetch(`${process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com'}/run_strategy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const responseText = await response.text();
      let data;
      try {
        data = JSON.parse(responseText);
      } catch (e) {
        console.error("❌ Non-JSON Response from Backend:", responseText);
        throw new Error(`Server returned invalid response (${response.status})`);
      }

      if (!response.ok) {
        throw new Error(data.detail || data.error || 'Backtest execution encountered an error.');
      }

      // [strategy_sheet v1] texts used for this run go into the Excel Strategy sheet
      const runResult = data.results || data;
      try { queueMarkDone(runResult); } catch (qe) { console.error('queue update failed', qe); }
      setResult({
        ...runResult,
        Strategy_Meta: { ...(runResult.Strategy_Meta || {}), strategy_text: aiPrompt || '', ai_explanation: aiExplanation || '' }
      });
    } catch (err) {
      console.error("🚨 Backtest Catch Error:", err);
      setError(`Execution Error: ${err.message || 'Failed to retrieve backtest results from the engine.'}`);
    } finally {
      setLoading(false);
    }
  };

  return {
    user, setUser, loadingAuth, userCredits, isSubscribed, subscriptionPlan,
    userProfileData, setUserProfileData,
    showStrategiesModal, setShowStrategiesModal, savedStrategies, isLoadingStrategies, modalTab, setModalTab,
    showPricingModal, setShowPricingModal, showProfileModal, setShowProfileModal,
    
    dataSource, setDataSource, isFyersConnected, setIsFyersConnected, handleFyersLogin,

    aiPrompt, setAiPrompt, isParsing, setIsParsing, aiMessage, setAiMessage,
    aiExplanation, setAiExplanation, isConfirmed, setIsConfirmed, needsInfoQuestion, setNeedsInfoQuestion,
    ticker, setTicker, timeframe, setTimeframe, underlyingFrom, setUnderlyingFrom,
    qty, setQty, transactionType, setTransactionType, strategyType, setStrategyType,
    isDynamic, setIsDynamic, 
    entryTime, setEntryTime, exitTime, setExitTime, fromDate, setFromDate, toDate, setToDate,
    trailMoveX, setTrailMoveX, trailPointY, setTrailPointY, timeLoopLimit, setTimeLoopLimit,

    overallStrategyTarget, setOverallStrategyTarget,
    overallStrategyTargetUnit, setOverallStrategyTargetUnit,
    overallStrategySL, setOverallStrategySL,
    overallStrategySLUnit, setOverallStrategySLUnit,
    
    combinedPremiumTarget, setCombinedPremiumTarget,
    combinedPremiumTargetUnit, setCombinedPremiumTargetUnit,
    combinedPremiumSL, setCombinedPremiumSL,
    combinedPremiumSLUnit, setCombinedPremiumSLUnit,
    riskExtra, setRiskExtra,

    dayFilters, setDayFilters,
    slippage, setSlippage,
    indicators, legs,
    loading, result, error, withTax, setWithTax,
    handleParsedDataSuccess, addLeg, updateLeg, removeLeg, addIndicator, updateIndicator, removeIndicator,
    handleSaveStrategy, openStrategiesModal, loadStrategy, handleDeleteStrategy, runBacktest, progress, queue, activeQueueId, queueBusy, loadQueue, clearQueue, openQueueItem, unlinkQueue, retryQueueItem, parseQueue, runQueueAll, stopQueue
  };
};