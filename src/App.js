import { useRef as __dockUseRef, useEffect as __dockUseEffect } from 'react'; // PATCH_DOCK_V1
import React, { useState } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import Header from './components/Header';
import AIParseSection from './components/AIParseSection';
import TimeBasedPanel from './components/TimeBasedPanel'; // TIMEBASED_TAB_V1
import StrategyConfig from './components/StrategyConfig';
import BulkStrategyRunner from './components/BulkStrategyRunner';
import ResultsDashboard from './components/ResultsDashboard';
import MyStrategiesModal from './MyStrategiesModal';
import PortfolioView from './components/PortfolioView';
import DayReplayView from './components/DayReplayView';
import DataAvailability from './components/DataAvailability'; // DATA_AVAIL_V1
import PricingModal from './components/PricingModal'; 
import UserProfile from './components/UserProfile'; 
import Login from './Login';
import TopNavBar from './components/TopNavBar';
import { useAppLogic } from './useAppLogic'; 

// 🌟 NEW: Wealth Engine Components
import WealthConfigView from './components/WealthConfigView';
import WealthResultsDashboard from './components/WealthResultsDashboard';

// 🌟 Import Company Pages (Footer public pages kulla handle panalam)
import AboutUs from './components/AboutUs';
import TermsConditions from './components/TermsConditions';
import PrivacyPolicy from './components/PrivacyPolicy';
import RefundPolicy from './components/RefundPolicy';
import ContactUs from './components/ContactUs';
import Careers from './components/Careers';

// 🎨 THEME SWITCH
// true  = light page background (matches the new Strategy Builder)
// false = old dark page background (Strategy Builder stays as a light sheet on it)
// Header / AIParseSection / TopNavBar / ResultsDashboard are separate files. Until they are
// converted to light colours, if any text looks invisible on the light page, set this to false.
const LIGHT_PAGE = true;

