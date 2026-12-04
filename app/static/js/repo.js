import {
  ENTITY_STORES,
  get,
  getAll,
  put,
  queryByIndex,
  reqToPromise,
  withTransaction,
} from "./db.js";
import { nextHouseholdCode } from "./utils.js";

const listeners = new Set();

/**
 * Subscribe to repository mutations (used to refresh views/stats).
 * @param {() => void} fn
 * @returns {() => void} Unsubscribe function
 */
export function subscribeRepo(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyChange() {
  for (const fn of listeners) {
    try {
      fn();
    } catch (err) {
      console.error("Repo listener error:", err);
    }
  }
}

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * List all non-deleted records in an entity store.
 * @param {string} entity
 * @returns {Promise<any[]>}
 */
export async function listActive(entity) {
  const all = await getAll(entity);
  return all.filter((item) => !item.deleted);
}

/**
 * Get a single active record by ID.
 * @param {string} entity
 * @param {string} id
 * @returns {Promise<any|null>}
 */
export async function getActive(entity, id) {
  const item = await get(entity, id);
  if (!item || item.deleted) return null;
  return item;
}

/**
 * Query active records by an index.
 * @param {string} entity
 * @param {string} indexName
 * @param {IDBValidKey} value
 * @returns {Promise<any[]>}
 */
export async function listByIndex(entity, indexName, value) {
  const rows = await queryByIndex(entity, indexName, value);
  return rows.filter((item) => !item.deleted);
}

/**
 * Generate next HH-xxxx code using existing households and stored meta counter.
 * @returns {Promise<string>}
 */
export async function generateHouseholdCode() {
  const [households, counterMeta] = await Promise.all([
    getAll("households"),
    get("meta", "hh_counter"),
  ]);
  const { code } = nextHouseholdCode(households, counterMeta?.value || 0);
  return code;
}

/**
 * Create a new record and queue an outbox entry in ONE IndexedDB transaction.
 * @param {string} entity
 * @param {Record<string, any>} data
 * @returns {Promise<any>}
 */
export async function createRecord(entity, data) {
  const ts = nowIso();
  const record = {
    ...data,
    id: data.id || newId(),
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };

  const outboxEntry = {
    op_id: newId(),
    entity,
    record_id: record.id,
    operation: "create",
    payload: record,
    created_at: ts,
    attempts: 0,
    last_error: null,
  };

  const storesToOpen = entity === "households" ? [entity, "outbox", "meta"] : [entity, "outbox"];

  await withTransaction(storesToOpen, "readwrite", (stores) => {
    stores[entity].put(record);
    stores.outbox.put(outboxEntry);
    if (entity === "households" && record.household_code) {
      const m = /^HH-(\d+)$/.exec(record.household_code);
      if (m) {
        stores.meta.put({ key: "hh_counter", value: Number(m[1]) });
      }
    }
  });

  notifyChange();
  return record;
}

/**
 * Update an existing record and queue an outbox entry in ONE IndexedDB transaction.
 * @param {string} entity
 * @param {string} id
 * @param {Record<string, any>} patch
 * @returns {Promise<any>}
 */
export async function updateRecord(entity, id, patch) {
  const ts = nowIso();
  let updatedRecord = null;

  await withTransaction([entity, "outbox"], "readwrite", (stores) => {
    const req = stores[entity].get(id);
    req.onsuccess = () => {
      const existing = req.result;
      if (!existing || existing.deleted) {
        throw new Error(`${entity} record not found`);
      }
      updatedRecord = {
        ...existing,
        ...patch,
        id: existing.id,
        created_at: existing.created_at,
        updated_at: ts,
        deleted: 0,
        sync_status: "pending",
      };
      stores[entity].put(updatedRecord);
      stores.outbox.put({
        op_id: newId(),
        entity,
        record_id: id,
        operation: "update",
        payload: updatedRecord,
        created_at: ts,
        attempts: 0,
        last_error: null,
      });
    };
  });

  notifyChange();
  return updatedRecord;
}

/**
 * Soft-delete a record and queue an outbox entry in ONE IndexedDB transaction.
 * @param {string} entity
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function softDeleteRecord(entity, id) {
  const ts = nowIso();

  await withTransaction([entity, "outbox"], "readwrite", (stores) => {
    const req = stores[entity].get(id);
    req.onsuccess = () => {
      const existing = req.result;
      if (!existing) return;
      const tombstoned = {
        ...existing,
        deleted: 1,
        updated_at: ts,
        sync_status: "pending",
      };
      stores[entity].put(tombstoned);
      stores.outbox.put({
        op_id: newId(),
        entity,
        record_id: id,
        operation: "delete",
        payload: tombstoned,
        created_at: ts,
        attempts: 0,
        last_error: null,
      });
    };
  });

  notifyChange();
}

/**
 * Get pending outbox count (for diagnostics / Phase 2 readiness).
 * @returns {Promise<number>}
 */
export async function getOutboxCount() {
  const items = await getAll("outbox");
  return items.length;
}

/**
 * First-load bootstrap: if local IndexedDB has no households/patients/meta hydration flag,
 * pull initial seed/changes from GET /api/changes?since=0.
 * If offline or request fails, leaves DB gracefully empty without throwing.
 * @returns {Promise<{hydrated: boolean, offline: boolean}>}
 */
export async function bootstrapFromServer() {
  const hydratedMeta = await get("meta", "bootstrapped");
  const existingHouseholds = await getAll("households");

  if (hydratedMeta?.value || existingHouseholds.length > 0) {
    return { hydrated: false, offline: false };
  }

  try {
    const resp = await fetch("/api/changes?since=0", {
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) {
      return { hydrated: false, offline: true };
    }
    const payload = await resp.json();
    const changes = payload.changes || {};

    await withTransaction([...ENTITY_STORES, "meta"], "readwrite", (stores) => {
      for (const entity of ENTITY_STORES) {
        const list = changes[entity] || [];
        for (const rec of list) {
          stores[entity].put({
            ...rec,
            sync_status: "synced",
          });
        }
      }
      const { counter } = nextHouseholdCode(changes.households || [], 0);
      stores.meta.put({ key: "hh_counter", value: Math.max(0, counter - 1) });
      stores.meta.put({
        key: "bootstrapped",
        value: true,
        server_time: payload.server_time || nowIso(),
      });
    });

    notifyChange();
    return { hydrated: true, offline: false };
  } catch (_) {
    return { hydrated: false, offline: true };
  }
}

/**
 * Get a meta value.
 * @param {string} key
 */
export async function getMeta(key) {
  return get("meta", key);
}

/**
 * Set a meta value.
 * @param {string} key
 * @param {any} value
 */
export async function setMeta(key, value) {
  return put("meta", { key, value });
}
