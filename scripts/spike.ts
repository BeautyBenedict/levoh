// scripts/spike.ts
// Run with: npm run spike
//
// Proves the idea on MOI's devnet with the real SDK. It does two things on separate runs:
//   Run 1: makes four throwaway devnet wallets, saves them to .env.local (gitignored), and prints
//          their addresses so you can claim faucet tokens for each at https://voyage.moi.technology/faucet
//   Run 2: registers three agents, creates a grant and a depth-2 chain, runs the checks below through
//          the real SDK plus Levoh's BudgetGuard, then prints PASS or FAIL for each.
//
// Throwaway wallets only. Never put a real wallet's recovery phrase in here.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Wallet, VoyageProvider } from "js-moi-sdk";
import { Mal } from "js-mal-sdk";
import { BudgetGuard, type Order } from "../src/core/budget";
import { naira } from "../src/core/money";
import type { ScopeEntry } from "../src/core/types";
import { MalBackend } from "../src/chain/adapter";

const ENV_FILE = ".env.local";
const NAMES = ["OWNER", "OPS", "RESTOCK", "PRICECHECK"] as const;
type Name = (typeof NAMES)[number];

const CONTEXT = "levoh.shop";
const RESOURCE = "shop:order";

// ---- keys --------------------------------------------------------------------------------

function loadMnemonics(): Partial<Record<Name, string>> {
  if (!existsSync(ENV_FILE)) return {};
  const out: Partial<Record<Name, string>> = {};
  for (const line of readFileSync(ENV_FILE, "utf8").split("\n")) {
    const m = /^SPIKE_([A-Z]+)_MNEMONIC="([^"]+)"$/.exec(line.trim());
    if (m && (NAMES as readonly string[]).includes(m[1]!)) out[m[1] as Name] = m[2]!;
  }
  return out;
}

function assertEnvFileIsIgnored() {
  const r = spawnSync("git", ["check-ignore", "-q", ENV_FILE]);
  if (r.status !== 0) {
    console.error(`${ENV_FILE} is not in .gitignore, so the keys could end up on GitHub. Add a line ".env.local" to .gitignore, then run again.`);
    process.exit(1);
  }
}

async function addressOf(w: Wallet): Promise<string> {
  return (await w.getIdentifier()).toHex();
}

// ---- small helpers -------------------------------------------------------------------------

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<T>(label: string, fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await sleep(2000 * (i + 1));
    }
  }
  throw new Error(`${label} failed after ${tries} tries: ${(last as Error)?.message ?? last}`);
}

const codeOf = (e: unknown) => (e as { code?: string })?.code ?? "UNKNOWN";

const scope = (o: { sellers: string[]; categories: string[]; per: number; total: number }): ScopeEntry[] => [
  {
    resource: RESOURCE,
    actions: ["buy"],
    constraints: {
      seller: { kind: "strings", value: o.sellers },
      category: { kind: "strings", value: o.categories },
      max_amount: { kind: "number", value: naira(o.per) },
      max_total: { kind: "number", value: naira(o.total) },
    },
  },
];

// ---- main ---------------------------------------------------------------------------------

