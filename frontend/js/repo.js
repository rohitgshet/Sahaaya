import {
  get,
  getAll,
  put,
  queryByIndex,
  withTransaction,
} from "./db.js";
import { nextHouseholdCode } from "./utils.js";

const listeners = new Set();

export function subscribeRepo(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyRepoChange() {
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

export async function listActive(entity) {
  const all = await getAll(entity);
  return all.filter((item) => !item.deleted);
}

export async function getActive(entity, id) {
  const item = await get(entity, id);
  if (!item || item.deleted) return null;
  return item;
}

export async function listByIndex(entity, indexName, value) {
  const rows = await queryByIndex(entity, indexName, value);
  return rows.filter((item) => !item.deleted);
}

export async function generateHouseholdCode() {
  const [households, counterMeta] = await Promise.all([
    getAll("households"),
    get("meta", "hh_counter"),
  ]);
  const { code } = nextHouseholdCode(households, counterMeta?.value || 0);
  return code;
}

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
    status: "pending",
    attempts: 0,
    last_error: null,
  };

  const storesToOpen =
    entity === "households" ? [entity, "outbox", "meta"] : [entity, "outbox"];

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

  notifyRepoChange();
  return record;
}

export async function updateRecord(entity, id, patch) {
  const ts = nowIso();
  let updatedRecord = null;

  await withTransaction([entity, "outbox"], "readwrite", (stores, tx) => {
    const req = stores[entity].get(id);
    req.onsuccess = () => {
      const existing = req.result;
      if (!existing || existing.deleted) {
        tx.abort();
        return;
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
        status: "pending",
        attempts: 0,
        last_error: null,
      });
    };
  });

  notifyRepoChange();
  return updatedRecord;
}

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
        status: "pending",
        attempts: 0,
        last_error: null,
      });
    };
  });

  notifyRepoChange();
}

export async function getOutboxCount() {
  const items = await getAll("outbox");
  return items.length;
}

export async function getMeta(key) {
  return get("meta", key);
}

export async function setMeta(key, value) {
  return put("meta", { key, value });
}
