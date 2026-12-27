# Levoh

**Spending limits that hold across a whole team of AI agents.** Built on MOI's authority layer for the MOI DevX Hackathon.

## The problem

A shop owner wants an AI agent to handle restocking, but won't hand it a bank card. So the owner gives one agent a monthly budget. That agent hands smaller slices to other agents (one for restocking, one for packaging, one that buys price samples), and those can pass slices on again.

MOI already does the hard part: it proves every link in that chain, only lets a slice get narrower, and lets the owner revoke or pause any of it. But a limit in MOI's SDK is checked one order at a time. Nothing adds up what the whole chain has spent.

So this happens: the budget is ₦500,000, three agents each stay inside their own limits, and the shop still overspends. Every single order looked fine.

## What Levoh adds

`BudgetGuard` (in `src/core/budget.ts`) sits in front of MOI's `authorize` and keeps a running total for **every link in the chain**. An order is refused if it would push any link past its own `max_total`, whichever agent placed it and however far down the chain it sits.

```
Adaeze (owner)
  grant: ₦500,000 for the month, up to ₦120,000 an order ........ Stocky
    slice: ₦300,000, up to ₦80,000 an order ...................... Restock
      slice: ₦20,000, up to ₦10,000 an order ..................... PriceCheck
    slice: ₦150,000, up to ₦30,000 an order ...................... Packaging
```

In the demo story, Restock, Packaging and PriceCheck each spend inside their own limits. Then Stocky orders ₦60,000, under its own ₦120,000 limit, and is refused because the shop has ₦50,000 left. MOI alone would have allowed it.

How the work is split:

| | MOI's SDK | Levoh's guard |
|---|---|---|
| Who may act, and under which slice | yes | |
| A slice can only get narrower | yes | |
| Revoke or pause stops everything below | yes | |
| Per-order limits, supplier and category lists | yes | |
| Total spent across the whole chain | | yes |
| A repeated order id is never charged twice | | yes |
| Orders sent at the same moment can't all squeeze under one limit | | yes |

## See it

The app is a shop owner's console: the month's budget as one bar filled by who spent it, six one-tap stories (including the overspend above), pause and revoke buttons, an order desk where you can try to break the limits yourself, and a ledger that explains every refusal in plain words.

```
npm install
npm run dev
```

On a phone: open this repo on GitHub, tap **Code**, **Codespaces**, **Create codespace**, then run the two commands above in the terminal and open the forwarded port. If the repo has GitHub Pages switched on (Settings, Pages, Source: GitHub Actions), the live demo is published from `main` automatically.

## What is real and what is simulated

Be clear about this when you judge it.

- **The app runs in simulation mode.** `src/core/registry.ts` is an in-memory authority layer that follows js-mal-sdk's rules and uses its refusal codes. The screen says "Simulation" at the top. Nothing in the app is on chain.
- **The budget guard is tested.** `npm test` runs 26 tests (19 on the rules, 7 that play the demo stories): delegation can only narrow, revoke ends everything below, paused agents are refused, expiry, the shared budget, replay protection, and a burst of simultaneous orders.
- **The connection to the real SDK is written and type-checked but has not been run against a live network.** `src/chain/adapter.ts` plugs `js-mal-sdk` into the same guard. `scripts/spike.ts` runs the full flow on MOI's devnet (register agents, create a depth-2 chain, run the checks, pause, revoke) and prints PASS or FAIL for each. Until it has been run, treat the on-chain side as unproven.

To run it, you need a few devnet tokens (they are free):

```
npm run spike      # makes four throwaway wallets and prints their addresses
                   # claim tokens for each at https://voyage.moi.technology/faucet
npm run spike      # runs the checks against the devnet
```

The wallets are saved to `.env.local`, which is gitignored. The script refuses to save keys if it is not.

## Limits you should know about

- The running total lives in Levoh's guard, not on chain. MOI proves who may spend; the guard remembers how much has been spent. Anyone who verifies orders must share one guard or ledger. Anchoring the total on chain is the obvious next step.
- Slices can add up to more than the budget. That is allowed on purpose, and the root budget is what stops the spending. The screen says so when it happens.
- Amounts are whole kobo, because the SDK only accepts whole numbers.
- `js-mal-sdk` is `0.1.0-rc3`, a release candidate, so its API may change.
- Not built: owner approval for large orders, real payments, and revoking one slice from the screen (the owner can pause any agent or revoke the whole budget).

## Layout

```
src/core/budget.ts       the shared-budget guard
src/core/registry.ts     in-memory authority layer that follows the SDK's rules
src/core/scope.ts        narrowing and constraint checks
src/chain/adapter.ts     plugs the real js-mal-sdk into the guard
src/sim/                 the demo shop and its stories
src/ui/                  the console
scripts/spike.ts         the devnet check
```

## License

MIT
