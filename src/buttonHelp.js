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

// ALGO_BTNDOT_V1: small dot on the button, help shows only on the dot
const style = document.createElement('style');
style.textContent = "button[data-help]::after{content:'';position:absolute;top:2px;right:2px;" +
  "width:6px;height:6px;border-radius:50%;background:#6366f1;box-shadow:0 0 0 1px #fff}";
document.head.appendChild(style);

const clean = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function mark() {
  document.querySelectorAll('button').forEach((b) => {
    const label = clean(b.textContent);
    const hit = !b.title && TIPS.find(([re]) => re.test(label));
    if (!hit) { if (b.dataset.help) delete b.dataset.help; return; }
    if (b.dataset.help !== hit[1]) b.dataset.help = hit[1];
    if (window.getComputedStyle(b).position === 'static') b.style.position = 'relative';
  });
}

let queued = false;
new MutationObserver(() => {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; mark(); }, 300);
}).observe(document.body, { childList: true, subtree: true, characterData: true });
mark();

let box = null, owner = null, touch = false;
const hide = () => { if (box) box.remove(); box = null; owner = null; };

const onDot = (e) => {
  const b = e.target && e.target.closest ? e.target.closest('button[data-help]') : null;
  if (!b) return null;
  const r = b.getBoundingClientRect();
  const size = touch ? 18 : 12;
  return e.clientX >= r.right - size && e.clientY <= r.top + size ? b : null;
};

function show(b) {
  if (owner === b) return;
  hide();
  owner = b;
  box = document.createElement('div');
  box.textContent = b.dataset.help;
  box.style.cssText = 'position:fixed;z-index:30000;pointer-events:none;background:#fff;color:#334155;' +
    'border:1px solid #cbd5e1;border-radius:6px;padding:3px 8px;font:500 11px/1.4 system-ui,sans-serif;' +
    'max-width:200px;box-shadow:0 2px 8px rgba(15,23,42,.12)';
  document.body.appendChild(box);
  const r = b.getBoundingClientRect();
  const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w / 2)) + 'px';
  box.style.top = (r.top - h - 4 > 8 ? r.top - h - 4 : r.bottom + 4) + 'px';
}

document.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; }, true);
document.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  touch = false;
  const b = onDot(e);
  if (b) show(b); else hide();
});
document.addEventListener('click', (e) => {
  const b = touch ? onDot(e) : null;
  if (!b) { hide(); return; }
  e.preventDefault();
  e.stopPropagation();
  show(b);
  setTimeout(hide, 2000);
}, true);
window.addEventListener('scroll', hide, true);
