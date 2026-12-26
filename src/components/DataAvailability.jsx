// DATA_AVAIL_V3
import React, { useEffect, useState } from 'react';

const API = process.env.REACT_APP_API_URL || 'https://algosay-backend.onrender.com';
const day = (s) => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function DataAvailability() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    fetch(`${API}/api/data-availability`)
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then(setData)
      .catch(() => setError('Could not load the dates. Please close and open again.'));
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[#2F5BEA]/40 bg-[#EEF2FF] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#2F5BEA] hover:border-[#2F5BEA]">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2F5BEA]" />
        Data availability
      </button>
      {open && (
        <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto bg-black/40 p-3 md:p-8" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Data availability" onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl bg-white p-4 text-[#121A2B] shadow-2xl md:p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-bold">Data availability</h2>
              <button type="button" onClick={() => setOpen(false)} className="cursor-pointer rounded-lg border border-indigo-200 px-3 py-1 text-[12px] font-bold text-indigo-700 hover:bg-indigo-50">Close</button>
            </div>

            {error && <p role="alert" className="mt-3 text-[13px] text-[#B42F2F]">{error}</p>}
            {!data && !error && <p className="mt-3 text-[13px] text-[#5B667A]">Loading...</p>}

            {data && data.indexes.filter((ix) => ix.rows.length).map((ix) => (
              <section key={ix.key} className="mt-3 border-t border-[#DDE2E9] pt-3">
                <h3 className="text-[14px] font-bold text-indigo-700">{ix.name}</h3>
                {ix.rows.map((r) => (
                  <div key={r.label} className="mt-1 flex flex-wrap justify-between gap-x-3 text-[13px]">
                    <span className="text-[#5B667A]">{r.label}</span>
                    <span className="font-semibold">{day(r.from)} to {day(r.till)}</span>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
