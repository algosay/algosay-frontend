import React, { useState, useEffect, useMemo } from 'react';
import ReplayPlayer from './ReplayPlayer';
import EquityReplay, { periodOf } from './EquityReplay';

// [replay_studio v8] [replay_studio v7] full-screen white studio. Opens on Day replay (auto-play), then continues to Equity replay by itself.
// If this button overlaps another button, change the position classes here:
const BTN_POS = 'fixed bottom-5 left-5 z-[900]';

// finds the trade ledger inside the backtest result (any key with "ledger" or "trade" that is an array of objects)
const findLedger = (r) => {
  if (!r || typeof r !== 'object') return [];
  const keys = Object.keys(r);
  const ordered = keys.filter((k) => /ledger/i.test(k)).concat(keys.filter((k) => /trade/i.test(k) && !/ledger/i.test(k)));
  for (const k of ordered) {
    const v = r[k];
    if (Array.isArray(v) && v.length && v[0] && typeof v[0] === 'object') return v;
  }
  return [];
};

const readMtm = (r) => {
  let m = r ? r.Day_MTM : null;
  if (typeof m === 'string') {
    try { m = JSON.parse(m); } catch (e) { m = {}; }
  }
  return m && typeof m === 'object' ? m : {};
};

// browser full screen (if the browser does not allow it, the panel still covers the whole page)
const enterFullscreen = () => {
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
};

const exitFullscreen = () => {
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
};

const DayReplayView = ({ result }) => {
  const [open, setOpen] = useState(false);
  const ledger = useMemo(() => findLedger(result), [result]);
  const dayMtm = useMemo(() => readMtm(result), [result]);
  const period = useMemo(() => periodOf(result), [result]);
  const [tab, setTab] = useState('day');
  const [flow, setFlow] = useState(true); // true = automatic Day replay -> Equity replay
  const hasDay = Object.keys(dayMtm).length > 0;
  const hasData = ledger.length > 0 || hasDay;
  const curTab = hasDay ? tab : 'equity';

  const openPanel = () => {
    setTab('day');
    setFlow(true);
    setOpen(true);
    enterFullscreen(); // must be called directly from the click
  };

  const closePanel = () => {
    setOpen(false);
    exitFullscreen();
  };

  const pickTab = (k) => {
    setFlow(false); // manual choice: no more automatic switching
    setTab(k);
  };

  useEffect(() => {
    if (!open) return undefined;
    // 1st Esc leaves browser full screen, 2nd Esc closes the panel
    const onKey = (e) => {
      if (e.key === 'Escape' && !document.fullscreenElement) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  const tabs = hasDay ? [['day', '1  Day replay'], ['equity', '2  Equity replay']] : [['equity', 'Equity replay']];

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        className={`${BTN_POS} flex items-center gap-2.5 rounded-full border border-white/10 bg-[#0F1B2D] py-2 pl-2 pr-4 text-[12.5px] font-semibold text-white shadow-xl transition hover:-translate-y-0.5 hover:bg-[#16264a]`}
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-indigo-500 text-[10px]">{'\u25B6'}</span>
        <span>Replay Studio</span>
        {hasData && <span className="h-2 w-2 rounded-full bg-emerald-400" />}
      </button>

      {open && (
        <div className="fixed inset-0 z-[1000] flex flex-col bg-white">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0F1B2D] px-5 py-3 text-white">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-indigo-500 text-[18px] font-extrabold">A</div>
              <div>
                <div className="text-[15px] font-semibold leading-tight">AlgoSay Replay Studio</div>
                <div className="text-[11px] text-slate-400">
                  {period ? `Period: ${period.from} to ${period.to} | ${period.span} | ${period.days} trading days` : 'Last backtest result (all days)'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex gap-1 rounded-lg bg-white/10 p-1">
                {tabs.map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => pickTab(k)}
                    className={`whitespace-pre rounded-md px-3.5 py-1.5 text-[12px] font-semibold ${curTab === k ? 'bg-white text-[#0F1B2D]' : 'text-slate-300 hover:text-white'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {flow && hasDay && <span className="hidden text-[10.5px] text-slate-400 md:inline">Press Play: Day replay, then Equity replay</span>}
            </div>
            <button
              type="button"
              onClick={closePanel}
              className="rounded-md border border-white/20 px-3.5 py-1.5 text-[12px] font-semibold transition-colors hover:bg-white/10"
            >
              {'\u2715'} Close
            </button>
          </header>
          <main className="min-h-0 flex-1 overflow-auto bg-white p-3 md:p-4">
            {!hasData && (
              <div className="mx-auto mt-16 max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-600 shadow-sm">
                No backtest result yet. Run a backtest first, then open Replay Studio.
              </div>
            )}
            {hasData && curTab === 'equity' && <EquityReplay key="eq" result={result} autoPlay={flow} />}
            {hasData && curTab === 'day' && (
              <ReplayPlayer
                key="day"
                ledger={ledger}
                dayMtm={dayMtm}
                defaultOpen
                embedded
                autoPlay={false}
                onFinish={flow ? () => setTab('equity') : null}
              />
            )}
          </main>
        </div>
      )}
    </>
  );
};

export default DayReplayView;
