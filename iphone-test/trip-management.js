import { dateInZone, dayNumber, POOLS, uid } from "./core.js";
import { fundStats, initializeFund, makeBackup, migrateState, parseBackup, recordFunds, validateState } from "./accounting.js";
import { activateFixedBudget } from "./fixed-budget.js";

export function createIndependentTrip({ name, start, end, zone, currency, opening, reserves = {}, instant }) {
  name = name.trim();
  const today = dateInZone(zone, instant);
  const days = dayNumber(end) - dayNumber(start) + 1;
  if (!name || name.length > 100) throw Error("Enter a trip name.");
  if (days < 1) throw Error("Last day must be on or after the first day.");
  const state = migrateState({ revision: 0, trips: [], active: null, lastBackup: null });
  initializeFund(state, opening, currency, {}, today);
  const id = uid();
  const reserved = POOLS.filter(pool => pool !== "daily").reduce((sum, pool) => sum + (reserves[pool] ?? 0), 0);
  if (reserved > opening) throw Error("Hotels, transportation and emergency must fit within the money set aside.");
  const daily = opening - reserved;
  const target = Math.floor(daily / days);
  state.trips.push({
    id, name, start, end, zone, currency, included: true, fundRate: 1,
    dateCertainty: "estimated", originalTarget: target,
    budgets: Object.fromEntries(POOLS.map(pool => [pool, pool === "daily" ? daily : (reserves[pool] ?? 0)])),
    bookings: [], changes: [], reserved: {}, adjustments: [], transactions: [],
    rates: { [currency]: 1 }, expenseCurrency: currency,
  });
  state.active = id;
  state.backupNeeded = true;
  validateState(state);
  const activation = start > today ? start : today;
  return target && end >= activation
    ? activateFixedBudget(state, { tripId: id, start: activation, target, asOf: today, instant })
    : state;
}

function removeTrip(next, id) {
  next.trips = next.trips.filter(t => t.id !== id);
  if (next.active === id) next.active = next.trips.find(t => t.included && !t.closed)?.id
    ?? next.trips.find(t => t.included)?.id ?? next.trips[0]?.id ?? null;
  next.referenceFunds = (next.referenceFunds ?? []).filter(ref => next.trips.some(t => t.archiveId === ref.id));
}

function preserveCash(next, actual, date) {
  const difference = actual - fundStats(next).actual;
  if (difference) recordFunds(next, {
    date, amount: difference, observed: actual, type: "reconciliation",
    note: "Preserve recorded cash after deleting a trip.",
  });
}

export function deleteLegacyTrip(state, id, date) {
  if (!state.trips.some(t => t.id === id)) throw Error("That trip is no longer available.");
  const next = structuredClone(state);
  removeTrip(next, id);
  if (next.coordination) {
    const book = next.coordination.book;
    book.trips = book.trips.filter(t => t.id !== id);
    // Retain each surviving trip's side of a transfer through the shared fund.
    for (const move of book.moves) {
      if (move.from.tripId === id) move.from = { envelope: "unassigned" };
      if (move.to.tripId === id) move.to = { envelope: "unassigned" };
      delete move.dates[id];
    }
    book.moves = book.moves.filter(move => move.from.tripId || move.to.tripId);
    if (!book.trips.length) delete next.coordination;
  }

  if (next.fixedBudget && !next.coordination) {
    if (next.fixedBudget.tripId === id || state.coordination) {
      delete next.fixedBudget;
      next.schemaVersion = 2;
    } else if (next.fixedBudget.baseline.trips.some(t => t.id === id)) {
      const baseline = parseBackup(next.fixedBudget.baseline);
      const baselineCash = fundStats(baseline).actual;
      removeTrip(baseline, id);
      preserveCash(baseline, baselineCash, date);
      next.fixedBudget.baseline = makeBackup(baseline);
    }
  }

  preserveCash(next, fundStats(state).actual, date);
  return validateState(next);
}
