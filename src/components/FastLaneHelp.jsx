/* WORDING_FIX_V1 */
/* FASTLANE_HELP_V4 - Fast lane guide: simple button next to Read strategies + popup (English only) */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const C = {
  ink: '#0F172A', body: '#334155', mute: '#64748B', line: '#E2E8F0', soft: '#F8FAFC',
  ok: '#157550', warn: '#B45309',
};

const tplLines = (asset) => [
  'Asset & Timeframe: ' + asset + ' | Weekly expiry | Intraday | 1 Lot (CE Short) | All days (4 DTE to 0 DTE)',
  'Entry Rule: Exact Time Entry. Enter at 09:20 (9:20 AM) on every trading day, at current price, ATM from Spot.',
  'Leg 1 (CE): Sell ATM CALL (CE), 1 Lot.',
  '   - Target: 30% of premium | Stop Loss: 20% of premium',
  '   - Trailing SL: every 10%, SL moves 5%',
  '   - SL to cost: once profit reaches 15%',
  '   - Lock and trail: at profit 20% lock 10%, then for every 5% more profit, move the lock 2%',
  '   - Re-entry 1x after SL; Re-execute 3x after TP',
  'Risk Management: Overall MTM Stop Loss Rs 975; Overall MTM Target Rs 1500.',
  'Exit Rule: Square-off all open positions at 09:50 (9:50 AM).',
  'Period: 01.11.2026 to 27.11.2026',
];
const buyLines = (asset) => [ // HELPBUY_V1
  'Asset & Timeframe: ' + asset + ' | Weekly expiry | Intraday | 1 Lot (CE Long) | All days (4 DTE to 0 DTE)',
  'Entry Rule: Exact Time Entry. Enter at 09:20 (9:20 AM) on every trading day, at current price, ATM from Spot.',
  'Leg 1 (CE): Buy ATM CALL (CE), 1 Lot.',
  '   - Target: 60% of premium | Stop Loss: 25% of premium',
  '   - Trailing SL: every 10% of premium, SL moves 5% of premium',
  'Risk Management: no overall MTM stop loss; no overall MTM target.',
  'Exit Rule: Square-off all open positions at 15:15 (3:15 PM).',
  'Period: 01.11.2026 to 27.11.2026',
];
const toText = (asset, kind) => (kind === 'buy' ? buyLines(asset) : tplLines(asset)).join('\n');

const CHANGE = [
  ['Entry and exit time', 'Any time like 09:20 and 15:15. Write it in both places (Entry Rule, Exit Rule).'],
  ['Asset', 'Nifty or Sensex.'],
  ['CE or PE', 'Leg 1 (CE): Sell ATM CALL (CE)  or  Leg 1 (PE): Sell ATM PUT (PE). Add a Leg 2 for the other side.'],
  ['Buy or Sell', 'Short leg: Sell ATM CALL (CE) and write (CE Short) in the first line. Long leg: Buy ATM CALL (CE) and write (CE Long). Buy and Sell legs can be mixed in one strategy.'],
  ['Strike', 'ATM, ATM+100, ATM-50.'],
  ['Lots', '1 Lot, 2 Lots.'],
  ['Stop Loss and Target', 'A number with a unit: 20% of premium (or Pts, or Rs). Delete the item for no stop loss or no target.'],
  ['Trailing SL', 'Trailing SL: every X%, SL moves Y%'],
  ['SL to cost', 'SL to cost: once profit reaches X%'],
  ['Lock and trail', 'Lock and trail: at profit X% lock Y%, then for every Z% more profit, move the lock W%'],
  ['Re-entry and re-execute', 'Re-entry 1x after SL, Re-execute 1x after SL, Re-entry 1x after TP, Re-execute 1x after TP. Use only the ones you need.'],
  ['Overall MTM', 'Overall MTM Stop Loss Rs 975; Overall MTM Target Rs 1500.'],
  ['Period', 'DD.MM.YYYY to DD.MM.YYYY.'],
];

const FAST_YES = [
  'Exact entry time and exact exit time',
  'Nifty or Sensex, weekly expiry, intraday',
  'Sell (short) and buy (long) legs, both run in Fast lane',
  'Stop Loss, Target, Trailing SL, SL to cost, Lock and trail',
  'Re-entry and re-execute, Overall MTM',
];
const FAST_NO = [
  'Dynamic entry and time loops',
  'Indicators (RSI, EMA and similar) or entry conditions',
  'No fixed entry time',
  'Anything outside this format',
];

