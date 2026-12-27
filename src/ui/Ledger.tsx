// src/ui/Ledger.tsx
// The audit trail, drawn as a ruled ledger page: who spent what, and which permissions it was checked against.

import { formatNaira } from "../core/money";
import type { Snapshot } from "../sim/shop";
import { explain, joinWords } from "./explain";

const time = (at: number) =>
  new Date(at).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export function Ledger({ snap }: { snap: Snapshot }) {
  const name = (key: string) => snap.agents.find((a) => a.key === key)?.name ?? key;
  return (
    <section aria-labelledby="ledger-h" className="block">
      <h2 id="ledger-h">Ledger</h2>
      <p className="soft">Every order, who placed it and which permissions it was checked against.</p>
      {snap.entries.length === 0 ? (
        <div className="ledger empty">
          <p>No orders yet. Run a story or place an order and it will be written here.</p>
        </div>
      ) : (
        <ol className="ledger">
          {snap.entries.slice(0, 40).map((e) => (
            <li key={e.id} className={`entry ${e.paid ? "paid" : "refused"}`}>
              <div className="entry-main">
                <p className="entry-title">
                  <b>{name(e.agent)}</b> ordered {e.item}
                </p>
                <p className="soft small">
                  From {e.seller}, {e.category}. Checked against {joinWords(e.chain.map((c) => (c === "shop budget" ? "the shop budget" : c)))}.
                </p>
                {!e.paid && <p className="why">{explain(e, snap)}</p>}
                {!e.paid && e.code && <p className="code small">{e.code}</p>}
              </div>
              <div className="entry-side">
                <span className="amount">{formatNaira(e.amount)}</span>
                <span className="verdict">{e.paid ? "Paid" : "Refused"}</span>
                <span className="soft small">{time(e.at)}</span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
