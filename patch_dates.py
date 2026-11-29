import shutil, sys, time
P = r"D:\algosay\algosay-frontend\src\components\StrategyHelper.jsx"
s = open(P, encoding="utf-8", newline="").read()
pairs = [("const [from, setFrom] = useState('2026-08-06');", "const [from, setFrom] = useState('2026-06-03');"),
         ("const [to, setTo] = useState('2026-08-06');", "const [to, setTo] = useState('2026-06-07');")]
if all(new in s for old, new in pairs):
    sys.exit("STOP: already patched")
if "[strategy_helper v3]" not in s or any(s.count(old) != 1 for old, new in pairs):
    sys.exit("STOP: run patch_strategy_library.py first. Nothing changed")
for old, new in pairs:
    s = s.replace(old, new)
bak = P + ".bak_date_" + time.strftime("%Y%m%d_%H%M%S")
shutil.copy2(P, bak)
open(P, "w", encoding="utf-8", newline="").write(s)
print("PATCHED. Backup:", bak)
