import { getSession, subscribeAuth } from "./api.js";
import { setActiveDbUser } from "./db.js";
import { subscribeRepo } from "./repo.js";
import { addRoute, navigate, startRouter } from "./router.js";
import {
  refreshOutboxCounts,
  registerBackgroundSync,
  startSyncLoop,
  subscribeSyncState,
  syncNow,
} from "./sync.js";
import { loadingState, showToast } from "./ui.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderEducationForm, renderEducationList } from "./views/education.js";
import { renderFollowUpForm, renderFollowUpsList } from "./views/followups.js";
import {
  renderHouseholdDetail,
  renderHouseholdForm,
  renderHouseholdsList,
} from "./views/households.js";
import { renderIssueDetail, renderIssueForm, renderIssuesList } from "./views/issues.js";
import { renderLogin } from "./views/login.js";
import {
  renderPatientDetail,
  renderPatientForm,
  renderPatientsList,
} from "./views/patients.js";
import { renderPrivacy } from "./views/privacy.js";
import { renderReferralForm, renderReferralsList } from "./views/referrals.js";
import { renderReports } from "./views/reports.js";
import { applyAccessibilityPrefs, renderSettings } from "./views/settings.js";
import { renderAdminDashboard } from "./views/admin.js";
import {
  renderVisitDetail,
  renderVisitForm,
  renderVisitsList,
} from "./views/visits.js";

function updateHeaderBadge(state) {
  const badge = document.getElementById("connection-badge");
  const textEl = document.getElementById("connection-badge-text");
  if (!badge || !textEl) return;

  badge.className = "connection-badge";
  const pendingSuffix = state.pendingCount > 0 ? ` (${state.pendingCount})` : "";

  switch (state.mode) {
    case "offline":
      badge.classList.add("is-offline");
      textEl.textContent = `Offline${pendingSuffix}`;
      break;
    case "syncing":
      badge.classList.add("is-syncing");
      textEl.textContent = `Syncing${pendingSuffix}`;
      break;
    case "failed":
      badge.classList.add("is-failed");
      textEl.textContent = `Sync failed${pendingSuffix}`;
      break;
    case "auth_required":
      badge.classList.add("is-auth-required");
      textEl.textContent = "Sign in required";
      break;
    case "synced": {
      const t = state.lastSyncedAt
        ? new Date(state.lastSyncedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })
        : "";
      textEl.textContent = t ? `Synced ${t}` : "Synced";
      break;
    }
    case "online":
    default:
      textEl.textContent = `Online${pendingSuffix}`;
      break;
  }
}

function requireSession(handler) {
  return (ctx) => {
    const session = getSession();
    if (!session) {
      navigate("#/login");
      return;
    }
    setActiveDbUser(session.user_id);
    return handler(ctx);
  };
}

// Global error handlers: never blank the app
window.addEventListener("error", (event) => {
  console.error("Unhandled window error:", event.error || event.message);
  showToast("Something went wrong. Your local data is safe.", "error");
});

window.addEventListener("unhandledrejection", (event) => {
  console.error("Unhandled promise rejection:", event.reason);
  showToast("An unexpected error occurred. Please try again.", "error");
});

// Separate User & Admin login routes
addRoute("/login", () =>
  renderLogin({
    isAdmin: false,
    onSignedIn: async () => {
      await syncNow({ manual: false });
    },
  })
);
addRoute("/admin-login", () =>
  renderLogin({
    isAdmin: true,
    onSignedIn: async () => {
      await syncNow({ manual: false });
    },
  })
);

addRoute("/dashboard", requireSession((ctx) => {
  const s = getSession();
  if (s?.role === "supervisor") return renderAdminDashboard(ctx);
  return renderDashboard(ctx);
}));
addRoute("/admin", requireSession(renderAdminDashboard));

addRoute("/households", requireSession(renderHouseholdsList));
addRoute("/households/new", requireSession(renderHouseholdForm));
addRoute("/households/:id", requireSession(renderHouseholdDetail));
addRoute("/households/:id/edit", requireSession(renderHouseholdForm));

addRoute("/patients", requireSession(renderPatientsList));
addRoute("/patients/new", requireSession(renderPatientForm));
addRoute("/patients/:id", requireSession(renderPatientDetail));
addRoute("/patients/:id/edit", requireSession(renderPatientForm));

addRoute("/visits", requireSession(renderVisitsList));
addRoute("/visits/new", requireSession(renderVisitForm));
addRoute("/visits/:id", requireSession(renderVisitDetail));

addRoute("/followups", requireSession(renderFollowUpsList));
addRoute("/followups/new", requireSession(renderFollowUpForm));
addRoute("/followups/:id/edit", requireSession(renderFollowUpForm));

addRoute("/issues", requireSession(renderIssuesList));
addRoute("/issues/new", requireSession(renderIssueForm));
addRoute("/issues/:id", requireSession(renderIssueDetail));

addRoute("/referrals", requireSession(renderReferralsList));
addRoute("/referrals/new", requireSession(renderReferralForm));
addRoute("/referrals/:id/edit", requireSession(renderReferralForm));

addRoute("/education", requireSession(renderEducationList));
addRoute("/education/new", requireSession(renderEducationForm));

addRoute("/reports", requireSession(renderReports));
addRoute("/settings", requireSession(renderSettings));
addRoute("/privacy", requireSession(renderPrivacy));

async function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register("/service-worker.js", { scope: "/" });
    reg.addEventListener("updatefound", () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller) {
          showToast("New version available — reload to update.", "info");
        }
      });
    });
  } catch (err) {
    console.warn("Service worker registration failed:", err);
  }
}

function setupMoreSheet() {
  const moreBtn = document.getElementById("more-nav-btn");
  const sheet = document.getElementById("more-sheet");
  if (!moreBtn || !sheet) return;

  const closeSheet = () => {
    sheet.hidden = true;
    moreBtn.setAttribute("aria-expanded", "false");
  };

  moreBtn.addEventListener("click", () => {
    const isHidden = sheet.hidden;
    sheet.hidden = !isHidden;
    moreBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
  });

  sheet.addEventListener("click", (e) => {
    if (e.target.closest("a")) closeSheet();
  });

  window.addEventListener("hashchange", closeSheet);
}

async function boot() {
  applyAccessibilityPrefs();
  setupMoreSheet();

  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }

  const container = document.getElementById("main-content");
  if (container) {
    container.replaceChildren(loadingState("Starting SAHAAYA…"));
  }

  const badge = document.getElementById("connection-badge");
  if (badge) {
    badge.addEventListener("click", () => navigate("#/settings"));
  }

  subscribeSyncState(updateHeaderBadge);
  subscribeRepo(() => {
    refreshOutboxCounts().catch(() => {});
    registerBackgroundSync();
  });
  subscribeAuth((session, authReq) => {
    if (authReq) {
      updateHeaderBadge({ mode: "auth_required", pendingCount: 0 });
    } else if (session) {
      setActiveDbUser(session.user_id);
    }
  });

  const session = getSession();
  if (session) {
    setActiveDbUser(session.user_id);
  }

  await registerSW();
  await startRouter();

  if (session) {
    startSyncLoop();
  }
}

boot().catch((err) => {
  console.error("Boot failed:", err);
  showToast("Could not initialize application.", "error");
});
