// src/core/core.test.ts
import { describe, expect, it } from "vitest";
import { BudgetGuard, type Order } from "./budget";
import { naira } from "./money";
import { AuthError, SimAuthority } from "./registry";
import type { ScopeEntry } from "./types";

const CTX = "levoh.shop";
const RES = "shop:order";
const OWNER = "did:sim:owner";

const scope = (o: { sellers: string[]; per: number; total: number }): ScopeEntry[] => [
  {
    resource: RES,
    actions: ["buy"],
    constraints: {
      seller: { kind: "strings", value: o.sellers },
      max_amount: { kind: "number", value: naira(o.per) },
      max_total: { kind: "number", value: naira(o.total) },
    },
  },
];

/** owner -> grant(500k, depth 2) -> ops; ops -> a (300k) and b (150k). */
const setup = () => {
  const reg = new SimAuthority();
  const ops = reg.registerAgent({ name: "ops", owner: OWNER });
  const a = reg.registerAgent({ name: "a", owner: OWNER });
  const b = reg.registerAgent({ name: "b", owner: OWNER });
  const exp = reg.now() + 86_400 * 30;
  const { grantId } = reg.createGrant({
    signer: OWNER,
    context: CTX,
    agentId: ops.agentId,
    scope: scope({ sellers: ["x", "y", "z"], per: 120_000, total: 500_000 }),
    maxDelegationDepth: 2,
    expiresAt: exp,
  });
  const da = reg.createDelegation({
    signer: ops.wallet,
    parentId: grantId,
    delegateeDid: a.wallet,
    scope: scope({ sellers: ["x", "y"], per: 80_000, total: 300_000 }),
    canDelegate: true,
    expiresAt: exp,
  }).delegationId;
  const db = reg.createDelegation({
    signer: ops.wallet,
    parentId: grantId,
    delegateeDid: b.wallet,
    scope: scope({ sellers: ["z"], per: 30_000, total: 150_000 }),
    expiresAt: exp,
  }).delegationId;
  let n = 0;
  const order = (who: "ops" | "a" | "b", seller: string, amountNaira: number): Order => {
    const p = { ops, a, b }[who];
    const ref = { ops: grantId, a: da, b: db }[who];
    return {
      orderId: `o${++n}`,
      ref,
      agentDid: p.wallet,
      agentId: p.agentId,
      context: CTX,
      resource: RES,
      action: "buy",
      amount: naira(amountNaira),
      values: { seller },
    };
  };
  return { reg, guard: new BudgetGuard(reg), order, grantId, da, db, ops, a, b, exp };
};

describe("delegation only narrows", () => {
  it("refuses a bigger per-order limit", () => {
    const { reg, grantId, ops, a, exp } = setup();
    expect(() =>
      reg.createDelegation({
        signer: ops.wallet,
        parentId: grantId,
        delegateeDid: a.wallet,
        scope: scope({ sellers: ["x"], per: 130_000, total: 100_000 }),
        expiresAt: exp,
      }),
    ).toThrowError(expect.objectContaining({ code: "SCOPE_ESCALATION" }));
  });

  it("refuses a supplier the parent does not have", () => {
    const { reg, grantId, ops, a, exp } = setup();
    expect(() =>
      reg.createDelegation({
        signer: ops.wallet,
        parentId: grantId,
        delegateeDid: a.wallet,
        scope: scope({ sellers: ["nobody"], per: 10_000, total: 10_000 }),
        expiresAt: exp,
      }),
    ).toThrowError(expect.objectContaining({ code: "SCOPE_ESCALATION" }));
  });

  it("refuses a later expiry and a dropped constraint", () => {
    const { reg, grantId, ops, a, exp } = setup();
    expect(() =>
      reg.createDelegation({
        signer: ops.wallet,
        parentId: grantId,
        delegateeDid: a.wallet,
        scope: scope({ sellers: ["x"], per: 10_000, total: 10_000 }),
        expiresAt: exp + 1,
      }),
    ).toThrowError(expect.objectContaining({ code: "SCOPE_ESCALATION" }));
    expect(() =>
      reg.createDelegation({
        signer: ops.wallet,
        parentId: grantId,
        delegateeDid: a.wallet,
        scope: [{ resource: RES, actions: ["buy"], constraints: { seller: { kind: "strings", value: ["x"] } } }],
        expiresAt: exp,
      }),
    ).toThrowError(expect.objectContaining({ code: "SCOPE_ESCALATION" }));
  });

  it("only the holder can pass authority on, and a leaf that cannot delegate stays a leaf", () => {
    const { reg, grantId, db, a, b, exp } = setup();
    expect(() =>
      reg.createDelegation({
        signer: a.wallet, // a does not hold the grant
        parentId: grantId,
        delegateeDid: b.wallet,
        scope: scope({ sellers: ["x"], per: 1_000, total: 1_000 }),
        expiresAt: exp,
      }),
    ).toThrowError(expect.objectContaining({ code: "NOT_HOLDER" }));
    expect(() =>
      reg.createDelegation({
        signer: b.wallet,
        parentId: db, // canDelegate false
        delegateeDid: a.wallet,
        scope: scope({ sellers: ["z"], per: 1_000, total: 1_000 }),
        expiresAt: exp,
      }),
    ).toThrowError(expect.objectContaining({ code: "DELEGATION_NOT_PERMITTED" }));
  });

  it("respects the depth limit", () => {
    const { reg, da, a, b, exp } = setup();
    const c = reg.registerAgent({ name: "c", owner: OWNER });
    const level2 = reg.createDelegation({
      signer: a.wallet,
      parentId: da,
      delegateeDid: b.wallet,
      scope: scope({ sellers: ["x"], per: 5_000, total: 5_000 }),
      canDelegate: true,
      expiresAt: exp,
    }).delegationId;
    expect(() =>
      reg.createDelegation({
        signer: b.wallet,
        parentId: level2,
        delegateeDid: c.wallet,
        scope: scope({ sellers: ["x"], per: 1_000, total: 1_000 }),
        expiresAt: exp,
      }),
    ).toThrowError(expect.objectContaining({ code: "DEPTH_VIOLATION" }));
  });
});

