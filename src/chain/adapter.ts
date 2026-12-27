// src/chain/adapter.ts
// Plugs the real MOI authority layer (js-mal-sdk) into BudgetGuard.
// NOT run against a live network yet: see scripts/spike.ts, which does that and reports each check.

import type { Mal } from "js-mal-sdk";
import type {
  AuthorityBackend,
  AuthorityId,
  AuthorizeRequest,
  AuthorizeResult,
  ResolvedAuthority,
  ScopeEntry,
} from "../core/types";

const missing = (id: string) =>
  Object.assign(new Error(`${id} does not exist`), {
    code: id.startsWith("del_") ? "UNKNOWN_DELEGATION" : "UNKNOWN_GRANT",
  });

/** A read-only client is enough: `Mal.connect(provider)`. Nothing here signs anything. */
export class MalBackend implements AuthorityBackend {
  constructor(private readonly mal: Mal) {}

  resolve(ref: string): Promise<ResolvedAuthority> {
    return this.mal.resolve(ref) as Promise<ResolvedAuthority>;
  }

  authorize(request: AuthorizeRequest): Promise<AuthorizeResult> {
    return this.mal.authorize(request) as Promise<AuthorizeResult>;
  }

  async nodeScope(id: AuthorityId): Promise<{ scope: readonly ScopeEntry[]; expiresAt: number }> {
    const rec = id.startsWith("del_") ? await this.mal.delegations.get(id) : await this.mal.grants.get(id);
    if (!rec) throw missing(id);
    return { scope: rec.scope as readonly ScopeEntry[], expiresAt: rec.expiresAt };
  }
}
