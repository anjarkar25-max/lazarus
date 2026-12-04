// Turning verified ES modules into strict TypeScript.
//
// 1. annotateModule: inserts Type Alchemist annotations (parameters, return type, JSDoc) into the exported functions
//    of an ES module, by source position (the code is parsed with acorn, never executed).
// 2. applyBoundaryFixes: driven by real `tsc --strict` diagnostics, declares the members that strict mode cannot type
//    from legacy code (undeclared `this.x` class fields, untyped inner parameters) as explicit `any`, and reports each
//    one. These are the migration boundary of the generated code, never hidden.
import { parse } from "acorn";
import { generate } from "astring";
import type * as ESTree from "estree";
import { mergeTypes, renderJsDoc, renderType, type MinedFrom, type TsType, type TypeSignature } from "./type-alchemist.js";
import type { TsDiagnostic } from "./ts-verifier.js";

interface Insertion {
  readonly at: number;
  readonly text: string;
  /** Characters at `at` that `text` replaces (default 0: a pure insertion). */
  readonly remove?: number;
}

const pos = (n: ESTree.Node): { start: number; end: number } => {
  const r = n as unknown as { start: number; end: number };
  return { start: r.start, end: r.end };
};

function applyInsertions(source: string, insertions: Insertion[]): string {
  let out = source;
  for (const ins of [...insertions].sort((a, b) => b.at - a.at)) out = out.slice(0, ins.at) + ins.text + out.slice(ins.at + (ins.remove ?? 0));
  return out;
}

