import React, { useState, useEffect, useMemo } from 'react';
import ReplayPlayer from './ReplayPlayer';

// [day_replay_panel v3] full-screen professional sheet with summary header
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

// day-wise closing MTM (last value of each day's minute series)
const summarise = (dayMtm) => {
  const closes = Object.values(dayMtm)
    .filter((d) => d && Array.isArray(d.series) && d.series.length > 1)
    .map((d) => Number(d.series[d.series.length - 1][1]))
    .filter(Number.isFinite);
  return {
    days: closes.length,
    win: closes.filter((v) => v > 0).length,
    loss: closes.filter((v) => v < 0).length,
    total: closes.reduce((s, v) => s + v, 0),
  };
};

const money = (n) => (n < 0 ? '-' : n > 0 ? '+' : '') + '₹' + Math.round(Math.abs(n)).toLocaleString('en-IN');

// browser full screen (if the browser does not allow it, the panel still covers the whole page)
const enterFullscreen = () => {
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
};

const exitFullscreen = () => {
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
};

const Stat = ({ label, value, cls = 'text-white' }) => (
  <div className="border-l border-white/10 px-4 first:border-l-0">
    <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">{label}</div>
    <div className={`text-[15px] font-semibold tabular-nums ${cls}`}>{value}</div>
  </div>
);

const DayReplayView = ({ result }) => {
  const [open, setOpen] = useState(false);
  const ledger = useMemo(() => findLedger(result), [result]);
  const dayMtm = useMemo(() => readMtm(result), [result]);
  const sum = useMemo(() => summarise(dayMtm), [dayMtm]);
  const hasData = Object.keys(dayMtm).length > 0;

  const openPanel = () => {
    setOpen(true);
    enterFullscreen(); // must be called directly from the click
  };

  const closePanel = () => {
    setOpen(false);
    exitFullscreen();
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

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        className={`${BTN_POS} flex items-center gap-2.5 rounded-full border border-white/10 bg-[#0F1B2D] py-2 pl-2 pr-4 text-[12.5px] font-semibold text-white shadow-xl transition hover:-translate-y-0.5 hover:bg-[#16264a]`}
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-indigo-500 text-[10px]">{'▶'}</span>
        <span>Day Replay</span>
        {hasData && <span className="h-2 w-2 rounded-full bg-emerald-400" />}
      </button>

      {open && (
        <div className="fixed inset-0 z-[1000] flex flex-col bg-[#EEF1F6]">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0F1B2D] px-5 py-3 text-white">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-indigo-500 text-[18px] font-extrabold">A</div>
              <div>
                <div className="text-[15px] font-semibold leading-tight">AlgoSay Day Replay</div>
                <div className="text-[11px] text-slate-400">Last backtest result | MTM before charges</div>
              </div>
            </div>
            {sum.days > 0 && (
              <div className="hidden items-center md:flex">
                <Stat label="Days" value={sum.days} />
                <Stat label="Profit days" value={sum.win} cls="text-emerald-400" />
                <Stat label="Loss days" value={sum.loss} cls="text-rose-400" />
                <Stat label="Total MTM" value={money(sum.total)} cls={sum.total < 0 ? 'text-rose-400' : 'text-emerald-400'} />
              </div>
            )}
            <button
              type="button"
              onClick={closePanel}
              className="rounded-md border border-white/20 px-3.5 py-1.5 text-[12px] font-semibold transition-colors hover:bg-white/10"
            >
              {'✕'} Close
            </button>
          </header>
          <main className="min-h-0 flex-1 overflow-auto p-3 md:p-4">
            {hasData ? (
              <ReplayPlayer ledger={ledger} dayMtm={dayMtm} defaultOpen embedded />
            ) : (
              <div className="mx-auto mt-16 max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-600 shadow-sm">
                No backtest result yet. Run a backtest first, then open Day Replay..
              </div>
            )}
          </main>
        </div>
      )}
    </>
  );
};

export default DayReplayView;
