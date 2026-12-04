import {
  fetchAdminAttachmentBlob,
  fetchAdminIssues,
  getSession,
  updateAdminIssueStatus,
} from "../api.js";
import { getIssueStatusMeta } from "../issueStatus.js";
import { navigate } from "../router.js";
import { emptyState, icon, loadingState, showToast, statusBadge } from "../ui.js";
import { cleanText, el } from "../utils.js";

export async function renderAdminDashboard() {
  const container = document.getElementById("main-content");
  const session = getSession();
  if (!session || session.role !== "supervisor") {
    navigate("#/admin-login");
    return;
  }

  container.replaceChildren(loadingState("Loading all registered complaints…"));

  let issues = [];
  try {
    const res = await fetchAdminIssues();
    issues = res.issues || [];
  } catch (err) {
    container.replaceChildren(
      emptyState(
        "Could not load complaints",
        err.message || "Make sure the backend API is running.",
        { label: "Retry", onClick: () => renderAdminDashboard() }
      )
    );
    return;
  }

  let activeTab = "all";
  let queryText = "";
  const objectUrls = [];

  const tabs = [
    { key: "all", label: "All" },
    { key: "submitted", label: "Submitted" },
    { key: "in_progress", label: "In Progress / Ack" },
    { key: "resolved", label: "Resolved" },
    { key: "rejected", label: "Rejected" },
  ];

  const tabsWrap = el("div", { className: "tabs", role: "tablist" });
  const listWrap = el("div", { className: "list-stack" });

  const matchesTab = (iss, tab) => {
    if (tab === "all") return true;
    if (tab === "submitted") return iss.status === "submitted";
    if (tab === "in_progress") return iss.status === "acknowledged" || iss.status === "in_progress";
    if (tab === "resolved") return iss.status === "resolved";
    if (tab === "rejected") return iss.status === "rejected";
    return true;
  };

  const renderRows = () => {
    tabsWrap.replaceChildren(
      ...tabs.map((t) => {
        const count = issues.filter((i) => matchesTab(i, t.key)).length;
        return el(
          "button",
          {
            type: "button",
            role: "tab",
            className: `tab-btn${activeTab === t.key ? " is-active" : ""}`,
            "aria-selected": activeTab === t.key ? "true" : "false",
            onClick: () => {
              activeTab = t.key;
              renderRows();
            },
          },
          `${t.label} (${count})`
        );
      })
    );

    const q = queryText.toLowerCase();
    const filtered = issues
      .filter((i) => matchesTab(i, activeTab))
      .filter((i) => {
        if (!q) return true;
        return (
          (i.reference_no || "").toLowerCase().includes(q) ||
          (i.title || "").toLowerCase().includes(q) ||
          (i.reporter_email || "").toLowerCase().includes(q) ||
          (i.reporter_name || "").toLowerCase().includes(q) ||
          (i.village || "").toLowerCase().includes(q)
        );
      });

    if (filtered.length === 0) {
      listWrap.replaceChildren(
        emptyState(
          "No complaints in this view",
          "When users submit complaints/issues and sync, they appear here for admin review."
        )
      );
      return;
    }

    listWrap.replaceChildren(
      ...filtered.map((iss) => {
        const stMeta = getIssueStatusMeta(iss.status);
        let noteVal = "";
        const photoHost = el("div", { className: "row-wrap" });

        if (iss.attachments && iss.attachments.length > 0) {
          for (const att of iss.attachments) {
            fetchAdminAttachmentBlob(att.id)
              .then((blob) => {
                const url = URL.createObjectURL(blob);
                objectUrls.push(url);
                photoHost.appendChild(
                  el("img", {
                    src: url,
                    alt: att.caption || iss.reference_no,
                    className: "photo-thumb",
                  })
                );
              })
              .catch(() => {});
          }
        }

        const updateStatus = async (nextStatus) => {
          try {
            await updateAdminIssueStatus(iss.id, {
              status: nextStatus,
              note: cleanText(noteVal),
            });
            showToast(`Updated ${iss.reference_no} to ${nextStatus}.`, "success");
            renderAdminDashboard();
          } catch (err) {
            showToast(err.message || "Update failed.", "error");
          }
        };

        return el(
          "div",
          { className: "card stack" },
          el(
            "div",
            { className: "row-wrap", style: "justify-content:space-between;" },
            el(
              "div",
              { className: "row-wrap" },
              el("span", { className: "code-pill" }, iss.reference_no),
              statusBadge(stMeta),
              iss.priority === "high"
                ? el("span", { className: "badge badge-danger" }, "High priority")
                : null
            ),
            el("span", { className: "field-hint" }, `Level ${iss.escalation_level}${iss.authority_name ? ` · ${iss.authority_name}` : ""}`)
          ),
          el("h3", { className: "list-item-title" }, iss.title),
          el(
            "p",
            { className: "list-item-meta" },
            `Reported by: ${iss.reporter_name} (${iss.reporter_email}) · Area: ${iss.village || "N/A"}${
              iss.household_code ? ` (${iss.household_code})` : ""
            }${iss.patient_name ? ` · Patient: ${iss.patient_name}` : ""}`
          ),
          iss.description ? el("p", { style: "margin:0;" }, iss.description) : null,
          photoHost,
          iss.resolution_note
            ? el("p", { className: "list-item-meta" }, `Resolution note: ${iss.resolution_note}`)
            : null,
          el(
            "div",
            { className: "row-wrap" },
            el("input", {
              type: "text",
              className: "input",
              style: "flex:1 1 220px;",
              placeholder: "Admin action / response note…",
              onInput: (e) => {
                noteVal = e.target.value;
              },
            }),
            el("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => updateStatus("acknowledged") }, "Acknowledge"),
            el("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => updateStatus("in_progress") }, "In Progress"),
            el("button", { type: "button", className: "btn btn-primary btn-sm", onClick: () => updateStatus("resolved") }, "Resolve"),
            el("button", { type: "button", className: "btn btn-danger btn-sm", onClick: () => updateStatus("rejected") }, "Reject")
          )
        );
      })
    );
  };

  renderRows();

  const totalCount = issues.length;
  const submittedCount = issues.filter((i) => i.status === "submitted").length;
  const activeCount = issues.filter((i) => i.status === "acknowledged" || i.status === "in_progress").length;
  const resolvedCount = issues.filter((i) => i.status === "resolved").length;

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
          el("h2", { className: "page-title", tabindex: "-1" }, "Admin Control Panel — All Complaints"),
          el("p", { className: "page-subtitle" }, `Signed in as ${session.email}`)
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            onClick: () => renderAdminDashboard(),
          },
          "Refresh"
        )
      ),
      el(
        "section",
        { className: "stats-grid" },
        statCard("Total complaints", totalCount),
        statCard("Submitted", submittedCount),
        statCard("In Progress / Ack", activeCount),
        statCard("Resolved", resolvedCount)
      ),
      el(
        "div",
        { className: "search-bar" },
        icon("search", 18),
        el("input", {
          type: "search",
          className: "search-input",
          placeholder: "Search by ISS-xxxx, title, reporter, or village…",
          "aria-label": "Search all complaints",
          onInput: (e) => {
            queryText = e.target.value;
            renderRows();
          },
        })
      ),
      tabsWrap,
      listWrap
    )
  );

  return () => {
    for (const u of objectUrls) URL.revokeObjectURL(u);
  };
}

function statCard(label, value) {
  return el(
    "div",
    { className: "stat-card" },
    el("div", { className: "stat-value" }, String(value)),
    el("div", { className: "stat-label" }, label)
  );
}
