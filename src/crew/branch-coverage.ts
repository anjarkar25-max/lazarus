// Live AST Branch-Coverage Proof (V21).
//
// `instrumentBranches` finds every conditional branch of a piece of JavaScript with Acorn and inserts a counter at each one, by source
// position (so line numbers never move). `measureBranchCoverage` runs the instrumented code inside the sandbox over fast-check inputs and
// sums the exact hit counts. The counters live in the probe's own vm context: the host never executes the code.
import { parse } from "acorn";
import * as fc from "fast-check";
import type * as ESTree from "estree";
import { buildBoundaryCorpus, buildRecordArbitrary } from "../fuzzer/differential.js";
import type { InputSchema } from "../fuzzer/types.js";
import type { ProbeExecutor } from "../sandbox/types.js";
import { encodeTagged } from "../sandbox/tagged.js";
import { EXPLOIT_PAYLOAD } from "./security-exorcist.js";

export type BranchKind = "if-consequent" | "if-alternate" | "ternary" | "logical" | "loop" | "switch-case" | "catch";

export interface BranchSite {
  readonly id: string;
  readonly kind: BranchKind;
  /** 1-based line where the branch starts. */
  readonly line: number;
}

export interface BranchHit extends BranchSite {
  readonly hits: number;
}

export interface BranchCoverage {
  readonly totalBranches: number;
  readonly hitBranches: number;
  /** 0 to 100, one decimal at most; 100 when there are no branches at all. */
  readonly percentage: number;
  /** Lines whose branches were all hit. */
  readonly coveredLines: number[];
  /** Lines with at least one branch that was never hit. */
  readonly uncoveredLines: number[];
  readonly branches: BranchHit[];
}

export interface Instrumented {
  readonly code: string;
  readonly branches: BranchSite[];
}

/** Name of the counter array inside the probe's vm context. */
export const COUNTER_NAME = "__lzB";
/** Fast-check samples and boundary inputs a measurement runs (deterministic for a given seed). */
export const COVERAGE_SAMPLES = 120;
export const COVERAGE_BOUNDARY = 24;

interface Insertion {
  readonly at: number;
  readonly text: string;
  /** A closer: at one offset the outermost closer must end up rightmost. */
  readonly closer?: boolean;
}
interface Positioned {
  start: number;
  end: number;
  loc?: { start: { line: number } };
}
const at = (n: ESTree.Node): Positioned => n as unknown as Positioned;

function parseScript(source: string): ESTree.Program | undefined {
  try {
    return parse(source, { ecmaVersion: "latest", sourceType: "script", locations: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true }) as unknown as ESTree.Program;
  } catch {
    return undefined;
  }
}

function visit(node: unknown, fn: (n: ESTree.Node) => void): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) visit(child, fn);
    return;
  }
  const record = node as Record<string, unknown>;
  if (typeof record["type"] === "string") fn(node as ESTree.Node);
  for (const [key, value] of Object.entries(record)) {
    if (key === "loc") continue;
    if (value !== null && typeof value === "object") visit(value, fn);
  }
}

/** The arguments of the Studio harness call `(function f(a) { ... })(typeof a !== "undefined" ? a : undefined)`: never branches of the specimen. */
function harnessArguments(program: ESTree.Program): Set<ESTree.Node> {
  const skipped = new Set<ESTree.Node>();
  const last = program.body[program.body.length - 1];
  if (last?.type !== "ExpressionStatement" || last.expression.type !== "CallExpression" || last.expression.callee.type !== "FunctionExpression") return skipped;
  for (const arg of last.expression.arguments) {
    if (arg.type !== "ConditionalExpression") continue;
    const { test, consequent, alternate } = arg;
    const name = consequent.type === "Identifier" ? consequent.name : undefined;
    const isGuard = test.type === "BinaryExpression" && test.operator === "!==" && test.left.type === "UnaryExpression" && test.left.operator === "typeof" && test.left.argument.type === "Identifier" && test.left.argument.name === name && test.right.type === "Literal" && test.right.value === "undefined";
    if (isGuard && alternate.type === "Identifier" && alternate.name === "undefined") skipped.add(arg);
  }
  return skipped;
}

