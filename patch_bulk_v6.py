import glob, os, sys

MARK = "// [bulk v6]"

def find(prefix):
    hits = [p for p in glob.glob(os.path.join("src", "**", prefix + ".*"), recursive=True)
            if "node_modules" not in p and p.lower().endswith((".js", ".jsx", ".ts", ".tsx"))]
    if len(hits) != 1:
        print("ERROR:", prefix, "found", len(hits), hits); sys.exit(1)
    return hits[0]

def load(path):
    with open(path, "r", encoding="utf-8", newline="") as f:
        raw = f.read()
    return raw, raw.replace("\r\n", "\n"), ("\r\n" in raw)

def apply(src, edits, label):
    for i, (old, new) in enumerate(edits, 1):
        c = src.count(old)
        if c != 1:
            print("ERROR [" + label + "] edit #" + str(i) + " match count =", c, "-> NOTHING written")
            print("  block:", old.split("\n")[0][:110]); sys.exit(1)
        src = src.replace(old, new)
    return src

pv_path = find("PortfolioView")
bk_path = find("BulkStrategyRunner")
pv_raw, pv, pv_crlf = load(pv_path)
bk_raw, bk, bk_crlf = load(bk_path)

if MARK in pv or MARK in bk:
    print("ALREADY PATCHED - STOP"); sys.exit(0)
if "[bulk v4]" not in bk:
    print("ERROR: v4 (and v5) patch mudhal apply aaganum"); sys.exit(1)

# ------------------------------------------------------------ PortfolioView.jsx
PV = []

PV.append((r'''  const createFolder = async () => {''',
r'''  // [bulk v6] send strategies of a folder to Bulk Check, and delete the ticked ones of one folder
  const sendToBulk = (list, label) => {
    const items = list.filter((r) => String(r.strategyText || '').trim()).map((r) => ({ text: String(r.strategyText).trim(), name: r.name || '' }));
    if (!items.length) { setErr('None of these strategies has a saved prompt, so nothing can go to Bulk Check.'); return; }
    window.dispatchEvent(new CustomEvent('algosay-bulk-load', { detail: { items, label, skipped: list.length - items.length } }));
    setMenu('');
    setOpen(false);
  };

  const deleteTicked = async (g) => {
    const ids = g.all.filter((r) => selected.includes(r.id)).map((r) => r.id);
    if (!ids.length) return;
    if (!window.confirm('Permanently delete ' + ids.length + ' selected strateg' + (ids.length === 1 ? 'y' : 'ies') + ' from "' + g.name + '"? This cannot be undone.')) return;
    for (const id of ids) { await removeRaw(id); }
    setMsg(ids.length + ' strateg' + (ids.length === 1 ? 'y' : 'ies') + ' deleted.');
  };

  const createFolder = async () => {'''))

PV.append((r'''<button type="button" onClick={() => { setMenu(menu === key ? '' : key); setRenaming(''); }}''',
r'''{g.all.length ? <button type="button" onClick={(e) => { e.stopPropagation(); sendToBulk(g.all, g.name); }} className="px-2 py-1 rounded-md text-[11px] font-semibold border border-indigo-300 text-indigo-700 bg-white hover:bg-indigo-50 cursor-pointer whitespace-nowrap" title="Load every strategy of this folder into Bulk Check (then just change the date)">Bulk Check</button> : null}
          <button type="button" onClick={() => { setMenu(menu === key ? '' : key); setRenaming(''); }}'''))

PV.append((r'''        {isOpen ? (
          g.list.length ? g.list.map(strategyRow)''',
r'''        {isOpen && picked ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-indigo-100 bg-indigo-50/70 px-3 py-2">
            <span className="text-[11px] font-semibold text-indigo-900">{picked} selected</span>
            <button type="button" onClick={() => sendToBulk(g.all.filter((r) => selected.includes(r.id)), g.name + ' (selected)')} className={smallBtn}>Send selected to Bulk Check</button>
            <button type="button" onClick={() => deleteTicked(g)} className={dangerBtn}>{'Delete selected (' + picked + ')'}</button>
          </div>
        ) : null}
        {isOpen ? (
          g.list.length ? g.list.map(strategyRow)'''))

# ------------------------------------------------------------ BulkStrategyRunner.jsx
BK = []

BK.append((r'''  const setRow = (no, patch) => setRows((p) => ({ ...p, [no]: { ...(p[no] || {}), ...patch } }));''',
r'''  const setRow = (no, patch) => setRows((p) => ({ ...p, [no]: { ...(p[no] || {}), ...patch } }));

  // [bulk v6] Portfolio -> Bulk Check: strategies sent from a Portfolio folder
  const loadRef = useRef(null);
  loadRef.current = (d) => {
    const items = (d && d.items) || [];
    if (!items.length) return;
    if (running) { setOpen(true); flash('err', 'A run is in progress. Wait or press Stop, then send again.'); return; }
    if (parsed.length > 0 && !window.confirm('Bulk Check already has ' + parsed.length + ' strategies. Replace them with ' + items.length + ' from "' + (d.label || 'Portfolio') + '"?')) return;
    const list = items.slice(0, MAX_STRATEGIES).map((it, i) => {
      const txt = String(it.text || '').trim();
      const base = parseStrategies(txt)[0] || { entry: '', exit: '', mtmSL: 0, mtmTP: 0, slip: null, legs: [], warn: [], name: '' };
      const per = extractPeriod(txt) || {};
      return { ...base, no: i + 1, raw: txt, ticker: detectIndex(txt), pFrom: per.from || '', pTo: per.to || '' };
    });
    setText(list.map((s) => s.raw).join('\n\n'));
    setParsed(list);
    setRows({}); setSel(new Set()); setPage(0); setStatusF('all'); setIndexF('all'); setSearch(''); setScope('all'); setDetailNo(null);
    const froms = list.map((s) => s.pFrom).filter(Boolean).sort();
    const tos = list.map((s) => s.pTo).filter(Boolean).sort();
    if (froms.length) setFromDate(froms[0]);
    if (tos.length) setToDate(tos[tos.length - 1]);
    setDateMode('settings');
    setOpen(true);
    flash('ok', 'Loaded ' + list.length + ' strateg' + (list.length === 1 ? 'y' : 'ies') + ' from "' + (d.label || 'Portfolio') + '". Now set the From / To dates in step 2 (they apply to every strategy), then press Run.' + (d.skipped ? ' ' + d.skipped + ' had no saved prompt and were skipped.' : ''));
  };
  useEffect(() => {
    const h = (e) => { if (loadRef.current) loadRef.current(e.detail); };
    window.addEventListener('algosay-bulk-load', h);
    return () => window.removeEventListener('algosay-bulk-load', h);
  }, []);'''))

pv2 = apply(pv, PV, "PortfolioView")
bk2 = apply(bk, BK, "BulkStrategyRunner")

for p, raw in ((pv_path, pv_raw), (bk_path, bk_raw)):
    bak = p + ".bak_bulkv6"
    if not os.path.exists(bak):
        with open(bak, "w", encoding="utf-8", newline="") as f:
            f.write(raw)

for p, s, crlf in ((pv_path, pv2, pv_crlf), (bk_path, bk2, bk_crlf)):
    with open(p, "w", encoding="utf-8", newline="") as f:
        f.write(s.replace("\n", "\r\n") if crlf else s)
    print("PATCHED OK:", p)
print("BACKUPS   : *.bak_bulkv6")
