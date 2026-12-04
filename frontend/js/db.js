/**
 * Hand-written Promise-based IndexedDB wrapper for SAHAAYA (scoped per signed-in user).
 */

const DB_PREFIX = "sahaaya_db_";
const DB_VERSION = 2;

export const ENTITY_STORES = [
  "households",
  "patients",
  "visits",
  "follow_ups",
  "referrals",
  "referral_events",
  "education_activities",
  "issues",
  "issue_events",
  "attachments",
];

let currentUserId = "anon";
let dbPromise = null;

export function setActiveDbUser(userId) {
  const next = userId || "anon";
  if (next !== currentUserId) {
    currentUserId = next;
    resetDBConnection();
  }
}

export function resetDBConnection() {
  if (dbPromise) {
    dbPromise.then((db) => db.close()).catch(() => {});
    dbPromise = null;
  }
}

export async function clearCurrentUserDB() {
  const dbName = `${DB_PREFIX}${currentUserId}`;
  resetDBConnection();
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error("Failed to clear local database"));
    req.onblocked = () => resolve();
  });
}

export function openDB() {
  if (dbPromise) return dbPromise;

  const dbName = `${DB_PREFIX}${currentUserId}`;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains("households")) {
        const s = db.createObjectStore("households", { keyPath: "id" });
        s.createIndex("household_code", "household_code", { unique: false });
        s.createIndex("updated_at", "updated_at", { unique: false });
        s.createIndex("deleted", "deleted", { unique: false });
      }
      if (!db.objectStoreNames.contains("patients")) {
        const s = db.createObjectStore("patients", { keyPath: "id" });
        s.createIndex("household_id", "household_id", { unique: false });
        s.createIndex("updated_at", "updated_at", { unique: false });
        s.createIndex("deleted", "deleted", { unique: false });
      }
      if (!db.objectStoreNames.contains("visits")) {
        const s = db.createObjectStore("visits", { keyPath: "id" });
        s.createIndex("household_id", "household_id", { unique: false });
        s.createIndex("patient_id", "patient_id", { unique: false });
        s.createIndex("visit_date", "visit_date", { unique: false });
        s.createIndex("updated_at", "updated_at", { unique: false });
        s.createIndex("deleted", "deleted", { unique: false });
      }
      if (!db.objectStoreNames.contains("follow_ups")) {
        const s = db.createObjectStore("follow_ups", { keyPath: "id" });
        s.createIndex("patient_id", "patient_id", { unique: false });
        s.createIndex("due_date", "due_date", { unique: false });
        s.createIndex("status", "status", { unique: false });
        s.createIndex("updated_at", "updated_at", { unique: false });
        s.createIndex("deleted", "deleted", { unique: false });
      }
      if (!db.objectStoreNames.contains("referrals")) {
        const s = db.createObjectStore("referrals", { keyPath: "id" });
        s.createIndex("patient_id", "patient_id", { unique: false });
        s.createIndex("status", "status", { unique: false });
        s.createIndex("updated_at", "updated_at", { unique: false });
        s.createIndex("deleted", "deleted", { unique: false });
      }
      if (!db.objectStoreNames.contains("referral_events")) {
        const s = db.createObjectStore("referral_events", { keyPath: "id" });
        s.createIndex("referral_id", "referral_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("education_activities")) {
        const s = db.createObjectStore("education_activities", { keyPath: "id" });
        s.createIndex("household_id", "household_id", { unique: false });
        s.createIndex("visit_id", "visit_id", { unique: false });
        s.createIndex("updated_at", "updated_at", { unique: false });
        s.createIndex("deleted", "deleted", { unique: false });
      }
      if (!db.objectStoreNames.contains("issues")) {
        const s = db.createObjectStore("issues", { keyPath: "id" });
        s.createIndex("patient_id", "patient_id", { unique: false });
        s.createIndex("household_id", "household_id", { unique: false });
        s.createIndex("status", "status", { unique: false });
        s.createIndex("reference_no", "reference_no", { unique: false });
      }
      if (!db.objectStoreNames.contains("issue_events")) {
        const s = db.createObjectStore("issue_events", { keyPath: "id" });
        s.createIndex("issue_id", "issue_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("attachments")) {
        const s = db.createObjectStore("attachments", { keyPath: "id" });
        s.createIndex("issue_id", "issue_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("blobs")) {
        db.createObjectStore("blobs", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("dispatches")) {
        const s = db.createObjectStore("dispatches", { keyPath: "id" });
        s.createIndex("issue_id", "issue_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("authorities")) {
        db.createObjectStore("authorities", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("dispatch_queue")) {
        const s = db.createObjectStore("dispatch_queue", { keyPath: "op_id" });
        s.createIndex("issue_id", "issue_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("outbox")) {
        const s = db.createObjectStore("outbox", { keyPath: "op_id" });
        s.createIndex("entity", "entity", { unique: false });
        s.createIndex("record_id", "record_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open IndexedDB"));
  });

  return dbPromise;
}

export function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
  });
}

export async function withTransaction(storeNames, mode, callback) {
  const db = await openDB();
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];

  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    const stores = {};
    for (const name of names) {
      stores[name] = tx.objectStore(name);
    }

    let callbackResult;
    try {
      callbackResult = callback(stores, tx);
    } catch (err) {
      try {
        tx.abort();
      } catch (_) {}
      reject(err);
      return;
    }

    tx.oncomplete = () => resolve(callbackResult);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function getAll(storeName) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readonly");
  return reqToPromise(tx.objectStore(storeName).getAll());
}

export async function get(storeName, key) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readonly");
  return reqToPromise(tx.objectStore(storeName).get(key));
}

export async function put(storeName, value) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readwrite");
  const req = tx.objectStore(storeName).put(value);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB put failed"));
  });
}

export async function remove(storeName, key) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readwrite");
  tx.objectStore(storeName).delete(key);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB delete failed"));
  });
}

export async function queryByIndex(storeName, indexName, value) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readonly");
  const index = tx.objectStore(storeName).index(indexName);
  return reqToPromise(index.getAll(value));
}
