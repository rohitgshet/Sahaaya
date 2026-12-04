import { createRecord, getActive, listActive } from "../repo.js";
import { navigate } from "../router.js";
import {
  confirmDialog,
  emptyState,
  formField,
  icon,
  loadingState,
  showToast,
} from "../ui.js";
import {
  cleanText,
  el,
  formatDisplayDate,
  isFarFuture,
  localToday,
  validateRequired,
} from "../utils.js";

const PURPOSE_OPTIONS = [
  "Routine check",
  "Follow-up",
  "Maternal / child check",
  "Nutrition check",
  "Household awareness",
  "Other",
];

const EDUCATION_TOPICS = [
  "Hand hygiene",
  "Clean drinking water",
  "Balanced diet",
  "Iron-rich foods",
  "Immunization schedule",
  "Hydration",
  "Mosquito prevention",
];

export async function renderVisitsList() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading visits…"));

  const [visits, households, patients] = await Promise.all([
    listActive("visits"),
    listActive("households"),
    listActive("patients"),
  ]);

  const hhById = new Map(households.map((h) => [h.id, h]));
  const ptById = new Map(patients.map((p) => [p.id, p]));

  visits.sort((a, b) => (b.visit_date || "").localeCompare(a.visit_date || ""));

  let queryText = "";
  const listWrap = el("div", { className: "list-stack" });

  const renderRows = () => {
    const q = queryText.toLowerCase();
    const filtered = visits.filter((v) => {
      if (!q) return true;
      const hh = hhById.get(v.household_id);
      const pt = v.patient_id ? ptById.get(v.patient_id) : null;
      return (
        (v.purpose || "").toLowerCase().includes(q) ||
        (v.observations || "").toLowerCase().includes(q) ||
        (hh?.household_code || "").toLowerCase().includes(q) ||
        (hh?.head_name || "").toLowerCase().includes(q) ||
        (pt?.full_name || "whole household").toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      listWrap.replaceChildren(
        emptyState(
          visits.length === 0 ? "No visits recorded" : "No matching visits",
          visits.length === 0
            ? "Record your first household or patient visit."
            : "Try a different search term.",
          visits.length === 0
            ? { label: "Add visit", onClick: () => navigate("#/visits/new") }
            : null
        )
      );
      return;
    }

    listWrap.replaceChildren(
      ...filtered.map((v) => {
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
              el("h3", { className: "list-item-title" }, pt ? pt.full_name : "Whole household")
            ),
            el(
              "p",
              { className: "list-item-meta" },
              `${v.purpose} · ${formatDisplayDate(v.visit_date)}${
                v.observations ? ` · ${v.observations}` : ""
              }`
            )
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate(`#/visits/${v.id}`),
            },
            "View"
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
          el("h2", { className: "page-title" }, "Visits"),
          el("p", { className: "page-subtitle" }, `${visits.length} recorded visits`)
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: () => navigate("#/visits/new"),
          },
          icon("plus", 18),
          "Add visit"
        )
      ),
      el(
        "div",
        { className: "search-bar" },
        icon("search", 18),
        el("input", {
          type: "search",
          className: "search-input",
          placeholder: "Search by patient, household, or purpose…",
          "aria-label": "Search visits",
          onInput: (e) => {
            queryText = e.target.value;
            renderRows();
          },
        })
      ),
      listWrap
    )
  );
}

