import { getSession, isAuthRequired, seedDemoData } from "../api.js";
import {
  computeIssueReviewState,
  getIssueReviewMeta,
  ISSUE_REVIEW_STATE,
} from "../issueStatus.js";
import { listActive, subscribeRepo, updateRecord } from "../repo.js";
import { navigate } from "../router.js";
import { computeFollowUpStatus, FOLLOWUP_STATUS, getFollowUpStatusMeta } from "../status.js";
import { syncNow } from "../sync.js";
import { emptyState, icon, loadingState, showToast, statusBadge } from "../ui.js";
import { el, formatDisplayDate, localToday } from "../utils.js";

export async function renderDashboard() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading dashboard…"));

  let unsub = null;
  let isRendering = false;

  const draw = async () => {
    if (isRendering) return;
    isRendering = true;
    try {
      const [households, patients, visits, followUps, issues] = await Promise.all([
        listActive("households"),
        listActive("patients"),
        listActive("visits"),
        listActive("follow_ups"),
        listActive("issues"),
      ]);

      const today = localToday();
      const hhById = new Map(households.map((h) => [h.id, h]));
      const ptById = new Map(patients.map((p) => [p.id, p]));

      const todaysVisits = visits.filter((v) => v.visit_date === today);
      const completedVisitsCount = visits.length;

      const withStatus = followUps.map((f) => ({
        ...f,
        computedStatus: computeFollowUpStatus(f, today),
      }));

      const pendingFollowUps = withStatus.filter(
        (f) => f.computedStatus !== FOLLOWUP_STATUS.COMPLETED
      );
      const overdueFollowUps = withStatus.filter(
        (f) => f.computedStatus === FOLLOWUP_STATUS.OVERDUE
      );
      const needsAttentionFu = withStatus
        .filter(
          (f) =>
            f.computedStatus === FOLLOWUP_STATUS.OVERDUE ||
            f.computedStatus === FOLLOWUP_STATUS.DUE_TODAY
        )
        .sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));

      const openIssues = issues.filter((i) =>
        ["submitted", "acknowledged", "in_progress", "rejected"].includes(i.status)
      );
      const awaitingIssues = issues.filter((i) =>
        ["submitted", "acknowledged"].includes(i.status)
      );
      const reviewIssues = issues
        .map((i) => ({ ...i, reviewState: computeIssueReviewState(i, today) }))
        .filter(
          (i) =>
            i.reviewState === ISSUE_REVIEW_STATE.OVERDUE ||
            i.reviewState === ISSUE_REVIEW_STATE.DUE_TODAY
        )
        .sort((a, b) => (a.review_date || "").localeCompare(b.review_date || ""));

      const recentVisits = [...visits]
        .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
        .slice(0, 5);

      const authBanner = isAuthRequired()
        ? el(
            "div",
            { className: "alert-box alert-warning" },
            icon("alert", 18),
            el("span", {}, "Sign in again to sync your changes."),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-sm",
                onClick: () => navigate("#/login"),
              },
              "Sign in"
            )
          )
        : null;

      const session = getSession();
      const demoPrompt =
        households.length === 0 && session && session.token !== "local-offline-token"
          ? el(
              "div",
              { className: "card row-wrap", style: "justify-content:space-between;" },
              el(
                "div",
                {},
                el("h3", { className: "section-title" }, "No local records yet"),
                el(
                  "p",
                  { className: "state-text" },
                  "Load fictional demonstration households, patients, visits, follow-ups, and issues for your account, or add your own."
                )
              ),
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-primary",
                  onClick: async () => {
                    try {
                      await seedDemoData();
                      await syncNow({ manual: true });
                      showToast("Demo data loaded.", "success");
                    } catch (err) {
                      showToast(err.message || "Could not load demo data.", "error");
                    }
                  },
                },
                "Load demo data"
              )
            )
          : null;

      const attentionItems = [
        ...reviewIssues.map((iss) => {
          const pt = iss.patient_id ? ptById.get(iss.patient_id) : null;
          const revMeta = getIssueReviewMeta(iss.reviewState);
          return el(
            "div",
            { className: "list-item" },
            el(
              "div",
              { className: "list-item-main" },
              el(
                "div",
                { className: "row-wrap" },
                statusBadge(revMeta),
                el("span", { className: "code-pill" }, iss.reference_no),
                el("span", { className: "list-item-title" }, iss.title)
              ),
              el(
                "p",
                { className: "list-item-meta" },
                `${pt ? pt.full_name : "Household"} · Review ${formatDisplayDate(iss.review_date)}`
              )
            ),
            el(
              "div",
              { className: "list-item-actions" },
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary btn-sm",
                  onClick: () => navigate(`#/issues/${iss.id}`),
                },
                "Open"
              )
            )
          );
        }),
        ...needsAttentionFu.map((item) => {
          const patient = ptById.get(item.patient_id);
          const hh = patient ? hhById.get(patient.household_id) : null;
          const phone = patient?.contact || hh?.contact || "";
          const meta = getFollowUpStatusMeta(item.computedStatus);

          return el(
            "div",
            { className: "list-item" },
            el(
              "div",
              { className: "list-item-main" },
              el(
                "div",
                { className: "row-wrap" },
                statusBadge(meta),
                el(
                  "span",
                  { className: "list-item-title" },
                  patient ? patient.full_name : "Unknown patient"
                ),
                hh ? el("span", { className: "code-pill" }, hh.household_code) : null
              ),
              el(
                "p",
                { className: "list-item-meta" },
                `${item.reason} · Due ${formatDisplayDate(item.due_date)}`
              )
            ),
            el(
              "div",
              { className: "list-item-actions" },
              phone
                ? el(
                    "a",
                    {
                      href: `tel:${phone}`,
                      className: "btn btn-secondary btn-sm",
                      "aria-label": `Call ${patient?.full_name || "contact"}`,
                    },
                    icon("phone", 16),
                    "Call"
                  )
                : null,
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-primary btn-sm",
                  onClick: async () => {
                    await updateRecord("follow_ups", item.id, {
                      status: "completed",
                      completed_at: new Date().toISOString(),
                    });
                    showToast("Follow-up marked done.", "success");
                  },
                },
                icon("check", 16),
                "Mark done"
              )
            )
          );
        }),
      ];

      const page = el(
        "div",
        { className: "stack" },
        authBanner,
        demoPrompt,
        el(
          "div",
          { className: "page-header" },
          el(
            "div",
            {},
            el("h2", { className: "page-title", tabindex: "-1" }, "Field Dashboard"),
            el("p", { className: "page-subtitle" }, `Today: ${formatDisplayDate(today)}`)
          ),
          el(
            "div",
            { className: "row-wrap" },
            el(
              "button",
              { type: "button", className: "btn btn-primary", onClick: () => navigate("#/visits/new") },
              icon("plus", 18),
              "Add visit"
            ),
            el(
              "button",
              { type: "button", className: "btn btn-accent", onClick: () => navigate("#/issues/new") },
              icon("alert", 18),
              "Report an issue"
            ),
            el(
              "button",
              { type: "button", className: "btn btn-secondary", onClick: () => navigate("#/households/new") },
              icon("plus", 18),
              "Add household"
            ),
            el(
              "button",
              { type: "button", className: "btn btn-secondary", onClick: () => navigate("#/patients/new") },
              icon("plus", 18),
              "Add patient"
            )
          )
        ),

        el(
          "section",
          { className: "stats-grid", "aria-label": "Summary statistics" },
          statCard("Households", households.length, false, () => navigate("#/households")),
          statCard("Patients", patients.length, false, () => navigate("#/patients")),
          statCard("Today's visits", todaysVisits.length, false, () => navigate("#/visits")),
          statCard("Completed visits", completedVisitsCount, false, () => navigate("#/visits")),
          statCard("Pending follow-ups", pendingFollowUps.length, false, () => navigate("#/followups")),
          statCard("Overdue", overdueFollowUps.length, overdueFollowUps.length > 0, () => navigate("#/followups")),
          statCard("Open issues", openIssues.length, false, () => navigate("#/issues")),
          statCard("Awaiting response", awaitingIssues.length, false, () => navigate("#/issues"))
        ),

        el(
          "div",
          { className: "dashboard-columns" },
          el(
            "section",
            { className: "card" },
            el("h3", { className: "section-title" }, "Needs attention today"),
            attentionItems.length === 0
              ? emptyState("All caught up", "No overdue follow-ups or issues needing review.")
              : el("div", { className: "list-stack" }, ...attentionItems)
          ),

          el(
            "section",
            { className: "card" },
            el("h3", { className: "section-title" }, "Recent activity"),
            recentVisits.length === 0
              ? emptyState(
                  "No visits recorded yet",
                  "Record your first household or patient visit to see recent activity.",
                  { label: "Add visit", onClick: () => navigate("#/visits/new") }
                )
              : el(
                  "div",
                  { className: "list-stack" },
                  ...recentVisits.map((v) => {
                    const hh = hhById.get(v.household_id);
                    const pt = v.patient_id ? ptById.get(v.patient_id) : null;
                    return el(
                      "div",
                      { className: "list-item" },
                      el(
                        "div",
                        { className: "list-item-main" },
                        el(
                          "div",
                          { className: "row-wrap" },
                          hh ? el("span", { className: "code-pill" }, hh.household_code) : null,
                          el("span", { className: "list-item-title" }, pt ? pt.full_name : "Whole household")
                        ),
                        el("p", { className: "list-item-meta" }, `${v.purpose} · ${formatDisplayDate(v.visit_date)}`)
                      ),
                      el(
                        "button",
                        { type: "button", className: "btn btn-secondary btn-sm", onClick: () => navigate(`#/visits/${v.id}`) },
                        "View"
                      )
                    );
                  })
                )
          )
        )
      );

      container.replaceChildren(page);
    } finally {
      isRendering = false;
    }
  };

  await draw();
  unsub = subscribeRepo(() => {
    draw().catch((err) => console.error(err));
  });

  return () => {
    if (unsub) unsub();
  };
}

function statCard(label, value, danger = false, onClick = null) {
  return el(
    "button",
    {
      type: "button",
      className: `stat-card${danger ? " stat-card-danger" : ""}`,
      style: "text-align:left;cursor:pointer;",
      onClick,
    },
    el("div", { className: "stat-value" }, String(value)),
    el("div", { className: "stat-label" }, label)
  );
}
