import os, sys, shutil, time

SRC = r"D:\algosay\algosay-frontend\src"
MARK = "PORTFOLIO_UI_V10"

target = None
for root, dirs, files in os.walk(SRC):
    if "node_modules" in root:
        continue
    for f in files:
        if f.endswith((".js", ".jsx")):
            p = os.path.join(root, f)
            try:
                t = open(p, encoding="utf-8", newline="").read()
            except Exception:
                continue
            if "PORTFOLIO_VIEW_V3" in t and "const PortfolioView = (" in t:
                target = p
                break
    if target:
        break

if not target:
    print("STOP: portfolio file not found in", SRC)
    sys.exit(1)

txt = open(target, encoding="utf-8", newline="").read()
if MARK in txt:
    print("STOP: already patched ->", target)
    sys.exit(0)

nl = "\r\n" if "\r\n" in txt else "\n"
lines = txt.split(nl)

def find_one(pred, label):
    idx = [i for i, l in enumerate(lines) if pred(l)]
    if len(idx) != 1:
        print("STOP: anchor '%s' found %d times (expected 1). File NOT changed." % (label, len(idx)))
        sys.exit(1)
    return idx[0]

i_view = find_one(lambda l: l.startswith("const PortfolioView = ("), "PortfolioView")
i_doc = find_one(lambda l: l.strip().startswith("const docId = current ?"), "docId")
i_saved = find_one(lambda l: l.strip().startswith("const savedRun = current &&"), "savedRun")
i_mark = find_one(lambda l: l.startswith("// PORTFOLIO_VIEW_V3"), "marker")

if i_saved != i_doc + 1:
    print("STOP: docId / savedRun lines are not adjacent. File NOT changed.")
    sys.exit(1)

bak = target + ".bak_before_v10_" + time.strftime("%Y%m%d_%H%M%S")
shutil.copy2(target, bak)
print("Backup:", bak)

helpers = [
    "const fpHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };",
    "const sameRun = (r, s) => r.start === s.start && r.end === s.end && num(r.tradesCount) === s.tradesCount && Math.abs(num(r.totalPnl) - s.totalPnl) < 1;",
    "",
]

new_block = [
    "  const oldId = current && current.summary.recordId ? 'run_' + current.summary.recordId : null;",
    "  const fpId = current ? 'run_' + (current.summary.recordId || 'x') + '_' + fpHash([current.summary.ticker, current.summary.start, current.summary.end, current.summary.tradesCount, Math.round(current.summary.totalPnl), current.summary.strategyText].join('|')) : null;",
    "  const savedRun = current ? (runs.find((r) => r.id === fpId) || (oldId ? runs.find((r) => r.id === oldId && sameRun(r, current.summary)) : null) || null) : null;",
    "  const docId = savedRun ? savedRun.id : fpId;",
]

# edit from bottom to top so indexes stay valid
lines[i_doc:i_saved + 1] = new_block
lines[i_view:i_view] = helpers
lines.insert(i_mark + 1, "// PORTFOLIO_UI_V10 (fix: false 'Already saved in portfolio' when record_id is reused)")

open(target, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("PATCHED:", target)
print("Rollback: Copy-Item '%s' '%s' -Force" % (bak, target))
