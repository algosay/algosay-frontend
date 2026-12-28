// [USAGE_HELP_V3] popup: what Fast lane and AI mean, with example prompts
const example = (asset, time, clock, strike, target, sl, exit, exitClock) => [
  'Asset & Timeframe: ' + asset + ' | Weekly expiry | Intraday | 1 Lot (CE & PE Short) | All days (4 DTE to 0 DTE)',
  'Entry Rule: Exact Time Entry. Enter at ' + time + ' (' + clock + ') on every trading day, at current price, ' + strike + ' from Spot.',
  'Leg 1 (CE): Sell ' + strike + ' CALL (CE), 1 Lot.',
  '- Target: ' + target + ' | Stop Loss: ' + sl,
  'Leg 2 (PE): Sell ' + strike + ' PUT (PE), 1 Lot.',
  '- Target: ' + target + ' | Stop Loss: ' + sl,
  'Risk Management: no overall MTM stop loss; no overall MTM target.',
  'Exit Rule: Square-off all open positions at ' + exit + ' (' + exitClock + ').',
  'Period: 01.01.2025 to 31.01.2025',
].join('\n');

const EXAMPLES = [
  ['Nifty straddle, 25% stop loss', example('Nifty', '09:20', '9:20 AM', 'ATM', 'No target', '25% of premium', '15:15', '3:15 PM')],
  ['Sensex strangle, target and stop loss', example('Sensex', '09:30', '9:30 AM', 'OTM2', '50% of premium', '30% of premium', '15:00', '3:00 PM')],
];

const add = (parent, tag, css, text) => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  if (text) el.textContent = text;
  parent.appendChild(el);
  return el;
};

export const openUsageHelp = (usage) => {
  if (document.getElementById('usage-help')) return;
  const back = add(document.body, 'div', 'position:fixed;inset:0;z-index:20000;background:rgba(2,6,23,.6);display:flex;align-items:center;justify-content:center;padding:16px');
  back.id = 'usage-help';
  const card = add(back, 'div', 'background:#fff;color:#0f172a;border-radius:14px;max-width:620px;width:100%;max-height:85vh;overflow-y:auto;padding:20px;font:14px/1.5 system-ui,sans-serif');
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { back.remove(); window.removeEventListener('keydown', esc); };
  window.addEventListener('keydown', esc);
  back.onclick = (e) => { if (e.target === back) close(); };
  const btn = 'cursor:pointer;border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;padding:4px 12px;font:600 12px system-ui';
  const x = add(card, 'button', btn + ';float:right', 'Close');
  x.onclick = close;
  const head = (t) => add(card, 'div', 'font-weight:700;margin:14px 0 4px', t);
  const line = (t) => add(card, 'div', 'margin:2px 0', t);

  head('\u26a1 Fast lane');
  line('For time-based strategies: enter at a fixed time, exit at a fixed time, with stop loss or target. Results come in seconds.');
  head('\ud83e\udd16 AI (normal engine)');
  line('For strategies with conditions, such as candle colour or indicators. The AI reads them first, so they take longer.');
  head('Where to check a time-based strategy');
  line('1. Time Based button: fill in the settings and run. No prompt needed.');
  line('2. Bulk Check: keep Fast lane on and paste a prompt like the examples below. Other wording may need the AI to read it first, or may go to the normal engine.');
  head('Cost');
  if (usage && usage.limited) {
    line('Your Unlimited plan, per day: ' + usage.ai_max + ' AI strategies and ' + usage.fast_max + ' Fast lane strategies.');
    line('Used today: AI ' + usage.ai + ', Fast lane ' + usage.fast + '. Failed runs are not counted.');
  } else {
    line('With credits, each successful strategy uses 1 credit, in either lane. Failed runs are free.');
  }
  EXAMPLES.forEach(([name, text]) => {
    head('Example: ' + name);
    const copy = add(card, 'button', btn, 'Copy');
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; }
      catch (e) { copy.textContent = 'Select the text and copy'; }
    };
    add(card, 'pre', 'white-space:pre-wrap;background:#f1f5f9;border-radius:8px;padding:10px;margin:6px 0;font:12px/1.5 ui-monospace,monospace', text);
  });
};
