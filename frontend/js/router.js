/**
 * Simple hash router for SAHAAYA.
 */

const routes = [];

/**
 * Register a route pattern (supports `:param` segments).
 * @param {string} pattern
 * @param {(ctx: {params: Record<string, string>, query: URLSearchParams, path: string}) => void|Promise<void>} handler
 */
export function addRoute(pattern, handler) {
  const parts = pattern.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  routes.push({ pattern, parts, handler });
}

/**
 * Navigate to a hash route (e.g. "#/households").
 * @param {string} hashPath
 */
export function navigate(hashPath) {
  const normalized = hashPath.startsWith("#") ? hashPath : `#${hashPath}`;
  if (window.location.hash === normalized) {
    handleRouteChange();
  } else {
    window.location.hash = normalized;
  }
}

/**
 * Parse current window.location.hash into { path, query }.
 */
export function parseHash() {
  const raw = window.location.hash || "#/dashboard";
  const withoutHash = raw.startsWith("#") ? raw.slice(1) : raw;
  const [pathPart, queryPart = ""] = withoutHash.split("?");
  const path = "/" + pathPart.replace(/^\/+|\/+$/g, "");
  return {
    path: path === "/" ? "/dashboard" : path,
    query: new URLSearchParams(queryPart),
  };
}

let activeHandlerCleanup = null;

export async function handleRouteChange() {
  const { path, query } = parseHash();
  const segments = path.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);

  let matched = null;
  let params = {};

  for (const route of routes) {
    if (route.parts.length !== segments.length) continue;
    const candidateParams = {};
    let ok = true;
    for (let i = 0; i < route.parts.length; i++) {
      const rp = route.parts[i];
      const sp = segments[i];
      if (rp.startsWith(":")) {
        candidateParams[rp.slice(1)] = decodeURIComponent(sp);
      } else if (rp !== sp) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matched = route;
      params = candidateParams;
      break;
    }
  }

  if (!matched) {
    // Unknown routes go to dashboard
    if (path !== "/dashboard") {
      navigate("#/dashboard");
      return;
    }
  }

  if (typeof activeHandlerCleanup === "function") {
    try {
      activeHandlerCleanup();
    } catch (_) {
      // ignore cleanup error
    }
    activeHandlerCleanup = null;
  }

  updateActiveNav(segments[0] || "dashboard");

  if (matched) {
    const cleanup = await matched.handler({ params, query, path });
    if (typeof cleanup === "function") {
      activeHandlerCleanup = cleanup;
    }
    const heading = document.querySelector("#main-content h2.page-title");
    if (heading && typeof heading.focus === "function") {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    }
  }
}

function updateActiveNav(section) {
  const links = document.querySelectorAll("[data-nav-section]");
  for (const link of links) {
    const isActive = link.dataset.navSection === section;
    link.classList.toggle("is-active", isActive);
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}

export function startRouter() {
  window.addEventListener("hashchange", () => {
    handleRouteChange().catch((err) => {
      console.error("Route error:", err);
    });
  });
  return handleRouteChange();
}