describe("revoking and pausing", () => {
  it("revoking the grant stops every slice below it", async () => {
    const { reg, guard, order, grantId, ops } = setup();
    expect((await guard.authorize(order("a", "x", 1_000))).ok).toBe(true);
    reg.revoke(grantId, OWNER);
    const r = await guard.authorize(order("a", "x", 1_000));
    expect(r).toMatchObject({ ok: false, code: "GRANT_REVOKED" });
    expect(await guard.authorize(order("ops", "x", 1_000))).toMatchObject({ ok: false, code: "GRANT_REVOKED" });
    expect(ops.agentId).toBeTruthy();
  });

  it("only the issuer can revoke, and not twice", () => {
    const { reg, da, grantId, ops } = setup();
    expect(() => reg.revoke(da, OWNER)).toThrowError(expect.objectContaining({ code: "NOT_AUTHORIZED_TO_REVOKE" }));
    reg.revoke(da, ops.wallet);
    expect(() => reg.revoke(da, ops.wallet)).toThrowError(expect.objectContaining({ code: "ALREADY_REVOKED" }));
    expect(() => reg.revoke(grantId, OWNER)).not.toThrow();
  });

  it("revoking a middle link stops the agents below it but not its siblings", async () => {
    const { reg, guard, order, da, ops } = setup();
    reg.revoke(da, ops.wallet);
    expect(await guard.authorize(order("a", "x", 1_000))).toMatchObject({ ok: false, code: "DELEGATION_REVOKED" });
    expect((await guard.authorize(order("b", "z", 1_000))).ok).toBe(true);
  });

  it("a paused agent is refused until it is resumed", async () => {
    const { reg, guard, order, a } = setup();
    reg.setAgentStatus(a.agentId, "PAUSED", OWNER);
    expect(await guard.authorize(order("a", "x", 1_000))).toMatchObject({ ok: false, code: "AGENT_NOT_ACTIVE" });
    reg.setAgentStatus(a.agentId, "ACTIVE", OWNER);
    expect((await guard.authorize(order("a", "x", 1_000))).ok).toBe(true);
  });

  it("an expired grant is refused", async () => {
    let t = 1_000_000;
    const reg = new SimAuthority(() => t);
    const ops = reg.registerAgent({ name: "ops", owner: OWNER });
    const { grantId } = reg.createGrant({
      signer: OWNER,
      context: CTX,
      agentId: ops.agentId,
      scope: scope({ sellers: ["x"], per: 1_000, total: 1_000 }),
      maxDelegationDepth: 0,
      expiresAt: t + 100,
    });
    const guard = new BudgetGuard(reg);
    const o = (id: string): Order => ({
      orderId: id, ref: grantId, agentDid: ops.wallet, agentId: ops.agentId, context: CTX, resource: RES, action: "buy",
      amount: naira(100), values: { seller: "x" },
    });
    expect((await guard.authorize(o("1"))).ok).toBe(true);
    t += 200;
    expect(await guard.authorize(o("2"))).toMatchObject({ ok: false, code: "GRANT_EXPIRED" });
  });
});

