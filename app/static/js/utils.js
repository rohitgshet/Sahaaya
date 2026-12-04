/**
 * Core utilities for SAHAAYA (browser + Node-compatible for pure helpers).
 */

/**
 * Return the local calendar date as YYYY-MM-DD.
 * Never uses toISOString() so timezone offsets near midnight never shift the date.
 * @param {Date} [now]
 * @returns {string}
 */
export function localToday(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Add days to an ISO YYYY-MM-DD string in local time and return YYYY-MM-DD.
 * @param {string} isoDate
 * @param {number} days
 * @returns {string}
 */
export function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return localToday(dt);
}

/**
 * Format YYYY-MM-DD into a compact readable date like "04 Dec 2026".
 * @param {string} isoDate
 * @returns {string}
 */
export function formatDisplayDate(isoDate) {
  if (!isoDate || typeof isoDate !== "string") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const monthIdx = Number(match[2]) - 1;
  return `${match[3]} ${months[monthIdx] || match[2]} ${match[1]}`;
}

/**
 * Check if a YYYY-MM-DD date is more than maxDays in the future from today.
 * @param {string} isoDate
 * @param {number} [maxDays=7]
 * @param {string} [todayStr]
 * @returns {boolean}
 */
export function isFarFuture(isoDate, maxDays = 7, todayStr = localToday()) {
  if (!isoDate) return false;
  return isoDate > addDays(todayStr, maxDays);
}

/**
 * Trim and collapse whitespace in user input.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanText(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim().replace(/\s+/g, " ");
}

/**
 * Validate non-empty text.
 * @param {string} value
 * @param {string} label
 * @returns {string|null} Error message or null
 */
export function validateRequired(value, label) {
  if (!cleanText(value)) {
    return `${label} is required.`;
  }
  return null;
}

/**
 * Validate integer within [min, max].
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {string} label
 * @returns {{error: string|null, value: number|null}}
 */
export function validateIntRange(value, min, max, label) {
  const str = String(value ?? "").trim();
  if (!/^-?\d+$/.test(str)) {
    return { error: `${label} must be a whole number.`, value: null };
  }
  const num = Number(str);
  if (num < min || num > max) {
    return { error: `${label} must be between ${min} and ${max}.`, value: null };
  }
  return { error: null, value: num };
}

/**
 * Validate optional phone number (7-15 digits/spaces/+-).
 * @param {string} value
 * @returns {string|null}
 */
export function validatePhone(value) {
  const cleaned = cleanText(value);
  if (!cleaned) return null;
  if (!/^[+\d][\d\s-]{5,18}$/.test(cleaned)) {
    return "Enter a valid contact number (or leave blank).";
  }
  return null;
}

/**
 * Format numeric counter into HH-0001.
 * @param {number} counter
 * @returns {string}
 */
export function formatHouseholdCode(counter) {
  return `HH-${String(counter).padStart(4, "0")}`;
}

/**
 * Compute next unused HH-xxxx code from existing households and an optional stored counter.
 * @param {Array<{household_code?: string}>} households
 * @param {number} [storedCounter=0]
 * @returns {{code: string, counter: number}}
 */
export function nextHouseholdCode(households, storedCounter = 0) {
  let maxNum = Number(storedCounter) || 0;
  for (const hh of households || []) {
    const match = /^HH-(\d+)$/.exec(hh.household_code || "");
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  const next = maxNum + 1;
  return { code: formatHouseholdCode(next), counter: next };
}

/**
 * Escape-safe DOM builder. Never sets innerHTML; text strings use textContent.
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === undefined || val === null || val === false) continue;
      if (key.startsWith("on") && typeof val === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === "className") {
        node.className = val;
      } else if (key === "dataset" && typeof val === "object") {
        for (const [dKey, dVal] of Object.entries(val)) {
          if (dVal !== undefined && dVal !== null) {
            node.dataset[dKey] = String(dVal);
          }
        }
      } else if (key === "htmlFor") {
        node.setAttribute("for", String(val));
      } else if (
        key === "value" ||
        key === "checked" ||
        key === "selected" ||
        key === "disabled" ||
        key === "readOnly" ||
        key === "required"
      ) {
        node[key] = val;
      } else if (val === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }

  const appendChild = (child) => {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) {
      for (const nested of child) appendChild(nested);
    } else if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  };

  for (const child of children) {
    appendChild(child);
  }
  return node;
}
