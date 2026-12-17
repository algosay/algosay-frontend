/* TIMEBASKET_V6 - save Time Based strategies into the Portfolio (users/{uid}/portfolio_runs), same format the Portfolio screen reads. */
import { collection, doc, getDocs, writeBatch, serverTimestamp, getCountFromServer } from 'firebase/firestore';
import { db } from '../firebase';
import { gzip, fpHash } from './PortfolioView';

const CH = 700000;

export const pfCount = async (uid) => (await getCountFromServer(collection(db, 'users', uid, 'portfolio_runs'))).data().count;

export const pfFolders = async (uid) => {
  const snap = await getDocs(collection(db, 'users', uid, 'portfolio_folders'));
  const out = [];
  snap.forEach((d) => out.push({ id: d.id, ...d.data() }));
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
};

// run = { name, summary, payload } rebuilt by the backend (rebuildOnly), text = strategy prompt
export const savePfRun = async (uid, run, name, folderId, text) => {
  const sm0 = run && run.summary;
  const payload = run && run.payload;
  if (!sm0 || !payload || !(payload.trades || []).length) throw new Error('No trades to save.');
  if (!sm0.ticker || !sm0.start) throw new Error('The rebuilt report has no summary fields (ticker, start). Send this message to Claude.');
  const sm = { ...sm0 };
  if (!sm.strategyText) sm.strategyText = text;
  delete sm.defaultName;
  const docId = 'run_' + (sm.recordId || 'x') + '_' + fpHash([sm.ticker, sm.start, sm.end, sm.tradesCount, Math.round(sm.totalPnl), sm.strategyText].join('|')) + (folderId ? '_f' + folderId : '');
  const packed = await gzip(JSON.stringify(payload));
  const chunks = [];
  for (let i = 0; i < packed.length; i += CH) chunks.push(packed.slice(i, i + CH));
  if (chunks.length > 12) throw new Error('This backtest is too large to save. Try a shorter period.');
  const base = ['users', uid, 'portfolio_runs', docId];
  const ids = chunks.map((_, i) => String(i).padStart(3, '0'));
  const old = await getDocs(collection(db, ...base, 'parts'));
  const clean = JSON.parse(JSON.stringify({ ...sm, name: String(name).slice(0, 80), folder: folderId || '', version: 2, chunks: chunks.length }));
  const batch = writeBatch(db);
  old.forEach((d) => { if (!ids.includes(d.id)) batch.delete(d.ref); });
  batch.set(doc(db, ...base), { ...clean, savedAt: serverTimestamp() });
  chunks.forEach((c, i) => batch.set(doc(db, ...base, 'parts', ids[i]), { i, data: c }));
  await batch.commit();
};
