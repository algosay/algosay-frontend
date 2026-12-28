// [ADMIN_V1] admin panel (read only). The server decides who is allowed.
import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase';

const API = process.env.REACT_APP_API_URL || 'https://api.algosay.com';

const call = async (path) => {
  const token = await auth.currentUser.getIdToken();
  const res = await fetch(API + path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 403 ? 'This account is not an admin.' : body.detail || `Error ${res.status}`);
  return body;
};

const rs = (n) => '\u20b9' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const when = (t) => (t ? new Date(t * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-');

const readNum = (key, fallback) => {
  try { const v = localStorage.getItem(key); return v === null ? fallback : Number(v); } catch (e) { return fallback; }
};

const downloadCsv = (name, head, rows) => {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; // no formulas from user text
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const text = '\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
};

const Card = ({ label, value, sub, tone }) => (
  <div className="bg-white border border-[#DDE2E9] rounded-lg p-3">
    <div className="text-[10.5px] uppercase tracking-wider font-semibold text-[#5B667A]">{label}</div>
    <div className={`text-[20px] font-bold mt-0.5 ${tone || 'text-[#121A2B]'}`}>{value}</div>
    {sub && <div className="text-[11px] text-[#5B667A]">{sub}</div>}
  </div>
);

const Table = ({ head, rows, onRow, empty = 'No data' }) => (
  <div className="bg-white border border-[#DDE2E9] rounded-lg overflow-x-auto">
    <table className="w-full text-[12px]">
      <thead>
        <tr className="bg-[#F2F4F7] text-left text-[#5B667A]">
          {head.map((h) => <th key={h} className="px-3 py-2 font-semibold whitespace-nowrap">{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.key ?? i} onClick={onRow ? () => onRow(r) : undefined}
            className={`border-t border-[#EDF0F4] align-top ${onRow ? 'cursor-pointer hover:bg-indigo-50' : ''}`}>
            {r.cells.map((c, j) => <td key={j} className="px-3 py-1.5">{c}</td>)}
          </tr>
        ))}
        {!rows.length && <tr><td colSpan={head.length} className="px-3 py-6 text-center text-[#5B667A]">{empty}</td></tr>}
      </tbody>
    </table>
  </div>
);

const runRows = (list, withUser) => list.map((r, i) => ({
  key: i,
  uid: r.uid,
  cells: [
    <span className="whitespace-nowrap">{when(r.at)}</span>,
    ...(withUser ? [r.email || r.uid || '-'] : []),
    <span className={r.fail ? 'text-[#B42F2F] font-semibold' : 'text-[#188458]'}>{r.status === 'started' ? 'no result' : `${r.ok} ok / ${r.fail} fail`}</span>,
    <div className="max-w-[360px] text-[#B42F2F] break-words">{r.reasons.map((x, k) => <div key={k}>{x}</div>)}</div>,
    <details className="max-w-[360px]" onClick={(e) => e.stopPropagation()}>
      <summary className="cursor-pointer text-indigo-600">{(r.strategy || '-').slice(0, 40)}</summary>
      <div className="whitespace-pre-wrap break-words mt-1">{r.strategy}<br />{r.from} to {r.to} · {r.endpoint}</div>
    </details>,
  ],
}));

const payRows = (list, withUser) => list.map((p) => ({
  key: p.order_id,
  uid: p.uid,
  cells: [when(p.at), ...(withUser ? [p.email || p.uid] : []), rs(p.amount), p.plan_id, p.payment_id],
}));

function UserPage({ user, onBack }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    call('/admin/user/' + encodeURIComponent(user.uid)).then(setD).catch((e) => setError(e.message));
  }, [user.uid]);
  return (
    <div className="space-y-3">
      <button onClick={onBack} className="text-[12px] font-semibold text-indigo-600 cursor-pointer">&larr; Back</button>
      <div>
        <div className="text-[18px] font-bold">{user.name || user.email}</div>
        <div className="text-[12px] text-[#5B667A]">{user.email} · {user.mobile || 'no mobile'} · joined {when(user.joined)} · last login {when(user.last_login)}</div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Card label="Credits left" value={user.credits} />
        <Card label="Plan" value={user.plan ? user.plan.name : 'Pay per credit'} sub={user.plan ? 'till ' + when(user.plan.end) : ''} />
        <Card label="Total recharge" value={rs(user.paid_total)} />
        <Card label="Used today (Unlimited)" value={d ? `AI ${d.today.ai} · Fast ${d.today.fast}` : '...'} />
      </div>
      {error && <div className="text-[#B42F2F] text-[13px] font-semibold">{error}</div>}
      {!d && !error && <div className="text-[13px]">Loading...</div>}
      {d && (
        <>
          <h3 className="font-bold text-[13px]">Recharges</h3>
          <Table head={['Time (IST)', 'Amount', 'Plan', 'Payment id']} rows={payRows(d.payments)} />
          <h3 className="font-bold text-[13px]">Runs ({d.total_runs}, latest 200)</h3>
          <Table head={['Time (IST)', 'Result', 'Why it failed', 'Strategy']} rows={runRows(d.runs)} />
        </>
      )}
    </div>
  );
}

