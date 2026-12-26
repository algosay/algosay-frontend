// DATA_AVAIL_V1
import React, { useEffect, useState } from 'react';

const API = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';
const day = (s) => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const FIRST = Date.parse('2018-01-01');

// Ella row-kum ore time axis: 2018 -> innaikku
const Bar = ({ from, till, color }) => {
  const span = Date.now() - FIRST;
  const left = Math.max(0, ((Date.parse(from) - FIRST) / span) * 100);
  const width = Math.max(1, ((Date.parse(till) - Date.parse(from)) / span) * 100);
  return (
    <div className="mt-1.5 h-2 w-full rounded-sm bg-[#E9EDF2]" aria-hidden="true">
      <div className="h-2 rounded-sm" style={{ marginLeft: left + '%', width: Math.min(width, 100 - left) + '%', background: color }} />
    </div>
  );
};

export default function DataAvailability() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = (refresh) => {
    setBusy(true); setError('');
    fetch(`${API}/api/data-availability${refresh ? '?refresh=true' : ''}`)
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then(setData)
      .catch(() => setError('Could not load the data list. Check your connection and press Refresh.'))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    if (!open) return undefined;
    load(false);
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="rounded-lg border border-indigo-200 bg-white px-4 py-1.5 text-[13px] font-bold text-indigo-700 hover:bg-indigo-50">
        Data availability
      </button>
      {open && (
        <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto bg-black/40 p-3 md:p-8" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Data availability" onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-xl bg-white p-4 text-[#121A2B] shadow-2xl md:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold">Which dates can I backtest?</h2>
                <p className="mt-1 text-[13px] text-[#5B667A]">Choose your From and To dates inside the range shown for your index and expiry.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-[#C3CAD6] px-3 py-1 text-[12px] font-semibold">Close</button>
            </div>

            {error && <p role="alert" className="mt-4 rounded-lg bg-[#FDECEC] p-3 text-[13px] text-[#B42F2F]">{error}</p>}
            {!data && busy && <p className="mt-6 text-[13px] text-[#5B667A]">Checking the data. This can take a minute the first time.</p>}

            {data && data.indexes.map((ix) => (
              <section key={ix.key} className="mt-5 border-t border-[#DDE2E9] pt-4">
                <h3 className="text-[15px] font-bold">{ix.name}</h3>
                {ix.rows.map((r) => (
                  <div key={r.label} className="mt-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="text-[13px] text-[#5B667A]">{r.label}</span>
                      <span className="text-[14px] font-semibold">{day(r.from)} to {day(r.till)}</span>
                    </div>
                    <Bar from={r.from} till={r.till} color={r.stale ? '#D97706' : '#4F46E5'} />
                    {r.older_from && <p className="mt-1 text-[12px] text-[#5B667A]">Data from {day(r.older_from)} also exists, but many days are missing before {day(r.from)}.</p>}
                    {r.stale && <p className="mt-1 text-[12px] font-semibold text-[#B45309]">New days are not coming in after {day(r.till)}.</p>}
                  </div>
                ))}
                <p className="mt-2 text-[12px] text-[#5B667A]">
                  Index price: {day(ix.spot[0])} to {day(ix.spot[1])}.
                  {ix.futures && <> Futures: {day(ix.futures[0])} to {day(ix.futures[1])}.</>}
                </p>
              </section>
            ))}

            {data && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#DDE2E9] pt-3 text-[12px] text-[#5B667A]">
                <span>Checked {new Date(data.updated_at).toLocaleString('en-GB')}. Some days inside a range can still be missing.</span>
                <button type="button" disabled={busy} onClick={() => load(true)} className="rounded-md border border-indigo-300 px-3 py-1 font-semibold text-indigo-700 disabled:opacity-50">{busy ? 'Refreshing' : 'Refresh'}</button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
