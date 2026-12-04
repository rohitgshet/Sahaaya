import { fetchAttachmentBlob, getSession } from "../api.js";
import { get, getAll, put } from "../db.js";
import {
  canTransitionIssue,
  computeIssueDeliveryState,
  computeIssueReviewState,
  getIssueReviewMeta,
  getIssueStatusMeta,
  ISSUE_REVIEW_STATE,
} from "../issueStatus.js";
import { composeIssueLetter } from "../letter.js";
import { processPhotoFile } from "../media.js";
import {
  addAttachmentWithBlob,
  createIssueWithEvent,
  generateIssueReference,
  getActive,
  listActive,
  listByIndex,
  updateIssueWithEvent,
} from "../repo.js";
import { navigate } from "../router.js";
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

const CATEGORIES = [
  { key: "assistive_device_damaged_or_lost", label: "Assistive device damaged/lost" },
  { key: "assistive_device_not_delivered", label: "Device not delivered" },
  { key: "supply_or_service_problem", label: "Supply / service problem" },
  { key: "facility_or_access_problem", label: "Facility / access problem" },
  { key: "entitlement_or_document_problem", label: "Document / entitlement" },
  { key: "other", label: "Other" },
];

const DEVICES = [
  { key: "hearing_aid", label: "Hearing aid" },
  { key: "wheelchair", label: "Wheelchair" },
  { key: "spectacles", label: "Spectacles" },
  { key: "walking_aid", label: "Walking aid" },
  { key: "other_device", label: "Other" },
];

const PROBLEMS = [
  "Broken",
  "Not working",
  "Lost",
  "Needs repair",
  "Wrong size",
  "Not delivered",
  "Other",
];

const FALLBACK_AUTHORITIES = [
  { id: "11111111-1111-4111-8111-111111111101", name: "Demo Supervisor (fictional)", level: 1, active: true },
  { id: "11111111-1111-4111-8111-111111111102", name: "Demo PHC Medical Officer (fictional)", level: 2, active: true },
  { id: "11111111-1111-4111-8111-111111111103", name: "Demo District Health Office (fictional)", level: 3, active: true },
  { id: "11111111-1111-4111-8111-111111111104", name: "Demo State Grievance Cell (fictional)", level: 4, active: true },
];

async function getCachedAuthorities() {
  const cached = await getAll("authorities");
  const list = cached.length > 0 ? cached : FALLBACK_AUTHORITIES;
  return [...list].filter((a) => a.active !== false).sort((a, b) => a.level - b.level);
}

