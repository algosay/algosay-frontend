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
  const FEATURES = [
    ['360 strategies in one click', 'One entry for every minute from 9:16 to 3:15.'],
    ['Fast lane', 'The quickest way to test time based strategies.'],
    ['AI engine', 'For indicator and price rules. It takes a little longer.'],
    ['Change strike by time', 'One strike, target and stop loss till 12:00, another after 12:01.'],
    ['Many indices together', 'Run NIFTY, SENSEX and others in one go.'],
    ['DTE filter', 'Test only the days to expiry you want and finish sooner.'],
    ['Portfolio report', 'Combine up to 2,000 strategies into one report.'],
    ['Replay video', 'Watch the trading days again and download the video.'],
    ['AI diagnosis', 'Get the AI to look into your strategy results.'],
  ];
  const DATA = [
    ['Nifty 50', 'Weekly', '1 Mar 2019', '1 Mar 2019'], ['Sensex', 'Weekly', '7 Aug 2023', '3 Sep 2024'],
    ['Bank Nifty', 'Monthly', '1 Nov 2018', '3 Jun 2020'], ['Fin Nifty', 'Monthly', '2 Dec 2024', '-'],
    ['Midcap Nifty', 'Monthly', '2 Dec 2024', '-'], ['Bankex', 'Monthly', '2 Dec 2024', '-'],
  ];
  const H = ({ children }) => <h3 className="text-2xl font-bold text-[#0B1530] mt-16 mb-5">{children}</h3>;
  const box = (on) => `rounded-xl border p-5 text-left cursor-pointer bg-white transition-colors ${on ? 'border-[#1677FF] ring-2 ring-[#1677FF]' : 'border-slate-200 hover:border-[#1677FF]'}`;

  return (
    <div className="fixed inset-0 z-[9999] bg-white overflow-y-auto text-left text-slate-600">
      {/* stops the page behind from showing a second scrollbar */}
      <style>{'html,body{overflow:hidden !important}'}</style>
      <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 lg:px-12 py-3 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <img src="/image/logo.png" alt="AlgoSay logo" className="w-10 h-10 rounded-[10px]" />
          <span className="text-xl font-bold text-[#0B1530]">Algo<span className="text-[#16A879]">Say</span></span>
        </div>
        <button onClick={onClose} className="text-sm font-semibold text-[#0B1530] border border-slate-300 rounded-lg px-4 py-2 cursor-pointer">Close</button>
      </div>

      <div className="w-full px-4 lg:px-12 pb-32">
        <div className="pt-12 text-center">
          <h2 className="text-3xl lg:text-5xl font-bold text-[#0B1530] leading-tight">Test your strategy before you risk your money</h2>
          <p className="text-base lg:text-lg mt-4">Just say what you want to trade. No coding needed.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3 mt-10">
          {STEPS.map(([t, d]) => (
            <div key={t} className="rounded-xl bg-[#F3F8FF] p-6"><h4 className="font-bold text-[#0B1530] mb-2">{t}</h4><p className="text-sm">{d}</p></div>
          ))}
        </div>

        <H>Unlimited plans</H>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {unlimitedPlans.map(p => (
            <button key={p.id} onClick={() => pick('unlimited', p.id)} className={box(selectedPlan === p.id)}>
              <div className="flex justify-between text-sm font-bold text-[#0B1530]"><span>{p.name}</span>{p.highlight && <span className="text-[#16A879]">Most popular</span>}</div>
              <div className="text-4xl font-bold text-[#0B1530] mt-3">&#8377;{p.price}</div>
              <div className="text-sm mt-1">Valid for {DAYS[p.id]} days</div>
            </button>
          ))}
        </div>
        <p className="text-sm mt-3">Every day you get 2,000 Fast lane strategies and 50 AI engine strategies. A new purchase replaces your current plan.</p>

        <H>Pay as you go</H>
        <p className="text-sm -mt-3 mb-4">Buy only what you need. 1 credit is used for each strategy that runs successfully.</p>
        <div className="grid gap-4 grid-cols-2 xl:grid-cols-4">
          {paygPlans.map(p => (
            <button key={p.id} onClick={() => pick('payg', p.id)} className={box(selectedPlan === p.id)}>
              <div className="text-2xl font-bold text-[#0B1530]">&#8377;{p.price}</div>
              <div className="text-sm">{p.credits} strategies</div>
            </button>
          ))}
        </div>
        <label className="block mt-5 text-sm">Choose your own: <b className="text-[#0B1530]">{customCredits} strategies for &#8377;{Math.round(calculateCustomPrice(customCredits))}</b>
          <input type="range" min="10" max="1000" step="10" value={customCredits} onChange={(e) => { setCustomCredits(Number(e.target.value)); pick('payg', 'custom'); }} className="w-full accent-[#1677FF] mt-2" />
        </label>

        <H>What you get</H>
        <div className="grid gap-x-10 md:grid-cols-2 xl:grid-cols-3">
          {FEATURES.map(([t, d]) => (
            <div key={t} className="py-4 border-t border-slate-200"><h4 className="font-bold text-[#0B1530]">{t}</h4><p className="text-sm mt-1">{d}</p></div>
          ))}
        </div>

        <H>Data available</H>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="bg-[#F3F8FF] text-[#0B1530]">{['Index', 'Expiry', 'Current expiry from', 'Next expiry from'].map(h => <th key={h} className="p-3 text-left">{h}</th>)}</tr></thead>
            <tbody>{DATA.map(r => <tr key={r[0]} className="border-b border-slate-200">{r.map((c, i) => <td key={i} className="p-3">{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <p className="text-sm mt-3">New data is added daily. Next week and next month expiry run on the AI engine.</p>

        <H>Before you buy</H>
        <ul className="list-disc pl-5 space-y-2 text-sm">
          <li><b className="text-[#0B1530]">Payments are non-refundable and non-transferable.</b> Try your free signup credits first. The Refund Policy lists the few exceptions.</li>
          <li>Pay by UPI, card or net banking through Razorpay.</li>
          <li>Plans usually activate instantly. Occasionally it takes 15 to 20 minutes.</li>
          <li>Backtest results are past simulations, not a promise of profit or investment advice.</li>
        </ul>
      </div>

      <div className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 px-4 lg:px-12 py-3 flex items-center justify-between gap-3">
        <span className="text-sm">{selectedPlan ? <>Selected: <b className="text-[#0B1530]">&#8377;{amount}</b></> : 'Choose a plan'}</span>
        <button onClick={handlePayment} disabled={!PAYMENTS_ENABLED || !selectedPlan} className="px-7 py-3 rounded-lg font-bold bg-[#1677FF] text-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">{PAYMENTS_ENABLED ? 'Proceed to payment' : 'Coming soon'}</button>
      </div>
    </div>
  );
};

export default PricingModal;
