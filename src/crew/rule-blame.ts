// Rule Blame X-Ray: for every AST rule that rewrote, or was rolled back in, a resurrection, where it acted and why.
//
// Deterministic and cheap: it re-runs the (parse-and-print only) modernizer at the levels recorded in the final candidate's
// `// ast-rules:` header, and at the default levels for the rules that were rolled back. Nothing is executed.
import type { CounterexampleReport } from "../fuzzer/types.js";
import { formatInputs, formatOutcome } from "./exact-format.js";
import { RULE_ORDER, defaultLevels, modernize, readHeaderLevels, type AppliedRewrite, type RuleId } from "./ast-modernizer.js";

export type BlameRule = RuleId | "callback-async" | "promise-async";

export interface BlameCounterexample {
  /** 1-based attempt whose fuzz run found it. */
  readonly attempt: number;
  readonly input: string;
  readonly legacyOutput: string;
  readonly modernOutput: string;
}

export interface RuleBlameEntry {
  readonly rule: BlameRule;
  readonly status: "applied" | "rolled-back";
  /** 1-based lines of the legacy source (as written) the rule acted on. */
  readonly legacyLines: number[];
  /** 1-based lines of the resurrected code (as shown, header comments included). Empty when not locatable. */
  readonly resurrectedLines: number[];
  /** Number of sites. */
  readonly sites: number;
  /** One sentence: what the rule changed, or why the Exorcist rolled it back. */
  readonly reason: string;
  /** For a rollback: the counterexample that caught it. */
  readonly counterexample?: BlameCounterexample;
  /** V24: what the rule protects against, in one sentence (the X-Ray banner shows it for an applied rule). */
  readonly hazard?: string;
}

const WHAT: Record<RuleId, string> = {
  "var-scoping": "`var` became block-scoped `let`/`const`",
  "prototype-class": "an ES5 constructor and its prototype members became a `class`",
  "arguments-rest": "`arguments` became a rest parameter",
  "apply-spread": "`.apply()` became a spread call",
  "function-arrow": "a function expression became an arrow function",
  "bitor0-trunc": "`x | 0` became `Math.trunc(x) || 0`",
  "loose-equality": "`==` became `===` where both operand types are provably equal",
  "global-leak-fix": "an undeclared global that a function assigned became a `let` of that function",
  "proto-pollution-guard": "a `for (k in src)` copy loop now skips inherited keys and `__proto__`, `constructor` and `prototype`",
  "buffer-ctor-fix": "a deprecated `new Buffer(...)` became `Buffer.alloc(size)` (zero-filled) or `Buffer.from(data)`",
  "redos-regex-fix": "a catastrophic nested regex quantifier such as `(a+)+` became the equivalent linear `(a+)`",
};

/** The hazard each rule removes, for the Studio X-Ray banner. */
export const HAZARD: Record<RuleId, string> = {
  "var-scoping": "A function-scoped `var` is hoisted above its block, so a loop variable or a closure can see a stale or shared value; `let` / `const` scope it to its block.",
  "prototype-class": "An ES5 constructor can be called without `new` and its prototype members are enumerable; a `class` enforces `new` and keeps members non-enumerable.",
  "arguments-rest": "The implicit `arguments` object aliases the parameters in sloppy mode and does not exist in arrow functions; a rest parameter is a real array.",
  "apply-spread": "`fn.apply(this, args)` accepts array-likes and `null`; a spread call is the explicit form.",
  "function-arrow": "A function expression rebinds `this` and `arguments`; an arrow function keeps the enclosing ones.",
  "bitor0-trunc": "`x | 0` wraps to int32 (-0, NaN and Infinity become 0); `Math.trunc` does not, which is why this rewrite is blamed first when a counterexample appears.",
  "loose-equality": "`==` coerces its operands (`0 == \"\"`, `null == undefined`), which hides type confusion on untrusted input (LAZ010).",
  "global-leak-fix": "An assignment to an undeclared name silently creates a global: shared mutable state in sloppy ES5 and a ReferenceError in strict ES2022 (LAZ008).",
  "proto-pollution-guard": "A `for (k in src) dst[k] = src[k]` copy loop lets `__proto__`, `constructor` and `prototype` reach Object.prototype (CWE-1321, LAZ009).",
  "buffer-ctor-fix": "`new Buffer(size)` can return uninitialized memory that holds secrets from earlier allocations (DEP0005, LAZ011); `Buffer.alloc` zero-fills.",
  "redos-regex-fix": "A nested quantifier such as `(a+)+` backtracks exponentially on a failing input, so one short string can freeze the process (CWE-1333 ReDoS, LAZ013); the linear form matches the same text.",
};

const clip = (text: string, max = 70): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
};
const unique = (n: readonly number[]): number[] => [...new Set(n.filter((x) => x > 0))].sort((a, b) => a - b);
const countLines = (text: string): number => (text.match(/\n/g) ?? []).length;

/** `counterexample` wire-form pieces as the Studio shows them elsewhere. */
export function describeCounterexample(attempt: number, cx: CounterexampleReport): BlameCounterexample {
  return { attempt, input: formatInputs(cx.inputs), legacyOutput: formatOutcome(cx.legacy), modernOutput: formatOutcome(cx.modern) };
}

