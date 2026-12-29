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

  /* PRICING_PAGE_V3 NO_UNIT_PRICE_V1 */
  const DAYS = { u1: 7, u2: 30, u3: 90, u4: 180 };
  const TINT = ['#00E5FF', '#9D4EDD', '#FFD700', '#34D399'];
  const pick = (tab, id) => { setActiveTab(tab); setSelectedPlan(id); };
  const chosen = unlimitedPlans.find(p => p.id === selectedPlan) || paygPlans.find(p => p.id === selectedPlan);
  const amount = selectedPlan === 'custom' ? Math.round(calculateCustomPrice(customCredits)) : chosen?.price;
  const FLOW = [
    ['Say it or paste it', '#00E5FF', ['Type your strategy in plain words', 'Or speak it with voice input', 'Or import ready prompts in bulk']],
    ['Create in one click', '#FFD700', ['Time based: every minute from 9:16 to 3:15 makes 360 strategies', 'Up to 2,000 strategies in one Fast lane run', 'NIFTY, SENSEX and other indices together in one run']],
    ['Run', '#34D399', ['Fast lane: time based strategies, the quickest route', 'AI engine: indicator and price action rules, takes longer', 'Filter by DTE to test fewer days and finish sooner']],
    ['Study the result', '#9D4EDD', ['Turn up to 2,000 strategies into one portfolio report', 'Daily MTM chart and detailed report', 'Replay video you can download', 'AI diagnosis of the strategy']],
  ];
  const DATA = [
    ['Nifty 50', 'Weekly', '1 Mar 2019', '1 Mar 2019'], ['Sensex', 'Weekly', '7 Aug 2023', '3 Sep 2024'],
    ['Bank Nifty', 'Monthly', '1 Nov 2018', '3 Jun 2020'], ['Fin Nifty', 'Monthly', '2 Dec 2024', ''],
    ['Midcap Nifty', 'Monthly', '2 Dec 2024', ''], ['Bankex', 'Monthly', '2 Dec 2024', ''],
  ];
  const H = ({ children }) => <h3 className="text-2xl font-black text-white mt-14 mb-5">{children}</h3>;
  const card = (c, on) => ({ borderColor: on ? c : c + '55', background: `linear-gradient(160deg, ${c}${on ? '40' : '1a'}, #0A0C14 70%)` });

  return (
    <div className="fixed inset-0 z-[9999] overflow-y-auto text-left text-slate-300 bg-[#04060F]">
      <div className="sticky top-0 z-10 bg-[#04060F]/95 border-b border-white/10 px-4 lg:px-10 py-3 flex justify-between items-center">
        <span className="font-black text-lg text-[#FFD700]">AlgoSay</span>
        <button onClick={onClose} className="text-sm text-white border border-white/30 rounded-md px-3 py-1.5 cursor-pointer">Close</button>
      </div>

      <div className="w-full px-4 lg:px-10 pt-10 pb-32">
        <h2 className="text-4xl lg:text-6xl font-black text-white leading-tight">Say your strategy.<br /><span className="text-[#FFD700]">See years of trades.</span></h2>
        <div className="mt-8" aria-hidden="true">
          <div className="h-10 rounded" style={{ background: 'repeating-linear-gradient(90deg,#00E5FF 0 2px,transparent 2px 9px)' }} />
          <div className="flex justify-between text-sm mt-2"><span>9:16</span><b className="text-[#00E5FF]">360 entry times, one click</b><span>3:15</span></div>
        </div>

        <H>Unlimited plans</H>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {unlimitedPlans.map((p, i) => (
            <button key={p.id} onClick={() => pick('unlimited', p.id)} className="border-2 rounded-2xl p-6 text-left cursor-pointer" style={card(TINT[i], selectedPlan === p.id)}>
              <div className="flex justify-between font-bold text-white"><span>{p.name}</span><span style={{ color: TINT[i] }}>{selectedPlan === p.id ? 'Selected' : p.highlight ? 'Most popular' : ''}</span></div>
              <div className="text-4xl font-black mt-4" style={{ color: TINT[i] }}>&#8377;{p.price}</div>
              <div className="text-sm mt-1">{DAYS[p.id]} days, about &#8377;{Math.round(p.price / DAYS[p.id])} a day</div>
            </button>
          ))}
        </div>
        <p className="text-sm mt-3">Each day: <b className="text-white">2,000 Fast lane</b> and <b className="text-white">50 AI engine</b> strategies. A new purchase replaces your current plan.</p>

        <H>Pay as you go</H>
        <div className="grid gap-4 grid-cols-2 xl:grid-cols-4">
          {paygPlans.map((p, i) => (
            <button key={p.id} onClick={() => pick('payg', p.id)} className="border-2 rounded-2xl p-5 text-left cursor-pointer" style={card(TINT[i], selectedPlan === p.id)}>
              <div className="text-3xl font-black" style={{ color: TINT[i] }}>&#8377;{p.price}</div>
              <div className="text-white font-bold mt-2">{p.credits} strategies</div>
            </button>
          ))}
        </div>
        <label className="block mt-5">Custom: <b className="text-white">{customCredits} strategies for &#8377;{Math.round(calculateCustomPrice(customCredits))}</b>
          <input type="range" min="10" max="1000" step="10" value={customCredits} onChange={(e) => { setCustomCredits(Number(e.target.value)); pick('payg', 'custom'); }} className="w-full accent-[#FFD700] mt-2" />
        </label>

        <H>How AlgoSay works</H>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {FLOW.map(([t, c, items]) => (
            <div key={t} className="rounded-2xl p-5 border-t-4 bg-white/5" style={{ borderColor: c }}>
              <h4 className="font-bold text-lg mb-3" style={{ color: c }}>{t}</h4>
              {items.map(x => <p key={x} className="text-sm py-2 border-b border-white/10">{x}</p>)}
            </div>
          ))}
        </div>
        <p className="mt-4 rounded-xl p-4 bg-[#9D4EDD]/15 text-sm"><b className="text-white">Change the plan during the day:</b> ask the AI engine for one strike, target and stop loss from 9:16 to 12:00, and a different strike after 12:01.</p>

        <H>Data, added daily</H>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {DATA.map(([n, e, from, next], i) => (
            <div key={n} className="rounded-xl p-4 border" style={{ borderColor: TINT[i % 4] + '66' }}>
              <div className="font-bold text-white">{n}</div>
              <div className="text-sm mt-1">{e} from {from}</div>
              {next && <div className="text-sm">Next {e === 'Weekly' ? 'week' : 'month'} from {next}</div>}
            </div>
          ))}
        </div>
        <p className="text-sm mt-3">Next week and next month expiry run on the AI engine.</p>

        <div className="mt-14 rounded-2xl border border-[#FFD700]/50 bg-[#FFD700]/10 p-6">
          <h3 className="text-xl font-black text-[#FFD700] mb-3">Before you buy</h3>
          <ul className="list-disc pl-5 space-y-2 text-sm">
            <li><b className="text-white">Payments are non-refundable and non-transferable.</b> Try your free signup credits first. The Refund Policy lists the few exceptions, such as a duplicate payment.</li>
            <li>Pay by UPI, card or net banking through Razorpay.</li>
            <li>Plans usually activate instantly. Occasionally it takes 15 to 20 minutes.</li>
            <li>Backtest results are past simulations, not a promise of profit or investment advice.</li>
          </ul>
        </div>
      </div>

      <div className="fixed bottom-0 inset-x-0 bg-[#0A0C14] border-t border-white/10 px-4 lg:px-10 py-3 flex items-center justify-between gap-3">
        <span>{selectedPlan ? <>Selected: <b className="text-white">&#8377;{amount}</b></> : 'Choose a plan'}</span>
        <button onClick={handlePayment} disabled={!PAYMENTS_ENABLED || !selectedPlan} className="px-7 py-3 rounded-lg font-black bg-[#FFD700] text-black disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">{PAYMENTS_ENABLED ? 'Proceed to payment' : 'Coming soon'}</button>
      </div>
    </div>
  );
};

export default PricingModal;
