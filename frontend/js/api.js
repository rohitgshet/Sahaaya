import { API_BASE_URL } from "../config.js";

const SESSION_KEY = "sahaaya_session";
const AUTH_REQ_KEY = "sahaaya_auth_required";

const authListeners = new Set();

export function subscribeAuth(fn) {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

function notifyAuth() {
  for (const fn of authListeners) {
    try {
      fn(getSession(), isAuthRequired());
    } catch (err) {
      console.error("Auth listener error:", err);
    }
  }
}

export function getSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.token && parsed.user_id && parsed.email) {
      return parsed;
    }
  } catch (_) {}
  return null;
}

export function setSession(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  localStorage.removeItem(AUTH_REQ_KEY);
  notifyAuth();
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(AUTH_REQ_KEY);
  notifyAuth();
}

export function isAuthRequired() {
  return localStorage.getItem(AUTH_REQ_KEY) === "1";
}

export function markAuthRequired() {
  localStorage.setItem(AUTH_REQ_KEY, "1");
  notifyAuth();
}

export function maskEmail(email) {
  if (!email || !email.includes("@")) return email || "";
  const [local, domain] = email.split("@");
  if (local.length <= 2) return `${local[0] || "*"}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export async function apiFetch(path, options = {}) {
  const session = getSession();
  const headers = {
    Accept: "application/json",
    ...(options.body && !(options.body instanceof Blob) ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {}),
  };

  if (session?.token && !options.skipAuth) {
    headers.Authorization = `Bearer ${session.token}`;
  }

  const resp = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (resp.status === 401 && !options.skipAuth) {
    markAuthRequired();
  }

  let data = null;
  const text = await resp.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = { error: text };
    }
  }

  if (!resp.ok) {
    const err = new Error(data?.error || `Request failed (${resp.status})`);
    err.status = resp.status;
    err.code = data?.code || null;
    err.data = data;
    throw err;
  }

  return data;
}

export async function checkHealth() {
  return apiFetch("/api/health", { skipAuth: true });
}

export async function loginWithPassword(email, password) {
  return apiFetch("/api/auth/login", {
    method: "POST",
    skipAuth: true,
    body: JSON.stringify({ email, password }),
  });
}

export async function adminLoginWithPassword(email, password) {
  return apiFetch("/api/auth/admin/login", {
    method: "POST",
    skipAuth: true,
    body: JSON.stringify({ email, password }),
  });
}

export async function registerPublicUser(email, password, fullName) {
  return apiFetch("/api/auth/register", {
    method: "POST",
    skipAuth: true,
    body: JSON.stringify({ email, password, full_name: fullName }),
  });
}

export async function logoutSession() {
  clearSession();
}

export async function seedDemoData() {
  return apiFetch("/api/demo/seed", { method: "POST" });
}

export async function pushSyncBatch(changes) {
  return apiFetch("/api/sync", {
    method: "POST",
    body: JSON.stringify({ changes }),
  });
}

export async function pullChanges(sinceSeq = 0, limit = 200) {
  return apiFetch(`/api/changes?since_seq=${encodeURIComponent(sinceSeq)}&limit=${limit}`);
}

export async function fetchAuthorities() {
  return apiFetch("/api/authorities");
}

export async function uploadAttachmentBlob(attId, blob, sha256) {
  const session = getSession();
  const resp = await fetch(`${API_BASE_URL}/api/attachments/${encodeURIComponent(attId)}/content`, {
    method: "PUT",
    headers: {
      "Content-Type": "image/jpeg",
      "X-Content-SHA256": sha256,
      ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
    },
    body: blob,
  });

  if (resp.status === 401) {
    markAuthRequired();
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error || `Upload failed (${resp.status})`);
    err.status = resp.status;
    err.code = data?.code || null;
    throw err;
  }
  return data;
}

export async function fetchAttachmentBlob(attId) {
  const session = getSession();
  const resp = await fetch(`${API_BASE_URL}/api/attachments/${encodeURIComponent(attId)}/content`, {
    headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {},
  });
  if (resp.status === 401) {
    markAuthRequired();
  }
  if (!resp.ok) {
    throw new Error(`Failed to load photo (${resp.status})`);
  }
  return resp.blob();
}

export async function dispatchIssueRequest(issueId, payload) {
  return apiFetch(`/api/issues/${encodeURIComponent(issueId)}/dispatch`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminIssues() {
  return apiFetch("/api/admin/issues");
}

export async function updateAdminIssueStatus(issueId, payload) {
  return apiFetch(`/api/admin/issues/${encodeURIComponent(issueId)}/status`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminAttachmentBlob(attId) {
  const session = getSession();
  const resp = await fetch(`${API_BASE_URL}/api/admin/attachments/${encodeURIComponent(attId)}/content`, {
    headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {},
  });
  if (resp.status === 401) {
    markAuthRequired();
  }
  if (!resp.ok) {
    throw new Error(`Failed to load photo (${resp.status})`);
  }
  return resp.blob();
}
