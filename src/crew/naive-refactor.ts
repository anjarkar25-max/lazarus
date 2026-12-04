// "Naive AI" rewrite: the modernization a hurried LLM typically produces, applied deterministically with acorn +
// astring (no network, no API key, no randomness). It exists to be caught: the Exorcist fuzzes it against the legacy
// code exactly as it fuzzes Lazarus's own candidates, and a divergence is reported as the trap it is. When a rewrite
// happens to be safe over the fuzzed domain, that is reported too.
import type * as ESTree from "estree";
import { parseProgram, printProgram } from "./ast-modernizer.js";
import { analyze, walk } from "./ast-scope.js";
import { leakSites } from "./purity-audit.js";

export type NaiveRule = "bitor0-floor" | "bitor0-trunc" | "bitor0-dropped" | "shift-trunc" | "double-tilde-trunc" | "strict-equality" | "nullish-strict" | "repeat-unguarded" | "number-parsefloat" | "var-to-let" | "leak-hoisted-let";

export interface NaiveRewrite {
  readonly rule: NaiveRule;
  /** Why an LLM makes this rewrite, and what it misses. */
  readonly why: string;
  readonly before: string;
  readonly after: string;
}

export interface NaiveRefactorResult {
  readonly naiveCode: string;
  readonly rewrites: NaiveRewrite[];
  /** Set when the code could not be parsed (returned unchanged). */
  readonly parseError?: string;
}

const WHY: Record<NaiveRule, string> = {
  "bitor0-floor": "`(a / b) | 0` looks like integer division, so it becomes Math.floor, which rounds toward -Infinity instead of toward zero",
  "bitor0-trunc": "`x | 0` becomes Math.trunc, which keeps -0, NaN and values beyond 32 bits that `| 0` maps to 0 or wraps",
  "bitor0-dropped": "`| 0` on an accumulation looks redundant and is removed, so the 32-bit wrap-around is lost",
  "shift-trunc": "`x >> 0` / `x >>> 0` becomes Math.trunc, losing the int32 / uint32 conversion",
  "double-tilde-trunc": "`~~x` becomes Math.trunc, losing the int32 conversion",
  "strict-equality": "`==` becomes `===`, which stops the type coercion the legacy code relied on",
  "var-to-let": "`var` becomes `let`, which changes hoisting (temporal dead zone) and per-iteration loop bindings",
  "nullish-strict": "`x == null` becomes `x === null`, which no longer matches `undefined` (a missing argument, a missing property)",
  "repeat-unguarded": "`Array(n + 1).join(s)` becomes `s.repeat(n)`, which throws a RangeError for a negative count where the legacy code returned an empty string",
  "number-parsefloat": "`Number(x)` becomes `parseFloat(x)`, which accepts a numeric prefix (\"12px\" is 12, \"\" and \"0x10\" differ) where Number gives NaN or a different value",
  "leak-hoisted-let": "the variable the legacy code leaked onto the global object is declared once with `let` at the top of the file: it compiles, but the global side effect the legacy code had is gone, and one binding is now shared by every function that assigned it",
};

type Node = ESTree.Node;
const ident = (name: string): ESTree.Identifier => ({ type: "Identifier", name });
const mathCall = (fn: "floor" | "trunc", arg: ESTree.Expression): ESTree.CallExpression => ({
  type: "CallExpression",
  callee: { type: "MemberExpression", object: ident("Math"), property: ident(fn), computed: false, optional: false },
  arguments: [arg],
  optional: false,
});
const isNull = (n: Node): boolean => n.type === "Literal" && n.value === null && !("regex" in n);
/** `Array(E + 1)` or `new Array(E + 1)`: the repeat-count idiom, returning E. */
function repeatCount(n: Node): ESTree.Expression | undefined {
  if ((n.type !== "CallExpression" && n.type !== "NewExpression") || n.callee.type !== "Identifier" || n.callee.name !== "Array") return undefined;
  const arg = n.arguments[0];
  if (n.arguments.length !== 1 || arg === undefined || arg.type !== "BinaryExpression" || arg.operator !== "+" || arg.left.type === "PrivateIdentifier") return undefined;
  return arg.right.type === "Literal" && arg.right.value === 1 ? arg.left : undefined;
}
const isZero = (n: Node): boolean => n.type === "Literal" && n.value === 0;

/** `h * 31 + c`, `h + c`, `h << 5`, `h ^ c`: arithmetic that accumulates a running value. */
function isAccumulation(n: Node): boolean {
  if (n.type !== "BinaryExpression" || !["+", "*", "<<", "^", "-"].includes(n.operator)) return false;
  let hasIdentifier = false;
  walk(n, (m) => {
    if (m.type === "Identifier") hasIdentifier = true;
    return undefined;
  });
  return hasIdentifier && (n.operator !== "-" || n.left.type === "BinaryExpression");
}

/** Replaces every own key of `target` with those of `replacement` (the parent keeps its reference). */
function replaceInPlace(target: Node, replacement: Node): void {
  const t = target as unknown as Record<string, unknown>;
  for (const key of Object.keys(t)) delete t[key];
  Object.assign(t, replacement);
}

/** Prints one expression or statement for the rewrite log. */
function show(node: Node): string {
  const program: ESTree.Program = {
    type: "Program",
    sourceType: "script",
    body: [node.type === "VariableDeclaration" ? node : { type: "ExpressionStatement", expression: node as ESTree.Expression }],
  };
  try {
    return printProgram(program, []).trim().replace(/;$/, "").replace(/\s+/g, " ");
  } catch {
    return "<unprintable>";
  }
}

