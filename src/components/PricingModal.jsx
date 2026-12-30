import React, { useState } from 'react';
import { auth } from '../firebase'; // Update path if needed

// 🔴 Website full ah complete aana apram idha `true` nu maathunga
const PAYMENTS_ENABLED = true;

// Razorpay script-ah safe ah load panra function
const loadRazorpayScript = () => {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

const PricingModal = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState('unlimited'); // 'payg' or 'unlimited'
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [customCredits, setCustomCredits] = useState(50);

  // Pay-As-You-Go Pricing Logic
  const paygPlans = [
    { id: 'p1', credits: 50, price: 49, tag: 'Starter' },
    { id: 'p2', credits: 110, price: 99, tag: 'Value' },
    { id: 'p3', credits: 200, price: 179, tag: 'Popular', highlight: true },
    { id: 'p4', credits: 350, price: 299, tag: 'Pro' },
  ];

  // Unlimited Plans (No AI Tokens)
  const unlimitedPlans = [
    { id: 'u1', name: 'Weekly', desc: 'Unlimited Backtests for 7 days', price: 599 },
    { id: 'u2', name: 'Monthly', desc: 'Unlimited Backtests for 30 days', price: 1599 },
    { id: 'u3', name: 'Quarterly', desc: 'Unlimited Backtests for 90 days', price: 3999, highlight: true, tag: 'Most popular' },
    { id: 'u4', name: 'Half-Yearly', desc: 'Unlimited Backtests for 180 days', price: 7499 },
  ];

  // [PRICE_V3] must give the same result as _custom_price in router_payments.py
  const calculateCustomPrice = (credits) => {
    let i = 0;
    paygPlans.forEach((p, n) => { if (credits >= p.credits) i = n; });
    const { credits: c, price: p } = paygPlans[i];
    const price = Math.floor((2 * credits * p + c) / (2 * c));
    return paygPlans[i + 1] ? Math.min(price, paygPlans[i + 1].price) : price;
  };

  // Razorpay Payment Logic
  const handlePayment = async () => {
      // 🔴 Payments disable guard (button bypass panninaalum payment poga koodathu)
      if (!PAYMENTS_ENABLED) {
          alert("Our website is under improvement. Payments will be enabled soon!");
          return;
      }

      if (!selectedPlan || !auth.currentUser) {
          alert("Please login and select a plan!");
          return;
      }

      const isRazorpayLoaded = await loadRazorpayScript();
      if (!isRazorpayLoaded) {
          alert("Failed to load Razorpay payment gateway. Please check your internet connection.");
          return;
      }

      const user = auth.currentUser;
      let finalAmount = 0;
      let creditsToAdd = 0;
      let planName = "";

      // Calculate Price based on user selection
      if (activeTab === 'payg') {
          if (selectedPlan === 'custom') {
              finalAmount = Math.round(calculateCustomPrice(customCredits));
              creditsToAdd = customCredits;
          } else {
              const plan = paygPlans.find(p => p.id === selectedPlan);
              finalAmount = plan.price;
              creditsToAdd = plan.credits;
          }
      } else {
          const plan = unlimitedPlans.find(p => p.id === selectedPlan);
          finalAmount = plan.price;
          planName = plan.name;
      }

      try {
          // 1. Backend-ku call panni Order ID vaangurathu
          const orderResponse = await fetch(`${process.env.REACT_APP_API_URL || 'https://api.algosay.com'}/create_razorpay_order`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                  amount: finalAmount,
                  user_id: user.uid,
                  plan_id: selectedPlan,
                  credits: creditsToAdd // Will be 0 for unlimited, which is fine
              })
          });

          const orderData = await orderResponse.json();

          // 2. Razorpay Checkout Options
          const options = {
              key: orderData.key,
              amount: orderData.amount,
              currency: orderData.currency,
              name: "AlgoSay Pro",
              description: activeTab === 'payg' ? `Purchase of ${creditsToAdd} Credits` : `${planName} Unlimited Plan`,
              order_id: orderData.order_id,
              handler: async function (response) {
                  // [PAYVERIFY_V1] server verifies signature and updates credits/subscription
                  try {
                      const verifyRes = await fetch(`${process.env.REACT_APP_API_URL || 'https://api.algosay.com'}/verify_payment`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                              razorpay_order_id: response.razorpay_order_id,
                              razorpay_payment_id: response.razorpay_payment_id,
                              razorpay_signature: response.razorpay_signature
                          })
                      });
                      const verifyData = await verifyRes.json();
                      if (!verifyRes.ok) throw new Error(verifyData.detail || "Verification failed");
                      alert(activeTab === 'payg'
                          ? `Payment successful! ${creditsToAdd} credits added to your account.`
                          : `Payment successful! ${planName} unlimited plan activated.`);
                      onClose();
                      window.location.reload();
                  } catch (err) {
                      console.error("Payment verification failed", err);
                      alert("Payment received, but verification failed. Please contact support with payment id: " + response.razorpay_payment_id);
                  }
              },
              prefill: {
                  name: user.displayName || "Trader",
                  email: user.email,
              },
              theme: {
                  color: "#0F1B2D"
              }
          };

          // 4. Razorpay Modal open
          const rzp = new window.Razorpay(options);
          rzp.on('payment.failed', function (response){
              alert("❌ Payment Failed! Reason: " + response.error.description);
          });
          rzp.open();

      } catch (error) {
          console.error("Error initiating payment:", error);
          alert("Failed to initialize payment gateway. Please try again.");
      }
  };

  if (!isOpen) return null;

  /* PRICING_PAGE_V4 */
  const DAYS = { u1: 7, u2: 30, u3: 90, u4: 180 };
  const pick = (tab, id) => { setActiveTab(tab); setSelectedPlan(id); };
  const chosen = unlimitedPlans.find(p => p.id === selectedPlan) || paygPlans.find(p => p.id === selectedPlan);
  const amount = selectedPlan === 'custom' ? Math.round(calculateCustomPrice(customCredits)) : chosen?.price;
  const STEPS = [
    ['1. Tell us your idea', 'Type it in simple words, speak it, or import many prompts at once.'],
    ['2. We test it on past data', 'Test one strategy, or up to 2,000 time based strategies in one run.'],
    ['3. See what would have happened', 'Check profit, loss, daily MTM chart and a detailed report.'],
  ];
  /* PRICE_GUIDE_V1: [title, one line, detail points] - opens on click */
  const FEATURES = [
    ['360 strategies in one click', 'One entry for every minute from 9:16 to 3:15.', [
      'Time Based basket, Bulk generate: entry from 9:16 to 3:15, every 1 minute. Keep the exit time after 3:15.',
      'Gap between entries: 1, 2, 3, 5, 10, 15 or 30 minutes.',
      'Same legs for every strategy. Try many stop loss and target values together, for example 25, 50, 75.',
      'A basket holds up to 2,000 strategies.',
    ]],
    ['Fast lane', 'The quickest way to test time based strategies.', [
      'Fixed entry time and exit time, intraday. No indicators.',
      'Sell and Buy legs, CE or PE.',
      'Strike: ATM / ITM / OTM, closest premium or premium range.',
      'Stop loss, target, trailing SL, SL to cost, lock and trail, re-entry, re-execute.',
      'Overall MTM stop loss and target in Rs, points or %.',
      'Press Time Based and choose from dropdowns. No typing needed.',
    ]],
    ['AI engine', 'For indicator and price rules. It takes a little longer.', [
      'Write the strategy in your own words. Always give the index, buy or sell, entry rule, exit time and period.',
      'Indicators: Supertrend, EMA, SMA, RSI, MACD, Bollinger Bands, ATR, Stochastic, ADX, VWAP.',
      'Price rules: previous candle green / red / doji, inside bar, breakout, repeat entry every few minutes.',
      'Combined premium stop loss, target and trailing.',
      'Spot stop loss and target, overall MTM, slippage, weekday and DTE filters.',
      'Example: Sensex, 1 lot. Sell ATM CE and PE at 9:20. Combined premium 15% stop loss and 20% target. Exit 15:15. Period 03-08-2026 to 07-08-2026.',
    ]],
    ['Change strike by time', 'One strike, target and stop loss till 12:00, another after 12:01.', [
      'AI engine only. The entry time of each trade decides which setting is used.',
      'Write it like this: Trades entered up to 12:00: stop loss 25%, target 50%. Trades entered from 12:01: stop loss 40%, target 85%.',
      'Then open the leg, find "Phases by entry time" and choose the strike for each time window.',
    ]],
    ['Bulk check', 'Run many written strategies together.', [
      'Paste text or upload .txt, .md, .csv, .json, .docx or .log. Keep a blank line between strategies.',
      'Fast lane: fixed time strategies. AI engine: indicators, candle rules, combined premium and repeat entries.',
      'With Fast mode on, each strategy shows which engine it uses.',
      'Filter and sort results, edit and re-test, download CSV, save to your Portfolio.',
    ]],
    ['Many indices together', 'Run NIFTY, SENSEX and others in one go.', [
      'Bulk check: each strategy can use a different index.',
      'Time Based bulk generate: Nifty and Sensex together.',
      'Nifty, Sensex, Bank Nifty, Fin Nifty, Midcap Nifty and Bankex are available.',
    ]],
    ['DTE filter', 'Test only the days to expiry you want and finish sooner.', [
      'Choose 0 to 4 DTE, with or without a weekday filter.',
      'In a Time Based basket, the DTE buttons also filter results you already have, without running again.',
    ]],
    ['Strategy library', 'Ready risk rules and entry strategies.', [
      'Choose Sensex or Nifty and the dates, then press "Use this strategy".',
      'Search by word, for example trail or spot.',
    ]],
    ['Tap and build', 'Make a strategy in three steps.', [
      '1. When to enter. 2. Time and lots. 3. Stop loss and target.',
      'Check the preview and press "Put in the box".',
    ]],
    ['Default templates', 'Ready strategies from the top bar.', [
      'Straddle, candle trend, combined premium, price action, range breakout and indicator examples.',
      'Load one, change what you need and run. They are examples, not advice.',
    ]],
    ['Portfolio report', 'Combine up to 2,000 strategies into one report.', [
      'Overview, insights, day-wise, calendar, monthly, breakdown and all trades.',
      'Simulator: try a portfolio stop loss or target on past results.',
      'Download the full report in Excel.',
    ]],
    ['Daily MTM report', 'See how profit moved inside each day.', [
      'Portfolio, Day MTM: highest, lowest, day drawdown, close, charges and net profit.',
      'Download as Excel from the Portfolio or from a single strategy report.',
      'A day marked (est.) has no minute data, so its line is an estimate from closed trades.',
    ]],
    ['Replay video', 'Watch the trading days again and download the video.', [
      'Replay one day, the whole period or your portfolio, with voice comments.',
      'Video shape 16:9, 9:16 or 1:1, quality up to 4K.',
    ]],
    ['AI diagnosis', 'Get the AI to look into your strategy results.', [
      'Full diagnosis, best days and DTE, drawdown and risk, monthly behaviour, or ask your own question.',
      'Answers in English, Tamil or Hindi. It is not investment advice.',
    ]],
  ];
  const DATA = [
    ['Nifty 50', 'Weekly', '1 Mar 2019', '1 Mar 2019'], ['Sensex', 'Weekly', '7 Aug 2023', '3 Sep 2024'],
    ['Bank Nifty', 'Monthly', '1 Nov 2018', '3 Jun 2020'], ['Fin Nifty', 'Monthly', '2 Dec 2024', '-'],
    ['Midcap Nifty', 'Monthly', '2 Dec 2024', '-'], ['Bankex', 'Monthly', '2 Dec 2024', '-'],
  ];
  /* PRICE_UI_V2: screen only. Prices, plans and payment code are above. */
  return (
    <PricingView {...{ onClose, selectedPlan, pick, customCredits, setCustomCredits, handlePayment, paygPlans, unlimitedPlans, DAYS, STEPS, FEATURES, DATA, amount, chosen,
      customPrice: Math.round(calculateCustomPrice(customCredits)) }} />
  );
};

