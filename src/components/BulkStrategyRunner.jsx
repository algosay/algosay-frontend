// [bulk_runner v1] Bulk strategy checker: paste many strategies, run them one by one, compare results.
import React, { useState, useRef, useMemo } from 'react';
import { deductUserCredit } from '../firebase';
import { collection, doc, getDocs, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { buildRun, gzip, fpHash } from './PortfolioView';

const API = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';
const STRIKE_STEP = 100; // Sensex strike gap in points
const PNL_KEYS = ['Net Real PnL', 'Net_Real_PnL', 'Net P&L', 'Net PnL', 'Net_PnL'];

// PARSE-START
const pad2 = (n) => String(n).padStart(2, '0');

export function parseStrategies(text) {
  const t = String(text || '').replace(/\r/g, '');
  const starts = [];
  const re = /Entry Rule:/gi;
  let m;
  while ((m = re.exec(t)) !== null) starts.push(m.index);

  return starts.map((st, k) => {
    const chunk = t.slice(st, k + 1 < starts.length ? starts[k + 1] : t.length);
    const warn = [];

    const em = chunk.match(/entry at\s*(\d{1,2}):(\d{2})/i);
    const xm = chunk.match(/Square-off all open positions at\s*(\d{1,2}):(\d{2})/i);
    const mm = chunk.match(/Overall MTM Stop Loss Rs\s*([\d.]+)/i);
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

      const sm = seg.match(/Sell\s+ATM\s*(?:([+-])\s*(\d+))?/i);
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
    if (!legs.length) warn.push('no legs found');
    if (entry && exit && exit <= entry) warn.push('exit is not after entry');

    return {
      no: k + 1,
      raw: chunk.trim(),
      entry,
      exit,
      mtmSL: mm ? Number(mm[1]) : 0,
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

function buildLeg(l, s, cfg, idx) {
  const strikeN = l.steps;
  return {
    id: Date.now() + idx + s.no * 1000,
    ticker: 'SENSEX',
    timeframe: cfg.timeframe,
    entry_time: s.entry,
    exit_time: s.exit,
    segment: 'Options',
    position: 'SELL',
    option_type: l.type,
    strike_type: l.strikeType,
    strike_criteria: 'Strike Type',
    strikeCriteria: 'Strike Type',
    spotPercent: 0,
    targetPremium: 0,
    lowerPremium: 0,
    upperPremium: 0,
    straddleMultiplier: 1,
    expiry: 'CURRENT_WEEK',
    expiry_type: 'CURRENT_WEEK',
    lots: 1,
    strike_distance: strikeN,
    strike_offset: strikeN,
    target: l.target,
    target_unit: '%',
    stop_loss: l.stopLoss,
    sl_unit: '%',
    spot_sl: 0, spot_sl_unit: 'Pts', spot_target: 0, spot_target_unit: 'Pts',
    lock_trigger: 0, lock_profit: 0, lock_trail_x: 0, lock_trail_y: 0, lock_unit: 'Pts',
    sl_to_cost_trigger: 0, sl_to_cost_unit: 'Pts',
    trail_sl: { x: 0, y: 0, unit_x: 'Pts', unit_y: 'Pts' },
    sl_reentry_count: l.slReentry,
    sl_reexecute: 0,
    target_reexecute: l.tgtReexecute,
    target_reentry: 0,
    wait_for_candle_close: false,
    wait_and_trade: false,
    cost_to_cost: false,
    move_to_stoploss: false,
    sl_on_close: false,
    no_profit_exit_time: '',
    no_profit_min: 0,
    no_profit_unit: 'Pts',
    move_other_to_cost: false,
    exit_after_minutes: 0,
    phase_risk: [],
    leg_mtm_sl: 0,
    leg_mtm_sl_unit: 'Rs',
    condition: '',
    trigger_condition: '',
    is_recurring: false,
    cutoff_time: '15:00',
    entry_on_open: false,
  };
}

function buildPayload(s, cfg) {
  return {
    user_id: cfg.uid || 'guest_123',
    data_source: 's3',
    fyers_access_token: null,
    strategy_text: 'Bulk check ' + s.name,
    day_filters: { weekdays: [], dtes: [] },
    slippage: null,
    is_dynamic: false,
    timeframe: cfg.timeframe,
    instrument_settings: {
      ticker: 'SENSEX',
      timeframe: cfg.timeframe,
      underlyingFrom: cfg.defaults.underlyingFrom || 'Spot',
      qty: cfg.defaults.qty || 1,
      transactionType: cfg.defaults.transactionType || 'Intraday',
    },
    date_settings: { fromDate: cfg.fromDate, toDate: cfg.toDate },
    entry_settings: {
      strategyType: cfg.defaults.strategyType || 'Time Based',
      timeframe: cfg.timeframe,
      entryTime: s.entry,
      exitTime: s.exit,
    },
    risk_management: {
      trailMoveX: 0,
      trailPointY: 0,
      time_loop_limit: 1,
      overall_strategy_target: null,
      overall_strategy_target_unit: 'Rs',
      overall_strategy_sl: s.mtmSL > 0 ? s.mtmSL : null,
      overall_strategy_sl_unit: 'Rs',
      combined_premium_target: null,
      combined_premium_target_unit: 'Pts',
      combined_premium_sl: null,
      combined_premium_sl_unit: 'Pts',
      overall_lock_trigger: 0, overall_lock_profit: 0, overall_lock_trail_x: 0, overall_lock_trail_y: 0,
      overall_lock_unit: 'Rs',
      overall_intrabar: false,
      combined_lock_trigger: 0, combined_lock_profit: 0, combined_lock_trail_x: 0, combined_lock_trail_y: 0,
      combined_trail_x: 0, combined_trail_y: 0,
      combined_lock_unit: 'Pts',
    },
    indicators: [],
    legs: s.legs.map((l, i) => buildLeg(l, s, cfg, i)),
  };
}

const PORTFOLIO_MAX = 100;
const PORTFOLIO_CHUNK = 700000;

// saves one finished backtest into the user's Portfolio, same format the Portfolio screen uses
async function saveToPortfolio(uid, s, data) {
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
  batch.set(doc(db, ...base), { ...rest, name: ('#' + s.no + ' ' + s.name).slice(0, 80), folder: '', version: 2, chunks: chunks.length, savedAt: serverTimestamp() });
  chunks.forEach((c, i) => batch.set(doc(db, ...base, 'parts', String(i).padStart(3, '0')), { i, data: c }));
  await batch.commit();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runOne(s, cfg, onProgress, cancelRef, onResult) {
  const body = JSON.stringify(buildPayload(s, cfg));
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

const inr = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-IN'));
const pnlColor = (v) => (v > 0 ? 'text-emerald-700' : v < 0 ? 'text-rose-700' : 'text-slate-600');

const COLS = [
  ['no', '#'], ['entry', 'Entry'], ['exit', 'Exit'], ['legs', 'Legs'], ['mtmSL', 'MTM SL'],
  ['trades', 'Trades'], ['pnl', 'P&L'], ['afterCharges', 'After charges'],
  ['tradeWin', 'Trade win %'], ['dayWin', 'Day win %'], ['maxDD', 'Max DD'], ['status', 'Status'],
];

export default function BulkStrategyRunner({ user, isSubscribed, userCredits, defaults }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [fromDate, setFromDate] = useState('2026-11-01');
  const [toDate, setToDate] = useState('2026-11-27');
  const [timeframe, setTimeframe] = useState('1m');
  const [conc, setConc] = useState(2);
  const [startNo, setStartNo] = useState(1);
  const [count, setCount] = useState(5);
  const [parsed, setParsed] = useState([]);
  const [rows, setRows] = useState({});
  const [running, setRunning] = useState(false);
  const [sort, setSort] = useState({ key: 'no', dir: 1 });
  const cancelRef = useRef(false);
  const [saveP, setSaveP] = useState(false);

  const doParse = () => setParsed(parseStrategies(text));

  const loadFile = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => setText(String(rd.result || ''));
    rd.readAsText(f);
  };

  const selected = useMemo(
    () => parsed.filter((s) => s.no >= startNo).slice(0, Math.max(1, count)).filter((s) => s.legs.length && s.entry && s.exit),
    [parsed, startNo, count]
  );

  const setRow = (no, patch) => setRows((p) => ({ ...p, [no]: { ...(p[no] || {}), ...patch } }));

  const run = async (list) => {
    if (!list.length || running) return;
    if (!isSubscribed && userCredits <= 0) {
      alert('Insufficient credits and no active subscription. Please recharge first.');
      return;
    }
    if (saveP) {
      if (!user || !user.uid) { alert('Please log in to save results to your Portfolio.'); return; }
      try {
        const snap = await getDocs(collection(db, 'users', user.uid, 'portfolio_runs'));
        const room = PORTFOLIO_MAX - snap.size;
        if (list.length > room) {
          alert('Your Portfolio holds ' + PORTFOLIO_MAX + ' strategies and has ' + snap.size + ' now, so only ' + Math.max(0, room) + ' more can be saved. Run fewer strategies or untick "Save each result to Portfolio".');
          return;
        }
      } catch (e) {
        alert('Could not check your Portfolio: ' + (e.message || e));
        return;
      }
    }
    const ok = window.confirm('Run ' + list.length + ' strategies? This uses ' + (isSubscribed ? 'no credit (subscribed)' : '1 credit for the whole bulk run') + '. Keep this tab open until it finishes.');
    if (!ok) return;
    if (!isSubscribed) {
      const done = await deductUserCredit(user && user.uid);
      if (!done) { alert('Could not deduct the credit. Check your connection and try again.'); return; }
    }
    cancelRef.current = false;
    setRunning(true);
    list.forEach((s) => setRow(s.no, { status: 'queued', pct: 0, msg: '', err: '' }));
    const cfg = { uid: user && user.uid, fromDate, toDate, timeframe, defaults: defaults || {} };
    const queue = list.slice();
    const worker = async () => {
      while (queue.length && !cancelRef.current) {
        const s = queue.shift();
        setRow(s.no, { status: 'running', pct: 0 });
        try {
          const onRes = saveP ? async (data) => {
            try { await saveToPortfolio(user.uid, s, data); setRow(s.no, { saved: true }); } catch (e) { setRow(s.no, { saveErr: (e && e.message) || 'save failed' }); }
          } : null;
          const r = await runOne(s, cfg, (pct, msg) => setRow(s.no, { pct, msg }), cancelRef, onRes);
          setRow(s.no, { status: 'done', res: r });
        } catch (e) {
          setRow(s.no, { status: 'error', err: e.message || 'Failed' });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(3, conc)) }, worker));
    setRunning(false);
  };

  const failed = parsed.filter((s) => rows[s.no] && rows[s.no].status === 'error');

  const tableRows = useMemo(() => {
    const val = (s, key) => {
      const r = rows[s.no] || {};
      const res = r.res || {};
      if (key === 'no') return s.no;
      if (key === 'entry') return s.entry;
      if (key === 'exit') return s.exit;
      if (key === 'legs') return s.legs.length;
      if (key === 'mtmSL') return s.mtmSL;
      if (key === 'status') return r.status || '';
      const v = res[key];
      return v === null || v === undefined ? -Infinity : v;
    };
    const list = parsed.filter((s) => rows[s.no]);
    return list.sort((a, b) => {
      const x = val(a, sort.key), y = val(b, sort.key);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [parsed, rows, sort]);

  const downloadCsv = () => {
    const head = ['No', 'Entry', 'Exit', 'Legs', 'MTM SL', 'Trades', 'P&L', 'After charges', 'Trade win %', 'Day win %', 'Max DD', 'Status', 'Error'];
    const lines = [head.join(',')];
    tableRows.forEach((s) => {
      const r = rows[s.no] || {};
      const x = r.res || {};
      const cells = [s.no, s.entry, s.exit, '"' + s.legs.map((l) => l.label).join(' + ') + '"', s.mtmSL, x.trades ?? '', x.pnl ?? '', x.afterCharges ?? '', x.tradeWin ?? '', x.dayWin ?? '', x.maxDD ?? '', r.status || '', '"' + String(r.err || '').replace(/"/g, "'") + '"'];
      lines.push(cells.join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'algosay_bulk_check.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const doneCount = Object.values(rows).filter((r) => r.status === 'done').length;
  const errCount = Object.values(rows).filter((r) => r.status === 'error').length;
  const total = Object.keys(rows).length;
  const field = 'border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-800';

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-4 right-4 z-[9990] rounded-full bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-indigo-700"
      >
        Bulk Check
      </button>

      {open && (
        <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-auto bg-black/50 p-3">
          <div className="w-full max-w-6xl rounded-lg bg-white p-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-800">Bulk strategy check</h2>
              <button onClick={() => setOpen(false)} className="rounded px-2 py-1 text-sm text-slate-600 hover:bg-slate-100">Close</button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Paste your strategy list (Entry Rule / Leg / Target / Stop Loss / Risk Management / Exit Rule). Every strategy runs on Sensex, weekly expiry, all days, 1 lot per leg.
            </p>

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={7}
              placeholder="Paste strategies here..."
              className="mt-2 w-full rounded border border-slate-300 p-2 font-mono text-[11px] text-slate-800"
            />

            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-700">
              <input type="file" accept=".txt,.md" onChange={loadFile} className="text-xs" />
              <label className="flex items-center gap-1">From <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={field} /></label>
              <label className="flex items-center gap-1">To <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={field} /></label>
              <label className="flex items-center gap-1">Timeframe
                <select value={timeframe} onChange={(e) => setTimeframe(e.target.value)} className={field}>
                  <option value="1m">1m</option>
                  <option value="5m">5m</option>
                </select>
              </label>
              <label className="flex items-center gap-1">Parallel
                <select value={conc} onChange={(e) => setConc(Number(e.target.value))} className={field}>
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
              </label>
              <button onClick={doParse} className="rounded bg-slate-800 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-900">Read strategies</button>
            </div>

            {parsed.length > 0 && (
              <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">
                <div>
                  Found <b>{parsed.length}</b> strategies.
                  {parsed.filter((s) => s.warn.length).length > 0 && (
                    <span className="text-amber-700"> {parsed.filter((s) => s.warn.length).length} have warnings and are skipped.</span>
                  )}
                </div>
                {parsed.filter((s) => s.warn.length).slice(0, 5).map((s) => (
                  <div key={s.no} className="text-amber-700">#{s.no}: {s.warn.join(', ')}</div>
                ))}
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1">Start at # <input type="number" min={1} value={startNo} onChange={(e) => setStartNo(Math.max(1, Number(e.target.value) || 1))} className={field + ' w-16'} /></label>
                  <label className="flex items-center gap-1">How many <input type="number" min={1} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} className={field + ' w-16'} /></label>
                  <button onClick={() => setCount(parsed.length)} className="text-indigo-600 hover:underline">All {parsed.length}</button>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={saveP} disabled={running} onChange={(e) => setSaveP(e.target.checked)} /> Save each result to Portfolio</label>
                  <button disabled={running || !selected.length} onClick={() => run(selected)} className="rounded bg-indigo-600 px-3 py-1 font-semibold text-white disabled:opacity-40">
                    Run {selected.length} {selected.length === 1 ? 'strategy' : 'strategies'}
                  </button>
                  {running && <button onClick={() => { cancelRef.current = true; }} className="rounded border border-rose-400 px-3 py-1 font-semibold text-rose-700">Stop</button>}
                  {!running && failed.length > 0 && <button onClick={() => run(failed)} className="rounded border border-amber-500 px-3 py-1 font-semibold text-amber-700">Retry {failed.length} failed</button>}
                </div>
              </div>
            )}

            {total > 0 && (
              <>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-700">
                  <span>{doneCount} of {total} finished{errCount ? ', ' + errCount + ' failed' : ''}{running ? ' (running)' : ''}</span>
                  <button onClick={downloadCsv} className="rounded border border-slate-300 px-2 py-1 font-semibold hover:bg-slate-100">Download CSV</button>
                </div>
                <div className="mt-1 max-h-[55vh] overflow-auto rounded border border-slate-200">
                  <table className="min-w-full text-xs">
                    <thead className="sticky top-0 bg-slate-100 text-left text-slate-700">
                      <tr>
                        {COLS.map(([k, label]) => (
                          <th key={k} onClick={() => setSort((p) => ({ key: k, dir: p.key === k ? -p.dir : 1 }))} className="cursor-pointer whitespace-nowrap px-2 py-1 font-semibold">
                            {label}{sort.key === k ? (sort.dir === 1 ? ' ^' : ' v') : ''}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {tableRows.map((s) => {
                        const r = rows[s.no] || {};
                        const x = r.res || {};
                        return (
                          <tr key={s.no} className="border-t border-slate-100">
                            <td className="px-2 py-1">{s.no}</td>
                            <td className="px-2 py-1">{s.entry}</td>
                            <td className="px-2 py-1">{s.exit}</td>
                            <td className="px-2 py-1 whitespace-nowrap" title={s.legs.map((l) => l.label + ' TP ' + l.target + '% SL ' + l.stopLoss + '%').join('\n')}>{s.legs.map((l) => l.label).join(' + ')}</td>
                            <td className="px-2 py-1">{s.mtmSL || '-'}</td>
                            <td className="px-2 py-1">{x.trades ?? '-'}</td>
                            <td className={'px-2 py-1 font-semibold ' + pnlColor(x.pnl)}>{inr(x.pnl)}</td>
                            <td className={'px-2 py-1 ' + pnlColor(x.afterCharges)}>{inr(x.afterCharges)}</td>
                            <td className="px-2 py-1">{x.tradeWin ?? '-'}</td>
                            <td className="px-2 py-1">{x.dayWin ?? '-'}</td>
                            <td className="px-2 py-1 text-rose-700">{inr(x.maxDD)}</td>
                            <td className="px-2 py-1 whitespace-nowrap">
                              {r.status === 'running' ? 'Running ' + (r.pct || 0) + '%' : r.status === 'error' ? <span className="text-rose-700" title={r.err}>Failed: {String(r.err || '').slice(0, 40)}</span> : (r.status === 'done' ? (r.saveErr ? 'Done (not saved: ' + String(r.saveErr).slice(0, 30) + ')' : r.saved ? 'Done, saved' : 'Done') : r.status || '')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">P&L is the sum of the trade ledger. Click a column heading to sort. Results stay on this screen only until you refresh.</p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
