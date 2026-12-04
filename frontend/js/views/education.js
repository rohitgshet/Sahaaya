import { createRecord, listActive } from "../repo.js";
import { navigate } from "../router.js";
import { emptyState, formField, icon, loadingState, showToast } from "../ui.js";
import { cleanText, el, formatDisplayDate, localToday } from "../utils.js";

const EDU_TOPICS = [
  "hygiene",
  "nutrition",
  "maternal health",
  "preventive care",
  "other",
];

export async function renderEducationList() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading education activities…"));

  const [activities, households] = await Promise.all([
    listActive("education_activities"),
    listActive("households"),
  ]);
  const hhById = new Map(households.map((h) => [h.id, h]));

  activities.sort((a, b) => (b.activity_date || "").localeCompare(a.activity_date || ""));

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
          el("h2", { className: "page-title", tabindex: "-1" }, "Health Education"),
          el("p", { className: "page-subtitle" }, `${activities.length} recorded sessions`)
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: () => navigate("#/education/new"),
          },
          icon("plus", 18),
          "Log education"
        )
      ),
      activities.length === 0
        ? emptyState(
            "No education sessions yet",
            "Log a session here or select education topics while recording a visit.",
            { label: "Log education", onClick: () => navigate("#/education/new") }
          )
        : el(
            "div",
            { className: "list-stack" },
            ...activities.map((a) => {
              const hh = a.household_id ? hhById.get(a.household_id) : null;
              return el(
                "div",
                { className: "list-item" },
                el(
                  "div",
                  { className: "list-item-main" },
                  el(
                    "div",
                    { className: "row-wrap" },
                    el("span", { className: "badge badge-info" }, a.topic),
                    hh ? el("span", { className: "code-pill" }, hh.household_code) : null
                  ),
                  el(
                    "p",
                    { className: "list-item-meta" },
                    `${formatDisplayDate(a.activity_date)} · ${a.participants_count || 1} participant(s)${
                      a.notes ? ` · ${a.notes}` : ""
                    }`
                  )
                )
              );
            })
          )
    )
  );
}

export async function renderEducationForm() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading education form…"));

  const households = await listActive("households");
  const state = {
    topic: "hygiene",
    customTopic: "",
    activity_date: localToday(),
    household_id: "",
    participants_count: 1,
    notes: "",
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
          const finalTopic =
            state.topic === "other" ? cleanText(state.customTopic) || "other" : state.topic;
          await createRecord("education_activities", {
            household_id: state.household_id || null,
            visit_id: null,
            topic: finalTopic,
            activity_date: state.activity_date,
            participants_count: Math.max(1, Number(state.participants_count) || 1),
            notes: cleanText(state.notes),
          });
          showToast("Education activity saved.", "success");
          navigate("#/education");
        },
      },
      el(
        "div",
        { className: "form-field" },
        el("span", { className: "form-label" }, "Topic"),
        el(
          "div",
          { className: "chip-group" },
          ...EDU_TOPICS.map((t) =>
            el(
              "button",
              {
                type: "button",
                className: `chip${state.topic === t ? " is-selected" : ""}`,
                onClick: () => {
                  state.topic = t;
                  renderForm();
                },
              },
              t
            )
          )
        )
      ),
      state.topic === "other"
        ? formField({
            id: "edu-custom",
            label: "Specify topic",
            input: el("input", {
              id: "edu-custom",
              type: "text",
              className: "input",
              value: state.customTopic,
              onInput: (e) => {
                state.customTopic = e.target.value;
              },
            }),
          })
        : null,
      formField({
        id: "edu-date",
        label: "Date",
        required: true,
        input: el("input", {
          id: "edu-date",
          type: "date",
          className: "input",
          value: state.activity_date,
          onInput: (e) => {
            state.activity_date = e.target.value;
          },
        }),
      }),
      formField({
        id: "edu-hh",
        label: "Linked household (optional)",
        input: el(
          "select",
          {
            id: "edu-hh",
            className: "select",
            onChange: (e) => {
              state.household_id = e.target.value;
            },
          },
          el("option", { value: "" }, "Community / group session"),
          ...households.map((h) =>
            el("option", { value: h.id, selected: state.household_id === h.id }, `${h.household_code} — ${h.head_name}`)
          )
        ),
      }),
      formField({
        id: "edu-count",
        label: "Participants",
        input: el("input", {
          id: "edu-count",
          type: "number",
          min: 1,
          max: 500,
          className: "input",
          value: state.participants_count,
          onInput: (e) => {
            state.participants_count = e.target.value;
          },
        }),
      }),
      formField({
        id: "edu-notes",
        label: "Notes",
        input: el("textarea", {
          id: "edu-notes",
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
        el("button", { type: "submit", className: "btn btn-primary" }, "Save education activity"),
        el("button", { type: "button", className: "btn btn-secondary", onClick: () => navigate("#/education") }, "Cancel")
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
          el("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => navigate("#/education") }, icon("back", 16), "Back"),
          el("h2", { className: "page-title", tabindex: "-1" }, "Log health education")
        )
      ),
      formWrap
    )
  );
}
