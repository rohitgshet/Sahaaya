import { navigate } from "../router.js";
import { el } from "../utils.js";

export async function renderPrivacy() {
  const container = document.getElementById("main-content");
  container.replaceChildren(
    el(
      "div",
      { className: "stack" },
      el(
        "div",
        { className: "page-header" },
        el("h2", { className: "page-title", tabindex: "-1" }, "Privacy & Security"),
        el(
          "button",
          { type: "button", className: "btn btn-secondary btn-sm", onClick: () => navigate("#/settings") },
          "Settings & Sync"
        )
      ),
      el(
        "div",
        { className: "alert-box alert-warning" },
        el(
          "span",
          {},
          "Prototype Notice: SAHAAYA is a demonstration coordination tool. It does not provide medical advice and is not an emergency service."
        )
      ),
      el(
        "section",
        { className: "card stack" },
        el("h3", { className: "section-title" }, "What is stored and where"),
        el(
          "ul",
          { className: "privacy-list" },
          el("li", {}, "Account data: Your email, name, and role are stored in the backend database (hashed passwords)."),
          el("li", {}, "Field & Issue data: Households, patients, visits, follow-ups, referrals, education, issues, and compressed photos are stored locally in user-scoped IndexedDB and synced to the backend."),
          el("li", {}, "No trackers or third-party analytics: SAHAAYA makes zero third-party network calls from the browser.")
        )
      ),
      el(
        "section",
        { className: "card stack" },
        el("h3", { className: "section-title" }, "What leaves the system"),
        el(
          "ul",
          { className: "privacy-list" },
          el("li", {}, "Issue complaint letters and JPEG photos are emailed ONLY after explicit patient/guardian consent, ONLY to allowlisted fictional/configured authorities."),
          el("li", {}, "By default, auto-written complaint letters withhold the patient's name and use the household ID and village."),
          el("li", {}, "Photos are decoded and re-encoded via canvas before storage to strip EXIF metadata including GPS location.")
        )
      ),
      el(
        "section",
        { className: "card stack" },
        el("h3", { className: "section-title" }, "Current prototype limitations & production needs"),
        el(
          "ul",
          { className: "privacy-list" },
          el("li", {}, "SMTP email is not end-to-end encrypted and only confirms hand-off to the mail server."),
          el("li", {}, "Browser IndexedDB is unencrypted at rest on the device; JWT bearer tokens are stored in localStorage (XSS mitigated by strict CSP and escaped DOM rendering)."),
          el("li", {}, "A production deployment would require device encryption at rest, a secure authority API instead of email, immutable audit logs, retention policies, formal consent records, and MFA.")
        )
      )
    )
  );
}