/** Exported function declarations of a module: local function name -> export name. */
function exportedFunctions(program: ESTree.Program): Map<string, { fn: ESTree.FunctionDeclaration; exportedAs: string; statement: ESTree.Node }> {
  const byLocal = new Map<string, ESTree.FunctionDeclaration>();
  const statementOf = new Map<ESTree.FunctionDeclaration, ESTree.Node>();
  for (const s of program.body) {
    if (s.type === "FunctionDeclaration" && s.id) {
      byLocal.set(s.id.name, s);
      statementOf.set(s, s);
    } else if ((s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && s.declaration?.type === "FunctionDeclaration" && s.declaration.id) {
      const decl = s.declaration as ESTree.FunctionDeclaration;
      byLocal.set(s.declaration.id.name, decl);
      statementOf.set(decl, s);
    }
  }
  const out = new Map<string, { fn: ESTree.FunctionDeclaration; exportedAs: string; statement: ESTree.Node }>();
  const add = (local: string, exportedAs: string): void => {
    const fn = byLocal.get(local);
    if (fn !== undefined) out.set(exportedAs, { fn, exportedAs, statement: statementOf.get(fn) ?? fn });
  };
  for (const s of program.body) {
    if (s.type === "ExportNamedDeclaration") {
      if (s.declaration?.type === "FunctionDeclaration" && s.declaration.id) add(s.declaration.id.name, s.declaration.id.name);
      for (const spec of s.specifiers) {
        if (spec.local.type === "Identifier" && spec.exported.type === "Identifier") add(spec.local.name, spec.exported.name);
      }
    } else if (s.type === "ExportDefaultDeclaration") {
      if (s.declaration.type === "Identifier") add(s.declaration.name, "default");
      else if (s.declaration.type === "FunctionDeclaration" && s.declaration.id) add(s.declaration.id.name, "default");
    }
  }
  return out;
}

export interface AnnotatedModule {
  readonly code: string;
  /** Export names that received annotations. */
  readonly annotated: string[];
}

/**
 * Inserts `: T` after each identifier parameter, `: R` before the body and a JSDoc block above the declaration of every
 * exported function that has a signature. Parameters are matched by position and must have the same names.
 */
export function annotateModule(code: string, signatures: ReadonlyMap<string, TypeSignature>): AnnotatedModule {
  let program: ESTree.Program;
  try {
    program = parse(code, { ecmaVersion: "latest", sourceType: "module", locations: true }) as unknown as ESTree.Program;
  } catch {
    return { code, annotated: [] };
  }
  const insertions: Insertion[] = [];
  const annotated: string[] = [];
  for (const [exportedAs, { fn, statement }] of exportedFunctions(program)) {
    const sig = signatures.get(exportedAs);
    if (sig === undefined || sig.params.length !== fn.params.length) continue;
    const names = fn.params.map((p) => (p.type === "Identifier" ? p.name : p.type === "AssignmentPattern" && p.left.type === "Identifier" ? p.left.name : undefined));
    if (names.some((n, i) => n === undefined || n !== sig.params[i]?.name)) continue;
    fn.params.forEach((p, i) => {
      const param = sig.params[i];
      if (param === undefined) return;
      const target = p.type === "AssignmentPattern" ? p.left : p;
      insertions.push({ at: pos(target).end, text: `: ${renderType(param.type)}` });
    });
    // Right after the parameter list's closing parenthesis: `(a: number): number {`.
    const close = code.lastIndexOf(")", pos(fn.body).start);
    insertions.push({ at: close + 1, text: `: ${renderType(sig.returns)}` });
    const line = code.slice(code.lastIndexOf("\n", pos(statement).start - 1) + 1, pos(statement).start);
    const indent = /^\s*$/.test(line) ? line : "";
    insertions.push({ at: pos(statement).start, text: `${renderJsDoc(sig).split("\n").join(`\n${indent}`)}\n${indent}` });
    annotated.push(exportedAs);
  }
  return { code: applyInsertions(code, insertions), annotated };
}

// ---------------------------------------------------------------------------
// Diagnostic-driven boundary fixes
// ---------------------------------------------------------------------------
export interface BoundaryFixes {
  readonly code: string;
  /** Human-readable list of what was declared `any`, e.g. "Counter.n (class field assigned in legacy code)". */
  readonly adjustments: string[];
  readonly changed: boolean;
  /** Strict fixes that declare a precise type (never `any`), e.g. `const o: Record<string, unknown> = {}`. */
  readonly refinements?: string[];
}

function offsetOf(text: string, line: number, column: number): number {
  let offset = 0;
  for (let l = 1; l < line; l++) {
    const next = text.indexOf("\n", offset);
    if (next < 0) return -1;
    offset = next + 1;
  }
  return offset + column - 1;
}

const IMPLICIT_PARAM = /^Parameter '([A-Za-z_$][\w$]*)' implicitly has an 'any' type/;
const IMPLICIT_VARIABLE = /^Variable '([A-Za-z_$][\w$]*)' implicitly has type '(any|any\[\])' in some locations/;
const UNKNOWN_VALUE = /^'([A-Za-z_$][\w$]*)' is of type 'unknown'/;
const IMPLICIT_REST = /^Rest parameter '([A-Za-z_$][\w$]*)' implicitly has an 'any\[\]' type/;
const NO_INDEX_SIGNATURE = /^Element implicitly has an 'any' type because expression of type '(?:string|number)' can't be used to index type '\{\}'/;
const MISSING_PROPERTY = /^Property '([A-Za-z_$][\w$]*)' does not exist on type '([A-Za-z_$][\w$]*)'/;

/**
 * A `json` input is typed `unknown` in the generated signature, but legacy code treats it as an object (`source[key]`, `for (k in source)`).
 * It becomes an explicit `any` parameter, reported as a migration-boundary adjustment. Only a parameter of the form `name: unknown`.
 */
function declareJsonParameter(code: string, name: string, line: number, insertions: Insertion[], adjustments: string[]): boolean {
  const param = new RegExp(`[(,][ \\t]*${name}: (unknown)(?=[,)])`).exec(code);
  if (param === null) return false;
  const at = param.index + param[0].length - "unknown".length;
  if (insertions.some((i) => i.at === at)) return true;
  insertions.push({ at, text: "any", remove: "unknown".length });
  adjustments.push(`parameter ${name} (line ${line}): a json input that the legacy code treats as an object`);
  return true;
}

/**
 * The legacy specimen is wrapped as `(function name(a, b) { ... })(typeof a !== "undefined" ? a : undefined, ...)`. TypeScript types the
 * wrapped function's parameters from those call arguments (a possibly-undefined value, or the `{}` left of a narrowed `unknown`), which
 * legacy code does not respect (`num.trim()`, `len = len - str.length`). Such a parameter becomes an explicit `any`, reported.
 */
function declareWrappedParameter(code: string, name: string, line: number, insertions: Insertion[], adjustments: string[]): boolean {
  // `(function name(a, b) {` and, after the function-arrow rule, `((a, b) => {`.
  const headers = [/\(function\s*(?:[A-Za-z_$][\w$]*)?\s*\(([^()]*)\)\s*\{/g, /\(\(([^()]*)\)\s*=>/g];
  const found = headers.flatMap((re) => [...code.matchAll(re)]).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  for (const m of found) {
    const list = m[1] ?? "";
    const listStart = (m.index ?? 0) + m[0].lastIndexOf(list === "" ? "(" : list, m[0].length);
    if (list === "") continue;
    let offset = 0;
    for (const part of list.split(",")) {
      const trimmed = part.trim();
      if (trimmed === name) {
        const at = listStart + offset + part.indexOf(name) + name.length;
        if (insertions.some((i) => i.at === at)) return true;
        insertions.push({ at, text: ": any" });
        adjustments.push(`parameter ${name} (line ${line}): typed from a possibly-undefined call argument, declared any like in the legacy code`);
        return true;
      }
      offset += part.length + 1;
    }
  }
  return false;
}

/**
 * Declares, as explicit `any`, exactly the members strict mode reports as untypeable in legacy code:
 * TS7006 (inner parameter), TS7019 (rest parameter, e.g. the `...args` that replaced `arguments`), TS7034 (variable) and TS2339
 * on a class's own `this.x` (undeclared field), and TS18046 for a `const x = await ...` of a legacy Promise that strict mode cannot
 * type (a `new Promise(...)` without a type argument resolves to `unknown`).
 * Anything else (a real type conflict) is left alone and stays a reported error.
 */
/**
 * `Buffer` is a Node.js global and the strict check runs without `@types/node` (`types: []`). The resurrected code that calls `Buffer.alloc` or
 * `Buffer.from` gets a minimal module-scoped declaration of exactly what the sandbox shim and the buffer-ctor-fix rule use. It is erased on emit
 * (the real global is used at run time), declares no `any`, and is reported as a refinement.
 */
export const BUFFER_AMBIENT = [
  "interface LazarusBuffer extends Uint8Array {",
  "  toString(encoding?: \"utf8\" | \"hex\"): string;",
  "}",
  "declare const Buffer: {",
  "  alloc(size: number): LazarusBuffer;",
  "  from(data: string | ArrayLike<number>, encoding?: \"utf8\" | \"hex\"): LazarusBuffer;",
  "};",
  "",
].join("\n");
const ROOT_NAME = /[A-Za-z_$][\w$]*/y;
/**
 * The local variable behind a shape error on an object literal: `Property 'x' does not exist on type '{ ... }'`, `Type 'true' is not
 * assignable to type 'never'`, an index into `{}` or a call/argument typed `never` (`{ _: [] }` gives `never[]`).
 */
function objectBagName(code: string, at: number, d: TsDiagnostic): string | undefined {
  const onLiteral = (type: string): boolean => type.startsWith("{");
  const rootAt = (from: number): string | undefined => {
    ROOT_NAME.lastIndex = from;
    return ROOT_NAME.exec(code)?.[0];
  };
  if (d.code === 2339) {
    const type = /does not exist on type '([^']*)'/.exec(d.message)?.[1];
    if (type === undefined || !onLiteral(type)) return undefined;
    return /([A-Za-z_$][\w$]*)(?:\[[^\]]*\]|\.[A-Za-z_$][\w$]*)*\.$/.exec(code.slice(0, at))?.[1];
  }
  if (d.code === 7053) {
    const type = /index type '([^']*)'/.exec(d.message)?.[1];
    // Only an empty literal type `{}` (`{ bools: {} }`); an indexed object with a fixed shape (`{ a: number }`) is a real error.
    return type === "{}" ? rootAt(at) : undefined;
  }
  if ((d.code === 2322 && /to type 'never'/.test(d.message)) || (d.code === 2349 && /Type 'never'/.test(d.message))) return rootAt(at);
  if (d.code === 2345 && /to parameter of type 'never'/.test(d.message)) {
    return /([A-Za-z_$][\w$]*)(?:\[[^\]]*\]|\.[A-Za-z_$][\w$]*)*\.push\(\s*$/.exec(code.slice(0, at))?.[1];
  }
  return undefined;
}
/** TS2554 at the start of a call of a local function: its parameters from the number of given arguments on become optional. */
function declareOptionalParameters(code: string, at: number, message: string, insertions: Insertion[], adjustments: string[], line: number): boolean {
  const given = Number(/but got (\d+)/.exec(message)?.[1]);
  ROOT_NAME.lastIndex = at;
  const callee = ROOT_NAME.exec(code)?.[0];
  if (callee === undefined || !Number.isInteger(given)) return false;
  let changed = false;
  // A module resurrected per export repeats its helpers, so every copy of the callee is declared again.
  for (const header of code.matchAll(new RegExp(`function\\s+${callee}\\s*\\(([^()]*)\\)`, "g"))) {
    const list = header[1] ?? "";
    const listStart = header.index + header[0].indexOf("(") + 1;
    let offset = 0;
    list.split(",").forEach((part, index) => {
      const name = /^\s*([A-Za-z_$][\w$]*)/.exec(part);
      if (index >= given && name?.[1] !== undefined && !/^\s*[A-Za-z_$][\w$]*\s*\?/.test(part)) {
        const end = listStart + offset + part.indexOf(name[1]) + name[1].length;
        if (!insertions.some((i) => i.at === end)) {
          insertions.push({ at: end, text: "?" });
          if (!changed) adjustments.push(`parameter ${name[1]} of ${callee} (line ${line}): callers omit it, so it is optional like in the legacy code`);
          changed = true;
        }
      }
      offset += part.length + 1;
    });
  }
  return changed;
}
/** `process.platform` feature checks of legacy npm code (`typeof process !== 'undefined' && process.platform === 'win32'`). Erased on emit. */
export const PROCESS_AMBIENT = ["declare const process: { readonly platform?: string } | undefined;", ""].join("\n");
export function applyBoundaryFixes(code: string, diagnostics: readonly TsDiagnostic[], file: string): BoundaryFixes {
  const insertions: Insertion[] = [];
  const adjustments: string[] = [];
  const refinements: string[] = [];
  const fields = new Map<string, Set<string>>();
  let widenRecords = false;
  for (const d of diagnostics) {
    if (d.file !== file) continue;
    if (/^Cannot find name .Buffer./.test(d.message)) {
      if (!insertions.some((i) => i.text === BUFFER_AMBIENT) && !code.includes("declare const Buffer")) {
        insertions.push({ at: 0, text: BUFFER_AMBIENT });
        refinements.push("Buffer: declared with a minimal module-scoped type (alloc, from, toString) because tsc runs without @types/node");
      }
      continue;
    }
    if (/^Cannot find name .process./.test(d.message)) {
      if (!insertions.some((i) => i.text === PROCESS_AMBIENT) && !code.includes("declare const process")) {
        insertions.push({ at: 0, text: PROCESS_AMBIENT });
        refinements.push("process: declared with a minimal module-scoped type (platform) because tsc runs without @types/node");
      }
      continue;
    }
    // A record that holds nested records (`out[section] = out[section] || {}`) cannot stay `Record<string, unknown>`.
    if (d.code === 2571 || (d.code === 2322 && /Record<string, unknown>/.test(d.message))) widenRecords = true;
    const at = offsetOf(code, d.line, d.column);
    if (at < 0) continue;
    // An object literal used as a dynamic bag (`flags.allBools = true` on `{ bools: {} }`): the legacy code never fixed its shape.
    const bag = objectBagName(code, at, d);
    if (bag !== undefined) {
      const declaration = new RegExp(`(?:const|let|var) (${bag})(?= = \\{(?!\\};))`).exec(code);
      if (declaration !== null) {
        const end = declaration.index + declaration[0].length;
        if (!insertions.some((i) => i.at === end)) {
          insertions.push({ at: end, text: ": Record<string, any>" });
          adjustments.push(`${bag} (line ${d.line}): an object literal the legacy code uses as a dynamic bag, declared Record<string, any> like in the legacy code`);
        }
        continue;
      }
    }
    // `setArg(key, value)` where `function setArg(key, value, arg)`: legacy callers omit trailing arguments.
    if (d.code === 2554 && declareOptionalParameters(code, at, d.message, insertions, adjustments, d.line)) continue;
    if (d.code === 7053 && NO_INDEX_SIGNATURE.test(d.message)) {
      // `const copy = {}; copy[key] = value`: an object used as a string-keyed record is declared as one, not as `any`.
      const name = /^[A-Za-z_$][\w$]*/.exec(code.slice(at))?.[0];
      if (name === undefined) continue;
      const declaration = new RegExp(`^[ \\t]*(?:const|let|var) (${name})(?= = \\{\\};)`, "m").exec(code);
      if (declaration === null) continue;
      const end = declaration.index + declaration[0].length;
      if (insertions.some((i) => i.at === end)) continue;
      insertions.push({ at: end, text: ": Record<string, unknown>" });
      refinements.push(`${name} (line ${d.line}): an object used as a string-keyed record is declared Record<string, unknown>`);
    } else if (d.code === 7006 || d.code === 7034) {
      const m = (d.code === 7006 ? IMPLICIT_PARAM : IMPLICIT_VARIABLE).exec(d.message);
      const name = m?.[1];
      if (name === undefined || code.slice(at, at + name.length) !== name) continue;
      if (insertions.some((i) => i.at === at + name.length)) continue;
      if (d.code === 7006 && /^\s*=>/.test(code.slice(at + name.length))) {
        // `part => ...` has no parentheses to hold a type annotation: it becomes `(part: any) => ...`.
        insertions.push({ at, text: "(" }, { at: at + name.length, text: ": any)" });
      } else {
        // An optional parameter (`arg?`) takes its type after the question mark.
        const typeAt = at + name.length + (d.code === 7006 && code[at + name.length] === "?" ? 1 : 0);
        insertions.push({ at: typeAt, text: d.code === 7034 && m?.[2] === "any[]" ? ": any[]" : ": any" });
      }
      adjustments.push(`${d.code === 7006 ? "parameter" : "variable"} ${name} (line ${d.line}): untyped in the legacy code`);
    } else if (d.code === 18046) {
      const name = UNKNOWN_VALUE.exec(d.message)?.[1];
      if (name === undefined) continue;
      // A statement of its own (never the `// promise-lift:` comment that quotes it).
      const declaration = new RegExp(`^[ \\t]*(?:const|let) (${name})(?= = await\\b)`, "m").exec(code);
      if (declaration === null) {
        // Only a value that is indexed or dereferenced like an object (`source[key]`, `target.x`); `u + 1` on an unknown stays a real error.
        const next = code.slice(at + name.length).trimStart()[0];
        if (code.slice(at, at + name.length) === name && (next === "[" || next === ".")) declareJsonParameter(code, name, d.line, insertions, adjustments);
        continue;
      }
      const end = declaration.index + declaration[0].length;
      if (insertions.some((i) => i.at === end)) continue;
      insertions.push({ at: end, text: ": any" });
      adjustments.push(`variable ${name} (line ${d.line}): awaited value of an untyped legacy Promise`);
    } else if (d.code === 18048 || d.code === 18049 || d.code === 2362 || d.code === 2363 || d.code === 2367 || (d.code === 2339 && / on type '\{\}'/.test(d.message))) {
      // 'num' is possibly 'undefined', `num.trim()` on `{}`, `num - num`: the subject is a name before the position, or at it.
      const named = /^'([A-Za-z_$][\w$]*)' is possibly/.exec(d.message)?.[1];
      const before = /([A-Za-z_$][\w$]*)\.$/.exec(code.slice(0, at))?.[1];
      const here = /^[A-Za-z_$][\w$]*/.exec(code.slice(at))?.[0];
      const name = d.code === 2339 ? before : (named ?? here);
      if (name !== undefined) declareWrappedParameter(code, name, d.line, insertions, adjustments);
    } else if (d.code === 2407) {
      // `for (k in x)` over a json input typed `unknown`: the diagnostic starts at the iterated identifier.
      const name = /^[A-Za-z_$][\w$]*/.exec(code.slice(at))?.[0];
      if (name !== undefined) declareJsonParameter(code, name, d.line, insertions, adjustments);
    } else if (d.code === 7019) {
      const name = IMPLICIT_REST.exec(d.message)?.[1];
      // The diagnostic starts at the `...`; the element type goes after the name.
      if (name === undefined || code.slice(at, at + 3 + name.length) !== `...${name}`) continue;
      if (insertions.some((i) => i.at === at + 3 + name.length)) continue;
      insertions.push({ at: at + 3 + name.length, text: ": any[]" });
      adjustments.push(`rest parameter ...${name} (line ${d.line}): untyped in the legacy code`);
    } else if (d.code === 2339) {
      const m = MISSING_PROPERTY.exec(d.message);
      const [, prop, cls] = m ?? [];
      // Only `this.prop` inside the class itself: an undeclared field, not a misspelt property of some other value.
      if (prop === undefined || cls === undefined || code.slice(Math.max(0, at - 5), at) !== "this.") continue;
      if (!fields.has(cls)) fields.set(cls, new Set());
      fields.get(cls)?.add(prop);
    }
  }
  if (widenRecords) {
    const record = "Record<string, unknown>";
    for (const m of code.matchAll(/(?:const|let|var) ([A-Za-z_$][\w$]*): Record<string, unknown>(?= = \{\};)/g)) {
      const at = m.index + m[0].length - record.length;
      if (insertions.some((i) => i.at === at)) continue;
      insertions.push({ at, text: "Record<string, any>", remove: record.length });
      adjustments.push(`${m[1] ?? "record"}: holds nested values the legacy code indexes freely, declared Record<string, any> like in the legacy code`);
    }
  }
  for (const [cls, props] of fields) {
    const header = new RegExp(`class\\s+${cls}\\b[^{]*\\{`).exec(code);
    if (header === null) continue;
    const lineStart = code.lastIndexOf("\n", header.index) + 1;
    const indent = /^\s*/.exec(code.slice(lineStart))?.[0] ?? "";
    const names = [...props].sort();
    insertions.push({ at: header.index + header[0].length, text: names.map((p) => `\n${indent}  ${p}: any;`).join("") });
    for (const p of names) adjustments.push(`${cls}.${p}: class field assigned in legacy code`);
  }
  return { code: applyInsertions(code, insertions), adjustments, changed: insertions.length > 0, ...(refinements.length > 0 ? { refinements } : {}) };
}

