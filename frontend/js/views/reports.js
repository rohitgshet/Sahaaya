import { buildCsv } from "../csv.js";
import { listActive } from "../repo.js";
import { computeFollowUpStatus, FOLLOWUP_STATUS } from "../status.js";
import { loadingState, showToast } from "../ui.js";
import { addDays, el, localToday } from "../utils.js";

export async function renderReports() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Computing offline reports…"));

  const [visits, followUps, referrals, education, issues] = await Promise.all([
    listActive("visits"),
    listActive("follow_ups"),
    listActive("referrals"),
    listActive("education_activities"),
    listActive("issues"),
  ]);

  const today = localToday();
  let fromDate = addDays(today, -30);
  let toDate = today;

  const summaryWrap = el("div", { className: "stack" });

  const inRange = (isoDate) => {
    const d = (isoDate || "").slice(0, 10);
    if (!d) return true;
    return (!fromDate || d >= fromDate) && (!toDate || d <= toDate);
  };

  const computeAndDraw = () => {
    const fVisits = visits.filter((v) => inRange(v.visit_date));
    const fFollowUps = followUps.filter((f) => inRange(f.due_date));
    const fReferrals = referrals.filter((r) => inRange(r.referral_date));
    const fEdu = education.filter((e) => inRange(e.activity_date));
    const fIssues = issues.filter((i) => inRange(i.created_at));

    const pendingFu = fFollowUps.filter((f) => computeFollowUpStatus(f, today) !== FOLLOWUP_STATUS.COMPLETED).length;
    const overdueFu = fFollowUps.filter((f) => computeFollowUpStatus(f, today) === FOLLOWUP_STATUS.OVERDUE).length;

    const refByStatus = { Pending: 0, Accepted: 0, Completed: 0, Cancelled: 0 };
    for (const r of fReferrals) {
      refByStatus[r.status] = (refByStatus[r.status] || 0) + 1;
    }

    const openIssues = fIssues.filter((i) => ["submitted", "acknowledged", "in_progress", "rejected"].includes(i.status)).length;
    const awaitingIssues = fIssues.filter((i) => ["submitted", "acknowledged"].includes(i.status)).length;
    const resolvedIssues = fIssues.filter((i) => i.status === "resolved");

    let avgDays = 0;
    if (resolvedIssues.length > 0) {
      const totalDays = resolvedIssues.reduce((acc, i) => {
        const start = new Date(i.submitted_at || i.created_at).getTime();
        const end = new Date(i.resolved_at || i.updated_at).getTime();
        return acc + Math.max(0, (end - start) / 86400000);
      }, 0);
      avgDays = Math.round((totalDays / resolvedIssues.length) * 10) / 10;
    }

    const byCategory = {};
    for (const i of fIssues) {
      byCategory[i.category] = (byCategory[i.category] || 0) + 1;
    }

    const exportIssuesCsv = () => {
      const headers = ["Reference", "Title", "Category", "Status", "Priority", "Level", "Created", "Resolution Note"];
      const rows = fIssues.map((i) => [
        i.reference_no,
        i.title,
        i.category,
        i.status,
        i.priority,
        i.escalation_level,
        (i.created_at || "").slice(0, 10),
        i.resolution_note || "",
      ]);
      const csv = buildCsv(headers, rows);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sahaaya-issues-${today}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("CSV exported safely.", "success");
    };

    summaryWrap.replaceChildren(
      el(
        "div",
        { className: "row-wrap no-print" },
        el(
          "button",
          { type: "button", className: "btn btn-primary", onClick: exportIssuesCsv },
          "Export Issues CSV"
        ),
        el(
          "button",
          { type: "button", className: "btn btn-secondary", onClick: () => window.print() },
          "Print summary"
        )
      ),
      el(
        "div",
        { className: "stats-grid" },
        stat("Visits", fVisits.length),
        stat("Pending follow-ups", pendingFu),
        stat("Overdue follow-ups", overdueFu),
        stat("Education sessions", fEdu.length),
        stat("Open issues", openIssues),
        stat("Resolved issues", resolvedIssues.length)
      ),
      el(
        "div",
        { className: "dashboard-columns" },
        el(
          "section",
          { className: "card stack" },
          el("h3", { className: "section-title" }, "Referrals by status"),
          ...Object.entries(refByStatus).map(([k, v]) =>
            el("p", { className: "list-item-meta" }, `${k}: ${v}`)
          )
        ),
        el(
          "section",
          { className: "card stack" },
          el("h3", { className: "section-title" }, "Issues summary"),
          el("p", { className: "list-item-meta" }, `Awaiting response: ${awaitingIssues}`),
          el("p", { className: "list-item-meta" }, `Average days to resolve: ${avgDays}`),
          ...Object.entries(byCategory).map(([k, v]) =>
            el("p", { className: "list-item-meta" }, `${k.replace(/_/g, " ")}: ${v}`)
          )
        )
      )
    );
  };

  computeAndDraw();

  container.replaceChildren(
    el(
      "div",
      { className: "stack" },
      el(
        "div",
        { className: "page-header" },
        el(
          "div",
          {},
          el("h2", { className: "page-title", tabindex: "-1" }, "Reports & CSV Export"),
          el("p", { className: "page-subtitle" }, "Computed locally from IndexedDB — works offline.")
        )
      ),
      el(
        "div",
        { className: "card row-wrap no-print" },
        el("label", { className: "form-label", htmlFor: "rep-from" }, "From:"),
        el("input", {
          id: "rep-from",
          type: "date",
          className: "input",
          style: "width:auto;",
          value: fromDate,
          onInput: (e) => {
            fromDate = e.target.value;
            computeAndDraw();
          },
        }),
        el("label", { className: "form-label", htmlFor: "rep-to" }, "To:"),
        el("input", {
          id: "rep-to",
          type: "date",
          className: "input",
          style: "width:auto;",
          value: toDate,
          onInput: (e) => {
            toDate = e.target.value;
            computeAndDraw();
          },
        })
      ),
      summaryWrap
    )
  );
}

function stat(label, value) {
  return el(
    "div",
    { className: "stat-card" },
    el("div", { className: "stat-value" }, String(value)),
    el("div", { className: "stat-label" }, label)
  );
}