export async function renderIssuesList() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading issues…"));

  let activeTab = "open";
  let queryText = "";

  const [issues, patients, households, dispatches, dispatchQueue, authorities] =
    await Promise.all([
      listActive("issues"),
      listActive("patients"),
      listActive("households"),
      getAll("dispatches"),
      getAll("dispatch_queue"),
      getCachedAuthorities(),
    ]);

  const ptById = new Map(patients.map((p) => [p.id, p]));
  const hhById = new Map(households.map((h) => [h.id, h]));
  const today = localToday();

  const matchesTab = (iss, tab) => {
    const rev = computeIssueReviewState(iss, today);
    if (tab === "open") return ["submitted", "acknowledged", "in_progress", "rejected"].includes(iss.status);
    if (tab === "awaiting") return ["submitted", "acknowledged"].includes(iss.status);
    if (tab === "needs_review") return rev === ISSUE_REVIEW_STATE.OVERDUE || rev === ISSUE_REVIEW_STATE.DUE_TODAY;
    if (tab === "resolved") return ["resolved", "withdrawn"].includes(iss.status);
    if (tab === "drafts") return iss.status === "draft";
    return true;
  };

  const tabs = [
    { key: "open", label: "Open" },
    { key: "awaiting", label: "Awaiting response" },
    { key: "needs_review", label: "Needs review" },
    { key: "resolved", label: "Resolved" },
    { key: "drafts", label: "Drafts" },
  ];

  const tabsWrap = el("div", { className: "tabs", role: "tablist" });
  const listWrap = el("div", { className: "list-stack" });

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
        const pt = i.patient_id ? ptById.get(i.patient_id) : null;
        return (
          (i.reference_no || "").toLowerCase().includes(q) ||
          (i.title || "").toLowerCase().includes(q) ||
          (pt?.full_name || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));

    if (filtered.length === 0) {
      listWrap.replaceChildren(
        emptyState(
          "No issues in this view",
          "Record a damaged device or service problem to track it here.",
          { label: "Report an issue", onClick: () => navigate("#/issues/new") }
        )
      );
      return;
    }

    listWrap.replaceChildren(
      ...filtered.map((iss) => {
        const pt = iss.patient_id ? ptById.get(iss.patient_id) : null;
        const hh = iss.household_id ? hhById.get(iss.household_id) : null;
        const stMeta = getIssueStatusMeta(iss.status);
        const revState = computeIssueReviewState(iss, today);
        const revMeta = getIssueReviewMeta(revState);
        const delMeta = computeIssueDeliveryState(iss, dispatches, dispatchQueue, authorities);

        return el(
          "div",
          { className: "list-item" },
          el(
            "div",
            { className: "list-item-main" },
            el(
              "div",
              { className: "row-wrap" },
              el("span", { className: "code-pill" }, iss.reference_no),
              statusBadge(stMeta),
              revState === ISSUE_REVIEW_STATE.OVERDUE || revState === ISSUE_REVIEW_STATE.DUE_TODAY
                ? statusBadge(revMeta)
                : null,
              iss.priority === "high"
                ? el("span", { className: "badge badge-danger" }, "High priority")
                : null
            ),
            el("h3", { className: "list-item-title", style: "margin-top:6px;" }, iss.title),
            el(
              "p",
              { className: "list-item-meta" },
              `${pt ? pt.full_name : "Household"}${hh ? ` (${hh.household_code})` : ""} · Level ${
                iss.escalation_level
              } · ${delMeta.label}`
            )
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => navigate(`#/issues/${iss.id}`),
            },
            "Open"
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
          el("h2", { className: "page-title", tabindex: "-1" }, "Issues & Escalations"),
          el("p", { className: "page-subtitle" }, `${issues.length} total cases`)
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: () => navigate("#/issues/new"),
          },
          icon("plus", 18),
          "Report an issue"
        )
      ),
      el(
        "div",
        { className: "search-bar" },
        icon("search", 18),
        el("input", {
          type: "search",
          className: "search-input",
          placeholder: "Search by reference (ISS-0001) or patient…",
          "aria-label": "Search issues",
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

export async function renderIssueForm({ query }) {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading issue form…"));

  const [patients, households, authorities, refNo] = await Promise.all([
    listActive("patients"),
    listActive("households"),
    getCachedAuthorities(),
    generateIssueReference(),
  ]);

  if (households.length === 0) {
    container.replaceChildren(
      emptyState("Add a household first", "Link an issue to a household or patient.", {
        label: "Add household",
        onClick: () => navigate("#/households/new"),
      })
    );
    return;
  }

  const hhById = new Map(households.map((h) => [h.id, h]));
  const ptById = new Map(patients.map((p) => [p.id, p]));
  const session = getSession();

  const initialPtId = query?.get("patient_id") || "";
  const initialPt = initialPtId ? ptById.get(initialPtId) : null;
  const initialHhId = query?.get("household_id") || initialPt?.household_id || households[0].id;

  const state = {
    household_id: initialHhId,
    patient_id: initialPtId,
    category: "assistive_device_damaged_or_lost",
    device_type: "hearing_aid",
    problem: "Broken",
    title: "",
    description: "",
    priority: "normal",
    authority_id: authorities[0]?.id || "",
    includePatientName: false,
    letterEdited: false,
    letter_text: "",
    consent_to_share: false,
    consent_by: "patient",
    review_date: addDays(localToday(), 7),
    photos: [], // { id, blob, url, width, height, size_bytes, sha256, caption }
    errors: {},
    busy: false,
  };

  const regenerateLetter = () => {
    if (state.letterEdited) return;
    const hh = hhById.get(state.household_id);
    const pt = state.patient_id ? ptById.get(state.patient_id) : null;
    const auth = authorities.find((a) => a.id === state.authority_id);
    state.letter_text = composeIssueLetter({
      referenceNo: refNo,
      category: state.category,
      deviceType: state.category.startsWith("assistive_device") ? state.device_type : "",
      problem: state.problem,
      description: state.description,
      householdCode: hh?.household_code || "",
      village: hh?.village || "",
      patientName: pt?.full_name || "",
      includePatientName: state.includePatientName,
      authorityName: auth?.name || "Concerned Authority",
      priority: state.priority,
    });
  };
  regenerateLetter();

  const formWrap = el("div", { className: "card" });

  const renderForm = () => {
    const hhPatients = patients.filter((p) => p.household_id === state.household_id);
    const isDeviceCat = state.category.startsWith("assistive_device");

    const hhSelect = el(
      "select",
      {
        id: "iss-hh",
        className: "select",
        onChange: (e) => {
          state.household_id = e.target.value;
          state.patient_id = "";
          regenerateLetter();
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
        id: "iss-pt",
        className: "select",
        onChange: (e) => {
          state.patient_id = e.target.value;
          regenerateLetter();
          renderForm();
        },
      },
      el("option", { value: "", selected: state.patient_id === "" }, "Household-wide (no specific patient)"),
      ...hhPatients.map((p) =>
        el(
          "option",
          { value: p.id, selected: state.patient_id === p.id },
          `${p.full_name} (Age ${p.age})`
        )
      )
    );

    const photoInput = el("input", {
      id: "iss-photo-input",
      type: "file",
      accept: "image/*",
      capture: "environment",
      className: "input",
      disabled: state.photos.length >= 3,
      onChange: async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const processed = await processPhotoFile(file);
          const url = URL.createObjectURL(processed.blob);
          state.photos.push({
            ...processed,
            url,
            caption: `Photo ${state.photos.length + 1} of issue ${refNo}`,
          });
          showToast("Photo compressed & EXIF metadata stripped.", "success");
          renderForm();
        } catch (err) {
          if (err.name === "QuotaExceededError") {
            showToast("Device storage is full. Please free space or sync existing items.", "error");
          } else {
            showToast(err.message || "Could not process photo.", "error");
          }
        }
      },
    });

    const letterArea = el("textarea", {
      id: "iss-letter",
      className: "textarea",
      style: "min-height:190px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.85rem;",
      value: state.letter_text,
      onInput: (e) => {
        state.letter_text = e.target.value;
        state.letterEdited = true;
      },
    });

    const saveIssue = async (submitNow) => {
      const errors = {};
      const titleVal =
        cleanText(state.title) ||
        `${DEVICES.find((d) => d.key === state.device_type)?.label || "Issue"}: ${state.problem}`;
      if (!state.household_id && !state.patient_id) {
        errors.household_id = "Select a household or patient.";
      }
      if (submitNow && !state.consent_to_share) {
        errors.consent = "Patient or guardian consent is required before submitting.";
      }
      state.errors = errors;
      if (Object.keys(errors).length > 0) {
        renderForm();
        return;
      }

      state.busy = true;
      renderForm();
      try {
        const auth = authorities.find((a) => a.id === state.authority_id);
        const nowIso = new Date().toISOString();
        const issuePayload = {
          reference_no: refNo,
          household_id: state.household_id || null,
          patient_id: state.patient_id || null,
          category: state.category,
          device_type: isDeviceCat ? state.device_type : null,
          problem: state.problem,
          title: titleVal,
          description: cleanText(state.description),
          priority: state.priority,
          status: submitNow ? "submitted" : "draft",
          escalation_level: auth?.level || 1,
          authority_id: auth?.id || null,
          letter_text: state.letter_text,
          consent_to_share: Boolean(state.consent_to_share),
          consent_by: state.consent_to_share ? state.consent_by : null,
          consent_at: state.consent_to_share ? nowIso : null,
          review_date: state.review_date,
          submitted_at: submitNow ? nowIso : null,
          resolved_at: null,
          resolution_note: "",
          patient_confirmed_resolved: false,
        };

        const dispatchSpec = submitNow && auth ? { authority_id: auth.id, kind: "initial" } : null;
        const created = await createIssueWithEvent(
          issuePayload,
          {
            type: submitNow ? "submitted" : "created",
            from_status: null,
            to_status: issuePayload.status,
            note: submitNow ? `Queued for ${auth?.name || "authority"}` : "Saved as draft",
          },
          dispatchSpec
        );

        for (const ph of state.photos) {
          await addAttachmentWithBlob(
            {
              issue_id: created.id,
              kind: "evidence",
              mime: "image/jpeg",
              size_bytes: ph.size_bytes,
              sha256: ph.sha256,
              width: ph.width,
              height: ph.height,
              caption: ph.caption,
            },
            ph.blob,
            "Evidence photo attached"
          );
          URL.revokeObjectURL(ph.url);
        }

        showToast(
          submitNow
            ? "Issue submitted. Queued to send when online."
            : "Issue saved as draft.",
          "success"
        );
        navigate(`#/issues/${created.id}`);
      } catch (err) {
        state.busy = false;
        if (err.name === "QuotaExceededError") {
          showToast("Storage full! Draft could not be saved.", "error");
        } else {
          showToast(err.message || "Could not save issue.", "error");
        }
        renderForm();
      }
    };

    const form = el(
      "form",
      { className: "form-stack", noValidate: true, onSubmit: (e) => e.preventDefault() },
      el("div", { className: "row-wrap" }, el("span", { className: "form-label" }, "Reference:"), el("span", { className: "code-pill" }, refNo)),
      formField({ id: "iss-hh", label: "1. Household", input: hhSelect, required: true, error: state.errors.household_id }),
      formField({ id: "iss-pt", label: "2. Patient", input: ptSelect }),

      el(
        "div",
        { className: "form-field" },
        el("span", { className: "form-label" }, "3. Category"),
        el(
          "div",
          { className: "chip-group" },
          ...CATEGORIES.map((c) =>
            el(
              "button",
              {
                type: "button",
                className: `chip${state.category === c.key ? " is-selected" : ""}`,
                onClick: () => {
                  state.category = c.key;
                  regenerateLetter();
                  renderForm();
                },
              },
              c.label
            )
          )
        )
      ),

      isDeviceCat
        ? el(
            "div",
            { className: "form-field" },
            el("span", { className: "form-label" }, "4. Assistive device"),
            el(
              "div",
              { className: "chip-group" },
              ...DEVICES.map((d) =>
                el(
                  "button",
                  {
                    type: "button",
                    className: `chip${state.device_type === d.key ? " is-selected" : ""}`,
                    onClick: () => {
                      state.device_type = d.key;
                      regenerateLetter();
                      renderForm();
                    },
                  },
                  d.label
                )
              )
            )
          )
        : null,

      el(
        "div",
        { className: "form-field" },
        el("span", { className: "form-label" }, "5. Problem"),
        el(
          "div",
          { className: "chip-group" },
          ...PROBLEMS.map((prob) =>
            el(
              "button",
              {
                type: "button",
                className: `chip${state.problem === prob ? " is-selected" : ""}`,
                onClick: () => {
                  state.problem = prob;
                  regenerateLetter();
                  renderForm();
                },
              },
              prob
            )
          )
        )
      ),

      formField({
        id: "iss-title",
        label: "Short title (optional — auto-filled if blank)",
        input: el("input", {
          id: "iss-title",
          type: "text",
          className: "input",
          value: state.title,
          placeholder: "e.g., Hearing aid ear-hook broken",
          onInput: (e) => {
            state.title = e.target.value;
          },
        }),
      }),

      formField({
        id: "iss-desc",
        label: "Details (optional)",
        input: el("textarea", {
          id: "iss-desc",
          className: "textarea",
          value: state.description,
          placeholder: "Describe what happened or what support is needed",
          onInput: (e) => {
            state.description = e.target.value;
            regenerateLetter();
          },
        }),
      }),

      el(
        "div",
        { className: "form-field" },
        el("label", { className: "form-label", htmlFor: "iss-photo-input" }, `Photos (${state.photos.length}/3)`),
        el(
          "div",
          { className: "alert-box alert-warning" },
          icon("info", 18),
          el("span", {}, "Photograph the device only. Avoid faces and anything identifying.")
        ),
        photoInput,
        state.photos.length > 0
          ? el(
              "div",
              { className: "row-wrap", style: "margin-top:8px;" },
              ...state.photos.map((ph, idx) =>
                el(
                  "div",
                  { className: "photo-thumb-card" },
                  el("img", { src: ph.url, alt: ph.caption, className: "photo-thumb" }),
                  el(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-danger btn-sm",
                      onClick: () => {
                        URL.revokeObjectURL(ph.url);
                        state.photos.splice(idx, 1);
                        renderForm();
                      },
                    },
                    "Remove"
                  )
                )
              )
            )
          : null
      ),

      el(
        "div",
        { className: "row-wrap" },
        formField({
          id: "iss-priority",
          label: "Priority",
          input: el(
            "select",
            {
              id: "iss-priority",
              className: "select",
              onChange: (e) => {
                state.priority = e.target.value;
                regenerateLetter();
                renderForm();
              },
            },
            el("option", { value: "normal", selected: state.priority === "normal" }, "Normal"),
            el("option", { value: "high", selected: state.priority === "high" }, "High")
          ),
        }),
        formField({
          id: "iss-auth",
          label: "Send to authority",
          input: el(
            "select",
            {
              id: "iss-auth",
              className: "select",
              onChange: (e) => {
                state.authority_id = e.target.value;
                regenerateLetter();
                renderForm();
              },
            },
            ...authorities.map((a) =>
              el(
                "option",
                { value: a.id, selected: state.authority_id === a.id },
                `Level ${a.level}: ${a.name}`
              )
            )
          ),
        }),
        formField({
          id: "iss-review",
          label: "Review by date",
          input: el("input", {
            id: "iss-review",
            type: "date",
            className: "input",
            value: state.review_date,
            onInput: (e) => {
              state.review_date = e.target.value;
            },
          }),
        })
      ),

      el(
        "div",
        { className: "card stack", style: "background:var(--color-surface-alt);" },
        el(
          "div",
          { className: "page-header", style: "margin-bottom:0;" },
          el("h3", { className: "section-title" }, "Complaint letter (what you see is what is sent)"),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => {
                state.letterEdited = false;
                regenerateLetter();
                renderForm();
              },
            },
            "Reset to auto-written letter"
          )
        ),
        el(
          "label",
          { className: "row-wrap", style: "cursor:pointer;" },
          el("input", {
            id: "iss-include-name",
            type: "checkbox",
            checked: state.includePatientName,
            onChange: (e) => {
              state.includePatientName = e.target.checked;
              state.letterEdited = false;
              regenerateLetter();
              renderForm();
            },
          }),
          el("span", {}, "Include patient name in letter (off by default for privacy)")
        ),
        letterArea
      ),

      el(
        "div",
        { className: "card stack" },
        el(
          "label",
          { className: "row-wrap", style: "cursor:pointer;font-weight:600;" },
          el("input", {
            id: "iss-consent",
            type: "checkbox",
            checked: state.consent_to_share,
            onChange: (e) => {
              state.consent_to_share = e.target.checked;
              renderForm();
            },
          }),
          el("span", {}, "The patient (or guardian) agreed to share this information with the authority")
        ),
        state.consent_to_share
          ? formField({
              id: "iss-consent-by",
              label: "Consent given by",
              input: el(
                "select",
                {
                  id: "iss-consent-by",
                  className: "select",
                  onChange: (e) => {
                    state.consent_by = e.target.value;
                  },
                },
                el("option", { value: "patient", selected: state.consent_by === "patient" }, "Patient"),
                el("option", { value: "guardian", selected: state.consent_by === "guardian" }, "Guardian")
              ),
            })
          : null,
        state.errors.consent ? el("p", { className: "field-error", role: "alert" }, state.errors.consent) : null,
        el(
          "p",
          { className: "field-hint" },
          "Notice: SAHAAYA is a prototype coordination tool, not a medical-advice or emergency service."
        )
      ),

      el(
        "div",
        { className: "row-wrap" },
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            disabled: state.busy,
            onClick: () => saveIssue(false),
          },
          "Save as draft"
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            disabled: state.busy || !state.consent_to_share,
            onClick: () => saveIssue(true),
          },
          "Submit & queue dispatch"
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
            { type: "button", className: "btn btn-secondary btn-sm", onClick: () => navigate("#/issues") },
            icon("back", 16),
            "Back"
          ),
          el("h2", { className: "page-title", tabindex: "-1" }, "Report an issue")
        )
      ),
      formWrap
    )
  );
}

