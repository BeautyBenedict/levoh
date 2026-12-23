// src/core/scope.ts
// The same rules js-mal-sdk applies: delegation only narrows, and a request must satisfy
// every constraint of the entry it falls in (numbers are ceilings, lists are allow-lists).

import type { Breach, ConstraintValue, ScopeEntry } from "./types";

const sameKind = (a: ConstraintValue, b: ConstraintValue) => a.kind === b.kind;

/** Numbers are ceilings, lists narrow to subsets, the rest must stay equal. */
export const constraintWithin = (child: ConstraintValue, parent: ConstraintValue): boolean => {
  if (!sameKind(child, parent)) return false;
  switch (child.kind) {
    case "number":
      return child.value <= (parent.value as number);
    case "strings":
      return child.value.every((v) => (parent.value as readonly string[]).includes(v));
    case "numbers":
      return child.value.every((v) => (parent.value as readonly number[]).includes(v));
    default:
      return child.value === parent.value;
  }
};

export interface Escalation {
  readonly path: string;
  readonly reason: string;
}

/** Where a child is wider than its parent, or null when it narrows it. */
export const findEscalation = (
  child: readonly ScopeEntry[],
  childExpiresAt: number,
  parent: readonly ScopeEntry[],
  parentExpiresAt: number,
): Escalation | null => {
  if (childExpiresAt > parentExpiresAt) return { path: "expiresAt", reason: "expires after its parent" };
  for (let i = 0; i < child.length; i++) {
    const c = child[i]!;
    const p = parent.find(
      (e) => e.resource === c.resource && c.actions.every((a) => e.actions.includes(a)),
    );
    if (!p) return { path: `scope[${i}]`, reason: `${c.resource} is not inside the parent's scope` };
    for (const [key, pv] of Object.entries(p.constraints)) {
      const cv = c.constraints[key];
      if (!cv) return { path: `scope[${i}].${key}`, reason: `drops the parent's ${key} constraint` };
      if (!constraintWithin(cv, pv)) return { path: `scope[${i}].${key}`, reason: `${key} is wider than the parent's` };
    }
  }
  return null;
};

const describe = (v: unknown) => (typeof v === "string" ? JSON.stringify(v) : String(v));

const breach = (key: string, c: ConstraintValue, v: unknown): string | null => {
  if (c.kind === "ref") return `${key} has no resolver`;
  if (v === undefined) return `${key} is missing`;
  switch (c.kind) {
    case "number":
      if (typeof v !== "number" && typeof v !== "bigint") return `${key} must be a number`;
      return v <= c.value ? null : `${key} ${describe(v)} > ${c.value}`;
    case "numbers": {
      const items = Array.isArray(v) ? v : [v];
      const bad = items.find((x) => !c.value.includes(x as number));
      return bad === undefined ? null : `${key} ${describe(bad)} is not allowed`;
    }
    case "strings": {
      const items = Array.isArray(v) ? v : [v];
      const bad = items.find((x) => !c.value.includes(x as string));
      return bad === undefined ? null : `${key} ${describe(bad)} is not allowed`;
    }
    case "string":
    case "boolean":
      return v === c.value ? null : `${key} ${describe(v)} is not ${describe(c.value)}`;
  }
};

/** Why a request falls outside `scope`, or null when it is inside. Reports every constraint broken. */
export const findBreaches = (
  scope: readonly ScopeEntry[],
  resource: string,
  action: string,
  values: Readonly<Record<string, unknown>> = {},
): { readonly reason: string; readonly breaches: readonly Breach[] } | null => {
  const entry = scope.find((e) => e.resource === resource && e.actions.includes(action));
  if (!entry) return { reason: `${action} on ${resource} is not granted`, breaches: [] };
  const breaches: Breach[] = [];
  for (const key of Object.keys(entry.constraints).sort()) {
    const why = breach(key, entry.constraints[key]!, values[key]);
    if (why) breaches.push({ constraint: key, reason: why });
  }
  return breaches.length ? { reason: breaches.map((b) => b.reason).join("; "), breaches } : null;
};

/** The entry a request falls in, for reading its limits. */
export const entryFor = (scope: readonly ScopeEntry[], resource: string, action: string) =>
  scope.find((e) => e.resource === resource && e.actions.includes(action));