// ---------------------------------------------------------------------------
// Type Alchemist V2 (V21): types mined from legacy JSDoc and runtime `typeof` guards
// ---------------------------------------------------------------------------
export interface MinedParam {
  readonly name: string;
  /** The mined type, absent when neither a JSDoc tag nor a usable guard names one. */
  readonly type?: TsType;
  readonly fromJsDoc: boolean;
  /** `typeof x === "t"` and `Array.isArray(x)` tests that name a type for this parameter. */
  readonly guards: TsType[];
}
export interface MinedFunction {
  readonly name: string;
  readonly params: MinedParam[];
  readonly returns?: TsType;
}

const PRIMITIVE_DOC: Readonly<Record<string, TsType>> = {
  number: { kind: "number" },
  string: { kind: "string" },
  boolean: { kind: "boolean" },
  null: { kind: "null" },
  undefined: { kind: "undefined" },
  void: { kind: "undefined" },
};
const ARRAY_OF_UNKNOWN: TsType = { kind: "array", element: { kind: "unknown" } };

/** A JSDoc type expression as a TsType, or undefined when it is not one the Type Alchemist can state exactly (`*`, `Function`, `any`...). */
export function parseJsDocType(text: string): TsType | undefined {
  const source = text.trim();
  if (source === "") return undefined;
  const members: TsType[] = [];
  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let i = 0; i <= source.length; i++) {
    const ch = source[i];
    if (ch === "<" || ch === "(" || ch === "{") depth++;
    else if (ch === ">" || ch === ")" || ch === "}") depth--;
    if (i === source.length || (ch === "|" && depth === 0)) {
      parts.push(source.slice(start, i).trim());
      start = i + 1;
    }
  }
  for (const part of parts) {
    const one = parseJsDocMember(part.replace(/^\?/, ""));
    if (one === undefined) return undefined;
    members.push(one);
    if (part.startsWith("?")) members.push({ kind: "null" });
  }
  return members.reduce<TsType | undefined>((acc, m) => mergeTypes(acc, m), undefined);
}
function parseJsDocMember(part: string): TsType | undefined {
  const lower = part.toLowerCase();
  if (part === "Object" || part === "object" || /^Object\.?<.*>$/.test(part)) return { kind: "record" };
  if (Object.prototype.hasOwnProperty.call(PRIMITIVE_DOC, lower) && (part === lower || part === lower.charAt(0).toUpperCase() + lower.slice(1))) return PRIMITIVE_DOC[lower];
  if (part === "Array" || part === "array") return ARRAY_OF_UNKNOWN;
  const generic = /^Array\.?<(.+)>$/.exec(part) ?? /^(.+)\[\]$/.exec(part);
  if (generic?.[1] !== undefined) {
    const element = parseJsDocType(generic[1]);
    return element === undefined ? undefined : { kind: "array", element };
  }
  return undefined;
}

