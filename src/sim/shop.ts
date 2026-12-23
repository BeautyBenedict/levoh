// src/sim/shop.ts
// The demo shop: one owner, four agents, and a chain of permissions between them.
//
//   Adaeze (owner)
//     └─ grant: ₦500,000 for the month, up to ₦120,000 an order ........ Stocky (runs the shop)
//          ├─ slice: ₦300,000, up to ₦80,000 an order ................... Restock
//          │    └─ slice: ₦20,000, up to ₦10,000 an order ............... PriceCheck
//          └─ slice: ₦150,000, up to ₦30,000 an order ................... Packaging
//
// The slices add up to ₦470,000 of the ₦500,000. Stocky can also buy directly, so ANY mix of agents
// can reach the shop's total. The BudgetGuard is what stops that.

import { BudgetGuard, type GuardResult } from "../core/budget";
import { formatNaira, naira } from "../core/money";
import { SimAuthority } from "../core/registry";
import type { ErrorCode, ScopeEntry } from "../core/types";

export const CONTEXT = "levoh.shop";
export const RESOURCE = "shop:order";
export const ACTION = "buy";

export const SHOP = { name: "Adaeze Provisions", place: "Yaba, Lagos", month: "December" } as const;
export const SELLERS = ["Alaba Wholesale", "Mile 12 Foods", "Yaba Packaging", "Ikeja Cleaning Supplies"] as const;
/** Not on anyone's list: used to show a refusal. */
export const UNLISTED_SELLER = "Mushin Cash-and-Carry";
export const CATEGORIES = ["groceries", "drinks", "toiletries", "packaging", "cleaning"] as const;

export type AgentKey = "stocky" | "restock" | "packaging" | "pricecheck";

export interface AgentInfo {
  readonly key: AgentKey;
  readonly name: string;
  readonly role: string;
  readonly parent: AgentKey | null;
  readonly depth: number; // 0 = holds the shop's own grant
  readonly sellers: readonly string[];
  readonly categories: readonly string[];
  readonly perOrder: number; // kobo
  readonly total: number; // kobo
}

const AGENTS: readonly AgentInfo[] = [
  {
    key: "stocky",
    name: "Stocky",
    role: "Runs the shop's buying",
    parent: null,
    depth: 0,
    sellers: SELLERS,
    categories: CATEGORIES,
    perOrder: naira(120_000),
    total: naira(500_000),
  },
  {
    key: "restock",
    name: "Restock",
    role: "Keeps shelves full",
    parent: "stocky",
    depth: 1,
    sellers: ["Alaba Wholesale", "Mile 12 Foods"],
    categories: ["groceries", "drinks", "toiletries"],
    perOrder: naira(80_000),
    total: naira(300_000),
  },
  {
    key: "packaging",
    name: "Packaging",
    role: "Bags, boxes and wrap",
    parent: "stocky",
    depth: 1,
    sellers: ["Yaba Packaging"],
    categories: ["packaging"],
    perOrder: naira(30_000),
    total: naira(150_000),
  },
  {
    key: "pricecheck",
    name: "PriceCheck",
    role: "Buys small samples to compare prices",
    parent: "restock",
    depth: 2,
    sellers: ["Alaba Wholesale"],
    categories: ["groceries", "drinks"],
    perOrder: naira(10_000),
    total: naira(20_000),
  },
];

const scopeFor = (a: AgentInfo): ScopeEntry[] => [
  {
    resource: RESOURCE,
    actions: [ACTION],
    constraints: {
      seller: { kind: "strings", value: a.sellers },
      category: { kind: "strings", value: a.categories },
      max_amount: { kind: "number", value: a.perOrder },
      max_total: { kind: "number", value: a.total },
    },
  },
];

export interface LedgerEntry {
  readonly id: number;
  readonly at: number;
  readonly agent: AgentKey;
  readonly item: string;
  readonly seller: string;
  readonly category: string;
  readonly amount: number;
  readonly paid: boolean;
  readonly code?: ErrorCode;
  readonly reason: string;
  /** Short names of the links this order was checked against, agent first. */
  readonly chain: readonly string[];
  /** For a budget refusal: whose total it hit and what was left. */
  readonly hit?: { readonly agent: AgentKey | "shop"; readonly remaining: number };
  readonly breaches?: readonly { constraint: string; reason: string }[];
}

export interface AgentRow extends AgentInfo {
  readonly spent: number;
  readonly status: "active" | "paused" | "revoked";
  readonly authorityId: string;
}

export interface Snapshot {
  readonly shop: typeof SHOP;
  readonly budget: number;
  readonly spent: number;
  readonly remaining: number;
  readonly revoked: boolean;
  readonly agents: readonly AgentRow[];
  readonly entries: readonly LedgerEntry[];
  /** Total of the slices handed out, which can be more than the budget. */
  readonly allocated: number;
  /** Bumps each time an order is refused for the budget, so the bar can react. */
  readonly bump: number;
}

export interface OrderInput {
  readonly agent: AgentKey;
  readonly seller: string;
  readonly category: string;
  readonly amountNaira: number;
  readonly item: string;
}

export class ShopSession {
  private registry!: SimAuthority;
  private guard!: BudgetGuard;
  private owner = "did:sim:owner-adaeze";
  private ids = new Map<AgentKey, string>(); // agent -> authority id it presents
  private agentIds = new Map<AgentKey, string>(); // agent -> registry id
  private entries: LedgerEntry[] = [];
  private entrySeq = 0;
  private bump = 0;
  private listeners = new Set<() => void>();
  private snap!: Snapshot;

