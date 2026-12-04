import {
  createRecord,
  getActive,
  listActive,
  listByIndex,
  softDeleteRecord,
  updateRecord,
} from "../repo.js";
import { navigate } from "../router.js";
import { computeFollowUpStatus, getFollowUpStatusMeta } from "../status.js";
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
  cleanText,
  el,
  formatDisplayDate,
  validateIntRange,
  validatePhone,
  validateRequired,
} from "../utils.js";

const GENDER_OPTIONS = ["", "Female", "Male", "Other", "Prefer not to say"];

export async function renderPatientsList() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading patients…"));

  const [patients, households] = await Promise.all([
    listActive("patients"),
    listActive("households"),
  ]);
  const hhById = new Map(households.map((h) => [h.id, h]));

  patients.sort((a, b) => (a.full_name || "").localeCompare(b.full_name || ""));

  let queryText = "";
  const listWrap = el("div", { className: "list-stack" });

  const renderRows = () => {
    const q = queryText.toLowerCase();
    const filtered = patients.filter((p) => {
      if (!q) return true;
      const hh = hhById.get(p.household_id);
      return (
        (p.full_name || "").toLowerCase().includes(q) ||
        (p.notes || "").toLowerCase().includes(q) ||
        (hh?.household_code || "").toLowerCase().includes(q) ||
        (hh?.village || "").toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      listWrap.replaceChildren(
        emptyState(
          patients.length === 0 ? "No patients yet" : "No matching patients",
          patients.length === 0
            ? "Add a patient linked to a household."
            : "Try a different search term.",
          patients.length === 0
            ? { label: "Add patient", onClick: () => navigate("#/patients/new") }
            : null
        )
      );
      return;
    }

    listWrap.replaceChildren(
      ...filtered.map((p) => {
        const hh = hhById.get(p.household_id);
        return el(
          "div",
          { className: "list-item" },
          el(
            "div",
            { className: "list-item-main" },
            el(
              "div",
              { className: "row-wrap" },
              el("h3", { className: "list-item-title" }, p.full_name),
              hh ? el("span", { className: "code-pill" }, hh.household_code) : null
            ),
            el(
              "p",
              { className: "list-item-meta" },
              `Age ${p.age}${p.gender ? ` · ${p.gender}` : ""}${
                hh ? ` · ${hh.village}` : ""
              }${p.contact ? ` · ${p.contact}` : ""}`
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
                onClick: () => navigate(`#/patients/${p.id}`),
              },
              "Timeline"
            ),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-sm",
                onClick: () => navigate(`#/patients/${p.id}/edit`),
              },
              icon("edit", 16),
              "Edit"
            )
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
          el("h2", { className: "page-title" }, "Patients"),
          el("p", { className: "page-subtitle" }, `${patients.length} active patients`)
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: () => navigate("#/patients/new"),
          },
          icon("plus", 18),
          "Add patient"
        )
      ),
      el(
        "div",
        { className: "search-bar" },
        icon("search", 18),
        el("input", {
          type: "search",
          className: "search-input",
          placeholder: "Search by name, household ID, or village…",
          "aria-label": "Search patients",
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

export async function renderPatientDetail({ params }) {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading patient timeline…"));

  const patient = await getActive("patients", params.id);
  if (!patient) {
    container.replaceChildren(
      emptyState("Patient not found", "It may have been removed.", {
        label: "Back to patients",
        onClick: () => navigate("#/patients"),
      })
    );
    return;
  }

  const [household, visits, followUps] = await Promise.all([
    getActive("households", patient.household_id),
    listByIndex("visits", "patient_id", patient.id),
    listByIndex("follow_ups", "patient_id", patient.id),
  ]);

  const timeline = [
    ...visits.map((v) => ({
      kind: "visit",
      date: v.visit_date,
      title: `Visit: ${v.purpose}`,
      detail: v.observations || v.notes || "No observations noted",
      id: v.id,
    })),
    ...followUps.map((f) => ({
      kind: "followup",
      date: f.due_date,
      title: `Follow-up: ${f.reason}`,
      detail: `Due ${formatDisplayDate(f.due_date)}`,
      status: computeFollowUpStatus(f),
      id: f.id,
    })),
  ].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  const handleDelete = async () => {
    const ok = await confirmDialog({
      title: `Remove ${patient.full_name}?`,
      message: "This will remove the patient from active lists.",
      confirmLabel: "Remove patient",
      danger: true,
    });
    if (!ok) return;
    await softDeleteRecord("patients", patient.id);
    showToast("Patient removed.", "success");
    navigate("#/patients");
  };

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
              onClick: () => navigate("#/patients"),
            },
            icon("back", 16),
            "Back"
          ),
          el("h2", { className: "page-title" }, patient.full_name),
          household
            ? el("span", { className: "code-pill" }, household.household_code)
            : null
        ),
        el(
          "div",
          { className: "row-wrap" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-primary btn-sm",
              onClick: () =>
                navigate(
                  `#/visits/new?household_id=${patient.household_id}&patient_id=${patient.id}`
                ),
            },
            icon("plus", 16),
            "Add visit"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate(`#/followups/new?patient_id=${patient.id}`),
            },
            icon("plus", 16),
            "Add follow-up"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-accent btn-sm",
              onClick: () =>
                navigate(
                  `#/issues/new?household_id=${patient.household_id}&patient_id=${patient.id}`
                ),
            },
            icon("alert", 16),
            "Report an issue"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate(`#/patients/${patient.id}/edit`),
            },
            icon("edit", 16),
            "Edit"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-danger btn-sm",
              onClick: handleDelete,
            },
            icon("trash", 16),
            "Delete"
          )
        )
      ),

      el(
        "div",
        { className: "card" },
        el(
          "p",
          { className: "list-item-meta" },
          `Age: ${patient.age}${patient.gender ? ` · Gender: ${patient.gender}` : ""}`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Household: ${
            household
              ? `${household.household_code} (${household.head_name}, ${household.village})`
              : "Unknown"
          }`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Contact: ${patient.contact || household?.contact || "Not provided"}`
        ),
        patient.notes
          ? el("p", { className: "list-item-meta" }, `Notes: ${patient.notes}`)
          : null
      ),

      el(
        "section",
        { className: "card" },
        el("h3", { className: "section-title" }, "Patient timeline"),
        timeline.length === 0
          ? emptyState("No timeline events yet", "Record a visit or schedule a follow-up.")
          : el(
              "div",
              { className: "list-stack" },
              ...timeline.map((item) =>
                el(
                  "div",
                  { className: "list-item" },
                  el(
                    "div",
                    { className: "list-item-main" },
                    el(
                      "div",
                      { className: "row-wrap" },
                      item.status ? statusBadge(getFollowUpStatusMeta(item.status)) : null,
                      el("h4", { className: "list-item-title" }, item.title)
                    ),
                    el(
                      "p",
                      { className: "list-item-meta" },
                      `${formatDisplayDate(item.date)} · ${item.detail}`
                    )
                  ),
                  item.kind === "visit"
                    ? el(
                        "button",
                        {
                          type: "button",
                          className: "btn btn-secondary btn-sm",
                          onClick: () => navigate(`#/visits/${item.id}`),
                        },
                        "View"
                      )
                    : null
                )
              )
            )
      )
    )
  );
}

