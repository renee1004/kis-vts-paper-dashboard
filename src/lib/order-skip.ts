/**
 * Signals that cannot become an order right now (market closed, or a trend SELL for a
 * stock the agent does not own). These are expected, not broker failures: skip them
 * before the order path so they are neither counted as vtsOrderFailed nor written as
 * BLOCKED records every cycle.
 */
export const EXPECTED_SKIP_GATE_REASONS: ReadonlySet<string> = new Set([
  "DOMESTIC_MARKET_CLOSED",
  "US_MARKET_CLOSED",
]);

export function preOrderSkipReason(input: {
  side: "BUY" | "SELL";
  gate: { allowed: boolean; reason: string };
  sellableQuantity: number;
}): string | null {
  if (!input.gate.allowed && EXPECTED_SKIP_GATE_REASONS.has(input.gate.reason)) return input.gate.reason;
  if (input.side === "SELL" && !(input.sellableQuantity > 0)) return "NO_CONFIRMED_AGENT_SHARES";
  return null;
}
