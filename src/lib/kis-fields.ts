/**
 * Structured KIS response fields that must NOT go through redactSensitiveText().
 * That function masks any 8- or 10-digit run as an account number, which also
 * wipes YYYYMMDD trade/order dates and 10-digit order numbers. Account numbers
 * never come from these fields, so they are validated by shape instead.
 */

/** YYYYMMDD trade or order date. Returns "" unless it is exactly 8 digits. */
export function parseYmd(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value).trim();
  return /^\d{8}$/.test(text) ? text : "";
}

/** KIS order number (digits only, usually 10, zero-padded). Returns "" otherwise. */
export function parseOrderNo(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value).trim();
  return /^\d{1,20}$/.test(text) ? text : "";
}