  constructor() {
    this.build();
  }

  // ---- store plumbing ----------------------------------------------------------------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;
  private emit() {
    this.snap = this.compute();
    for (const fn of this.listeners) fn();
  }

  // ---- setup ----------------------------------------------------------------------------

  private build() {
    this.registry = new SimAuthority();
    this.guard = new BudgetGuard(this.registry);
    this.ids.clear();
    this.agentIds.clear();
    this.entries = [];
    this.bump = 0;
    this.revokedFlag = false;

    const month = 31 * 86_400;
    const expires = this.registry.now() + month;
    for (const a of AGENTS) {
      this.agentIds.set(a.key, this.registry.registerAgent({ name: a.name, owner: this.owner }).agentId);
    }
    const stocky = AGENTS[0]!;
    const { grantId } = this.registry.createGrant({
      signer: this.owner,
      context: CONTEXT,
      agentId: this.agentIds.get("stocky")!,
      scope: scopeFor(stocky),
      maxDelegationDepth: 2,
      expiresAt: expires,
    });
    this.ids.set("stocky", grantId);
    for (const a of AGENTS.slice(1)) {
      const parent = AGENTS.find((p) => p.key === a.parent)!;
      const { delegationId } = this.registry.createDelegation({
        signer: this.did(parent.key),
        parentId: this.ids.get(parent.key)!,
        delegateeDid: this.did(a.key),
        scope: scopeFor(a),
        canDelegate: a.key === "restock",
        expiresAt: expires,
      });
      this.ids.set(a.key, delegationId);
    }
    this.emit();
  }

  private did(key: AgentKey) {
    return this.registry.agent(this.agentIds.get(key)!)!.wallet;
  }

  reset() {
    this.build();
  }

  // ---- actions ---------------------------------------------------------------------------

  async order(input: OrderInput): Promise<LedgerEntry> {
    const amount = naira(input.amountNaira);
    const agentId = this.agentIds.get(input.agent)!;
    const result = await this.guard.authorize({
      orderId: `ord_${Date.now().toString(36)}_${this.entrySeq + 1}`,
      ref: this.ids.get(input.agent)!,
      agentDid: this.did(input.agent),
      agentId,
      context: CONTEXT,
      resource: RESOURCE,
      action: ACTION,
      amount,
      values: { seller: input.seller, category: input.category },
    });
    const entry = this.record(input, amount, result);
    this.entries = [entry, ...this.entries];
    if (!entry.paid && entry.code === "BUDGET_EXCEEDED") this.bump++;
    this.emit();
    return entry;
  }

  pause(agent: AgentKey) {
    this.registry.setAgentStatus(this.agentIds.get(agent)!, "PAUSED", this.owner);
    this.emit();
  }
  resume(agent: AgentKey) {
    this.registry.setAgentStatus(this.agentIds.get(agent)!, "ACTIVE", this.owner);
    this.emit();
  }
  /** Revoking the shop's grant ends every slice below it. */
  revokeBudget() {
    this.registry.revoke(this.ids.get("stocky")!, this.owner);
    this.revokedFlag = true;
    this.emit();
  }

  // ---- reading ------------------------------------------------------------------------------

  private shortName(id: string): string {
    for (const [key, authority] of this.ids) {
      if (authority === id) return key === "stocky" ? "shop budget" : AGENTS.find((a) => a.key === key)!.name;
    }
    return id;
  }

  private record(input: OrderInput, amount: number, r: GuardResult): LedgerEntry {
    const base = {
      id: ++this.entrySeq,
      at: Date.now(),
      agent: input.agent,
      item: input.item,
      seller: input.seller,
      category: input.category,
      amount,
    };
    if (r.ok) {
      return { ...base, paid: true, reason: "Within every limit on the chain.", chain: r.authority.chain.map((c) => this.shortName(c)) };
    }
    const hitKey = r.node ? this.keyOf(r.node.id) : undefined;
    return {
      ...base,
      paid: false,
      code: r.code,
      reason: r.reason,
      chain: (r.chain ?? [this.ids.get(input.agent)!]).map((c) => this.shortName(c)),
      breaches: r.breaches,
      hit: r.node && hitKey ? { agent: hitKey === "stocky" ? "shop" : hitKey, remaining: r.node.remaining ?? 0 } : undefined,
    };
  }

  private keyOf(id: string): AgentKey | undefined {
    for (const [key, authority] of this.ids) if (authority === id) return key;
    return undefined;
  }

  private compute(): Snapshot {
    const revoked = this.revokedFlag;
    const rows: AgentRow[] = AGENTS.map((a) => {
      const profile = this.registry.agent(this.agentIds.get(a.key)!)!;
      return {
        ...a,
        spent: this.guard.spent(this.ids.get(a.key)!),
        status: revoked ? "revoked" : profile.status === "PAUSED" ? "paused" : "active",
        authorityId: this.ids.get(a.key)!,
      };
    });
    const root = rows[0]!;
    const allocated = rows.filter((r) => r.parent === "stocky").reduce((s, r) => s + r.total, 0);
    return {
      shop: SHOP,
      budget: root.total,
      spent: root.spent,
      remaining: Math.max(0, root.total - root.spent),
      revoked,
      agents: rows,
      entries: this.entries,
      allocated,
      bump: this.bump,
    };
  }

  private revokedFlag = false;
}

export { formatNaira };
