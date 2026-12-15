/* FASTLANE_HELP_V4 - compact Fast lane guide: small button + popup, dark green theme (English only) */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const C = {
  d0: '#052E22', d1: '#0B3D2E', g: '#157550', mint: '#D1FAE5', bg: '#F2F8F5',
  line: '#CFE6DB', ink: '#0F2A20', mute: '#4B6358', code: '#082A1F',
  warn: '#8A5A00', warnBg: '#FFF8E6', warnLine: '#F0D9A8',
};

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
    'Optional. Overall MTM Stop Loss and Target for the whole strategy.'],
  ['Exit Rule: Square-off all open positions at 09:50 (9:50 AM).',
    'A fixed exit time.'],
  ['Period: 01.11.2026 to 27.11.2026',
    'Backtest date range.'],
];

const toText = (asset) => tplLines(asset).map((r) => r[0]).join('\n');

const FAST_YES = [
  'Exact entry time (like 09:20) and exact exit time',
  'Nifty or Sensex, weekly expiry, intraday',
  '1 or 2 legs, sell (short) only',
  'Strike written as ATM, ATM+100 or ATM-50',
  'Stop Loss and Target in % of premium, Re-entry, Re-execute',
  'Overall MTM Stop Loss and Target in Rs',
];
const FAST_NO = [
  '3 or more legs, or any buy (long) leg',
  'Indicators (RSI, EMA and similar) or entry conditions',
  'No fixed entry time',
  'Trailing SL, SL to cost, lock and trail turned on',
  'Anything else the Fast lane cannot read',
];

