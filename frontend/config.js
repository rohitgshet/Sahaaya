// Runtime frontend configuration for SAHAAYA.
// Uses localhost:5000 for local dev, or same-origin when deployed (e.g. Vercel).
const isLocal =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

export const API_BASE_URL = isLocal ? "http://127.0.0.1:5000" : window.location.origin;
