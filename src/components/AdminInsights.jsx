// [ADMIN_V3] insights: contact list, health score, funnel, fail doctor, popular strategies, profit per user
import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';

const BOX = 'bg-white border border-[#E3E8F0] rounded-2xl shadow-[0_2px_10px_rgba(11,21,48,0.05)] p-4';
const rs = (n) => (n < 0 ? '-' : '') + '\u20b9' + Math.abs(Math.round(n)).toLocaleString('en-IN');

const MESSAGE = {
  expiry: 'Your AlgoSay Unlimited plan is ending soon. Would you like help renewing it?',
  credits: 'Your AlgoSay credits are almost over. You can recharge any time at algosay.com.',
  fail: 'We saw some of your AlgoSay backtests failing. Can we help? Send us the strategy.',
  idle: 'We have not seen you on AlgoSay for a while. Is there anything we can help with?',
  new: 'Welcome to AlgoSay! Would you like help running your first backtest?',
};

const contact = (u) => {
  const text = `Hi ${u.name || ''}, ${MESSAGE[u.why[0].kind]}`.replace('Hi ,', 'Hi,');
  let digits = String(u.mobile || '').replace(/\D/g, '');
  if (digits.length === 10) digits = '91' + digits;
  if (digits.length === 12 && digits.startsWith('91')) return ['WhatsApp', `https://wa.me/${digits}?text=${encodeURIComponent(text)}`];
  return u.email ? ['Email', `mailto:${u.email}?subject=AlgoSay&body=${encodeURIComponent(text)}`] : null;
};

const tone = (s) => (s >= 70 ? ['#188458', 'Healthy'] : s >= 40 ? ['#B7791F', 'Watch'] : ['#B42F2F', 'At risk']);

const Section = ({ title, note, children, i }) => (
  <motion.div className={BOX + ' min-w-0'} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07 }}>
    <div className="text-[14px] font-bold text-[#0B1530]">{title}</div>
    {note && <div className="text-[11px] text-[#5B667A] mb-2">{note}</div>}
    <div className="max-h-[360px] overflow-y-auto mt-2">{children}</div>
  </motion.div>
);

const Empty = () => <div className="text-[12px] text-[#5B667A] py-4 text-center">Nothing here</div>;
const Row = ({ children, onClick }) => (
  <div onClick={onClick} className={`flex items-center gap-3 border-t border-[#EDF0F4] py-2 ${onClick ? 'cursor-pointer hover:bg-indigo-50' : ''}`}>{children}</div>
);

