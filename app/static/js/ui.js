import { el } from "./utils.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  dashboard: [
    "M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z",
  ],
  households: [
    "M12 3L2 12h3v8h6v-6h2v6h6v-8h3L12 3z",
  ],
  patients: [
    "M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z",
  ],
  visits: [
    "M19 3h-1V1h-2v2H8V1H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H5V9h14v10zm-2-8H7v2h10v-2zm-4 4H7v2h6v-2z",
  ],
  followups: [
    "M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm1 11h-5v-2h3V6h2v7z",
  ],
  alert: [
    "M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z",
  ],
  clock: [
    "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 11H8v-2h3V6h2v7z",
  ],
  check: [
    "M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z",
  ],
  calendar: [
    "M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V9h14v11z",
  ],
  plus: [
    "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z",
  ],
  phone: [
    "M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.24c1.12.37 2.33.57 3.6.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.6 21 3 13.4 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.27.2 2.48.57 3.6a1 1 0 0 1-.25 1L6.6 10.8z",
  ],
  search: [
    "M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 5 1.5-1.5-5-5zm-6 0C7 14 5 12 5 9.5S7 5 9.5 5 14 7 14 9.5 12 14 9.5 14z",
  ],
  back: [
    "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z",
  ],
  edit: [
    "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z",
  ],
  trash: [
    "M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z",
  ],
  info: [
    "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z",
  ],
};

/**
 * Create an accessible inline SVG icon using createElementNS.
 * @param {string} name
 * @param {number} [size=18]
 * @param {string} [className="icon"]
 * @returns {SVGSVGElement}
 */
export function icon(name, size = 18, className = "icon") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", className);
  svg.setAttribute("fill", "currentColor");

  const paths = ICON_PATHS[name] || ICON_PATHS.info;
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

/**
 * Show a non-blocking toast notification.
 * @param {string} message
 * @param {"info"|"success"|"warning"|"error"} [type="info"]
 */
export function showToast(message, type = "info") {
  const region = document.getElementById("toast-region");
  if (!region) return;

  const iconName =
    type === "success"
      ? "check"
      : type === "warning" || type === "error"
      ? "alert"
      : "info";

  const toast = el(
    "div",
    { className: `toast toast-${type}`, role: "status" },
    icon(iconName, 18),
    el("span", { className: "toast-text" }, message)
  );
  region.appendChild(toast);

  setTimeout(() => {
    toast.classList.add("toast-hide");
    setTimeout(() => toast.remove(), 220);
  }, 3400);
}

/**
 * Render a loading state card.
 * @param {string} [label="Loading local records…"]
 */
export function loadingState(label = "Loading local records…") {
  return el(
    "div",
    { className: "state-card", role: "status", "aria-live": "polite" },
    el("div", { className: "spinner", "aria-hidden": "true" }),
    el("p", { className: "state-text" }, label)
  );
}

/**
 * Render an empty state card with optional action button.
 * @param {string} title
 * @param {string} subtitle
 * @param {{label: string, onClick: () => void}} [action]
 */
export function emptyState(title, subtitle, action = null) {
  return el(
    "div",
    { className: "state-card empty-state" },
    icon("info", 28, "icon empty-icon"),
    el("h3", { className: "empty-title" }, title),
    el("p", { className: "state-text" }, subtitle),
    action
      ? el(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            onClick: action.onClick,
          },
          icon("plus", 18),
          action.label
        )
      : null
  );
}

/**
 * Render a status badge with icon + text (never color alone).
 * @param {{label: string, badgeClass: string, icon: string}} meta
 */
export function statusBadge(meta) {
  return el(
    "span",
    { className: `badge ${meta.badgeClass}` },
    icon(meta.icon, 14),
    el("span", {}, meta.label)
  );
}

/**
 * Render a labelled form field with inline error container.
 * @param {{
 *   id: string,
 *   label: string,
 *   input: HTMLElement,
 *   required?: boolean,
 *   hint?: string,
 *   error?: string|null
 * }} opts
 */
export function formField({ id, label, input, required = false, hint = "", error = null }) {
  return el(
    "div",
    { className: `form-field${error ? " has-error" : ""}` },
    el(
      "label",
      { className: "form-label", htmlFor: id },
      label,
      required ? el("span", { className: "req-mark", "aria-hidden": "true" }, " *") : null
    ),
    input,
    hint ? el("p", { className: "field-hint" }, hint) : null,
    error ? el("p", { className: "field-error", role: "alert" }, error) : null
  );
}

/**
 * Show an accessible confirmation dialog using a lightweight modal overlay.
 * Resolves to true (confirm) or false (cancel).
 * @param {{title: string, message: string, confirmLabel?: string, danger?: boolean}} opts
 * @returns {Promise<boolean>}
 */
export function confirmDialog({
  title,
  message,
  confirmLabel = "Confirm",
  danger = false,
}) {
  return new Promise((resolve) => {
    const overlay = el("div", {
      className: "modal-overlay",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "modal-title",
    });

    const cleanup = (result) => {
      overlay.remove();
      resolve(result);
    };

    const cancelBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary",
        onClick: () => cleanup(false),
      },
      "Cancel"
    );

    const confirmBtn = el(
      "button",
      {
        type: "button",
        className: `btn ${danger ? "btn-danger" : "btn-primary"}`,
        onClick: () => cleanup(true),
      },
      confirmLabel
    );

    overlay.appendChild(
      el(
        "div",
        { className: "modal-card" },
        el("h2", { id: "modal-title", className: "modal-title" }, title),
        el("p", { className: "modal-message" }, message),
        el("div", { className: "modal-actions" }, cancelBtn, confirmBtn)
      )
    );

    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") cleanup(false);
    });

    document.body.appendChild(overlay);
    confirmBtn.focus();
  });
}