export function GuidePanel({ onClose, onCopy, onInsert, running }) {
  const sec = { border: '1px solid ' + C.line, borderRadius: 12, padding: 14, background: '#fff' };
  const h = { fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: 8 };
  const li = { fontSize: 12, lineHeight: 1.5, color: C.body, display: 'flex', gap: 8, marginTop: 4 };
  const b = { fontSize: 12, fontWeight: 600, borderRadius: 8, padding: '7px 14px', cursor: 'pointer' };
  const bDark = { ...b, background: C.ink, color: '#fff', border: '1px solid ' + C.ink, opacity: running ? 0.5 : 1 };
  const bLight = { ...b, background: '#fff', color: C.ink, border: '1px solid #CBD5E1' };

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 10030, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 800, maxHeight: '92vh', display: 'flex', flexDirection: 'column', borderRadius: 14, overflow: 'hidden', background: C.soft, boxShadow: '0 20px 50px rgba(15,23,42,0.35)' }}>
        <div style={{ background: '#fff', borderBottom: '1px solid ' + C.line, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 18 }}>⚡</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: C.ink }}>Fast lane</div>
            <div style={{ fontSize: 11.5, color: C.mute }}>Test many exact-time strategies in one run</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: '#fff', color: C.body, border: '1px solid #CBD5E1', borderRadius: 8, width: 30, height: 30, cursor: 'pointer', fontSize: 13 }}>✕</button>
        </div>

        <div style={{ overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={sec}>
            <div style={h}>What is Fast lane?</div>
            <div style={{ fontSize: 12, lineHeight: 1.6, color: C.body }}>
              Fast lane runs <b>time-based</b> strategies quickly: enter at a fixed time, exit at a fixed time, no indicators, no conditions.
              It is usually faster when you test many strategies or a long period. A strategy that does not fit still runs, in the <b>⚙ Normal engine</b>.
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, marginTop: 12 }}>
              <div style={{ flex: '1 1 280px' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.ok }}>⚡ Runs in Fast lane</div>
                {FAST_YES.map((t) => (<div key={t} style={li}><span style={{ color: C.ok, fontWeight: 700 }}>✓</span><span>{t}</span></div>))}
              </div>
              <div style={{ flex: '1 1 280px' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.warn }}>⚙ Goes to Normal engine</div>
                {FAST_NO.map((t) => (<div key={t} style={li}><span style={{ color: C.warn, fontWeight: 700 }}>✕</span><span>{t}</span></div>))}
              </div>
            </div>
          </div>

          <div style={sec}>
            <div style={h}>Example prompt</div>
            <pre style={{ margin: 0, background: C.soft, border: '1px solid ' + C.line, borderRadius: 8, padding: '10px 12px', fontSize: 11, lineHeight: 1.55, color: C.ink, whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, Menlo, Consolas, monospace' }}>{toText('Nifty')}</pre>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              <button type="button" style={bLight} onClick={() => onCopy('Nifty')}>Copy example</button>
              <button type="button" style={bDark} disabled={running} onClick={() => onInsert('Nifty')}>Insert Nifty example</button>
              <button type="button" style={bDark} disabled={running} onClick={() => onInsert('Sensex')}>Insert Sensex example</button>
            </div>
            <div style={{ fontSize: 11, color: C.mute, marginTop: 8 }}>
              Delete any line you do not need. For more strategies, repeat the block with a blank line between strategies.
            </div>
          </div>

          <div style={sec}>
            <div style={h}>Buy (long) example prompt</div>
            <pre style={{ margin: 0, background: C.soft, border: '1px solid ' + C.line, borderRadius: 8, padding: '10px 12px', fontSize: 11, lineHeight: 1.55, color: C.ink, whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, Menlo, Consolas, monospace' }}>{toText('Nifty', 'buy')}</pre>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              <button type="button" style={bLight} onClick={() => onCopy('Nifty', 'buy')}>Copy buy example</button>
              <button type="button" style={bDark} disabled={running} onClick={() => onInsert('Nifty', 'buy')}>Insert Nifty buy example</button>
              <button type="button" style={bDark} disabled={running} onClick={() => onInsert('Sensex', 'buy')}>Insert Sensex buy example</button>
            </div>
            <div style={{ fontSize: 11, color: C.mute, marginTop: 8 }}>
              Same format as the sell example. Trailing SL, SL to cost, Lock and trail, Re-entry and Re-execute also work on a Buy leg.
            </div>
          </div>

          <div style={sec}>
            <div style={h}>What you can change</div>
            {CHANGE.map((r, i) => (
              <div key={r[0]} style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', padding: '7px 0', borderTop: i ? '1px solid ' + C.line : 'none' }}>
                <div style={{ flex: '0 0 170px', fontSize: 12, fontWeight: 600, color: C.ink }}>{r[0]}</div>
                <div style={{ flex: '1 1 240px', fontSize: 12, lineHeight: 1.5, color: C.body }}>{r[1]}</div>
              </div>
            ))}
          </div>

          <div style={sec}>
            <div style={h}>How to check which lane a strategy took</div>
            {[
              'Press Read strategies. Each strategy shows a ⚡ Fast lane or ⚙ Normal engine badge.',
              'Hover the badge to see the reason.',
              'Open Quick tweak on a strategy, edit the values, then press Re-test. If something blocks Fast lane, Quick tweak shows a "Fast lane blocker" message.',
            ].map((t, i) => (
              <div key={t} style={{ ...li, marginTop: i ? 6 : 0 }}>
                <span style={{ flex: 'none', width: 20, height: 20, borderRadius: 999, background: C.ink, color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                <span>{t}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function FastLaneHelp({ setText, flash, running, btnCls }) {
  const [open, setOpen] = useState(false);
  const note = (k, m) => { if (typeof flash === 'function') flash(k, m); };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const copy = (asset, kind) => {
    try { navigator.clipboard.writeText(toText(asset, kind)); note('ok', 'Example copied.'); } catch (e) { note('err', 'Could not copy.'); }
  };
  const insert = (asset, kind) => {
    if (running) return;
    setText((t) => (t && t.trim() ? t.replace(/\s+$/, '') + '\n\n' : '') + toText(asset, kind));
    note('ok', asset + (kind === 'buy' ? ' buy' : '') + ' example added to the box. Press Read strategies.');
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="How Fast lane works and the prompt format"
        className={btnCls || 'cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100'}
      >
        ⚡ Fast lane
      </button>
      {open ? createPortal(<GuidePanel onClose={() => setOpen(false)} onCopy={copy} onInsert={insert} running={running} />, document.body) : null}
    </>
  );
}
