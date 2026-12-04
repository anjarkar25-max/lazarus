// Migration policy report. `drop-in` keeps behaviour identical (nothing to list). `hardened` lists the deliberate, reviewable behaviour changes
// a team may approve in the PR. Parse-only: the source is never executed and never rewritten here. Accidental divergence from the legacy code is
// not on this list; it stays blocked by the exact Object.is parity gate.
import { parse, type Options } from "acorn";
import type * as ESTree from "estree";
import { analyze, walk, type Node } from "../crew/ast-scope.js";
import { scanSecurity } from "../crew/security-exorcist.js";
import { scanManualReview, type ManualReviewWarning } from "./manual-review.js";

export type MigrationPolicy = "drop-in" | "hardened";
export const MIGRATION_POLICIES: readonly MigrationPolicy[] = ["drop-in", "hardened"];
export const isMigrationPolicy = (value: unknown): value is MigrationPolicy => value === "drop-in" || value === "hardened";

export type HardeningKind = "proto-pollution" | "negative-repeat" | "implicit-global";
export interface HardeningFix {
  readonly kind: HardeningKind;
  /** 1-based. */
  readonly line: number;
  readonly legacyBehavior: string;
  readonly hardenedBehavior: string;
}
export interface PolicyReport {
  readonly policy: MigrationPolicy;
  readonly manualReview: readonly ManualReviewWarning[];
  /** Approved hardening fixes (always empty for `drop-in`). */
  readonly hardening: readonly HardeningFix[];
  /** Plain-language statement of how everything else is treated. */
  readonly accidentalRegressions: string;
  /** One line per intentional breaking change, ready to paste into a PR description. Empty for `drop-in`. */
  readonly breakingChangeSummary: readonly string[];
}

const ACCIDENTAL = "Any other difference from the legacy code is an accidental regression and stays blocked by the exact Object.is parity gate.";
const OPTIONS: Options = { ecmaVersion: "latest", sourceType: "script", locations: true, allowReturnOutsideFunction: true, allowHashBang: true };
const lineOf = (n: Node): number => (n as Node & { loc?: { start: { line: number } } | null }).loc?.start.line ?? 1;

function findHardening(source: string): HardeningFix[] {
  let program: ESTree.Program;
  try {
    program = parse(source, OPTIONS) as unknown as ESTree.Program;
  } catch {
    return [];
  }
  const fixes: HardeningFix[] = [];
  const seen = new Set<string>();
  const add = (fix: HardeningFix, key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    fixes.push(fix);
  };
  for (const site of scanSecurity(source).pollution) {
    add({ kind: "proto-pollution", line: site.line, legacyBehavior: `for (${site.key} in ${site.sourceText}) copies "__proto__", "constructor" and "prototype" keys`, hardenedBehavior: "those keys and inherited keys are skipped" }, `p${site.line}`);
  }
  const guardsProto = /["']__proto__["']/.test(source);
  walk(program, (n) => {
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && n.left.computed && n.left.property.type !== "Literal" && !guardsProto) {
      add({ kind: "proto-pollution", line: lineOf(n), legacyBehavior: "a computed key write can set \"__proto__\" and reach Object.prototype", hardenedBehavior: "\"__proto__\", \"constructor\" and \"prototype\" keys are rejected" }, `p${lineOf(n)}`);
    }
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && !n.callee.computed && n.callee.property.type === "Identifier" && n.callee.property.name === "repeat") {
      const arg = n.arguments[0];
      const literal = arg !== undefined && arg.type === "Literal" && typeof arg.value === "number" && arg.value >= 0;
      if (!literal) add({ kind: "negative-repeat", line: lineOf(n), legacyBehavior: "repeat() with a negative count throws RangeError", hardenedBehavior: "the count is validated first and a negative count is treated as 0 repeats" }, `r${lineOf(n)}`);
    }
    return undefined;
  });
  for (const ref of analyze(program).references) {
    if (ref.write && ref.binding === null) {
      add({ kind: "implicit-global", line: lineOf(ref.id), legacyBehavior: `assigning "${ref.id.name}" without a declaration leaks a global`, hardenedBehavior: `"${ref.id.name}" is declared locally, so no global is created` }, `g${lineOf(ref.id)}:${ref.id.name}`);
    }
  }
  return fixes.sort((a, b) => a.line - b.line);
}

export function buildPolicyReport(source: string, policy: MigrationPolicy): PolicyReport {
  const manualReview = scanManualReview(source);
  const hardening = policy === "hardened" ? findHardening(source) : [];
  return {
    policy,
    manualReview,
    hardening,
    accidentalRegressions: ACCIDENTAL,
    breakingChangeSummary: hardening.map((f) => `BREAKING (line ${f.line}, ${f.kind}): ${f.legacyBehavior} -> ${f.hardenedBehavior}`),
  };
}