const JSDOC_PARAM = /@param\s+\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}\s+\[?([A-Za-z_$][\w$]*)/g;
const JSDOC_RETURNS = /@returns?\s+\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/;

function jsDocOf(comment: string): { params: Map<string, TsType>; returns?: TsType; tags: number } {
  const params = new Map<string, TsType>();
  let tags = 0;
  for (const m of comment.matchAll(JSDOC_PARAM)) {
    const type = parseJsDocType(m[1] ?? "");
    if (type !== undefined && m[2] !== undefined) {
      params.set(m[2], type);
      tags++;
    }
  }
  const ret = JSDOC_RETURNS.exec(comment);
  const returns = ret?.[1] === undefined ? undefined : parseJsDocType(ret[1]);
  return { params, ...(returns !== undefined ? { returns } : {}), tags: tags + (returns !== undefined ? 1 : 0) };
}

type FunctionNode = ESTree.FunctionDeclaration | ESTree.FunctionExpression | ESTree.ArrowFunctionExpression;
const isFunctionNode = (n: ESTree.Node | null | undefined): n is FunctionNode =>
  n !== null && n !== undefined && (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression");

/** `typeof x === "string"` (either side, `==`, `===`, `!=`, `!==`) and `Array.isArray(x)` of a body, not looking into nested functions. */
function guardsOf(fn: FunctionNode, params: ReadonlySet<string>): Map<string, TsType[]> {
  const found = new Map<string, TsType[]>();
  const note = (name: string, type: TsType): void => {
    if (params.has(name)) found.set(name, [...(found.get(name) ?? []), type]);
  };
  const walkNode = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walkNode);
      return;
    }
    const n = node as ESTree.Node;
    if (typeof n.type !== "string") return;
    if (n !== (fn.body as ESTree.Node) && isFunctionNode(n)) return;
    if (n.type === "BinaryExpression" && (n.operator === "===" || n.operator === "==" || n.operator === "!==" || n.operator === "!=")) {
      const sides: ESTree.Node[] = [n.left, n.right];
      const typeofSide = sides.find((s): s is ESTree.UnaryExpression => s.type === "UnaryExpression" && s.operator === "typeof" && s.argument.type === "Identifier");
      const literal = sides.find((s): s is ESTree.Literal => s.type === "Literal" && typeof s.value === "string");
      if (typeofSide !== undefined && literal !== undefined && typeofSide.argument.type === "Identifier") {
        const kind = literal.value;
        const mapped = kind === "string" || kind === "number" || kind === "boolean" ? PRIMITIVE_DOC[kind] : kind === "object" ? ({ kind: "record" } as TsType) : undefined;
        if (mapped !== undefined) note(typeofSide.argument.name, mapped);
      }
    } else if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && !n.callee.computed && n.callee.object.type === "Identifier" && n.callee.object.name === "Array" && n.callee.property.type === "Identifier" && n.callee.property.name === "isArray") {
      const arg = n.arguments[0];
      if (arg?.type === "Identifier") note(arg.name, ARRAY_OF_UNKNOWN);
    }
    for (const [key, value] of Object.entries(n)) if (key !== "loc" && value !== null && typeof value === "object") walkNode(value);
  };
  walkNode(fn.body);
  return found;
}