const RS = '\u20B9';
const CSS = `
html,body{overflow:hidden !important}
.pp-in{opacity:0;transform:translateY(22px);transition:opacity .6s ease,transform .6s cubic-bezier(.2,.7,.2,1)}
.pp-in.on{opacity:1;transform:none}
.pp-title{background:linear-gradient(100deg,#0B1530 30%,#1677FF 50%,#16A879 70%,#0B1530 90%);background-size:250% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:ppShine 7s linear infinite}
@keyframes ppShine{from{background-position:100% 0}to{background-position:-150% 0}}
.pp-blob{position:absolute;border-radius:999px;filter:blur(60px);opacity:.28;animation:ppFloat 9s ease-in-out infinite alternate}
@keyframes ppFloat{to{transform:translate(30px,24px) scale(1.12)}}
.pp-line{stroke-dasharray:1;stroke-dashoffset:1;animation:ppDraw 2.6s ease-out .3s forwards}
@keyframes ppDraw{to{stroke-dashoffset:0}}
.pp-area{opacity:0;animation:ppFade 1s ease 1.8s forwards}
@keyframes ppFade{to{opacity:1}}
.pp-card{position:relative;transition:transform .25s ease,box-shadow .25s ease,border-color .25s ease}
.pp-card:hover{transform:translateY(-6px);box-shadow:0 18px 40px -18px rgba(22,119,255,.45);border-color:#1677FF}
.pp-pop{border:2px solid transparent !important;background:linear-gradient(#fff,#fff) padding-box,linear-gradient(120deg,#1677FF,#38BDF8,#16A879,#1677FF) border-box;background-size:100% 100%,300% 100%;animation:ppBorder 4s linear infinite}
@keyframes ppBorder{to{background-position:0 0,300% 0}}
.pp-sel{box-shadow:0 0 0 3px #1677FF,0 18px 40px -18px rgba(22,119,255,.55) !important}
.pp-cell{aspect-ratio:1;border-radius:2px;background:#E8EEF8;transition:transform .12s}
.pp-grid.on .pp-cell{animation:ppCell .35s ease forwards}
@keyframes ppCell{0%{transform:scale(.3)}70%{transform:scale(1.25)}100%{transform:scale(1);background:var(--c)}}
.pp-cell:hover{transform:scale(1.8);outline:2px solid #0B1530}
.pp-acc{display:grid;grid-template-rows:0fr;transition:grid-template-rows .35s ease}
.pp-acc.on{grid-template-rows:1fr}
.pp-acc>div{overflow:hidden;min-height:0}
.pp-cta:not(:disabled){animation:ppPulse 2s ease-out infinite}
@keyframes ppPulse{0%{box-shadow:0 0 0 0 rgba(22,119,255,.45)}80%,100%{box-shadow:0 0 0 12px rgba(22,119,255,0)}}
@media (prefers-reduced-motion:reduce){
  .pp-in{opacity:1;transform:none;transition:none}
  .pp-title,.pp-blob,.pp-pop,.pp-cta{animation:none !important}
  .pp-line{animation:none;stroke-dashoffset:0}.pp-area{animation:none;opacity:1}
  .pp-grid .pp-cell{animation:none !important;background:var(--c)}
}`;

