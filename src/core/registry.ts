// src/core/registry.ts
// An in-memory authority layer that follows js-mal-sdk's rules: grants, delegations that only
// narrow, revoke that ends everything below, agents that can be paused, and the same refusal codes.
// It stands in for MOI so the app runs anywhere. src/chain/adapter.ts swaps in the real SDK.

import { entryFor, findBreaches, findEscalation } from "./scope";
import type {
  AgentProfile,
  AgentStatus,
  AuthorityBackend,
  AuthorityId,
  AuthorizeRequest,
  AuthorizeResult,
  Delegation,
  ErrorCode,
  Grant,
  ResolvedAuthority,
  ScopeEntry,
} from "./types";

export class AuthError extends Error {
  readonly name = "AuthError";
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

type Mut<T> = { -readonly [K in keyof T]: T[K] };

export interface SimEvent {
  readonly at: number;
  readonly name:
    | "AgentRegistered"
    | "AgentPaused"
    | "AgentResumed"
    | "GrantCreated"
    | "DelegationCreated"
    | "GrantRevoked"
    | "DelegationRevoked";
  readonly detail: string;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

export class SimAuthority implements AuthorityBackend {
  private grants = new Map<string, Mut<Grant>>();
  private delegations = new Map<string, Mut<Delegation>>();
  private agents = new Map<string, Mut<AgentProfile>>();
  private counters = new Map<string, number>();
  readonly events: SimEvent[] = [];

  constructor(private readonly clock: () => number = () => Math.floor(Date.now() / 1000)) {}

  now(): number {
    return this.clock();
  }

  private log(name: SimEvent["name"], detail: string) {
    this.events.push({ at: this.now(), name, detail });
  }

  private nextId(prefix: "grt" | "del", issuer: string): string {
    const key = `${prefix}_${slug(issuer)}`;
    const n = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, n);
    return `${key}_${n}`;
  }

  // ---- agents ----------------------------------------------------------------------

  registerAgent(input: { name: string; owner: string }): AgentProfile {
    const agentId = `agent_${this.agents.size + 1}`;
    const profile: Mut<AgentProfile> = {
      agentId,
      owner: input.owner,
      wallet: `did:sim:agent-${slug(input.name)}`,
      name: input.name,
      status: "ACTIVE",
    };
    this.agents.set(agentId, profile);
    this.log("AgentRegistered", `${input.name} (${agentId})`);
    return { ...profile };
  }

  agent(agentId: string): AgentProfile | null {
    const a = this.agents.get(agentId);
    return a ? { ...a } : null;
  }

  setAgentStatus(agentId: string, status: AgentStatus, by: string): void {
    const a = this.agents.get(agentId);
    if (!a) throw new AuthError("AGENT_NOT_REGISTERED", `${agentId} is not registered`);
    if (a.owner !== by) throw new AuthError("NOT_HOLDER", "only the agent's owner can change its status");
    if (a.status === "DEPRECATED") throw new AuthError("AGENT_NOT_ACTIVE", `${a.name} is retired for good`);
    a.status = status;
    this.log(status === "PAUSED" ? "AgentPaused" : "AgentResumed", a.name);
  }

  // ---- grants and delegations -------------------------------------------------------

  createGrant(input: {
    signer: string;
    context: string;
    agentId: string;
    scope: readonly ScopeEntry[];
    maxDelegationDepth: number;
    expiresAt: number;
  }): { grantId: string } {
    const agent = this.agents.get(input.agentId);
    if (!agent) throw new AuthError("AGENT_NOT_REGISTERED", `${input.agentId} is not registered`);
    if (agent.status !== "ACTIVE") throw new AuthError("AGENT_NOT_ACTIVE", `${agent.name} is ${agent.status}`);
    if (input.expiresAt <= this.now()) throw new AuthError("INVALID_SHAPE", "expiresAt must be in the future");
    if (input.maxDelegationDepth < 0 || input.maxDelegationDepth > 16) {
      throw new AuthError("INVALID_SHAPE", "maxDelegationDepth must be 0 to 16");
    }
    const grantId = this.nextId("grt", input.signer);
    this.grants.set(grantId, {
      grantId,
      context: input.context,
      grantorDid: input.signer,
      grantees: [agent.wallet],
      scope: input.scope,
      maxDelegationDepth: input.maxDelegationDepth,
      createdAt: this.now(),
      expiresAt: input.expiresAt,
      revokedAt: null,
    });
    this.log("GrantCreated", `${grantId} for ${agent.name}`);
    return { grantId };
  }

