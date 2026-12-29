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
  const [customCredits, setCustomCredits] = useState(10);

  // Pay-As-You-Go Pricing Logic
  const paygPlans = [
    { id: 'p1', credits: 10, price: 49, tag: 'Starter' },
    { id: 'p2', credits: 25, price: 99, tag: 'Value' },
    { id: 'p3', credits: 50, price: 179, tag: 'Popular', highlight: true },
    { id: 'p4', credits: 100, price: 299, tag: 'Pro' },
  ];

  // Unlimited Plans (No AI Tokens)
  const unlimitedPlans = [
    { id: 'u1', name: 'Weekly', desc: 'Unlimited Backtests for 7 days', price: 599 },
    { id: 'u2', name: 'Monthly', desc: 'Unlimited Backtests for 30 days', price: 1599 },
    { id: 'u3', name: 'Quarterly', desc: 'Unlimited Backtests for 90 days', price: 3999, highlight: true, tag: 'Most popular' },
    { id: 'u4', name: 'Half-Yearly', desc: 'Unlimited Backtests for 180 days', price: 7499 },
  ];

  // Calculate dynamic custom price
  const calculateCustomPrice = (credits) => {
    if (credits < 25) return credits * 4.90;
    if (credits < 50) return credits * 4.00;
    if (credits < 100) return credits * 3.60;
    return credits * 3.00;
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

  /* PRICING_PAGE_V2 */
  const DAYS = { u1: 7, u2: 30, u3: 90, u4: 180 };
  const perWeek = (p) => Math.round(p.price / DAYS[p.id] * 7);
  const save = (p) => Math.round((1 - (p.price / DAYS[p.id]) / (599 / 7)) * 100);
  const pick = (tab, id) => { setActiveTab(tab); setSelectedPlan(id); };
  // DATA_DATES_V1: [index, expiry type, current expiry from, next expiry from]
  const DATA = [
    ['Nifty 50', 'Weekly', '1 Mar 2019', '1 Mar 2019'],
    ['Sensex', 'Weekly', '7 Aug 2023', '3 Sep 2024'],
    ['Bank Nifty', 'Monthly', '1 Nov 2018', '3 Jun 2020'],
    ['Fin Nifty', 'Monthly', '2 Dec 2024', ''],
    ['Midcap Nifty', 'Monthly', '2 Dec 2024', ''],
    ['Bankex', 'Monthly', '2 Dec 2024', ''],
  ];
  const TYPES = [
    ['Time based (Fast lane)', 'Straddle, strangle, iron condor, iron fly, spreads, up to 50 legs'],
    ['Strike selection (Fast lane)', 'ATM, OTM, ITM, % of spot, straddle width, premium closest, premium range'],
    ['Leg risk (Fast lane)', 'SL and target in %, points or rupees, trailing, SL to cost, lock and trail, re-entry, re-execute'],
    ['Day risk (Fast lane)', 'Overall MTM stop loss and target'],
    ['Indicators (AI engine)', 'Supertrend, MACD, EMA crossover, RSI'],
    ['Price action (AI engine)', 'Candle colour, inside bar, doji, first hour range'],
    ['Combined and spot rules (AI engine)', 'Combined premium SL and target, spot stop and target'],
  ];
  const H = ({ children }) => <h3 className="text-xl font-bold text-[#0F1B2D] mt-12 mb-4">{children}</h3>;
  const btn = (on) => `w-full mt-4 py-2.5 rounded-lg text-sm font-semibold border cursor-pointer ${on ? 'bg-[#157550] border-[#157550] text-white' : 'border-[#0F1B2D] text-[#0F1B2D] hover:bg-slate-100'}`;
  const chosen = unlimitedPlans.find(p => p.id === selectedPlan) || paygPlans.find(p => p.id === selectedPlan);
  const amount = selectedPlan === 'custom' ? Math.round(calculateCustomPrice(customCredits)) : chosen?.price;

  return (
    <div className="fixed inset-0 z-[9999] bg-white overflow-y-auto text-left">
      <div className="sticky top-0 z-10 bg-[#0F1B2D] text-white px-5 py-3 flex justify-between items-center">
        <span className="font-semibold">AlgoSay plans</span>
        <button onClick={onClose} className="text-sm border border-white/30 rounded-md px-3 py-1.5 cursor-pointer">Close</button>
      </div>

      <div className="max-w-5xl mx-auto px-5 pt-10 pb-32">
        <h2 className="text-3xl sm:text-4xl font-bold text-[#0F1B2D] max-w-2xl leading-tight">Describe your strategy in words. We backtest it.</h2>
        <p className="text-slate-600 mt-3 max-w-2xl">Time based setups run in the Fast lane. Indicator and price action setups run on the AI engine.</p>

        <H>Unlimited plans</H>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {unlimitedPlans.map(p => (
            <div key={p.id} className={`rounded-xl border-2 p-4 ${selectedPlan === p.id ? 'border-[#157550] bg-emerald-50' : p.highlight ? 'border-[#0F1B2D]' : 'border-slate-200'}`}>
              <div className="flex justify-between text-sm font-semibold text-[#0F1B2D]"><span>{p.name}</span>{p.highlight && <span className="text-[#157550]">Most popular</span>}</div>
              <div className="text-3xl font-bold text-[#0F1B2D] mt-3">&#8377;{p.price}</div>
              <div className="text-xs text-slate-500">{DAYS[p.id]} days, about &#8377;{perWeek(p)} a week</div>
              <div className="text-xs font-semibold text-[#157550] h-4 mt-1">{save(p) > 0 ? `Save ${save(p)}% vs weekly` : ''}</div>
              <button onClick={() => pick('unlimited', p.id)} className={btn(selectedPlan === p.id)}>{selectedPlan === p.id ? 'Selected' : `Choose ${p.name}`}</button>
            </div>
          ))}
        </div>
        <p className="text-sm text-slate-700 mt-3">Every plan: <b>2,000 Fast lane strategies a day</b> and <b>50 AI engine strategies a day</b>. A new purchase starts today and replaces your current plan.</p>

        <H>Pay as you go</H>
        <p className="text-sm text-slate-600 mb-3">1 credit for each strategy that runs successfully. A failed run is free. Running it again uses a new credit.</p>
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
          {paygPlans.map(p => (
            <button key={p.id} onClick={() => pick('payg', p.id)} className={`rounded-xl border-2 p-3 text-left cursor-pointer ${selectedPlan === p.id ? 'border-[#157550] bg-emerald-50' : 'border-slate-200'}`}>
              <div className="font-bold text-[#0F1B2D]">&#8377;{p.price}</div>
              <div className="text-xs text-slate-500">{p.credits} strategies, &#8377;{(p.price / p.credits).toFixed(2)} each</div>
            </button>
          ))}
        </div>
        <label className="block mt-4 text-sm text-slate-700">Custom: <b>{customCredits} credits for &#8377;{Math.round(calculateCustomPrice(customCredits))}</b>
          <input type="range" min="10" max="1000" step="10" value={customCredits} onChange={(e) => { setCustomCredits(Number(e.target.value)); pick('payg', 'custom'); }} className="w-full accent-[#157550] mt-2" />
        </label>

        <H>What you can test</H>
        <div className="border-t border-slate-200">
          {TYPES.map(([k, v]) => (
            <div key={k} className="grid sm:grid-cols-[260px_1fr] gap-1 py-3 border-b border-slate-200 text-sm"><b className="text-[#0F1B2D]">{k}</b><span className="text-slate-600">{v}</span></div>
          ))}
        </div>

        <H>Data</H>
        <p className="text-sm text-slate-600 mb-3">New data is added daily. Next week and next month expiry run on the AI engine, not the Fast lane.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {DATA.map(([n, e, from, next]) => (
            <div key={n} className="rounded-lg bg-slate-100 p-3">
              <div className="font-semibold text-[#0F1B2D]">{n}</div>
              <div className="text-sm text-slate-600 mt-1">{e} expiry from {from}</div>
              {next && <div className="text-sm text-slate-600">Next {e === 'Weekly' ? 'week' : 'month'} expiry from {next}</div>}
            </div>
          ))}
        </div>

        <H>Have a complicated strategy?</H>
        <p className="text-sm text-slate-600 max-w-2xl">If the engine cannot read it or the result looks wrong, send us the strategy text and we will check it.</p>
        <p className="text-xs text-slate-500 mt-8">Backtest results are past simulations, not a promise of profit or investment advice. Please read the Refund Policy before paying.</p>
      </div>

      <div className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 p-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <span className="text-sm text-slate-600">{selectedPlan ? <>Selected: <b>&#8377;{amount}</b></> : 'Choose a plan above'}</span>
          <button onClick={handlePayment} disabled={!PAYMENTS_ENABLED || !selectedPlan} className="px-6 py-3 rounded-lg text-sm font-semibold bg-[#0F1B2D] text-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">{PAYMENTS_ENABLED ? 'Proceed to payment' : 'Coming soon'}</button>
        </div>
      </div>
    </div>
  );
};

export default PricingModal;