/**
 * Types the legacy code states itself, per function: JSDoc `@param {T}` / `@returns {T}` tags and the `typeof` / `Array.isArray` guards of the body.
 * The source is parsed with acorn and never executed. A function is keyed by its declared or assigned name.
 */
export function mineLegacyTypes(source: string): MinedFunction[] {
  const comments: Array<{ text: string; start: number; end: number }> = [];
  let program: ESTree.Program;
  try {
    program = parse(source, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true, onComment: (block, text, start, end) => { if (block && text.startsWith("*")) comments.push({ text, start, end }); } }) as unknown as ESTree.Program;
  } catch {
    return [];
  }
  const docBefore = (statementStart: number): string | undefined => {
    const candidate = [...comments].reverse().find((c) => c.end <= statementStart);
    return candidate !== undefined && /^\s*$/.test(source.slice(candidate.end, statementStart)) ? candidate.text : undefined;
  };
  const out: MinedFunction[] = [];
  const add = (name: string, fn: FunctionNode, statementStart: number): void => {
    const names = fn.params.map((p) => (p.type === "Identifier" ? p.name : p.type === "AssignmentPattern" && p.left.type === "Identifier" ? p.left.name : undefined));
    if (names.some((n) => n === undefined)) return;
    const doc = jsDocOf(docBefore(statementStart) ?? "");
    const guards = guardsOf(fn, new Set(names.filter((n): n is string => n !== undefined)));
    const params: MinedParam[] = names.map((n) => {
      const name2 = n ?? "";
      const fromDoc = doc.params.get(name2);
      const own = guards.get(name2) ?? [];
      const fromGuards = own.filter((g) => g.kind !== "record").reduce<TsType | undefined>((acc, g) => mergeTypes(acc, g), undefined);
      const type = fromDoc ?? fromGuards;
      return { name: name2, ...(type !== undefined ? { type } : {}), fromJsDoc: fromDoc !== undefined, guards: own };
    });
    out.push({ name, params, ...(doc.returns !== undefined ? { returns: doc.returns } : {}) });
  };
  const start = (n: ESTree.Node): number => pos(n).start;
  const visitStatement = (s: ESTree.Node, outer: ESTree.Node): void => {
    if (s.type === "FunctionDeclaration" && s.id) add(s.id.name, s, start(outer));
    else if (s.type === "VariableDeclaration") {
      for (const d of s.declarations) if (d.id.type === "Identifier" && isFunctionNode(d.init)) add(d.id.name, d.init, start(outer));
    } else if (s.type === "ExpressionStatement" && s.expression.type === "AssignmentExpression" && isFunctionNode(s.expression.right)) {
      const left = s.expression.left;
      const name = left.type === "Identifier" ? left.name : left.type === "MemberExpression" && !left.computed && left.property.type === "Identifier" ? left.property.name : undefined;
      const own = s.expression.right.type === "FunctionExpression" ? s.expression.right.id?.name : undefined;
      if (name !== undefined) add(own ?? name, s.expression.right, start(outer));
    } else if ((s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && s.declaration !== null && s.declaration !== undefined) visitStatement(s.declaration as ESTree.Node, outer);
  };
  for (const s of program.body) visitStatement(s, s);
  return out;
}

