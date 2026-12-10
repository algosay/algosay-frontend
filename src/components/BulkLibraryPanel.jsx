// [BULKLIB_V3] Bulk strategies library with Portfolio-style folders:
// new / rename / remove / delete folders, search, select, move, rename, delete, send to Bulk Check
import React, { useState, useEffect, useMemo } from 'react';
import { collection, doc, getDocs, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db, auth, getBulkStrategies, deleteStrategiesMany } from '../firebase';

const UNF = 'Unfiled';
const NAVY = '#0F1B2D';
const btn = 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const btnDanger = 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-rose-300 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const btnMain = 'px-3 py-1.5 text-xs font-semibold rounded-lg text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const inp = 'px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white outline-none focus:border-indigo-400';

const fKey = (s) => (s && s.folder ? String(s.folder) : '');
const fLabel = (k) => k || UNF;
const sName = (s) => (s && (s.name || (s.data && (s.data.name || s.data.strategyName)))) || 'Untitled strategy';
const sPrompt = (s) => String((s && ((s.data && s.data.aiPrompt) || s.prompt || s.text)) || '').trim();
const sAt = (s) => (s && s.createdAt && s.createdAt.seconds) || 0;
const fmtD = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const sRef = (uid, s) => doc(db, 'users', uid, s._coll === 'saved_strategies' ? 'saved_strategies' : 'bulk_strategies', s.id);

async function runOps(ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    ops.slice(i, i + 400).forEach((fn) => fn(b));
    await b.commit();
  }
}

const FolderIcon = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="#FBBF24" stroke="#D97706" strokeWidth="1.2"><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
);

