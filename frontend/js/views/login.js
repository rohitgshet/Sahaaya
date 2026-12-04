import {
  getSession,
  isAuthRequired,
  requestOtpCode,
  setSession,
  verifyOtpCode,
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
    step: "email",
    email: existingSession?.email || "",
    code: "",
    error: "",
    busy: false,
    countdown: 0,
  };

  let timerId = null;
  const startCountdown = () => {
    if (timerId) clearInterval(timerId);
    state.countdown = 60;
    timerId = setInterval(() => {
      state.countdown = Math.max(0, state.countdown - 1);
      const btn = document.getElementById("resend-code-btn");
      if (btn) {
        btn.disabled = state.countdown > 0 || state.busy;
        btn.textContent =
          state.countdown > 0 ? `Resend code (${state.countdown}s)` : "Resend code";
      }
      if (state.countdown === 0 && timerId) {
        clearInterval(timerId);
        timerId = null;
      }
    }, 1000);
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

    let cardBody;
    if (state.step === "email") {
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

      cardBody = el(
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
              await requestOtpCode(email);
              state.email = email;
              state.step = "code";
              state.code = "";
              state.busy = false;
              draw();
              startCountdown();
              showToast("6-digit verification code sent.", "success");
            } catch (err) {
              state.busy = false;
              state.error = err.message || "Could not send code.";
              draw();
            }
          },
        },
        formField({
          id: "login-email",
          label: "Email address",
          input: emailInput,
          required: true,
          hint: "We will send a 6-digit one-time code. No password needed.",
        }),
        el(
          "button",
          { type: "submit", className: "btn btn-primary", disabled: state.busy },
          state.busy ? "Sending code…" : "Send 6-digit code"
        )
      );
    } else {
      const codeInput = el("input", {
        id: "login-code",
        type: "text",
        inputmode: "numeric",
        pattern: "[0-9]{6}",
        maxlength: "6",
        autocomplete: "one-time-code",
        className: "input otp-input",
        value: state.code,
        placeholder: "000000",
        required: true,
        onInput: (e) => {
          state.code = e.target.value.replace(/\D/g, "").slice(0, 6);
          e.target.value = state.code;
        },
      });

      cardBody = el(
        "form",
        {
          className: "form-stack",
          noValidate: true,
          onSubmit: async (e) => {
            e.preventDefault();
            if (!/^\d{6}$/.test(state.code)) {
              state.error = "Enter the 6-digit code from your email.";
              draw();
              return;
            }
            state.busy = true;
            state.error = "";
            draw();
            try {
              const res = await verifyOtpCode(state.email, state.code);
              if (timerId) clearInterval(timerId);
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
              state.error = err.message || "Verification failed.";
              draw();
            }
          },
        },
        el(
          "p",
          { className: "page-subtitle" },
          `Code sent to ${state.email}`
        ),
        formField({
          id: "login-code",
          label: "6-digit verification code",
          input: codeInput,
          required: true,
        }),
        el(
          "div",
          { className: "row-wrap" },
          el(
            "button",
            { type: "submit", className: "btn btn-primary", disabled: state.busy },
            state.busy ? "Verifying…" : "Verify & Sign in"
          ),
          el(
            "button",
            {
              id: "resend-code-btn",
              type: "button",
              className: "btn btn-secondary",
              disabled: state.countdown > 0 || state.busy,
              onClick: async () => {
                state.busy = true;
                state.error = "";
                draw();
                try {
                  await requestOtpCode(state.email);
                  state.busy = false;
                  draw();
                  startCountdown();
                  showToast("New code sent.", "success");
                } catch (err) {
                  state.busy = false;
                  state.error = err.message || "Could not resend code.";
                  draw();
                }
              },
            },
            state.countdown > 0 ? `Resend code (${state.countdown}s)` : "Resend code"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-ghost",
              onClick: () => {
                if (timerId) clearInterval(timerId);
                state.step = "email";
                state.error = "";
                draw();
              },
            },
            "Change email"
          )
        )
      );

      setTimeout(() => {
        const elInput = document.getElementById("login-code");
        if (elInput) elInput.focus();
      }, 20);
    }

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
              "Passwordless email code sign-in for syncing your field records."
            )
          ),
          notice,
          errBanner,
          cardBody
        )
      )
    );
  };

  draw();

  return () => {
    if (timerId) clearInterval(timerId);
  };
}
