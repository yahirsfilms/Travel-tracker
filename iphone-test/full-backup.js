// One file with every trip on this phone. Reading and planning only; db.js does the saving.
import { makeBackup, migrateState, restoreBackup } from "./accounting.js";
import { uid } from "./core.js";
export const FULL_FORMAT = "roam-full-backup";
const KEY = /^(data|trip:[0-9a-f-]{36})$/;
const empty = () => migrateState({ revision: 0, trips: [], active: null, lastBackup: null });
export const isEmptyNotebook = (s) => !s || (!s.trips.length && !s.fund?.initialized);

export function makeFullBackup(records) {
  const notebooks = [], unreadable = [];
  for (const { key, state } of records) {
    try {
      const current = migrateState(state);
      if (!isEmptyNotebook(current)) notebooks.push({ key, backup: makeBackup(current) });
    } catch {
      unreadable.push({ key, record: state }); // one damaged trip must not block the backup of the others
    }
  }
  if (!notebooks.length && !unreadable.length) throw Error("There is nothing to back up yet.");
  return { format: FULL_FORMAT, version: 1, exportedAt: new Date().toISOString(), notebooks, ...(unreadable.length ? { unreadable } : {}) };
}

// Everything a person entered, by id. The daily clock and its automatic funding are left out: they change by themselves.
function recordsOf(s) {
  const out = new Map(), put = (kind, list) => list?.forEach((r) => out.set(kind + r.id, { text: JSON.stringify(r), date: r.date || "" }));
  put("fund:", s.fund?.ledger);
  for (const t of s.trips) { put("expense:", t.transactions); put("bill:", t.bookings); put("budget:", t.adjustments); }
  put("move:", s.fixedBudget?.plan.transfers);
  put("move:", s.coordination?.book.moves);
  return out;
}
const planText = ({ clock, clockReview, fundingDates, ...plan }) => plan;
const contentOf = (s) => JSON.stringify([s.trips, s.fund, s.fixedBudget && planText(s.fixedBudget.plan), s.coordination?.book.moves, s.coordination?.book.trips.map((t) => [t.id, planText(t.plan)])]);
export function compareNotebooks(phone, backup) {
  const a = recordsOf(phone), b = recordsOf(backup), only = (x, y) => [...x].filter(([id, r]) => y.get(id)?.text !== r.text).map(([, r]) => r);
  const onPhone = only(a, b), inBackup = only(b, a);
  return { same: contentOf(migrateState(phone)) === contentOf(backup), onPhone: onPhone.length, inBackup: inBackup.length, newestOnPhone: onPhone.map((r) => r.date).sort().at(-1) || "" };
}

// A file with one trip goes through the same checks as a file with all of them.
export const asFullBackup = (raw, trip) => ({ format: FULL_FORMAT, version: 1, exportedAt: raw.exportedAt, notebooks: [{ key: KEY.test("trip:" + trip.id) ? "trip:" + trip.id : "trip:" + uid(), backup: raw }] });

// Decides what a restore adds. Trips already on this phone are never changed, replaced or silently skipped:
// they are listed as the same, or as a conflict that says what differs and offers the backup's version as a separate trip.
export function planFullRestore(data, records) {
  if (data?.format !== FULL_FORMAT || data.version !== 1 || !Array.isArray(data.notebooks)) throw Error("Unsupported backup.");
  const seen = new Set(), plan = { add: [], same: [], conflicts: [], unreadable: data.unreadable?.length || 0 };
  const label = /^\d{4}-\d\d-\d\d/.exec(data.exportedAt || "")?.[0];
  for (const { key, backup } of data.notebooks) {
    if (!KEY.test(key || "") || seen.has(key)) throw Error("This backup is damaged. Your records are unchanged.");
    seen.add(key);
    const state = restoreBackup(empty(), backup, "full"), names = state.trips.map((t) => t.name), shared = key === "data";
    const here = shared ? records.filter((r) => r.key === "data" && !isEmptyNotebook(r.state)) : records.filter((r) => r.key === key || r.state.trips.some((t) => state.trips.some((x) => x.id === t.id)));
    if (!here.length) { plan.add.push({ key, state }); continue; }
    const unnamed = (s) => ({ ...s, trips: s.trips.map((t) => ({ ...t, name: "-" })) }), found = here.map((r) => compareNotebooks(r.state, state));
    // A copy made by an earlier restore differs in its name only; it must not be made twice.
    if (found.some((d) => d.same) || (!shared && here.some((r) => / \(backup[^)]*\)$/.test(r.state.trips[0]?.name || "") && compareNotebooks(unnamed(r.state), unnamed(state)).same))) { plan.same.push(shared ? "Shared fund" : names.join(", ")); continue; }
    const copy = shared ? null : { key: "trip:" + uid(), state: { ...state, trips: state.trips.map((t) => ({ ...t, name: t.name.slice(0, 75) + ` (backup${label ? " " + label : ""})` })) } };
    plan.conflicts.push({ name: shared ? "Shared fund" : names.join(", "), shared, ...found[0], copy });
  }
  return plan;
}
