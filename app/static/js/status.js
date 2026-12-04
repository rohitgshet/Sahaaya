import { localToday } from "./utils.js";

export const FOLLOWUP_STATUS = {
  OVERDUE: "overdue",
  DUE_TODAY: "due_today",
  UPCOMING: "upcoming",
  COMPLETED: "completed",
};

/**
 * Pure function to compute follow-up status from record state and local date.
 * - status === 'completed' -> 'completed'
 * - pending + due_date < today -> 'overdue'
 * - pending + due_date === today -> 'due_today'
 * - pending + due_date > today -> 'upcoming'
 *
 * @param {{status?: string, due_date?: string}} followUp
 * @param {string} [todayStr]
 * @returns {'overdue'|'due_today'|'upcoming'|'completed'}
 */
export function computeFollowUpStatus(followUp, todayStr = localToday()) {
  if (!followUp) return FOLLOWUP_STATUS.UPCOMING;
  if (followUp.status === "completed") {
    return FOLLOWUP_STATUS.COMPLETED;
  }
  const due = followUp.due_date || "";
  if (!due) return FOLLOWUP_STATUS.UPCOMING;
  if (due < todayStr) return FOLLOWUP_STATUS.OVERDUE;
  if (due === todayStr) return FOLLOWUP_STATUS.DUE_TODAY;
  return FOLLOWUP_STATUS.UPCOMING;
}

/**
 * Display metadata for each follow-up status (text + icon + CSS class, never color alone).
 * @param {string} statusKey
 */
export function getFollowUpStatusMeta(statusKey) {
  switch (statusKey) {
    case FOLLOWUP_STATUS.OVERDUE:
      return {
        key: FOLLOWUP_STATUS.OVERDUE,
        label: "Overdue",
        badgeClass: "badge-danger",
        icon: "alert",
      };
    case FOLLOWUP_STATUS.DUE_TODAY:
      return {
        key: FOLLOWUP_STATUS.DUE_TODAY,
        label: "Due today",
        badgeClass: "badge-warning",
        icon: "clock",
      };
    case FOLLOWUP_STATUS.COMPLETED:
      return {
        key: FOLLOWUP_STATUS.COMPLETED,
        label: "Completed",
        badgeClass: "badge-success",
        icon: "check",
      };
    case FOLLOWUP_STATUS.UPCOMING:
    default:
      return {
        key: FOLLOWUP_STATUS.UPCOMING,
        label: "Upcoming",
        badgeClass: "badge-info",
        icon: "calendar",
      };
  }
}
