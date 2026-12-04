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
import { emptyState, loadingState, showToast } from "./ui.js";
import { el } from "./utils.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderFollowUpForm, renderFollowUpsList } from "./views/followups.js";
import {
  renderHouseholdDetail,
  renderHouseholdForm,
  renderHouseholdsList,
} from "./views/households.js";
import { renderLogin } from "./views/login.js";
import {
  renderPatientDetail,
  renderPatientForm,
  renderPatientsList,
} from "./views/patients.js";
import { renderSettings } from "./views/settings.js";
import {
  renderVisitDetail,
  renderVisitForm,
  renderVisitsList,
} from "./views/visits.js";

function renderComingSoon(title) {
  const container = document.getElementById("main-content");
  container.replaceChildren(
    el(
      "div",
      { className: "stack" },
      el("div", { className: "page-header" }, el("h2", { className: "page-title" }, title)),
      emptyState(
        "Coming in the next phase",
        `${title} will be enabled in Phase 3 after offline sync is verified.`,
        { label: "Back to dashboard", onClick: () => navigate("#/dashboard") }
      )
    )
  );
}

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

// Routes
addRoute("/login", () =>
  renderLogin({
    onSignedIn: async () => {
      await syncNow({ manual: false });
    },
  })
);
addRoute("/dashboard", requireSession(renderDashboard));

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

addRoute("/settings", requireSession(renderSettings));

// Phase 3 placeholder routes
addRoute("/referrals", requireSession(() => renderComingSoon("Referrals")));
addRoute("/education", requireSession(() => renderComingSoon("Education")));
addRoute("/reports", requireSession(() => renderComingSoon("Reports")));

async function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register("/service-worker.js", {
      scope: "/",
    });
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

async function boot() {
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

  // Offline launch with stored session opens straight into app; sync runs in background
  if (session) {
    startSyncLoop();
  }
}

boot().catch((err) => {
  console.error("Boot failed:", err);
  showToast("Could not initialize application.", "error");
});
