import {
  createRecord,
  generateHouseholdCode,
  getActive,
  listActive,
  listByIndex,
  softDeleteRecord,
  updateRecord,
} from "../repo.js";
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
  validateIntRange,
  validatePhone,
  validateRequired,
} from "../utils.js";

export async function renderHouseholdsList() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading households…"));

  const [households, patients] = await Promise.all([
    listActive("households"),
    listActive("patients"),
  ]);

  const patientCountByHh = new Map();
  for (const p of patients) {
    patientCountByHh.set(p.household_id, (patientCountByHh.get(p.household_id) || 0) + 1);
  }

  households.sort((a, b) => (a.household_code || "").localeCompare(b.household_code || ""));

  let queryText = "";
  const listWrap = el("div", { className: "list-stack" });

  const renderRows = () => {
    const q = queryText.toLowerCase();
    const filtered = households.filter((h) => {
      if (!q) return true;
      return (
        (h.household_code || "").toLowerCase().includes(q) ||
        (h.head_name || "").toLowerCase().includes(q) ||
        (h.village || "").toLowerCase().includes(q) ||
        (h.contact || "").toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      listWrap.replaceChildren(
        emptyState(
          households.length === 0 ? "No households yet" : "No matching households",
          households.length === 0
            ? "Add your first household to begin tracking patients and visits."
            : "Try a different search term.",
          households.length === 0
            ? { label: "Add household", onClick: () => navigate("#/households/new") }
            : null
        )
      );
      return;
    }

    listWrap.replaceChildren(
      ...filtered.map((h) => {
        const ptCount = patientCountByHh.get(h.id) || 0;
        return el(
          "div",
          { className: "list-item" },
          el(
            "div",
            { className: "list-item-main" },
            el(
              "div",
              { className: "row-wrap" },
              el("span", { className: "code-pill" }, h.household_code),
              el("h3", { className: "list-item-title" }, h.head_name)
            ),
            el(
              "p",
              { className: "list-item-meta" },
              `${h.village} · ${h.member_count} members · ${ptCount} registered patient(s)${
                h.contact ? ` · ${h.contact}` : ""
              }`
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
                onClick: () => navigate(`#/households/${h.id}`),
              },
              "View"
            ),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-sm",
                onClick: () => navigate(`#/households/${h.id}/edit`),
              },
              icon("edit", 16),
              "Edit"
            )
          )
        );
      })
    );
  };

  const searchInput = el("input", {
    type: "search",
    className: "search-input",
    placeholder: "Search by ID, head name, or village…",
    "aria-label": "Search households",
    onInput: (e) => {
      queryText = e.target.value;
      renderRows();
    },
  });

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
          el("h2", { className: "page-title" }, "Households"),
          el("p", { className: "page-subtitle" }, `${households.length} active households`)
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: () => navigate("#/households/new"),
          },
          icon("plus", 18),
          "Add household"
        )
      ),
      el(
        "div",
        { className: "search-bar" },
        icon("search", 18),
        searchInput
      ),
      listWrap
    )
  );
}

