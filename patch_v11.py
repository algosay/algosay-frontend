import os, sys, shutil, time

SRC = r"D:\algosay\algosay-frontend\src"
MARK = "PORTFOLIO_UI_V11"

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
if "PORTFOLIO_UI_V10" not in txt:
    print("STOP: v10 patch is not applied yet. Run patch_v10.py first.")
    sys.exit(1)

nl = "\r\n" if "\r\n" in txt else "\n"
lines = txt.split(nl)

def find_one(pred, label):
    idx = [i for i, l in enumerate(lines) if pred(l)]
    if len(idx) != 1:
        print("STOP: anchor '%s' found %d times (expected 1). File NOT changed." % (label, len(idx)))
        sys.exit(1)
    return idx[0]

i_same = find_one(lambda l: l.startswith("const sameRun = (r, s) =>"), "sameRun")
i_mark = find_one(lambda l: l.startswith("// PORTFOLIO_UI_V10"), "v10 marker")

bak = target + ".bak_before_v11_" + time.strftime("%Y%m%d_%H%M%S")
shutil.copy2(target, bak)
print("Backup:", bak)

new_lines = [
    r"const normTxt = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 5000);",
    r"const sameRun = (r, s) => r.start === s.start && r.end === s.end && num(r.tradesCount) === s.tradesCount && Math.abs(num(r.totalPnl) - s.totalPnl) < 1 && (!normTxt(r.strategyText) || normTxt(r.strategyText) === normTxt(s.strategyText));",
]

# bottom to top so indexes stay valid
lines.insert(i_mark + 1, "// PORTFOLIO_UI_V11 (fix: even a small prompt change counts as a new strategy, not 'Already saved')")
lines[i_same:i_same + 1] = new_lines if i_same < i_mark + 1 else new_lines

open(target, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("PATCHED:", target)
print("Rollback: Copy-Item '%s' '%s' -Force" % (bak, target))
