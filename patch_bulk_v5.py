import glob, os, sys

MARK = "// [bulk v5]"
cands = [p for p in glob.glob(os.path.join("src", "**", "BulkStrategyRunner.*"), recursive=True)
         if "node_modules" not in p and p.lower().endswith((".js", ".jsx", ".ts", ".tsx"))]
if len(cands) != 1:
    print("ERROR: BulkStrategyRunner file found", len(cands), cands); sys.exit(1)
path = cands[0]

with open(path, "r", encoding="utf-8", newline="") as f:
    raw = f.read()
crlf = "\r\n" in raw
src = raw.replace("\r\n", "\n")

if MARK in src:
    print("ALREADY PATCHED - STOP:", path); sys.exit(0)
if "[bulk v4]" not in src:
    print("ERROR: v4 patch innum apply aagala. Mudhal v4 apply pannunga"); sys.exit(1)

EDITS = []

EDITS.append((r'''  return starts.map((st, k) => {''',
r'''  // [bulk v5] a strategy written WITHOUT an "Entry Rule:" line starts right after the previous strategy's Period line
  const perRe = /^[ \t#*]*(?:backtest[ \t]+)?(?:period|date[ \t]*range|dates?)\b[^\n]*$/gim;
  const baseStarts = starts.slice();
  let pm;
  while ((pm = perRe.exec(t)) !== null) {
    const pEnd = pm.index + pm[0].length;
    const nx = baseStarts.find((x) => x >= pEnd);
    const region = t.slice(pEnd, nx === undefined ? t.length : nx);
    let off = 0;
    const regionLines = region.split('\n');
    for (let li = 0; li < regionLines.length; li++) {
      const ln = regionLines[li];
      const tl = ln.trim();
      const noise = !tl || /^[-=_*#~\s]{3,}$/.test(tl) || /^[#*\s]*(strategy|strat|test|case|set|no\.?)\s*[#:.\-]?\s*\d+\s*[:.\-)]?\s*$/i.test(tl);
      if (!noise) {
        if (!/^(entry|leg|risk|exit|stop|target|square|re-?entry|re-?execute)\b/i.test(tl)) starts.push(pEnd + off);
        break;
      }
      off += ln.length + 1;
    }
  }
  starts.sort((a, b) => a - b);
  for (let si = starts.length - 1; si > 0; si--) { if (starts[si] === starts[si - 1]) starts.splice(si, 1); }

  return starts.map((st, k) => {'''))

EDITS.append((r'''|| chunk.match(/(?:starts?\s+checking\s+from|checking\s+from)\s*(\d{1,2}):(\d{2})/i);''',
r'''|| chunk.match(/(?:starts?\s+checking\s+from|checking\s+from)\s*(\d{1,2}):(\d{2})/i) || chunk.match(/entry\s+(?:starts?\s+)?at\s*(\d{1,2}):(\d{2})/i) || chunk.match(/from\s+(\d{1,2}):(\d{2})\s*(?:am|pm)?\s+to/i);'''))

EDITS.append((r'''    if (!legs.length) warn.push('no legs found');''',
r'''    if (!legs.length && /ATM/i.test(chunk) && /\bCE\b/.test(chunk) && /\bPE\b/.test(chunk)) {
      ['CE', 'PE'].forEach((tp) => legs.push({ type: tp, strikeType: 'ATM', steps: 0, target: 0, stopLoss: 0, slReentry: 0, tgtReexecute: 0, label: 'SELL ATM ' + tp }));
    }
    if (!legs.length) warn.push('no legs found');'''))

for i, (old, new) in enumerate(EDITS, 1):
    c = src.count(old)
    if c != 1:
        print("ERROR edit #" + str(i) + " match count =", c, "-> NOTHING written")
        print("  block:", old.split("\n")[0][:110]); sys.exit(1)
    src = src.replace(old, new)

bak = path + ".bak_bulkv5"
if not os.path.exists(bak):
    with open(bak, "w", encoding="utf-8", newline="") as f:
        f.write(raw)
with open(path, "w", encoding="utf-8", newline="") as f:
    f.write(src.replace("\n", "\r\n") if crlf else src)
print("PATCHED OK:", path)
print("BACKUP    :", bak)
