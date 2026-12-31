// LANDING_HERO_V2
import React, { useState } from 'react';
import AlgoSayLogo from '../AlgoSayLogo';

const EXAMPLES = {
  English: 'Sell Nifty ATM straddle at 9:20, 25% stop loss, exit 3:15, Jan to Dec 2025',
  Tamil: 'Nifty ATM straddle 9:20 \u0bae\u0ba3\u0bbf\u0b95\u0bcd\u0b95\u0bc1 sell \u0baa\u0ba3\u0bcd\u0ba3\u0bc1, 25% stop loss, 3:15 exit, Jan to Dec 2025',
  Hindi: 'Nifty ATM straddle 9:20 \u092a\u0930 sell \u0915\u0930\u094b, 25% stop loss, 3:15 exit, Jan to Dec 2025',
};

const TOOLS = [
  ['Bulk Check and Fast lane', 'Test many exact-time strategies in one run.'],
  ['Time Based Backtest', 'Build baskets and compare entry times side by side.'],
  ['Replay Studio', 'Replay a trading day and save it as a video.'],
  ['Portfolio view', 'Combine strategies and try different stop loss and target levels.'],
  ['Costs included', 'See results after brokerage, taxes and slippage.'],
];

const NAV = [['capabilities', 'Features'], ['multilingual', 'Languages'], ['templates', 'Strategies'], ['pricing', 'Pricing']];

const HeroSection = ({ onNavigate }) => {
  const [lang, setLang] = useState('English');
  const go = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });

  return (
    <div id="hero" className="w-full max-w-[1200px] mx-auto relative z-10 text-slate-200">
      <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/10">
        <div className="flex items-center gap-3">
          <AlgoSayLogo className="w-10 h-10 rounded-xl" />
          <span className="text-2xl font-bold text-white">AlgoSay</span>
        </div>
        <nav className="hidden md:flex gap-6 text-sm">
          {NAV.map(([id, label]) => <button key={id} onClick={() => go(id)} className="hover:text-white">{label}</button>)}
        </nav>
        <div className="flex gap-3 text-sm">
          <button onClick={() => onNavigate(false)} className="px-3 py-2">Log in</button>
          <button onClick={() => onNavigate(true)} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">Sign up</button>
        </div>
      </header>

      <section className="grid lg:grid-cols-2 gap-10 items-center py-16">
        <div>
          <h1 className="text-4xl md:text-5xl font-bold text-white leading-tight">Type your strategy. See how it did.</h1>
          <p className="mt-5 text-lg text-slate-400 max-w-md">Backtest Indian index options in English, Tamil, Hindi, Malayalam or Telugu. No coding.</p>
          <button onClick={() => onNavigate(true)} className="mt-8 px-6 py-3 rounded-lg bg-blue-600 text-white font-semibold">Start with 10 free backtests</button>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0B1430] p-5">
          <div className="flex gap-2 mb-4">
            {Object.keys(EXAMPLES).map((k) => (
              <button key={k} onClick={() => setLang(k)} aria-pressed={lang === k}
                className={'px-3 py-1 rounded-md text-sm ' + (lang === k ? 'bg-blue-600 text-white' : 'bg-white/5')}>{k}</button>
            ))}
          </div>
          <p className="min-h-[72px] text-white">{EXAMPLES[lang]}</p>
          <table className="w-full mt-4 text-sm text-left">
            <thead className="text-slate-400"><tr><th className="py-2">Leg</th><th>Entry</th><th>Stop loss</th><th>Exit</th></tr></thead>
            <tbody>
              {['Sell ATM CE', 'Sell ATM PE'].map((leg) => (
                <tr key={leg} className="border-t border-white/10"><td className="py-2">{leg}</td><td>9:20</td><td>25%</td><td>3:15</td></tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-slate-500">Example of how your words become trade rules.</p>
        </div>
      </section>

      <section className="pb-16">
        <h2 className="text-2xl font-bold text-white mb-4">After your first backtest</h2>
        {TOOLS.map(([name, text]) => (
          <div key={name} className="grid md:grid-cols-[260px_1fr] gap-1 py-4 border-t border-white/10">
            <h3 className="font-semibold text-white">{name}</h3>
            <p className="text-slate-400">{text}</p>
          </div>
        ))}
      </section>
    </div>
  );
};

export default HeroSection;
