import React, { useState, useEffect, useMemo } from 'react';
import ReplayPlayer from './ReplayPlayer';

// [day_replay_panel v1] separate "Day Replay" button + sheet (like My Portfolio).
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

const DayReplayView = ({ result }) => {
  const [open, setOpen] = useState(false);
  const ledger = useMemo(() => findLedger(result), [result]);
  const dayMtm = useMemo(() => readMtm(result), [result]);
  const hasData = Object.keys(dayMtm).length > 0;

  useEffect(() => {
    if (!open) return undefined;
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
        onClick={() => setOpen(true)}
        className={`${BTN_POS} flex items-center gap-2 rounded-full bg-[#0F1B2D] px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-lg transition-colors hover:bg-[#16264a]`}
      >
        <span className="text-emerald-400">{'\u25B6'}</span>
        <span>Day Replay</span>
        {hasData && <span className="h-2 w-2 rounded-full bg-emerald-400" />}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[1000] flex items-start justify-center overflow-auto bg-[#0F1B2D]/60 p-3 md:p-6"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
          <div className="w-full max-w-[1200px] rounded-xl bg-[#E9ECF1] shadow-2xl">
            <div className="flex items-center justify-between gap-3 rounded-t-xl bg-[#0F1B2D] px-4 py-3 text-white">
              <div>
                <div className="text-[15px] font-semibold">Day Replay</div>
                <div className="text-[11px] text-slate-300">Watch any backtest day minute by minute (last backtest result)</div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md border border-white/20 px-3 py-1 text-[12px] font-semibold hover:bg-white/10"
              >
                Close
              </button>
            </div>
            <div className="p-3 md:p-4">
              {hasData ? (
                <ReplayPlayer ledger={ledger} dayMtm={dayMtm} defaultOpen />
              ) : (
                <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-[13px] text-slate-600">
                  No backtest result yet. Run a backtest first, then open Day Replay.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default DayReplayView;