// 🛠️ FIX: ProtectedDashboard component-ah App function-ku VELIYA move pannitom.
// Ithanaala type pannum pothu component re-mount aagi focus lose aagathu!
const ProtectedDashboard = ({ logic }) => {
  // 💎 State for Wealth Engine View inside Dashboard
  const [wealthData, setWealthData] = useState(null);
  const [wealthError, setWealthError] = useState(null);
  const [activeTab, setActiveTab] = useState('trade'); // 'trade' or 'wealth'
  const [tradeMode, setTradeMode] = useState('ai'); // 'ai' or 'time'

  // [use_prompt v1] put a saved portfolio prompt into "Describe your strategy"
  const loadPortfolioPrompt = (text) => {
    setTradeMode('ai');
    setActiveTab('trade');
    logic.setAiPrompt(text);
    logic.setAiExplanation(null);
    logic.setAiMessage(null);
    logic.setNeedsInfoQuestion(null);
    logic.setIsConfirmed(false);
    setTimeout(() => {
      const box = document.getElementById('strategy-box');
      if (!box) return;
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const area = box.querySelector('textarea');
      if (area) area.focus({ preventScroll: true });
    }, 150);
  };

  if (logic.loadingAuth) {
    return (
      <div className={`flex items-center justify-center min-h-screen ${LIGHT_PAGE ? 'bg-[#E9ECF1] text-[#121A2B]' : 'bg-[#121212] text-white'}`}>
        <p className="text-lg animate-pulse font-semibold">Loading AlgoSay Environment...</p>
      </div>
    );
  }

  if (!logic.user) {
    return <Login onLoginSuccess={(loggedInUser) => logic.setUser(loggedInUser)} />;
  }

  return (
    <>
      {/* 🚨 Modals 🚨 */}
      <PortfolioView onUsePrompt={loadPortfolioPrompt} user={logic.user} userCredits={logic.userCredits} result={logic.result} />
      <DayReplayView result={logic.result} />
      <BulkStrategyRunner user={logic.user} isSubscribed={logic.isSubscribed} userCredits={logic.userCredits} defaults={{ underlyingFrom: logic.underlyingFrom, qty: logic.qty, transactionType: logic.transactionType, strategyType: logic.strategyType }} />
      <MyStrategiesModal 
        isOpen={logic.showStrategiesModal} 
        onClose={() => logic.setShowStrategiesModal(false)}
        isLoading={logic.isLoadingStrategies}
        strategies={logic.savedStrategies}
        onLoad={logic.loadStrategy}
        onDelete={logic.handleDeleteStrategy}
        initialTab={logic.modalTab} 
      />

      <PricingModal 
        isOpen={logic.showPricingModal}
        onClose={() => logic.setShowPricingModal(false)}
      />

      {logic.showProfileModal && (
        <UserProfile 
          onClose={() => logic.setShowProfileModal(false)} 
          userProfileData={logic.userProfileData} 
        />
      )}

      {/* 🌟 DASHBOARD NAVIGATION BAR 🌟 */}
      <TopNavBar 
        user={logic.user}
        userProfileData={logic.userProfileData} 
        isSubscribed={logic.isSubscribed}
        subscriptionPlan={logic.subscriptionPlan}
        userCredits={logic.userCredits}
        openStrategiesModal={logic.openStrategiesModal}
        setShowProfileModal={logic.setShowProfileModal}
        setShowPricingModal={logic.setShowPricingModal}
        // ⚡ Fyers Login & Connection Props ⚡
        isFyersConnected={logic.isFyersConnected}
        handleFyersLogin={logic.handleFyersLogin}
        // 💎 Mode Switcher Props ([⚡ Intraday Algo] & [💎 Wealth Allocator])
        activeTab={activeTab}
        setActiveTab={setActiveTab}
      />

      <div className="w-full max-w-[96%] xl:max-w-[98%] mx-auto p-3 md:p-4 lg:p-5">
        
        {/* CONDITIONAL RENDERING BASED ON ACTIVE TAB */}
        {activeTab === 'wealth' ? (
          /* 💎 WEALTH ALLOCATOR ENGINE VIEW (Trading Header is strictly removed here) */
          <div className="animate-fade-in pt-4">
            {wealthError && (
              <div className="max-w-4xl mx-auto mb-4 bg-[#FDECEC] text-[#B42F2F] p-4 rounded-xl border border-[#F5C2C2] text-sm font-semibold text-center">
                {wealthError}
              </div>
            )}
            {!wealthData ? (
              <WealthConfigView 
                onPlanCalculated={(data) => {
                  setWealthData(data);
                  setWealthError(null);
                }} 
                onError={(err) => setWealthError(err)} 
              />
            ) : (
              <WealthResultsDashboard 
                wealthData={wealthData} 
                onModifyPlan={() => setWealthData(null)} 
              />
            )}
          </div>
        ) : (
          /* ⚡ EXISTING INTRADAY ALGO TRADING VIEW (Trading Header appears ONLY here) */
          <>
            <Header />

            {/* TIMEBASKET_V7 mode switch TBUI_V2 */}
            <div className="mt-3 flex w-full items-center justify-between gap-2">
              {[['ai', 'AI Prompt'], ['time', 'Time Based']].map(([k, label]) => (
                <button key={k} type="button" onClick={() => setTradeMode(k)}
                  className={'rounded-lg border px-5 py-2 text-[14px] font-bold transition ' + (tradeMode === k ? 'border-indigo-600 bg-indigo-600 text-white shadow' : 'border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50')}>{k === 'time' ? '\u26A1 ' + label : label}</button>
              ))}
            </div>
            <div className="mt-2 flex justify-end"><DataAvailability /></div>
            <div style={{ display: tradeMode === 'time' ? undefined : 'none' }}>
              <TimeBasedPanel user={logic.user} isSubscribed={logic.isSubscribed} userCredits={logic.userCredits} onClose={() => setTradeMode('ai')} />
            </div>

            <div style={{ display: tradeMode === 'ai' ? undefined : 'none' }}>
            <div id="strategy-box">
            <AIParseSection 
              aiPrompt={logic.aiPrompt} setAiPrompt={logic.setAiPrompt} 
              isParsing={logic.isParsing} setIsParsing={logic.setIsParsing} 
              aiMessage={logic.aiMessage} setAiMessage={logic.setAiMessage}
              needsInfoQuestion={logic.needsInfoQuestion} setNeedsInfoQuestion={logic.setNeedsInfoQuestion}
              aiExplanation={logic.aiExplanation} setAiExplanation={logic.setAiExplanation}
              isConfirmed={logic.isConfirmed} setIsConfirmed={logic.setIsConfirmed} 
              onParsedDataSuccess={logic.handleParsedDataSuccess} 
            />
            </div>

            {logic.aiExplanation && (
              <div className="animate-fade-in w-full mt-4">
                {/* (The "Strategy Configuration" heading now lives inside the builder's own header bar) */}
                
                <StrategyConfig 
                  ticker={logic.ticker} setTicker={logic.setTicker}
                  timeframe={logic.timeframe} setTimeframe={logic.setTimeframe}
                  underlyingFrom={logic.underlyingFrom} setUnderlyingFrom={logic.setUnderlyingFrom}
                  qty={logic.qty} setQty={logic.setQty}
                  transactionType={logic.transactionType} setTransactionType={logic.setTransactionType}
                  fromDate={logic.fromDate} setFromDate={logic.setFromDate}
                  toDate={logic.toDate} setToDate={logic.setToDate}
                  entryTime={logic.entryTime} setEntryTime={logic.setEntryTime}
                  exitTime={logic.exitTime} setExitTime={logic.setExitTime}
                  trailMoveX={logic.trailMoveX} setTrailMoveX={logic.setTrailMoveX}
                  trailPointY={logic.trailPointY} setTrailPointY={logic.setTrailPointY}
                  indicators={logic.indicators} 
                  addIndicator={logic.addIndicator} 
                  updateIndicator={logic.updateIndicator} 
                  removeIndicator={logic.removeIndicator}
                  legs={logic.legs} 
                  addLeg={logic.addLeg} 
                  updateLeg={logic.updateLeg} 
                  removeLeg={logic.removeLeg}
                  setIsConfirmed={logic.setIsConfirmed}
                  dataSource={logic.dataSource}
                  setDataSource={logic.setDataSource}

                  // 🚀 FIX: Max Loop Limit (was missing -> "setTimeLoopLimit is not a function")
                  timeLoopLimit={logic.timeLoopLimit}
                  setTimeLoopLimit={logic.setTimeLoopLimit}
                  
                  combinedPremiumTarget={logic.combinedPremiumTarget}
                  setCombinedPremiumTarget={logic.setCombinedPremiumTarget}
                  combinedPremiumSL={logic.combinedPremiumSL}
                  setCombinedPremiumSL={logic.setCombinedPremiumSL}

                  combinedPremiumTargetUnit={logic.combinedPremiumTargetUnit}
                  setCombinedPremiumTargetUnit={logic.setCombinedPremiumTargetUnit}
                  combinedPremiumSLUnit={logic.combinedPremiumSLUnit}
                  setCombinedPremiumSLUnit={logic.setCombinedPremiumSLUnit}

                  // 🚀 FIX: Overall Strategy Target & SL values (auto-fill from AI parse)
                  overallStrategyTarget={logic.overallStrategyTarget}
                  setOverallStrategyTarget={logic.setOverallStrategyTarget}
                  overallStrategySL={logic.overallStrategySL}
                  setOverallStrategySL={logic.setOverallStrategySL}

                  // 🚀 Overall Strategy Target & SL Units
                  overallStrategyTargetUnit={logic.overallStrategyTargetUnit}
                  setOverallStrategyTargetUnit={logic.setOverallStrategyTargetUnit}
                  overallStrategySLUnit={logic.overallStrategySLUnit}
                  setOverallStrategySLUnit={logic.setOverallStrategySLUnit}
                  riskExtra={logic.riskExtra}
                  setRiskExtra={logic.setRiskExtra}
                />

                {/* 🎬 ACTION BAR: Save + Run (same logic, new look) */}
                {/* [slippage pct v1] */}
                <div className="bg-white border border-[#DDE2E9] rounded-lg px-3.5 py-2.5 mt-3 flex flex-wrap items-center gap-3">
                  <span className="text-[12px] font-semibold text-[#121A2B]">Slippage (%)</span>
                  <input
                    type="number" min="0" step="0.05" placeholder="0"
                    value={logic.slippage}
                    onChange={(e) => logic.setSlippage(e.target.value)}
                    className="w-24 h-7 px-2 text-[12px] border border-[#C3CAD6] rounded-md outline-none focus:border-indigo-400"
                  />
                  <span className="text-[10.5px] text-[#5B667A]">
                    {logic.slippage === '' ? 'No slippage. Mention it in the prompt (example: slippage 0.5%) or type it here.' : '% of price, against you on every entry and exit.'}
                  </span>
                </div>
                {/* [day_filter v1] */}
                <div className="bg-white border border-[#DDE2E9] rounded-lg px-3.5 py-2.5 mt-3">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <span className="text-[12px] font-semibold text-[#121A2B]">Run only on</span>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] uppercase tracking-wider text-[#5B667A] font-semibold mr-1">Weekday</span>
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => {
                        const on = logic.dayFilters.weekdays.includes(d);
                        return (
                          <button key={d} type="button"
                            onClick={() => logic.setDayFilters((p) => ({ ...p, weekdays: on ? p.weekdays.filter((x) => x !== d) : [...p.weekdays, d] }))}
                            className={`px-2.5 py-0.5 text-[11px] font-semibold rounded-full border cursor-pointer ${on ? 'bg-indigo-50 text-indigo-700 border-indigo-300' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'}`}>
                            {d}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] uppercase tracking-wider text-[#5B667A] font-semibold mr-1">DTE</span>
                      {[0, 1, 2, 3, 4].map((n) => {
                        const on = logic.dayFilters.dtes.includes(n);
                        return (
                          <button key={n} type="button"
                            onClick={() => logic.setDayFilters((p) => ({ ...p, dtes: on ? p.dtes.filter((x) => x !== n) : [...p.dtes, n] }))}
                            className={`px-2.5 py-0.5 text-[11px] font-semibold rounded-full border cursor-pointer ${on ? 'bg-violet-50 text-violet-700 border-violet-300' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'}`}>
                            {n} DTE
                          </button>
                        );
                      })}
                    </div>
                    {(logic.dayFilters.weekdays.length > 0 || logic.dayFilters.dtes.length > 0) && (
                      <button type="button" onClick={() => logic.setDayFilters({ weekdays: [], dtes: [] })}
                        className="ml-auto text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer">
                        Clear
                      </button>
                    )}
                  </div>
                  <p className="text-[10.5px] text-[#5B667A] mt-1.5">
                    {logic.dayFilters.weekdays.length === 0 && logic.dayFilters.dtes.length === 0
                      ? 'No filter: every trading day in the date range runs.'
                      : 'Only days matching the selected weekday AND DTE will run (faster backtest).'}
                  </p>
                </div>
                <div className="flex flex-col md:flex-row gap-2.5 my-3">
                  <button
                    onClick={logic.handleSaveStrategy}
                    disabled={!logic.isConfirmed}
                    className={`w-full md:w-1/3 h-11 rounded-lg font-semibold text-[13px] transition-all flex justify-center items-center gap-2 ${
                      !logic.isConfirmed 
                      ? 'bg-[#E9EDF2] text-[#9AA4B5] border border-[#DDE2E9] cursor-not-allowed' 
                      : 'bg-white hover:bg-[#F2F4F7] text-[#121A2B] border border-[#C3CAD6] cursor-pointer'
                    }`}
                  >
                    💾 Save strategy
                  </button>

                  <button
                    onClick={logic.runBacktest}
                    disabled={logic.loading || !logic.isConfirmed}
                    className={`w-full md:w-2/3 h-11 rounded-lg font-semibold text-[13px] transition-all flex justify-center items-center gap-2 ${
                      logic.loading || !logic.isConfirmed 
                      ? 'bg-[#E9EDF2] text-[#9AA4B5] border border-[#DDE2E9] cursor-not-allowed' 
                      : 'bg-[#1F9D6B] hover:bg-[#188458] text-white shadow-[0_4px_14px_rgba(31,157,107,0.35)] cursor-pointer'
                    }`}
                  >
                    {logic.loading ? (
                      <><svg className="animate-spin h-5 w-5 text-[#5B667A]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> Running backtest...{logic.progress && logic.progress.percent > 0 ? " " + Math.round(logic.progress.percent) + "%" : ""}</>
                    ) : !logic.isConfirmed ? 'Lock parameters to execute' : (logic.isSubscribed ? `Run backtest (Free - ${logic.subscriptionPlan})` : 'Run backtest (Cost: 1 Credit)')}
                  </button>
                </div>

                {/* [progress v1] progress bar */}
                {logic.loading && logic.progress && (
                  <div className="mb-4 bg-white border border-[#DDE2E9] rounded-lg p-3">
                    <div className="flex justify-between items-center gap-3 mb-1.5 text-[12px] font-semibold text-[#121A2B]">
                      <span className="truncate">{logic.progress.message || "Running backtest..."}</span>
                      <span className="font-mono whitespace-nowrap">
                        {Math.round(logic.progress.percent || 0)}% done / {Math.max(0, 100 - Math.round(logic.progress.percent || 0))}% pending
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-[#E9EDF2] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#1F9D6B] rounded-full transition-all duration-500"
                        style={{ width: Math.min(100, Math.max(0, logic.progress.percent || 0)) + "%" }}
                      />
                    </div>
                  </div>
                )}
                <ErrorBanner msg={logic.error} />

                <ResultsDashboard 
                  result={logic.result} 
                  withTax={logic.withTax} 
                  setWithTax={logic.setWithTax} 
                />
                
              </div>
            )}
            </div>
          </>
        )}

      </div>
    </>
  );
};

function ErrorBanner({ msg }) {
  const ref = __dockUseRef(null);
  __dockUseEffect(() => {
    if (msg && ref.current) {
      try { ref.current.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
    }
  }, [msg]);
  if (!msg) return null;
  return (
    <div ref={ref} role="alert" className="mb-4 flex items-start gap-3 rounded-lg border-2 border-[#E57373] bg-[#FDECEC] p-3 text-[13px] font-semibold text-[#B42F2F] shadow-md">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#B42F2F] text-[12px] font-bold text-white">!</span>
      <span className="flex-1 break-words">{msg}</span>
    </div>
  );
}

function App() {
  const logic = useAppLogic();

  return (
    <Router>
      <div className={`min-h-screen font-ui selection:bg-blue-500/30 relative flex flex-col justify-between ${LIGHT_PAGE ? 'bg-[#E9ECF1] text-[#121A2B]' : 'bg-[#121212] text-gray-300'}`}>
        
        {/* Main Content Area */}
        <div className="flex-grow pb-36 sm:pb-24">
          {/* 🚦 ROUTING SYSTEM 🚦 */}
          <Routes>
            
            {/* PUBLIC PAGES */}
            <Route path="/about-us" element={<AboutUs />} />
            <Route path="/terms-conditions" element={<TermsConditions />} />
            <Route path="/privacy-policy" element={<PrivacyPolicy />} />
            <Route path="/refund-policy" element={<RefundPolicy />} />
            <Route path="/contact-us" element={<ContactUs />} />
            <Route path="/careers" element={<Careers />} />

            {/* PRIVATE APP DASHBOARD */}
            <Route path="/" element={<ProtectedDashboard logic={logic} />} />
            
          </Routes>
        </div>

      </div>
    </Router>
  );
}

export default App;