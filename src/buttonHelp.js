// ALGO_BTNHELP_V1: small help box on hover (mouse) or long press (phone)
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

let box = null, timer = null, held = false;
const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const find = (el) => (el && el.closest ? el.closest('button') : null);
const hide = () => { if (box) { box.remove(); box = null; } };

function show(btn) {
  hide();
  if (btn.title) return false;
  const label = clean(btn.textContent);
  const hit = TIPS.find(([re]) => re.test(label));
  if (!hit) return false;
  box = document.createElement('div');
  box.setAttribute('role', 'tooltip');
  box.textContent = hit[1];
  box.style.cssText = 'position:fixed;z-index:30000;pointer-events:none;background:#0f172a;color:#fff;' +
    'font:500 12px/1.4 system-ui,sans-serif;padding:6px 10px;border-radius:6px;max-width:220px';
  document.body.appendChild(box);
  const r = btn.getBoundingClientRect();
  const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  box.style.top = (r.bottom + h + 8 < window.innerHeight ? r.bottom + 6 : r.top - h - 6) + 'px';
  return true;
}

document.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'touch') return;
  const b = find(e.target);
  if (b) show(b);
});
document.addEventListener('pointerout', (e) => {
  if (e.pointerType === 'touch') return;
  const b = find(e.target);
  if (b && !b.contains(e.relatedTarget)) hide();
});
document.addEventListener('touchstart', (e) => {
  hide();
  held = false;
  clearTimeout(timer);
  const b = find(e.target);
  if (b) timer = setTimeout(() => { held = show(b); }, 500);
}, { passive: true });
document.addEventListener('touchmove', () => { clearTimeout(timer); hide(); }, { passive: true });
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
