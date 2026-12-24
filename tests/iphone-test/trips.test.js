// Independent trips: creating, deleting and keeping money exact.
import test from "node:test"; import assert from "node:assert/strict"; import "fake-indexeddb/auto";
import { createIndependentTrip, deleteLegacyTrip } from "../../iphone-test/trip-management.js"; import { fundStats, makeBackup, parseBackup, restoreBackup, migrateState, saveExpense, validateState } from "../../iphone-test/accounting.js";
import { fixedProjection } from "../../iphone-test/fixed-budget.js"; import { read, write, listIndependentTrips, deleteIndependentTrip } from "../../iphone-test/db.js";
const instant = Date.UTC(2027, 2, 10, 12), base = { name: "Japan", start: "2027-03-08", end: "2027-03-17", zone: "UTC", currency: "USD", opening: 200000, instant }, make = more => createIndependentTrip({ ...base, ...more });
const empty = () => migrateState({ revision: 0, trips: [], active: null, lastBackup: null });

test("a new trip holds exactly the money set aside, reserves included", () => {
  const s = make({ reserves: { hotels: 60000, transport: 20000, emergency: 10000 } }), x = fixedProjection(s, "2027-03-10");
  assert.equal(fundStats(s).actual, 200000); assert.equal(x.target, 11000); assert.equal(x.balances.hotels, 60000); assert.equal(x.balances.daily, 88000); assert.equal(x.balances.unassigned, 22000);      // two days are already over
  assert.equal(Object.values(x.balances).reduce((a, b) => a + b, 0), 200000);
});
test("impossible trips are refused", () => {
  assert.throws(() => make({ name: "  " }), /name/); assert.throws(() => make({ end: "2027-03-01" }), /Last day/); assert.throws(() => make({ reserves: { hotels: 200001 } }), /must fit/);
});
test("trips with no money, finished trips and one-day trips can be made", () => {
  for (const more of [{ opening: 0 }, { start: "2027-01-01", end: "2027-01-05" }, { start: "2027-03-10", end: "2027-03-10" }, { opening: 3 }]) { const s = make(more); validateState(s); assert.equal(fundStats(s).actual, more.opening ?? 200000); }
});
test("trips are stored apart, and deleting one leaves the other untouched", async () => {
  const a = make(), b = make({ name: "Mexico", opening: 90000 }), ka = "trip:" + a.active, kb = "trip:" + b.active; await write(a, 0, ka); await write(b, 0, kb);
  assert.deepEqual((await listIndependentTrips()).map(x => x.trip.name).sort(), ["Japan", "Mexico"]); const before = JSON.stringify(await read(kb));
  await assert.rejects(deleteIndependentTrip(ka, 99), /Could not delete/); await deleteIndependentTrip(ka, 1);
  assert.deepEqual((await listIndependentTrips()).map(x => x.trip.name), ["Mexico"]); assert.equal(JSON.stringify(await read(kb)), before); await assert.rejects(deleteIndependentTrip("data", 0), /independent/);
});
test("a trip backup comes back with the same money and records", () => {
  const s = make(), t = s.trips[0]; saveExpense(t, { id: "ramen", date: "2027-03-10", amount: 300000, currency: "JPY", rate: 0.0065, base: 1950, pool: "daily", fundingSource: "daily", category: "Food & drink", note: "" }, undefined, "2027-03-10"); validateState(s);
  const back = restoreBackup(empty(), JSON.parse(JSON.stringify(makeBackup(s))), "full"); assert.equal(fundStats(back).actual, 198050); assert.deepEqual(back.trips[0].transactions, t.transactions);
});
test("deleting an older shared trip keeps the recorded cash", () => {
  const s = make(), before = fundStats(s).actual, next = deleteLegacyTrip(s, s.active, "2027-03-10"); assert.equal(next.trips.length, 0); assert.equal(fundStats(next).actual, before); assert.equal(s.trips.length, 1); assert.throws(() => deleteLegacyTrip(s, "none", "2027-03-10"), /no longer/);
});
