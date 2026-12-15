/* FASTLANE_HELP_V2 - Fast lane builder for Bulk Check */
import React, { useMemo, useState } from 'react';

const MAX_BATCH = 2000;
const ASSETS = ['Nifty', 'BankNifty', 'Sensex', 'FinNifty'];

const splitList = (s) => String(s || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

const normTime = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return String(h).padStart(2, '0') + ':' + m[2];
};
const normNum = (x) => (/^\d+(\.\d+)?$/.test(x) ? String(Number(x)) : null);
const normStrike = (x) => {
  const m = /^ATM([+-]\d+)?$/i.exec(x);
  return m ? 'ATM' + (m[1] || '') : null;
};
const ampm = (t) => {
  const p = t.split(':').map(Number);
  const h12 = p[0] % 12 === 0 ? 12 : p[0] % 12;
  return h12 + ':' + String(p[1]).padStart(2, '0') + ' ' + (p[0] >= 12 ? 'PM' : 'AM');
};

function parseList(raw, norm) {
  const ok = [];
  const bad = [];
  splitList(raw).forEach((tok) => {
    const v = norm(tok);
    if (v === null) bad.push(tok);
    else if (!ok.includes(v)) ok.push(v);
  });
  return { ok, bad };
}

function buildOne(c) {
  const legs = c.side === 'BOTH' ? ['CE', 'PE'] : [c.side];
  const L = [];
  L.push('Asset & Timeframe: ' + c.asset + ' | Weekly expiry | Intraday | 1 Lot (' + legs.map((x) => x + ' Short').join(' + ') + ') | All days (4 DTE to 0 DTE)');
  L.push('Entry Rule: Exact Time Entry. Enter at ' + c.entry + ' (' + ampm(c.entry) + ') on every trading day, at current price, ' + c.strike + ' from Spot.');
  legs.forEach((x, i) => {
    L.push('Leg ' + (i + 1) + ' (' + x + '): Sell ' + c.strike + ' ' + (x === 'CE' ? 'CALL' : 'PUT') + ' (' + x + '), 1 Lot.');
    const p = [];
    if (c.target) p.push('Target: ' + c.target + '% of premium');
    if (c.sl) p.push('Stop Loss: ' + c.sl + '% of premium');
    const re = [];
    if (c.reSl > 0) re.push('Re-entry ' + c.reSl + 'x after SL');
    if (c.reTp > 0) re.push('Re-execute ' + c.reTp + 'x after TP');
    if (re.length) p.push(re.join('; '));
    if (p.length) L.push('   - ' + p.join(' | '));
  });
  L.push('Risk Management: ' + (c.mtmSl ? 'Overall MTM Stop Loss Rs ' + c.mtmSl : 'no overall MTM stop loss') + '; ' + (c.mtmTp ? 'Overall MTM Target Rs ' + c.mtmTp + '.' : 'no overall MTM target.'));
  L.push('Exit Rule: Square-off all open positions at ' + c.exit + ' (' + ampm(c.exit) + ').');
  if (c.from && c.to) L.push('Period: ' + c.from + ' to ' + c.to);
  return L.join('\n');
}

const inp = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-[12px] text-slate-800 outline-none focus:border-emerald-500';

function Field({ label, multi, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-700">
        {label}
        {multi ? <span className="rounded-full bg-indigo-50 px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-indigo-600">multi</span> : null}
      </span>
      {children}
      {hint ? <span className="mt-0.5 block text-[10px] text-slate-400">{hint}</span> : null}
    </label>
  );
}

