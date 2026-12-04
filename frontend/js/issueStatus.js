import { localToday } from "./utils.js";

export const ISSUE_REVIEW_STATE = {
  OVERDUE: "review_overdue",
  DUE_TODAY: "review_due_today",
  WAITING: "waiting",
  CLOSED: "closed",
};

const VALID_TRANSITIONS = {
  draft: new Set(["submitted"]),
  submitted: new Set(["acknowledged", "in_progress", "resolved", "rejected", "withdrawn"]),
  acknowledged: new Set(["in_progress", "resolved", "rejected", "withdrawn"]),
  in_progress: new Set(["resolved", "rejected", "withdrawn"]),
  rejected: new Set(["submitted"]),
  resolved: new Set(["in_progress"]),
  withdrawn: new Set(),
};

/**
 * Check if an issue status transition is allowed.
 * @param {string} fromStatus
 * @param {string} toStatus
 * @returns {boolean}
 */
export function canTransitionIssue(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  const allowed = VALID_TRANSITIONS[fromStatus];
  return Boolean(allowed && allowed.has(toStatus));
}

/**
 * Pure function computing needs-review state for an issue.
 * @param {{status?: string, review_date?: string|null}} issue
 * @param {string} [todayStr]
 */
export function computeIssueReviewState(issue, todayStr = localToday()) {
  if (!issue) return ISSUE_REVIEW_STATE.WAITING;
  if (issue.status === "resolved" || issue.status === "withdrawn" || issue.status === "draft") {
    return ISSUE_REVIEW_STATE.CLOSED;
  }
  const activeStatuses = new Set(["submitted", "acknowledged", "in_progress"]);
  if (activeStatuses.has(issue.status) && issue.review_date) {
    if (issue.review_date < todayStr) return ISSUE_REVIEW_STATE.OVERDUE;
    if (issue.review_date === todayStr) return ISSUE_REVIEW_STATE.DUE_TODAY;
  }
  return ISSUE_REVIEW_STATE.WAITING;
}

export function getIssueReviewMeta(reviewState) {
  switch (reviewState) {
    case ISSUE_REVIEW_STATE.OVERDUE:
      return { label: "Review overdue", badgeClass: "badge-danger", icon: "alert" };
    case ISSUE_REVIEW_STATE.DUE_TODAY:
      return { label: "Review due today", badgeClass: "badge-warning", icon: "clock" };
    case ISSUE_REVIEW_STATE.CLOSED:
      return { label: "Closed", badgeClass: "badge-success", icon: "check" };
    default:
      return { label: "Waiting", badgeClass: "badge-info", icon: "calendar" };
  }
}

export function getIssueStatusMeta(status) {
  const map = {
    draft: { label: "Draft", badgeClass: "badge-info", icon: "edit" },
    submitted: { label: "Submitted", badgeClass: "badge-warning", icon: "clock" },
    acknowledged: { label: "Acknowledged", badgeClass: "badge-info", icon: "info" },
    in_progress: { label: "In progress", badgeClass: "badge-info", icon: "clock" },
    resolved: { label: "Resolved", badgeClass: "badge-success", icon: "check" },
    rejected: { label: "Rejected", badgeClass: "badge-danger", icon: "alert" },
    withdrawn: { label: "Withdrawn", badgeClass: "badge-info", icon: "info" },
  };
  return map[status] || { label: status || "Unknown", badgeClass: "badge-info", icon: "info" };
}

/**
 * Compute delivery state separately from workflow status.
 */
export function computeIssueDeliveryState(issue, dispatches = [], queuedItems = [], authorities = []) {
  if (!issue || issue.status === "draft") {
    return { key: "not_sent", label: "Not sent (draft)", badgeClass: "badge-info", icon: "edit", canRetry: false };
  }
  const qItem = queuedItems.find((q) => q.issue_id === issue.id);
  if (qItem) {
    if (qItem.status === "failed") {
      return {
        key: "failed",
        label: `Delivery failed (${qItem.last_error || "error"})`,
        badgeClass: "badge-danger",
        icon: "alert",
        canRetry: true,
      };
    }
    return {
      key: "queued",
      label: "Queued, waiting for connection",
      badgeClass: "badge-warning",
      icon: "clock",
      canRetry: false,
    };
  }
  const latest = [...dispatches]
    .filter((d) => d.issue_id === issue.id)
    .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))[0];

  if (!latest) {
    return { key: "queued", label: "Queued for dispatch", badgeClass: "badge-warning", icon: "clock", canRetry: false };
  }
  const auth = authorities.find((a) => a.id === latest.authority_id);
  const authName = auth ? auth.name : "authority";
  if (latest.state === "sent") {
    const dt = (latest.updated_at || "").slice(0, 10);
    return {
      key: "sent",
      label: `Sent to ${authName} on ${dt}`,
      badgeClass: "badge-success",
      icon: "check",
      canRetry: false,
    };
  }
  if (latest.state === "sending") {
    return { key: "sending", label: `Sending to ${authName}…`, badgeClass: "badge-info", icon: "clock", canRetry: false };
  }
  return {
    key: "failed",
    label: `Failed (${latest.error_code || "SMTP error"})`,
    badgeClass: "badge-danger",
    icon: "alert",
    canRetry: true,
  };
}
