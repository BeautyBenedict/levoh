// src/ui/BudgetBar.tsx
// The one memorable element: the month's budget as a single bar, filled by who actually spent it.

import { formatNaira } from "../core/money";
import type { AgentKey, Snapshot } from "../sim/shop";
import { explain } from "./explain";

export const AGENT_COLOR: Record<AgentKey, string> = {
  stocky: "var(--ink)",
  restock: "var(--green)",
  packaging: "var(--blue)",
  pricecheck: "var(--ochre)",
};

export function BudgetBar({ snap }: { snap: Snapshot }) {
  const direct = snap.agents.map((a) => {
    const below = snap.agents.filter((c) => c.parent === a.key).reduce((s, c) => s + c.spent, 0);
    return { key: a.key, name: a.name, spent: a.spent - below };
  });
  const order: AgentKey[] = ["stocky", "restock", "pricecheck", "packaging"];
  const segments = order.map((k) => direct.find((d) => d.key === k)!).filter((d) => d.spent > 0);
  const pct = (kobo: number) => (snap.budget === 0 ? 0 : (kobo / snap.budget) * 100);
  const full = snap.remaining === 0 && !snap.revoked;
  const over = snap.allocated > snap.budget;
  const latest = snap.entries[0];
  const nameOf = (key: AgentKey) => snap.agents.find((a) => a.key === key)?.name ?? key;

  return (
    <section className={`hero${snap.revoked ? " is-revoked" : ""}`} aria-labelledby="hero-h">
      <p className="hero-shop" id="hero-h">
        {snap.shop.month} budget for {snap.shop.name}, {snap.shop.place}
      </p>
      <p className="hero-left">
        <span className="big">{formatNaira(snap.remaining)}</span>
        <span className="of">left of {formatNaira(snap.budget)}</span>
      </p>

      <div
        className="bar"
        role="img"
        aria-label={`${formatNaira(snap.spent)} spent of ${formatNaira(snap.budget)}. ${formatNaira(snap.remaining)} left.`}
      >
        <div className="bar-ticks" aria-hidden="true" />
        {segments.map((s) => (
          <div
            key={s.key}
            className="seg"
            style={{ width: `${pct(s.spent)}%`, background: AGENT_COLOR[s.key] }}
            title={`${s.name}: ${formatNaira(s.spent)}`}
          />
        ))}
        <i key={snap.bump} className={`bar-end${snap.bump > 0 ? " hit" : ""}${full ? " full" : ""}`} aria-hidden="true" />
      </div>

      {snap.revoked ? (
        <p className="banner" role="status">
          The shop budget was revoked. No agent can buy until you start over.
        </p>
      ) : segments.length === 0 ? (
        <p className="hint">Nothing spent yet. Run a story below, or place an order yourself.</p>
      ) : (
        <ul className="legend">
          {segments.map((s) => (
            <li key={s.key}>
              <span className="swatch" style={{ background: AGENT_COLOR[s.key] }} aria-hidden="true" />
              {s.name} <b>{formatNaira(s.spent)}</b>
            </li>
          ))}
        </ul>
      )}

      {latest && !snap.revoked && (
        <p className={`last ${latest.paid ? "ok" : "no"}`} role="status">
          <b>
            {nameOf(latest.agent)}'s {formatNaira(latest.amount)} order was {latest.paid ? "paid" : "refused"}.
          </b>{" "}
          {latest.paid ? "" : explain(latest, snap)}
        </p>
      )}

      <p className="slices">
        Slices handed to agents add up to {formatNaira(snap.allocated)}.{" "}
        {over
          ? "That is more than the budget, so the budget is what stops the spending."
          : `The other ${formatNaira(snap.budget - snap.allocated)} can only be spent by Stocky directly.`}
      </p>
    </section>
  );
}
