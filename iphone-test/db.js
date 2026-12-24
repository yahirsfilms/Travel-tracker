export function notebookName(search = globalThis.location?.search || "") {
 const id=new URLSearchParams(search).get("notebook");
 return /^recovery-[0-9a-f-]{36}$/.test(id || "") ? "travel-tracker-v1-"+id : "travel-tracker-v1";
}
const NAME = "roam-iphone-test-" + notebookName();
export function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("state");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () =>
      reject(Error("Close other tracker windows and try again."));
  });
}
export async function read(key = "data") {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state");
    const r = tx.objectStore("state").get(key);
    r.onsuccess = () =>
      resolve(
        r.result ?? { revision: 0, trips: [], active: null, lastBackup: null },
      );
    r.onerror = () => reject(r.error);
    tx.oncomplete = () => db.close();
  });
}
export function write(data, expected, key = "data") {
  return writeNotebook(data, expected, key);
}

export function writeSharedTripDeletion(data, expected, deletedTripId) {
  return writeNotebook(data, expected, "data", deletedTripId);
}

async function writeNotebook(data, expected, key, deletedTripId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state", "readwrite");
    const s = tx.objectStore("state");
    const get = s.get(key);
    let conflict = false, incompatible = false;
    get.onsuccess = () => {
      if ((get.result?.revision ?? 0) !== expected) {
        conflict = true;
        tx.abort();
        return;
      }
      if (get.result?.schemaVersion >= 3 && (data.schemaVersion || 0) < get.result.schemaVersion) {
        const previous = get.result;
        const survivingIds = previous.trips.filter(t => t.id !== deletedTripId).map(t => t.id);
        const removedFixedPlan = previous.coordination
          ? previous.coordination.book.trips.length === 1 && previous.coordination.book.trips[0].id === deletedTripId
          : previous.fixedBudget?.tripId === deletedTripId;
        const validDeletion = deletedTripId && removedFixedPlan && data.schemaVersion === 2
          && survivingIds.length === previous.trips.length - 1
          && data.trips.length === survivingIds.length
          && data.trips.every((t, i) => t.id === survivingIds[i]);
        if (!validDeletion) { incompatible = true; tx.abort(); return; }
      }
      const put=()=>s.put({ ...data, revision: expected + 1 }, key);
      if(key === "data" && get.result?.schemaVersion===3&&data.schemaVersion===4){
        const recovery=s.get('pre-coordination-v3');recovery.onsuccess=()=>{if(!recovery.result)s.put(get.result,'pre-coordination-v3');put();};
      }else if(key === "data" && get.result?.schemaVersion===2&&data.schemaVersion===3){
        const recovery=s.get('pre-fixed-v2');recovery.onsuccess=()=>{if(!recovery.result)s.put(get.result,'pre-fixed-v2');put();};
      }else{
        if(get.result&&get.result.schemaVersion===undefined&&data.schemaVersion===2)s.put(get.result,'pre-accounting-v1');
        put();
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve({ ...data, revision: expected + 1 });
    };
    tx.onabort = () => {
      db.close();
      reject(
        Error(
          incompatible ? "A fixed-budget notebook cannot be overwritten by an older app. Export or open a separate recovery notebook." : conflict
            ? "Another window changed your records. Reload before editing."
            : "Could not save. Your previous records are unchanged.",
        ),
      );
    };
    tx.onerror = () => {};
  });
}

export async function readLegacyRecovery() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state");
    const r = tx.objectStore("state").get("pre-accounting-v1");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    tx.oncomplete = () => db.close();
  });
}

export async function readFixedRecovery(){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction('state'),r=tx.objectStore('state').get('pre-fixed-v2');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}
export async function readCoordinationRecovery(){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction('state'),r=tx.objectStore('state').get('pre-coordination-v3');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();});}

export async function listIndependentTrips() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state");
    const request = tx.objectStore("state").openCursor(IDBKeyRange.bound("trip:", "trip:\uffff"));
    const trips = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const trip = cursor.value.trips.find(t => "trip:" + t.id === cursor.key) ?? cursor.value.trips.find(t => t.id === cursor.value.active);
      if (trip) trips.push({ key: cursor.key, trip });
      cursor.continue();
    };
    tx.oncomplete = () => { db.close(); resolve(trips); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}

export async function deleteIndependentTrip(key, expected) {
  if (!key.startsWith("trip:")) throw Error("Choose an independent trip.");
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state", "readwrite");
    const store = tx.objectStore("state");
    const request = store.get(key);
    request.onsuccess = () => {
      if (request.result?.revision === expected) store.delete(key);
      else tx.abort();
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = () => { db.close(); reject(Error("Could not delete. Reopen the trip and try again.")); };
  });
}

export async function readAllNotebooks() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state"), records = [];
    tx.objectStore("state").openCursor().onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) return;
      if (cursor.key === "data" || String(cursor.key).startsWith("trip:")) records.push({ key: cursor.key, state: cursor.value });
      cursor.continue();
    };
    tx.oncomplete = () => { db.close(); resolve(records); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}

// All or nothing: a restore never replaces a trip and never stops halfway.
export async function addNotebooks(entries) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state", "readwrite"), store = tx.objectStore("state");
    for (const { key, state } of entries) {
      const get = store.get(key);
      get.onsuccess = () => {
        const old = get.result;
        if (old && (key !== "data" || old.trips.length || old.fund?.initialized)) tx.abort();
        else store.put({ ...state, revision: (old?.revision ?? 0) + 1 }, key);
      };
    }
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = () => { db.close(); reject(Error("Could not restore. Your records are unchanged.")); };
  });
}

// Backup notes only (when it was made, whether it was checked); trips and money are not touched.
export async function noteBackups(update) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state", "readwrite");
    tx.objectStore("state").openCursor().onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) return;
      if (cursor.key === "data" || String(cursor.key).startsWith("trip:")) {
        const notes = update(cursor.value, cursor.key);
        if (notes) cursor.update({ ...cursor.value, ...notes, revision: cursor.value.revision + 1 });
      }
      cursor.continue();
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = () => { db.close(); reject(Error("Could not note the backup. Your records are unchanged.")); };
  });
}
