import os, shutil, sys, time
P = r"D:\algosay\algosay-frontend\src\components\StrategyHelper.jsx"
if len(sys.argv) > 1:
    P = sys.argv[1]
NEW = r'''import React, { useState, useEffect, useRef } from 'react';
import { DEFAULT_STRATEGIES } from '../MyStrategiesModal';

// [strategy_helper v3] Strategy Library + Tap & build, SENSEX / NIFTY only, voice input

const INDICES = ['SENSEX', 'NIFTY'];

const GROUPS = [
  { id: 'A', label: 'Leg SL & Target' },
  { id: 'B', label: 'Spot based' },
  { id: 'C', label: 'Re-entry / Re-execute' },
  { id: 'D', label: 'Combined premium' },
  { id: 'E', label: 'Overall day MTM' },
  { id: 'F', label: 'Extra controls' },
];

// [no, group, title, risk line, expected result in ledger]
const RISKS = [
  [1, 'A', 'SL & Target in %', '22% Stop Loss & 65% Target, ovvoru leg-kum thaniya.', 'Stop Loss Hit / Target Hit'],
  [2, 'A', 'SL & Target in points', '30 Pts Stop Loss & 40 Pts Target, ovvoru leg-kum.', 'Stop Loss Hit / Target Hit (Pts)'],
  [3, 'A', 'SL & Target in rupees', '₹2000 Stop Loss & ₹3000 Target, ovvoru leg-kum.', 'Stop Loss Hit / Target Hit (Rs)'],
  [4, 'A', 'Trailing stop loss', '30% Stop Loss. Trail SL: 15 Pts profit-ku 10 Pts trail.', 'Trailing SL Hit'],
  [5, 'A', 'Cost to cost', '30% Stop Loss. Cost to cost on.', 'Cost-to-Cost SL Hit'],
  [6, 'A', 'Move SL to cost after profit', '40% Stop Loss. 20 Pts profit vandha SL cost-ku maathu.', 'Cost-to-Cost SL Hit'],
  [7, 'A', 'Lock and trail', '40% Stop Loss. Lock and trail: 20 Pts profit-ku 8 Pts lock, apparam 10 Pts-ku 5 Pts trail.', 'Lock & Trail SL Hit'],
  [8, 'B', 'Spot stop loss', '{IDX} spot 100 Pts against poona exit. Premium SL 50%.', 'Spot SL Hit'],
  [9, 'B', 'Spot target', '{IDX} spot 100 Pts favorable poona exit. Premium SL 50%.', 'Spot Target Hit'],
  [10, 'B', 'Spot SL & Target in %', 'Spot SL 0.15% and Spot Target 0.15%.', 'Spot SL Hit / Spot Target Hit'],
  [11, 'C', 'SL re-entry', '15% Stop Loss, 2 SL re-entry.', 'Trade_Type: SL Re-entry'],
  [12, 'C', 'Target re-execute', '20% Target, 2 Target re-execute.', 'Trade_Type: Target Re-execute'],
  [13, 'C', 'Spot target re-execute', 'Spot Target 60 Pts, 1 Target re-execute.', 'Spot Target Hit, then Target Re-execute'],
  [14, 'D', 'Combined SL & Target in %', 'Combined premium 15% Stop Loss & 20% Target.', 'Combined Premium SL Hit / Target Hit'],
  [15, 'D', 'Combined SL & Target in rupees', 'Combined premium ₹3000 Stop Loss & ₹4000 Target.', 'Combined Premium SL Hit / Target Hit (Rs)'],
  [16, 'D', 'Combined lock and trail', 'Combined premium lock and trail: 20 Pts profit-ku 8 Pts lock, apparam 10 Pts-ku 5 Pts trail. Combined SL 25%.', 'Combined Premium Lock & Trail Hit'],
  [17, 'D', 'Combined trailing SL', 'Combined trailing SL: 15 Pts-ku 8 Pts trail. Combined SL 25%.', 'Combined Premium Trailing SL Hit'],
  [18, 'E', 'Overall SL & Target', 'Overall SL ₹3000 & Overall Target ₹4000.', 'Overall Strategy SL Hit / Target Hit'],
  [19, 'E', 'Overall lock and trail', 'Overall lock and trail: ₹2000 profit-ku ₹800 lock, apparam ₹500-ku ₹250 trail. Overall SL ₹6000.', 'Overall Lock & Trail Hit'],
  [20, 'E', 'Overall intrabar check', 'Overall SL ₹3000, Overall Target ₹4000, check intrabar High/Low-la.', 'Log: mode=up or mode=down'],
  [21, 'F', 'SL on candle close', '30% Stop Loss, SL candle close-la check pannu.', 'SL exit price = candle Close'],
  [22, 'F', 'No-profit time exit', '11:00-kulla profit varalaina exit pannu. Premium SL 50%.', 'No-Profit Time Exit'],
  [23, 'F', 'Other leg SL to cost', 'Ovvoru leg-kum 25% Stop Loss. Oru leg SL hit aana mattha leg SL cost-ku maathu.', 'Other leg SL moves to cost'],
].map(([no, group, title, line, expect]) => ({ no, group, title, line, expect }));

const SEGMENTS = [
  { tag: 'once', label: 'One time entry' },
  { tag: 'time_ndir', label: 'Time based' },
  { tag: 'trend', label: 'Candle trend' },
  { tag: 'core_ndir', label: 'Combined premium' },
  { tag: 'pa', label: 'Price action' },
  { tag: 'time_dir', label: 'Range breakout' },
  { tag: 'ind_dir', label: 'Indicators' },
];

// d = default values; rule(v) = entry logic written from the matching default strategy
const BASE = { premium: '100', tf: '15', lots: '1', start: '09:30', last: '14:00', exit: '15:15', sl: '25', tg: '80', unit: '%' };
const IND = { tf: '5', lots: '10', start: '09:20', last: '15:00', sl: '100', tg: '200', unit: 'Points' };
const colour = (pe, ce) => (v) => 'Dynamic Loop from ' + v.start + ' until ' + v.last + '.\nLeg 1 (PE): If the previous ' + v.tf + '-min candle is ' + pe + ', short ATM PE at the current candle open price.\nLeg 2 (CE): If the previous ' + v.tf + '-min candle is ' + ce + ', short ATM CE at the current candle open price.';
const three = (ce, pe) => (v) => 'Dynamic Loop from ' + v.start + ' until ' + v.last + '.\nCE Short: If 3 consecutive ' + v.tf + '-minute candles close ' + ce + ', short ATM CE at the open price of the next candle.\nPE Short: If 3 consecutive ' + v.tf + '-minute candles close ' + pe + ', short ATM PE at the open price of the next candle.';
const cross = (peWhen, ceWhen, extra) => (v) => 'Sell ATM options. Dynamic Loop from ' + v.start + ' until ' + v.last + '.\nPE Entry (PE Option SELL): When the ' + v.tf + '-minute candle closes and ' + peWhen + ', sell PE at the next candle open price.\nCE Entry (CE Option SELL): When the ' + v.tf + '-minute candle closes and ' + ceWhen + ', sell CE at the next candle open price.' + (extra ? '\n' + extra : '');

const SETUPS = [
  { tag: 'once', name: 'Premium based strangle', d: { start: '09:30' },
    rule: (v) => v.start + '-ku one time entry.\nLeg 1 (CE): Premium ₹' + v.premium + '-ku closest ah irukkura CE strike-ah short pannu.\nLeg 2 (PE): Premium ₹' + v.premium + '-ku closest ah irukkura PE strike-ah short pannu.' },
  { tag: 'once', name: 'ATM straddle', d: { start: '09:20' },
    rule: (v) => v.start + '-ku one time entry.\nLeg 1 (CE): ATM CE short pannu.\nLeg 2 (PE): ATM PE short pannu.' },
  { tag: 'time_ndir', name: 'Recurring short straddle', d: { last: '15:15', sl: '35', tg: '85' },
    rule: (v) => 'Short ATM CE and PE. Entry starts at ' + v.start + ' and repeats every ' + v.tf + ' minutes till ' + v.last + '.' },
  { tag: 'time_ndir', name: 'OTM + ITM combo', d: { last: '15:15', sl: '20', tg: '80' }, note: 'Stop loss here is for the ITM legs. OTM legs stay at 100%.',
    rule: (v) => 'Entry starts at ' + v.start + ' and repeats every ' + v.tf + ' minutes till ' + v.last + ' (Dynamic Loop).\nLeg 1: Short CE and PE OTM.\nLeg 2: Short CE and PE ITM (ITM 1).',
    risk: (v) => 'Leg 1: 100% Stop Loss' + (v.tg ? ' and ' + v.tg + v.unit + ' Target' : '') + '. Leg 2: ' + v.sl + v.unit + ' Stop Loss' + (v.tg ? ' and ' + v.tg + v.unit + ' Target' : '') + '.' },
  { tag: 'trend', name: 'Candle colour', d: { sl: '22', tg: '65' }, rule: colour('GREEN', 'RED') },
  { tag: 'trend', name: 'Candle colour reverse', d: { start: '09:45', sl: '22', tg: '65' }, rule: colour('RED', 'GREEN') },
  { tag: 'trend', name: '3 candle momentum', d: { last: '15:00', sl: '22', tg: '65' }, rule: three('GREEN', 'RED') },
  { tag: 'trend', name: '3 candle reverse', d: { last: '15:00', sl: '22', tg: '65' }, rule: three('RED', 'GREEN') },
  { tag: 'trend', name: '5 candle sequence', d: {},
    rule: (v) => 'The strategy uses a 5-candle sequence on a ' + v.tf + '-minute timeframe, from ' + v.start + ' until ' + v.last + '.\nLeg 1 (CE Short): 5-candle sequence ending in a Green candle, followed by a RED 6th candle. Enter ATM CE sell on the 7th candle open.\nLeg 2 (PE Short): 5-candle sequence ending in a Red candle, followed by a GREEN 6th candle. Enter ATM PE sell on the 7th candle open.' },
  { tag: 'trend', name: '7 candle sequence', d: {},
    rule: (v) => 'The strategy uses a 7-candle sequence on a ' + v.tf + '-minute timeframe, from ' + v.start + ' until ' + v.last + '.\nLeg 1 (CE Short): Sell ATM CE at the 8th candle open when the 7-candle sequence ends in a Green candle.\nLeg 2 (PE Short): Sell ATM PE at the 8th candle open when the 7-candle sequence ends in a Red candle.' },
  { tag: 'core_ndir', name: 'Combined premium straddle', d: { last: '15:00', sl: '20', tg: '20' },
    rule: (v) => 'Sell ATM CE and PE. Place a fresh entry at every ' + v.tf + '-minute slot from ' + v.start + ' to ' + v.last + '.\nEach slot is an independent trade. Do NOT wait for the previous trade to exit. Overlapping positions are allowed.',
    risk: (v) => 'Each trade has its own Combined Premium SL ' + v.sl + v.unit + (v.tg ? ' and Combined Premium Target ' + v.tg + v.unit : '') + '.' },
  { tag: 'pa', name: 'Inside bar', d: { start: '09:45', last: '14:30', sl: '30', tg: '75' },
    rule: (v) => 'Dynamic Loop from ' + v.start + ' until ' + v.last + '. If the previous ' + v.tf + '-min candle is an Inside Bar (High lower than the preceding High and Low higher than the preceding Low), short the ATM CE and ATM PE at the current candle open.' },
  { tag: 'pa', name: 'Doji breakout', d: { sl: '20', tg: '50' },
    rule: (v) => 'Dynamic Loop from ' + v.start + ' to ' + v.last + '.\nStep 1: Check the T-2 candle for a Doji and note its High and Low.\nStep 2: If the T-1 candle closes above the Doji High it is bullish. If it closes below the Doji Low it is bearish.\nStep 3: On bullish, short ATM PE at the current candle open. On bearish, short ATM CE at the current candle open.' },
  { tag: 'pa', name: 'Doji colour', d: { sl: '20', tg: '50' },
    rule: (v) => 'Dynamic Loop from ' + v.start + ' to ' + v.last + '.\nStep 1: Check if the previous ' + v.tf + '-minute candle is a Doji.\nStep 2: If the Doji is RED, short ATM CE at the current candle open. If the Doji is GREEN, short ATM PE at the current candle open.' },
  { tag: 'time_dir', name: 'First hour range reversal', d: { start: '10:15', sl: '25', tg: '70' },
    rule: (v) => 'Monitor from ' + v.start + ' till ' + v.last + '.\nStep 1: First-Hour High and Low = 09:15 AM to 10:15 AM.\nStep 2: CE signal: the T-1 candle breaches the First-Hour High but closes RED. PE signal: the T-1 candle breaches the First-Hour Low but closes GREEN.\nStep 3: Short ATM CE or ATM PE on its signal at the current candle open.' },
  { tag: 'ind_dir', name: 'Supertrend', d: IND, rule: (v) => 'Indicator: Supertrend (ATR Period 10, Multiplier 3.0).\n' + cross('Supertrend turns Green', 'Supertrend turns Red', 'Maximum 1 CE trade and 1 PE trade per day.')(v) },
  { tag: 'ind_dir', name: 'MACD crossover', d: IND, rule: (v) => 'Indicator: MACD (12, 26, 9).\n' + cross('the MACD Line crosses above the Signal Line', 'the MACD Line crosses below the Signal Line', 'Maximum 1 CE trade and 1 PE trade per day.')(v) },
  { tag: 'ind_dir', name: 'EMA 9/21 crossover', d: IND, rule: (v) => 'Indicators: Fast EMA 9, Slow EMA 21.\n' + cross('EMA 9 crosses above EMA 21', 'EMA 9 crosses below EMA 21')(v) },
  { tag: 'ind_dir', name: 'RSI 30/70', d: IND, rule: (v) => 'Indicator: RSI (Period 14, Overbought 70, Oversold 30).\n' + cross('RSI crosses above 30 from below', 'RSI crosses below 70 from above', 'Maximum 1 CE trade and 1 PE trade per day.')(v) },
];

const valuesFor = (s) => ({ ...BASE, ...s.d });
const clock = (t) => {
  const [h, m] = String(t || '00:00').split(':').map(Number);
  return String(h % 12 || 12).padStart(2, '0') + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
};
const dmy = (d) => String(d).split('-').reverse().join('-');
const periodLine = (from, to) => 'Period: ' + dmy(from) + ' to ' + dmy(to) + '.';
const setIndexIn = (text, index) => String(text).replace(/\b(?:BSE\s+)?(?:BANK\s?NIFTY|SENSEX|NIFTY(?:\s?50)?)\b/gi, index);
const riskLine = (r, index) => r.line.replace('{IDX}', index);

const buildText = (setup, index, v, from, to, rule) => {
  const w = { ...v, start: clock(v.start), last: clock(v.last), exit: clock(v.exit) };
  const u = w.unit === '%' ? '%' : ' Points';
  const basic = setup.risk ? setup.risk(w) : w.sl + u + ' Stop Loss' + (w.tg ? ' and ' + w.tg + u + ' Target' : '') + ' for each leg.';
  const once = setup.tag === 'once';
  return 'Asset & Timeframe: ' + index + (once ? '' : ' | ' + w.tf + ' Minutes Timeframe') + ' | ' + w.lots + ' Lot\n'
    + 'Entry Rule: ' + setup.rule(w) + '\n'
    + 'Risk Management: ' + (rule ? riskLine(rule, index) : basic) + '\n'
    + 'Exit Rule: Universal square-off for all open positions at ' + w.exit + '.\n'
    + periodLine(from, to);
};

// ready test strategy: premium based one time entry + one risk rule
const testText = (r, index, from, to) => buildText(SETUPS[0], index, valuesFor(SETUPS[0]), from, to, r);
// keeps the default strategy text, only swaps index and period
const libraryText = (text, index, from, to) => setIndexIn(String(text).replace(/\n?Period:[^\n]*$/i, ''), index) + '\n' + periodLine(from, to);

const CSS = `
.sl{margin-bottom:12px;color:#121A2B;font-size:13px;text-align:left}
.sl *{box-sizing:border-box}
.sl button{font-family:inherit;cursor:pointer;line-height:1.35}
.sl button:disabled{opacity:.45;cursor:not-allowed}
.sl button:focus-visible,.sl input:focus-visible,.sl select:focus-visible{outline:2px solid #2F5BEA;outline-offset:1px}
.sl-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
.sl-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.sl-tabs{display:inline-flex;gap:4px;padding:4px;background:#E9EDF3;border-radius:10px}
.sl-tab{border:0;background:transparent;padding:7px 16px;border-radius:7px;font-size:13px;font-weight:600;color:#5B667A}
.sl-tab.on{background:#fff;color:#121A2B;box-shadow:0 1px 3px rgba(18,26,43,.16)}
.sl-panel{margin-top:10px;border:1px solid #DDE2E9;border-radius:12px;background:#fff;overflow:hidden}
.sl-bar{display:flex;flex-wrap:wrap;gap:16px;align-items:center;padding:12px 14px;border-bottom:1px solid #E9EDF2;background:#FAFBFC}
.sl-label{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#7C879A}
.sl-in{height:32px;border:1px solid #D3D9E3;border-radius:7px;background:#fff;color:#121A2B;padding:0 9px;font-size:12.5px;font-family:inherit}
.sl-chip{border:1px solid #D3D9E3;background:#fff;color:#3D4759;border-radius:7px;padding:6px 12px;font-size:12px;font-weight:600}
.sl-chip.on{background:#121A2B;border-color:#121A2B;color:#fff}
.sl-lib{display:grid;grid-template-columns:200px minmax(0,1fr)}
.sl-side{display:flex;flex-direction:column;gap:2px;padding:10px;border-right:1px solid #E9EDF2;background:#FAFBFC}
.sl-nav{display:flex;justify-content:space-between;gap:8px;align-items:center;border:0;background:transparent;text-align:left;padding:8px 10px;border-radius:7px;font-size:12.5px;font-weight:600;color:#3D4759}
.sl-nav:hover{background:#EEF1F6}
.sl-nav.on{background:#121A2B;color:#fff}
.sl-nav small{font-size:11px;opacity:.65}
.sl-head{padding:8px 10px 4px}
.sl-main{padding:12px;min-width:0}
.sl-search{width:100%;margin-bottom:10px}
.sl-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px;max-height:430px;overflow-y:auto;align-content:start}
.sl-card{display:flex;flex-direction:column;gap:7px;border:1px solid #DDE2E9;border-radius:10px;padding:12px;background:#fff}
.sl-card:hover{border-color:#2F5BEA}
.sl-title{display:flex;gap:8px;align-items:flex-start;font-size:13px;font-weight:700}
.sl-no{flex:none;min-width:22px;text-align:center;border-radius:5px;background:#EEF2FF;color:#2F5BEA;font-size:11px;line-height:19px}
.sl-text{margin:0;font-size:12px;line-height:1.5;color:#4A5568}
.sl-expect{font-size:11.5px;color:#157550;background:#EAF7F1;border-radius:6px;padding:5px 8px}
.sl-use{margin-top:auto;border:1px solid #121A2B;background:#fff;color:#121A2B;border-radius:7px;padding:7px;font-size:12px;font-weight:700}
.sl-use:hover:not(:disabled){background:#121A2B;color:#fff}
.sl-build{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)}
.sl-steps{padding:14px;display:flex;flex-direction:column;gap:18px;min-width:0}
.sl-step h4{display:flex;gap:8px;align-items:center;margin:0 0 9px;font-size:13px;font-weight:700}
.sl-step h4 span{width:21px;height:21px;border-radius:50%;background:#121A2B;color:#fff;font-size:11px;line-height:21px;text-align:center}
.sl-stack{display:flex;flex-direction:column;gap:9px}
.sl-field{display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:600;color:#5B667A}
.sl-field .sl-in{width:112px}
.sl-field .sl-select{width:100%}
.sl-preview{border-left:1px solid #E9EDF2;background:#F5F7FA;padding:14px;min-width:0}
.sl-sticky{position:sticky;top:10px;display:flex;flex-direction:column;gap:9px}
.sl-pre{margin:0;white-space:pre-wrap;word-break:break-word;font-family:inherit;font-size:12.5px;line-height:1.65;background:#fff;border:1px solid #D3D9E3;border-radius:9px;padding:12px;max-height:380px;overflow-y:auto}
.sl-go{border:0;background:#157550;color:#fff;border-radius:8px;padding:11px;font-size:13px;font-weight:700}
.sl-note{font-size:11.5px;color:#8A5A00}
.sl-err{font-size:11.5px;font-weight:600;color:#B42F2F}
.sl-foot{padding:8px 14px;border-top:1px solid #E9EDF2;font-size:11px;color:#7C879A}
.sl-mic{border:1px solid #D3D9E3;background:#fff;color:#121A2B;border-radius:7px;padding:7px 14px;font-size:12px;font-weight:700}
.sl-mic.on{background:#D64545;border-color:#D64545;color:#fff}
@media (max-width:820px){
.sl-lib,.sl-build{grid-template-columns:minmax(0,1fr)}
.sl-side{flex-direction:row;overflow-x:auto;border-right:0;border-bottom:1px solid #E9EDF2}
.sl-nav{flex:none}
.sl-head{display:none}
.sl-preview{border-left:0;border-top:1px solid #E9EDF2}
}
`;

const Chip = ({ on, onClick, children }) => (
  <button type="button" aria-pressed={on} className={'sl-chip' + (on ? ' on' : '')} onClick={onClick}>{children}</button>
);

const Step = ({ n, title, children }) => (
  <div className="sl-step">
    <h4><span>{n}</span>{title}</h4>
    <div className="sl-stack">{children}</div>
  </div>
);

const Field = ({ name, children }) => <label className="sl-field">{name}{children}</label>;

const StrategyHelper = ({ value, onChange, disabled }) => {
  const [tab, setTab] = useState('');
  const [index, setIndex] = useState(INDICES[0]);
  const [from, setFrom] = useState('2026-08-06');
  const [to, setTo] = useState('2026-08-06');
  const [cat, setCat] = useState('A');
  const [query, setQuery] = useState('');
  const [seg, setSeg] = useState(SEGMENTS[0].tag);
  const [setupName, setSetupName] = useState(SETUPS[0].name);
  const [vals, setVals] = useState(valuesFor(SETUPS[0]));
  const [riskNo, setRiskNo] = useState(0);
  const setup = SETUPS.find((s) => s.name === setupName) || SETUPS[0];
  const rule = RISKS.find((r) => r.no === riskNo) || null;
  const choose = (s) => { setSetupName(s.name); setVals(valuesFor(s)); };
  const set = (k) => (e) => setVals((p) => ({ ...p, [k]: e.target.value }));
  const num = (k) => (e) => setVals((p) => ({ ...p, [k]: e.target.value.replace(/[^0-9.]/g, '') }));
  const periodOk = !!from && !!to && from <= to;
  const ready = periodOk && !!vals.lots && !!vals.start && !!vals.exit && (!!rule || !!vals.sl)
    && (setup.tag === 'once' || !!vals.last) && (setupName !== SETUPS[0].name || !!vals.premium);
  const [lang, setLang] = useState('en-IN');
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [error, setError] = useState('');
  const recRef = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const Speech = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

  const abort = () => {
    const rec = recRef.current;
    recRef.current = null;
    if (rec) { rec.onresult = null; rec.onend = null; rec.onerror = null; rec.abort(); }
    setListening(false);
    setHeard('');
  };
  useEffect(() => abort, []); // eslint-disable-line
  useEffect(() => { if (disabled) abort(); }, [disabled]); // eslint-disable-line

  const startVoice = () => {
    setError('');
    const rec = new Speech();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let done = '';
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) done += t; else live += t;
      }
      setHeard(live);
      if (done.trim()) {
        const base = valueRef.current || '';
        const next = base + (base && !/\s$/.test(base) ? ' ' : '') + done.trim();
        valueRef.current = next;
        onChange(next);
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setError('Microphone is blocked. Allow it in the browser address bar.');
      else if (e.error === 'no-speech') setError('Nothing heard. Try again.');
      else if (e.error !== 'aborted') setError('Voice input failed (' + e.error + '). You can type instead.');
    };
    rec.onend = () => { recRef.current = null; setListening(false); setHeard(''); };
    try {
      rec.start();
      recRef.current = rec;
      setListening(true);
    } catch (e) {
      setError('Could not start the microphone.');
    }
  };

  const fill = (text) => {
    const now = (value || '').trim();
    if (now && now !== text && !window.confirm('Replace the text already in the box?')) return;
    abort();
    onChange(text);
    setTab('');
  };

  // library cards
  const tests = RISKS.map((r) => ({
    key: 'r' + r.no, cat: r.group, no: r.no, title: r.title, body: riskLine(r, index), expect: r.expect,
    text: () => testText(r, index, from, to),
  }));
  const basics = (DEFAULT_STRATEGIES || []).map((s) => ({
    key: s.id, cat: s.segmentTag, title: setIndexIn(s.name, index), body: setIndexIn(s.concept || '', index),
    text: () => libraryText(s.prompt, index, from, to),
  }));
  const cards = [...tests, ...basics];
  const q = query.trim().toLowerCase();
  const shown = cards.filter((c) => (q ? (c.title + ' ' + c.body + ' ' + (c.expect || '')).toLowerCase().includes(q) : c.cat === cat));

  const nav = (id, name) => {
    const count = cards.filter((c) => c.cat === id).length;
    return count ? (
      <button key={id} type="button" className={'sl-nav' + (!q && cat === id ? ' on' : '')} onClick={() => { setCat(id); setQuery(''); }}>
        {name}<small>{count}</small>
      </button>
    ) : null;
  };

  const preview = buildText(setup, index, vals, from, to, rule);
  const toggle = (name) => setTab(tab === name ? '' : name);

  return (
    <div className="sl">
      <style>{CSS}</style>

      <div className="sl-top">
        <div className="sl-tabs">
          <button type="button" className={'sl-tab' + (tab === 'library' ? ' on' : '')} aria-expanded={tab === 'library'} onClick={() => toggle('library')}>Strategy Library</button>
          <button type="button" className={'sl-tab' + (tab === 'build' ? ' on' : '')} aria-expanded={tab === 'build'} onClick={() => toggle('build')}>Tap &amp; build</button>
        </div>
        {Speech ? (
          <div className="sl-row">
            <select value={lang} disabled={listening} onChange={(e) => setLang(e.target.value)} className="sl-in" aria-label="Voice language">
              <option value="en-IN">English</option>
              <option value="ta-IN">Tamil</option>
              <option value="hi-IN">Hindi</option>
            </select>
            <button type="button" disabled={disabled} className={'sl-mic' + (listening ? ' on' : '')} onClick={() => (listening ? recRef.current && recRef.current.stop() : startVoice())}>
              {listening ? 'Stop' : '🎤 Speak'}
            </button>
          </div>
        ) : null}
      </div>

      {listening ? <div className="sl-text">Listening... {heard}</div> : null}
      {error ? <div className="sl-err">{error}</div> : null}
      {lang !== 'en-IN' ? <div className="sl-note">After speaking in Tamil or Hindi, check the index, stop loss and units carefully in the analysis.</div> : null}

      {tab ? (
        <div className="sl-panel">
          <div className="sl-bar">
            <div className="sl-row">
              <span className="sl-label">Index</span>
              {INDICES.map((o) => <Chip key={o} on={index === o} onClick={() => setIndex(o)}>{o}</Chip>)}
            </div>
            <div className="sl-row">
              <span className="sl-label">Backtest period</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="sl-in" aria-label="From date" />
              <span>to</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="sl-in" aria-label="To date" />
              {!periodOk ? <span className="sl-err">Check the dates.</span> : null}
            </div>
          </div>

          {tab === 'library' ? (
            <div className="sl-lib">
              <div className="sl-side">
                <span className="sl-label sl-head">Risk rules</span>
                {GROUPS.map((g) => nav(g.id, g.label))}
                <span className="sl-label sl-head">Entry strategies</span>
                {SEGMENTS.map((g) => nav(g.tag, g.label))}
              </div>
              <div className="sl-main">
                <input value={query} onChange={(e) => setQuery(e.target.value)} className="sl-in sl-search" placeholder="Search: trail, spot, combined, re-entry..." aria-label="Search strategies" />
                <div className="sl-cards">
                  {shown.map((c) => (
                    <div key={c.key} className="sl-card">
                      <div className="sl-title">{c.no ? <span className="sl-no">{c.no}</span> : null}<span>{c.title}</span></div>
                      <p className="sl-text">{c.body}</p>
                      {c.expect ? <div className="sl-expect">Ledger: {c.expect}</div> : null}
                      <button type="button" className="sl-use" disabled={!periodOk || disabled} onClick={() => fill(c.text())}>Use this strategy</button>
                    </div>
                  ))}
                  {!shown.length ? <p className="sl-text">No strategy matches that search.</p> : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="sl-build">
              <div className="sl-steps">
                <Step n="1" title="When to enter">
                  <div className="sl-row">
                    {SEGMENTS.map((g) => <Chip key={g.tag} on={seg === g.tag} onClick={() => { setSeg(g.tag); choose(SETUPS.find((s) => s.tag === g.tag)); }}>{g.label}</Chip>)}
                  </div>
                  <Field name="Strategy">
                    <select className="sl-in sl-select" value={setupName} onChange={(e) => choose(SETUPS.find((s) => s.name === e.target.value))}>
                      {SETUPS.filter((s) => s.tag === seg).map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                    </select>
                  </Field>
                  {setup.tag !== 'once' ? (
                    <div className="sl-row">
                      <span className="sl-label">Candle</span>
                      {['3', '5', '15', '30'].map((o) => <Chip key={o} on={vals.tf === o} onClick={() => setVals((p) => ({ ...p, tf: o }))}>{o + ' min'}</Chip>)}
                    </div>
                  ) : null}
                </Step>

                <Step n="2" title="Time and quantity">
                  <div className="sl-row">
                    <Field name="Entry time"><input type="time" value={vals.start} onChange={set('start')} className="sl-in" /></Field>
                    {setup.tag !== 'once' ? <Field name="Last entry"><input type="time" value={vals.last} onChange={set('last')} className="sl-in" /></Field> : null}
                    <Field name="Exit time"><input type="time" value={vals.exit} onChange={set('exit')} className="sl-in" /></Field>
                    <Field name="Lots"><input value={vals.lots} onChange={num('lots')} className="sl-in" inputMode="numeric" /></Field>
                    {setupName === SETUPS[0].name ? <Field name="Premium (₹)"><input value={vals.premium} onChange={num('premium')} className="sl-in" inputMode="numeric" /></Field> : null}
                  </div>
                </Step>

                <Step n="3" title="Risk management">
                  <Field name="Rule">
                    <select className="sl-in sl-select" value={riskNo} onChange={(e) => setRiskNo(Number(e.target.value))}>
                      <option value={0}>Simple: my own stop loss and target</option>
                      {GROUPS.map((g) => (
                        <optgroup key={g.id} label={g.label}>
                          {RISKS.filter((r) => r.group === g.id).map((r) => <option key={r.no} value={r.no}>{r.no + '. ' + r.title}</option>)}
                        </optgroup>
                      ))}
                    </select>
                  </Field>
                  {rule ? (
                    <>
                      <p className="sl-text">{riskLine(rule, index)}</p>
                      <div className="sl-expect">Ledger: {rule.expect}</div>
                    </>
                  ) : (
                    <div className="sl-row">
                      <Field name="Stop loss"><input value={vals.sl} onChange={num('sl')} className="sl-in" inputMode="decimal" /></Field>
                      <Field name="Target"><input value={vals.tg} onChange={num('tg')} className="sl-in" placeholder="none" inputMode="decimal" /></Field>
                      <Field name="Unit"><select value={vals.unit} onChange={set('unit')} className="sl-in"><option value="%">%</option><option value="Points">Points</option></select></Field>
                    </div>
                  )}
                  {!rule && setup.note ? <div className="sl-note">{setup.note}</div> : null}
                </Step>
              </div>

              <div className="sl-preview">
                <div className="sl-sticky">
                  <span className="sl-label">Your strategy</span>
                  <pre className="sl-pre">{preview}</pre>
                  <button type="button" className="sl-go" disabled={!ready || disabled} onClick={() => fill(preview)}>Put in the box</button>
                </div>
              </div>
            </div>
          )}
          <div className="sl-foot">Examples only, not investment advice. Option selling can cause large losses. Backtest results do not guarantee future profit.</div>
        </div>
      ) : null}
    </div>
  );
};

export default StrategyHelper;
'''

if not os.path.isfile(P):
    sys.exit("STOP: file not found: " + P)
old = open(P, encoding="utf-8-sig", newline="").read()
if "[strategy_helper v3]" in old:
    sys.exit("STOP: already patched")
if "[strategy_helper v2]" not in old:
    sys.exit("STOP: expected v2 file, nothing changed")
bak = P + ".bak_" + time.strftime("%Y%m%d_%H%M%S")
shutil.copy2(P, bak)
nl = "\r\n" if "\r\n" in old else "\n"
open(P, "w", encoding="utf-8", newline="").write(NEW.replace("\n", nl))
print("PATCHED:", P)
print("Backup :", bak)