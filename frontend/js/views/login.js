import {
  adminLoginWithPassword,
  getSession,
  isAuthRequired,
  loginWithPassword,
  registerPublicUser,
  setSession,
} from "../api.js";
import { setActiveDbUser } from "../db.js";
import { navigate } from "../router.js";
import { formField, icon, showToast } from "../ui.js";
import { cleanText, el } from "../utils.js";

export async function renderLogin({ onSignedIn, isAdmin = false } = {}) {
  const container = document.getElementById("main-content");
  const existingSession = getSession();
  const reauthMode = isAuthRequired() && Boolean(existingSession);

  const state = {
    mode: "login", // "login" | "register" (only for non-admin)
    email: existingSession?.email || "",
    password: "",
    full_name: "",
    error: "",
    busy: false,
  };

  const enterLocally = () => {
    const clean = cleanText(state.email).toLowerCase() || "local@sahaaya.app";
    const localId = `local-${btoa(clean).replace(/[^a-zA-Z0-9]/g, "").slice(0, 16) || "user"}`;
    setActiveDbUser(localId);
    setSession({
      token: "local-offline-token",
      user_id: localId,
      email: clean,
      role: isAdmin ? "supervisor" : "asha",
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

    const nameInput =
      !isAdmin && state.mode === "register"
        ? el("input", {
            id: "login-name",
            type: "text",
            className: "input",
            value: state.full_name,
            placeholder: "Your full name",
            required: true,
            onInput: (e) => {
              state.full_name = e.target.value;
            },
          })
        : null;

    const emailInput = el("input", {
      id: "login-email",
      type: "email",
      className: "input",
      value: state.email,
      placeholder: isAdmin ? "supervisor@sahaaya.org" : "asha1@sahaaya.org",
      autocomplete: "email",
      required: true,
      onInput: (e) => {
        state.email = e.target.value;
      },
    });

    const passwordInput = el("input", {
      id: "login-password",
      type: "password",
      className: "input",
      value: state.password,
      placeholder: "At least 6 characters",
      autocomplete: state.mode === "login" ? "current-password" : "new-password",
      required: true,
      onInput: (e) => {
        state.password = e.target.value;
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
          if (!state.password || state.password.length < 6) {
            state.error = "Password must be at least 6 characters.";
            draw();
            return;
          }
          if (!isAdmin && state.mode === "register" && !cleanText(state.full_name)) {
            state.error = "Full name is required.";
            draw();
            return;
          }

          state.busy = true;
          state.error = "";
          draw();
          try {
            let res;
            if (isAdmin) {
              res = await adminLoginWithPassword(email, state.password);
            } else if (state.mode === "register") {
              res = await registerPublicUser(email, state.password, cleanText(state.full_name));
            } else {
              res = await loginWithPassword(email, state.password);
            }
            const token = res.access_token || res.token;
            setActiveDbUser(res.user.id);
            setSession({
              token,
              user_id: res.user.id,
              email: res.user.email,
              role: res.user.role,
            });
            showToast(isAdmin ? "Signed in as Admin / Supervisor." : "Signed in.", "success");
            if (typeof onSignedIn === "function") {
              await onSignedIn(res.user);
            }
            navigate("#/dashboard");
          } catch (err) {
            state.busy = false;
            state.error = err.message || "Sign-in failed.";
            draw();
          }
        },
      },
      nameInput
        ? formField({ id: "login-name", label: "Full name", input: nameInput, required: true })
        : null,
      formField({ id: "login-email", label: "Email address", input: emailInput, required: true }),
      formField({
        id: "login-password",
        label: "Password",
        input: passwordInput,
        required: true,
        hint: isAdmin
          ? "Admin demo account: supervisor@sahaaya.org (password: password123)"
          : "User demo accounts: asha1@sahaaya.org, public@sahaaya.org (password: password123)",
      }),
      el(
        "div",
        { className: "row-wrap" },
        el(
          "button",
          { type: "submit", className: "btn btn-primary", disabled: state.busy },
          state.busy
            ? "Please wait…"
            : isAdmin
            ? "Admin Sign in"
            : state.mode === "register"
            ? "Create account"
            : "User Sign in"
        ),
        el(
          "button",
          { type: "button", className: "btn btn-secondary", onClick: enterLocally },
          "Continue locally (offline)"
        ),
        !isAdmin
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-ghost",
                onClick: () => {
                  state.mode = state.mode === "login" ? "register" : "login";
                  state.error = "";
                  draw();
                },
              },
              state.mode === "login" ? "Create public account" : "Back to sign in"
            )
          : null
      )
    );

    const portalTabs = el(
      "div",
      { className: "tabs", role: "navigation", "aria-label": "Login portal switcher" },
      el(
        "button",
        {
          type: "button",
          className: `tab-btn${!isAdmin ? " is-active" : ""}`,
          onClick: () => navigate("#/login"),
        },
        "User Login (ASHA / Public)"
      ),
      el(
        "button",
        {
          type: "button",
          className: `tab-btn${isAdmin ? " is-active" : ""}`,
          onClick: () => navigate("#/admin-login"),
        },
        "Admin Login (Supervisor)"
      )
    );

    container.replaceChildren(
      el(
        "div",
        { className: "auth-wrap" },
        el(
          "div",
          { className: "card stack auth-card" },
          portalTabs,
          el(
            "div",
            {},
            el(
              "h2",
              { className: "page-title", tabindex: "-1" },
              isAdmin
                ? "Admin / Supervisor Sign in"
                : state.mode === "register"
                ? "Create User Account"
                : "User Sign in"
            ),
            el(
              "p",
              { className: "page-subtitle" },
              isAdmin
                ? "Separate portal for Supervisor / Admin accounts."
                : "For ASHA health workers and community members."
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
