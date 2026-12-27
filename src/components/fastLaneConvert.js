/* FASTLANE_CONVERT_V1
 * Converts a parsed time-based strategy (/parse_strategy response) into the Fast lane text format.
 * Returns { text, why }. text is '' when the strategy cannot be expressed safely; why says the reason.
 * Rule: never drop a feature silently. Anything the format cannot carry makes the conversion skip.
 */
const NUM = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const POS = (...v) => v.some((x) => NUM(x) > 0);
const ON = (...v) => v.some((x) => x === true);
const skip = (why) => ({ text: '', why });

const hhmm = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return String(h).padStart(2, '0') + ':' + m[2];
};
const ampm = (t) => {
  const p = t.split(':').map(Number);
  const h12 = p[0] % 12 === 0 ? 12 : p[0] % 12;
  return h12 + ':' + String(p[1]).padStart(2, '0') + ' ' + (p[0] >= 12 ? 'PM' : 'AM');
};
const dmy = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? m[3] + '.' + m[2] + '.' + m[1] : null;
};
const unit = (a, b) => String(a || b || '').trim();

export function buildFastLaneText(data) {
  const d = data || {};
  const legs = Array.isArray(d.legs) ? d.legs : [];
  const rm = d.risk_management || {};

  if (legs.length < 1 || legs.length > 2) return skip('needs 1 or 2 legs');
  if (Array.isArray(d.indicators) && d.indicators.length) return skip('has indicators');

  const ticker = String(legs[0].ticker || legs[0].asset || d.ticker || '').toUpperCase();
  // FASTMONTHLY_V1
  const weeklyIdx = ticker === 'NIFTY' || ticker === 'SENSEX';
  const name = { NIFTY: 'Nifty', SENSEX: 'Sensex', BANKNIFTY: 'Banknifty', FINNIFTY: 'Finnifty', MIDCPNIFTY: 'Midcpnifty', BANKEX: 'Bankex' }[ticker] || '';
  if (!name) return skip('index not supported');

  const dte = String((d.filters && d.filters.dte) || 'All').toLowerCase();
  if (dte !== 'all') return skip('DTE filter is set');

  // strategy-level features the format cannot carry
  if (POS(rm.overallLockTrigger, rm.overallLockProfit, rm.overallLockTrailX, rm.overallLockTrailY,
    rm.combinedLockTrigger, rm.combinedLockProfit, rm.combinedLockTrailX, rm.combinedLockTrailY,
    rm.combinedTrailX, rm.combinedTrailY, rm.trailMoveX, rm.trailPointY)) return skip('overall lock / trail is set');
  if (ON(rm.overallIntrabar)) return skip('intrabar MTM is on');
  if (POS(d.combinedPremiumTarget, d.combinedPremiumSL, d.combined_premium_target, d.combined_premium_sl,
    rm.combinedPremiumTarget, rm.combinedPremiumSL)) return skip('combined premium SL / target is set');

  const entry = hhmm(legs[0].entry_time || legs[0].entryTime);
  const exit = hhmm(legs[0].exit_time || legs[0].exitTime);
  if (!entry) return skip('no fixed entry time');
  if (!exit) return skip('no fixed exit time');

  const lines = [];
  const legLines = [];

  for (let i = 0; i < legs.length; i += 1) {
    const g = legs[i];
    const n = i + 1;
    const lt = String(g.ticker || g.asset || '').toUpperCase();
    if (lt !== ticker) return skip('legs use different assets');
    if (hhmm(g.entry_time || g.entryTime) !== entry) return skip('legs have different entry times');
    if (hhmm(g.exit_time || g.exitTime) !== exit) return skip('legs have different exit times');
    if (!/^(?:sell|buy)$/i.test(String(g.position || ''))) return skip('leg ' + n + ' is not a sell / buy leg'); // BUYFEAT_FE2_V1
    const fcBuy = /^buy$/i.test(String(g.position || ''));
    const ot = String(g.option_type || g.optionType || '').toUpperCase();
    if (ot !== 'CE' && ot !== 'PE') return skip('leg ' + n + ' is not CE or PE');
    if (g.segment && !/option/i.test(String(g.segment))) return skip('leg ' + n + ' is not an option');
    if (NUM(g.lots) !== 1) return skip('leg ' + n + ' is not 1 lot');
    if (weeklyIdx && g.expiry_type && (!/week/i.test(String(g.expiry_type)) || /next|far/i.test(String(g.expiry_type)))) return skip('not current week expiry');
    if (!weeklyIdx && /next|far/i.test(String(g.expiry_type || '') + ' ' + String(g.expiry || ''))) return skip('not current month expiry'); /* NEXTWEEK_V1 */

    const st1 = g.strikeType === undefined ? 'ATM' : String(g.strikeType).toUpperCase();
    const st2 = g.strike_type === undefined ? 'ATM' : String(g.strike_type).toUpperCase();
    if (st1 !== 'ATM' || st2 !== 'ATM' || POS(g.distance, g.strike_offset)) return skip('leg ' + n + ' strike is not plain ATM');
    if (g.strikeCriteria && !/strike type/i.test(String(g.strikeCriteria))) return skip('leg ' + n + ' picks strike by premium / spot');
    if (POS(g.targetPremium, g.lowerPremium, g.upperPremium, g.spotPercent)) return skip('leg ' + n + ' picks strike by premium / spot');

    if (g.condition || g.trigger_condition || g.is_recurring) return skip('leg ' + n + ' has a condition');
    if (g.trail_sl || g.cutoff_time) return skip('leg ' + n + ' has trailing SL / cutoff time');
    if (Array.isArray(g.phase_risk) && g.phase_risk.length) return skip('leg ' + n + ' has phase risk');
    if (POS(g.spot_sl, g.spot_target, g.spotTarget, g.lock_trigger, g.lockTrigger, g.lock_profit, g.lockProfit,
      g.sl_to_cost_trigger, g.slToCostTrigger, g.no_profit_min, g.noProfitMin, g.exit_after_minutes, g.leg_mtm_sl)) return skip('leg ' + n + ' has a feature the format cannot carry');
    if (ON(g.sl_on_close, g.slOnClose, g.move_other_to_cost, g.moveOtherToCost, g.wait_and_trade, g.cost_to_cost, g.move_to_stoploss, g.entry_on_open)) return skip('leg ' + n + ' has a feature the format cannot carry');
    if (POS(g.sl_reexecute, g.sl_reexecute_count, g.slReexecute, g.target_reentry)) return skip('leg ' + n + ' re-execute after SL / re-entry after TP');

    const sl = NUM(g.stopLoss) || NUM(g.stop_loss);
    const tg = NUM(g.target);
    if (sl > 0 && unit(g.slUnit, g.sl_unit) !== '%') return skip('leg ' + n + ' stop loss is not in %');
    if (tg > 0 && unit(g.targetUnit, g.target_unit) !== '%') return skip('leg ' + n + ' target is not in %');
    const reSl = Math.max(NUM(g.sl_reentry_count), NUM(g.slReentry), NUM(g.sl_reentry));
    const reTp = Math.max(NUM(g.target_reexecute), NUM(g.targetReexecute));

    legLines.push('Leg ' + n + ' (' + ot + '): ' + (fcBuy ? 'Buy' : 'Sell') + ' ATM ' + (ot === 'CE' ? 'CALL' : 'PUT') + ' (' + ot + '), 1 Lot.');
    const p = [];
    if (tg > 0) p.push('Target: ' + tg + '% of premium');
    if (sl > 0) p.push('Stop Loss: ' + sl + '% of premium');
    const re = [];
    if (sl > 0 && reSl > 0) re.push('Re-entry ' + reSl + 'x after SL');
    if (tg > 0 && reTp > 0) re.push('Re-execute ' + reTp + 'x after TP');
    if (re.length) p.push(re.join('; '));
    if (p.length) legLines.push('   - ' + p.join(' | '));
  }

  const sides = legs.map((g) => String(g.option_type || g.optionType).toUpperCase() + (/^buy$/i.test(String(g.position || '')) ? ' Long' : ' Short')).join(' + ');
  lines.push('Asset & Timeframe: ' + name + (weeklyIdx ? ' | Weekly expiry' : ' | Monthly expiry') + ' | Intraday | 1 Lot (' + sides + ') | All days (4 DTE to 0 DTE)');
  lines.push('Entry Rule: Exact Time Entry. Enter at ' + entry + ' (' + ampm(entry) + ') on every trading day, at current price, ATM from Spot.');
  legLines.forEach((l) => lines.push(l));

  const ovSL = NUM(rm.overallSL ?? rm.overall_sl ?? d.overallSL ?? d.overall_strategy_sl);
  const ovTP = NUM(rm.overallTarget ?? rm.overall_target ?? d.overallTarget ?? d.overall_strategy_target);
  /* UNITS_V1: overall MTM unit Rs / Pts / % is supported by the fast lane */
  const _uw = (x) => {
    const s = String(x == null ? '' : x).trim().toUpperCase();
    if (s === '%' || s === 'PERCENT' || s === 'PCT' || s === 'PERCENTAGE') return '%';
    if (s === 'PTS' || s === 'POINTS' || s === 'POINT') return 'Pts';
    if (s === '' || s === 'RS' || s === 'INR' || s === 'RUPEE' || s === 'RUPEES' || s === 'CURRENCY') return 'Rs';
    return null;
  };
  const _ow = (v, u) => (u === '%' ? v + '%' : (u === 'Pts' ? v + ' points' : 'Rs ' + v));
  const slU = _uw(rm.overallSLUnit), tpU = _uw(rm.overallTargetUnit);
  if (ovSL > 0 && !slU) return skip('overall MTM stop loss unit not recognised');
  if (ovTP > 0 && !tpU) return skip('overall MTM target unit not recognised');
  if (ovSL > 0 || ovTP > 0) {
    lines.push('Risk Management: ' + (ovSL > 0 ? 'Overall MTM Stop Loss ' + _ow(ovSL, slU) : 'no overall MTM stop loss') + '; ' + (ovTP > 0 ? 'Overall MTM Target ' + _ow(ovTP, tpU) + '.' : 'no overall MTM target.'));
  }

  lines.push('Exit Rule: Square-off all open positions at ' + exit + ' (' + ampm(exit) + ').');

  const from = dmy(d.date_settings && d.date_settings.fromDate);
  const to = dmy(d.date_settings && d.date_settings.toDate);
  if (from && to) lines.push('Period: ' + from + ' to ' + to);

  return { text: lines.join('\n'), why: '' };
}
