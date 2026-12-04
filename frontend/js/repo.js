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

export function newId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function makeOutbox(entity, recordId, operation, payload, ts) {
  return {
    op_id: newId(),
    entity,
    record_id: recordId,
    operation,
    payload,
    created_at: ts,
    status: "pending",
    attempts: 0,
    last_error: null,
  };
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

export async function generateIssueReference() {
  const [issues, counterMeta] = await Promise.all([
    getAll("issues"),
    get("meta", "iss_counter"),
  ]);
  let maxNum = Number(counterMeta?.value || 0);
  for (const iss of issues) {
    const m = /^ISS-(\d+)$/.exec(iss.reference_no || "");
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  const next = maxNum + 1;
  return `ISS-${String(next).padStart(4, "0")}`;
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
  const outboxEntry = makeOutbox(entity, record.id, "create", record, ts);
  const storesToOpen =
    entity === "households" ? [entity, "outbox", "meta"] : [entity, "outbox"];

  await withTransaction(storesToOpen, "readwrite", (stores) => {
    stores[entity].put(record);
    stores.outbox.put(outboxEntry);
    if (entity === "households" && record.household_code) {
      const m = /^HH-(\d+)$/.exec(record.household_code);
      if (m) stores.meta.put({ key: "hh_counter", value: Number(m[1]) });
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
      stores.outbox.put(makeOutbox(entity, id, "update", updatedRecord, ts));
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
      stores.outbox.put(makeOutbox(entity, id, "delete", tombstoned, ts));
    };
  });
  notifyRepoChange();
}

/**
 * Saving a visit with education topics creates education_activities records in ONE transaction.
 */
export async function createVisitWithEducation(visitData) {
  const ts = nowIso();
  const visit = {
    ...visitData,
    id: visitData.id || newId(),
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };
  const topics = Array.isArray(visit.education_topics) ? visit.education_topics : [];
  const eduRecords = topics.map((topic) => ({
    id: newId(),
    household_id: visit.household_id || null,
    visit_id: visit.id,
    topic,
    activity_date: visit.visit_date,
    participants_count: 1,
    notes: visit.observations || `Recorded during visit (${visit.purpose})`,
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  }));

  await withTransaction(["visits", "education_activities", "outbox"], "readwrite", (stores) => {
    stores.visits.put(visit);
    stores.outbox.put(makeOutbox("visits", visit.id, "create", visit, ts));
    for (const edu of eduRecords) {
      stores.education_activities.put(edu);
      stores.outbox.put(makeOutbox("education_activities", edu.id, "create", edu, ts));
    }
  });

  notifyRepoChange();
  return visit;
}

/**
 * Create a referral + initial referral_event in ONE transaction.
 */
export async function createReferralWithEvent(refData, note = "Referral created") {
  const ts = nowIso();
  const referral = {
    ...refData,
    id: refData.id || newId(),
    status: refData.status || "Pending",
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };
  const ev = {
    id: newId(),
    referral_id: referral.id,
    from_status: null,
    to_status: referral.status,
    note,
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };

  await withTransaction(["referrals", "referral_events", "outbox"], "readwrite", (stores) => {
    stores.referrals.put(referral);
    stores.outbox.put(makeOutbox("referrals", referral.id, "create", referral, ts));
    stores.referral_events.put(ev);
    stores.outbox.put(makeOutbox("referral_events", ev.id, "create", ev, ts));
  });

  notifyRepoChange();
  return referral;
}

export async function updateReferralWithEvent(id, patch, note = "") {
  const ts = nowIso();
  let updated = null;

  await withTransaction(["referrals", "referral_events", "outbox"], "readwrite", (stores, tx) => {
    const req = stores.referrals.get(id);
    req.onsuccess = () => {
      const existing = req.result;
      if (!existing || existing.deleted) {
        tx.abort();
        return;
      }
      updated = {
        ...existing,
        ...patch,
        id: existing.id,
        created_at: existing.created_at,
        updated_at: ts,
        deleted: 0,
        sync_status: "pending",
      };
      stores.referrals.put(updated);
      stores.outbox.put(makeOutbox("referrals", id, "update", updated, ts));
      if (patch.status && patch.status !== existing.status) {
        const ev = {
          id: newId(),
          referral_id: id,
          from_status: existing.status,
          to_status: patch.status,
          note: note || `Status changed to ${patch.status}`,
          created_at: ts,
          updated_at: ts,
          deleted: 0,
          sync_status: "pending",
        };
        stores.referral_events.put(ev);
        stores.outbox.put(makeOutbox("referral_events", ev.id, "create", ev, ts));
      }
    };
  });

  notifyRepoChange();
  return updated;
}

/**
 * Write issue + issue_event + outbox (+ optional dispatch_queue) in ONE transaction.
 */
export async function createIssueWithEvent(issueData, eventData, dispatchSpec = null) {
  const ts = nowIso();
  const issue = {
    ...issueData,
    id: issueData.id || newId(),
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };
  const ev = {
    id: newId(),
    issue_id: issue.id,
    type: eventData.type || "created",
    from_status: eventData.from_status || null,
    to_status: eventData.to_status || issue.status,
    note: eventData.note || "",
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };

  const storesList = ["issues", "issue_events", "outbox", "meta"];
  if (dispatchSpec) storesList.push("dispatch_queue");

  await withTransaction(storesList, "readwrite", (stores) => {
    stores.issues.put(issue);
    stores.outbox.put(makeOutbox("issues", issue.id, "create", issue, ts));
    stores.issue_events.put(ev);
    stores.outbox.put(makeOutbox("issue_events", ev.id, "create", ev, ts));
    const m = /^ISS-(\d+)$/.exec(issue.reference_no || "");
    if (m) stores.meta.put({ key: "iss_counter", value: Number(m[1]) });
    if (dispatchSpec) {
      stores.dispatch_queue.put({
        op_id: newId(),
        issue_id: issue.id,
        authority_id: dispatchSpec.authority_id,
        kind: dispatchSpec.kind || "initial",
        status: "pending",
        attempts: 0,
        last_error: null,
        created_at: ts,
      });
    }
  });

  notifyRepoChange();
  return issue;
}

export async function updateIssueWithEvent(issueId, patch, eventData, dispatchSpec = null) {
  const ts = nowIso();
  let updated = null;
  const storesList = ["issues", "issue_events", "outbox"];
  if (dispatchSpec) storesList.push("dispatch_queue");

  await withTransaction(storesList, "readwrite", (stores, tx) => {
    const req = stores.issues.get(issueId);
    req.onsuccess = () => {
      const existing = req.result;
      if (!existing || existing.deleted) {
        tx.abort();
        return;
      }
      updated = {
        ...existing,
        ...patch,
        id: existing.id,
        created_at: existing.created_at,
        updated_at: ts,
        deleted: 0,
        sync_status: "pending",
      };
      stores.issues.put(updated);
      stores.outbox.put(makeOutbox("issues", issueId, "update", updated, ts));
      if (eventData) {
        const ev = {
          id: newId(),
          issue_id: issueId,
          type: eventData.type,
          from_status: eventData.from_status ?? existing.status,
          to_status: eventData.to_status ?? updated.status,
          note: eventData.note || "",
          created_at: ts,
          updated_at: ts,
          deleted: 0,
          sync_status: "pending",
        };
        stores.issue_events.put(ev);
        stores.outbox.put(makeOutbox("issue_events", ev.id, "create", ev, ts));
      }
      if (dispatchSpec) {
        stores.dispatch_queue.put({
          op_id: newId(),
          issue_id: issueId,
          authority_id: dispatchSpec.authority_id,
          kind: dispatchSpec.kind || "escalation",
          status: "pending",
          attempts: 0,
          last_error: null,
          created_at: ts,
        });
      }
    };
  });

  notifyRepoChange();
  return updated;
}

/**
 * Store attachment metadata + Blob + issue_event + outbox in ONE transaction.
 */
export async function addAttachmentWithBlob(attMeta, blob, note = "Photo added") {
  const ts = nowIso();
  const att = {
    ...attMeta,
    id: attMeta.id || newId(),
    blob_uploaded: false,
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };
  const ev = {
    id: newId(),
    issue_id: att.issue_id,
    type: "photo_added",
    from_status: null,
    to_status: null,
    note,
    created_at: ts,
    updated_at: ts,
    deleted: 0,
    sync_status: "pending",
  };

  await withTransaction(
    ["attachments", "blobs", "issue_events", "outbox"],
    "readwrite",
    (stores) => {
      stores.attachments.put(att);
      stores.blobs.put({ id: att.id, blob });
      stores.outbox.put(makeOutbox("attachments", att.id, "create", att, ts));
      stores.issue_events.put(ev);
      stores.outbox.put(makeOutbox("issue_events", ev.id, "create", ev, ts));
    }
  );

  notifyRepoChange();
  return att;
}

export async function getOutboxCount() {
  const [outbox, dQueue] = await Promise.all([getAll("outbox"), getAll("dispatch_queue")]);
  return outbox.length + dQueue.length;
}

export async function getMeta(key) {
  return get("meta", key);
}

export async function setMeta(key, value) {
  return put("meta", { key, value });
}