/** Rule names a refine note says were rolled back, and the attempt it belongs to: `// ast-refine: attempt 2 blamed r; rolled back a (x -> y), b (...)`. */
function refineNotes(code: string): Array<{ attempt: number; blamed: string | undefined; rolledBack: string[] }> {
  const notes: Array<{ attempt: number; blamed: string | undefined; rolledBack: string[] }> = [];
  for (const m of code.matchAll(/^\/\/ ast-refine: attempt (\d+) blamed (\S+); rolled back ([^;]+);/gm)) {
    notes.push({ attempt: Number(m[1]), blamed: m[2] === "none" ? undefined : m[2], rolledBack: [...(m[3] ?? "").matchAll(/([a-z0-9-]+) \(/g)].map((x) => x[1] ?? "") });
  }
  return notes;
}

/**
 * @param counterexamples the counterexamples the Exorcist found, in order (the n-th one ended attempt n)
 */
export function computeRuleBlame(legacyCode: string, modernCode: string, counterexamples: readonly CounterexampleReport[] = []): RuleBlameEntry[] {
  const levels = readHeaderLevels(modernCode);
  if (levels === undefined) return [];
  const final = modernize(legacyCode, { levels });
  if (!final.parsed) return [];
  const original = modernize(legacyCode, { levels: defaultLevels() });

  // Where the printed code starts inside the candidate text (header comments come first).
  const at = modernCode.indexOf(final.code);
  const offset = at < 0 ? undefined : countLines(modernCode.slice(0, at));
  const modernLines = modernCode.split("\n");
  const notes = refineNotes(modernCode);

  const entries: RuleBlameEntry[] = [];
  for (const rule of RULE_ORDER) {
    const kept: Array<{ rewrite: AppliedRewrite; line: number }> = final.applied.flatMap((rewrite, i) => (rewrite.rule === rule ? [{ rewrite, line: final.resultLines?.[i] ?? 0 }] : []));
    const wanted = original.applied.filter((a) => a.rule === rule);
    if (kept.length > 0) {
      const first = kept[0]?.rewrite as AppliedRewrite;
      const limited = wanted.length > kept.length;
      entries.push({
        rule,
        status: "applied",
        hazard: HAZARD[rule],
        legacyLines: unique(kept.map((k) => k.rewrite.line)),
        resurrectedLines: offset === undefined ? [] : unique(kept.map((k) => (k.line > 0 ? k.line + offset : 0))),
        sites: kept.length,
        reason: `${WHAT[rule][0]?.toUpperCase() ?? ""}${WHAT[rule].slice(1)}${kept.length > 1 ? ` at ${kept.length} sites` : ""} (\`${clip(first.before, 40)}\` -> \`${clip(first.after, 40)}\`)${limited ? `; ${wanted.length - kept.length} riskier site(s) were rolled back` : ""}; the Exorcist found no divergence.`,
      });
      continue;
    }
    if (levels[rule] >= 1 && wanted.length > 0) {
      // Rolled back: find the counterexample behind it. The refine note of attempt k answers the counterexample of attempt k - 1.
      const note = notes.find((n) => n.rolledBack.includes(rule));
      const attempt = note !== undefined ? note.attempt - 1 : 1;
      const cx = counterexamples[attempt - 1] ?? counterexamples[0];
      const link = cx === undefined ? undefined : describeCounterexample(counterexamples[attempt - 1] !== undefined ? attempt : 1, cx);
      const blamed = note?.blamed === rule;
      const snippets = wanted.map((w) => clip(w.before, 40).replace(/\.\.\.$/, ""));
      const located = modernLines.flatMap((text, i) => (snippets.some((s) => s.length > 3 && text.includes(s)) ? [i + 1] : []));
      entries.push({
        rule,
        status: "rolled-back",
        hazard: HAZARD[rule],
        legacyLines: unique(wanted.map((w) => w.line)),
        resurrectedLines: unique(located),
        sites: wanted.length,
        reason:
          link !== undefined
            ? `Rolled back: ${WHAT[rule]} was ${blamed ? "blamed for" : "undone while repairing"} the counterexample ${clip(link.input, 50)} (legacy ${clip(link.legacyOutput, 30)}, rewrite ${clip(link.modernOutput, 30)}), so the legacy form is kept.`
            : `Rolled back: ${WHAT[rule]} did not keep exact parity, so the legacy form is kept.`,
        ...(link !== undefined ? { counterexample: link } : {}),
      });
    }
  }
  return entries;
}

/** The async passes' single-rule entry: `callback-async` (error-first) or `promise-async`. */
export function asyncBlame(rule: "callback-async" | "promise-async", args: { applied: boolean; line: number; reason: string; counterexample?: BlameCounterexample }): RuleBlameEntry {
  return { rule, status: args.applied ? "applied" : "rolled-back", legacyLines: args.line > 0 ? [args.line] : [], resurrectedLines: [], sites: 1, reason: args.reason, ...(args.counterexample !== undefined ? { counterexample: args.counterexample } : {}) };
}
