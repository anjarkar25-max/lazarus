// Honest static boundary diagnostics. Lazarus does not guess what these constructs do, so a file that contains one is reported as
// MANUAL_REVIEW (with its line) instead of being counted as safely auto-migrated. Parse-only: the source is never executed here.
import { parse, type Options } from "acorn";
import type * as ESTree from "estree";
import { walk, type Node } from "../crew/ast-scope.js";

export type ManualReviewKind = "dynamic-require" | "eval" | "new-function" | "with-statement" | "unbound-this-mutation" | "parse-error";

export interface ManualReviewWarning {
  readonly code: "MANUAL_REVIEW";
  readonly kind: ManualReviewKind;
  /** 1-based. */
  readonly line: number;
  /** 0-based. */
  readonly column: number;
  readonly message: string;
}

type Located = Node & { loc?: ESTree.SourceLocation | null };
type FunctionNode = ESTree.FunctionDeclaration | ESTree.FunctionExpression | ESTree.ArrowFunctionExpression;

const isFunction = (n: Node): n is FunctionNode => n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression";
const isStaticString = (n: Node): boolean => (n.type === "Literal" && typeof n.value === "string") || (n.type === "TemplateLiteral" && n.expressions.length === 0);

/** The root of `this.a.b`, i.e. true when the member chain starts at `this`. */
function startsAtThis(n: ESTree.Node): boolean {
  let cur: ESTree.Node = n;
  while (cur.type === "MemberExpression") cur = cur.object;
  return cur.type === "ThisExpression";
}

/** `X.prototype.m = ...`, `X.prototype = {...}` and `new X()`: the constructor-style names whose `this` is the new instance. */
function constructorNames(program: Node): Set<string> {
  const names = new Set<string>();
  walk(program, (n) => {
    if (n.type === "NewExpression" && n.callee.type === "Identifier") names.add(n.callee.name);
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression") {
      let target: ESTree.Node = n.left;
      if (target.type === "MemberExpression" && !(target.property.type === "Identifier" && target.property.name === "prototype" && !target.computed)) target = target.object;
      if (target.type === "MemberExpression" && target.property.type === "Identifier" && target.property.name === "prototype" && target.object.type === "Identifier") names.add(target.object.name);
    }
    return undefined;
  });
  return names;
}

export function scanManualReview(source: string): ManualReviewWarning[] {
  const options: Options = { ecmaVersion: "latest", sourceType: "script", locations: true, allowReturnOutsideFunction: true, allowHashBang: true };
  let program: Node;
  try {
    program = parse(source, options) as unknown as Node;
  } catch (err: unknown) {
    const loc = (err as { loc?: { line: number; column: number } }).loc;
    return [{ code: "MANUAL_REVIEW", kind: "parse-error", line: loc?.line ?? 1, column: loc?.column ?? 0, message: `The source does not parse (${err instanceof Error ? err.message : String(err)}), so nothing can be proven about it` }];
  }
  const parents = new Map<Node, Node | null>();
  walk(program, (n, parent) => {
    parents.set(n, parent);
    return undefined;
  });
  const ctors = constructorNames(program);
  const out: ManualReviewWarning[] = [];
  const add = (n: Node, kind: ManualReviewKind, message: string): void => {
    const loc = (n as Located).loc;
    out.push({ code: "MANUAL_REVIEW", kind, line: loc?.start.line ?? 1, column: loc?.start.column ?? 0, message });
  };
  /** Whether `this` inside `fn` is bound by a construct we can read: a class member, a method, a prototype method or a `new`-ed constructor. */
  const thisIsBound = (fn: FunctionNode): boolean => {
    const parent = parents.get(fn) ?? null;
    if (parent === null) return false;
    if (parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") return true;
    if (parent.type === "Property") return true; // object-literal method: `this` is the literal
    if (fn.type === "FunctionDeclaration") return fn.id !== null && ctors.has(fn.id.name);
    if (parent.type === "AssignmentExpression" && parent.right === fn && parent.left.type === "MemberExpression") {
      const object = parent.left.object;
      return object.type === "MemberExpression" && object.property.type === "Identifier" && object.property.name === "prototype";
    }
    if (parent.type === "VariableDeclarator" && parent.id.type === "Identifier") return ctors.has(parent.id.name);
    return false;
  };
  const enclosingThisOwner = (n: Node): FunctionNode | null => {
    for (let cur = parents.get(n) ?? null; cur !== null; cur = parents.get(cur) ?? null) {
      if (isFunction(cur) && cur.type !== "ArrowFunctionExpression") return cur;
    }
    return null;
  };
  walk(program, (n) => {
    if (n.type === "CallExpression" && n.callee.type === "Identifier") {
      const first = n.arguments[0];
      if (n.callee.name === "require" && first !== undefined && !isStaticString(first)) add(n, "dynamic-require", "require() with a computed argument: the module graph cannot be known statically");
      else if (n.callee.name === "eval") add(n, "eval", "eval(): code built at run time is not analysed or migrated");
      else if (n.callee.name === "Function") add(n, "new-function", "Function(...): code built at run time is not analysed or migrated");
    } else if (n.type === "NewExpression" && n.callee.type === "Identifier" && n.callee.name === "Function") {
      add(n, "new-function", "new Function(...): code built at run time is not analysed or migrated");
    } else if (n.type === "WithStatement") {
      add(n, "with-statement", "with statement: names resolve against an object at run time, so scope cannot be analysed");
    } else if ((n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && startsAtThis(n.left)) || (n.type === "UpdateExpression" && n.argument.type === "MemberExpression" && startsAtThis(n.argument))) {
      const owner = enclosingThisOwner(n);
      if (owner === null || !thisIsBound(owner)) add(n, "unbound-this-mutation", "assignment to this.x in a function whose `this` depends on how it is called (module scope, callback or plain call)");
    }
    return undefined;
  });
  return out.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** One line per warning for people (`line 7: MANUAL_REVIEW dynamic-require: ...`), or `none`. */
export function describeManualReview(warnings: readonly ManualReviewWarning[]): string[] {
  return warnings.length === 0 ? ["none"] : warnings.map((w) => `line ${w.line}: MANUAL_REVIEW ${w.kind}: ${w.message}`);
}
