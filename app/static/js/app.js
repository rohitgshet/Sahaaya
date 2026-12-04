import { bootstrapFromServer } from "./repo.js";
import { addRoute, navigate, startRouter } from "./router.js";
import { emptyState, loadingState, showToast } from "./ui.js";
import { el } from "./utils.js";
import { renderDashboard } from "./views/dashboard.js";
import {
  renderFollowUpForm,
  renderFollowUpsList,
} from "./views/followups.js";
import {
  renderHouseholdDetail,
  renderHouseholdForm,
  renderHouseholdsList,
} from "./views/households.js";
import {
  renderPatientDetail,
  renderPatientForm,
  renderPatientsList,
} from "./views/patients.js";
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
      el(
        "div",
        { className: "page-header" },
        el("h2", { className: "page-title" }, title)
      ),
      emptyState(
        "Coming in the next phase",
        `${title} will be enabled in Phase 2/3 after offline sync is active.`,
        {
          label: "Back to dashboard",
          onClick: () => navigate("#/dashboard"),
        }
      )
    )
  );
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

// Register routes
addRoute("/dashboard", renderDashboard);

addRoute("/households", renderHouseholdsList);
addRoute("/households/new", renderHouseholdForm);
addRoute("/households/:id", renderHouseholdDetail);
addRoute("/households/:id/edit", renderHouseholdForm);

addRoute("/patients", renderPatientsList);
addRoute("/patients/new", renderPatientForm);
addRoute("/patients/:id", renderPatientDetail);
addRoute("/patients/:id/edit", renderPatientForm);

addRoute("/visits", renderVisitsList);
addRoute("/visits/new", renderVisitForm);
addRoute("/visits/:id", renderVisitDetail);

addRoute("/followups", renderFollowUpsList);
addRoute("/followups/new", renderFollowUpForm);
addRoute("/followups/:id/edit", renderFollowUpForm);

// Allowed Phase 2/3 placeholder routes
addRoute("/referrals", () => renderComingSoon("Referrals"));
addRoute("/education", () => renderComingSoon("Education"));
addRoute("/reports", () => renderComingSoon("Reports"));

async function boot() {
  const container = document.getElementById("main-content");
  if (container) {
    container.replaceChildren(loadingState("Starting SAHAAYA…"));
  }

  const { hydrated, offline } = await bootstrapFromServer();
  if (hydrated) {
    showToast("Demonstration data loaded locally.", "info");
  } else if (offline) {
    showToast("Server unreachable — running in local empty mode.", "warning");
  }

  await startRouter();
}

boot().catch((err) => {
  console.error("Boot failed:", err);
  showToast("Could not initialize local database.", "error");
});