/** Instruments every conditional branch of `source`. Source that does not parse yields no branches and the code unchanged. */
export function instrumentBranches(source: string): Instrumented {
  const program = parseScript(source);
  if (program === undefined) return { code: source, branches: [] };
  const branches: BranchSite[] = [];
  const insertions: Insertion[] = [];
  const add = (kind: BranchKind, line: number): string => {
    const id = `b${branches.length}`;
    branches.push({ id, kind, line });
    return `${COUNTER_NAME}[${branches.length - 1}]++`;
  };
  const lineOf = (n: ESTree.Node): number => at(n).loc?.start.line ?? 1;
  const harness = harnessArguments(program);
  /** A statement arm: `{ counter; ...}` for a block (counter right after the brace), or a block around a single statement. */
  const arm = (kind: BranchKind, body: ESTree.Node): void => {
    const p = at(body);
    if (body.type === "BlockStatement") {
      insertions.push({ at: p.start + 1, text: ` ${add(kind, lineOf(body))};` });
    } else {
      insertions.push({ at: p.start, text: `{ ${add(kind, lineOf(body))}; ` });
      insertions.push({ at: p.end, text: " }", closer: true });
    }
  };
  /** An expression arm: `(counter, expr)`. */
  const exprArm = (kind: BranchKind, expr: ESTree.Node): void => {
    const p = at(expr);
    insertions.push({ at: p.start, text: `(${add(kind, lineOf(expr))}, ` });
    insertions.push({ at: p.end, text: ")", closer: true });
  };
  visit(program, (n) => {
    switch (n.type) {
      case "IfStatement":
        arm("if-consequent", n.consequent);
        if (n.alternate !== null && n.alternate !== undefined) arm("if-alternate", n.alternate);
        break;
      case "ConditionalExpression":
        // The `typeof a !== "undefined" ? a : undefined` arguments the Studio wraps around a snippet are the harness, not the specimen.
        if (harness.has(n)) break;
        exprArm("ternary", n.consequent);
        exprArm("ternary", n.alternate);
        break;
      case "LogicalExpression":
        exprArm("logical", n.right);
        break;
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "WhileStatement":
      case "DoWhileStatement":
        arm("loop", n.body);
        break;
      case "SwitchCase": {
        const p = at(n);
        const from = n.test === null || n.test === undefined ? p.start : at(n.test).end;
        const colon = source.indexOf(":", from);
        if (colon >= 0) insertions.push({ at: colon + 1, text: ` ${add("switch-case", lineOf(n))};` });
        break;
      }
      case "CatchClause":
        arm("catch", n.body);
        break;
      default:
    }
  });
  // Descending positions keep earlier offsets valid. At one offset the outermost opener goes leftmost and the outermost closer rightmost.
  const ordered = insertions.map((ins, i) => ({ ins, i })).sort((a, b) => b.ins.at - a.ins.at || (a.ins.closer === true ? a.i - b.i : b.i - a.i));
  let code = source;
  for (const { ins } of ordered) code = code.slice(0, ins.at) + ins.text + code.slice(ins.at);
  return { code, branches };
}

/** The probe source: counters, the instrumented code evaluated inside the context (a throw still keeps the hits), then the counters as the value. */
export function coverageProbe(instrumented: Instrumented, prelude = ""): string {
  const zeros = `[${instrumented.branches.map(() => "0").join(",")}]`;
  return `${prelude}var ${COUNTER_NAME} = ${zeros}; try { eval(${JSON.stringify(instrumented.code)}); } catch (__lzE) {} ${COUNTER_NAME};`;
}