export function GuidePanel({ onClose, onCopy, onInsert, running }) {
  const card = { background: '#fff', border: '1px solid ' + C.line, borderRadius: 12, padding: 12 };
  const h = { fontSize: 12, fontWeight: 800, color: C.ink, marginBottom: 6 };
  const li = { fontSize: 11.5, lineHeight: 1.45, color: C.ink, display: 'flex', gap: 6, marginTop: 3 };
  const btnBase = { fontSize: 12, fontWeight: 700, borderRadius: 8, padding: '7px 14px', cursor: 'pointer' };
  const btnPrimary = { ...btnBase, background: C.d1, color: '#ECFDF5', border: '1px solid ' + C.g, opacity: running ? 0.5 : 1 };
  const btnGhost = { ...btnBase, background: '#fff', color: C.d1, border: '1px solid ' + C.g };

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 10030, background: 'rgba(3,20,14,0.62)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 820, maxHeight: '92vh', display: 'flex', flexDirection: 'column', borderRadius: 16, overflow: 'hidden', background: C.bg, boxShadow: '0 25px 60px rgba(0,0,0,0.45)' }}>
        {/* header */}
        <div style={{ background: 'linear-gradient(135deg,#052E22 0%,#0B4A36 55%,#157550 100%)', color: '#fff', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ width: 36, height: 36, borderRadius: 999, background: 'rgba(255,255,255,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}>⚡</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: 0.3 }}>Fast lane</div>
            <div style={{ fontSize: 11.5, opacity: 0.8 }}>Test many exact-time strategies in one run</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: '1px solid rgba(255,255,255,0.25)', borderRadius: 8, width: 32, height: 32, cursor: 'pointer', fontSize: 14 }}>✕</button>
        </div>

        <div style={{ overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* what */}
          <div style={{ ...card, borderLeft: '4px solid ' + C.g }}>
            <div style={h}>What is Fast lane?</div>
            <div style={{ fontSize: 12, lineHeight: 1.55, color: C.ink }}>
              Fast lane runs <b>time-based</b> strategies quickly: enter at a fixed time, exit at a fixed time, no indicators, no conditions.
              It is usually faster when you test many strategies or a long period. Anything that does not fit still runs, in the <b>⚙ Normal engine</b>.
            </div>
          </div>

          {/* who goes where */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ ...card, flex: '1 1 300px', background: '#ECFDF5', borderColor: '#A7D7C0' }}>
              <div style={{ ...h, color: C.d1 }}>⚡ Your strategy runs in Fast lane when it has</div>
              {FAST_YES.map((t) => (<div key={t} style={li}><span style={{ color: C.g, fontWeight: 800 }}>✓</span><span>{t}</span></div>))}
            </div>
            <div style={{ ...card, flex: '1 1 300px', background: C.warnBg, borderColor: C.warnLine }}>
              <div style={{ ...h, color: C.warn }}>⚙ It goes to Normal engine if it has</div>
              {FAST_NO.map((t) => (<div key={t} style={{ ...li, color: '#5C3B00' }}><span style={{ color: C.warn, fontWeight: 800 }}>✕</span><span>{t}</span></div>))}
            </div>
          </div>

          {/* how to tell */}
          <div style={card}>
            <div style={h}>How to see which lane a strategy took</div>
            {[
              ['1', 'Press Read strategies. Each strategy shows a ⚡ Fast lane or ⚙ Normal engine badge.'],
              ['2', 'Hover the badge to see the reason.'],
              ['3', 'Open Quick tweak on a strategy, change time, strike, stop loss, target or MTM, then press Re-test. If something blocks Fast lane, Quick tweak shows a "Fast lane blocker" message.'],
            ].map((r) => (
              <div key={r[0]} style={{ display: 'flex', gap: 10, marginTop: 6, alignItems: 'flex-start' }}>
                <span style={{ flex: 'none', width: 20, height: 20, borderRadius: 999, background: C.d1, color: '#fff', fontSize: 11, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{r[0]}</span>
                <span style={{ fontSize: 11.5, lineHeight: 1.5, color: C.ink }}>{r[1]}</span>
              </div>
            ))}
          </div>

          {/* format */}
          <div style={card}>
            <div style={h}>Fast lane format, line by line</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {tplLines('Nifty').map((r, i) => (
                <div key={i} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <pre style={{ flex: '1 1 340px', margin: 0, background: C.code, color: C.mint, borderRadius: 8, padding: '8px 10px', fontSize: 11, lineHeight: 1.45, whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, Menlo, Consolas, monospace' }}>{r[0]}</pre>
                  <div style={{ flex: '1 1 200px', fontSize: 11, lineHeight: 1.45, color: C.mute }}>{r[1]}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <button type="button" style={btnGhost} onClick={() => onCopy('Nifty')}>Copy template</button>
              <button type="button" style={btnPrimary} disabled={running} onClick={() => onInsert('Nifty')}>Insert Nifty example</button>
              <button type="button" style={btnPrimary} disabled={running} onClick={() => onInsert('Sensex')}>Insert Sensex example</button>
            </div>
            <div style={{ fontSize: 10.5, color: C.mute, marginTop: 8 }}>More strategies: repeat the block with a blank line between strategies.</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function FastLaneHelp({ setText, flash, running }) {
  const [open, setOpen] = useState(false);
  const note = (k, m) => { if (typeof flash === 'function') flash(k, m); };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const copy = (asset) => {
    try { navigator.clipboard.writeText(toText(asset)); note('ok', 'Template copied.'); } catch (e) { note('err', 'Could not copy.'); }
  };
  const insert = (asset) => {
    if (running) return;
    setText((t) => (t && t.trim() ? t.replace(/\s+$/, '') + '\n\n' : '') + toText(asset));
    note('ok', asset + ' example added to the box. Press Read strategies.');
    setOpen(false);
  };

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="How Fast lane works and the format to use"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: C.d1, color: '#ECFDF5', border: '1px solid ' + C.g, borderRadius: 999, padding: '4px 12px 4px 8px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
      >
        <span style={{ width: 18, height: 18, borderRadius: 999, background: 'rgba(255,255,255,0.16)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11 }}>⚡</span>
        Fast lane guide
      </button>
      {open ? createPortal(<GuidePanel onClose={() => setOpen(false)} onCopy={copy} onInsert={insert} running={running} />, document.body) : null}
    </div>
  );
}
