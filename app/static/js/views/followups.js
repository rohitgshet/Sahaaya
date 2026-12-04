import {
  createRecord,
  getActive,
  listActive,
  softDeleteRecord,
  updateRecord,
} from "../repo.js";
import { navigate } from "../router.js";
import {
  computeFollowUpStatus,
  FOLLOWUP_STATUS,
  getFollowUpStatusMeta,
} from "../status.js";
import {
  confirmDialog,
  emptyState,
  formField,
  icon,
  loadingState,
  showToast,
  statusBadge,
} from "../ui.js";
import {
  addDays,
  cleanText,
  el,
  formatDisplayDate,
  localToday,
  validateRequired,
} from "../utils.js";

const TABS = [
  { key: FOLLOWUP_STATUS.OVERDUE, label: "Overdue" },
  { key: FOLLOWUP_STATUS.DUE_TODAY, label: "Due today" },
  { key: FOLLOWUP_STATUS.UPCOMING, label: "Upcoming" },
  { key: FOLLOWUP_STATUS.COMPLETED, label: "Completed" },
];

export async function renderFollowUpsList() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading follow-ups…"));

  let activeTab = FOLLOWUP_STATUS.OVERDUE;

  const draw = async () => {
    const [followUps, patients, households] = await Promise.all([
      listActive("follow_ups"),
      listActive("patients"),
      listActive("households"),
    ]);

    const today = localToday();
    const ptById = new Map(patients.map((p) => [p.id, p]));
    const hhById = new Map(households.map((h) => [h.id, h]));

    const grouped = {
      [FOLLOWUP_STATUS.OVERDUE]: [],
      [FOLLOWUP_STATUS.DUE_TODAY]: [],
      [FOLLOWUP_STATUS.UPCOMING]: [],
      [FOLLOWUP_STATUS.COMPLETED]: [],
    };

    for (const f of followUps) {
      const st = computeFollowUpStatus(f, today);
      grouped[st].push({ ...f, computedStatus: st });
    }

    grouped[FOLLOWUP_STATUS.OVERDUE].sort((a, b) =>
      (a.due_date || "").localeCompare(b.due_date || "")
    );
    grouped[FOLLOWUP_STATUS.DUE_TODAY].sort((a, b) =>
      (a.due_date || "").localeCompare(b.due_date || "")
    );
    grouped[FOLLOWUP_STATUS.UPCOMING].sort((a, b) =>
      (a.due_date || "").localeCompare(b.due_date || "")
    );
    grouped[FOLLOWUP_STATUS.COMPLETED].sort((a, b) =>
      (b.completed_at || b.updated_at || "").localeCompare(
        a.completed_at || a.updated_at || ""
      )
    );

    const currentItems = grouped[activeTab] || [];

    const tabsEl = el(
      "div",
      { className: "tabs", role: "tablist", "aria-label": "Follow-up status filter" },
      ...TABS.map((tab) =>
        el(
          "button",
          {
            type: "button",
            role: "tab",
            className: `tab-btn${activeTab === tab.key ? " is-active" : ""}`,
            "aria-selected": activeTab === tab.key ? "true" : "false",
            onClick: () => {
              activeTab = tab.key;
              draw();
            },
          },
          `${tab.label} (${grouped[tab.key].length})`
        )
      )
    );

    const listEl =
      currentItems.length === 0
        ? emptyState(
            `No ${TABS.find((t) => t.key === activeTab)?.label.toLowerCase()} follow-ups`,
            "Schedule a follow-up for a patient to stay on track.",
            { label: "Schedule follow-up", onClick: () => navigate("#/followups/new") }
          )
        : el(
            "div",
            { className: "list-stack" },
            ...currentItems.map((item) => {
              const pt = ptById.get(item.patient_id);
              const hh = pt ? hhById.get(pt.household_id) : null;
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
                      "h3",
                      { className: "list-item-title" },
                      pt ? pt.full_name : "Unknown patient"
                    ),
                    hh ? el("span", { className: "code-pill" }, hh.household_code) : null
                  ),
                  el(
                    "p",
                    { className: "list-item-meta" },
                    `${item.reason} · Due ${formatDisplayDate(item.due_date)}${
                      item.completed_at
                        ? ` · Completed ${formatDisplayDate(item.completed_at.slice(0, 10))}`
                        : ""
                    }`
                  )
                ),
                el(
                  "div",
                  { className: "list-item-actions" },
                  item.computedStatus !== FOLLOWUP_STATUS.COMPLETED
                    ? el(
                        "button",
                        {
                          type: "button",
                          className: "btn btn-primary btn-sm",
                          onClick: async () => {
                            await updateRecord("follow_ups", item.id, {
                              status: "completed",
                              completed_at: new Date().toISOString(),
                            });
                            showToast("Follow-up completed.", "success");
                            draw();
                          },
                        },
                        icon("check", 16),
                        "Mark completed"
                      )
                    : null,
                  el(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-secondary btn-sm",
                      onClick: () => navigate(`#/followups/${item.id}/edit`),
                    },
                    icon("edit", 16),
                    "Edit"
                  ),
                  el(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-danger btn-sm",
                      onClick: async () => {
                        const ok = await confirmDialog({
                          title: "Delete follow-up?",
                          message: `Remove follow-up "${item.reason}"?`,
                          confirmLabel: "Delete",
                          danger: true,
                        });
                        if (!ok) return;
                        await softDeleteRecord("follow_ups", item.id);
                        showToast("Follow-up deleted.", "success");
                        draw();
                      },
                    },
                    icon("trash", 16),
                    "Delete"
                  )
                )
              );
            })
          );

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
            el("h2", { className: "page-title" }, "Follow-ups"),
            el(
              "p",
              { className: "page-subtitle" },
              `${followUps.length} total follow-ups`
            )
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-primary",
              onClick: () => navigate("#/followups/new"),
            },
            icon("plus", 18),
            "Schedule follow-up"
          )
        ),
        tabsEl,
        listEl
      )
    );
  };

  await draw();
}