export async function renderPatientForm({ params, query }) {
  const container = document.getElementById("main-content");
  const isEdit = Boolean(params?.id);
  container.replaceChildren(loadingState("Loading patient form…"));

  const [existing, households] = await Promise.all([
    isEdit ? getActive("patients", params.id) : Promise.resolve(null),
    listActive("households"),
  ]);

  if (isEdit && !existing) {
    container.replaceChildren(
      emptyState("Patient not found", "Cannot edit a missing patient.", {
        label: "Back to patients",
        onClick: () => navigate("#/patients"),
      })
    );
    return;
  }

  if (households.length === 0) {
    container.replaceChildren(
      emptyState(
        "Add a household first",
        "Every patient must belong to a household.",
        {
          label: "Add household",
          onClick: () => navigate("#/households/new"),
        }
      )
    );
    return;
  }

  households.sort((a, b) => (a.household_code || "").localeCompare(b.household_code || ""));

  const state = {
    full_name: existing?.full_name || "",
    age: existing?.age ?? "",
    gender: existing?.gender || "",
    household_id:
      existing?.household_id || query?.get("household_id") || households[0].id,
    contact: existing?.contact || "",
    notes: existing?.notes || "",
    errors: {},
  };

  const formWrap = el("div", { className: "card" });

  const renderForm = () => {
    const nameInput = el("input", {
      id: "pt-name",
      type: "text",
      className: "input",
      value: state.full_name,
      required: true,
      onInput: (e) => {
        state.full_name = e.target.value;
      },
    });

    const ageInput = el("input", {
      id: "pt-age",
      type: "number",
      min: 0,
      max: 120,
      className: "input",
      value: state.age,
      required: true,
      onInput: (e) => {
        state.age = e.target.value;
      },
    });

    const genderSelect = el(
      "select",
      {
        id: "pt-gender",
        className: "select",
        onChange: (e) => {
          state.gender = e.target.value;
        },
      },
      ...GENDER_OPTIONS.map((g) =>
        el(
          "option",
          { value: g, selected: state.gender === g },
          g || "Optional — not specified"
        )
      )
    );

    const hhSelect = el(
      "select",
      {
        id: "pt-hh",
        className: "select",
        required: true,
        onChange: (e) => {
          state.household_id = e.target.value;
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

    const contactInput = el("input", {
      id: "pt-contact",
      type: "tel",
      className: "input",
      value: state.contact,
      placeholder: "Optional phone number",
      onInput: (e) => {
        state.contact = e.target.value;
      },
    });

    const notesInput = el("textarea", {
      id: "pt-notes",
      className: "textarea",
      value: state.notes,
      placeholder: "Non-diagnostic wellness notes only",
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
          const nameErr = validateRequired(state.full_name, "Patient name");
          if (nameErr) errors.full_name = nameErr;
          const ageCheck = validateIntRange(state.age, 0, 120, "Age");
          if (ageCheck.error) errors.age = ageCheck.error;
          const hhErr = validateRequired(state.household_id, "Household");
          if (hhErr) errors.household_id = hhErr;
          const phoneErr = validatePhone(state.contact);
          if (phoneErr) errors.contact = phoneErr;

          state.errors = errors;
          if (Object.keys(errors).length > 0) {
            renderForm();
            return;
          }

          const payload = {
            full_name: cleanText(state.full_name),
            age: ageCheck.value,
            gender: state.gender,
            household_id: state.household_id,
            contact: cleanText(state.contact),
            notes: cleanText(state.notes),
          };

          if (isEdit) {
            await updateRecord("patients", existing.id, payload);
            showToast("Patient updated.", "success");
            navigate(`#/patients/${existing.id}`);
          } else {
            const created = await createRecord("patients", payload);
            showToast(`Patient ${created.full_name} added.`, "success");
            navigate(`#/patients/${created.id}`);
          }
        },
      },
      formField({
        id: "pt-name",
        label: "Full name",
        input: nameInput,
        required: true,
        error: state.errors.full_name,
      }),
      formField({
        id: "pt-age",
        label: "Age (0–120)",
        input: ageInput,
        required: true,
        error: state.errors.age,
      }),
      formField({
        id: "pt-gender",
        label: "Gender",
        input: genderSelect,
      }),
      formField({
        id: "pt-hh",
        label: "Household",
        input: hhSelect,
        required: true,
        error: state.errors.household_id,
      }),
      formField({
        id: "pt-contact",
        label: "Contact number",
        input: contactInput,
        error: state.errors.contact,
      }),
      formField({
        id: "pt-notes",
        label: "Notes",
        input: notesInput,
        hint: "Keep notes non-diagnostic (e.g. preferences, reminders).",
      }),
      el(
        "div",
        { className: "row-wrap" },
        el("button", { type: "submit", className: "btn btn-primary" }, isEdit ? "Save changes" : "Save patient"),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            onClick: () => navigate(isEdit ? `#/patients/${existing.id}` : "#/patients"),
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
              onClick: () => navigate(isEdit ? `#/patients/${existing.id}` : "#/patients"),
            },
            icon("back", 16),
            "Back"
          ),
          el("h2", { className: "page-title" }, isEdit ? "Edit patient" : "Add patient")
        )
      ),
      formWrap
    )
  );
}