/** Folds per-branch hit counts into the payload that the API, the certificate and the report share. */
export function summarizeCoverage(sites: readonly BranchSite[], hits: readonly number[]): BranchCoverage {
  const branches: BranchHit[] = sites.map((s, i) => ({ id: s.id, kind: s.kind, line: s.line, hits: hits[i] ?? 0 }));
  const hitBranches = branches.filter((b) => b.hits > 0).length;
  const lines = [...new Set(branches.map((b) => b.line))].sort((a, b) => a - b);
  const covered = (line: number): boolean => branches.filter((b) => b.line === line).every((b) => b.hits > 0);
  return {
    totalBranches: branches.length,
    hitBranches,
    percentage: branches.length === 0 ? 100 : Math.round((hitBranches / branches.length) * 1000) / 10,
    coveredLines: lines.filter(covered),
    uncoveredLines: lines.filter((l) => !covered(l)),
    branches,
  };
}

export interface MeasureOptions {
  readonly code: string;
  readonly schema: InputSchema;
  readonly executor: ProbeExecutor;
  readonly seed?: number;
}

/** One probe of a measurement: the context values and, for the exploit corpus, a prelude that builds a `json` input inside the vm. */
export interface CoverageInput {
  readonly context: Record<string, unknown>;
  readonly prelude: string;
}

const NEUTRAL: Readonly<Record<string, unknown>> = { integer: 1, number: 1, string: "x", boolean: true, json: {} };
/** Payloads that carry `__proto__` and `constructor` keys as own properties (JSON.parse does that; an object literal does not). */
const EXPLOIT_PAYLOADS: readonly string[] = [EXPLOIT_PAYLOAD, '{"constructor":{"prototype":{"polluted":true}}}'];

/**
 * Inputs of a measurement: fast-check samples from the seed, the deterministic boundary corpus, and the Security Exorcist's exploit payloads
 * (one `json` input at a time), so a prototype-pollution guard is exercised too.
 */
export function coverageInputs(schema: InputSchema, seed: number | undefined): CoverageInput[] {
  const sampled = fc.sample(buildRecordArbitrary(schema), { numRuns: COVERAGE_SAMPLES, ...(seed !== undefined ? { seed } : {}) });
  const plain = [...sampled, ...buildBoundaryCorpus(schema, COVERAGE_BOUNDARY)].map((context) => ({ context, prelude: "" }));
  const neutral = Object.fromEntries(Object.entries(schema).map(([name, kind]) => [name, NEUTRAL[kind] ?? null]));
  const exploits = Object.entries(schema)
    .filter(([, kind]) => kind === "json")
    .flatMap(([name]) => EXPLOIT_PAYLOADS.map((payload) => ({ context: neutral, prelude: `var ${name} = JSON.parse(${JSON.stringify(payload)}); ` })));
  return [...plain, ...exploits];
}

/**
 * Runs the instrumented code in the sandbox once per input and sums the counters. Returns undefined when the code has no branch or does not
 * parse as a script (nothing is claimed then).
 */
export async function measureBranchCoverage(options: MeasureOptions): Promise<BranchCoverage | undefined> {
  const instrumented = instrumentBranches(options.code);
  if (instrumented.branches.length === 0) return undefined;
  const probe = coverageProbe(instrumented);
  const totals = instrumented.branches.map(() => 0);
  for (const input of coverageInputs(options.schema, options.seed)) {
    try {
      const code = input.prelude === "" ? probe : coverageProbe(instrumented, input.prelude);
      const res = await options.executor.run({ code, context: encodeTagged(input.context) as Record<string, unknown>, encoding: "tagged" });
      const counters: unknown = res.output;
      if (Array.isArray(counters)) counters.forEach((value, i) => { if (typeof value === "number" && i < totals.length) totals[i] = (totals[i] ?? 0) + value; });
    } catch {
      // A probe the sandbox refused (timeout, memory) contributes no hits; it never counts as coverage.
    }
  }
  return summarizeCoverage(instrumented.branches, totals);
}
