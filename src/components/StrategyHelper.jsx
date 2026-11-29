import React, { useState, useEffect, useRef } from 'react';
import { DEFAULT_STRATEGIES } from '../MyStrategiesModal';

// [strategy_helper v2] default templates, segment-wise tap-and-build with period, voice input

const SEGMENTS = [
  { tag: 'time_ndir', label: 'Time based' },
  { tag: 'trend', label: 'Candle trend' },
  { tag: 'core_ndir', label: 'Combined premium' },
  { tag: 'pa', label: 'Price action' },
  { tag: 'time_dir', label: 'Range breakout' },
  { tag: 'ind_dir', label: 'Indicators' },
];

// d = default values; rule(v) = entry logic written from the matching default strategy
const BASE = { tf: '15', lots: '1', start: '09:30', last: '14:00', exit: '15:15', sl: '25', tg: '80', unit: '%' };
const IND = { tf: '5', lots: '10', start: '09:20', last: '15:00', sl: '100', tg: '200', unit: 'Points' };
const colour = (pe, ce) => (v) => 'Dynamic Loop from ' + v.start + ' until ' + v.last + '.\nLeg 1 (PE): If the previous ' + v.tf + '-min candle is ' + pe + ', short ATM PE at the current candle open price.\nLeg 2 (CE): If the previous ' + v.tf + '-min candle is ' + ce + ', short ATM CE at the current candle open price.';
const three = (ce, pe) => (v) => 'Dynamic Loop from ' + v.start + ' until ' + v.last + '.\nCE Short: If 3 consecutive ' + v.tf + '-minute candles close ' + ce + ', short ATM CE at the open price of the next candle.\nPE Short: If 3 consecutive ' + v.tf + '-minute candles close ' + pe + ', short ATM PE at the open price of the next candle.';
const cross = (peWhen, ceWhen, extra) => (v) => 'Sell ATM options. Dynamic Loop from ' + v.start + ' until ' + v.last + '.\nPE Entry (PE Option SELL): When the ' + v.tf + '-minute candle closes and ' + peWhen + ', sell PE at the next candle open price.\nCE Entry (CE Option SELL): When the ' + v.tf + '-minute candle closes and ' + ceWhen + ', sell CE at the next candle open price.' + (extra ? '\n' + extra : '');