// shows the block when it scrolls into view
function useSeen() {
  const ref = React.useRef(null);
  const [seen, setSeen] = useState(false);
  React.useEffect(() => {
    if (!ref.current) return undefined;
    if (!window.IntersectionObserver) { setSeen(true); return undefined; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.08 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return [ref, seen];
}

function Reveal({ children, delay = 0, className = '' }) {
  const [ref, seen] = useSeen();
  return <div ref={ref} className={'pp-in ' + (seen ? 'on ' : '') + className} style={{ transitionDelay: delay + 'ms' }}>{children}</div>;
}

const Head = ({ kicker, title, note }) => (
  <Reveal className="mt-20 mb-6 text-center">
    <div className="text-xs font-bold uppercase tracking-[0.2em] text-[#1677FF]">{kicker}</div>
    <h3 className="mt-2 text-2xl lg:text-3xl font-bold text-[#0B1530]">{title}</h3>
    {note ? <p className="mt-2 text-sm">{note}</p> : null}
  </Reveal>
);

const clock = (i) => { const m = 556 + i; const h = Math.floor(m / 60); return (h > 12 ? h - 12 : h) + ':' + String(m % 60).padStart(2, '0'); };

function MinuteGrid() {
  const [ref, seen] = useSeen();
  const [at, setAt] = useState(null);
  return (
    <div ref={ref} className="mt-20 rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-[#F3F8FF] p-5 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-5xl lg:text-6xl font-bold text-[#0B1530]">360</div>
          <div className="text-sm font-semibold text-[#0B1530]">entry times. One square for every minute, 9:16 to 3:15.</div>
          <div className="text-sm">Add them all with Bulk generate in Time Based.</div>
        </div>
        <div className="rounded-full bg-[#0B1530] px-4 py-2 text-sm font-bold text-white tabular-nums">{at === null ? 'Point at a square' : 'Entry ' + clock(at)}</div>
      </div>
      <div className={'pp-grid mt-6 grid gap-[3px] ' + (seen ? 'on' : '')} style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(11px,1fr))' }} onMouseLeave={() => setAt(null)}>
        {Array.from({ length: 360 }, (_, i) => (
          <span key={i} className="pp-cell" title={clock(i)} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)}
            style={{ '--c': 'hsl(' + Math.round(215 - (i / 359) * 55) + ' 80% ' + (i % 7 === 0 ? 40 : 55) + '%)', animationDelay: i * 4 + 'ms' }} />
        ))}
      </div>
    </div>
  );
}