export interface TypeInference {
  /** Parameter and return annotations that state a precise type (not `unknown`). */
  readonly inferredAnnotations: number;
  /** JSDoc tags whose type reached the emitted signature. */
  readonly jsdocTagsUsed: number;
  /** `typeof` / `Array.isArray` guards that agree with the emitted parameter types. */
  readonly typeofGuardsUsed: number;
  /** Explicit `any` in the emitted TypeScript. */
  readonly anyCount: number;
}

export interface RefinedSignature {
  readonly signature: TypeSignature;
  readonly jsdocTagsUsed: number;
  readonly typeofGuardsUsed: number;
}

const memberKinds = (t: TsType): string[] => (t.kind === "union" ? t.members.map((m) => m.kind) : [t.kind]);

/**
 * Replaces what the fuzz run could only observe loosely by what the legacy code states: a mined type wins for a parameter, an observed `unknown`
 * return takes the JSDoc `@returns`. The function is matched by its parameter names. Nothing is declared `any`.
 */
export function refineSignature(signature: TypeSignature, mined: readonly MinedFunction[]): RefinedSignature {
  const names = signature.params.map((p) => p.name);
  const fn = mined.find((m) => m.params.length === names.length && m.params.every((p, i) => p.name === names[i]));
  if (fn === undefined) return { signature, jsdocTagsUsed: 0, typeofGuardsUsed: 0 };
  let jsdocTagsUsed = 0;
  let typeofGuardsUsed = 0;
  const params = signature.params.map((p, i) => {
    const m = fn.params[i];
    if (m?.type === undefined) return p;
    const agreeing = m.guards.filter((g) => memberKinds(m.type ?? g).includes(g.kind));
    const fromGuards = agreeing.length > 0;
    if (m.fromJsDoc) jsdocTagsUsed++;
    typeofGuardsUsed += agreeing.length;
    const minedFrom: MinedFrom = m.fromJsDoc && fromGuards ? "jsdoc+typeof" : m.fromJsDoc ? "jsdoc" : "typeof";
    return { ...p, type: m.type, minedFrom };
  });
  let returns = signature.returns;
  if (fn.returns !== undefined && (signature.returns.kind === "unknown" || renderType(signature.returns) === renderType(fn.returns))) {
    returns = fn.returns;
    jsdocTagsUsed++;
  }
  return { signature: { ...signature, params, returns }, jsdocTagsUsed, typeofGuardsUsed };
}

