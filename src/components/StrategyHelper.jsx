import React, { useState, useEffect, useRef } from 'react';

// [strategy_helper v1] templates, tap-and-build and voice input for the strategy box

const TEMPLATES = [
  { name: 'Short Straddle', what: 'Sell CE and PE at the same strike.', risk: 'Big market moves can cause large losses.',
    text: 'Sell NIFTY ATM CE and PE at 9:20 AM. Stop loss 25% on each leg. Exit at 3:15 PM.' },
  { name: 'Short Strangle', what: 'Sell CE and PE away from the current price.', risk: 'Small premium, but losses can be large.',
    text: 'Sell NIFTY OTM 2 CE and OTM 2 PE at 9:30 AM. Stop loss 30% on each leg. Exit at 3:15 PM.' },
  { name: 'Opening Range Breakout', what: 'Buy after price breaks the first 15 minutes.', risk: 'False breakouts hit the stop loss.',
    text: 'Mark the high and low of NIFTY from 9:15 to 9:30. If price breaks the high buy ATM CE, if it breaks the low buy ATM PE. Stop loss 20%. Target 40%. Exit at 3:15 PM.' },
  { name: 'EMA Crossover', what: 'Buy in the direction of a new trend.', risk: 'Sideways days give repeated small losses.',
    text: 'On NIFTY 5 minute chart, when EMA 9 crosses above EMA 21 buy ATM CE, when it crosses below buy ATM PE. Stop loss 20%. Target 40%. Exit at 3:15 PM.' },
];

const STEPS = [
  { key: 'index', label: 'Index', options: ['NIFTY', 'BANKNIFTY', 'SENSEX'] },
  { key: 'action', label: 'Buy or sell', options: ['Buy', 'Sell'] },
  { key: 'type', label: 'Option', options: ['CE', 'PE', 'CE and PE'] },
  { key: 'strike', label: 'Strike', options: ['ATM', 'OTM 1', 'OTM 2', 'ITM 1'] },
  { key: 'entry', label: 'Entry time', options: ['9:20 AM', '9:30 AM', '10:00 AM', '11:00 AM'] },
  { key: 'sl', label: 'Stop loss', options: ['20%', '30%', '40%', '50%'] },
  { key: 'target', label: 'Target', options: ['No target', '30%', '50%', '70%'] },
  { key: 'exit', label: 'Exit time', options: ['2:30 PM', '3:00 PM', '3:15 PM'] },
];

const buildText = (p) => {
  const both = p.type === 'CE and PE';
  return p.action + ' ' + p.index + ' ' + p.strike + ' ' + p.type + ' at ' + p.entry + '. Stop loss ' + p.sl + (both ? ' on each leg' : '') + '.'
    + (p.target === 'No target' ? '' : ' Target ' + p.target + (both ? ' on each leg' : '') + '.') + ' Exit at ' + p.exit + '.';
};

const chip = (on) => 'px-2.5 py-1 rounded-full border text-[11.5px] font-semibold cursor-pointer transition ' +
  (on ? 'border-[#121A2B] bg-[#121A2B] text-white' : 'border-[#DDE2E9] bg-white text-[#5B667A] hover:border-[#9AA4B5]');

const StrategyHelper = ({ value, onChange, disabled }) => {
  const [tab, setTab] = useState('');
  const [pick, setPick] = useState({ index: 'NIFTY', action: 'Buy', type: 'CE', strike: 'ATM', entry: '9:20 AM', sl: '30%', target: '50%', exit: '3:15 PM' });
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
        <button type="button" className={chip(tab === 'templates')} onClick={() => setTab(tab === 'templates' ? '' : 'templates')}>Examples</button>
        <button type="button" className={chip(tab === 'build')} onClick={() => setTab(tab === 'build' ? '' : 'build')}>Tap &amp; build</button>
        {Speech ? (
          <div className="flex items-center gap-1.5 ml-auto">
            <select value={lang} disabled={listening} onChange={(e) => setLang(e.target.value)} className="h-7 rounded-md border border-[#DDE2E9] bg-white px-1.5 text-[11.5px] text-[#5B667A]" aria-label="Voice language">
              <option value="en-IN">English</option>
              <option value="ta-IN">Tamil</option>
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
      {lang === 'ta-IN' ? <div className="mt-2 text-[11px] text-[#8A5A00]">After speaking in Tamil, check the index, stop loss and units carefully in the analysis.</div> : null}

      {tab === 'templates' ? (
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {TEMPLATES.map((t) => (
            <button key={t.name} type="button" onClick={() => fill(t.text)} className="text-left rounded-lg border border-[#DDE2E9] bg-[#FAFBFC] px-3 py-2 hover:border-[#2F5BEA] cursor-pointer">
              <span className="block text-[12.5px] font-semibold text-[#121A2B]">{t.name}</span>
              <span className="block text-[11px] text-[#5B667A]">{t.what}</span>
              <span className="block text-[11px] text-[#B42F2F]">Risk: {t.risk}</span>
            </button>
          ))}
        </div>
      ) : null}

      {tab === 'build' ? (
        <div className="mt-2 rounded-lg border border-[#DDE2E9] bg-[#FAFBFC] p-3 space-y-2">
          {STEPS.map((s) => (
            <div key={s.key} className="flex flex-wrap items-center gap-1.5">
              <span className="w-24 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-[#7C879A]">{s.label}</span>
              {s.options.map((o) => (
                <button key={o} type="button" aria-pressed={pick[s.key] === o} className={chip(pick[s.key] === o)} onClick={() => setPick((p) => ({ ...p, [s.key]: o }))}>{o}</button>
              ))}
            </div>
          ))}
          <div className="rounded-md border border-[#C9D1DD] bg-white px-3 py-2 text-[12.5px] text-[#121A2B]">{buildText(pick)}</div>
          <button type="button" onClick={() => fill(buildText(pick))} className="px-4 py-1.5 rounded-md bg-[#1F9D6B] text-white text-[12px] font-semibold cursor-pointer hover:bg-[#178159]">Put in the box</button>
        </div>
      ) : null}

      {tab ? <div className="mt-1.5 text-[10.5px] text-[#7C879A]">Examples only, not investment advice. Backtest results do not guarantee future profit.</div> : null}
    </div>
  );
};

export default StrategyHelper;