export default function AdminInsights({ call, onOpen, gemini, fee }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback((refresh) => {
    setError('');
    call('/admin/insights?refresh=' + (refresh ? 1 : 0)).then(setD).catch((e) => setError(e.message));
  }, [call]);
  useEffect(() => { load(false); }, [load]);

  if (error) return <div className={BOX + ' text-[13px] text-[#B42F2F] font-semibold'}>{error} <button onClick={() => load(true)} className="underline cursor-pointer">Try again</button></div>;
  if (!d) return <div className={BOX + ' text-[13px]'}>Loading insights...</div>;

  const todo = d.users.filter((u) => u.why.length).sort((a, b) => b.paid - a.paid || b.score - a.score);
  const health = [...d.users].sort((a, b) => a.score - b.score);
  const money = d.users.map((u) => ({ ...u, profit: u.paid * (1 - fee / 100) - u.ok * gemini })).filter((u) => u.paid || u.ok);
  money.sort((a, b) => b.profit - a.profit);
  const max = Math.max(d.funnel[0].count, 1);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[11px] text-[#5B667A]">
        <span>All-time data, your admin account left out. Saved for 10 minutes.</span>
        <button onClick={() => load(true)} className="text-[#2563EB] font-semibold cursor-pointer">Refresh insights</button>
      </div>

      <Section i={0} title={`Contact today (${todo.length})`} note="The message opens ready to edit. Nothing is sent until you press send.">
        {!todo.length && <Empty />}
        {todo.map((u) => {
          const c = contact(u);
          return (
            <Row key={u.uid}>
              <div className="flex-1 min-w-0 cursor-pointer" onClick={() => onOpen(u)}>
                <div className="text-[12px] font-semibold truncate">{u.name ? `${u.name} · ` : ''}{u.email}</div>
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {u.why.map((w) => <span key={w.kind} className="text-[10.5px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">{w.text}</span>)}
                </div>
              </div>
              {c && <a href={c[1]} target="_blank" rel="noreferrer" className="px-3 py-1 rounded-full text-[11px] font-semibold text-white bg-[#1F9D6B] hover:bg-[#188458]">{c[0]}</a>}
            </Row>
          );
        })}
      </Section>

      <div className="grid md:grid-cols-2 gap-3">
        <Section i={1} title="Funnel" note="Run history starts from the day logging went live, so older runs are not counted.">
          {d.funnel.map((f, k) => (
            <div key={f.step} className="mb-2">
              <div className="flex justify-between text-[12px] font-semibold"><span>{f.step}</span><span>{f.count} ({Math.round((f.count / max) * 100)}%)</span></div>
              <div className="h-3 bg-[#EDF0F4] rounded-full overflow-hidden">
                <motion.div className="h-full rounded-full" style={{ background: 'linear-gradient(90deg,#2563EB,#22C55E)' }}
                  initial={{ width: 0 }} animate={{ width: `${(f.count / max) * 100}%` }} transition={{ duration: 0.8, delay: k * 0.12 }} />
              </div>
            </div>
          ))}
        </Section>

        <Section i={2} title="User health score" note="Recent activity 40 + success rate 30 + has recharged 30. Weakest first.">
          {!health.length && <Empty />}
          {health.map((u) => (
            <Row key={u.uid} onClick={() => onOpen(u)}>
              <span className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-[12px] font-bold text-white" style={{ background: tone(u.score)[0] }}>{u.score}</span>
              <span className="flex-1 min-w-0 text-[12px] truncate">{u.email || u.uid}</span>
              <span className="text-[11px] font-semibold" style={{ color: tone(u.score)[0] }}>{tone(u.score)[1]}</span>
            </Row>
          ))}
        </Section>
      </div>

      <Section i={3} title="Fail doctor" note="Similar errors grouped. Fix the top one first.">
        {!d.errors.length && <Empty />}
        {d.errors.map((e) => (
          <details key={e.reason} className="border-t border-[#EDF0F4] py-2">
            <summary className="cursor-pointer text-[12px]">
              <span className="font-bold text-[#B42F2F]">{e.count}x</span> <span className="break-words">{e.reason}</span>
              <span className="text-[#5B667A]"> · {e.users} user(s){/credit|limit/i.test(e.reason) ? ' · credit / limit, not a bug' : ''}</span>
            </summary>
            <div className="text-[11px] text-[#5B667A] whitespace-pre-wrap break-words mt-1">Latest strategy: {e.example || '-'}</div>
          </details>
        ))}
      </Section>

      <div className="grid md:grid-cols-2 gap-3">
        <Section i={4} title="Popular strategies" note="For bulk runs only the first strategy is logged.">
          {!d.popular.length && <Empty />}
          {d.popular.map((s) => (
            <Row key={s.strategy}>
              <span className="text-[13px] font-bold text-[#2563EB] w-8">{s.count}x</span>
              <span className="flex-1 min-w-0 text-[11.5px] break-words">{s.strategy}</span>
              <span className="text-[11px] text-[#5B667A] whitespace-nowrap">{s.users} user(s){s.failed ? ` · ${s.failed} failed` : ''}</span>
            </Row>
          ))}
        </Section>

        <Section i={5} title="Profit per user (estimate)" note="Recharge minus Razorpay fee and Gemini cost. Server cost not included.">
          {!money.length && <Empty />}
          {money.map((u) => (
            <Row key={u.uid} onClick={() => onOpen(u)}>
              <span className="flex-1 min-w-0 text-[12px] truncate">{u.email || u.uid}{u.plan ? ' · Unlimited' : ''}</span>
              <span className="text-[11px] text-[#5B667A] whitespace-nowrap">{rs(u.paid)} paid · {u.ok} ok</span>
              <span className={`text-[12px] font-bold w-16 text-right ${u.profit < 0 ? 'text-[#B42F2F]' : 'text-[#188458]'}`}>{rs(u.profit)}</span>
            </Row>
          ))}
        </Section>
      </div>
    </div>
  );
}
