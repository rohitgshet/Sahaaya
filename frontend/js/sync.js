import {
  checkHealth,
  dispatchIssueRequest,
  fetchAuthorities,
  getSession,
  isAuthRequired,
  pullChanges,
  pushSyncBatch,
  uploadAttachmentBlob,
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
  referral_events: 5,
  education_activities: 6,
  issues: 7,
  issue_events: 8,
  attachments: 9,
};

let syncLock = false;
let backoffMs = 0;
let intervalId = null;

let syncState = {
  mode: "online",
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
    const [outbox, dQueue, atts] = await Promise.all([
      getAll("outbox"),
      getAll("dispatch_queue"),
      getAll("attachments"),
    ]);
    const failed =
      outbox.filter((o) => o.status === "failed").length +
      dQueue.filter((q) => q.status === "failed").length +
      atts.filter((a) => !a.deleted && a.blob_upload_error).length;
    const pending = outbox.length + dQueue.length;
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
  const [outbox, dQueue, atts] = await Promise.all([
    getAll("outbox"),
    getAll("dispatch_queue"),
    getAll("attachments"),
  ]);
  const failed = [];
  for (const o of outbox) {
    if (o.status === "failed") failed.push({ kind: "record", ...o });
  }
  for (const q of dQueue) {
    if (q.status === "failed") {
      failed.push({
        kind: "dispatch",
        entity: "dispatch",
        operation: q.kind,
        last_error: q.last_error,
        attempts: q.attempts,
        ...q,
      });
    }
  }
  for (const a of atts) {
    if (!a.deleted && a.blob_upload_error) {
      failed.push({
        kind: "blob",
        entity: "attachment_blob",
        operation: "upload",
        last_error: a.blob_upload_error,
        attempts: 1,
        ...a,
      });
    }
  }
  return failed;
}

export async function retryFailedOutbox() {
  const [outbox, dQueue, atts] = await Promise.all([
    getAll("outbox"),
    getAll("dispatch_queue"),
    getAll("attachments"),
  ]);

  await withTransaction(["outbox", "dispatch_queue", "attachments"], "readwrite", (stores) => {
    for (const item of outbox) {
      if (item.status === "failed") {
        stores.outbox.put({ ...item, status: "pending", last_error: null });
      }
    }
    for (const q of dQueue) {
      if (q.status === "failed") {
        stores.dispatch_queue.put({ ...q, status: "pending", last_error: null });
      }
    }
    for (const a of atts) {
      if (a.blob_upload_error) {
        stores.attachments.put({ ...a, blob_upload_error: null });
      }
    }
  });
  backoffMs = 0;
  return syncNow({ manual: true });
}

