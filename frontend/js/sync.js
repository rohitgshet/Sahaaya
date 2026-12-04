import {
  checkHealth,
  getSession,
  isAuthRequired,
  pullChanges,
  pushSyncBatch,
} from "./api.js";
import {
  ENTITY_STORES,
  get,
  getAll,
  put,
  withTransaction,
} from "./db.js";
import { notifyRepoChange } from "./repo.js";
import { showToast } from "./ui.js";
import { nextHouseholdCode } from "./utils.js";

const ENTITY_ORDER = {
  households: 0,
  patients: 1,
  visits: 2,
  follow_ups: 3,
  referrals: 4,
  education_activities: 5,
};

let syncLock = false;
let backoffMs = 0;
let intervalId = null;

let syncState = {
  mode: "online", // 'online' | 'offline' | 'syncing' | 'synced' | 'failed' | 'auth_required'
  pendingCount: 0,
  failedCount: 0,
  lastSyncedAt: null,
  lastError: null,
};

const syncListeners = new Set();

export function subscribeSyncState(fn) {
  syncListeners.add(fn);
  fn({ ...syncState });
  return () => syncListeners.delete(fn);
}

export function getSyncState() {
  return { ...syncState };
}

function setSyncState(patch) {
  syncState = { ...syncState, ...patch };
  for (const fn of syncListeners) {
    try {
      fn({ ...syncState });
    } catch (err) {
      console.error("Sync state listener error:", err);
    }
  }
}

export async function refreshOutboxCounts() {
  const session = getSession();
  if (!session) {
    setSyncState({ pendingCount: 0, failedCount: 0 });
    return { pending: 0, failed: 0 };
  }
  try {
    const outbox = await getAll("outbox");
    const failed = outbox.filter((o) => o.status === "failed").length;
    const pending = outbox.length;
    const lastMeta = await get("meta", "last_synced_at");
    setSyncState({
      pendingCount: pending,
      failedCount: failed,
      lastSyncedAt: lastMeta?.value || syncState.lastSyncedAt,
    });
    return { pending, failed };
  } catch (_) {
    return { pending: 0, failed: 0 };
  }
}

export async function getFailedOutboxItems() {
  const outbox = await getAll("outbox");
  return outbox.filter((o) => o.status === "failed");
}

export async function retryFailedOutbox() {
  const outbox = await getAll("outbox");
  const failed = outbox.filter((o) => o.status === "failed");
  if (failed.length === 0) return syncNow({ manual: true });

  await withTransaction("outbox", "readwrite", (stores) => {
    for (const item of failed) {
      stores.outbox.put({
        ...item,
        status: "pending",
        last_error: null,
      });
    }
  });
  backoffMs = 0;
  return syncNow({ manual: true });
}