  createDelegation(input: {
    signer: string;
    parentId: string;
    delegateeDid: string;
    scope: readonly ScopeEntry[];
    canDelegate?: boolean;
    expiresAt: number;
  }): { delegationId: string } {
    let parent: ResolvedAuthority;
    try {
      parent = this.resolveSync(input.parentId);
    } catch (e) {
      if (!(e instanceof AuthError)) throw e;
      const map: Partial<Record<ErrorCode, ErrorCode>> = {
        UNKNOWN_GRANT: "UNKNOWN_PARENT",
        UNKNOWN_DELEGATION: "UNKNOWN_PARENT",
        GRANT_REVOKED: "PARENT_REVOKED",
        DELEGATION_REVOKED: "PARENT_REVOKED",
        GRANT_EXPIRED: "PARENT_EXPIRED",
        DELEGATION_EXPIRED: "PARENT_EXPIRED",
      };
      throw new AuthError(map[e.code] ?? e.code, e.message);
    }
    if (!parent.actorBinding.includes(input.signer)) {
      throw new AuthError("NOT_HOLDER", `${input.signer} does not hold ${input.parentId}`);
    }
    const parentDelegation = this.delegations.get(input.parentId);
    const depth = parent.chain.length; // the parent chain has depth delegations plus the grant
    if (parent.maxDelegationDepth === 0 || (parentDelegation && !parentDelegation.canDelegate)) {
      throw new AuthError("DELEGATION_NOT_PERMITTED", `${input.parentId} cannot be passed on`);
    }
    if (depth > parent.maxDelegationDepth) {
      throw new AuthError("DEPTH_VIOLATION", `depth ${depth} is past the grant's limit of ${parent.maxDelegationDepth}`);
    }
    const esc = findEscalation(input.scope, input.expiresAt, parent.scope, parent.expiresAt);
    if (esc) throw new AuthError("SCOPE_ESCALATION", `${esc.path}: ${esc.reason}`);

    const delegationId = this.nextId("del", input.signer);
    this.delegations.set(delegationId, {
      delegationId,
      grantId: parent.grantId,
      parentId: input.parentId,
      depth,
      delegatorDid: input.signer,
      delegateeDid: input.delegateeDid,
      scope: input.scope,
      canDelegate: input.canDelegate ?? false,
      createdAt: this.now(),
      expiresAt: input.expiresAt,
      revokedAt: null,
    });
    this.log("DelegationCreated", `${delegationId} under ${input.parentId}`);
    return { delegationId };
  }

  /** Ends a grant or delegation and everything below it. Only the one who issued it can. */
  revoke(id: string, signer: string): void {
    const rec = this.grants.get(id) ?? this.delegations.get(id);
    if (!rec) throw new AuthError(id.startsWith("del_") ? "UNKNOWN_DELEGATION" : "UNKNOWN_GRANT", `${id} does not exist`);
    const issuer = "grantorDid" in rec ? rec.grantorDid : rec.delegatorDid;
    if (issuer !== signer) throw new AuthError("NOT_AUTHORIZED_TO_REVOKE", "only the issuer can revoke");
    if (rec.revokedAt !== null) throw new AuthError("ALREADY_REVOKED", `${id} is already revoked`);
    rec.revokedAt = this.now();
    this.log(id.startsWith("del_") ? "DelegationRevoked" : "GrantRevoked", id);
  }

  // ---- reading and checking ----------------------------------------------------------

