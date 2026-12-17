/* TIMEBASKET_V3 - StockMock style BASKETS sidebar: folders > baskets, search, drag and drop, rename, move, delete. */
import React, { useState } from 'react';

const BG = '#131A3A'; // TBUI_V2
const HEAD = '#26306B';
const INK = '#1E1B4B';
const Ico = ({ d, size = 15 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const FOLDER = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';
const SLIDERS = 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4';
const TRASH = 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13';
const CHEV = 'M9 6l6 6-6 6';
const field = 'w-full rounded-md border border-white/60 bg-white px-2 py-1 text-[12px] text-slate-800 outline-none';
const link = 'rounded-md border border-white/70 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-white/20 cursor-pointer';

export default function TimeSidebar({ folders, baskets, activeId, error, onOpen, onCreateFolder, onCreateBasket, onRenameFolder, onDeleteFolder, onRenameBasket, onMoveBasket, onDeleteBasket }) {
  const [open, setOpen] = useState({});
  const [q, setQ] = useState('');
  const [add, setAdd] = useState('');
  const [name, setName] = useState('');
  const [into, setInto] = useState('');
  const [menu, setMenu] = useState('');
  const [ren, setRen] = useState('');
  const [rv, setRv] = useState('');
  const [drag, setDrag] = useState('');
  const [over, setOver] = useState('');
  const [help, setHelp] = useState(false);
  const ql = q.trim().toLowerCase();
  const groups = folders.map((f) => ({ id: f.id, name: f.name, real: true })).concat([{ id: 'none', name: 'Unfiled', real: false }]).map((g) => {
    const all = baskets.filter((b) => (g.real ? b.folder === g.id : !b.folder || !folders.some((f) => f.id === b.folder)));
    const hit = ql && String(g.name).toLowerCase().includes(ql);
    return { ...g, all, list: hit ? all : all.filter((b) => !ql || String(b.name).toLowerCase().includes(ql)) };
  }).filter((g) => !ql || g.list.length);
  const intoName = into && folders.find((f) => f.id === into) ? folders.find((f) => f.id === into).name : 'Unfiled';

  const submit = async () => {
    const nm = name.trim().slice(0, 40);
    if (!nm) return;
    if (add === 'folder') await onCreateFolder(nm); else await onCreateBasket(nm, into);
    setName(''); setAdd('');
  };
  const doRename = async (kind, id) => {
    const nm = rv.trim().slice(0, 40);
    if (nm) { if (kind === 'f') await onRenameFolder(id, nm); else await onRenameBasket(id, nm); }
    setRen(''); setMenu('');
  };
  const drop = (e, g) => {
    e.preventDefault(); setOver('');
    const id = e.dataTransfer.getData('text/plain') || drag; setDrag('');
    const to = g.real ? g.id : '';
    const b = baskets.find((x) => x.id === id);
    if (b && (b.folder || '') !== to) onMoveBasket(id, to);
  };
  const dots = (key) => (
    <button type="button" onClick={(e) => { e.stopPropagation(); setMenu(menu === key ? '' : key); setRen(''); }} className="cursor-pointer rounded px-1.5 text-[16px] font-bold leading-none text-white/80 hover:bg-white/25" title="Options">&#8942;</button>
  );
  const renameRow = (kind, id, cur) => (
    <div className="flex gap-1 px-3 pb-2">
      <input autoFocus className={field} maxLength={40} value={rv} onChange={(e) => setRv(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doRename(kind, id); if (e.key === 'Escape') setRen(''); }} />
      <button type="button" className={link} onClick={() => doRename(kind, id)}>Save</button>
      <button type="button" className={link} onClick={() => setRen('')}>x</button>
      <span className="hidden">{cur}</span>
    </div>
  );

  return (
    <aside className="w-full shrink-0 overflow-hidden rounded-xl lg:w-[272px]" style={{ background: BG }}>
      <div className="py-3 text-center text-[14px] font-bold tracking-[0.25em] text-white" style={{ background: HEAD }}>BASKETS</div>
      {/* TIMEBASKET_V7C how to use */}
      <button type="button" onClick={() => setHelp(!help)} className="flex w-full cursor-pointer items-center justify-center gap-2 border-b border-white/40 py-2 text-[12px] font-semibold text-white hover:bg-white/15">&#9654; How To Use</button>
      {help ? (
        <div className="border-b border-white/40 bg-white/90 px-4 py-3 text-[12px] text-slate-700">
          <ol className="list-decimal space-y-1 pl-4">
            <li>Click <b>+ Folder</b>, then a folder, then <b>+ Basket</b>.</li>
            <li>Basket tab: pick dates, generate strategies, Run all.</li>
            <li>Click a row to open its report. Use the pencil to edit and re-test.</li>
            <li>Click <b>Save to basket</b>. Drag baskets between folders.</li>
          </ol>
        </div>
      ) : null}
      <div className="flex items-center justify-between border-b border-white/40 px-3 py-2 text-[12px] font-semibold text-white">
        <button type="button" onClick={() => { setAdd(add === 'folder' ? '' : 'folder'); setName(''); }} className="flex cursor-pointer items-center gap-1 hover:opacity-80"><b>+</b><Ico d={FOLDER} size={14} />Folder</button>
        <button type="button" onClick={() => { setAdd(add === 'basket' ? '' : 'basket'); setName(''); }} className="flex cursor-pointer items-center gap-1 hover:opacity-80"><b>+</b>Basket</button>
        <button type="button" disabled={!activeId} onClick={() => { if (activeId && window.confirm('Delete the open basket and all its strategies?')) onDeleteBasket(activeId); }} className="flex cursor-pointer items-center gap-1 hover:opacity-80 disabled:opacity-40"><Ico d={TRASH} size={14} />Basket</button>
      </div>
      {add ? (
        <div style={{ position: 'fixed', inset: 0, zIndex: 10002, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setAdd('')}>
          <div className="w-[min(92vw,460px)] overflow-hidden rounded-lg bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 text-[14px] font-bold text-white" style={{ background: '#4F46E5' }}>{add === 'folder' ? 'Create New Folder' : 'Add Basket'}</div>
            <div className="space-y-3 p-4">
              <div>
                <div className="mb-1 text-[12px] text-slate-500">{add === 'folder' ? 'Folder Name (Max 40 characters):' : 'Basket Name (Max 40 characters):'}</div>
                <input autoFocus className="w-full rounded-md border border-slate-300 px-3 py-2 text-[13px] text-slate-800 outline-none focus:border-sky-400" maxLength={40} placeholder={add === 'folder' ? 'Enter folder name' : 'Enter basket name'} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setAdd(''); }} />
              </div>
              {add === 'basket' ? (
                <div>
                  <div className="mb-1 text-[12px] text-slate-500">Create in folder:</div>
                  <select className="w-full rounded-md border border-slate-300 px-3 py-2 text-[13px] text-slate-800" value={into} onChange={(e) => setInto(e.target.value)}>
                    <option value="">Unfiled</option>
                    {folders.map((fo) => <option key={fo.id} value={fo.id}>{fo.name}</option>)}
                  </select>
                </div>
              ) : null}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 p-3">
              <button type="button" className="rounded-md px-4 py-1.5 text-[12px] font-bold text-white" style={{ background: '#4F46E5' }} onClick={() => setAdd('')}>Cancel</button>
              <button type="button" className="rounded-md px-4 py-1.5 text-[12px] font-bold text-white disabled:opacity-50" style={{ background: '#4F46E5' }} disabled={!name.trim()} onClick={submit}>Create</button>
            </div>
          </div>
        </div>
      ) : null}
      <div className="p-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search basket" className="w-full rounded-md bg-[#F1F3F5] px-3 py-2 text-[12px] text-slate-700 outline-none" />
      </div>
      {error ? <div className="mx-3 mb-2 rounded bg-white/90 px-2 py-1 text-[11px] font-semibold text-red-700">{error}</div> : null}
      <div className="max-h-[72vh] overflow-y-auto pb-3">
        {!folders.length && !baskets.length ? (
          <div className="mx-3 mb-3 rounded-lg bg-white/90 p-3 text-[12px] text-slate-700">
            <b style={{ color: INK }}>Get started</b>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4"><li>Click <b>+ Folder</b> (example: 1 DTE)</li><li>Click the folder, then <b>+ Basket</b></li><li>Generate strategies and Save</li></ol>
          </div>
        ) : null}
        {groups.map((g) => {
          const isOpen = ql ? true : !!open[g.id];
          const fk = 'f:' + g.id;
          return (
            <div key={g.id} onDragOver={(e) => { e.preventDefault(); if (over !== g.id) setOver(g.id); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(''); }} onDrop={(e) => drop(e, g)} style={over === g.id ? { background: 'rgba(255,255,255,0.28)' } : undefined}>
              <div className="flex cursor-pointer items-center gap-2 px-3 py-2 hover:bg-white/15" onClick={() => { setOpen({ ...open, [g.id]: !open[g.id] }); setInto(g.real ? g.id : ''); }}>
                <span className="text-white"><Ico d={FOLDER} size={17} /></span>
                <span className="flex-1 truncate text-[12px] font-bold uppercase" style={{ color: '#fff' }}>{g.name} <span className="font-semibold">({g.all.length})</span></span>
                {g.real ? dots(fk) : null}
                <span className="text-white" style={{ transform: isOpen ? 'rotate(90deg)' : 'none' }}><Ico d={CHEV} size={14} /></span>
              </div>
              {menu === fk && g.real ? (
                ren === g.id ? renameRow('f', g.id, g.name) : (
                  <div className="flex gap-1 px-3 pb-2">
                    <button type="button" className={link} onClick={() => { setRen(g.id); setRv(g.name); }}>Rename</button>
                    <button type="button" className={link} onClick={() => { if (window.confirm('Delete folder "' + g.name + '"? Baskets inside are NOT deleted; they move to Unfiled.')) { onDeleteFolder(g.id); setMenu(''); } }}>Delete folder</button>
                  </div>)
              ) : null}
              {isOpen ? (g.list.length ? g.list.map((b) => {
                const on = b.id === activeId;
                const bk = 'b:' + b.id;
                return (
                  <div key={b.id} style={drag === b.id ? { opacity: 0.4 } : undefined}>
                    <div draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', b.id); e.dataTransfer.effectAllowed = 'move'; setDrag(b.id); }} onDragEnd={() => { setDrag(''); setOver(''); }}
                      onClick={() => onOpen(b.id)} className="mx-2 my-0.5 flex cursor-pointer items-center gap-2 rounded px-3 py-2 hover:bg-white/20"
                      style={on ? { background: '#EEF2FF', borderLeft: '4px solid ' + INK } : { borderLeft: '4px solid rgba(255,255,255,0.45)' }}>
                      <span style={{ color: on ? INK : '#fff' }}><Ico d={SLIDERS} size={15} /></span>
                      <span className="flex-1 truncate text-[12px] font-semibold" style={{ color: on ? INK : '#fff' }} title={b.name}>{b.name}</span>
                      <span className="text-[10px]" style={{ color: on ? '#475569' : 'rgba(255,255,255,0.85)' }}>{b.count || 0}</span>
                      {dots(bk)}
                    </div>
                    {menu === bk ? (
                      ren === b.id ? renameRow('b', b.id, b.name) : (
                        <div className="space-y-1 px-4 pb-2">
                          <div className="flex gap-1">
                            <button type="button" className={link} onClick={() => { setRen(b.id); setRv(b.name); }}>Rename</button>
                            <button type="button" className={link} onClick={() => { if (window.confirm('Delete basket "' + b.name + '" and its strategies?')) { onDeleteBasket(b.id); setMenu(''); } }}>Delete</button>
                          </div>
                          <select className={field} value={b.folder || ''} onChange={(e) => { onMoveBasket(b.id, e.target.value); setMenu(''); }}>
                            <option value="">Move to: Unfiled</option>
                            {folders.map((f) => <option key={f.id} value={f.id}>{'Move to: ' + f.name}</option>)}
                          </select>
                        </div>)
                    ) : null}
                  </div>
                );
              }) : <div className="px-6 py-2 text-[11px] text-white/85">Empty. Drag a basket here.</div>) : null}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