export async function renderHouseholdDetail({ params }) {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading household…"));

  const household = await getActive("households", params.id);
  if (!household) {
    container.replaceChildren(
      emptyState("Household not found", "It may have been removed.", {
        label: "Back to households",
        onClick: () => navigate("#/households"),
      })
    );
    return;
  }

  const [patients, visits] = await Promise.all([
    listByIndex("patients", "household_id", household.id),
    listByIndex("visits", "household_id", household.id),
  ]);

  const handleDelete = async () => {
    if (patients.length > 0) {
      showToast(
        `Cannot delete ${household.household_code}: ${patients.length} patient(s) are still linked.`,
        "warning"
      );
      return;
    }
    const ok = await confirmDialog({
      title: `Delete ${household.household_code}?`,
      message: `This will remove ${household.head_name}'s household record.`,
      confirmLabel: "Delete household",
      danger: true,
    });
    if (!ok) return;
    await softDeleteRecord("households", household.id);
    showToast("Household deleted.", "success");
    navigate("#/households");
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
              onClick: () => navigate("#/households"),
            },
            icon("back", 16),
            "Back"
          ),
          el("span", { className: "code-pill" }, household.household_code),
          el("h2", { className: "page-title" }, household.head_name)
        ),
        el(
          "div",
          { className: "row-wrap" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-primary btn-sm",
              onClick: () => navigate(`#/visits/new?household_id=${household.id}`),
            },
            icon("plus", 16),
            "Add visit"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-accent btn-sm",
              onClick: () => navigate(`#/issues/new?household_id=${household.id}`),
            },
            icon("alert", 16),
            "Report an issue"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate(`#/households/${household.id}/edit`),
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
        el("p", { className: "list-item-meta" }, `Village / Address: ${household.village}`),
        el("p", { className: "list-item-meta" }, `Member count: ${household.member_count}`),
        el(
          "p",
          { className: "list-item-meta" },
          `Contact: ${household.contact || "Not provided"}`
        )
      ),

      el(
        "section",
        { className: "card" },
        el(
          "div",
          { className: "page-header" },
          el("h3", { className: "section-title" }, `Patients (${patients.length})`),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate(`#/patients/new?household_id=${household.id}`),
            },
            icon("plus", 16),
            "Add patient"
          )
        ),
        patients.length === 0
          ? emptyState("No patients in this household", "Add a patient to track individual care.")
          : el(
              "div",
              { className: "list-stack" },
              ...patients.map((p) =>
                el(
                  "div",
                  { className: "list-item" },
                  el(
                    "div",
                    { className: "list-item-main" },
                    el("h4", { className: "list-item-title" }, p.full_name),
                    el(
                      "p",
                      { className: "list-item-meta" },
                      `Age ${p.age}${p.gender ? ` · ${p.gender}` : ""}`
                    )
                  ),
                  el(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-secondary btn-sm",
                      onClick: () => navigate(`#/patients/${p.id}`),
                    },
                    "View"
                  )
                )
              )
            )
      ),

      el(
        "section",
        { className: "card" },
        el("h3", { className: "section-title" }, `Visits (${visits.length})`),
        visits.length === 0
          ? el("p", { className: "state-text" }, "No visits recorded for this household yet.")
          : el(
              "div",
              { className: "list-stack" },
              ...visits
                .sort((a, b) => (b.visit_date || "").localeCompare(a.visit_date || ""))
                .map((v) =>
                  el(
                    "div",
                    { className: "list-item" },
                    el(
                      "div",
                      { className: "list-item-main" },
                      el("h4", { className: "list-item-title" }, v.purpose),
                      el("p", { className: "list-item-meta" }, v.visit_date)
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
                  )
                )
            )
      )
    )
  );
}