describe("scope checks", () => {
  it("names every limit an order breaks", async () => {
    const { guard, order } = setup();
    const r = await guard.authorize(order("b", "x", 40_000)); // wrong seller AND over its 30k per-order limit
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("OUT_OF_SCOPE");
      expect(r.breaches?.map((x) => x.constraint).sort()).toEqual(["max_amount", "seller"]);
    }
  });

  it("another agent cannot use a slice it does not hold", async () => {
    const { guard, order, db, b, a } = setup();
    const o = { ...order("b", "z", 1_000), ref: db, agentDid: a.wallet, agentId: a.agentId };
    expect(await guard.authorize(o)).toMatchObject({ ok: false, code: "NOT_HOLDER" });
    expect(b.agentId).toBeTruthy();
  });
});

describe("the shared budget", () => {
  it("each order passes its own limits but the shop total still stops the spending", async () => {
    const { guard, order, grantId, da, db } = setup();
    // a: 4 x 70k = 280k (limit 300k). b: 5 x 30k = 150k (limit 150k). Together 430k of 500k.
    for (let i = 0; i < 4; i++) expect((await guard.authorize(order("a", "x", 70_000))).ok).toBe(true);
    for (let i = 0; i < 5; i++) expect((await guard.authorize(order("b", "z", 30_000))).ok).toBe(true);
    expect(guard.spent(da)).toBe(naira(280_000));
    expect(guard.spent(db)).toBe(naira(150_000));
    expect(guard.spent(grantId)).toBe(naira(430_000));

    // ops buys 80k: under its 120k per-order limit, but only 70k is left in the shop budget.
    const r = await guard.authorize(order("ops", "y", 80_000));
    expect(r).toMatchObject({ ok: false, code: "BUDGET_EXCEEDED" });
    if (!r.ok) {
      expect(r.node?.id).toBe(grantId);
      expect(r.node?.remaining).toBe(naira(70_000));
    }
    expect(guard.spent(grantId)).toBe(naira(430_000)); // a refusal charges nothing

    // 70k exactly is allowed, then nothing more.
    expect((await guard.authorize(order("ops", "y", 70_000))).ok).toBe(true);
    expect(await guard.authorize(order("ops", "y", 1))).toMatchObject({ ok: false, code: "BUDGET_EXCEEDED" });
  });

  it("an agent's own slice runs out even when the shop has plenty left", async () => {
    const { guard, order, da } = setup();
    for (let i = 0; i < 3; i++) expect((await guard.authorize(order("a", "x", 80_000))).ok).toBe(true); // 240k
    const r = await guard.authorize(order("a", "x", 70_000)); // 310k > 300k
    expect(r).toMatchObject({ ok: false, code: "BUDGET_EXCEEDED" });
    if (!r.ok) {
      expect(r.node?.id).toBe(da);
      expect(r.node?.remaining).toBe(naira(60_000));
    }
  });

  it("counts a sub-agent's spending against every link above it", async () => {
    const { reg, guard, da, grantId, a, b, exp } = setup();
    const sub = reg.createDelegation({
      signer: a.wallet,
      parentId: da,
      delegateeDid: b.wallet,
      scope: scope({ sellers: ["x"], per: 10_000, total: 20_000 }),
      expiresAt: exp,
    }).delegationId;
    const o = (id: string, amt: number): Order => ({
      orderId: id, ref: sub, agentDid: b.wallet, agentId: b.agentId, context: CTX, resource: RES, action: "buy",
      amount: naira(amt), values: { seller: "x" },
    });
    expect((await guard.authorize(o("s1", 10_000))).ok).toBe(true);
    expect(guard.spent(sub)).toBe(naira(10_000));
    expect(guard.spent(da)).toBe(naira(10_000));
    expect(guard.spent(grantId)).toBe(naira(10_000));
  });

  it("refuses a repeated order id instead of charging twice", async () => {
    const { guard, order, grantId } = setup();
    const o = order("a", "x", 10_000);
    expect((await guard.authorize(o)).ok).toBe(true);
    expect(await guard.authorize(o)).toMatchObject({ ok: false, code: "REPLAY" });
    expect(guard.spent(grantId)).toBe(naira(10_000));
  });

  it("holds under a burst: orders sent at the same moment cannot all squeeze under one limit", async () => {
    const { guard, order, grantId } = setup();
    // 12 orders of 50k fired together against a 500k budget: exactly 10 may pass.
    const results = await Promise.all(Array.from({ length: 12 }, () => guard.authorize(order("ops", "x", 50_000))));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(guard.spent(grantId)).toBe(naira(500_000));
  });

  it("rejects bad amounts", async () => {
    const { guard, order } = setup();
    for (const amount of [0, -5, 1.5, Number.NaN]) {
      const r = await guard.authorize({ ...order("a", "x", 1), amount });
      expect(r).toMatchObject({ ok: false, code: "INVALID_SHAPE" });
    }
  });
});

describe("errors", () => {
  it("AuthError carries a code", () => {
    expect(new AuthError("OUT_OF_SCOPE", "x").code).toBe("OUT_OF_SCOPE");
  });
});
