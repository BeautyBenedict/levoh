// src/core/budget.ts
// The piece MOI's SDK does not have: a shared spending total across a whole chain of agents.
//
// The SDK treats a number constraint as a per-request ceiling. So with a 500,000 budget and three
// sub-agents allowed 200,000 each, every single order can pass while the shop still overspends.
// BudgetGuard keeps a running total for every link in the chain and refuses an order that would push
// ANY link past its own `max_total`, no matter which agent in the tree placed it.
//
// The chain proves who may spend (MOI). The guard remembers how much has been spent (this ledger).

import { entryFor } from "./scope";
import type {
  AuthorityBackend,
  AuthorityId,
  Breach,
  ErrorCode,
  ResolvedAuthority,
} from "./types";

export interface Order {
  /** Unique per order. A retry with the same id is refused, so a repeat never spends twice. */
  readonly orderId: string;
  /** The grant or delegation the agent presents. */
  readonly ref: string;
  readonly agentDid: string;
  readonly agentId?: string;
  readonly context: string;
  readonly resource: string;
  readonly action: string;
  /** Whole kobo. */
  readonly amount: number;
  /** The other constraint inputs, such as seller and category. Taken from the order, never from the agent's claims. */
  readonly values: Readonly<Record<string, unknown>>;
}

export interface NodeUsage {
  readonly id: AuthorityId;
  /** The `max_total` this link sets, or null when it sets none. */
  readonly limit: number | null;
  readonly spentBefore: number;
  readonly amount: number;
  readonly remaining: number | null;
}

export type GuardResult =
  | { readonly ok: true; readonly authority: ResolvedAuthority; readonly charged: readonly NodeUsage[] }
  | {
      readonly ok: false;
      readonly code: ErrorCode;
      readonly reason: string;
      readonly breaches?: readonly Breach[];
      /** For BUDGET_EXCEEDED: the link whose total would be passed. */
      readonly node?: NodeUsage;
      readonly chain?: readonly AuthorityId[];
    };

export interface GuardOptions {
  /** The constraint key that holds a link's total. Default `max_total`. */
  readonly totalKey?: string;
  /** The constraint key that holds the per-order ceiling. Default `max_amount`. */
  readonly orderKey?: string;
}

export class BudgetGuard {
  private readonly spentBy = new Map<AuthorityId, number>();
  private readonly paid = new Set<string>();
  private tail: Promise<unknown> = Promise.resolve();
  private readonly totalKey: string;
  private readonly orderKey: string;

  constructor(
    private readonly backend: AuthorityBackend,
    options: GuardOptions = {},
  ) {
    this.totalKey = options.totalKey ?? "max_total";
    this.orderKey = options.orderKey ?? "max_amount";
  }

  /** Kobo spent through this link, counting everything its sub-agents spent. */
  spent(id: AuthorityId): number {
    return this.spentBy.get(id) ?? 0;
  }

  /** Orders are decided one at a time, so two at once cannot both squeeze under the same limit. */
  authorize(order: Order): Promise<GuardResult> {
    const run = this.tail.then(() => this.decide(order));
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async decide(order: Order): Promise<GuardResult> {
    if (this.paid.has(order.orderId)) {
      return { ok: false, code: "REPLAY", reason: `order ${order.orderId} was already paid` };
    }
    if (!Number.isSafeInteger(order.amount) || order.amount <= 0) {
      return { ok: false, code: "INVALID_SHAPE", reason: "amount must be a positive whole number of kobo" };
    }

    let authority: ResolvedAuthority;
    try {
      authority = await this.backend.resolve(order.ref);
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      if (typeof code === "string") {
        return { ok: false, code: code as ErrorCode, reason: (e as Error).message };
      }
      throw e;
    }
    const chain = authority.chain;
    const leaf = chain[0]!;

    // 1. The SDK's own checks, with the running total passed in as the value of `max_total`.
    //    The leaf's total is then enforced by the SDK itself, and everything else (holder, agent,
    //    supplier, category, per-order limit) is checked in the SDK's usual order.
    const result = await this.backend.authorize({
      ref: order.ref,
      agentDid: order.agentDid,
      agentId: order.agentId,
      context: order.context,
      resource: order.resource,
      action: order.action,
      values: {
        ...order.values,
        [this.orderKey]: order.amount,
        [this.totalKey]: this.spent(leaf) + order.amount,
      },
    });
    if (!result.ok) {
      const onlyTotal =
        result.code === "OUT_OF_SCOPE" &&
        result.breaches !== undefined &&
        result.breaches.length > 0 &&
        result.breaches.every((b) => b.constraint === this.totalKey);
      if (!onlyTotal) return { ...result, chain };
      // Only the total was broken: fall through so the message names the exact link and the money left.
    }

    // 2. Every link in the chain, from the agent up to the shop's own budget.
    const usage: NodeUsage[] = [];
    for (const id of chain) {
      const { scope } = await this.backend.nodeScope(id);
      const c = entryFor(scope, order.resource, order.action)?.constraints[this.totalKey];
      const limit = c && c.kind === "number" ? c.value : null;
      const spentBefore = this.spent(id);
      const remaining = limit === null ? null : Math.max(0, limit - spentBefore);
      usage.push({ id, limit, spentBefore, amount: order.amount, remaining });
    }
    const over = usage.find((u) => u.limit !== null && u.spentBefore + u.amount > u.limit);
    if (over) {
      return {
        ok: false,
        code: "BUDGET_EXCEEDED",
        reason: `${over.id} has ${over.remaining} kobo left, the order is ${order.amount}`,
        node: over,
        chain,
      };
    }
    if (!result.ok) return { ...result, chain }; // defensive: the SDK refused for a reason we did not expect

    // 3. Charge every link at once, so the totals can never disagree with each other.
    for (const id of chain) this.spentBy.set(id, this.spent(id) + order.amount);
    this.paid.add(order.orderId);
    return { ok: true, authority: result.authority, charged: usage };
  }
}