export function naiveRefactor(code: string): NaiveRefactorResult {
  const parsed = parseProgram(code);
  if ("error" in parsed) return { naiveCode: code, rewrites: [], parseError: parsed.error };
  const rewrites: NaiveRewrite[] = [];
  const record = (rule: NaiveRule, node: Node, apply: () => void): void => {
    const before = show(node);
    apply();
    rewrites.push({ rule, why: WHY[rule], before, after: show(node) });
  };
  // Collect first, rewrite after: rewriting while walking would revisit the new nodes.
  const targets: Node[] = [];
  const parentOf = new Map<Node, Node | null>();
  const identifiers: Array<{ name: string; start: number }> = [];
  walk(parsed.ast, (n, parent) => {
    targets.push(n);
    parentOf.set(n, parent);
    if (n.type === "Identifier") identifiers.push({ name: n.name, start: (n as unknown as { start: number }).start });
    return undefined;
  });
  /** `var i` in a loop head or a block, read after it: `let` would make that read a ReferenceError, so a careful rewrite keeps `var`. */
  const escapesBlock = (decl: ESTree.VariableDeclaration): boolean => {
    const parent = parentOf.get(decl) ?? null;
    if (parent === null) return false;
    const scope = parent.type === "ForStatement" || parent.type === "ForInStatement" || parent.type === "ForOfStatement" || (parent.type === "BlockStatement" && parentOf.get(parent)?.type !== "FunctionDeclaration" && parentOf.get(parent)?.type !== "FunctionExpression" && parentOf.get(parent)?.type !== "ArrowFunctionExpression") ? parent : undefined;
    if (scope === undefined) return false;
    const range = scope as unknown as { start: number; end: number };
    const names = decl.declarations.flatMap((d) => (d.id.type === "Identifier" ? [d.id.name] : []));
    return identifiers.some((id) => names.includes(id.name) && (id.start < range.start || id.start >= range.end));
  };
  // Innermost first, so an outer rewrite's "before" text already shows its inner rewrites.
  for (const n of targets.reverse()) {
    if (n.type === "BinaryExpression" && n.left.type !== "PrivateIdentifier") {
      const left = n.left;
      if (n.operator === "|" && isZero(n.right)) {
        if (left.type === "BinaryExpression" && left.operator === "/") record("bitor0-floor", n, () => replaceInPlace(n, mathCall("floor", left)));
        else if (isAccumulation(left)) record("bitor0-dropped", n, () => replaceInPlace(n, { ...left }));
        else record("bitor0-trunc", n, () => replaceInPlace(n, mathCall("trunc", left)));
      } else if ((n.operator === ">>" || n.operator === ">>>") && isZero(n.right)) {
        record("shift-trunc", n, () => replaceInPlace(n, mathCall("trunc", left)));
      } else if (n.operator === "==" || n.operator === "!=") {
        const to: ESTree.BinaryOperator = n.operator === "==" ? "===" : "!==";
        record(isNull(n.right) || isNull(left) ? "nullish-strict" : "strict-equality", n, () => {
          n.operator = to;
        });
      }
    } else if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && !n.callee.computed && n.callee.property.type === "Identifier" && n.callee.property.name === "join" && n.arguments.length === 1 && n.callee.object.type !== "Super") {
      const count = repeatCount(n.callee.object);
      const fill = n.arguments[0];
      if (count !== undefined && fill !== undefined && fill.type !== "SpreadElement") {
        const call: ESTree.CallExpression = { type: "CallExpression", callee: { type: "MemberExpression", object: fill, property: ident("repeat"), computed: false, optional: false }, arguments: [count], optional: false };
        record("repeat-unguarded", n, () => replaceInPlace(n, call));
      }
    } else if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === "Number" && n.arguments.length === 1) {
      record("number-parsefloat", n, () => {
        n.callee = ident("parseFloat");
      });
    } else if (n.type === "UnaryExpression" && n.operator === "~" && n.argument.type === "UnaryExpression" && n.argument.operator === "~") {
      const inner = n.argument.argument;
      record("double-tilde-trunc", n, () => replaceInPlace(n, mathCall("trunc", inner)));
    } else if (n.type === "VariableDeclaration" && n.kind === "var" && !escapesBlock(n)) {
      record("var-to-let", n, () => {
        n.kind = "let";
      });
    }
  }
  rewrites.reverse();
  // The hurried ES5 -> ES2022 fix for an undeclared global: one `let` at the top of the file. Valid code, but the leak and its scoping are gone.
  const leaks = leakSites(analyze(parsed.ast));
  if (leaks.length > 0) {
    const names = [...new Set(leaks.map((l) => l.name))];
    parsed.ast.body.unshift({ type: "VariableDeclaration", kind: "let", declarations: names.map((name) => ({ type: "VariableDeclarator", id: ident(name), init: null })) });
    rewrites.unshift({ rule: "leak-hoisted-let", why: WHY["leak-hoisted-let"], before: `${names[0]} = ...`, after: `let ${names.join(", ")}; ... ${names[0]} = ...` });
  }
  if (rewrites.length === 0) return { naiveCode: code, rewrites };
  return { naiveCode: printProgram(parsed.ast, []).trim(), rewrites };
}