export async function syncNow({ manual = false } = {}) {
  const session = getSession();
  if (!session) return;

  if (session.token === "local-offline-token") {
    const counts = await refreshOutboxCounts();
    setSyncState({ mode: "offline", pendingCount: counts.pending, failedCount: counts.failed });
    return;
  }

  if (isAuthRequired()) {
    await refreshOutboxCounts();
    setSyncState({ mode: "auth_required" });
    return;
  }

  if (syncLock) return;
  syncLock = true;

  try {
    const counts = await refreshOutboxCounts();

    try {
      await checkHealth();
    } catch (_) {
      setSyncState({ mode: "offline", pendingCount: counts.pending, failedCount: counts.failed });
      return;
    }

    setSyncState({
      mode: "syncing",
      pendingCount: counts.pending,
      failedCount: counts.failed,
      lastError: null,
    });

    // Phase 1: Push outbox records parent-first in batches of 50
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
            const merged = r.server_record
              ? { ...orig.payload, ...r.server_record, sync_status: "synced" }
              : { ...orig.payload, sync_status: "synced" };
            if (stores[orig.entity]) {
              stores[orig.entity].put(merged);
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

    // Phase 2: Upload pending attachment blobs (metadata must already be synced)
    const allAttachments = await getAll("attachments");
    const pendingBlobs = allAttachments.filter(
      (a) => !a.deleted && a.sync_status === "synced" && !a.blob_uploaded && !a.blob_upload_error
    );

    for (const att of pendingBlobs) {
      const blobRow = await get("blobs", att.id);
      if (!blobRow?.blob) continue;
      try {
        await uploadAttachmentBlob(att.id, blobRow.blob, att.sha256);
        await put("attachments", { ...att, blob_uploaded: true, blob_upload_error: null });
      } catch (err) {
        if (err.status === 413 || err.status === 415 || err.status === 422) {
          await put("attachments", {
            ...att,
            blob_uploaded: false,
            blob_upload_error: err.code || err.message,
          });
        } else {
          throw err;
        }
      }
    }

    // Phase 3: Process dispatch_queue ONLY after all evidence blobs for that issue are uploaded
    const [dQueue, currentAtts] = await Promise.all([
      getAll("dispatch_queue"),
      getAll("attachments"),
    ]);
    const pendingDispatches = dQueue.filter((q) => q.status !== "failed");

    for (const q of pendingDispatches) {
      const issueEvidence = currentAtts.filter(
        (a) => a.issue_id === q.issue_id && !a.deleted && a.kind === "evidence"
      );
      const blobsReady = issueEvidence.every((a) => a.blob_uploaded === true);
      if (!blobsReady) continue;

      try {
        const res = await dispatchIssueRequest(q.issue_id, {
          op_id: q.op_id,
          authority_id: q.authority_id,
          kind: q.kind,
        });
        await withTransaction(["dispatch_queue", "dispatches"], "readwrite", (stores) => {
          stores.dispatch_queue.delete(q.op_id);
          if (res?.dispatch) stores.dispatches.put(res.dispatch);
        });
      } catch (err) {
        if (err.status >= 400 && err.status < 500 && err.status !== 429) {
          await put("dispatch_queue", {
            ...q,
            status: "failed",
            attempts: (q.attempts || 0) + 1,
            last_error: err.code || err.message,
          });
        } else {
          throw err;
        }
      }
    }

    // Phase 4: Pull server changes + refresh authorities cache
    try {
      const authResp = await fetchAuthorities();
      await withTransaction("authorities", "readwrite", (stores) => {
        for (const a of authResp.authorities || []) {
          stores.authorities.put(a);
        }
      });
    } catch (_) {}

    const seqMeta = await get("meta", "last_seq");
    let sinceSeq = Number(seqMeta?.value || 0);
    let hasMore = true;

    while (hasMore) {
      const pullResp = await pullChanges(sinceSeq, 200);
      const changes = pullResp.changes || {};
      const nextSeq = Number(pullResp.max_seq || sinceSeq);
      hasMore = Boolean(pullResp.has_more);

      const existingByEntity = {};
      for (const entity of ENTITY_STORES) {
        const list = await getAll(entity);
        existingByEntity[entity] = new Map(list.map((rec) => [rec.id, rec]));
      }

      await withTransaction([...ENTITY_STORES, "dispatches", "meta"], "readwrite", (stores) => {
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
            const extra =
              entity === "attachments"
                ? { blob_uploaded: local?.blob_uploaded ?? true }
                : {};
            stores[entity].put({
              ...srv,
              ...extra,
              deleted: srv.deleted ? 1 : 0,
              sync_status: "synced",
            });
          }
        }
        for (const d of changes.dispatches || []) {
          stores.dispatches.put(d);
        }
        if (nextSeq > sinceSeq) {
          stores.meta.put({ key: "last_seq", value: nextSeq });
          sinceSeq = nextSeq;
        }
      });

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

    const counts = await refreshOutboxCounts();
    backoffMs = backoffMs ? Math.min(backoffMs * 2, 60000) : 2000;
    const jitter = Math.floor(Math.random() * 1000);
    setTimeout(() => {
      if (navigator.onLine) {
        syncNow().catch(() => {});
      }
    }, backoffMs + jitter);

    setSyncState({
      mode: "failed",
      pendingCount: counts.pending,
      failedCount: counts.failed,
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
