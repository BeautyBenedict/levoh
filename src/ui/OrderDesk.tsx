// src/ui/OrderDesk.tsx
import { useState, type FormEvent } from "react";
import { formatNaira } from "../core/money";
import { CATEGORIES, SELLERS, UNLISTED_SELLER, type AgentKey, type LedgerEntry, type Snapshot } from "../sim/shop";
import { explain } from "./explain";
import { shop } from "./useShop";

export function OrderDesk({ snap, busy }: { snap: Snapshot; busy: boolean }) {
  const [agent, setAgent] = useState<AgentKey>("restock");
  const [seller, setSeller] = useState<string>(SELLERS[0]);
  const [category, setCategory] = useState<string>("groceries");
  const [amount, setAmount] = useState("25000");
  const [item, setItem] = useState("Indomie noodles, 20 cartons");
  const [last, setLast] = useState<LedgerEntry | null>(null);

  const n = Number(amount.replace(/,/g, ""));
  const valid = Number.isFinite(n) && n >= 1 && Number.isInteger(n);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setLast(await shop.order({ agent, seller, category, amountNaira: n, item: item.trim() || "Stock" }));
  }

  const latest = last && snap.entries.find((x) => x.id === last.id);

  return (
    <section aria-labelledby="desk-h" className="block">
      <h2 id="desk-h">Place an order as an agent</h2>
      <p className="soft">Pick an agent and try to make it overspend, buy from the wrong supplier or go past its limit.</p>
      <form className="desk" onSubmit={submit}>
        <label>
          Agent
          <select value={agent} onChange={(e) => setAgent(e.target.value as AgentKey)}>
            {snap.agents.map((a) => (
              <option key={a.key} value={a.key}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Supplier
          <select value={seller} onChange={(e) => setSeller(e.target.value)}>
            {[...SELLERS, UNLISTED_SELLER].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Amount in naira
          <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!valid} />
        </label>
        <label className="wide">
          What it is for
          <input value={item} onChange={(e) => setItem(e.target.value)} maxLength={60} />
        </label>
        <button type="submit" className="primary" disabled={!valid || busy}>
          {valid ? `Place ${formatNaira(n * 100)} order` : "Enter a whole amount in naira"}
        </button>
      </form>

      <div aria-live="polite" className="result-slot">
        {latest && (
          <p className={`result ${latest.paid ? "ok" : "no"}`}>
            <b>{latest.paid ? "Paid." : "Refused."}</b> {explain(latest, snap)}
          </p>
        )}
      </div>
    </section>
  );
}