async function main() {
  const saved = loadMnemonics();
  const wallets = {} as Record<Name, Wallet>;

  if (NAMES.some((n) => !saved[n])) {
    assertEnvFileIsIgnored();
    const lines: string[] = [];
    for (const n of NAMES) {
      const w = await Wallet.createRandom();
      wallets[n] = w;
      lines.push(`SPIKE_${n}_MNEMONIC="${w.mnemonic}"`);
    }
    writeFileSync(ENV_FILE, lines.join("\n") + "\n", { mode: 0o600 });
    console.log(`Made four throwaway devnet wallets and saved them to ${ENV_FILE}.\n`);
    console.log("Claim devnet tokens for EACH address at https://voyage.moi.technology/faucet :\n");
    for (const n of NAMES) console.log(`  ${n.padEnd(11)} ${await addressOf(wallets[n])}`);
    console.log("\nThen run `npm run spike` again.");
    return;
  }

  const provider = new VoyageProvider("devnet");
  for (const n of NAMES) {
    wallets[n] = await Wallet.fromMnemonic(saved[n]!);
    wallets[n].connect(provider);
  }
  const mal = {} as Record<Name, Mal>;
  for (const n of NAMES) mal[n] = await Mal.connect(wallets[n]);
  const verifier = await Mal.connect(provider); // read-only, no key
  const guard = new BudgetGuard(new MalBackend(verifier));
  const did = (n: Name) => mal[n].did();

  const expires = Math.floor(Date.now() / 1000) + 31 * 86_400;

  // 1. Register the three agents, owned by OWNER.
  console.log("\nRegistering agents (this writes to the devnet and can take a minute)...");
  const agentId = {} as Record<"OPS" | "RESTOCK" | "PRICECHECK", string>;
  for (const n of ["OPS", "RESTOCK", "PRICECHECK"] as const) {
    // The agent's `wallet` is its own account address. The card address is a placeholder: the registry
    // stores it as given, and nothing in this spike fetches it.
    const wallet = (await addressOf(wallets[n])) as `0x${string}`;
    const created = await retry(`register ${n}`, () =>
      mal.OWNER.agents.create({
        url: `https://levoh.example/agents/${n.toLowerCase()}`,
        cardUri: `https://levoh.example/agents/${n.toLowerCase()}.json`,
        wallet,
      }),
    );
    agentId[n] = created.agentId;
  }
  check("registered three agents", Object.keys(agentId).length === 3, Object.values(agentId).join(", "));

  // 2. The shop's grant to OPS, then OPS -> RESTOCK -> PRICECHECK.
  const sellers = ["Alaba Wholesale", "Mile 12 Foods", "Yaba Packaging"];
  const categories = ["groceries", "drinks", "packaging"];
  const grant = await retry("create grant", () =>
    mal.OWNER.grants.create({
      agentId: agentId.OPS,
      context: CONTEXT,
      scope: scope({ sellers, categories, per: 120_000, total: 500_000 }),
      maxDelegationDepth: 2,
      expiresAt: expires,
    }),
  );
  const restock = await retry("delegate to RESTOCK", () =>
    mal.OPS.delegations.create({
      parentId: grant.grantId,
      delegateeDid: did("RESTOCK"),
      scope: scope({ sellers: ["Alaba Wholesale", "Mile 12 Foods"], categories: ["groceries", "drinks"], per: 80_000, total: 300_000 }),
      canDelegate: true,
      expiresAt: expires,
    }),
  );
  const pricecheck = await retry("delegate to PRICECHECK", () =>
    mal.RESTOCK.delegations.create({
      parentId: restock.delegationId,
      delegateeDid: did("PRICECHECK"),
      scope: scope({ sellers: ["Alaba Wholesale"], categories: ["groceries"], per: 10_000, total: 20_000 }),
      expiresAt: expires,
    }),
  );
  check("created a depth-2 chain", true, `${grant.grantId} > ${restock.delegationId} > ${pricecheck.delegationId}`);

  // 3. Delegation may only narrow: the SDK should refuse to write a wider one.
  try {
    await mal.RESTOCK.delegations.create({
      parentId: restock.delegationId,
      delegateeDid: did("PRICECHECK"),
      scope: scope({ sellers: ["Alaba Wholesale"], categories: ["groceries"], per: 90_000, total: 20_000 }),
      expiresAt: expires,
    });
    check("a wider slice is refused", false, "it was accepted");
  } catch (e) {
    check("a wider slice is refused", codeOf(e) === "SCOPE_ESCALATION", codeOf(e));
  }

  // 4. Orders through the budget guard, checked by the real SDK.
  let n = 0;
  const order = (who: "OPS" | "RESTOCK" | "PRICECHECK", ref: string, seller: string, category: string, amount: number): Order => ({
    orderId: `spike-${Date.now()}-${++n}`,
    ref,
    agentDid: did(who),
    agentId: agentId[who],
    context: CONTEXT,
    resource: RESOURCE,
    action: "buy",
    amount: naira(amount),
    values: { seller, category },
  });
  const run = (o: Order) => guard.authorize(o);

  const a = await run(order("RESTOCK", restock.delegationId, "Alaba Wholesale", "groceries", 70_000));
  check("a normal order is allowed", a.ok, a.ok ? "" : a.code);

  const b = await run(order("RESTOCK", restock.delegationId, "Yaba Packaging", "packaging", 10_000));
  check("an unapproved supplier is refused", !b.ok && b.code === "OUT_OF_SCOPE", b.ok ? "allowed" : b.code);

  await run(order("PRICECHECK", pricecheck.delegationId, "Alaba Wholesale", "groceries", 10_000));
  await run(order("PRICECHECK", pricecheck.delegationId, "Alaba Wholesale", "groceries", 10_000));
  const c = await run(order("PRICECHECK", pricecheck.delegationId, "Alaba Wholesale", "groceries", 5_000));
  check("a used-up slice is refused", !c.ok && c.code === "BUDGET_EXCEEDED", c.ok ? "allowed" : `${c.code}`);

  // RESTOCK has now spent 70k + 20k (PRICECHECK counts toward it). OPS spends until the shop total is near its end.
  for (let i = 0; i < 3; i++) await run(order("OPS", grant.grantId, "Mile 12 Foods", "groceries", 120_000));
  // 70k + 20k + 360k = 450k. 60k more would make 510k against the 500k shop budget.
  const d = await run(order("OPS", grant.grantId, "Mile 12 Foods", "groceries", 60_000));
  check("the shop total stops an order that is inside its own limits", !d.ok && d.code === "BUDGET_EXCEEDED", d.ok ? "allowed" : `${d.code}`);

  // 5. Pausing an agent in the registry stops it.
  await retry("pause PRICECHECK", () => mal.OWNER.agents.pause(agentId.PRICECHECK));
  const e1 = await run(order("PRICECHECK", pricecheck.delegationId, "Alaba Wholesale", "groceries", 1_000));
  check("a paused agent is refused", !e1.ok && e1.code === "AGENT_NOT_ACTIVE", e1.ok ? "allowed" : e1.code);
  await retry("resume PRICECHECK", () => mal.OWNER.agents.resume(agentId.PRICECHECK));

  // 6. Revoking the grant ends everything below it, two levels down included.
  await retry("revoke the grant", () => mal.OWNER.grants.revoke(grant.grantId));
  const f1 = await run(order("RESTOCK", restock.delegationId, "Alaba Wholesale", "groceries", 1_000));
  const f2 = await run(order("PRICECHECK", pricecheck.delegationId, "Alaba Wholesale", "groceries", 1_000));
  check("revoking the grant stops RESTOCK", !f1.ok && f1.code === "GRANT_REVOKED", f1.ok ? "allowed" : f1.code);
  check("revoking the grant stops PRICECHECK two levels down", !f2.ok && f2.code === "GRANT_REVOKED", f2.ok ? "allowed" : f2.code);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error("\nThe spike stopped:", (e as Error).message ?? e);
  console.error("If this is the first run on the devnet, paste this whole message back so the script can be fixed.");
  process.exitCode = 1;
});