const GROUPS = {
  'Reports': ['Portfolio report', 'Daily MTM report', 'Replay video', 'AI diagnosis'],
  'Ready made': ['Strategy library', 'Tap and build', 'Default templates'],
};
const groupOf = (t) => Object.keys(GROUPS).find((g) => GROUPS[g].includes(t)) || 'Testing';

function Features({ list }) {
  const [group, setGroup] = useState('All');
  const [open, setOpen] = useState(null);
  const shown = list.filter(([t]) => group === 'All' || groupOf(t) === group);
  return (
    <>
      <div className="mb-5 flex flex-wrap justify-center gap-2">
        {['All', 'Testing', 'Reports', 'Ready made'].map((g) => (
          <button key={g} type="button" onClick={() => { setGroup(g); setOpen(null); }}
            className={'cursor-pointer rounded-full border px-4 py-2 text-sm font-semibold transition-colors ' + (group === g ? 'border-[#0B1530] bg-[#0B1530] text-white' : 'border-slate-200 bg-white text-[#0B1530] hover:border-[#1677FF]')}>{g}</button>
        ))}
      </div>
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map(([t, d, points], i) => {
          const on = open === t;
          return (
            <Reveal key={t} delay={(i % 3) * 80}>
              <div className={'rounded-2xl border bg-white transition-all ' + (on ? 'border-[#1677FF] shadow-[0_16px_36px_-20px_rgba(22,119,255,0.6)]' : 'border-slate-200 hover:border-[#1677FF]')}>
                <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : t)} className="flex w-full cursor-pointer items-center gap-4 p-4 text-left">
                  <span className={'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold transition-colors ' + (on ? 'bg-[#1677FF] text-white' : 'bg-[#F3F8FF] text-[#1677FF]')}>{String(list.findIndex((x) => x[0] === t) + 1).padStart(2, '0')}</span>
                  <span className="flex-1"><span className="block font-bold text-[#0B1530]">{t}</span><span className="block text-sm mt-0.5">{d}</span></span>
                  <span className={'text-2xl leading-none text-[#1677FF] transition-transform duration-300 ' + (on ? 'rotate-45' : '')}>+</span>
                </button>
                <div className={'pp-acc ' + (on ? 'on' : '')} aria-hidden={!on}>
                  <div>
                    <ul className="space-y-2 border-t border-slate-100 p-4 text-sm">
                      {(points || []).map((x) => <li key={x} className="flex gap-2"><span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#16A879]" /><span>{x}</span></li>)}
                    </ul>
                  </div>
                </div>
              </div>
            </Reveal>
          );
        })}
      </div>
    </>
  );
}

