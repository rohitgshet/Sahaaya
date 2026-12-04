import {
  getSession,
  isAuthRequired,
  loginWithEmail,
  setSession,
} from "../api.js";
import { setActiveDbUser } from "../db.js";
import { navigate } from "../router.js";
import { formField, icon, showToast } from "../ui.js";
import { cleanText, el } from "../utils.js";

export async function renderLogin({ onSignedIn } = {}) {
  const container = document.getElementById("main-content");
  const existingSession = getSession();
  const reauthMode = isAuthRequired() && Boolean(existingSession);

  const state = {
    email: existingSession?.email || "",
    error: "",
    busy: false,
  };

  const enterLocally = async (email) => {
    const clean = cleanText(email).toLowerCase() || "local@sahaaya.app";
    const localId = `local-${btoa(clean).replace(/[^a-zA-Z0-9]/g, "").slice(0, 16) || "user"}`;
    setActiveDbUser(localId);
    setSession({
      token: "local-offline-token",
      user_id: localId,
      email: clean,
    });
    showToast("Opened in local offline mode.", "info");
    navigate("#/dashboard");
  };

  const draw = () => {
    const notice = reauthMode
      ? el(
          "div",
          { className: "alert-box alert-warning" },
          icon("info", 18),
          el(
            "span",
            {},
            "Your session expired. Local data and pending changes are safe—sign in again to resume syncing."
          )
        )
      : null;

    const errBanner = state.error
      ? el(
          "div",
          { className: "alert-box alert-danger", role: "alert" },
          icon("alert", 18),
          el("span", {}, state.error)
        )
      : null;

    const emailInput = el("input", {
      id: "login-email",
      type: "email",
      className: "input",
      value: state.email,
      placeholder: "worker@example.org",
      autocomplete: "email",
      required: true,
      onInput: (e) => {
        state.email = e.target.value;
      },
    });

    const form = el(
      "form",
      {
        className: "form-stack",
        noValidate: true,
        onSubmit: async (e) => {
          e.preventDefault();
          const email = cleanText(state.email).toLowerCase();
          if (!email || !email.includes("@")) {
            state.error = "Enter a valid email address.";
            draw();
            return;
          }
          state.busy = true;
          state.error = "";
          draw();
          try {
            const res = await loginWithEmail(email);
            setActiveDbUser(res.user.id);
            setSession({
              token: res.token,
              user_id: res.user.id,
              email: res.user.email,
            });
            showToast("Signed in.", "success");
            if (typeof onSignedIn === "function") {
              await onSignedIn(res.user);
            }
            navigate("#/dashboard");
          } catch (err) {
            state.busy = false;
            state.error =
              err.message ||
              "Could not reach the server. You can continue locally below.";
            draw();
          }
        },
      },
      formField({
        id: "login-email",
        label: "Email address",
        input: emailInput,
        required: true,
        hint: "Direct email sign-in (no verification code needed).",
      }),
      el(
        "div",
        { className: "row-wrap" },
        el(
          "button",
          { type: "submit", className: "btn btn-primary", disabled: state.busy },
          state.busy ? "Signing in…" : "Sign in"
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            onClick: () => enterLocally(state.email),
          },
          "Continue locally (offline)"
        )
      )
    );

    container.replaceChildren(
      el(
        "div",
        { className: "auth-wrap" },
        el(
          "div",
          { className: "card stack auth-card" },
          el(
            "div",
            {},
            el("h2", { className: "page-title" }, "Sign in to SAHAAYA"),
            el(
              "p",
              { className: "page-subtitle" },
              "Enter your email to sign in, or continue locally offline."
            )
          ),
          notice,
          errBanner,
          form
        )
      )
    );
  };

  draw();
}
