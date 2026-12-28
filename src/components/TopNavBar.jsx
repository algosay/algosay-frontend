// [no_fyers v1]
// ALGOSAY_NAV_V1 (same look as the Portfolio header: navy gradient, logo.png, green Say, gradient stripe)
import React from 'react';
import DataAvailability from './DataAvailability'; // DATA_AVAIL_V4
import { signOut } from 'firebase/auth';
import { auth } from '../firebase'; // Update path based on your folder structure

// [ADMIN_BTN_V2] visible only when the server accepts this login as admin
const AdminButton = ({ user }) => {
  const [show, setShow] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    setShow(false);
    (async () => {
      try {
        const token = await auth.currentUser.getIdToken();
        const api = process.env.REACT_APP_API_URL || 'https://api.algosay.com';
        const res = await fetch(api + '/admin/me', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
        if (alive && res.ok) setShow(true);
      } catch (e) { /* no button */ }
    })();
    return () => { alive = false; };
  }, [user?.uid]);
  if (!show) return null;
  return (
    <a href="/admin" className="px-3 py-1 border border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/10 text-xs font-semibold rounded-md">
      Admin
    </a>
  );
};

const TopNavBar = ({
  user,
  isSubscribed,
  subscriptionPlan,
  userCredits,
  openStrategiesModal,
  setShowProfileModal,
  setShowPricingModal,
  activeTab,       // 'trade' or 'wealth'
  setActiveTab
}) => {
  const tabBtn = (id, label) => (
    <button
      onClick={() => setActiveTab(id)}
      className={`px-3 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
        activeTab === id
          ? 'bg-white text-[#0B1530] shadow-sm'
          : 'text-slate-300 hover:text-white hover:bg-white/10'
      }`}
    >
      {label}
    </button>
  );
  const secBtn = 'px-3 py-1.5 text-slate-200 hover:text-white hover:bg-white/10 text-xs font-medium transition-colors cursor-pointer';

  return (
    <div className="sticky top-0 z-50 text-white" style={{ background: 'linear-gradient(100deg,#070D1F 0%,#0B1530 50%,#0F2547 100%)' }}>
      <div className="flex justify-between items-center px-4 md:px-6 h-14 md:h-16">

        {/* LEFT: Logo + mode switcher */}
        <div className="flex items-center gap-4 md:gap-6">
          <div className="flex items-center gap-3">
            <img src="/image/logo.png" alt="AlgoSay Logo" className="w-9 h-9 md:w-10 md:h-10 rounded-[10px] object-cover" style={{ boxShadow: '0 0 0 1px rgba(255,255,255,0.12)' }} />
            <div className="leading-none">
              <div className="text-[19px] font-bold tracking-tight">Algo<span style={{ color: '#34D399' }}>Say</span></div>
              <div className="mt-1 text-[9px] tracking-[0.3em] text-slate-400 font-semibold">PRO QUANT EDGE</div>
            </div>
          </div>

          <div className="hidden md:block h-8 w-px bg-white/15" />

          {/* Mode switcher */}
          <div className="hidden md:flex items-center bg-white/10 border border-white/15 rounded-lg p-0.5">
            {tabBtn('trade', 'Intraday algo')}
            {tabBtn('wealth', 'Wealth allocator')}
          </div>
        </div>

        {/* RIGHT: actions */}
        <div className="flex items-center gap-2 md:gap-3">

          <DataAvailability className={secBtn + ' lg:hidden border border-white/20 rounded-lg'} />

          {/* Secondary actions (desktop) */}
          <div className="hidden lg:flex items-center border border-white/20 rounded-lg divide-x divide-white/15">
            <button onClick={() => openStrategiesModal('my_strategies')} className={secBtn + ' rounded-l-lg'}>
              My strategies
            </button>
            <DataAvailability className={secBtn} />
            <button onClick={() => openStrategiesModal('default_strategies')} className={secBtn}>
              Default templates
            </button>
            <button onClick={() => setShowProfileModal(true)} className={secBtn + ' rounded-r-lg max-w-[200px] truncate'}>
              {user?.email || user?.displayName}
            </button>
          </div>

          <AdminButton user={user} />

          <span id="usage-slot" />{/* [USAGE_HEADER_V2] */}

          {/* Credits / Pro badge */}
          <button
            onClick={() => setShowPricingModal(true)}
            className="flex items-center gap-1.5 px-2.5 py-1 bg-amber-400/10 hover:bg-amber-400/20 border border-amber-400/30 rounded-full transition-all cursor-pointer"
          >
            <span className="text-[11px] font-semibold text-amber-300 font-mono">
              {isSubscribed ? `PRO: ${subscriptionPlan.toUpperCase()}` : `${userCredits} credits`}
            </span>
          </button>

          {/* Logout */}
          <button
            onClick={() => signOut(auth)}
            className="px-3 py-1 bg-transparent border border-white/25 text-white hover:border-rose-300 hover:text-rose-300 hover:bg-rose-500/10 text-xs font-semibold rounded-md transition-all cursor-pointer"
          >
            Logout
          </button>
        </div>
      </div>
      <div className="h-[3px]" style={{ background: 'linear-gradient(90deg,#2563EB,#38BDF8,#22C55E)' }} />
    </div>
  );
};

export default TopNavBar;
