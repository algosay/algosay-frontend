import React, { useState } from 'react';

// [batch_queue v2] strategy queue panel: load many, parse all, open in builder, run all, see results
const API = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';
const PAGE = 25;
const inr = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString('en-IN') : '-');
const BADGE = {
  pending: 'bg-slate-100 text-slate-600',
  opened: 'bg-sky-50 text-sky-700',
  parsing: 'bg-amber-50 text-amber-700',
  running: 'bg-indigo-50 text-indigo-700',
  done: 'bg-emerald-50 text-emerald-700',
  needs_info: 'bg-orange-50 text-orange-700',
  error: 'bg-red-50 text-red-700'
};
const FILTERS = [['all', 'All'], ['pending', 'Pending'], ['done', 'Done'], ['issues', 'Issues']];
const isIssue = (r) => r.status === 'error' || r.status === 'needs_info';
const isPending = (r) => r.status === 'pending' || r.status === 'opened';

export const QueueLink = ({ logic }) => {
  const it = (logic.queue || []).find((x) => x.id === logic.activeQueueId);
  if (!it) return null;
  return (
    <div id="queue-link" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-[12px] text-sky-800">
      <span className="font-semibold">Builder is linked to strategy #{it.n}</span>
      <span className="text-sky-700">{it.label}</span>
      <span className="text-sky-700">
        {it.status === 'done'
          ? 'Result saved in the list: Net Rs ' + inr(it.net)
          : 'Analyze logic, check the legs, then Run backtest. The result will be saved in the list.'}
      </span>
      <button type="button" onClick={logic.unlinkQueue} className="ml-auto cursor-pointer font-semibold text-sky-900 underline">Unlink</button>
    </div>
  );
};

