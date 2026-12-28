// [ADMIN_UI_V2] admin panel (read only). The server decides who is allowed.
import React, { useCallback, useEffect, useState } from 'react';
import { motion, MotionConfig, animate } from 'framer-motion';
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase';
import AdminInsights from './AdminInsights'; // ADMIN_V3

const API = process.env.REACT_APP_API_URL || 'https://api.algosay.com';

const call = async (path) => {
  const token = await auth.currentUser.getIdToken();
  const res = await fetch(API + path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Error ${res.status}`); // ADMIN_BTN_V2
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

const BOX = 'bg-white border border-[#E3E8F0] rounded-2xl shadow-[0_2px_10px_rgba(11,21,48,0.05)]';

const CountUp = ({ value, format }) => {
  const [n, setN] = useState(0);
  const from = React.useRef(0);
  useEffect(() => {
    const c = animate(from.current, Number(value) || 0, {
      duration: 0.9, ease: 'easeOut', onUpdate: (v) => { from.current = v; setN(v); },
    });
    return () => c.stop();
  }, [value]);
  return <>{format ? format(n) : Math.round(n).toLocaleString('en-IN')}</>;
};

const Delta = ({ now, before, lowerIsBetter }) => {
  const d = Math.round(now - before);
  if (!d) return <span className="text-[11px] text-[#5B667A]">Today: same as yesterday</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return (
    <span className={`text-[11px] font-semibold ${good ? 'text-[#188458]' : 'text-[#B42F2F]'}`}>
      Today {d > 0 ? '\u25b2' : '\u25bc'} {Math.abs(d).toLocaleString('en-IN')} vs yesterday
    </span>
  );
};

const Card = ({ label, value, format, sub, tone, accent = '#2563EB', i = 0 }) => (
  <motion.div className={BOX + ' p-4 relative overflow-hidden'}
    initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} whileHover={{ y: -3 }} transition={{ delay: i * 0.05 }}>
    <div className="absolute left-0 top-0 h-full w-1" style={{ background: accent }} />
    <div className="text-[10.5px] uppercase tracking-wider font-semibold text-[#5B667A]">{label}</div>
    <div className={`text-[24px] font-bold mt-0.5 ${tone || 'text-[#0B1530]'}`}>
      {typeof value === 'number' ? <CountUp value={value} format={format} /> : value}
    </div>
    {sub && <div className="text-[11px] text-[#5B667A]">{sub}</div>}
  </motion.div>
);

const Chart = ({ title, children }) => (
  <motion.div className={BOX + ' p-4 min-w-0'} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
    <div className="text-[13px] font-bold text-[#0B1530] mb-2">{title}</div>
    <div style={{ width: '100%', height: 230 }}><ResponsiveContainer>{children}</ResponsiveContainer></div>
  </motion.div>
);

// one row per calendar day (IST), oldest first, empty days as zero
const series = (daily, span, costs, min = 7) => {
  const by = Object.fromEntries(daily.map((d) => [d.day, d]));
  const n = Math.min(Math.max(span, min), 180);
  return Array.from({ length: n }, (_, k) => {
    const day = new Date(Date.now() + 19800000 - (n - 1 - k) * 86400000).toISOString().slice(0, 10);
    const d = by[day] || { revenue: 0, ok: 0, fail: 0 };
    const profit = d.revenue * (1 - costs.fee / 100) - d.ok * costs.gemini - costs.server / 30;
    return { label: day.slice(8) + '/' + day.slice(5, 7), Recharge: d.revenue, Profit: Math.round(profit), Ok: d.ok, Failed: d.fail };
  });
};

function LiveFeed({ onOpen }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const d = await call('/admin/live');
        if (alive) { setRows(d.runs); setError(''); }
      } catch (e) { if (alive) setError(e.message); }
    };
    tick();
    const id = setInterval(tick, 15000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  return (
    <div className={BOX + ' p-4'}>
      <div className="flex items-center gap-2 mb-2">
        <motion.span className="h-2 w-2 rounded-full bg-[#22C55E]" animate={{ opacity: [1, 0.25, 1] }} transition={{ repeat: Infinity, duration: 1.4 }} />
        <span className="text-[13px] font-bold text-[#0B1530]">Live runs</span>
        <span className="text-[11px] text-[#5B667A]">updates every 15 sec</span>
      </div>
      {error && <div className="text-[12px] text-[#B42F2F]">{error}</div>}
      {!rows && !error && <div className="text-[12px] text-[#5B667A]">Loading...</div>}
      {rows && !rows.length && <div className="text-[12px] text-[#5B667A]">No runs yet</div>}
      <div className="max-h-[320px] overflow-y-auto">
        {(rows || []).map((r) => {
          const open = r.status === 'started';
          const running = open && Date.now() / 1000 - r.at < 600;
          const [text, color] = running ? ['running', 'bg-blue-50 text-blue-700']
            : open ? ['no result', 'bg-slate-100 text-slate-600']
              : r.fail ? [`${r.ok} ok / ${r.fail} fail`, 'bg-[#FDECEC] text-[#B42F2F]']
                : [`${r.ok} ok`, 'bg-emerald-50 text-[#188458]'];
          return (
            <motion.div layout key={r.id} initial={{ opacity: 0, x: -18 }} animate={{ opacity: 1, x: 0 }}
              onClick={() => onOpen(r)} className="flex items-center gap-3 border-t border-[#EDF0F4] py-2 cursor-pointer hover:bg-indigo-50">
              <span className="text-[11px] text-[#5B667A] whitespace-nowrap">{when(r.at)}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-[12px] font-semibold truncate">{r.email || r.uid || '-'}</span>
                <span className="block text-[11px] text-[#5B667A] truncate">{r.reasons[0] || r.strategy}</span>
              </span>
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${color}`}>{text}</span>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}