/** Explicit `any` annotations and casts in TypeScript source, outside comments and strings. */
export function countAny(ts: string): number {
  const stripped = ts
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[\s\S])*`/g, '""');
  return (stripped.match(/(?<![\w$.])any(?![\w$])/g) ?? []).length;
}

/** The `typeInference` summary of a resurrection from its final signature and emitted TypeScript. */
export function summarizeTypeInference(refined: RefinedSignature, finalTs: string, returnWidened: boolean): TypeInference {
  const sig = refined.signature;
  const precise = (t: TsType): boolean => t.kind !== "unknown";
  return {
    inferredAnnotations: sig.params.filter((p) => precise(p.type)).length + (precise(sig.returns) && !returnWidened ? 1 : 0),
    jsdocTagsUsed: refined.jsdocTagsUsed,
    typeofGuardsUsed: refined.typeofGuardsUsed,
    anyCount: countAny(finalTs),
  };
}

// ---------------------------------------------------------------------------
// Output targets (V23): Typed JSDoc ES2022 (.mjs) and CJS-Compat TypeScript (.cts)
// ---------------------------------------------------------------------------
/** One function's types as JSDoc text (TypeScript syntax, which JSDoc accepts as is). */
export interface JsDocFunction {
  readonly name: string;
  readonly params: ReadonlyArray<{ readonly name: string; readonly type: string }>;
  readonly returns: string;
}

/** The Type Alchemist V2 signature (observed types refined by the legacy JSDoc and typeof guards) as JSDoc input. */
export function jsDocFunctionOf(name: string, signature: TypeSignature): JsDocFunction {
  return { name, params: signature.params.map((p) => ({ name: p.name, type: renderType(p.type) })), returns: renderType(signature.returns) };
}

/**
 * Typed JSDoc ES2022: `// @ts-check` on top and a `@param {T}` / `@returns {R}` block above every exported function that has
 * types, so `tsc --checkJs --strict` verifies the plain `.mjs` file. Only comments are added: the runtime AST does not change.
 */
export function annotateModuleJsDoc(code: string, functions: readonly JsDocFunction[]): AnnotatedModule {
  const header = "// @ts-check\n";
  let program: ESTree.Program;
  try {
    program = parse(code, { ecmaVersion: "latest", sourceType: "module", locations: true }) as unknown as ESTree.Program;
  } catch {
    return { code: `${header}${code}`, annotated: [] };
  }
  const byName = new Map(functions.map((f) => [f.name, f]));
  const insertions: Insertion[] = [];
  const annotated: string[] = [];
  for (const [exportedAs, { fn, statement }] of exportedFunctions(program)) {
    const doc = byName.get(exportedAs);
    if (doc === undefined) continue;
    const line = code.slice(code.lastIndexOf("\n", pos(statement).start - 1) + 1, pos(statement).start);
    const indent = /^\s*$/.test(line) ? line : "";
    const names = new Set(fn.params.map((p) => (p.type === "Identifier" ? p.name : p.type === "AssignmentPattern" && p.left.type === "Identifier" ? p.left.name : "")));
    const lines = ["/**", ...doc.params.filter((p) => names.has(p.name)).map((p) => ` * @param {${p.type}} ${p.name}`), ` * @returns {${doc.returns}}`, " */"];
    insertions.push({ at: pos(statement).start, text: `${lines.join(`\n${indent}`)}\n${indent}` });
    annotated.push(exportedAs);
  }
  return { code: `${header}${applyInsertions(code, insertions)}`, annotated };
}

