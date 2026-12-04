import {
  getSession,
  logoutSession,
  maskEmail,
  seedDemoData,
} from "../api.js";
import { navigate } from "../router.js";
import { getOutboxCount, listActive } from "../repo.js";
import {
  getFailedOutboxItems,
  getSyncState,
  retryFailedOutbox,
  syncNow,
} from "../sync.js";
import { confirmDialog, emptyState, icon, loadingState, showToast } from "../ui.js";
import { el } from "../utils.js";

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

  const handleLogout = async () => {
    const pending = await getOutboxCount();
    if (pending > 0) {
      const syncFirst = await confirmDialog({
        title: "Unsynced changes pending",
        message: `You have ${pending} pending change(s) not yet synced. Would you like to sync before signing out?`,
        confirmLabel: "Sync now & Sign out",
      });
      if (syncFirst) {
        await syncNow({ manual: true });
        const remaining = await getOutboxCount();
        if (remaining > 0) {
          const force = await confirmDialog({
            title: "Sync incomplete",
            message: `${remaining} change(s) are still pending. Signing out will keep them in this user's local storage until you sign back in.`,
            confirmLabel: "Sign out anyway",
            danger: true,
          });
          if (!force) return;
        }
      } else {
        const confirmOut = await confirmDialog({
          title: "Sign out without syncing?",
          message:
            "Your unsynced changes will stay stored locally for this account until you sign in again.",
          confirmLabel: "Sign out",
          danger: true,
        });
        if (!confirmOut) return;
      }
    }

    await logoutSession();
    showToast("Signed out.", "info");
    navigate("#/login");
  };

  const syncIssuesSection = el(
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
                el(
                  "h4",
                  { className: "list-item-title" },
                  `${item.entity} · ${item.operation}`
                ),
                el(
                  "p",
                  { className: "list-item-meta" },
                  `Reason: ${item.last_error || "Unknown error"} · Attempts: ${item.attempts || 0}`
                )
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
  );

  const privacySection = el(
    "section",
    { className: "card stack", id: "privacy-section" },
    el("h3", { className: "section-title" }, "Privacy & Security"),
    el(
      "ul",
      { className: "privacy-list" },
      el(
        "li",
        {},
        "Your email address is stored in the backend users table for passwordless 6-digit code sign-in."
      ),
      el(
        "li",
        {},
        "The SMTP provider sees your email address and the 6-digit login code. Patient or household data is never sent by email."
      ),
      el(
        "li",
        {},
        "Local IndexedDB storage in the browser is unencrypted at rest on the device, scoped per signed-in user."
      ),
      el(
        "li",
        {},
        "Sessions use bearer tokens stored in localStorage; XSS risk is mitigated by strict CSP (default-src 'self') and escaped DOM rendering."
      ),
      el(
        "li",
        {},
        "Production deployment would additionally require device-level encryption, MFA/device binding, audit logs, and patient consent records."
      )
    )
  );

  container.replaceChildren(
    el(
      "div",
      { className: "stack" },
      el(
        "div",
        { className: "page-header" },
        el("h2", { className: "page-title" }, "Settings & Sync")
      ),

      el(
        "section",
        { className: "card stack" },
        el("h3", { className: "section-title" }, "Account & Sync"),
        el(
          "p",
          { className: "list-item-meta" },
          `Signed in as: ${session ? maskEmail(session.email) : "Not signed in"}`
        ),
        el(
          "p",
          { className: "list-item-meta" },
          `Sync status: ${syncState.mode} · Pending outbox: ${outboxCount}${
            syncState.lastSyncedAt
              ? ` · Last synced: ${new Date(syncState.lastSyncedAt).toLocaleTimeString()}`
              : ""
          }`
        ),
        syncState.lastError
          ? el(
              "div",
              { className: "alert-box alert-warning" },
              icon("alert", 18),
              el("span", {}, syncState.lastError)
            )
          : null,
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
          households.length === 0 && session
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
          session
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn btn-danger",
                  onClick: handleLogout,
                },
                "Sign out"
              )
            : el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary",
                  onClick: () => navigate("#/login"),
                },
                "Sign in"
              )
        )
      ),

      syncIssuesSection,
      privacySection
    )
  );
}