const Table = ({ head, rows, onRow, empty = 'No data' }) => (
  <div className={BOX + ' overflow-x-auto'}>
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

const TABS = [['overview', 'Overview'], ['insights', 'Insights'], ['users', 'Users'], ['payments', 'Recharges'], ['failures', 'Failures']];
const RANGES = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All']];

export default function AdminPanel() {
  const [me, setMe] = useState(undefined);
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [pair, setPair] = useState(null); // last two days, for today vs yesterday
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
      call(`/admin/data?days=2&refresh=${refresh ? 1 : 0}`).then(setPair).catch(() => setPair(null));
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
  const chart = series(data.daily, data.span_days, { fee, gemini, server });
  const two = pair ? series(pair.daily, 2, { fee, gemini, server }, 2) : null;
  const delta = (key, low) => (two ? <Delta now={two[1][key]} before={two[0][key]} lowerIsBetter={low} /> : null);
  const openUid = (row) => { const u = data.users.find((x) => x.uid === row.uid); if (u) setPicked(u); };

  const exportUsers = () => downloadCsv('algosay_users.csv',
    ['Email', 'Name', 'Mobile', 'Credits', 'Plan', 'Total recharge', 'Recharge in range', 'Runs', 'Success', 'Fail', 'Last run', 'Joined'],
    users.map((u) => [u.email, u.name, u.mobile, u.credits, u.plan ? u.plan.name : '', u.paid_total, u.paid, u.runs, u.ok, u.fail, when(u.last_run), when(u.joined)]));
  const exportPayments = () => downloadCsv('algosay_recharges.csv', ['Time', 'Email', 'Amount', 'Plan', 'Payment id', 'Order id'],
    data.payments.map((p) => [when(p.at), p.email, p.amount, p.plan_id, p.payment_id, p.order_id]));

  const btn = (on) => `px-3.5 py-1.5 text-[12px] font-semibold rounded-full border cursor-pointer transition-all active:scale-95 ${on ? 'bg-[#0B1530] text-white border-[#0B1530] shadow-md' : 'bg-white text-[#121A2B] border-[#DDE2E9] hover:border-[#2563EB] hover:text-[#2563EB]'}`;
  const input = (label, value, onChange) => (
    <label className="text-[11px] text-[#5B667A] flex items-center gap-1.5">
      {label}
      <input type="number" min="0" step="any" value={value} onChange={onChange} className="w-20 h-7 px-2 border border-[#C3CAD6] rounded-md text-[12px] text-[#121A2B]" />
    </label>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen bg-[#F7F9FC]">
    <div className="bg-white border-b border-[#E3E8F0] sticky top-0 z-20">
      <div className="max-w-6xl mx-auto px-3 md:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <img src="/image/logo.png" alt="AlgoSay" className="w-9 h-9 rounded-[10px] object-cover" />
          <div className="text-[20px] font-bold text-[#0B1530]">Algo<span style={{ color: '#1F9D6B' }}>Say</span> <span className="font-semibold text-[#5B667A]">Admin</span></div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGES.map(([n, label]) => <button key={n} onClick={() => setDays(n)} className={btn(days === n)}>{label}</button>)}
          <button onClick={() => load(true)} className={btn(false)}>{busy ? 'Loading...' : 'Refresh'}</button>
          <a href="/" className={btn(false)}>Exit</a>
        </div>
      </div>
      <motion.div className="h-[3px] origin-left" style={{ background: 'linear-gradient(90deg,#2563EB,#38BDF8,#22C55E)' }}
        initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.8 }} />
    </div>
    <div className="max-w-6xl mx-auto p-3 md:p-5 space-y-3">
      {error && <div className="text-[#B42F2F] text-[13px] font-semibold">{error}</div>}

      {picked ? <UserPage user={picked} onBack={() => setPicked(null)} /> : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {TABS.map(([k, label]) => <button key={k} onClick={() => setTab(k)} className={btn(tab === k)}>{label}</button>)}
          </div>

          {tab === 'insights' && <AdminInsights call={call} gemini={gemini} fee={fee} onOpen={openUid} />}

          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Card i={0} label="Recharge" value={t.revenue} format={rs} accent="#1F9D6B" sub={<>{t.payments} payments<br />{delta('Recharge')}</>} />
                <Card i={1} label="Profit (estimate)" value={profit} format={rs} accent="#22C55E" tone={profit < 0 ? 'text-[#B42F2F]' : 'text-[#188458]'} sub={<>fee {rs(feeCost)} · Gemini {rs(geminiCost)} · server {rs(serverCost)}<br />{delta('Profit')}</>} />
                <Card i={2} label="Users" value={t.users} sub={`${t.new_users} new · ${t.paid_users} paid`} />
                <Card i={3} label="Active users" value={t.active_users} accent="#38BDF8" sub={`${t.unlimited_users} on Unlimited`} />
                <Card i={4} label="Strategies ok" value={t.ok} accent="#1F9D6B" sub={<>{t.runs} runs<br />{delta('Ok')}</>} />
                <Card i={5} label="Strategies failed" value={t.fail} accent="#E57373" tone={t.fail ? 'text-[#B42F2F]' : ''} sub={delta('Failed', true)} />
                <Card i={6} label="Runs with no result" value={t.unfinished} accent="#94A3B8" sub="running or page closed" />
                <Card i={7} label="Unused credits" value={t.credits_pending} accent="#F59E0B" sub="all users, now" />
              </div>
              <div className="grid md:grid-cols-2 gap-3">
                <Chart title="Recharge and profit">
                  <AreaChart data={chart} margin={{ left: -10, right: 8 }}>
                    <CartesianGrid stroke="#EDF0F4" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} minTickGap={16} />
                    <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                    <Tooltip formatter={(v) => rs(v)} /><Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area type="monotone" dataKey="Recharge" stroke="#2563EB" fill="#2563EB" fillOpacity={0.12} strokeWidth={2} />
                    <Area type="monotone" dataKey="Profit" stroke="#1F9D6B" fill="#1F9D6B" fillOpacity={0.12} strokeWidth={2} />
                  </AreaChart>
                </Chart>
                <Chart title="Strategies: ok and failed">
                  <BarChart data={chart} margin={{ left: -20, right: 8 }}>
                    <CartesianGrid stroke="#EDF0F4" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} minTickGap={16} />
                    <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip cursor={{ fill: '#F2F4F7' }} /><Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="Ok" stackId="a" fill="#1F9D6B" />
                    <Bar dataKey="Failed" stackId="a" fill="#E57373" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </Chart>
              </div>
              <LiveFeed onOpen={openUid} />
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
    </div>
    </MotionConfig>
  );
}