const CURVE = 'M0,150 C40,140 60,120 90,126 S140,150 170,128 S215,80 250,92 S300,118 335,86 S390,40 420,58 S470,82 500,54 S560,22 600,26';

function PricingView({ onClose, selectedPlan, pick, customCredits, setCustomCredits, handlePayment, paygPlans, unlimitedPlans, DAYS, STEPS, FEATURES, DATA, amount, chosen, customPrice }) {
  const [progress, setProgress] = useState(0);
  const onScroll = (e) => { const el = e.currentTarget; setProgress(el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)); };
  const label = selectedPlan === 'custom' ? customCredits + ' strategies' : chosen ? (chosen.name ? chosen.name + ' unlimited' : chosen.credits + ' strategies') : '';

  return (
    <div onScroll={onScroll} className="fixed inset-0 z-[9999] bg-white overflow-y-auto overflow-x-hidden text-left text-slate-600">
      <style>{CSS}</style>
      <div className="sticky top-0 z-10 bg-white/90 backdrop-blur border-b border-slate-200">
        <div className="px-4 lg:px-12 py-3 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <img src="/image/logo.png" alt="AlgoSay logo" className="w-10 h-10 rounded-[10px]" />
            <span className="text-xl font-bold text-[#0B1530]">Algo<span className="text-[#16A879]">Say</span></span>
          </div>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-[#0B1530] border border-slate-300 rounded-lg px-4 py-2 cursor-pointer hover:bg-slate-50">Close</button>
        </div>
        <div className="h-[3px] origin-left bg-gradient-to-r from-[#1677FF] to-[#16A879]" style={{ transform: 'scaleX(' + progress + ')' }} />
      </div>

      <div className="mx-auto w-full max-w-6xl px-4 lg:px-8 pb-32">
        <div className="relative pt-14 text-center">
          <div className="pp-blob left-0 top-6 h-56 w-56 bg-[#1677FF]" />
          <div className="pp-blob right-0 top-24 h-56 w-56 bg-[#16A879]" />
          <div className="relative">
            <h2 className="pp-title mx-auto max-w-4xl pb-2 text-4xl lg:text-6xl font-bold leading-tight">Test your strategy before you risk your money</h2>
            <p className="text-base lg:text-xl mt-4">Just say what you want to trade. No coding needed.</p>
            <a href="#pp-plans" onClick={(e) => { e.preventDefault(); document.getElementById('pp-plans').scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
              className="mt-7 inline-block rounded-full bg-[#0B1530] px-7 py-3 text-sm font-bold text-white transition-transform hover:scale-105">See plans</a>
            <div className="mx-auto mt-10 max-w-3xl rounded-3xl border border-slate-200 bg-white/80 p-4 shadow-[0_30px_70px_-35px_rgba(11,21,48,0.35)] backdrop-blur">
              <svg viewBox="0 0 600 180" className="w-full" role="img" aria-label="Illustration of a profit and loss curve">
                <defs><linearGradient id="ppFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#16A879" stopOpacity="0.28" /><stop offset="1" stopColor="#16A879" stopOpacity="0" /></linearGradient></defs>
                {[45, 90, 135].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} stroke="#E8EEF8" />)}
                <path className="pp-area" d={CURVE + ' L600,180 L0,180 Z'} fill="url(#ppFill)" />
                <path className="pp-line" pathLength="1" d={CURVE} fill="none" stroke="#1677FF" strokeWidth="3" strokeLinecap="round" />
              </svg>
              <div className="text-right text-[11px] text-slate-400">Illustration only, not a real result</div>
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3 mt-14">
          {STEPS.map(([t, d], i) => (
            <Reveal key={t} delay={i * 140}>
              <div className="pp-card h-full rounded-2xl border border-slate-200 bg-white p-6">
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-[#1677FF] to-[#16A879] text-lg font-bold text-white">{i + 1}</div>
                <h4 className="font-bold text-[#0B1530] mb-2">{t.replace(/^\d\.\s*/, '')}</h4>
                <p className="text-sm">{d}</p>
              </div>
            </Reveal>
          ))}
        </div>

        <MinuteGrid />

        <div id="pp-plans" className="scroll-mt-16"><Head kicker="Plans" title="Unlimited plans" /></div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {unlimitedPlans.map((p, i) => (
            <Reveal key={p.id} delay={i * 90}>
              <button type="button" aria-pressed={selectedPlan === p.id} onClick={() => pick('unlimited', p.id)}
                className={'pp-card w-full cursor-pointer rounded-2xl border border-slate-200 bg-white p-6 text-left ' + (p.highlight ? 'pp-pop ' : '') + (selectedPlan === p.id ? 'pp-sel' : '')}>
                {p.highlight && <span className="absolute -top-3 left-5 rounded-full bg-[#16A879] px-3 py-1 text-[11px] font-bold text-white">Most popular</span>}
                <div className="text-sm font-bold text-[#0B1530]">{p.name}</div>
                <div className="text-4xl font-bold text-[#0B1530] mt-3">{RS}{p.price}</div>
                <div className="text-sm mt-1">Valid for {DAYS[p.id]} days</div>
                <div className="mt-4 rounded-lg bg-[#F3F8FF] px-3 py-2 text-xs font-semibold text-[#1677FF]">About {RS}{Math.round(p.price / DAYS[p.id])} a day</div>
              </button>
            </Reveal>
          ))}
        </div>
        <p className="text-sm mt-4 text-center">Every day you get 2,000 Fast lane strategies and 50 AI engine strategies. A new purchase replaces your current plan.</p>

        <Head kicker="Credits" title="Pay as you go" note="Buy only what you need. 1 credit is used for each strategy that runs successfully." />
        <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
          {paygPlans.map((p, i) => (
            <Reveal key={p.id} delay={i * 80}>
              <button type="button" aria-pressed={selectedPlan === p.id} onClick={() => pick('payg', p.id)}
                className={'pp-card w-full cursor-pointer rounded-2xl border border-slate-200 bg-white p-5 text-left ' + (selectedPlan === p.id ? 'pp-sel' : '')}>
                <div className="text-3xl font-bold text-[#0B1530]">{RS}{p.price}</div>
                <div className="text-sm font-semibold text-[#0B1530]">{p.credits} strategies</div>
                <div className="text-xs mt-1">{RS}{(p.price / p.credits).toFixed(2)} each</div>
              </button>
            </Reveal>
          ))}
        </div>
        <Reveal className="mt-5">
          <label className={'block rounded-2xl border bg-[#F3F8FF] p-5 ' + (selectedPlan === 'custom' ? 'border-[#1677FF]' : 'border-transparent')}>
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[#0B1530]">Choose your own</span>
              <span className="text-lg font-bold text-[#0B1530] tabular-nums">{customCredits} strategies for {RS}{customPrice}</span>
            </span>
            <input type="range" min="50" max="1000" step="10" value={customCredits} onChange={(e) => { setCustomCredits(Number(e.target.value)); pick('payg', 'custom'); }} className="w-full accent-[#1677FF] mt-3 cursor-pointer" />
          </label>
        </Reveal>

        <Head kicker="Features" title="What you get" note="Click a card to see the details." />
        <Features list={FEATURES} />

        <Head kicker="History" title="Data available" />
        <Reveal>
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-sm">
              <thead><tr className="bg-[#0B1530] text-white">{['Index', 'Expiry', 'Current expiry from', 'Next expiry from'].map((h) => <th key={h} className="p-4 text-left">{h}</th>)}</tr></thead>
              <tbody>{DATA.map((r) => <tr key={r[0]} className="border-t border-slate-200 transition-colors hover:bg-[#F3F8FF]">{r.map((c, i) => <td key={i} className={'p-4 ' + (i ? '' : 'font-bold text-[#0B1530]')}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <p className="text-sm mt-3">New data is added daily. Next week and next month expiry run on the AI engine.</p>
        </Reveal>

        <Reveal className="mt-16 rounded-2xl border border-amber-200 bg-amber-50 p-6">
          <h3 className="mb-3 text-lg font-bold text-[#0B1530]">Before you buy</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm">
            <li><b className="text-[#0B1530]">Payments are non-refundable and non-transferable.</b> Try your free signup credits first. The Refund Policy lists the few exceptions.</li>
            <li>Pay by UPI, card or net banking through Razorpay.</li>
            <li>Plans usually activate instantly. Occasionally it takes 15 to 20 minutes.</li>
            <li>Backtest results are past simulations, not a promise of profit or investment advice.</li>
          </ul>
        </Reveal>
      </div>

      <div className="fixed bottom-0 inset-x-0 z-10 border-t border-slate-200 bg-white/90 backdrop-blur px-4 lg:px-12 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <span className="text-sm">{selectedPlan ? <>{label}<b className="block text-2xl text-[#0B1530]">{RS}{amount}</b></> : 'Choose a plan'}</span>
          <button type="button" onClick={handlePayment} disabled={!PAYMENTS_ENABLED || !selectedPlan} className="pp-cta px-7 py-3 rounded-full font-bold bg-[#1677FF] text-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">{PAYMENTS_ENABLED ? 'Proceed to payment' : 'Coming soon'}</button>
        </div>
      </div>
    </div>
  );
}

export default PricingModal;
