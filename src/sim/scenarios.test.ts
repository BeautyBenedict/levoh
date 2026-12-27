// src/sim/scenarios.test.ts
// Plays every story from the demo and checks what actually happened.

import { describe, expect, it } from "vitest";
import { naira } from "../core/money";
import { SCENARIOS, runScenario } from "./scenarios";
import { ShopSession } from "./shop";

const play = async (id: string) => {
  const shop = new ShopSession();
  await runScenario(shop, SCENARIOS.find((s) => s.id === id)!, 0);
  return shop.getSnapshot();
};

describe("demo stories", () => {
  it("every agent spends, and the shop budget stops Stocky", async () => {
    const snap = await play("everyone-spends");
    expect(snap.entries).toHaveLength(12);
    expect(snap.entries.filter((e) => e.paid)).toHaveLength(11);
    const last = snap.entries[0]!;
    expect(last).toMatchObject({ agent: "stocky", paid: false, code: "BUDGET_EXCEEDED" });
    expect(last.hit).toEqual({ agent: "shop", remaining: naira(50_000) });
    // Stocky's order was under its own per-order limit: only the shared total stopped it.
    expect(last.amount).toBeLessThan(snap.agents.find((a) => a.key === "stocky")!.perOrder);
    expect(snap.spent).toBe(naira(450_000));
    expect(snap.remaining).toBe(naira(50_000));
    const restock = snap.agents.find((a) => a.key === "restock")!;
    expect(restock.spent).toBe(naira(300_000)); // 280k of its own plus 20k by PriceCheck below it
  });

  it("a normal restock goes through", async () => {
    const snap = await play("normal-restock");
    expect(snap.entries.map((e) => e.paid)).toEqual([true]);
    expect(snap.spent).toBe(naira(48_000));
  });

  it("an unapproved supplier is refused and charges nothing", async () => {
    const snap = await play("unlisted-supplier");
    const e = snap.entries[0]!;
    expect(e).toMatchObject({ paid: false, code: "OUT_OF_SCOPE" });
    expect(e.breaches?.map((b) => b.constraint)).toContain("seller");
    expect(snap.spent).toBe(0);
  });

  it("PriceCheck runs out of its own slice while the shop has plenty left", async () => {
    const snap = await play("slice-used-up");
    expect(snap.entries.map((e) => e.paid)).toEqual([false, true, true]);
    const e = snap.entries[0]!;
    expect(e.code).toBe("BUDGET_EXCEEDED");
    expect(e.hit).toEqual({ agent: "pricecheck", remaining: 0 });
    expect(snap.remaining).toBe(naira(480_000));
  });

  it("pausing one agent leaves the others working", async () => {
    const snap = await play("pause-agent");
    expect(snap.entries[0]).toMatchObject({ agent: "restock", paid: false, code: "AGENT_NOT_ACTIVE" });
    expect(snap.entries[1]).toMatchObject({ agent: "packaging", paid: true });
    expect(snap.agents.find((a) => a.key === "restock")!.status).toBe("paused");
  });

  it("revoking the budget stops every agent, two levels down included", async () => {
    const snap = await play("revoke-budget");
    expect(snap.revoked).toBe(true);
    expect(snap.entries.map((e) => e.paid)).toEqual([false, false, true]);
    expect(snap.entries[0]).toMatchObject({ agent: "pricecheck", code: "GRANT_REVOKED" });
    expect(snap.entries[1]).toMatchObject({ agent: "restock", code: "GRANT_REVOKED" });
    expect(snap.agents.every((a) => a.status === "revoked")).toBe(true);
  });

  it("start over gives a clean shop", async () => {
    const shop = new ShopSession();
    await runScenario(shop, SCENARIOS[0]!, 0);
    shop.reset();
    const snap = shop.getSnapshot();
    expect(snap.entries).toHaveLength(0);
    expect(snap.spent).toBe(0);
    expect(snap.revoked).toBe(false);
  });
});
