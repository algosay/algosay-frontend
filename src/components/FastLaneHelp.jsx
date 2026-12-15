/* FASTLANE_HELP_V3 - simple Fast lane guide for Bulk Check (English only, Nifty / Sensex) */
import React from 'react';

const tplLines = (asset) => [
  ['Asset & Timeframe: ' + asset + ' | Weekly expiry | Intraday | 1 Lot (CE Short) | All days (4 DTE to 0 DTE)',
    'Nifty or Sensex. Weekly expiry, intraday.'],
  ['Entry Rule: Exact Time Entry. Enter at 09:20 (9:20 AM) on every trading day, at current price, ATM from Spot.',
    'Must say "Exact Time Entry" with a fixed time. This is what makes a strategy Fast lane.'],
  ['Leg 1 (CE): Sell ATM CALL (CE), 1 Lot.',
    'Sell only. Use PUT (PE) for puts. Strike can be ATM, ATM+100, ATM-50. Add a Leg 2 for CE + PE.'],
  ['   - Target: 30% of premium | Stop Loss: 20% of premium | Re-entry 1x after SL; Re-execute 1x after TP',
    'Optional. Target, Stop Loss and re-entry for that leg.'],
  ['Risk Management: Overall MTM Stop Loss Rs 975; Overall MTM Target Rs 1500.',
    'Optional. Overall MTM Stop Loss and Overall MTM Target for the whole strategy.'],
  ['Exit Rule: Square-off all open positions at 09:50 (9:50 AM).',
    'A fixed exit time.'],
  ['Period: 01.11.2026 to 27.11.2026',
    'Backtest date range.'],
];

const toText = (asset) => tplLines(asset).map((r) => r[0]).join('\n');

export default function FastLaneHelp({ text, setText, flash, running }) {
  const note = (k, m) => { if (typeof flash === 'function') flash(k, m); };

  const copy = (asset) => {
    try { navigator.clipboard.writeText(toText(asset)); note('ok', 'Template copied.'); } catch (e) { note('err', 'Could not copy.'); }
  };
  const insert = (asset) => {
    if (running) return;
    setText((t) => (t && t.trim() ? t.replace(/\s+$/, '') + '\n\n' : '') + toText(asset));
    note('ok', asset + ' example added to the box. Press Read strategies.');
  };

  const btn = 'cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <details className="mt-3 overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-sm">
      <summary className="flex cursor-pointer items-center gap-3 bg-gradient-to-r from-[#0F2A4A] via-[#14506B] to-[#157550] px-4 py-3 text-white" style={{ listStyle: 'none' }}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-[16px]">⚡</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold tracking-wide">Fast lane: what it is and the format</span>
          <span className="block text-[11px] text-white/75">Test many exact-time strategies in one run</span>
        </span>
        <span className="text-[11px] font-semibold text-white/80">Open ▾</span>
      </summary>

      <div className="space-y-4 p-4">
        {/* What it does */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[12px] leading-relaxed text-slate-700">
          <b>Fast lane</b> runs <b>time-based</b> strategies quickly: enter at a fixed time, exit at a fixed time, no indicators, no conditions.
          Paste many of them (up to 2,000) and test them all in one run. Anything that does not fit still runs, in the <b>⚙ Normal engine</b>.
        </div>

        {/* How to use */}
        <div className="grid gap-2 sm:grid-cols-3">
          {[
            ['1', 'Copy the template', 'Use the buttons below, or write your own in the same format.'],
            ['2', 'Change only the values', 'Time, strike, Stop Loss, Target, MTM. For more strategies, repeat the block with a blank line between them.'],
            ['3', 'Read strategies, then Run', 'Each strategy shows a ⚡ Fast lane or ⚙ Normal engine badge. Hover the badge to see the reason.'],
          ].map((s) => (
            <div key={s[0]} className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0F2A4A] text-[11px] font-bold text-white">{s[0]}</span>
                <span className="text-[12px] font-bold text-slate-800">{s[1]}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-slate-500">{s[2]}</p>
            </div>
          ))}
        </div>

        {/* Format, line by line */}
        <div>
          <div className="mb-2 text-[12px] font-bold text-slate-800">Format, line by line</div>
          <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
            {tplLines('Nifty').map((r, i) => (
              <div key={i} className="grid gap-1 bg-white px-3 py-2 md:grid-cols-[1.6fr_1fr] md:gap-4">
                <pre className="whitespace-pre-wrap font-mono text-[11px] leading-snug text-slate-800">{r[0]}</pre>
                <p className="text-[11px] leading-snug text-slate-500">{r[1]}</p>
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={() => copy('Nifty')}>Copy template</button>
            <button type="button" className={btn} disabled={running} onClick={() => insert('Nifty')}>Insert Nifty example</button>
            <button type="button" className={btn} disabled={running} onClick={() => insert('Sensex')}>Insert Sensex example</button>
          </div>
        </div>

        {/* Rules */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
            <div className="mb-1 text-[12px] font-bold text-emerald-800">⚡ Runs in Fast lane</div>
            <ul className="list-disc space-y-0.5 pl-5 text-[11px] text-emerald-900/80">
              <li>Nifty or Sensex, weekly expiry, intraday</li>
              <li>Exact entry time and exact exit time</li>
              <li>1 or 2 legs, sell (short) only</li>
              <li>Stop Loss, Target, Re-entry, Re-execute</li>
              <li>Overall MTM Stop Loss and Target</li>
            </ul>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <div className="mb-1 text-[12px] font-bold text-amber-800">⚙ Runs in Normal engine</div>
            <ul className="list-disc space-y-0.5 pl-5 text-[11px] text-amber-900/80">
              <li>3 or more legs, or buy (long) legs</li>
              <li>Indicators (RSI, EMA and similar)</li>
              <li>Entry conditions, or no fixed entry time</li>
              <li>Anything the Fast lane cannot read</li>
            </ul>
          </div>
        </div>
      </div>
    </details>
  );
}
