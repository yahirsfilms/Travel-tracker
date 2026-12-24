// Random trips, checked against a separate plain ledger after every step. Repeatable: the same seeds every time.
import test from "node:test"; import assert from "node:assert/strict";
import { createIndependentTrip } from "../../iphone-test/trip-management.js"; import { convert } from "../../iphone-test/core.js";
import { addBooking, bookingStatus, bookingTransaction, fundStats, makeBackup, migrateState, recordFunds, restoreBackup, reviseBooking, saveExpense, validateState } from "../../iphone-test/accounting.js";
import { fixedMove, fixedProjection, fixedTarget, refreshFixedClock, settleFixedFunding } from "../../iphone-test/fixed-budget.js";
const T0 = Date.UTC(2027, 2, 1, 12), pools = ["daily", "hotels", "transport", "emergency", "shopping", "activities"], done = {};
for (let part = 0; part < 4; part++) test("random trips, group " + (part + 1), () => { for (let seed = part * 30 + 1; seed <= part * 30 + 30; seed++) {
  let x = seed * 7919; const rnd = n => (x = (x * 48271) % 2147483647) % n, pick = l => l[rnd(l.length)]; let k = 0, day = 0;
  let s = createIndependentTrip({ name: "T", start: "2027-03-01", end: "2027-03-12", zone: "UTC", currency: "USD", opening: 150000 + rnd(200000), reserves: { hotels: rnd(60000), transport: rnd(20000), emergency: rnd(10000) }, instant: T0 }), cash = fundStats(s).actual;
  for (let step = 0; step < 45; step++) {
    const date = "2027-03-" + String(day + 1).padStart(2, "0"), instant = T0 + day * 864e5, before = JSON.stringify(s), id = seed + "-" + ++k, op = pick(["expense", "expense", "expense", "refund", "edit", "remove", "bill", "pay", "pay", "back", "back", "back", "cancel", "add", "take", "move", "limit", "day"]); let delta = 0;
    try {
      let n = structuredClone(s); const t = n.trips[0], buys = t.transactions.filter(r => r.base > 0 && !r.bookingId), old = buys.length ? pick(buys) : null, bill = t.bookings.length ? pick(t.bookings) : null, funding = pick(pools), pool = ["shopping", "activities"].includes(funding) ? "daily" : funding;
      if (op === "expense") { const jpy = rnd(2), amount = jpy ? (1 + rnd(9000)) * 100 : 1 + rnd(16000), rate = jpy ? 1 / (120 + rnd(60)) : 1, base = convert(amount, rate); saveExpense(t, { id, date, amount, currency: jpy ? "JPY" : "USD", rate, base, pool, fundingSource: funding, category: "Other", note: "" }, undefined, date); delta = -base; }
      else if (op === "refund") { if (!old) continue; const base = 1 + rnd(old.base); saveExpense(t, { ...old, id, date, amount: -base, currency: "USD", rate: 1, base: -base, refundOf: old.id }, undefined, date); delta = base; }
      else if (op === "edit") { if (!old) continue; const base = 1 + rnd(15000); saveExpense(t, { ...old, amount: base, currency: "USD", rate: 1, base }, old.id, date); delta = old.base - base; }
      else if (op === "remove") { if (!old || t.transactions.some(r => r.refundOf === old.id)) continue; t.transactions = t.transactions.filter(r => r.id !== old.id); delta = old.base; }
      else if (op === "bill") addBooking(t, { name: "B" + id, pool: pick(["daily", "hotels", "transport"]), total: 1 + rnd(30000), date });
      else if (op === "pay") { if (!bill) continue; const due = bookingStatus(t, bill).unpaid; if (!due) continue; const amount = 1 + rnd(due); bookingTransaction(t, bill, { amount, date, asOf: date, operationId: id, note: "p" }); delta = -amount; }
      else if (op === "back") { if (!bill) continue; const due = bookingStatus(t, bill).pendingRefund; if (!due) continue; const amount = 1 + rnd(due); bookingTransaction(t, bill, { amount, date, asOf: date, refund: true, operationId: id, note: "r" }); delta = amount; }
      else if (op === "cancel") { if (!bill || bill.cancelled) continue; reviseBooking(t, bill, { total: bill.total, fee: rnd(bill.total + 1), cancelled: true, date, note: "c", releaseToDaily: false }); }
      else if (op === "add" || op === "take") { const amount = 1 + rnd(20000); recordFunds(n, { type: op === "add" ? "deposit" : "withdrawal", amount: op === "add" ? amount : -amount, date, note: "m" }); delta = op === "add" ? amount : -amount; }
      else if (op === "move") n = fixedMove(n, { id, date, from: pick([...pools, "savings", "unassigned"]), to: pick([...pools, "unassigned"]), amount: 1 + rnd(9000), note: "m", instant }, date);
      else if (op === "limit") n = fixedTarget(n, { date, amount: 1000 + rnd(15000), reason: "r" }, date);
      else if (op === "day") { if (day === 11) continue; day++; }
      const at = "2027-03-" + String(day + 1).padStart(2, "0"); n = refreshFixedClock(n, T0 + day * 864e5); settleFixedFunding(n, at); validateState(n); s = n; cash += delta; done[op] = (done[op] || 0) + 1;
      const view = fixedProjection(s, at), where = `seed ${seed} step ${step} ${op}`; assert.equal(fundStats(s).actual, cash, where + ": cash"); assert.equal(view.actual, cash, where + ": shown cash");
      assert.equal(Object.values(view.balances).reduce((a, b) => a + b, 0) - view.uncovered, cash, where + ": budgets add up " + JSON.stringify(view.balances));
    } catch (e) { if (e.code === "ERR_ASSERTION") throw e; assert.equal(JSON.stringify(s), before, "a refused step must change nothing"); done["refused " + op] = (done["refused " + op] || 0) + 1; }
  }
  const back = restoreBackup(migrateState({ revision: 0, trips: [], active: null }), JSON.parse(JSON.stringify(makeBackup(s))), "full"); assert.deepEqual([back.trips, back.fund, back.fixedBudget], JSON.parse(JSON.stringify([s.trips, s.fund, s.fixedBudget])), "seed " + seed);
} });
test("every kind of step really happened", () => { console.log(JSON.stringify(done)); for (const op of ["expense", "refund", "edit", "remove", "bill", "pay", "back", "cancel", "add", "take", "move", "limit", "day"]) assert.ok(done[op] > 20, op + " " + done[op]); });
