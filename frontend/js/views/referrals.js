import {
  createReferralWithEvent,
  getActive,
  listActive,
  listByIndex,
  updateReferralWithEvent,
} from "../repo.js";
import { navigate } from "../router.js";
import { emptyState, formField, icon, loadingState, showToast } from "../ui.js";
import { cleanText, el, formatDisplayDate, localToday, validateRequired } from "../utils.js";

const REF_STATUSES = ["Pending", "Accepted", "Completed", "Cancelled"];

export async function renderReferralsList() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading referrals…"));

  let activeTab = "Pending";
  let queryText = "";

  const [referrals, patients, households] = await Promise.all([
    listActive("referrals"),
    listActive("patients"),
    listActive("households"),
  ]);

  const ptById = new Map(patients.map((p) => [p.id, p]));
  const hhById = new Map(households.map((h) => [h.id, h]));

  const tabsWrap = el("div", { className: "tabs", role: "tablist" });
  const listWrap = el("div", { className: "list-stack" });

  const renderRows = () => {
    tabsWrap.replaceChildren(
      ...REF_STATUSES.map((st) => {
        const count = referrals.filter((r) => r.status === st).length;
        return el(
          "button",
          {
            type: "button",
            role: "tab",
            className: `tab-btn${activeTab === st ? " is-active" : ""}`,
            "aria-selected": activeTab === st ? "true" : "false",
            onClick: () => {
              activeTab = st;
              renderRows();
            },
          },
          `${st} (${count})`
        );
      })
    );

    const q = queryText.toLowerCase();
    const filtered = referrals
      .filter((r) => r.status === activeTab)
      .filter((r) => {
        if (!q) return true;
        const pt = ptById.get(r.patient_id);
        return (
          (pt?.full_name || "").toLowerCase().includes(q) ||
          (r.referred_to || "").toLowerCase().includes(q) ||
          (r.reason || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.referral_date || "").localeCompare(a.referral_date || ""));

    if (filtered.length === 0) {
      listWrap.replaceChildren(
        emptyState(
          `No ${activeTab.toLowerCase()} referrals`,
          "Create a referral to track facility visits.",
          { label: "New referral", onClick: () => navigate("#/referrals/new") }
        )
      );
      return;
    }

    listWrap.replaceChildren(
      ...filtered.map((r) => {
        const pt = ptById.get(r.patient_id);
        const hh = pt ? hhById.get(pt.household_id) : null;
        return el(
          "div",
          { className: "list-item" },
          el(
            "div",
            { className: "list-item-main" },
            el(
              "div",
              { className: "row-wrap" },
              el("h3", { className: "list-item-title" }, pt ? pt.full_name : "Unknown patient"),
              hh ? el("span", { className: "code-pill" }, hh.household_code) : null
            ),
            el(
              "p",
              { className: "list-item-meta" },
              `${r.referred_to} · ${r.reason} · ${formatDisplayDate(r.referral_date)}`
            )
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate(`#/referrals/${r.id}/edit`),
            },
            "View / Edit"
          )
        );
      })
    );
  };

  renderRows();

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
          el("h2", { className: "page-title", tabindex: "-1" }, "Referrals"),
          el("p", { className: "page-subtitle" }, `${referrals.length} total referrals`)
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: () => navigate("#/referrals/new"),
          },
          icon("plus", 18),
          "New referral"
        )
      ),
      el(
        "div",
        { className: "search-bar" },
        icon("search", 18),
        el("input", {
          type: "search",
          className: "search-input",
          placeholder: "Search by patient, facility, or reason…",
          "aria-label": "Search referrals",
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
}

export async function renderReferralForm({ params }) {
  const container = document.getElementById("main-content");
  const isEdit = Boolean(params?.id);
  container.replaceChildren(loadingState("Loading referral form…"));

  const [existing, patients, history] = await Promise.all([
    isEdit ? getActive("referrals", params.id) : Promise.resolve(null),
    listActive("patients"),
    isEdit ? listByIndex("referral_events", "referral_id", params.id) : Promise.resolve([]),
  ]);

  if (patients.length === 0) {
    container.replaceChildren(
      emptyState("Add a patient first", "Referrals must be linked to a patient.", {
        label: "Add patient",
        onClick: () => navigate("#/patients/new"),
      })
    );
    return;
  }

  const state = {
    patient_id: existing?.patient_id || patients[0].id,
    referred_to: existing?.referred_to || "",
    reason: existing?.reason || "",
    referral_date: existing?.referral_date || localToday(),
    status: existing?.status || "Pending",
    notes: existing?.notes || "",
    statusNote: "",
    errors: {},
  };

  const formWrap = el("div", { className: "card" });

  const renderForm = () => {
    const form = el(
      "form",
      {
        className: "form-stack",
        noValidate: true,
        onSubmit: async (e) => {
          e.preventDefault();
          const errors = {};
          if (validateRequired(state.referred_to, "Referred facility")) errors.referred_to = "Facility is required.";
          if (validateRequired(state.reason, "Reason")) errors.reason = "Reason is required.";
          state.errors = errors;
          if (Object.keys(errors).length > 0) {
            renderForm();
            return;
          }
          const payload = {
            patient_id: state.patient_id,
            referred_to: cleanText(state.referred_to),
            reason: cleanText(state.reason),
            referral_date: state.referral_date,
            status: state.status,
            notes: cleanText(state.notes),
          };
          if (isEdit) {
            await updateReferralWithEvent(existing.id, payload, cleanText(state.statusNote));
            showToast("Referral updated.", "success");
          } else {
            await createReferralWithEvent(payload, "Initial referral");
            showToast("Referral created.", "success");
          }
          navigate("#/referrals");
        },
      },
      formField({
        id: "ref-pt",
        label: "Patient",
        required: true,
        input: el(
          "select",
          {
            id: "ref-pt",
            className: "select",
            onChange: (e) => {
              state.patient_id = e.target.value;
            },
          },
          ...patients.map((p) =>
            el("option", { value: p.id, selected: state.patient_id === p.id }, p.full_name)
          )
        ),
      }),
      formField({
        id: "ref-fac",
        label: "Referred facility",
        required: true,
        error: state.errors.referred_to,
        input: el("input", {
          id: "ref-fac",
          type: "text",
          className: "input",
          value: state.referred_to,
          placeholder: "e.g., Nandipur PHC",
          onInput: (e) => {
            state.referred_to = e.target.value;
          },
        }),
      }),
      formField({
        id: "ref-reason",
        label: "Reason",
        required: true,
        error: state.errors.reason,
        input: el("input", {
          id: "ref-reason",
          type: "text",
          className: "input",
          value: state.reason,
          onInput: (e) => {
            state.reason = e.target.value;
          },
        }),
      }),
      formField({
        id: "ref-date",
        label: "Date",
        required: true,
        input: el("input", {
          id: "ref-date",
          type: "date",
          className: "input",
          value: state.referral_date,
          onInput: (e) => {
            state.referral_date = e.target.value;
          },
        }),
      }),
      formField({
        id: "ref-status",
        label: "Status",
        input: el(
          "select",
          {
            id: "ref-status",
            className: "select",
            onChange: (e) => {
              state.status = e.target.value;
            },
          },
          ...REF_STATUSES.map((s) =>
            el("option", { value: s, selected: state.status === s }, s)
          )
        ),
      }),
      isEdit
        ? formField({
            id: "ref-st-note",
            label: "Status change note (optional)",
            input: el("input", {
              id: "ref-st-note",
              type: "text",
              className: "input",
              value: state.statusNote,
              onInput: (e) => {
                state.statusNote = e.target.value;
              },
            }),
          })
        : null,
      formField({
        id: "ref-notes",
        label: "Notes",
        input: el("textarea", {
          id: "ref-notes",
          className: "textarea",
          value: state.notes,
          onInput: (e) => {
            state.notes = e.target.value;
          },
        }),
      }),
      el(
        "div",
        { className: "row-wrap" },
        el("button", { type: "submit", className: "btn btn-primary" }, isEdit ? "Save referral" : "Create referral"),
        el("button", { type: "button", className: "btn btn-secondary", onClick: () => navigate("#/referrals") }, "Cancel")
      )
    );
    formWrap.replaceChildren(form);
  };

  renderForm();

  const timelineCard =
    isEdit && history.length > 0
      ? el(
          "section",
          { className: "card stack" },
          el("h3", { className: "section-title" }, "Status history"),
          el(
            "div",
            { className: "list-stack" },
            ...history
              .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))
              .map((h) =>
                el(
                  "div",
                  { className: "list-item" },
                  el(
                    "div",
                    { className: "list-item-main" },
                    el("h4", { className: "list-item-title" }, `${h.from_status ? `${h.from_status} → ` : ""}${h.to_status}`),
                    el("p", { className: "list-item-meta" }, `${(h.created_at || "").slice(0, 16).replace("T", " ")} · ${h.note || ""}`)
                  )
                )
              )
          )
        )
      : null;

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
          el("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => navigate("#/referrals") }, icon("back", 16), "Back"),
          el("h2", { className: "page-title", tabindex: "-1" }, isEdit ? "Edit referral" : "New referral")
        )
      ),
      formWrap,
      timelineCard
    )
  );
}
