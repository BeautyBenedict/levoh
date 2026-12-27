// src/ui/explain.ts
// Turns a refusal into a sentence the shop owner can act on. Error codes stay in the ledger's detail line.

import { formatNaira } from "../core/money";
import type { LedgerEntry, Snapshot } from "../sim/shop";

export const joinWords = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

export function explain(entry: LedgerEntry, snap: Snapshot): string {
  if (entry.paid) return "Within every limit on the chain.";
  const row = snap.agents.find((a) => a.key === entry.agent)!;
  const who = row.name;
  const nameOf = (key: string) => (key === "shop" ? "the shop budget" : (snap.agents.find((a) => a.key === key)?.name ?? key));

  switch (entry.code) {
    case "OUT_OF_SCOPE": {
      const parts = (entry.breaches ?? []).map((b) => {
        if (b.constraint === "seller") return `${entry.seller} is not on ${who}'s supplier list.`;
        if (b.constraint === "category") return `${who} may not buy ${entry.category}.`;
        if (b.constraint === "max_amount") {
          return `This order is ${formatNaira(entry.amount)}, over ${who}'s limit of ${formatNaira(row.perOrder)} an order.`;
        }
        return b.reason;
      });
      return parts.length ? parts.join(" ") : `${who} is not allowed to place this kind of order.`;
    }
    case "BUDGET_EXCEEDED": {
      const hit = entry.hit;
      if (!hit) return "This would go past a spending total.";
      const left = formatNaira(hit.remaining);
      const order = formatNaira(entry.amount);
      if (hit.agent === "shop") {
        return `The shop budget has ${left} left, and this order is ${order}. ${who} was inside its own limits; the total across all agents is what stopped it.`;
      }
      if (hit.agent === entry.agent) return `${who}'s own slice has ${left} left, and this order is ${order}.`;
      return `${nameOf(hit.agent)}'s slice has ${left} left, and ${who} spends from it. This order is ${order}.`;
    }
    case "AGENT_NOT_ACTIVE":
      return `${who} is paused. Resume it to let it buy again.`;
    case "GRANT_REVOKED":
    case "GRANT_EXPIRED":
      return "The shop budget was revoked, so no agent can buy.";
    case "DELEGATION_REVOKED":
    case "DELEGATION_EXPIRED":
      return `${who}'s slice was revoked, so it cannot buy.`;
    default:
      return entry.reason;
  }
}