export async function syncNow({ manual = false } = {}) {
  const session = getSession();
  if (!session) return;

  if (isAuthRequired()) {
    await refreshOutboxCounts();
    setSyncState({ mode: "auth_required" });
    return;
  }

  if (syncLock) return;
  syncLock = true;

  try {
    const counts = await refreshOutboxCounts();

    // Never trust navigator.onLine alone — confirm with GET /api/health
    try {
      await checkHealth();
    } catch (_) {
      setSyncState({
        mode: "offline",
        pendingCount: counts.pending,
        failedCount: counts.failed,
      });
      return;
    }

    setSyncState({
      mode: "syncing",
      pendingCount: counts.pending,
      failedCount: counts.failed,
      lastError: null,
    });

    // 1. Push pending outbox items in parent-first batches of 50
    const allOutbox = await getAll("outbox");
    const pendingItems = allOutbox
      .filter((o) => o.status !== "failed")
      .sort(
        (a, b) =>
          (ENTITY_ORDER[a.entity] ?? 99) - (ENTITY_ORDER[b.entity] ?? 99) ||
          (a.created_at || "").localeCompare(b.created_at || "")
      );

    let sawStaleNotice = false;

    for (let i = 0; i < pendingItems.length; i += 50) {
      const batch = pendingItems.slice(i, i + 50);
      const reqPayload = batch.map((o) => ({
        op_id: o.op_id,
        entity: o.entity,
        record_id: o.record_id,
        operation: o.operation,
        payload: o.payload,
      }));

      const resp = await pushSyncBatch(reqPayload);
      const results = resp.results || [];
      const batchByOp = new Map(batch.map((b) => [b.op_id, b]));

      await withTransaction([...ENTITY_STORES, "outbox"], "readwrite", (stores) => {
        for (const r of results) {
          const orig = batchByOp.get(r.op_id);
          if (!orig) continue;

          if (r.status === "applied" || r.status === "skipped") {
            stores.outbox.delete(r.op_id);
            if (r.server_record && stores[orig.entity]) {
              stores[orig.entity].put({
                ...r.server_record,
                sync_status: "synced",
              });
            } else if (stores[orig.entity]) {
              stores[orig.entity].put({
                ...orig.payload,
                sync_status: "synced",
              });
            }
          } else if (r.status === "rejected" && r.reason === "STALE_UPDATE" && r.server_record) {
            stores.outbox.delete(r.op_id);
            if (stores[orig.entity]) {
              stores[orig.entity].put({
                ...r.server_record,
                sync_status: "synced",
              });
            }
            sawStaleNotice = true;
          } else if (r.status === "rejected") {
            stores.outbox.put({
              ...orig,
              status: "failed",
              attempts: (orig.attempts || 0) + 1,
              last_error: r.reason || "REJECTED",
            });
          }
        }
      });
    }

    if (sawStaleNotice) {
      showToast("Your change was older than the server's; server version applied.", "warning");
    }

    // 2. Pull server changes since last_seq
    const seqMeta = await get("meta", "last_seq");
    let sinceSeq = Number(seqMeta?.value || 0);
    let hasMore = true;

    while (hasMore) {
      const pullResp = await pullChanges(sinceSeq, 200);
      const changes = pullResp.changes || {};
      const nextSeq = Number(pullResp.max_seq || sinceSeq);
      hasMore = Boolean(pullResp.has_more);

      // Read existing local records so we don't overwrite newer local pending edits
      const existingByEntity = {};
      for (const entity of ENTITY_STORES) {
        const list = await getAll(entity);
        existingByEntity[entity] = new Map(list.map((rec) => [rec.id, rec]));
      }

      await withTransaction([...ENTITY_STORES, "meta"], "readwrite", (stores) => {
        for (const entity of ENTITY_STORES) {
          const rows = changes[entity] || [];
          const localMap = existingByEntity[entity];
          for (const srv of rows) {
            const local = localMap.get(srv.id);
            if (
              local &&
              local.sync_status === "pending" &&
              (local.updated_at || "") >= (srv.updated_at || "")
            ) {
              continue;
            }
            stores[entity].put({
              ...srv,
              deleted: srv.deleted ? 1 : 0,
              sync_status: "synced",
            });
          }
        }
        if (nextSeq > sinceSeq) {
          stores.meta.put({ key: "last_seq", value: nextSeq });
          sinceSeq = nextSeq;
        }
      });

      // Keep household code counter in sync with pulled households
      const pulledHh = await getAll("households");
      const counterMeta = await get("meta", "hh_counter");
      const { counter } = nextHouseholdCode(pulledHh, counterMeta?.value || 0);
      await put("meta", { key: "hh_counter", value: Math.max(0, counter - 1) });
    }

    const nowIso = new Date().toISOString();
    await put("meta", { key: "last_synced_at", value: nowIso });

    const finalCounts = await refreshOutboxCounts();
    backoffMs = 0;

    setSyncState({
      mode: finalCounts.failed > 0 ? "failed" : "synced",
      pendingCount: finalCounts.pending,
      failedCount: finalCounts.failed,
      lastSyncedAt: nowIso,
      lastError: finalCounts.failed > 0 ? "Some items failed server validation." : null,
    });

    notifyRepoChange();
    if (manual && finalCounts.failed === 0) {
      showToast("Sync complete.", "success");
    }
  } catch (err) {
    if (err.status === 401 || isAuthRequired()) {
      const counts = await refreshOutboxCounts();
      setSyncState({
        mode: "auth_required",
        pendingCount: counts.pending,
        failedCount: counts.failed,
      });
      return;
    }

    // Network/5xx failure: keep local data and outbox intact, apply backoff with jitter
    const outbox = await getAll("outbox").catch(() => []);
    backoffMs = backoffMs ? Math.min(backoffMs * 2, 60000) : 2000;
    const jitter = Math.floor(Math.random() * 1000);
    setTimeout(() => {
      if (navigator.onLine) {
        syncNow().catch(() => {});
      }
    }, backoffMs + jitter);

    setSyncState({
      mode: "failed",
      pendingCount: outbox.length,
      failedCount: outbox.filter((o) => o.status === "failed").length,
      lastError: err.message || "Network or server error",
    });
  } finally {
    syncLock = false;
  }
}

export function registerBackgroundSync() {
  if ("serviceWorker" in navigator && "SyncManager" in window) {
    navigator.serviceWorker.ready
      .then((reg) => reg.sync.register("sahaaya-sync"))
      .catch(() => {});
  }
}

export function startSyncLoop() {
  if (intervalId) return;

  window.addEventListener("online", () => {
    syncNow().catch(() => {});
  });
  window.addEventListener("offline", async () => {
    const counts = await refreshOutboxCounts();
    setSyncState({
      mode: "offline",
      pendingCount: counts.pending,
      failedCount: counts.failed,
    });
  });

  intervalId = setInterval(() => {
    if (navigator.onLine) {
      syncNow().catch(() => {});
    }
  }, 30000);

  syncNow().catch(() => {});
}