/**
 * CJS-Compat TypeScript (`.cts`): the same typed functions without `export` keywords, closed with `export = name;`
 * (or `export = { a, b };` for several), which NodeNext accepts in a CommonJS-format file.
 */
export function emitCjsCompat(typedTs: string): string {
  const names: string[] = [];
  const body = typedTs.replace(/^export (async )?function (\*?\s*)([A-Za-z_$][\w$]*)/gm, (_m, asyncKw: string | undefined, star: string, name: string) => {
    names.push(name);
    return `${asyncKw ?? ""}function ${star}${name}`;
  });
  const exported = names.length === 1 ? names[0] ?? "" : `{ ${names.join(", ")} }`;
  return `${body.trimEnd()}\n\nexport = ${exported};\n`;
}

interface NormalizedFunction {
  readonly name: string;
  readonly params: string;
  readonly body: string;
  /** A bare script (no function around it): its parameters are the free variables, which only the schema names, so they are not compared. */
  readonly bare?: boolean;
}

/** A function expression, an arrow, or the call of one (an IIFE). */
function isFunctionLike(e: ESTree.Expression): boolean {
  const callee = e.type === "CallExpression" ? e.callee : e;
  return callee.type === "FunctionExpression" || callee.type === "ArrowFunctionExpression";
}

/** Every top-level function (declaration, exported declaration, or a function expression / IIFE callee) reduced to its runtime text. A bare script counts as one function body. */
function runtimeFunctions(code: string): NormalizedFunction[] | undefined {
  let program: ESTree.Program;
  try {
    program = parse(code, { ecmaVersion: "latest", sourceType: "module" }) as unknown as ESTree.Program;
  } catch {
    try {
      program = parse(code, { ecmaVersion: "latest", sourceType: "script" }) as unknown as ESTree.Program;
    } catch {
      return undefined;
    }
  }
  const out: NormalizedFunction[] = [];
  const take = (fn: ESTree.Function): void => {
    const body = fn.body.type === "BlockStatement" ? fn.body : ({ type: "BlockStatement", body: [{ type: "ReturnStatement", argument: fn.body }] } as ESTree.BlockStatement);
    out.push({ name: fn.type === "ArrowFunctionExpression" ? "" : fn.id?.name ?? "", params: fn.params.map((p) => generate(p)).join(","), body: generate(body) });
  };
  if (!program.body.some((n) => n.type === "FunctionDeclaration" || n.type === "ExportNamedDeclaration" || (n.type === "ExpressionStatement" && isFunctionLike(n.expression)))) {
    // A script specimen (`var h = 0; ...; h;`): the resurrected function returns what the script ends with.
    const last = program.body[program.body.length - 1];
    const body = last?.type === "ExpressionStatement" ? [...program.body.slice(0, -1), { type: "ReturnStatement", argument: last.expression } as ESTree.ReturnStatement] : program.body;
    return program.body.length === 0 ? [] : [{ name: "", params: "", body: generate({ type: "BlockStatement", body } as ESTree.BlockStatement), bare: true }];
  }
  for (const node of program.body) {
    if (node.type === "FunctionDeclaration") take(node);
    else if (node.type === "ExportNamedDeclaration" && node.declaration?.type === "FunctionDeclaration") take(node.declaration);
    else if (node.type === "ExpressionStatement") {
      const e = node.expression;
      const callee = e.type === "CallExpression" ? e.callee : e;
      if (callee.type === "FunctionExpression" || callee.type === "ArrowFunctionExpression") take(callee);
    }
  }
  return out;
}

export interface RuntimeAstComparison {
  readonly equivalent: boolean;
  readonly compared: number;
  readonly reason?: string;
}

/**
 * Acorn + Astring check that the emitted `.mjs` has the same runtime AST as `modernCode`: comments are not in the AST, and each
 * function is compared by parameter list and body as regenerated source. Functions pair by name; a lone function pairs with a lone function.
 */
export function compareRuntimeAst(emitted: string, modernCode: string): RuntimeAstComparison {
  const a = runtimeFunctions(emitted);
  const b = runtimeFunctions(modernCode);
  if (a === undefined) return { equivalent: false, compared: 0, reason: "the emitted .mjs does not parse" };
  if (b === undefined) return { equivalent: false, compared: 0, reason: "modernCode does not parse" };
  if (a.length === 0) return { equivalent: false, compared: 0, reason: "the emitted .mjs has no function" };
  let compared = 0;
  for (const fn of a) {
    const match = b.find((m) => m.name === fn.name) ?? (a.length === 1 && b.length === 1 ? b[0] : undefined);
    if (match === undefined) return { equivalent: false, compared, reason: `modernCode has no function ${fn.name}` };
    if (match.bare !== true && match.params !== fn.params) return { equivalent: false, compared, reason: `${fn.name}: parameters differ` };
    if (match.body !== fn.body) return { equivalent: false, compared, reason: `${fn.name}: body differs` };
    compared++;
  }
  return { equivalent: true, compared };
}