export async function renderIssueDetail({ params }) {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading issue details…"));

  const issue = await getActive("issues", params.id);
  if (!issue) {
    container.replaceChildren(
      emptyState("Issue not found", "It may have been removed.", {
        label: "Back to issues",
        onClick: () => navigate("#/issues"),
      })
    );
    return;
  }

  const [patient, household, events, attachments, dispatches, dispatchQueue, authorities] =
    await Promise.all([
      issue.patient_id ? getActive("patients", issue.patient_id) : Promise.resolve(null),
      issue.household_id ? getActive("households", issue.household_id) : Promise.resolve(null),
      listByIndex("issue_events", "issue_id", issue.id),
      listByIndex("attachments", "issue_id", issue.id),
      listByIndex("dispatches", "issue_id", issue.id),
      getAll("dispatch_queue"),
      getCachedAuthorities(),
    ]);

  const objectUrls = [];
  const photoCards = [];
  for (const att of attachments) {
    let blobRow = await get("blobs", att.id);
    if (!blobRow?.blob) {
      try {
        const fetched = await fetchAttachmentBlob(att.id);
        await put("blobs", { id: att.id, blob: fetched });
        blobRow = { id: att.id, blob: fetched };
      } catch (_) {}
    }
    if (blobRow?.blob) {
      const url = URL.createObjectURL(blobRow.blob);
      objectUrls.push(url);
      photoCards.push(
        el(
          "div",
          { className: "photo-thumb-card" },
          el("img", { src: url, alt: att.caption || `Photo for ${issue.reference_no}`, className: "photo-thumb" }),
          el("span", { className: "field-hint" }, `${att.kind}: ${att.caption || "Photo"}`)
        )
      );
    }
  }

  const stMeta = getIssueStatusMeta(issue.status);
  const revState = computeIssueReviewState(issue);
  const revMeta = getIssueReviewMeta(revState);
  const delMeta = computeIssueDeliveryState(issue, dispatches, dispatchQueue, authorities);
  const nextLevelAuth = authorities.find((a) => a.level === issue.escalation_level + 1);

  const timeline = [
    ...events.map((e) => ({
      ts: e.created_at,
      title: `${e.type.replace(/_/g, " ")}${e.to_status ? ` → ${e.to_status}` : ""}`,
      note: e.note,
    })),
    ...dispatches.map((d) => {
      const auth = authorities.find((a) => a.id === d.authority_id);
      return {
        ts: d.updated_at || d.created_at,
        title: `Email dispatch (${d.kind}): ${d.state}`,
        note: `${auth ? auth.name : "Authority"}${d.error_code ? ` · ${d.error_code}` : ""}`,
      };
    }),
  ].sort((a, b) => (b.ts || "").localeCompare(a.ts || ""));

  const handleEscalate = async () => {
    if (!nextLevelAuth) {
      showToast("Already at highest authority level (Level 4).", "info");
      return;
    }
    const sinceStr = formatDisplayDate((issue.submitted_at || issue.created_at || "").slice(0, 10));
    const ok = await confirmDialog({
      title: `Escalate to Level ${nextLevelAuth.level}?`,
      message: `Escalate ${issue.reference_no} to ${nextLevelAuth.name}? Note: "No response since ${sinceStr}"`,
      confirmLabel: "Escalate now",
    });
    if (!ok) return;
    await updateIssueWithEvent(
      issue.id,
      {
        escalation_level: nextLevelAuth.level,
        authority_id: nextLevelAuth.id,
        review_date: addDays(localToday(), 5),
      },
      {
        type: "escalated",
        from_status: issue.status,
        to_status: issue.status,
        note: `No response since ${sinceStr}; escalated to ${nextLevelAuth.name}`,
      },
      { authority_id: nextLevelAuth.id, kind: "escalation" }
    );
    showToast(`Escalated to Level ${nextLevelAuth.level}.`, "success");
    renderIssueDetail({ params });
  };

  let respStatus = "acknowledged";
  let respNote = "";
  const respCard = el(
    "section",
    { className: "card stack no-print" },
    el("h3", { className: "section-title" }, "Record authority response"),
    el("p", { className: "field-hint" }, "Authorities reply directly to your email. Log their response here (inbound email parsing is not automatic)."),
    el(
      "div",
      { className: "chip-group" },
      ...[
        { k: "acknowledged", l: "Acknowledged" },
        { k: "in_progress", l: "In progress" },
        { k: "rejected", l: "Rejected" },
        { k: "resolved", l: "Resolved" },
      ]
        .filter((o) => canTransitionIssue(issue.status, o.k))
        .map((o) =>
          el(
            "button",
            {
              type: "button",
              className: `chip${respStatus === o.k ? " is-selected" : ""}`,
              onClick: (e) => {
                respStatus = o.k;
                for (const sib of e.currentTarget.parentElement.children) sib.classList.remove("is-selected");
                e.currentTarget.classList.add("is-selected");
              },
            },
            o.l
          )
        )
    ),
    el("input", {
      type: "text",
      className: "input",
      placeholder: "Response note from authority…",
      onInput: (e) => {
        respNote = e.target.value;
      },
    }),
    el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary",
        onClick: async () => {
          if (!canTransitionIssue(issue.status, respStatus)) {
            showToast(`Cannot move from ${issue.status} to ${respStatus}.`, "warning");
            return;
          }
          await updateIssueWithEvent(
            issue.id,
            { status: respStatus },
            {
              type: "authority_response",
              from_status: issue.status,
              to_status: respStatus,
              note: cleanText(respNote) || `Authority marked ${respStatus}`,
            }
          );
          showToast("Authority response recorded.", "success");
          renderIssueDetail({ params });
        },
      },
      "Save response"
    )
  );

  let resNote = issue.resolution_note || "";
  let patConfirmed = false;
  const resolveCard =
    issue.status !== "resolved" && issue.status !== "withdrawn" && issue.status !== "draft"
      ? el(
          "section",
          { className: "card stack no-print" },
          el("h3", { className: "section-title" }, "Mark resolved"),
          el("textarea", {
            id: "iss-res-note",
            className: "textarea",
            placeholder: "Resolution note (required)…",
            value: resNote,
            onInput: (e) => {
              resNote = e.target.value;
            },
          }),
          el(
            "label",
            { className: "row-wrap", style: "cursor:pointer;" },
            el("input", {
              id: "iss-pat-confirmed",
              type: "checkbox",
              onChange: (e) => {
                patConfirmed = e.target.checked;
              },
            }),
            el("span", {}, "Patient confirmed the problem is solved")
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-primary",
              onClick: async () => {
                if (!cleanText(resNote)) {
                  showToast("Please enter a resolution note.", "warning");
                  return;
                }
                if (!patConfirmed) {
                  const ok = await confirmDialog({
                    title: "Patient confirmation unchecked",
                    message: "Mark resolved without patient confirmation?",
                    confirmLabel: "Mark resolved",
                  });
                  if (!ok) return;
                }
                await updateIssueWithEvent(
                  issue.id,
                  {
                    status: "resolved",
                    resolved_at: new Date().toISOString(),
                    resolution_note: cleanText(resNote),
                    patient_confirmed_resolved: patConfirmed,
                  },
                  {
                    type: "resolved",
                    from_status: issue.status,
                    to_status: "resolved",
                    note: cleanText(resNote),
                  }
                );
                showToast("Issue marked resolved.", "success");
                if (issue.patient_id) {
                  const fu = await confirmDialog({
                    title: "Schedule a follow-up?",
                    message: "Would you like to schedule a follow-up visit for this patient?",
                    confirmLabel: "Schedule follow-up",
                  });
                  if (fu) {
                    navigate(`#/followups/new?patient_id=${issue.patient_id}`);
                    return;
                  }
                }
                renderIssueDetail({ params });
              },
            },
            icon("check", 16),
            "Mark resolved"
          )
        )
      : null;

  container.replaceChildren(
    el(
      "div",
      { className: "stack" },
      el(
        "div",
        { className: "page-header no-print" },
        el(
          "div",
          { className: "row-wrap" },
          el(
            "button",
            { type: "button", className: "btn btn-secondary btn-sm", onClick: () => navigate("#/issues") },
            icon("back", 16),
            "Back"
          ),
          el("span", { className: "code-pill" }, issue.reference_no),
          el("h2", { className: "page-title", tabindex: "-1" }, issue.title)
        ),
        el(
          "div",
          { className: "row-wrap" },
          issue.status === "draft" && issue.consent_to_share
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn btn-primary btn-sm",
                  onClick: async () => {
                    const authId = issue.authority_id || authorities[0]?.id;
                    await updateIssueWithEvent(
                      issue.id,
                      { status: "submitted", submitted_at: new Date().toISOString() },
                      { type: "submitted", from_status: "draft", to_status: "submitted", note: "Submitted from detail view" },
                      authId ? { authority_id: authId, kind: "initial" } : null
                    );
                    showToast("Issue submitted.", "success");
                    renderIssueDetail({ params });
                  },
                },
                "Submit now"
              )
            : null,
          nextLevelAuth && ["submitted", "acknowledged", "in_progress"].includes(issue.status)
            ? el(
                "button",
                { type: "button", className: "btn btn-accent btn-sm", onClick: handleEscalate },
                `Escalate to Level ${nextLevelAuth.level}`
              )
            : null,
          issue.status === "resolved"
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary btn-sm",
                  onClick: async () => {
                    const ok = await confirmDialog({
                      title: "Reopen issue?",
                      message: "Move this issue back to In progress for further follow-up?",
                      confirmLabel: "Reopen",
                    });
                    if (!ok) return;
                    await updateIssueWithEvent(
                      issue.id,
                      { status: "in_progress", reopen_note: "Reopened by health worker" },
                      { type: "reopened", from_status: "resolved", to_status: "in_progress", note: "Reopened by health worker" }
                    );
                    renderIssueDetail({ params });
                  },
                },
                "Reopen"
              )
            : null,
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => window.print(),
            },
            "Print / Save PDF"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(issue.letter_text || "");
                  showToast("Letter text copied.", "success");
                } catch (_) {
                  showToast("Copy unavailable.", "warning");
                }
              },
            },
            "Copy letter"
          )
        )
      ),

      el(
        "div",
        { className: "card stack" },
        el(
          "div",
          { className: "row-wrap", "aria-live": "polite" },
          statusBadge(stMeta),
          statusBadge(revMeta),
          statusBadge(delMeta)
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Patient: ${patient ? patient.full_name : "Household-wide"} · Household: ${
            household ? `${household.household_code} (${household.village})` : "N/A"
          } · Escalation Level: ${issue.escalation_level}`
        ),
        issue.description ? el("p", {}, issue.description) : null,
        el("h3", { className: "section-title" }, "Letter"),
        el("pre", { className: "letter-preview" }, issue.letter_text || "No letter text"),
        photoCards.length > 0
          ? el("div", {}, el("h3", { className: "section-title" }, "Photos"), el("div", { className: "row-wrap" }, ...photoCards))
          : null
      ),

      issue.status !== "resolved" && issue.status !== "withdrawn" && issue.status !== "draft" ? respCard : null,
      resolveCard,

      el(
        "section",
        { className: "card stack" },
        el("h3", { className: "section-title" }, "Case timeline"),
        el(
          "div",
          { className: "list-stack" },
          ...timeline.map((t) =>
            el(
              "div",
              { className: "list-item" },
              el(
                "div",
                { className: "list-item-main" },
                el("h4", { className: "list-item-title" }, t.title),
                el("p", { className: "list-item-meta" }, `${(t.ts || "").slice(0, 16).replace("T", " ")} · ${t.note || ""}`)
              )
            )
          )
        )
      )
    )
  );

  return () => {
    for (const u of objectUrls) URL.revokeObjectURL(u);
  };
}
