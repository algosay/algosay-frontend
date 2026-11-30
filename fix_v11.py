import os, sys, shutil, time

SRC = r"D:\algosay\algosay-frontend\src"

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
nl = "\r\n" if "\r\n" in txt else "\n"
lines = txt.split(nl)

same_idx = [i for i, l in enumerate(lines) if l.startswith("const sameRun = (r, s) =>")]
has_fp = any(l.startswith("const fpHash = ") for l in lines)
norm_idx = [i for i, l in enumerate(lines) if l.startswith("const normTxt = ")]

if len(same_idx) == 1 and has_fp and len(norm_idx) == 1:
    print("STOP: file already looks correct (one sameRun, fpHash present). Nothing changed.")
    sys.exit(0)

if len(norm_idx) != 1:
    print("STOP: normTxt line found %d times (expected 1). File NOT changed." % len(norm_idx))
    sys.exit(1)

bak = target + ".bak_before_fix_" + time.strftime("%Y%m%d_%H%M%S")
shutil.copy2(target, bak)
print("Backup:", bak)

# 1) remove the old sameRun (the one that does NOT use normTxt)
for i in sorted(same_idx, reverse=True):
    if "normTxt(" not in lines[i]:
        del lines[i]

# 2) put fpHash back just before normTxt
if not has_fp:
    j = [i for i, l in enumerate(lines) if l.startswith("const normTxt = ")][0]
    lines.insert(j, "const fpHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };")

out = nl.join(lines)
cnt = sum(1 for l in out.split(nl) if l.startswith("const sameRun = (r, s) =>"))
if cnt != 1 or "const fpHash = " not in out:
    print("STOP: repair check failed. File NOT changed.")
    sys.exit(1)

open(target, "w", encoding="utf-8", newline="").write(out)
print("FIXED:", target)
print("Rollback: Copy-Item '%s' '%s' -Force" % (bak, target))
