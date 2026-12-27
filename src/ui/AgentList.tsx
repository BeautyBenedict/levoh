// src/ui/AgentList.tsx
import { formatNaira } from "../core/money";
import { joinWords } from "./explain";
import type { Snapshot } from "../sim/shop";
import { AGENT_COLOR } from "./BudgetBar";
import { shop } from "./useShop";

export function AgentList({ snap, busy }: { snap: Snapshot; busy: boolean }) {
  return (
    <section aria-labelledby="agents-h" className="block">
      <h2 id="agents-h">Your agents</h2>
      <ul className="agents">
        {snap.agents.map((a) => {
          const share = a.total === 0 ? 0 : Math.min(100, (a.spent / a.total) * 100);
          const nearly = share >= 90;
          return (
            <li key={a.key} className={`agent depth-${a.depth} status-${a.status}`}>
              <div className="agent-head">
                <span className="swatch" style={{ background: AGENT_COLOR[a.key] }} aria-hidden="true" />
                <div className="agent-name">
                  <b>{a.name}</b>
                  <span className="soft">{a.role}</span>
                </div>
                <span className={`status ${a.status}`}>
                  {a.status === "active" ? "Active" : a.status === "paused" ? "Paused" : "Revoked"}
                </span>
              </div>

              <div className="meter" aria-hidden="true">
                <div className={`meter-fill${nearly ? " near" : ""}`} style={{ width: `${share}%` }} />
              </div>
              <p className="agent-nums">
                <b>{formatNaira(a.spent)}</b> of {formatNaira(a.total)}
                {a.depth === 0 ? " for the whole shop" : " in its slice"}, up to {formatNaira(a.perOrder)} an order
              </p>
              <p className="soft small">
                Can buy {joinWords(a.categories)} from {joinWords(a.sellers)}.
              </p>

              {a.status !== "revoked" && (
                <button
                  type="button"
                  className="link-btn"
                  disabled={busy}
                  onClick={() => (a.status === "paused" ? shop.resume(a.key) : shop.pause(a.key))}
                >
                  {a.status === "paused" ? `Resume ${a.name}` : `Pause ${a.name}`}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