const BatchQueue = ({ logic }) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [sortNet, setSortNet] = useState(false);
  const [page, setPage] = useState(0);

  const q = logic.queue || [];
  const busy = !!logic.queueBusy;
  const nDone = q.filter((r) => r.status === 'done').length;
  const nPending = q.filter(isPending).length;
  const nIssues = q.filter(isIssue).length;
  const doneRows = q.filter((r) => r.status === 'done');
  const profitable = doneRows.filter((r) => (r.net || 0) > 0).length;
  const totalNet = doneRows.reduce((s, r) => s + (r.net || 0), 0);
  const found = (text.match(/Entry Rule\s*:/gi) || []).length || (text.trim() ? 1 : 0);
  const pct = logic.progress && logic.progress.percent ? Math.round(logic.progress.percent) : 0;

  let list = q.filter((r) => {
    if (filter === 'pending' && !isPending(r)) return false;
    if (filter === 'done' && r.status !== 'done') return false;
    if (filter === 'issues' && !isIssue(r)) return false;
    if (search.trim()) {
      const s = search.trim().toLowerCase();
      if (!(String(r.label).toLowerCase().includes(s) || String(r.raw || '').toLowerCase().includes(s) || String(r.n) === s)) return false;
    }
    return true;
  });
  if (sortNet) list = [...list].sort((a, b) => (b.status === 'done' ? b.net : -1e18) - (a.status === 'done' ? a.net : -1e18));
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const shown = list.slice(cur * PAGE, cur * PAGE + PAGE);

  const onFile = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => setText(String(r.result || ''));
    r.readAsText(f);
  };

  const load = (append) => {
    const n = logic.loadQueue(text, append);
    if (!n) { alert('No strategy found in the text.'); return; }
    setText('');
    setPage(0);
  };

  const downloadCsv = () => {
    const head = ['#', 'Strategy', 'Status', 'Trades', 'Days', 'Net PnL', 'Gross PnL', 'Win %', 'Max DD', 'Parsed', 'Note'];
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, "'").replace(/\n/g, ' / ') + '"';
    const lines = [head.join(',')];
    q.forEach((r) => {
      lines.push([
        r.n, esc(r.label), r.status, r.trades ?? '', r.days ?? '',
        r.net !== undefined ? Math.round(r.net) : '', r.gross !== undefined ? Math.round(r.gross) : '',
        r.winPct !== undefined ? r.winPct.toFixed(1) : '', r.maxDD !== undefined ? Math.round(r.maxDD) : '',
        esc(r.parsedText), esc(r.message)
      ].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'strategy_queue.csv';
    a.click();
  };

  const btn = 'h-9 px-3.5 rounded-md text-[12px] font-semibold cursor-pointer border border-[#C3CAD6] bg-white';
  const btnOff = 'h-9 px-3.5 rounded-md text-[12px] font-semibold bg-[#E9EDF2] text-[#9AA4B5] cursor-not-allowed';

  return (
    <div className="mb-4 rounded-lg border border-[#DDE2E9] bg-white">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left">
        <span className="text-[13px] font-semibold text-[#121A2B]">
          Strategy queue (many strategies)
          {q.length > 0 ? <span className="ml-2 font-normal text-[#5B667A]">{nDone} done / {q.length} total</span> : null}
        </span>
        <span className="text-[11px] text-[#5B667A]">{open ? 'Hide' : 'Open'}</span>
      </button>

      {open && (
        <div className="border-t border-[#EEF1F5] px-4 pb-4">
          <p className="mb-2 mt-2 text-[11px] text-[#5B667A]">
            Paste the common header once, then every block starting with "Entry Rule:". Use "Open in builder" to check a strategy in the normal UI, or "Run all" to run the pending ones one by one.
            The list is saved in this browser. Do not use the normal Run button while Run all is running.
          </p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder="Asset & Timeframe: Sensex | ... Period (for all strategies): 01.11.2026 to 27.11.2026 ... Entry Rule: ..."
            className="w-full rounded-md border border-[#C9D1DD] p-3 text-[12px] outline-none focus:border-indigo-400"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input type="file" accept=".txt,text/plain" onChange={onFile} className="text-[11px]" />
            <span className="text-[11px] text-[#5B667A]">{found} found in the box</span>
            <button type="button" disabled={!text.trim() || busy} onClick={() => load(false)} className={!text.trim() || busy ? btnOff : btn}>Load list (replace)</button>
            <button type="button" disabled={!text.trim() || busy || q.length === 0} onClick={() => load(true)} className={!text.trim() || busy || q.length === 0 ? btnOff : btn}>Add to list</button>
          </div>

          {q.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy || nPending === 0} onClick={logic.parseQueue} className={busy || nPending === 0 ? btnOff : btn}>Parse all (no credits)</button>
                {busy ? (
                  <button type="button" onClick={logic.stopQueue} className="h-9 cursor-pointer rounded-md bg-red-600 px-3.5 text-[12px] font-semibold text-white">Stop after current</button>
                ) : (
                  <button type="button" disabled={nPending === 0 || !logic.user} onClick={logic.runQueueAll}
                    className={nPending === 0 || !logic.user ? btnOff : 'h-9 cursor-pointer rounded-md bg-[#1F9D6B] px-3.5 text-[12px] font-semibold text-white'}>
                    Run all pending ({nPending})
                  </button>
                )}
                <button type="button" onClick={downloadCsv} className={btn}>CSV</button>
                <button type="button" onClick={() => setSortNet(!sortNet)} className={btn}>{sortNet ? 'Original order' : 'Sort by Net PnL'}</button>
                <button type="button" disabled={busy} onClick={logic.clearQueue} className={busy ? btnOff : btn}>Clear list</button>
                {busy ? <span className="text-[11.5px] font-semibold text-indigo-700">{logic.queueBusy === 'parse' ? 'Parsing...' : 'Running... ' + (pct ? pct + '%' : '')}</span> : null}
              </div>

              <p className="mb-2 text-[12px] font-semibold text-[#121A2B]">
                Done {nDone} / {q.length} | Pending {nPending} | Issues {nIssues} | Profitable {profitable} | Total net Rs {inr(totalNet)}
              </p>
              <div className="mb-2 h-2 w-full overflow-hidden rounded-full bg-[#E9EDF2]">
                <div className="h-full rounded-full bg-[#1F9D6B]" style={{ width: (q.length ? (nDone / q.length) * 100 : 0) + '%' }} />
              </div>

              <div className="mb-2 flex flex-wrap items-center gap-2">
                {FILTERS.map((f) => (
                  <button key={f[0]} type="button" onClick={() => { setFilter(f[0]); setPage(0); }}
                    className={'cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ' + (filter === f[0] ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-500')}>
                    {f[1]}
                  </button>
                ))}
                <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Search time, leg or #"
                  className="ml-auto h-7 w-48 rounded-md border border-[#C3CAD6] px-2 text-[11.5px] outline-none focus:border-indigo-400" />
              </div>

              <div className="overflow-x-auto rounded-md border border-[#E9EDF2]">
                <table className="w-full text-[11.5px]">
                  <thead className="bg-[#F7F8FA] text-[#5B667A]">
                    <tr>
                      <th className="px-2 py-1.5 text-left">#</th>
                      <th className="px-2 py-1.5 text-left">Strategy</th>
                      <th className="px-2 py-1.5 text-left">Parsed by AI (check)</th>
                      <th className="px-2 py-1.5 text-left">Status</th>
                      <th className="px-2 py-1.5 text-right">Trades</th>
                      <th className="px-2 py-1.5 text-right">Net PnL</th>
                      <th className="px-2 py-1.5 text-right">Win %</th>
                      <th className="px-2 py-1.5 text-right">Max DD</th>
                      <th className="px-2 py-1.5 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id} className={'align-top border-t border-[#EEF1F5] ' + (r.id === logic.activeQueueId ? 'bg-sky-50' : '')}>
                        <td className="px-2 py-1.5">{r.n}</td>
                        <td className="px-2 py-1.5">
                          <div className="font-semibold text-[#121A2B]">{r.label}</div>
                          <details>
                            <summary className="cursor-pointer text-[10.5px] text-indigo-600">Original text</summary>
                            <pre className="mt-1 max-w-[320px] whitespace-pre-wrap text-[10.5px] text-[#2B3547]">{r.raw}</pre>
                          </details>
                        </td>
                        <td className="whitespace-pre-line px-2 py-1.5 text-[10.5px] text-[#2B3547]">{r.parsedText || '-'}</td>
                        <td className="px-2 py-1.5">
                          <span className={'rounded px-1.5 py-px text-[10.5px] font-semibold ' + (BADGE[r.status] || '')}>
                            {r.status === 'running' && pct > 0 ? 'running ' + pct + '%' : r.status}
                          </span>
                          {r.message ? <div className="mt-0.5 max-w-[240px] text-[10.5px] text-[#B42F2F]">{r.message}</div> : null}
                        </td>
                        <td className="px-2 py-1.5 text-right">{r.status === 'done' ? r.trades : '-'}</td>
                        <td className={'px-2 py-1.5 text-right font-semibold ' + (r.status === 'done' ? ((r.net || 0) >= 0 ? 'text-[#157550]' : 'text-[#B42F2F]') : '')}>
                          {r.status === 'done' ? inr(r.net) : '-'}
                        </td>
                        <td className="px-2 py-1.5 text-right">{r.status === 'done' ? (r.winPct || 0).toFixed(1) : '-'}</td>
                        <td className="px-2 py-1.5 text-right">{r.status === 'done' ? inr(r.maxDD) : '-'}</td>
                        <td className="px-2 py-1.5">
                          <div className="flex flex-col items-start gap-1">
                            <button type="button" disabled={busy} onClick={() => logic.openQueueItem(r.id)}
                              className={busy ? 'cursor-not-allowed text-[11px] font-semibold text-slate-400' : 'cursor-pointer text-[11px] font-semibold text-indigo-600'}>
                              Open in builder
                            </button>
                            {isIssue(r) ? (
                              <button type="button" disabled={busy} onClick={() => logic.retryQueueItem(r.id)} className="cursor-pointer text-[11px] font-semibold text-orange-600">Reset to pending</button>
                            ) : null}
                            {r.status === 'done' && r.recordId ? (
                              <a href={API + '/download_report/' + r.recordId} className="text-[11px] font-semibold text-emerald-700">Excel</a>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {shown.length === 0 ? (
                      <tr><td colSpan={9} className="px-2 py-4 text-center text-[#5B667A]">No strategies match this filter.</td></tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="mt-2 flex items-center justify-between text-[11.5px] text-[#5B667A]">
                <span>Showing {list.length === 0 ? 0 : cur * PAGE + 1}-{Math.min(list.length, cur * PAGE + PAGE)} of {list.length}</span>
                <span className="flex items-center gap-2">
                  <button type="button" disabled={cur === 0} onClick={() => setPage(cur - 1)} className={cur === 0 ? btnOff : btn}>Prev</button>
                  <span>Page {cur + 1} / {pages}</span>
                  <button type="button" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} className={cur >= pages - 1 ? btnOff : btn}>Next</button>
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default BatchQueue;
