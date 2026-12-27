// src/ui/AgentList.tsx
// The agents as a real tree: each slice sits under the agent that handed it out.

import { formatNaira } from "../core/money";
import { joinWords } from "./explain";
import type { AgentRow, Snapshot } from "../sim/shop";
import { AGENT_COLOR } from "./BudgetBar";
import { shop } from "./useShop";

function Node({ row, rows, busy }: { row: AgentRow; rows: readonly AgentRow[]; busy: boolean }) {
  const kids = rows.filter((r) => r.parent === row.key);
  const share = row.total === 0 ? 0 : Math.min(100, (row.spent / row.total) * 100);
  const statusWord = row.status === "active" ? "Active" : row.status === "paused" ? "Paused" : "Revoked";

  return (
    <li className="agent">
      <div className={`agent-card status-${row.status}`}>
        <div className="agent-head">
          <span className="swatch" style={{ background: AGENT_COLOR[row.key] }} aria-hidden="true" />
          <div className="agent-name">
            <b>{row.name}</b>
            <span className="soft">{row.role}</span>
          </div>
          <span className={`status ${row.status}`}>{statusWord}</span>
        </div>

        <div className="meter" aria-hidden="true">
          <div className={`meter-fill${share >= 90 ? " near" : ""}`} style={{ width: `${share}%` }} />
        </div>

        <div className="figs">
          <p>
            <span className="line">
              <b>{formatNaira(row.spent)}</b> <span className="soft">of {formatNaira(row.total)}</span>
            </span>
            <small className="soft">{row.depth === 0 ? "for the whole shop" : "in its slice"}</small>
          </p>
          <p className="right">
            <span className="line">
              <b>{formatNaira(row.perOrder)}</b>
            </span>
            <small className="soft">most per order</small>
          </p>
        </div>

        <p className="soft small">
          Can buy {joinWords(row.categories)} from {joinWords(row.sellers)}.
        </p>

        {row.status !== "revoked" && (
          <button
            type="button"
            className="link-btn"
            disabled={busy}
            onClick={() => (row.status === "paused" ? shop.resume(row.key) : shop.pause(row.key))}
          >
            {row.status === "paused" ? `Resume ${row.name}` : `Pause ${row.name}`}
          </button>
        )}
      </div>

      {kids.length > 0 && (
        <ul className="children">
          {kids.map((k) => (
            <Node key={k.key} row={k} rows={rows} busy={busy} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function AgentList({ snap, busy }: { snap: Snapshot; busy: boolean }) {
  const root = snap.agents.find((a) => a.parent === null)!;
  return (
    <section aria-labelledby="agents-h" className="block">
      <h2 id="agents-h">Your agents</h2>
      <p className="soft">Each slice sits under the agent that handed it out.</p>
      <ul className="agents">
        <Node row={root} rows={snap.agents} busy={busy} />
      </ul>
    </section>
  );
}