const TABS = [['overview', 'Overview'], ['users', 'Users'], ['payments', 'Recharges'], ['failures', 'Failures']];
const RANGES = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All']];

export default function AdminPanel() {
  const [me, setMe] = useState(undefined);
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('overview');
  const [picked, setPicked] = useState(null);
  const [search, setSearch] = useState('');
  const [server, setServer] = useState(() => readNum('adm_server', 0));
  const [gemini, setGemini] = useState(() => readNum('adm_gemini', 0.398));
  const [fee, setFee] = useState(() => readNum('adm_fee', 2.36));

  useEffect(() => onAuthStateChanged(auth, setMe), []);

  const load = useCallback(async (refresh) => {
    setBusy(true);
    setError('');
    try {
      setData(await call(`/admin/data?days=${days}&refresh=${refresh ? 1 : 0}`));
    } catch (e) {
      setData(null);
      setError(e.message);
    }
    setBusy(false);
  }, [days]);

  useEffect(() => { if (me) load(false); }, [me, load]);

  const keep = (key, set) => (e) => {
    const v = Number(e.target.value);
    set(v);
    try { localStorage.setItem(key, String(v)); } catch (err) { /* ignore */ }
  };

  if (me === undefined) return <div className="p-10 text-center">Loading...</div>;
  if (!me) return <div className="p-10 text-center">Please <a className="text-indigo-600 font-semibold" href="/">log in</a> first, then open /admin again.</div>;
  if (error && !data) {
    return (
      <div className="p-10 text-center">
        <div className="text-[#B42F2F] font-semibold mb-2">{error}</div>
        <button onClick={() => load(true)} className="text-indigo-600 font-semibold cursor-pointer mr-4">Try again</button>
        <a className="text-indigo-600 font-semibold" href="/">Back to AlgoSay</a>
      </div>
    );
  }
  if (!data) return <div className="p-10 text-center">Loading admin data...</div>;

  const t = data.totals;
  const feeCost = (t.revenue * fee) / 100;
  const geminiCost = t.ok * gemini;
  const serverCost = (server * data.span_days) / 30;
  const profit = t.revenue - feeCost - geminiCost - serverCost;
  const q = search.trim().toLowerCase();
  const users = data.users
    .filter((u) => !q || [u.email, u.name, u.mobile].some((v) => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.last_run || b.last_login || 0) - (a.last_run || a.last_login || 0));
  const openUid = (row) => { const u = data.users.find((x) => x.uid === row.uid); if (u) setPicked(u); };

  const exportUsers = () => downloadCsv('algosay_users.csv',
    ['Email', 'Name', 'Mobile', 'Credits', 'Plan', 'Total recharge', 'Recharge in range', 'Runs', 'Success', 'Fail', 'Last run', 'Joined'],
    users.map((u) => [u.email, u.name, u.mobile, u.credits, u.plan ? u.plan.name : '', u.paid_total, u.paid, u.runs, u.ok, u.fail, when(u.last_run), when(u.joined)]));
  const exportPayments = () => downloadCsv('algosay_recharges.csv', ['Time', 'Email', 'Amount', 'Plan', 'Payment id', 'Order id'],
    data.payments.map((p) => [when(p.at), p.email, p.amount, p.plan_id, p.payment_id, p.order_id]));

  const btn = (on) => `px-3 py-1 text-[12px] font-semibold rounded-md border cursor-pointer ${on ? 'bg-[#0B1530] text-white border-[#0B1530]' : 'bg-white text-[#121A2B] border-[#C3CAD6]'}`;
  const input = (label, value, onChange) => (
    <label className="text-[11px] text-[#5B667A] flex items-center gap-1.5">
      {label}
      <input type="number" min="0" step="any" value={value} onChange={onChange} className="w-20 h-7 px-2 border border-[#C3CAD6] rounded-md text-[12px] text-[#121A2B]" />
    </label>
  );

  return (
    <div className="max-w-6xl mx-auto p-3 md:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[20px] font-bold">AlgoSay Admin</div>
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGES.map(([n, label]) => <button key={n} onClick={() => setDays(n)} className={btn(days === n)}>{label}</button>)}
          <button onClick={() => load(true)} className={btn(false)}>{busy ? 'Loading...' : 'Refresh'}</button>
          <a href="/" className={btn(false)}>Exit</a>
        </div>
      </div>
      {error && <div className="text-[#B42F2F] text-[13px] font-semibold">{error}</div>}

      {picked ? <UserPage user={picked} onBack={() => setPicked(null)} /> : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {TABS.map(([k, label]) => <button key={k} onClick={() => setTab(k)} className={btn(tab === k)}>{label}</button>)}
          </div>

          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <Card label="Recharge" value={rs(t.revenue)} sub={`${t.payments} payments`} />
                <Card label="Profit (estimate)" value={rs(profit)} tone={profit < 0 ? 'text-[#B42F2F]' : 'text-[#188458]'} sub={`fee ${rs(feeCost)} · Gemini ${rs(geminiCost)} · server ${rs(serverCost)}`} />
                <Card label="Users" value={t.users} sub={`${t.new_users} new · ${t.paid_users} paid`} />
                <Card label="Active users" value={t.active_users} sub={`${t.unlimited_users} on Unlimited`} />
                <Card label="Strategies ok" value={t.ok} sub={`${t.runs} runs`} />
                <Card label="Strategies failed" value={t.fail} tone={t.fail ? 'text-[#B42F2F]' : ''} />
                <Card label="Runs with no result" value={t.unfinished} sub="running or page closed" />
                <Card label="Unused credits" value={t.credits_pending} sub="all users, now" />
              </div>
              <div className="flex flex-wrap gap-4 bg-white border border-[#DDE2E9] rounded-lg p-3">
                {input('Server + Firestore per month \u20b9', server, keep('adm_server', setServer))}
                {input('Gemini per strategy \u20b9', gemini, keep('adm_gemini', setGemini))}
                {input('Razorpay fee %', fee, keep('adm_fee', setFee))}
              </div>
              <Table head={['Date', 'Recharge', 'Payments', 'Ok', 'Failed']}
                rows={data.daily.map((d) => ({ key: d.day, cells: [d.day, rs(d.revenue), d.payments, d.ok, d.fail] }))} />
            </>
          )}

          {tab === 'users' && (
            <>
              <div className="flex flex-wrap gap-2 items-center">
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search email, name, mobile"
                  className="h-8 px-3 w-full md:w-72 border border-[#C3CAD6] rounded-md text-[12px]" />
                <button onClick={exportUsers} className={btn(false)}>Excel export (CSV)</button>
                <span className="text-[11px] text-[#5B667A]">{users.length} users. Click a row for details.</span>
              </div>
              <Table head={['User', 'Credits', 'Plan', 'Total recharge', 'Runs', 'Ok', 'Failed', 'Last run']} onRow={openUid}
                rows={users.slice(0, 300).map((u) => ({
                  key: u.uid,
                  uid: u.uid,
                  cells: [<div>{u.email || u.uid}<div className="text-[#5B667A]">{u.name}</div></div>, u.credits, u.plan ? u.plan.name : '-', rs(u.paid_total), u.runs, u.ok,
                    <span className={u.fail ? 'text-[#B42F2F] font-semibold' : ''}>{u.fail}</span>, when(u.last_run)],
                }))} />
            </>
          )}

          {tab === 'payments' && (
            <>
              <button onClick={exportPayments} className={btn(false)}>Excel export (CSV)</button>
              <Table head={['Time (IST)', 'User', 'Amount', 'Plan', 'Payment id']} onRow={openUid} rows={payRows(data.payments, true)} />
            </>
          )}

          {tab === 'failures' && (
            <>
              <h3 className="font-bold text-[13px]">Top reasons</h3>
              <Table head={['Reason', 'Count']} rows={data.reasons.map((r) => ({ key: r.reason, cells: [r.reason, r.count] }))} />
              <h3 className="font-bold text-[13px]">Latest failures (click a row to open the user)</h3>
              <Table head={['Time (IST)', 'User', 'Result', 'Why it failed', 'Strategy']} onRow={openUid} rows={runRows(data.failures, true)} />
            </>
          )}
          <div className="text-[11px] text-[#5B667A]">Updated {when(data.generated_at)}. Run history starts from the day run logging went live.</div>
        </>
      )}
    </div>
  );
}
