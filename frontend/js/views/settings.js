import {
  getSession,
  logoutSession,
  maskEmail,
  seedDemoData,
} from "../api.js";
import { clearCurrentUserDB } from "../db.js";
import { navigate } from "../router.js";
import { getOutboxCount, listActive } from "../repo.js";
import {
  getFailedOutboxItems,
  getSyncState,
  retryFailedOutbox,
  syncNow,
} from "../sync.js";
import { confirmDialog, icon, loadingState, showToast } from "../ui.js";
import { el } from "../utils.js";

const PREF_TEXT_SIZE = "sahaaya_text_size";
const PREF_CONTRAST = "sahaaya_high_contrast";

export function applyAccessibilityPrefs() {
  const size = localStorage.getItem(PREF_TEXT_SIZE) || "100";
  const hc = localStorage.getItem(PREF_CONTRAST) === "1";
  document.documentElement.style.fontSize = `${size}%`;
  document.body.classList.toggle("high-contrast", hc);
}

export async function renderSettings() {
  const container = document.getElementById("main-content");
  container.replaceChildren(loadingState("Loading settings…"));

  const session = getSession();
  const [failedItems, outboxCount, households] = await Promise.all([
    getFailedOutboxItems(),
    getOutboxCount(),
    listActive("households"),
  ]);
  const syncState = getSyncState();

  let storageText = "Unavailable";
  let persistedText = "Unknown";
  if (navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      const usedKb = Math.round((est.usage || 0) / 1024);
      const quotaMb = Math.round((est.quota || 0) / (1024 * 1024));
      storageText = `${usedKb} KB used of ~${quotaMb} MB`;
    } catch (_) {}
  }
  if (navigator.storage?.persisted) {
    try {
      const isPersisted = await navigator.storage.persisted();
      persistedText = isPersisted ? "Persistent" : "Best-effort";
    } catch (_) {}
  }

  const currentSize = localStorage.getItem(PREF_TEXT_SIZE) || "100";
  const currentContrast = localStorage.getItem(PREF_CONTRAST) === "1";

  const handleLogout = async () => {
    const pending = await getOutboxCount();
    if (pending > 0) {
      const syncFirst = await confirmDialog({
        title: "Unsynced changes pending",
        message: `You have ${pending} pending change(s). Sync before signing out?`,
        confirmLabel: "Sync now & Sign out",
      });
      if (syncFirst) {
        await syncNow({ manual: true });
      }
      const remaining = await getOutboxCount();
      if (remaining > 0) {
        const force = await confirmDialog({
          title: "Sign out with pending items?",
          message: `${remaining} change(s) remain local to this account until you sign back in.`,
          confirmLabel: "Sign out",
          danger: true,
        });
        if (!force) return;
      }
    }
    await logoutSession();
    showToast("Signed out.", "info");
    navigate("#/login");
  };

  const handleClearLocal = async () => {
    const pending = await getOutboxCount();
    if (pending > 0) {
      const goReports = await confirmDialog({
        title: "Unsynced changes exist!",
        message: `${pending} item(s) have NOT synced yet. Export your data from Reports before clearing, or cancel to keep them.`,
        confirmLabel: "Go to Reports (Export CSV)",
      });
      if (goReports) {
        navigate("#/reports");
      }
      return;
    }
    const ok = await confirmDialog({
      title: "Clear local browser data?",
      message: "This removes locally cached records for your account on this browser. Synced server data is unaffected.",
      confirmLabel: "Clear local data",
      danger: true,
    });
    if (!ok) return;
    await clearCurrentUserDB();
    showToast("Local data cleared.", "success");
    navigate("#/dashboard");
  };

  container.replaceChildren(
    el(
      "div",
      { className: "stack" },
      el(
        "div",
        { className: "page-header" },
        el("h2", { className: "page-title", tabindex: "-1" }, "Settings & Sync"),
        el(
          "button",
          { type: "button", className: "btn btn-secondary btn-sm", onClick: () => navigate("#/privacy") },
          "Privacy & Disclaimers"
        )
      ),

      el(
        "section",
        { className: "card stack" },
        el("h3", { className: "section-title" }, "Account & Sync"),
        el(
          "p",
          { className: "list-item-meta" },
          `Signed in as: ${session ? `${maskEmail(session.email)} (${session.role || "user"})` : "Not signed in"}`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Status: ${syncState.mode} · Pending queue: ${outboxCount}${
            syncState.lastSyncedAt ? ` · Last synced: ${new Date(syncState.lastSyncedAt).toLocaleTimeString()}` : ""
          }`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Device storage: ${storageText} (${persistedText})`
        ),
        el(
          "div",
          { className: "row-wrap" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-primary",
              onClick: async () => {
                await syncNow({ manual: true });
                renderSettings();
              },
            },
            "Sync now"
          ),
          households.length === 0 && session && session.token !== "local-offline-token"
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary",
                  onClick: async () => {
                    try {
                      await seedDemoData();
                      await syncNow({ manual: true });
                      showToast("Demonstration data loaded.", "success");
                      navigate("#/dashboard");
                    } catch (err) {
                      showToast(err.message || "Could not load demo data.", "error");
                    }
                  },
                },
                "Load demo data"
              )
            : null,
          el(
            "button",
            { type: "button", className: "btn btn-secondary", onClick: handleClearLocal },
            "Clear local data"
          ),
          session
            ? el(
                "button",
                { type: "button", className: "btn btn-danger", onClick: handleLogout },
                "Sign out"
              )
            : null
        )
      ),

      el(
        "section",
        { className: "card stack" },
        el("h3", { className: "section-title" }, "Accessibility Preferences"),
        el(
          "div",
          { className: "row-wrap" },
          el("span", { className: "form-label" }, "Text size:"),
          ...["100", "125", "150"].map((sz) =>
            el(
              "button",
              {
                type: "button",
                className: `chip${currentSize === sz ? " is-selected" : ""}`,
                onClick: () => {
                  localStorage.setItem(PREF_TEXT_SIZE, sz);
                  applyAccessibilityPrefs();
                  renderSettings();
                },
              },
              `${sz}%`
            )
          )
        ),
        el(
          "label",
          { className: "row-wrap", style: "cursor:pointer;" },
          el("input", {
            type: "checkbox",
            checked: currentContrast,
            onChange: (e) => {
              localStorage.setItem(PREF_CONTRAST, e.target.checked ? "1" : "0");
              applyAccessibilityPrefs();
            },
          }),
          el("span", {}, "High-contrast mode")
        )
      ),

      el(
        "section",
        { className: "card stack", id: "sync-issues-panel" },
        el(
          "div",
          { className: "page-header" },
          el("h3", { className: "section-title" }, `Sync issues (${failedItems.length})`),
          failedItems.length > 0
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn btn-primary btn-sm",
                  onClick: async () => {
                    await retryFailedOutbox();
                    renderSettings();
                  },
                },
                "Retry all"
              )
            : null
        ),
        failedItems.length === 0
          ? el("p", { className: "state-text" }, "No failed sync items.")
          : el(
              "div",
              { className: "list-stack" },
              ...failedItems.map((item) =>
                el(
                  "div",
                  { className: "list-item" },
                  el(
                    "div",
                    { className: "list-item-main" },
                    el("h4", { className: "list-item-title" }, `${item.entity} · ${item.operation}`),
                    el("p", { className: "list-item-meta" }, `Reason: ${item.last_error || "Error"}`)
                  ),
                  el(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-secondary btn-sm",
                      onClick: async () => {
                        await retryFailedOutbox();
                        renderSettings();
                      },
                    },
                    "Retry"
                  )
                )
              )
            )
      )
    )
  );
}
