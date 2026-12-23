// src/core/types.ts
// Shapes mirror js-mal-sdk 0.1.0-rc3 so SDK objects can be passed straight through.
// Money everywhere is a whole number of kobo (the SDK only accepts non-negative integers).

export type AuthorityId = string; // `grt_<issuer>_<n>` or `del_<issuer>_<n>`

export type ConstraintValue =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "strings"; readonly value: readonly string[] }
  | { readonly kind: "numbers"; readonly value: readonly number[] }
  | { readonly kind: "ref"; readonly value: string };

export interface ScopeEntry {
  readonly resource: string;
  readonly actions: readonly string[];
  readonly constraints: Readonly<Record<string, ConstraintValue>>;
}

export type RecordStatus = "active" | "revoked" | "expired";

export interface Grant {
  readonly grantId: string;
  readonly context: string;
  readonly grantorDid: string;
  readonly grantees: readonly string[];
  readonly scope: readonly ScopeEntry[];
  readonly maxDelegationDepth: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly revokedAt: number | null;
}

export interface Delegation {
  readonly delegationId: string;
  readonly grantId: string;
  readonly parentId: AuthorityId;
  readonly depth: number;
  readonly delegatorDid: string;
  readonly delegateeDid: string;
  readonly scope: readonly ScopeEntry[];
  readonly canDelegate: boolean;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly revokedAt: number | null;
}

export interface ResolvedAuthority {
  readonly grantId: string;
  readonly context: string;
  readonly grantorDid: string;
  readonly actorBinding: readonly string[];
  readonly scope: readonly ScopeEntry[];
  readonly maxDelegationDepth: number;
  readonly expiresAt: number;
  /** Leaf first, the grant last. */
  readonly chain: readonly AuthorityId[];
}

export type AgentStatus = "ACTIVE" | "PAUSED" | "DEPRECATED";

export interface AgentProfile {
  readonly agentId: string;
  readonly owner: string;
  readonly wallet: string;
  readonly name: string;
  readonly status: AgentStatus;
}

export interface AuthorizeRequest {
  readonly ref: string;
  readonly agentDid: string;
  readonly context: string;
  readonly resource: string;
  readonly action: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly agentId?: string;
}

export interface Breach {
  readonly constraint: string;
  readonly reason: string;
}

/** The SDK's error codes, plus the two this project adds. */
export type ErrorCode =
  | "INVALID_SHAPE"
  | "UNKNOWN_PARENT"
  | "PARENT_REVOKED"
  | "PARENT_EXPIRED"
  | "NOT_HOLDER"
  | "DEPTH_VIOLATION"
  | "DELEGATION_NOT_PERMITTED"
  | "SCOPE_ESCALATION"
  | "NOT_AUTHORIZED_TO_REVOKE"
  | "ALREADY_REVOKED"
  | "UNKNOWN_GRANT"
  | "UNKNOWN_DELEGATION"
  | "GRANT_REVOKED"
  | "GRANT_EXPIRED"
  | "DELEGATION_REVOKED"
  | "DELEGATION_EXPIRED"
  | "BROKEN_CHAIN"
  | "CONTEXT_MISMATCH"
  | "OUT_OF_SCOPE"
  | "AGENT_NOT_REGISTERED"
  | "AGENT_NOT_ACTIVE"
  | "BUDGET_EXCEEDED" // added by Levoh: a shared total on the chain would be passed
  | "REPLAY"; // added by Levoh: this order id was already paid

export type AuthorizeResult =
  | { readonly ok: true; readonly authority: ResolvedAuthority; readonly agent: AgentProfile | null }
  | { readonly ok: false; readonly code: ErrorCode; readonly reason: string; readonly breaches?: readonly Breach[] };

/** What the budget guard needs from an authority layer: the simulation, or the real SDK via src/chain. */
export interface AuthorityBackend {
  resolve(ref: string): Promise<ResolvedAuthority>;
  authorize(request: AuthorizeRequest): Promise<AuthorizeResult>;
  /** The scope and expiry stored on one grant or delegation. */
  nodeScope(id: AuthorityId): Promise<{ readonly scope: readonly ScopeEntry[]; readonly expiresAt: number }>;
}