export async function renderFollowUpForm({ params, query }) {
  const container = document.getElementById("main-content");
  const isEdit = Boolean(params?.id);
  container.replaceChildren(loadingState("Loading follow-up form…"));

  const [existing, patients, households] = await Promise.all([
    isEdit ? getActive("follow_ups", params.id) : Promise.resolve(null),
    listActive("patients"),
    listActive("households"),
  ]);

  if (isEdit && !existing) {
    container.replaceChildren(
      emptyState("Follow-up not found", "Cannot edit a missing follow-up.", {
        label: "Back to follow-ups",
        onClick: () => navigate("#/followups"),
      })
    );
    return;
  }

  if (patients.length === 0) {
    container.replaceChildren(
      emptyState("Add a patient first", "Follow-ups must be linked to a patient.", {
        label: "Add patient",
        onClick: () => navigate("#/patients/new"),
      })
    );
    return;
  }

  const hhById = new Map(households.map((h) => [h.id, h]));
  patients.sort((a, b) => (a.full_name || "").localeCompare(b.full_name || ""));

  const state = {
    patient_id: existing?.patient_id || query?.get("patient_id") || patients[0].id,
    visit_id: existing?.visit_id || query?.get("visit_id") || null,
    due_date: existing?.due_date || addDays(localToday(), 3),
    reason: existing?.reason || "",
    errors: {},
  };

  const formWrap = el("div", { className: "card" });

  const renderForm = () => {
    const ptSelect = el(
      "select",
      {
        id: "fu-pt",
        className: "select",
        required: true,
        onChange: (e) => {
          state.patient_id = e.target.value;
        },
      },
      ...patients.map((p) => {
        const hh = hhById.get(p.household_id);
        return el(
          "option",
          { value: p.id, selected: state.patient_id === p.id },
          `${p.full_name}${hh ? ` (${hh.household_code})` : ""}`
        );
      })
    );

    const dateInput = el("input", {
      id: "fu-date",
      type: "date",
      className: "input",
      value: state.due_date,
      required: true,
      onInput: (e) => {
        state.due_date = e.target.value;
      },
    });

    const reasonInput = el("input", {
      id: "fu-reason",
      type: "text",
      className: "input",
      value: state.reason,
      placeholder: "e.g., Check hydration & diet routine",
      required: true,
      onInput: (e) => {
        state.reason = e.target.value;
      },
    });

    const form = el(
      "form",
      {
        className: "form-stack",
        noValidate: true,
        onSubmit: async (e) => {
          e.preventDefault();
          const errors = {};
          const ptErr = validateRequired(state.patient_id, "Patient");
          if (ptErr) errors.patient_id = ptErr;
          if (!state.due_date) errors.due_date = "Due date is required.";
          const reasonErr = validateRequired(state.reason, "Reason");
          if (reasonErr) errors.reason = reasonErr;

          state.errors = errors;
          if (Object.keys(errors).length > 0) {
            renderForm();
            return;
          }

          const payload = {
            patient_id: state.patient_id,
            visit_id: state.visit_id || null,
            due_date: state.due_date,
            reason: cleanText(state.reason),
          };

          if (isEdit) {
            await updateRecord("follow_ups", existing.id, payload);
            showToast("Follow-up updated.", "success");
          } else {
            await createRecord("follow_ups", {
              ...payload,
              status: "pending",
              completed_at: null,
            });
            showToast("Follow-up scheduled.", "success");
          }
          navigate("#/followups");
        },
      },
      formField({
        id: "fu-pt",
        label: "Patient",
        input: ptSelect,
        required: true,
        error: state.errors.patient_id,
      }),
      formField({
        id: "fu-date",
        label: "Due date",
        input: dateInput,
        required: true,
        error: state.errors.due_date,
      }),
      formField({
        id: "fu-reason",
        label: "Reason",
        input: reasonInput,
        required: true,
        error: state.errors.reason,
      }),
      el(
        "div",
        { className: "row-wrap" },
        el(
          "button",
          { type: "submit", className: "btn btn-primary" },
          isEdit ? "Save changes" : "Save follow-up"
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            onClick: () => navigate("#/followups"),
          },
          "Cancel"
        )
      )
    );

    formWrap.replaceChildren(form);
  };

  renderForm();

  container.replaceChildren(
    el(
      "div",
      { className: "stack" },
      el(
        "div",
        { className: "page-header" },
        el(
          "div",
          { className: "row-wrap" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate("#/followups"),
            },
            icon("back", 16),
            "Back"
          ),
          el(
            "h2",
            { className: "page-title" },
            isEdit ? "Edit follow-up" : "Schedule follow-up"
          )
        )
      ),
      formWrap
    )
  );
}