export async function renderVisitDetail({ params }) {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading visit…"));

  const visit = await getActive("visits", params.id);
  if (!visit) {
    container.replaceChildren(
      emptyState("Visit not found", "It may have been removed.", {
        label: "Back to visits",
        onClick: () => navigate("#/visits"),
      })
    );
    return;
  }

  const [hh, pt] = await Promise.all([
    getActive("households", visit.household_id),
    visit.patient_id ? getActive("patients", visit.patient_id) : Promise.resolve(null),
  ]);

  const topics = Array.isArray(visit.education_topics) ? visit.education_topics : [];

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
              onClick: () => navigate("#/visits"),
            },
            icon("back", 16),
            "Back"
          ),
          hh ? el("span", { className: "code-pill" }, hh.household_code) : null,
          el("h2", { className: "page-title" }, visit.purpose)
        ),
        pt
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-primary btn-sm",
                onClick: () =>
                  navigate(`#/followups/new?patient_id=${pt.id}&visit_id=${visit.id}`),
              },
              icon("plus", 16),
              "Schedule follow-up"
            )
          : null
      ),
      el(
        "div",
        { className: "card stack" },
        el(
          "p",
          { className: "list-item-meta" },
          `Date: ${formatDisplayDate(visit.visit_date)}`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Household: ${hh ? `${hh.household_code} — ${hh.head_name}` : "Unknown"}`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Patient: ${pt ? pt.full_name : "Whole household"}`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Observations: ${visit.observations || "None recorded"}`
        ),
        el(
          "div",
          {},
          el("div", { className: "form-label" }, "Education provided:"),
          topics.length === 0
            ? el("p", { className: "list-item-meta" }, "None selected")
            : el(
                "div",
                { className: "row-wrap", style: "margin-top:6px;" },
                ...topics.map((t) => el("span", { className: "badge badge-info" }, t))
              )
        ),
        visit.notes
          ? el("p", { className: "list-item-meta" }, `Notes: ${visit.notes}`)
          : null
      )
    )
  );
}

export async function renderVisitForm({ query }) {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading visit form…"));

  const [households, patients] = await Promise.all([
    listActive("households"),
    listActive("patients"),
  ]);

  if (households.length === 0) {
    container.replaceChildren(
      emptyState("Add a household first", "Select or create a household before recording a visit.", {
        label: "Add household",
        onClick: () => navigate("#/households/new"),
      })
    );
    return;
  }

  households.sort((a, b) => (a.household_code || "").localeCompare(b.household_code || ""));

  const initialHh = query?.get("household_id") || households[0].id;
  const initialPt = query?.get("patient_id") || "";

  const state = {
    household_id: initialHh,
    patient_id: initialPt,
    visit_date: localToday(),
    purposeChip: "Routine check",
    customPurpose: "",
    observations: "",
    education_topics: [],
    notes: "",
    errors: {},
  };

  const formWrap = el("div", { className: "card" });

  const renderForm = () => {
    const hhPatients = patients.filter((p) => p.household_id === state.household_id);

    const hhSelect = el(
      "select",
      {
        id: "vs-hh",
        className: "select",
        required: true,
        onChange: (e) => {
          state.household_id = e.target.value;
          state.patient_id = "";
          renderForm();
        },
      },
      ...households.map((h) =>
        el(
          "option",
          { value: h.id, selected: state.household_id === h.id },
          `${h.household_code} — ${h.head_name} (${h.village})`
        )
      )
    );

    const ptSelect = el(
      "select",
      {
        id: "vs-pt",
        className: "select",
        onChange: (e) => {
          state.patient_id = e.target.value;
        },
      },
      el("option", { value: "", selected: state.patient_id === "" }, "Whole household"),
      ...hhPatients.map((p) =>
        el(
          "option",
          { value: p.id, selected: state.patient_id === p.id },
          `${p.full_name} (Age ${p.age})`
        )
      )
    );

    const dateInput = el("input", {
      id: "vs-date",
      type: "date",
      className: "input",
      value: state.visit_date,
      required: true,
      onInput: (e) => {
        state.visit_date = e.target.value;
      },
    });

    const purposeChips = el(
      "div",
      { className: "chip-group", role: "group", "aria-label": "Visit purpose" },
      ...PURPOSE_OPTIONS.map((opt) =>
        el(
          "button",
          {
            type: "button",
            className: `chip${state.purposeChip === opt ? " is-selected" : ""}`,
            "aria-pressed": state.purposeChip === opt ? "true" : "false",
            onClick: () => {
              state.purposeChip = opt;
              renderForm();
            },
          },
          opt
        )
      )
    );

    const customPurposeInput =
      state.purposeChip === "Other"
        ? formField({
            id: "vs-custom-purpose",
            label: "Specify purpose",
            required: true,
            error: state.errors.purpose,
            input: el("input", {
              id: "vs-custom-purpose",
              type: "text",
              className: "input",
              value: state.customPurpose,
              placeholder: "Describe visit purpose",
              onInput: (e) => {
                state.customPurpose = e.target.value;
              },
            }),
          })
        : null;

    const obsInput = el("textarea", {
      id: "vs-obs",
      className: "textarea",
      value: state.observations,
      placeholder: "Key observations from the visit",
      onInput: (e) => {
        state.observations = e.target.value;
      },
    });

    const eduChips = el(
      "div",
      { className: "chip-group", role: "group", "aria-label": "Education provided" },
      ...EDUCATION_TOPICS.map((topic) => {
        const selected = state.education_topics.includes(topic);
        return el(
          "button",
          {
            type: "button",
            className: `chip${selected ? " is-selected" : ""}`,
            "aria-pressed": selected ? "true" : "false",
            onClick: () => {
              if (selected) {
                state.education_topics = state.education_topics.filter((t) => t !== topic);
              } else {
                state.education_topics = [...state.education_topics, topic];
              }
              renderForm();
            },
          },
          topic
        );
      })
    );

    const notesInput = el("textarea", {
      id: "vs-notes",
      className: "textarea",
      value: state.notes,
      placeholder: "Optional notes",
      onInput: (e) => {
        state.notes = e.target.value;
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

          const hhErr = validateRequired(state.household_id, "Household");
          if (hhErr) errors.household_id = hhErr;

          if (!state.visit_date) {
            errors.visit_date = "Visit date is required.";
          } else if (isFarFuture(state.visit_date, 7)) {
            errors.visit_date = "Visit date cannot be more than 7 days in the future.";
          }

          const finalPurpose =
            state.purposeChip === "Other"
              ? cleanText(state.customPurpose)
              : state.purposeChip;

          if (!finalPurpose) {
            errors.purpose = "Please specify the visit purpose.";
          }

          state.errors = errors;
          if (Object.keys(errors).length > 0) {
            renderForm();
            return;
          }

          const created = await createRecord("visits", {
            household_id: state.household_id,
            patient_id: state.patient_id || null,
            visit_date: state.visit_date,
            purpose: finalPurpose,
            observations: cleanText(state.observations),
            education_topics: state.education_topics,
            notes: cleanText(state.notes),
          });

          showToast("Visit saved.", "success");

          const scheduleNext = await confirmDialog({
            title: "Schedule a follow-up?",
            message: "Would you like to schedule a follow-up based on this visit?",
            confirmLabel: "Schedule follow-up",
          });

          if (scheduleNext) {
            const qs = new URLSearchParams();
            if (created.patient_id) qs.set("patient_id", created.patient_id);
            qs.set("visit_id", created.id);
            navigate(`#/followups/new?${qs.toString()}`);
          } else {
            navigate("#/dashboard");
          }
        },
      },
      formField({
        id: "vs-hh",
        label: "1. Household",
        input: hhSelect,
        required: true,
        error: state.errors.household_id,
      }),
      formField({
        id: "vs-pt",
        label: "2. Patient (or Whole household)",
        input: ptSelect,
      }),
      formField({
        id: "vs-date",
        label: "3. Visit date",
        input: dateInput,
        required: true,
        error: state.errors.visit_date,
      }),
      el(
        "div",
        { className: "form-field" },
        el("span", { className: "form-label" }, "4. Purpose"),
        purposeChips
      ),
      customPurposeInput,
      formField({
        id: "vs-obs",
        label: "Observations",
        input: obsInput,
      }),
      el(
        "div",
        { className: "form-field" },
        el("span", { className: "form-label" }, "Education provided (optional)"),
        eduChips
      ),
      formField({
        id: "vs-notes",
        label: "Notes",
        input: notesInput,
      }),
      el(
        "div",
        { className: "row-wrap" },
        el("button", { type: "submit", className: "btn btn-primary" }, "Save visit"),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            onClick: () => navigate("#/visits"),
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
              onClick: () => navigate("#/visits"),
            },
            icon("back", 16),
            "Back"
          ),
          el("h2", { className: "page-title" }, "Record visit")
        )
      ),
      formWrap
    )
  );
}
