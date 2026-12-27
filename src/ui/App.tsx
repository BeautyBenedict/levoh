// src/ui/App.tsx
import { useState } from "react";
import { AgentList } from "./AgentList";
import { BudgetBar } from "./BudgetBar";
import { Ledger } from "./Ledger";
import { OrderDesk } from "./OrderDesk";
import { Scenarios } from "./Scenarios";
import { shop, useSnapshot } from "./useShop";

export function App() {
  const snap = useSnapshot();
  const [runningId, setRunningId] = useState<string | null>(null);
  const busy = runningId !== null;

  return (
    <div className="page">
      <header className="top">
        <a className="brand" href="/" aria-label="Levoh home">
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="6" fill="var(--ink)" />
            <path d="M9 7v18h14" stroke="var(--paper)" strokeWidth="3.2" fill="none" />
            <path d="M9 19h9" stroke="var(--red)" strokeWidth="3.2" />
          </svg>
          Levoh
        </a>
        <p className="mode" title="Runs in your browser with the same rules as MOI's js-mal-sdk. Nothing here is on chain.">
          Simulation
        </p>
      </header>

      <main className="layout">
        <div className="col">
          <BudgetBar snap={snap} />
          <Scenarios runningId={runningId} onRun={setRunningId} />
          <AgentList snap={snap} busy={busy} />
          {!snap.revoked && (
            <button type="button" className="danger" disabled={busy} onClick={() => shop.revokeBudget()}>
              Revoke the shop budget
            </button>
          )}
        </div>
        <div className="col">
          <OrderDesk snap={snap} busy={busy} />
          <Ledger snap={snap} />
        </div>
      </main>

      <footer className="foot">
        <p>
          You are looking at a simulation. It runs in your browser using the same rules as MOI's js-mal-sdk: slices
          only get narrower, revoking ends everything below, and a paused agent is refused. MOI proves who may spend.
          Levoh's budget guard adds up what has been spent across the whole chain, which MOI's SDK does not do.
        </p>
      </footer>
    </div>
  );
}
