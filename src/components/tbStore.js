/* TIMEBASKET_V3 - Firestore store for Time Based folders and baskets. users/{uid}/tb_folders, tb_baskets (+ parts, gzip). */
import { collection, doc, getDocs, setDoc, updateDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { gzip } from './PortfolioView';

const CH = 700000;
const MAXCH = 60; // TBBIG_V1
const MAXROWS = 2000;
const col = (uid, k) => collection(db, 'users', uid, k);
const bdoc = (uid, id) => doc(db, 'users', uid, 'tb_baskets', id);
const fromB64 = (b64) => { const s = atob(b64); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i); return out; };
export const gunzip = async (s) => {
  if (s.startsWith('RAW:')) return s.slice(4);
  const ds = new DecompressionStream('gzip');
  const w = ds.writable.getWriter();
  w.write(fromB64(s.slice(3)));
  w.close();
  return new TextDecoder().decode(await new Response(ds.readable).arrayBuffer());
};
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

export const loadIndex = async (uid) => {
  const fs = await getDocs(col(uid, 'tb_folders'));
  const bs = await getDocs(col(uid, 'tb_baskets'));
  const folders = []; const baskets = [];
  fs.forEach((d) => folders.push({ id: d.id, ...d.data() }));
  bs.forEach((d) => baskets.push({ id: d.id, ...d.data() }));
  return { folders: folders.sort(byName), baskets: baskets.sort(byName) };
};
export const createFolder = async (uid, name) => { const r = doc(col(uid, 'tb_folders')); await setDoc(r, { name, createdAt: serverTimestamp() }); return { id: r.id, name }; };
export const renameFolder = (uid, id, name) => updateDoc(doc(db, 'users', uid, 'tb_folders', id), { name });
export const deleteFolder = async (uid, id, baskets) => {
  const b = writeBatch(db);
  baskets.filter((x) => x.folder === id).forEach((x) => b.update(bdoc(uid, x.id), { folder: '' }));
  b.delete(doc(db, 'users', uid, 'tb_folders', id));
  await b.commit();
};
export const createBasket = async (uid, name, folder) => {
  const r = doc(col(uid, 'tb_baskets'));
  await setDoc(r, { name, folder: folder || '', count: 0, chunks: 0, updatedAt: serverTimestamp() });
  return { id: r.id, name, folder: folder || '', count: 0 };
};
export const renameBasket = (uid, id, name) => updateDoc(bdoc(uid, id), { name });
export const moveBasket = (uid, id, folder) => updateDoc(bdoc(uid, id), { folder: folder || '' });
export const deleteBasket = async (uid, id) => {
  const parts = await getDocs(collection(db, 'users', uid, 'tb_baskets', id, 'parts'));
  const b = writeBatch(db);
  parts.forEach((d) => b.delete(d.ref));
  b.delete(bdoc(uid, id));
  await b.commit();
};

// rows share one legs snapshot when identical, so 1000 strategies stay small
export const saveBasket = async (uid, id, rows, ctx) => {
  const sets = []; const at = new Map();
  const out = rows.map((r) => {
    const k = JSON.stringify(r.legs);
    if (!at.has(k)) { at.set(k, sets.length); sets.push(r.legs); }
    return [r.no, r.asset, r.entry, r.exit, r.sl, r.tp, r.lots, r.osl, r.otp, at.get(k), null, r.oslu || 'Rs', r.otpu || 'Rs' /* UNITS_V2 */]; // TBNORES_V1 - save strategies only, results are not saved (user runs again)
  });
  const packed = await gzip(JSON.stringify({ v: 1, sets, rows: out, ctx: ctx || null }));
  const chunks = [];
  for (let i = 0; i < packed.length; i += CH) chunks.push(packed.slice(i, i + CH));
  if (chunks.length > MAXCH) throw new Error('This basket is too large to save. Split it into two baskets.');
  const ids = chunks.map((_, i) => String(i).padStart(3, '0'));
  const old = await getDocs(collection(db, 'users', uid, 'tb_baskets', id, 'parts'));
  // TBBIG_V1: one Firestore commit is limited to about 10 MB, so parts go in batches of 6; count and stale-part cleanup are done last
  for (let i = 0; i < chunks.length; i += 6) {
    const bp = writeBatch(db);
    chunks.slice(i, i + 6).forEach((c, k) => bp.set(doc(db, 'users', uid, 'tb_baskets', id, 'parts', ids[i + k]), { i: i + k, data: c }));
    await bp.commit();
  }
  const b = writeBatch(db);
  old.forEach((d) => { if (!ids.includes(d.id)) b.delete(d.ref); });
  b.update(bdoc(uid, id), { count: rows.length, chunks: chunks.length, updatedAt: serverTimestamp() });
  await b.commit();
};
export const loadBasket = async (uid, id) => {
  const snap = await getDocs(collection(db, 'users', uid, 'tb_baskets', id, 'parts'));
  const parts = [];
  snap.forEach((d) => parts.push(d.data()));
  if (!parts.length) return { rows: [], ctx: null };
  parts.sort((a, b) => a.i - b.i);
  const data = JSON.parse(await gunzip(parts.map((p) => p.data).join('')));
  return {
    ctx: data.ctx || null,
    rows: (data.rows || []).map((a) => ({ no: a[0], asset: a[1], entry: a[2], exit: a[3], sl: a[4], tp: a[5], lots: a[6], osl: a[7], otp: a[8], oslu: a[11] || 'Rs', otpu: a[12] || 'Rs', legs: data.sets[a[9]], res: a[10] || null, before: null, why: '' })),
  };
};
export const appendRows = async (uid, id, newRows, ctx) => {
  const d = await loadBasket(uid, id);
  if (d.rows.length + newRows.length > MAXROWS) throw new Error('A basket can hold ' + MAXROWS + ' strategies.');
  let next = d.rows.reduce((m, r) => Math.max(m, r.no), 0);
  const same = !d.rows.length || !d.ctx || (d.ctx.from === ctx.from && d.ctx.to === ctx.to);
  const add = newRows.map((r) => { next += 1; return { ...r, no: next, res: same ? r.res : null }; });
  await saveBasket(uid, id, d.rows.concat(add), d.rows.length && d.ctx ? d.ctx : ctx);
  return { count: d.rows.length + add.length, cleared: !same };
};
