// src/sim/scenarios.ts
// One-tap stories for the demo. Each one starts from a fresh shop so the result is always the same.

import { UNLISTED_SELLER, type AgentKey, type OrderInput, type ShopSession } from "./shop";

type Step =
  | { kind: "order"; order: OrderInput }
  | { kind: "pause"; agent: AgentKey }
  | { kind: "revoke" };

export interface Scenario {
  readonly id: string;
  readonly title: string;
  readonly blurb: string;
  readonly steps: readonly Step[];
}

const buy = (agent: AgentKey, seller: string, category: string, amountNaira: number, item: string): Step => ({
  kind: "order",
  order: { agent, seller, category, amountNaira, item },
});

const restockRuns = Array.from({ length: 4 }, (_, i) =>
  buy("restock", "Alaba Wholesale", "groceries", 70_000, ["Indomie noodles, 40 cartons", "Golden Penny semovita, 30 bags", "Peak milk, 25 cartons", "Honeywell flour, 35 bags"][i]!),
);
const packagingRuns = Array.from({ length: 5 }, (_, i) =>
  buy("packaging", "Yaba Packaging", "packaging", 30_000, ["Nylon bags, 5,000 pcs", "Carton boxes, 200 pcs", "Cellotape, 150 rolls", "Receipt rolls, 400 pcs", "Branded bags, 1,000 pcs"][i]!),
);

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "everyone-spends",
    title: "Every agent spends, and the shop budget runs out",
    blurb:
      "Restock, Packaging and PriceCheck each stay inside their own limits. Then Stocky orders ₦60,000, which is under its own limit but over what the shop has left.",
    steps: [
      ...restockRuns,
      ...packagingRuns,
      buy("pricecheck", "Alaba Wholesale", "groceries", 10_000, "Sample: 5 rice brands"),
      buy("pricecheck", "Alaba Wholesale", "drinks", 10_000, "Sample: 4 juice brands"),
      buy("stocky", "Ikeja Cleaning Supplies", "cleaning", 60_000, "Floor cleaner, 120 gallons"),
    ],
  },
  {
    id: "normal-restock",
    title: "A normal restock",
    blurb: "Restock buys 40 cartons of noodles from a listed supplier. It goes through.",
    steps: [buy("restock", "Alaba Wholesale", "groceries", 48_000, "Indomie noodles, 40 cartons")],
  },
  {
    id: "unlisted-supplier",
    title: "A supplier nobody approved",
    blurb: "Restock tries to buy drinks from a supplier that is not on its list.",
    steps: [buy("restock", UNLISTED_SELLER, "drinks", 35_000, "Soft drinks, 60 crates")],
  },
  {
    id: "slice-used-up",
    title: "An agent uses up its own slice",
    blurb: "PriceCheck has ₦20,000 to spend. Its third order is refused even though the shop has plenty left.",
    steps: [
      buy("pricecheck", "Alaba Wholesale", "groceries", 10_000, "Sample: 5 rice brands"),
      buy("pricecheck", "Alaba Wholesale", "drinks", 10_000, "Sample: 4 juice brands"),
      buy("pricecheck", "Alaba Wholesale", "groceries", 5_000, "Sample: 3 oil brands"),
    ],
  },
  {
    id: "pause-agent",
    title: "Pause one agent",
    blurb: "You pause Restock. Its next order is refused while the other agents carry on.",
    steps: [
      { kind: "pause", agent: "restock" },
      buy("restock", "Alaba Wholesale", "groceries", 20_000, "Indomie noodles, 17 cartons"),
      buy("packaging", "Yaba Packaging", "packaging", 12_000, "Nylon bags, 2,000 pcs"),
    ],
  },
  {
    id: "revoke-budget",
    title: "Revoke the whole budget",
    blurb: "You cancel the shop's permission. Every agent below it stops at once, including PriceCheck two levels down.",
    steps: [
      buy("restock", "Alaba Wholesale", "groceries", 30_000, "Peak milk, 12 cartons"),
      { kind: "revoke" },
      buy("restock", "Alaba Wholesale", "groceries", 30_000, "Peak milk, 12 cartons"),
      buy("pricecheck", "Alaba Wholesale", "groceries", 5_000, "Sample: 3 oil brands"),
    ],
  },
];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Plays a scenario on a fresh shop. `pace` is the pause between steps, in ms. */
export async function runScenario(shop: ShopSession, s: Scenario, pace = 420): Promise<void> {
  shop.reset();
  await sleep(pace);
  for (const step of s.steps) {
    if (step.kind === "order") await shop.order(step.order);
    else if (step.kind === "pause") shop.pause(step.agent);
    else shop.revokeBudget();
    await sleep(pace);
  }
}
