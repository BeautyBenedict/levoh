// src/ui/Scenarios.tsx
import { SCENARIOS, runScenario } from "../sim/scenarios";
import { shop } from "./useShop";

export function Scenarios({
  runningId,
  onRun,
}: {
  runningId: string | null;
  onRun: (id: string | null) => void;
}) {
  async function play(id: string) {
    const s = SCENARIOS.find((x) => x.id === id)!;
    onRun(id);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    try {
      await runScenario(shop, s);
    } finally {
      onRun(null);
    }
  }
  return (
    <section aria-labelledby="stories-h" className="block">
      <h2 id="stories-h">Watch it happen</h2>
      <p className="soft">Each story starts from a fresh shop and plays out in a few seconds.</p>
      <ul className="stories">
        {SCENARIOS.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              className={`story${i === 0 ? " lead" : ""}`}
              disabled={runningId !== null}
              onClick={() => play(s.id)}
              aria-busy={runningId === s.id}
            >
              <b>{runningId === s.id ? "Playing" : s.title}</b>
              <span className="soft">{runningId === s.id ? s.title : s.blurb}</span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="link-btn" disabled={runningId !== null} onClick={() => shop.reset()}>
        Start over with a fresh shop
      </button>
    </section>
  );
}