export default function FastLaneHelp({ text, setText, flash, running }) {
  const [f, setF] = useState({
    asset: 'Nifty', side: 'CE', entry: '09:20', exit: '09:50', strike: 'ATM',
    sl: '20', target: '30', mtmSl: '975', mtmTp: '', reSl: '1', reTp: '1',
    from: '01.11.2026', to: '27.11.2026',
  });
  const set = (k) => (e) => { const v = e.target.value; setF((p) => ({ ...p, [k]: v })); };
  const note = (k, m) => { if (typeof flash === 'function') flash(k, m); };

  const calc = useMemo(() => {
    const entries = parseList(f.entry, normTime);
    const strikes = parseList(f.strike, normStrike);
    const sls = parseList(f.sl, normNum);
    const tps = parseList(f.target, normNum);
    const msl = parseList(f.mtmSl, normNum);
    const mtp = parseList(f.mtmTp, normNum);
    const exitT = normTime(String(f.exit || '').trim());
    const errors = [];
    if (!entries.ok.length) errors.push('Entry time venum (HH:MM, example 09:20)');
    if (entries.bad.length) errors.push('Entry time purila: ' + entries.bad.join(', '));
    if (!strikes.ok.length) errors.push('Strike venum (ATM, ATM+100, ATM-50)');
    if (strikes.bad.length) errors.push('Strike purila: ' + strikes.bad.join(', '));
    if (!exitT) errors.push('Exit time venum (HH:MM, example 15:15)');
    if (sls.bad.length) errors.push('Stop Loss % number mattum: ' + sls.bad.join(', '));
    if (tps.bad.length) errors.push('Target % number mattum: ' + tps.bad.join(', '));
    if (msl.bad.length) errors.push('MTM Stop Loss number mattum: ' + msl.bad.join(', '));
    if (mtp.bad.length) errors.push('MTM Target number mattum: ' + mtp.bad.join(', '));
    const dim = (a) => Math.max(a.ok.length, 1);
    const count = dim(entries) * dim(strikes) * dim(sls) * dim(tps) * dim(msl) * dim(mtp);
    if (count > MAX_BATCH) errors.push('Romba athigam: ' + count + ' strategies. Max ' + MAX_BATCH + ' (values-a kurainga).');
    return { entries, strikes, sls, tps, msl, mtp, exitT, errors, count };
  }, [f]);

  const cfgFor = (en, st, sl, tg, ms, mp) => ({
    asset: f.asset, side: f.side, entry: en, exit: calc.exitT, strike: st, sl, target: tg,
    mtmSl: ms, mtmTp: mp, reSl: Number(f.reSl), reTp: Number(f.reTp),
    from: String(f.from || '').trim(), to: String(f.to || '').trim(),
  });

  const orEmpty = (a) => (a.ok.length ? a.ok : ['']);
  const makeAll = () => {
    const out = [];
    calc.entries.ok.forEach((en) => calc.strikes.ok.forEach((st) => orEmpty(calc.sls).forEach((sl) => orEmpty(calc.tps).forEach((tg) => orEmpty(calc.msl).forEach((ms) => orEmpty(calc.mtp).forEach((mp) => {
      out.push(buildOne(cfgFor(en, st, sl, tg, ms, mp)));
    }))))));
    return out;
  };

  const valid = calc.errors.length === 0;
  const preview = valid
    ? buildOne(cfgFor(calc.entries.ok[0], calc.strikes.ok[0], calc.sls.ok[0] || '', calc.tps.ok[0] || '', calc.msl.ok[0] || '', calc.mtp.ok[0] || ''))
    : '';

  const addToBox = () => {
    if (!valid || running) return;
    const all = makeAll();
    setText((t) => (t && t.trim() ? t.replace(/\s+$/, '') + '\n\n' : '') + all.join('\n\n'));
    note('ok', all.length + (all.length === 1 ? ' strategy' : ' strategies') + ' added to the box. Ippo Read strategies press pannunga.');
  };
  const copyAll = () => {
    if (!valid) return;
    try { navigator.clipboard.writeText(makeAll().join('\n\n')); note('ok', 'Copied.'); } catch (e) { note('err', 'Could not copy.'); }
  };

  const fastChips = ['Exact entry time', 'Exact exit time', 'Weekly expiry', 'Intraday', '1-2 legs', 'Sell (short) only', 'SL / Target %', 'Re-entry / Re-execute', 'Overall MTM SL / Target'];
  const slowChips = ['3+ legs', 'Buy (long) legs', 'Indicators (RSI, EMA...)', 'Entry conditions', 'Non-fixed entry'];

  return (
    <details className="mt-3 overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-sm">
      <summary className="flex cursor-pointer items-center gap-3 bg-gradient-to-r from-[#0F2A4A] via-[#14506B] to-[#157550] px-4 py-3 text-white" style={{ listStyle: 'none' }}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-[16px]">⚡</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold tracking-wide">Fast lane builder</span>
          <span className="block text-[11px] text-white/75">Exact-time strategies · up to {MAX_BATCH.toLocaleString('en-IN')} in one run · compare every variant</span>
        </span>
        <span className="text-[11px] font-semibold text-white/80">Open ▾</span>
      </summary>

      <div className="space-y-4 p-4">
        {/* 3 steps */}
        <div className="grid gap-2 sm:grid-cols-3">
          {[
            ['1', 'Build', 'Time, strike, SL, Target, MTM set pannunga. Oru field-la comma vachu pala values ezhudhunga.'],
            ['2', 'Add', 'Ovvoru combination-um thaniya strategy aagi box-la vizhum. Blank line-la pirinjirukkum.'],
            ['3', 'Run & compare', 'Read strategies, Run. Ovvoru strategy-kum thani result row, side by side compare pannalam.'],
          ].map(([n, t, d]) => (
            <div key={n} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0F2A4A] text-[11px] font-bold text-white">{n}</span>
                <span className="text-[12px] font-bold text-slate-800">{t}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-slate-500">{d}</p>
            </div>
          ))}
        </div>

        {/* Builder */}
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12px] font-bold text-slate-800">Strategy builder</span>
            <span className="text-[10px] text-slate-400">Example: entry <b>09:20, 09:30, 09:45</b> × SL <b>20, 25</b> = 6 strategies</span>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Field label="Asset">
              <select value={f.asset} onChange={set('asset')} className={inp}>
                {ASSETS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </Field>
            <div className="col-span-2">
              <Field label="Side (short)">
                <div className="flex gap-1">
                  {[['CE', 'CE Sell'], ['PE', 'PE Sell'], ['BOTH', 'CE + PE']].map(([v, l]) => (
                    <button key={v} type="button" onClick={() => setF((p) => ({ ...p, side: v }))}
                      className={'flex-1 cursor-pointer rounded-md px-2 py-1.5 text-[11px] font-semibold ' + (f.side === v ? 'bg-[#0F2A4A] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>{l}</button>
                  ))}
                </div>
              </Field>
            </div>
            <Field label="Strike" multi hint="ATM, ATM+100, ATM-50">
              <input value={f.strike} onChange={set('strike')} className={inp} />
            </Field>

            <Field label="Entry time" multi hint="HH:MM">
              <input value={f.entry} onChange={set('entry')} className={inp} />
            </Field>
            <Field label="Exit time" hint="HH:MM">
              <input value={f.exit} onChange={set('exit')} className={inp} />
            </Field>
            <Field label="Stop Loss %" multi hint="empty = no SL">
              <input value={f.sl} onChange={set('sl')} className={inp} />
            </Field>
            <Field label="Target %" multi hint="empty = no target">
              <input value={f.target} onChange={set('target')} className={inp} />
            </Field>

            <Field label="Overall MTM SL (Rs)" multi hint="empty = none">
              <input value={f.mtmSl} onChange={set('mtmSl')} className={inp} />
            </Field>
            <Field label="Overall MTM Target (Rs)" multi hint="empty = none">
              <input value={f.mtmTp} onChange={set('mtmTp')} placeholder="example 1500" className={inp} />
            </Field>
            <Field label="Re-entry after SL">
              <select value={f.reSl} onChange={set('reSl')} className={inp}>
                {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}x</option>)}
              </select>
            </Field>
            <Field label="Re-execute after TP">
              <select value={f.reTp} onChange={set('reTp')} className={inp}>
                {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}x</option>)}
              </select>
            </Field>

            <Field label="Period from" hint="DD.MM.YYYY">
              <input value={f.from} onChange={set('from')} className={inp} />
            </Field>
            <Field label="Period to" hint="DD.MM.YYYY">
              <input value={f.to} onChange={set('to')} className={inp} />
            </Field>
          </div>

          {/* Live bar */}
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
            <span className={'rounded-full px-2.5 py-1 text-[12px] font-bold ' + (valid ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700')}>
              {calc.count.toLocaleString('en-IN')} {calc.count === 1 ? 'strategy' : 'strategies'}
            </span>
            <span className="text-[11px] text-slate-500">live count (max {MAX_BATCH.toLocaleString('en-IN')})</span>
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={copyAll} disabled={!valid}
                className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50">Copy</button>
              <button type="button" onClick={addToBox} disabled={!valid || running}
                className="cursor-pointer rounded-md bg-[#157550] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#0F5C3E] disabled:cursor-not-allowed disabled:opacity-50">Add to box</button>
            </div>
          </div>

          {calc.errors.length ? (
            <ul className="mt-2 list-disc space-y-0.5 rounded-lg border border-red-200 bg-red-50 py-2 pl-7 pr-3 text-[11px] text-red-700">
              {calc.errors.map((er) => <li key={er}>{er}</li>)}
            </ul>
          ) : null}

          {valid ? (
            <div className="mt-3">
              <div className="mb-1 text-[11px] font-semibold text-slate-500">Preview (strategy 1 of {calc.count.toLocaleString('en-IN')})</div>
              <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-emerald-100">{preview}</pre>
            </div>
          ) : null}
        </div>

        {/* Rules */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
            <div className="mb-2 text-[12px] font-bold text-emerald-800">⚡ Fast lane edukkum</div>
            <div className="flex flex-wrap gap-1.5">
              {fastChips.map((c) => <span key={c} className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 ring-1 ring-emerald-200">{c}</span>)}
            </div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <div className="mb-2 text-[12px] font-bold text-amber-800">⚙ Normal engine-ku pogum</div>
            <div className="flex flex-wrap gap-1.5">
              {slowChips.map((c) => <span key={c} className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 ring-1 ring-amber-200">{c}</span>)}
            </div>
            <p className="mt-2 text-[10.5px] text-amber-700/80">Read strategies-ku apram ovvoru strategy-layum ⚡ / ⚙ badge theriyum. Hover pannina reason varum.</p>
          </div>
        </div>
      </div>
    </details>
  );
}