  private resolveSync(ref: string): ResolvedAuthority {
    const chain: string[] = [];
    let leaf: Mut<Delegation> | undefined;
    let cur = ref;
    for (let hops = 0; hops < 64; hops++) {
      if (cur.startsWith("del_")) {
        const d = this.delegations.get(cur);
        if (!d) throw new AuthError("UNKNOWN_DELEGATION", `${cur} does not exist`);
        if (d.revokedAt !== null) throw new AuthError("DELEGATION_REVOKED", `${cur} was revoked`);
        if (d.expiresAt <= this.now()) throw new AuthError("DELEGATION_EXPIRED", `${cur} has expired`);
        chain.push(cur);
        leaf ??= d;
        cur = d.parentId;
        continue;
      }
      const g = this.grants.get(cur);
      if (!g) throw new AuthError("UNKNOWN_GRANT", `${cur} does not exist`);
      if (g.revokedAt !== null) throw new AuthError("GRANT_REVOKED", `${cur} was revoked`);
      if (g.expiresAt <= this.now()) throw new AuthError("GRANT_EXPIRED", `${cur} has expired`);
      chain.push(cur);
      return {
        grantId: g.grantId,
        context: g.context,
        grantorDid: g.grantorDid,
        actorBinding: leaf ? [leaf.delegateeDid] : g.grantees,
        scope: leaf ? leaf.scope : g.scope,
        maxDelegationDepth: g.maxDelegationDepth,
        expiresAt: leaf ? leaf.expiresAt : g.expiresAt,
        chain,
      };
    }
    throw new AuthError("BROKEN_CHAIN", "the chain is too long to follow");
  }

  async resolve(ref: string): Promise<ResolvedAuthority> {
    return this.resolveSync(ref);
  }

  async nodeScope(id: AuthorityId) {
    const rec = this.grants.get(id) ?? this.delegations.get(id);
    if (!rec) throw new AuthError(id.startsWith("del_") ? "UNKNOWN_DELEGATION" : "UNKNOWN_GRANT", `${id} does not exist`);
    return { scope: rec.scope, expiresAt: rec.expiresAt };
  }

  /** Same order as the SDK: authority, context, holder, agent, then scope. */
  async authorize(req: AuthorizeRequest): Promise<AuthorizeResult> {
    const deny = (code: ErrorCode, reason: string): AuthorizeResult => ({ ok: false, code, reason });
    let authority: ResolvedAuthority;
    try {
      authority = this.resolveSync(req.ref);
    } catch (e) {
      if (e instanceof AuthError) return deny(e.code, e.message);
      throw e;
    }
    if (req.context !== authority.context) return deny("CONTEXT_MISMATCH", `the authority is for ${authority.context}`);
    if (!authority.actorBinding.includes(req.agentDid)) {
      return deny("NOT_HOLDER", `${req.agentDid} does not hold ${authority.chain[0]}`);
    }
    if (!req.agentId) return deny("AGENT_NOT_REGISTERED", "an agentId is required");
    const agent = this.agents.get(req.agentId);
    if (!agent) return deny("AGENT_NOT_REGISTERED", `${req.agentId} is not registered`);
    if (agent.wallet !== req.agentDid) return deny("AGENT_NOT_REGISTERED", `${agent.agentId} signs with a different account`);
    if (agent.status !== "ACTIVE") return deny("AGENT_NOT_ACTIVE", `${agent.agentId} is ${agent.status}`);
    const outside = findBreaches(authority.scope, req.resource, req.action, req.values);
    if (outside) return { ok: false, code: "OUT_OF_SCOPE", reason: outside.reason, breaches: outside.breaches };
    return { ok: true, authority, agent: { ...agent } };
  }

  /** The limit a node sets for a constraint key, or null. */
  async limitAt(id: AuthorityId, resource: string, action: string, key: string): Promise<number | null> {
    const { scope } = await this.nodeScope(id);
    const c = entryFor(scope, resource, action)?.constraints[key];
    return c && c.kind === "number" ? c.value : null;
  }
}