export async function renderHouseholdForm({ params }) {
  const container = document.getElementById("main-content");
  const isEdit = Boolean(params?.id);
  container.replaceChildren(loadingState("Loading form…"));

  const [existing, allHouseholds] = await Promise.all([
    isEdit ? getActive("households", params.id) : Promise.resolve(null),
    listActive("households"),
  ]);

  if (isEdit && !existing) {
    container.replaceChildren(
      emptyState("Household not found", "Cannot edit a missing household.", {
        label: "Back to households",
        onClick: () => navigate("#/households"),
      })
    );
    return;
  }

  const generatedCode = isEdit ? existing.household_code : await generateHouseholdCode();

  const state = {
    head_name: existing?.head_name || "",
    village: existing?.village || "",
    contact: existing?.contact || "",
    member_count: existing?.member_count ?? 1,
    errors: {},
  };

  const formWrap = el("div", { className: "card" });

  const findDuplicate = (head, village) => {
    const h = cleanText(head).toLowerCase();
    const v = cleanText(village).toLowerCase();
    if (!h || !v) return null;
    return allHouseholds.find(
      (item) =>
        item.id !== existing?.id &&
        cleanText(item.head_name).toLowerCase() === h &&
        cleanText(item.village).toLowerCase() === v
    );
  };

  const renderForm = () => {
    const dup = findDuplicate(state.head_name, state.village);

    const headInput = el("input", {
      id: "hh-head",
      type: "text",
      className: "input",
      value: state.head_name,
      required: true,
      onInput: (e) => {
        state.head_name = e.target.value;
        updateDupWarning();
      },
    });

    const villageInput = el("input", {
      id: "hh-village",
      type: "text",
      className: "input",
      value: state.village,
      required: true,
      onInput: (e) => {
        state.village = e.target.value;
        updateDupWarning();
      },
    });

    const contactInput = el("input", {
      id: "hh-contact",
      type: "tel",
      className: "input",
      value: state.contact,
      placeholder: "Optional phone number",
      onInput: (e) => {
        state.contact = e.target.value;
      },
    });

    const membersInput = el("input", {
      id: "hh-members",
      type: "number",
      min: 1,
      max: 50,
      className: "input",
      value: state.member_count,
      required: true,
      onInput: (e) => {
        state.member_count = e.target.value;
      },
    });

    const dupBanner = el("div", { className: "alert-box alert-warning", hidden: !dup });
    if (dup) {
      dupBanner.replaceChildren(
        icon("alert", 18),
        el(
          "span",
          {},
          `Possible duplicate: ${dup.household_code} already has "${dup.head_name}" in ${dup.village}.`
        )
      );
    }

    const updateDupWarning = () => {
      const match = findDuplicate(state.head_name, state.village);
      dupBanner.hidden = !match;
      if (match) {
        dupBanner.replaceChildren(
          icon("alert", 18),
          el(
            "span",
            {},
            `Possible duplicate: ${match.household_code} already has "${match.head_name}" in ${match.village}.`
          )
        );
      }
    };

    const form = el(
      "form",
      {
        className: "form-stack",
        noValidate: true,
        onSubmit: async (e) => {
          e.preventDefault();
          const errors = {};
          const headErr = validateRequired(state.head_name, "Head of household");
          if (headErr) errors.head_name = headErr;
          const villageErr = validateRequired(state.village, "Village / Address");
          if (villageErr) errors.village = villageErr;
          const phoneErr = validatePhone(state.contact);
          if (phoneErr) errors.contact = phoneErr;
          const memCheck = validateIntRange(state.member_count, 1, 50, "Member count");
          if (memCheck.error) errors.member_count = memCheck.error;

          state.errors = errors;
          if (Object.keys(errors).length > 0) {
            renderForm();
            return;
          }

          const payload = {
            household_code: generatedCode,
            head_name: cleanText(state.head_name),
            village: cleanText(state.village),
            contact: cleanText(state.contact),
            member_count: memCheck.value,
          };

          if (isEdit) {
            await updateRecord("households", existing.id, payload);
            showToast("Household updated.", "success");
            navigate(`#/households/${existing.id}`);
          } else {
            const created = await createRecord("households", payload);
            showToast(`Household ${created.household_code} added.`, "success");
            navigate(`#/households/${created.id}`);
          }
        },
      },
      el(
        "div",
        { className: "row-wrap" },
        el("span", { className: "form-label" }, "Household ID:"),
        el("span", { className: "code-pill" }, generatedCode)
      ),
      dupBanner,
      formField({
        id: "hh-head",
        label: "Head of household",
        input: headInput,
        required: true,
        error: state.errors.head_name,
      }),
      formField({
        id: "hh-village",
        label: "Village / Address",
        input: villageInput,
        required: true,
        error: state.errors.village,
      }),
      formField({
        id: "hh-contact",
        label: "Contact number",
        input: contactInput,
        error: state.errors.contact,
      }),
      formField({
        id: "hh-members",
        label: "Member count",
        input: membersInput,
        required: true,
        error: state.errors.member_count,
      }),
      el(
        "div",
        { className: "row-wrap" },
        el("button", { type: "submit", className: "btn btn-primary" }, isEdit ? "Save changes" : "Save household"),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            onClick: () => navigate(isEdit ? `#/households/${existing.id}` : "#/households"),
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
              onClick: () => navigate(isEdit ? `#/households/${existing.id}` : "#/households"),
            },
            icon("back", 16),
            "Back"
          ),
          el("h2", { className: "page-title" }, isEdit ? "Edit household" : "Add household")
        )
      ),
      formWrap
    )
  );
}
