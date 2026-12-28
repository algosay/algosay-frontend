// small help for main buttons
const TIPS = [
  [/^fast lane/, 'How Fast lane works and what it costs'],
  [/^time based/, 'Fixed entry and exit time. No prompt needed'],
  [/^bulk check/, 'Test many strategies in one go'],
  [/^open in bulk check/, 'Send this prompt to Bulk Check'],
  [/^strategy library/, 'Ready-made strategies to pick from'],
  [/^tap build/, 'Build a strategy by tapping options'],
  [/^speak/, 'Say your strategy by voice'],
  [/^analy[sz]e logic/, 'AI reads your text and fills the legs'],
  [/^looks correct/, 'Confirm before running the backtest'],
  [/^save strategy/, 'Save to My strategies'],
  [/^run backtest/, 'Test this strategy on past data'],
  [/^run \d+ strateg/, 'Run all the listed strategies'],
  [/^read strategies/, 'Split the pasted text into strategies'],
  [/^my strategies/, 'Strategies you saved'],
  [/^default templates/, 'Ready-made example strategies'],
  [/^my portfolio/, 'Combined report of saved results'],
  [/^save to portfolio/, 'Keep this result in My Portfolio'],
  [/^excel report/, 'Download the report as Excel'],
  [/^daily mtm/, 'Download day-wise profit and loss'],
  [/^pro report/, 'Download the report as PDF'],
  [/^view ledger/, 'See every trade'],
  [/^open replay/, 'Watch the trades play back'],
  [/^analy[sz]e with ai/, 'AI explains your result'],
  [/^add leg/, 'Add one more buy or sell position'],
  [/^data availability/, 'See which dates have data']
];

// ALGO_BTNDELAY_V1: help shows only after the pointer rests on a button
const DELAY = 1500; // milliseconds. 2000 = 2 seconds

const clean = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const find = (el) => (el && el.closest ? el.closest('button') : null);
let box = null, timer = null, current = null, held = false;

const hide = () => { clearTimeout(timer); if (box) box.remove(); box = null; };

function show(b) {
  if (!b.isConnected || b.title) return false;
  const label = clean(b.textContent);
  const hit = TIPS.find(([re]) => re.test(label));
  if (!hit) return false;
  box = document.createElement('div');
  box.textContent = hit[1];
  box.style.cssText = 'position:fixed;z-index:30000;pointer-events:none;background:#fff;color:#334155;' +
    'border:1px solid #cbd5e1;border-radius:6px;padding:3px 8px;font:500 11px/1.4 system-ui,sans-serif;' +
    'max-width:200px;box-shadow:0 2px 8px rgba(15,23,42,.12)';
  document.body.appendChild(box);
  const r = b.getBoundingClientRect();
  const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  box.style.top = (r.bottom + h + 8 < window.innerHeight ? r.bottom + 6 : r.top - h - 6) + 'px';
  return true;
}

document.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'touch') return;
  const b = find(e.target);
  if (b === current) return;
  hide();
  current = b;
  if (b) timer = setTimeout(() => show(b), DELAY);
});
document.addEventListener('pointerout', (e) => {
  if (e.pointerType !== 'touch' && !e.relatedTarget) { hide(); current = null; }
});

document.addEventListener('touchstart', (e) => {
  hide();
  held = false;
  const b = find(e.target);
  if (b) timer = setTimeout(() => { held = show(b); }, 700);
}, { passive: true });
document.addEventListener('touchmove', hide, { passive: true });
const release = () => {
  clearTimeout(timer);
  if (held) setTimeout(() => { held = false; hide(); }, 1500);
};
document.addEventListener('touchend', release);
document.addEventListener('touchcancel', release);
document.addEventListener('contextmenu', (e) => { if (held) e.preventDefault(); });
document.addEventListener('click', (e) => {
  if (held) { e.preventDefault(); e.stopPropagation(); held = false; return; }
  hide();
}, true);
window.addEventListener('scroll', hide, true);
