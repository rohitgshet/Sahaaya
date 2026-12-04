/**
 * Client-side CSV builder with formula-injection protection and RFC-4180 quoting.
 */

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Escape a single CSV cell safely.
 * Prefixes formula-like leading characters (=, +, -, @, tab, CR) with an apostrophe.
 * @param {unknown} value
 * @returns {string}
 */
export function csvCell(value) {
  let str = value === null || value === undefined ? "" : String(value);
  if (FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Build a full CSV string from headers and row arrays.
 * @param {string[]} headers
 * @param {Array<Array<unknown>>} rows
 * @returns {string}
 */
export function buildCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\r\n");
}