const SETUPS = [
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

const buildText = (setup, index, v, from, to) => {
  const w = { ...v, start: clock(v.start), last: clock(v.last), exit: clock(v.exit) };
  const risk = setup.risk ? setup.risk(w) : w.sl + (w.unit === '%' ? '%' : ' Points') + ' Stop Loss' + (w.tg ? ' and ' + w.tg + (w.unit === '%' ? '%' : ' Points') + ' Target' : '') + ' for each leg.';
  return 'Asset & Timeframe: ' + index + ' | ' + w.tf + ' Minutes Timeframe | ' + w.lots + ' Lot\n'
    + 'Entry Rule: ' + setup.rule(w) + '\n'
    + 'Risk Management: ' + risk + '\n'
    + 'Exit Rule: Universal square-off for all open positions at ' + w.exit + '.\n'
    + periodLine(from, to);
};

// keeps the default strategy text as it is and only swaps its period line
const withPeriod = (text, from, to) => String(text).replace(/\n?Period:[^\n]*$/i, '') + '\n' + periodLine(from, to);

const field = 'h-7 rounded-md border border-[#DDE2E9] bg-white px-2 text-[12px] text-[#121A2B]';
const label = 'w-24 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-[#7C879A]';

const chip = (on) => 'px-2.5 py-1 rounded-full border text-[11.5px] font-semibold cursor-pointer transition ' +
  (on ? 'border-[#121A2B] bg-[#121A2B] text-white' : 'border-[#DDE2E9] bg-white text-[#5B667A] hover:border-[#9AA4B5]');

const StrategyHelper = ({ value, onChange, disabled }) => {
  const [tab, setTab] = useState('');
  const [seg, setSeg] = useState(SEGMENTS[0].tag);
  const [setupName, setSetupName] = useState(SETUPS[0].name);
  const [index, setIndex] = useState('SENSEX');
  const [vals, setVals] = useState(valuesFor(SETUPS[0]));
  const [from, setFrom] = useState('2026-06-03');
  const [to, setTo] = useState('2026-06-07');
  const setup = SETUPS.find((s) => s.name === setupName) || SETUPS[0];
  const choose = (s) => { setSetupName(s.name); setVals(valuesFor(s)); };
  const set = (k) => (e) => setVals((p) => ({ ...p, [k]: e.target.value }));
  const num = (k) => (e) => setVals((p) => ({ ...p, [k]: e.target.value.replace(/[^0-9.]/g, '') }));
  const periodOk = !!from && !!to && from <= to;
  const ready = periodOk && !!vals.sl && !!vals.lots && !!vals.start && !!vals.last && !!vals.exit;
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

  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11.5px] font-medium text-[#5B667A] mr-1">Not sure what to type?</span>
        <button type="button" className={chip(tab === 'templates')} onClick={() => setTab(tab === 'templates' ? '' : 'templates')}>My templates</button>
        <button type="button" className={chip(tab === 'build')} onClick={() => setTab(tab === 'build' ? '' : 'build')}>Tap &amp; build</button>
        {Speech ? (
          <div className="flex items-center gap-1.5 ml-auto">
            <select value={lang} disabled={listening} onChange={(e) => setLang(e.target.value)} className="h-7 rounded-md border border-[#DDE2E9] bg-white px-1.5 text-[11.5px] text-[#5B667A]" aria-label="Voice language">
              <option value="en-IN">English</option>
              <option value="ta-IN">Tamil</option>
              <option value="hi-IN">Hindi</option>
            </select>
            <button type="button" disabled={disabled} onClick={() => (listening ? recRef.current && recRef.current.stop() : startVoice())}
              className={'flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11.5px] font-semibold cursor-pointer disabled:opacity-50 ' + (listening ? 'border-[#D64545] bg-[#D64545] text-white animate-pulse' : 'border-[#DDE2E9] bg-white text-[#121A2B] hover:border-[#9AA4B5]')}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              {listening ? 'Stop' : 'Speak'}
            </button>
          </div>
        ) : null}
      </div>

      {listening ? <div className="mt-2 text-[11.5px] text-[#5B667A]">Listening... {heard}</div> : null}
      {error ? <div className="mt-2 text-[11.5px] font-medium text-[#B42F2F]">{error}</div> : null}
      {lang !== 'en-IN' ? <div className="mt-2 text-[11px] text-[#8A5A00]">After speaking in Tamil or Hindi, check the index, stop loss and units carefully in the analysis.</div> : null}

      {tab ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className={label}>Period</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} aria-label="From date" />
          <span className="text-[11px] text-[#7C879A]">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} aria-label="To date" />
          {!periodOk ? <span className="text-[11px] font-medium text-[#B42F2F]">Check the dates.</span> : null}
        </div>
      ) : null}

      {tab === 'templates' ? (
        <div className="mt-2 rounded-lg border border-[#DDE2E9] bg-[#FAFBFC] p-3 space-y-2">
          {SEGMENTS.map((g) => {
            const list = DEFAULT_STRATEGIES.filter((s) => s.segmentTag === g.tag);
            return list.length ? (
              <div key={g.tag} className="flex flex-wrap items-center gap-1.5">
                <span className={label}>{g.label}</span>
                {list.map((s) => (
                  <button key={s.id} type="button" disabled={!periodOk} title={s.concept} onClick={() => fill(withPeriod(s.prompt, from, to))} className={chip(false) + ' disabled:opacity-50'}>{s.name}</button>
                ))}
              </div>
            ) : null;
          })}
        </div>
      ) : null}

      {tab === 'build' ? (
        <div className="mt-2 rounded-lg border border-[#DDE2E9] bg-[#FAFBFC] p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={label}>Segment</span>
            {SEGMENTS.map((g) => <button key={g.tag} type="button" aria-pressed={seg === g.tag} className={chip(seg === g.tag)} onClick={() => { setSeg(g.tag); choose(SETUPS.find((s) => s.tag === g.tag)); }}>{g.label}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={label}>Strategy</span>
            {SETUPS.filter((s) => s.tag === seg).map((s) => <button key={s.name} type="button" aria-pressed={setupName === s.name} className={chip(setupName === s.name)} onClick={() => choose(s)}>{s.name}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={label}>Index</span>
            {['NIFTY', 'BANKNIFTY', 'SENSEX'].map((o) => <button key={o} type="button" aria-pressed={index === o} className={chip(index === o)} onClick={() => setIndex(o)}>{o}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={label}>Timeframe</span>
            {['3', '5', '15', '30'].map((o) => <button key={o} type="button" aria-pressed={vals.tf === o} className={chip(vals.tf === o)} onClick={() => setVals((p) => ({ ...p, tf: o }))}>{o + ' min'}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={label}>Time</span>
            <span className="text-[11px] text-[#7C879A]">Start</span><input type="time" value={vals.start} onChange={set('start')} className={field} aria-label="Start time" />
            <span className="text-[11px] text-[#7C879A]">Last entry</span><input type="time" value={vals.last} onChange={set('last')} className={field} aria-label="Last entry time" />
            <span className="text-[11px] text-[#7C879A]">Exit</span><input type="time" value={vals.exit} onChange={set('exit')} className={field} aria-label="Exit time" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={label}>Risk</span>
            <span className="text-[11px] text-[#7C879A]">Lots</span><input value={vals.lots} onChange={num('lots')} className={field + ' w-16'} aria-label="Lots" />
            <span className="text-[11px] text-[#7C879A]">Stop loss</span><input value={vals.sl} onChange={num('sl')} className={field + ' w-16'} aria-label="Stop loss" />
            <span className="text-[11px] text-[#7C879A]">Target</span><input value={vals.tg} onChange={num('tg')} className={field + ' w-16'} aria-label="Target" placeholder="none" />
            <select value={vals.unit} onChange={set('unit')} className={field} aria-label="Unit"><option value="%">%</option><option value="Points">Points</option></select>
          </div>
          {setup.note ? <div className="text-[11px] text-[#8A5A00]">{setup.note}</div> : null}
          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md border border-[#C9D1DD] bg-white px-3 py-2 font-sans text-[12px] leading-relaxed text-[#121A2B]">{buildText(setup, index, vals, from, to)}</pre>
          <button type="button" disabled={!ready} onClick={() => fill(buildText(setup, index, vals, from, to))} className="px-4 py-1.5 rounded-md bg-[#1F9D6B] text-white text-[12px] font-semibold cursor-pointer hover:bg-[#178159] disabled:opacity-50">Put in the box</button>
        </div>
      ) : null}

      {tab ? <div className="mt-1.5 text-[10.5px] text-[#7C879A]">Examples only, not investment advice. Option selling can cause large losses. Backtest results do not guarantee future profit.</div> : null}
    </div>
  );
};

export default StrategyHelper;