export default function BulkLibraryPanel({ onClose, onLoad, onChanged }) {
  const uid = auth.currentUser ? auth.currentUser.uid : '';
  const [list, setList] = useState([]);
  const [fdocs, setFdocs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [openF, setOpenF] = useState(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(() => new Set());
  const [fSel, setFSel] = useState(() => new Set());
  const [fMode, setFMode] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newF, setNewF] = useState('');
  const [renF, setRenF] = useState(null);
  const [renFVal, setRenFVal] = useState('');
  const [renS, setRenS] = useState('');
  const [renSVal, setRenSVal] = useState('');
  const [menu, setMenu] = useState(null);

  const load = async () => {
    if (!uid) return;
    setLoading(true);
    try { setList(await getBulkStrategies(uid)); } catch (e) { setErr('Could not load: ' + ((e && e.message) || e)); }
    try {
      const snap = await getDocs(collection(db, 'users', uid, 'bulk_folders'));
      const a = [];
      snap.forEach((d) => a.push({ id: d.id, ...d.data() }));
      setFdocs(a);
    } catch (e) { /* folder docs are optional */ }
    setLoading(false);
  };
  useEffect(() => { load(); }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const folders = useMemo(() => {
    const m = {};
    const add = (k) => { if (!m[k]) m[k] = { key: k, n: 0, at: 0, docs: [] }; return m[k]; };
    fdocs.forEach((d) => { const k = String(d.name || ''); if (!k) return; const o = add(k); o.docs.push(d); o.at = Math.max(o.at, (d.createdAt && d.createdAt.seconds) || 0); });
    list.forEach((s) => { const o = add(fKey(s)); o.n += 1; o.at = Math.max(o.at, sAt(s)); });
    return Object.values(m).sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : b.at - a.at));
  }, [list, fdocs]);

  const done = async (m) => {
    setBusy(''); setSel(new Set()); setFSel(new Set()); setMenu(null);
    if (m) { setMsg(m); setErr(''); }
    await load();
    if (onChanged) onChanged();
  };
  const fail = (e) => { setBusy(''); setErr((e && e.message) || String(e)); };
  const toggleIn = (setter, id) => setter((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const itemsOf = (key) => list.filter((s) => fKey(s) === key);

  const createFolder = async (nm0) => {
    const nm = String(nm0 || '').trim().slice(0, 50);
    if (!nm || !uid) return null;
    if (nm.toLowerCase() === UNF.toLowerCase()) { setErr('"Unfiled" is reserved. Pick another name.'); return null; }
    const ex = folders.find((f) => f.key.toLowerCase() === nm.toLowerCase());
    if (ex) return ex.key;
    const b = writeBatch(db);
    b.set(doc(collection(db, 'users', uid, 'bulk_folders')), { name: nm, createdAt: serverTimestamp() });
    await b.commit();
    return nm;
  };
  const addFolder = async () => {
    try {
      const k = await createFolder(newF);
      if (k === null) return;
      setAdding(false); setNewF('');
      await done('Folder "' + k + '" is ready.');
    } catch (e) { fail(e); }
  };

  const renameFolder = async (key, nm0) => {
    const nm = String(nm0 || '').trim().slice(0, 50);
    if (!nm || nm === key) { setRenF(null); return; }
    if (nm.toLowerCase() === UNF.toLowerCase()) { setErr('"Unfiled" is reserved. Pick another name.'); return; }
    if (folders.some((f) => f.key !== key && f.key.toLowerCase() === nm.toLowerCase())) { setErr('Folder already exists: ' + nm); return; }
    setBusy('Renaming folder...');
    try {
      const ops = itemsOf(key).map((s) => (b) => b.update(sRef(uid, s), { folder: nm }));
      const f = folders.find((x) => x.key === key);
      if (f && f.docs.length) f.docs.forEach((d) => ops.push((b) => b.update(doc(db, 'users', uid, 'bulk_folders', d.id), { name: nm })));
      else ops.push((b) => b.set(doc(collection(db, 'users', uid, 'bulk_folders')), { name: nm, createdAt: serverTimestamp() }));
      await runOps(ops);
      setRenF(null);
      if (openF === key) setOpenF(nm);
      await done('Folder renamed to "' + nm + '".');
    } catch (e) { fail(e); }
  };

  const removeFolders = async (keys0) => {
    const keys = keys0.filter((k) => k !== '');
    if (!keys.length) return;
    const items = list.filter((s) => keys.includes(fKey(s)));
    if (!window.confirm('Remove ' + keys.length + ' folder' + (keys.length === 1 ? '' : 's') + '? The ' + items.length + ' strateg' + (items.length === 1 ? 'y' : 'ies') + ' inside move to Unfiled (they are NOT deleted).')) return;
    setBusy('Removing folders...');
    try {
      const ops = items.map((s) => (b) => b.update(sRef(uid, s), { folder: '' }));
      fdocs.filter((d) => keys.includes(String(d.name || ''))).forEach((d) => ops.push((b) => b.delete(doc(db, 'users', uid, 'bulk_folders', d.id))));
      await runOps(ops);
      if (openF !== null && keys.includes(openF)) setOpenF(null);
      setFMode(false);
      await done(keys.length + ' folder(s) removed. Strategies moved to Unfiled.');
    } catch (e) { fail(e); }
  };

  const deleteFolders = async (keys) => {
    if (!keys.length) return;
    const items = list.filter((s) => keys.includes(fKey(s)));
    const fd = fdocs.filter((d) => keys.includes(String(d.name || '')));
    if (!window.confirm('Permanently delete ' + keys.length + ' folder' + (keys.length === 1 ? '' : 's') + ' and the ' + items.length + ' strateg' + (items.length === 1 ? 'y' : 'ies') + ' inside? This cannot be undone.')) return;
    setBusy('Deleting ' + items.length + ' strategies...');
    try {
      if (items.length) {
        const r = await deleteStrategiesMany(uid, items);
        if (!r || !r.success) throw new Error((r && r.error) || 'delete failed');
      }
      await runOps(fd.map((d) => (b) => b.delete(doc(db, 'users', uid, 'bulk_folders', d.id))));
      if (openF !== null && keys.includes(openF)) setOpenF(null);
      setFMode(false);
      await done(keys.length + ' folder(s) and ' + items.length + ' strateg' + (items.length === 1 ? 'y' : 'ies') + ' deleted.');
    } catch (e) { fail(e); }
  };

  const deleteStrats = async (items) => {
    if (!items.length) return;
    if (!window.confirm('Permanently delete ' + items.length + ' strateg' + (items.length === 1 ? 'y' : 'ies') + '? This cannot be undone.')) return;
    setBusy('Deleting ' + items.length + '...');
    try {
      const r = await deleteStrategiesMany(uid, items);
      if (!r || !r.success) throw new Error((r && r.error) || 'delete failed');
      await done(items.length + ' deleted.');
    } catch (e) { fail(e); }
  };

  const moveStrats = async (items, target0) => {
    if (!items.length) return;
    let target = target0;
    if (target === '__new__') {
      const nm = window.prompt('New folder name');
      if (!nm) return;
      try { target = await createFolder(nm); } catch (e) { fail(e); return; }
      if (target === null) return;
    }
    setBusy('Moving ' + items.length + '...');
    try {
      await runOps(items.map((s) => (b) => b.update(sRef(uid, s), { folder: target })));
      await done(items.length + ' moved to "' + fLabel(target) + '".');
    } catch (e) { fail(e); }
  };

  const renameStrat = async (s, nm0) => {
    const nm = String(nm0 || '').trim().slice(0, 60);
    if (!nm || nm === sName(s)) { setRenS(''); return; }
    setBusy('Renaming...');
    try {
      await runOps([(b) => b.update(sRef(uid, s), { name: nm })]);
      setRenS('');
      await done('Renamed to "' + nm + '".');
    } catch (e) { fail(e); }
  };

  const sendToBulk = (items, label) => {
    const its = items.filter((s) => sPrompt(s)).map((s) => ({ text: sPrompt(s), name: sName(s), at: sAt(s) }));
    if (!its.length) { setErr('None of these has a saved prompt.'); return; }
    window.dispatchEvent(new CustomEvent('algosay-bulk-load', { detail: { items: its, label, skipped: items.length - its.length } }));
    if (onClose) onClose();
  };
  const promptsText = (items) => items.map((s) => sPrompt(s)).filter(Boolean).join('\n\n');
  const copyItems = async (items) => {
    try { await navigator.clipboard.writeText(promptsText(items)); setMsg(items.length + ' prompt(s) copied.'); } catch (e) { setErr('Copy failed.'); }
  };
  const downloadItems = (items, nm) => {
    const blob = new Blob([promptsText(items)], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = String(nm || 'bulk_strategies').replace(/[^\w\- ]+/g, '_') + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const loadOne = (s) => {
    if (onLoad) onLoad({ ...s, isDefault: true, prompt: sPrompt(s), name: sName(s) });
    if (onClose) onClose();
  };

  const ql = q.trim().toLowerCase();
  const hit = (s) => !ql || (sName(s) + ' ' + sPrompt(s)).toLowerCase().includes(ql);
  const shownFolders = folders.filter((f) => !ql || fLabel(f.key).toLowerCase().includes(ql) || list.some((s) => fKey(s) === f.key && hit(s)));
  const inFolder = openF === null ? [] : list.filter((s) => fKey(s) === openF && hit(s)).sort((a, b) => sAt(b) - sAt(a));
  const selItems = inFolder.filter((s) => sel.has(s.id));
  const allOn = inFolder.length > 0 && inFolder.every((s) => sel.has(s.id));
  const allFolderOn = shownFolders.length > 0 && shownFolders.every((f) => fSel.has(f.key));
  const moveOptions = (exceptKey) => folders.filter((f) => f.key !== exceptKey).map((f) => <option key={'f:' + f.key} value={'f:' + f.key}>{fLabel(f.key)}</option>);
  const onMovePick = (items) => (e) => { const v = e.target.value; if (!v) return; moveStrats(items, v === '__new__' ? '__new__' : v.slice(2)); };

  if (!uid) return <div className="p-6 mb-6 bg-white rounded-xl border border-slate-200 text-sm text-slate-500">Please log in to see Bulk strategies.</div>;

  const banner = (
    <>
      {err ? <div className="mb-2 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"><span className="flex-1">{err}</span><button type="button" className="font-bold cursor-pointer" onClick={() => setErr('')}>x</button></div> : null}
      {msg ? <div className="mb-2 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700"><span className="flex-1">{msg}</span><button type="button" className="font-bold cursor-pointer" onClick={() => setMsg('')}>x</button></div> : null}
      {busy ? <div className="mb-2 text-xs font-semibold text-indigo-700">{busy}</div> : null}
    </>
  );

  const renameBox = (val, setVal, onSave, onCancel, max) => (
    <div className="flex flex-1 gap-1.5">
      <input autoFocus value={val} maxLength={max} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onSave(); if (e.key === 'Escape') onCancel(); }} className={inp + ' flex-1 min-w-0'} />
      <button type="button" className={btnMain} style={{ background: NAVY }} disabled={!!busy} onClick={onSave}>Save</button>
      <button type="button" className={btn} onClick={onCancel}>Cancel</button>
    </div>
  );

  if (openF === null) {
    return (
      <div className="mb-6">
        {banner}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search folder, strategy name or prompt" className={inp + ' w-72'} />
          <span className="text-xs text-slate-500">{folders.length} folder(s) | {list.length} strategies</span>
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" className={btnMain} style={{ background: NAVY }} onClick={() => { setAdding((v) => !v); setNewF(''); }}>+ New folder</button>
            <button type="button" className={btn} disabled={!folders.length} onClick={() => { setFMode((v) => !v); setFSel(new Set()); }}>{fMode ? 'Done selecting' : 'Select folders'}</button>
            <button type="button" className={btn} disabled={loading} onClick={load}>Refresh</button>
          </div>
        </div>
        {adding ? (
          <div className="flex max-w-md gap-2 mb-3 p-2 bg-white rounded-lg border border-slate-200">
            {renameBox(newF, setNewF, addFolder, () => setAdding(false), 50)}
          </div>
        ) : null}
        {fMode ? (
          <div className="flex flex-wrap items-center gap-2 mb-3 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs">
            <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer"><input type="checkbox" checked={allFolderOn} onChange={() => setFSel(allFolderOn ? new Set() : new Set(shownFolders.map((f) => f.key)))} />Select all folders</label>
            <span className="text-slate-500">{fSel.size} selected</span>
            <button type="button" className={btn} disabled={!fSel.size || !!busy} onClick={() => removeFolders(Array.from(fSel))}>Remove folders (keep strategies)</button>
            <button type="button" className={btnDanger} disabled={!fSel.size || !!busy} onClick={() => deleteFolders(Array.from(fSel))}>Delete folders + strategies</button>
          </div>
        ) : null}
        {loading ? <div className="py-10 text-center text-sm text-slate-500">Loading...</div> : null}
        {!loading && !shownFolders.length ? (
          <div className="flex flex-col items-center justify-center py-20 bg-white rounded-xl border border-slate-200">
            <p className="font-semibold text-lg" style={{ color: NAVY }}>{ql ? 'Nothing matches the search' : 'No bulk strategies yet'}</p>
            <p className="text-slate-500 mt-1 text-sm">In Bulk Check press "Save all", pick "Single strategies" and give a folder name.</p>
          </div>
        ) : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {shownFolders.map((f) => (
            <div key={'f:' + f.key} className={'p-4 bg-white rounded-xl border transition-all ' + (fSel.has(f.key) ? 'border-indigo-300 bg-indigo-50/40' : 'border-slate-200 hover:border-indigo-300 hover:shadow-[0_6px_20px_rgba(15,27,45,0.08)]')}>
              <div className="flex items-center gap-3">
                {fMode ? <input type="checkbox" className="h-4 w-4 cursor-pointer" checked={fSel.has(f.key)} onChange={() => toggleIn(setFSel, f.key)} /> : null}
                <button type="button" onClick={() => { setOpenF(f.key); setSel(new Set()); setQ(''); setMenu(null); }} className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer">
                  <FolderIcon />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold" style={{ color: NAVY }}>{fLabel(f.key)}</div>
                    <div className="text-xs text-slate-500">{f.n} strateg{f.n === 1 ? 'y' : 'ies'}{f.at ? ' | ' + fmtD(f.at) : ''}</div>
                  </div>
                </button>
                <button type="button" className={btn + ' !px-2'} title="Folder options" onClick={() => setMenu(menu === f.key ? null : f.key)}>...</button>
              </div>
              {renF === f.key ? <div className="mt-2 flex">{renameBox(renFVal, setRenFVal, () => renameFolder(f.key, renFVal), () => setRenF(null), 50)}</div> : null}
              {menu === f.key ? (
                <div className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2">
                  <button type="button" className={btn} onClick={() => { setOpenF(f.key); setSel(new Set()); setQ(''); setMenu(null); }}>Open</button>
                  <button type="button" className={btn} onClick={() => { setRenF(f.key); setRenFVal(f.key); setMenu(null); }}>Rename</button>
                  <button type="button" className={btn} disabled={!f.n} onClick={() => sendToBulk(itemsOf(f.key), fLabel(f.key))}>Send to Bulk Check</button>
                  <button type="button" className={btn} disabled={!f.n} onClick={() => downloadItems(itemsOf(f.key), fLabel(f.key))}>Download prompts</button>
                  {f.key ? <button type="button" className={btn} disabled={!!busy} onClick={() => removeFolders([f.key])}>Remove folder</button> : null}
                  <button type="button" className={btnDanger} disabled={!!busy} onClick={() => deleteFolders([f.key])}>Delete folder + strategies</button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const fInfo = folders.find((f) => f.key === openF);
  return (
    <div className="mb-6">
      {banner}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button type="button" className={btn} onClick={() => { setOpenF(null); setSel(new Set()); setQ(''); setRenF(null); }}>&larr; All folders</button>
        {renF === openF ? (
          <div className="flex min-w-[280px]">{renameBox(renFVal, setRenFVal, () => renameFolder(openF, renFVal), () => setRenF(null), 50)}</div>
        ) : (
          <>
            <FolderIcon />
            <span className="text-base font-semibold" style={{ color: NAVY }}>{fLabel(openF)}</span>
            <button type="button" className={btn} onClick={() => { setRenF(openF); setRenFVal(openF); }}>Rename folder</button>
          </>
        )}
        <span className="text-xs text-slate-500">{fInfo ? fInfo.n : 0} strategies</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" className={btnMain} style={{ background: '#059669' }} disabled={!inFolder.length} onClick={() => sendToBulk(inFolder, fLabel(openF))}>Send all to Bulk Check</button>
          <button type="button" className={btn} disabled={!inFolder.length} onClick={() => downloadItems(inFolder, fLabel(openF))}>Download prompts</button>
          {openF ? <button type="button" className={btn} disabled={!!busy} onClick={() => removeFolders([openF])}>Remove folder</button> : null}
          <button type="button" className={btnDanger} disabled={!!busy} onClick={() => deleteFolders([openF])}>Delete folder + strategies</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in this folder" className={inp + ' w-56'} />
        <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(inFolder.map((s) => s.id)))} />Select all ({inFolder.length})</label>
        <span className="text-slate-500">{selItems.length} selected</span>
        {selItems.length ? (
          <>
            <select value="" onChange={onMovePick(selItems)} className={inp}>
              <option value="">Move selected to...</option>
              {moveOptions(openF)}
              <option value="__new__">+ New folder...</option>
            </select>
            <button type="button" className={btn} onClick={() => sendToBulk(selItems, fLabel(openF) + ' (selected)')}>Send selected to Bulk Check</button>
            <button type="button" className={btn} onClick={() => copyItems(selItems)}>Copy prompts</button>
            <button type="button" className={btnDanger} disabled={!!busy} onClick={() => deleteStrats(selItems)}>Delete selected ({selItems.length})</button>
            <button type="button" className={btn} onClick={() => setSel(new Set())}>Clear</button>
          </>
        ) : null}
      </div>
      {!inFolder.length ? <div className="py-16 text-center bg-white rounded-xl border border-slate-200 text-sm text-slate-500">{ql ? 'No strategy matches the search.' : 'This folder is empty.'}</div> : null}
      <div className="space-y-2">
        {inFolder.map((s, i) => (
          <div key={s.id} className={'flex flex-wrap items-start gap-3 p-3 rounded-xl border ' + (sel.has(s.id) ? 'border-indigo-300 bg-indigo-50/40' : 'border-slate-200 bg-white')}>
            <input type="checkbox" className="mt-1 h-4 w-4 cursor-pointer" checked={sel.has(s.id)} onChange={() => toggleIn(setSel, s.id)} />
            <div className="min-w-0 flex-1">
              {renS === s.id ? (
                <div className="flex">{renameBox(renSVal, setRenSVal, () => renameStrat(s, renSVal), () => setRenS(''), 60)}</div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-slate-400">#{i + 1}</span>
                  <span className="truncate text-sm font-semibold" style={{ color: NAVY }}>{sName(s)}</span>
                  <span className="text-[11px] text-slate-400">{fmtD(sAt(s))}</span>
                </div>
              )}
              <div className="mt-1 line-clamp-2 whitespace-pre-line text-xs text-slate-500">{sPrompt(s) ? sPrompt(s).slice(0, 400) : 'No prompt saved.'}</div>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
              <button type="button" className={btn} disabled={!sPrompt(s)} onClick={() => loadOne(s)}>Load</button>
              <button type="button" className={btn} onClick={() => { setRenS(s.id); setRenSVal(sName(s)); }}>Rename</button>
              <select value="" onChange={onMovePick([s])} className={inp}>
                <option value="">Move...</option>
                {moveOptions(openF)}
                <option value="__new__">+ New folder...</option>
              </select>
              <button type="button" className={btnDanger} disabled={!!busy} onClick={() => deleteStrats([s])}>Delete</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
