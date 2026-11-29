import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyBoundaryFixes, countAny, mineLegacyTypes, parseJsDocType, refineSignature, summarizeTypeInference } from "../ts-emit.js";
import { renderType, type TypeSignature } from "../type-alchemist.js";
import { createWebServer } from "../../web/server.js";
import { closeSharedTsVerifier } from "../ts-verifier.js";

afterAll(async () => {
  await closeSharedTsVerifier();
});

const t = (source: string): string => {
  const parsed = parseJsDocType(source);
  return parsed === undefined ? "undefined" : renderType(parsed);
};

describe("parseJsDocType", () => {
  it("maps the JSDoc types the Type Alchemist can state exactly", () => {
    expect(t("number")).toBe("number");
    expect(t("string")).toBe("string");
    expect(t("boolean")).toBe("boolean");
    expect(t("Number")).toBe("number");
    expect(t("string|number")).toBe("number | string");
    expect(t("number | string | boolean")).toBe("number | string | boolean");
    expect(t("?string")).toBe("string | null");
    expect(t("Array")).toBe("unknown[]");
    expect(t("Array<number>")).toBe("number[]");
    expect(t("Array.<string>")).toBe("string[]");
    expect(t("number[]")).toBe("number[]");
    expect(t("(string|number)[]")).toBe("undefined");
    expect(t("Object")).toBe("Record<string, unknown>");
    expect(t("Object.<string, number>")).toBe("Record<string, unknown>");
    expect(t("void")).toBe("undefined");
  });
  it("gives up (undefined) on what it cannot state exactly, never an any", () => {
    for (const unknown of ["*", "any", "Function", "function(number): string", "MyClass", "", "number|MyClass"]) expect(t(unknown), unknown).toBe("undefined");
  });
});

describe("mineLegacyTypes: JSDoc tags and typeof guards", () => {
  const SOURCE = `
/**
 * Describes a value.
 * @param {string|number} v the value
 * @param {boolean} flag upper-case it
 * @param {Object} [extra] optional record
 * @returns {string} the text
 */
function describeValue(v, flag, extra) {
  if (typeof v === "string") return flag ? v.toUpperCase() : v;
  if (typeof v === "number") return String(v);
  return "?";
}
module.exports = describeValue;
`;
  it("reads @param and @returns from the comment directly above the function", () => {
    const [fn] = mineLegacyTypes(SOURCE);
    expect(fn?.name).toBe("describeValue");
    expect(fn?.params.map((p) => [p.name, p.type === undefined ? undefined : renderType(p.type), p.fromJsDoc])).toEqual([
      ["v", "number | string", true],
      ["flag", "boolean", true],
      ["extra", "Record<string, unknown>", true],
    ]);
    expect(fn?.returns === undefined ? undefined : renderType(fn.returns)).toBe("string");
  });
  it("collects the typeof guards of the body per parameter", () => {
    const [fn] = mineLegacyTypes(SOURCE);
    expect(fn?.params[0]?.guards.map((g) => g.kind)).toEqual(["string", "number"]);
    expect(fn?.params[1]?.guards).toEqual([]);
  });
  it("builds a union from several typeof branches when there is no JSDoc", () => {
    const [fn] = mineLegacyTypes('function f(x) { if (typeof x === "string") { return 1; } else if (typeof x === "number") { return 2; } return 3; }');
    expect(fn?.params[0]).toMatchObject({ fromJsDoc: false });
    expect(renderType(fn?.params[0]?.type ?? { kind: "unknown" })).toBe("number | string");
  });
  it("understands typeof on either side, == and !==, boolean guards and Array.isArray", () => {
    const [fn] = mineLegacyTypes('function f(a, b, c) { if ("string" == typeof a) return 1; if (typeof b !== "boolean") return 2; return Array.isArray(c) ? c.length : 0; }');
    expect(fn?.params.map((p) => (p.type === undefined ? "?" : renderType(p.type)))).toEqual(["string", "boolean", "unknown[]"]);
  });
  it("ignores guards of nested functions, guards of other names and typeof checks that name no type", () => {
    const [fn] = mineLegacyTypes('function f(a, b) { var g = function (a) { return typeof a === "string"; }; if (typeof b === "undefined") return 0; if (typeof window === "object") return 1; return g(a); }');
    expect(fn?.params.map((p) => p.type)).toEqual([undefined, undefined]);
  });
  it("finds `var f = function`, `exports.f = function` and `module.exports = function` with their comments", () => {
    const mined = mineLegacyTypes("/** @param {number} n */\nvar a = function (n) { return n; };\n/** @param {string} s @returns {number} */\nexports.b = function (s) { return s.length; };\n/** @param {boolean} ok */\nmodule.exports = function c(ok) { return ok; };");
    expect(mined.map((m) => m.name)).toEqual(["a", "b", "c"]);
    expect(mined.map((m) => renderType(m.params[0]?.type ?? { kind: "unknown" }))).toEqual(["number", "string", "boolean"]);
    expect(mined[1]?.returns === undefined ? undefined : renderType(mined[1].returns)).toBe("number");
  });
  it("does not attach a comment that is not directly above the function, and survives source that does not parse", () => {
    expect(mineLegacyTypes("/** @param {number} n */\nvar other = 1;\nfunction f(n) { return n; }")[0]?.params[0]?.type).toBeUndefined();
    expect(mineLegacyTypes("function (")).toEqual([]);
  });
});

describe("refineSignature", () => {
  const observed: TypeSignature = {
    params: [
      { name: "v", type: { kind: "unknown" }, fuzzedAs: "json" },
      { name: "flag", type: { kind: "boolean" }, fuzzedAs: "boolean" },
    ],
    returns: { kind: "unknown" },
    returnNotes: [],
    samples: 10,
    throws: 0,
  };
  it("replaces an observed unknown by the mined union, takes the JSDoc @returns, and counts what it used", () => {
    const mined = mineLegacyTypes('/**\n * @param {string|number} v\n * @param {boolean} flag\n * @returns {string}\n */\nfunction f(v, flag) { if (typeof v === "string") return v; if (typeof v === "number") return String(v); return "?"; }');
    const refined = refineSignature(observed, mined);
    expect(refined.signature.params.map((p) => [p.name, renderType(p.type), p.minedFrom])).toEqual([
      ["v", "number | string", "jsdoc+typeof"],
      ["flag", "boolean", "jsdoc"],
    ]);
    expect(renderType(refined.signature.returns)).toBe("string");
    expect(refined).toMatchObject({ jsdocTagsUsed: 3, typeofGuardsUsed: 2 });
  });
  it("uses typeof guards alone and never invents a type without evidence", () => {
    const mined = mineLegacyTypes('function f(v, flag) { if (typeof v === "string") return v.length; return 0; }');
    const refined = refineSignature(observed, mined);
    expect(refined.signature.params.map((p) => [renderType(p.type), p.minedFrom])).toEqual([["string", "typeof"], ["boolean", undefined]]);
    expect(renderType(refined.signature.returns)).toBe("unknown");
    expect(refined).toMatchObject({ jsdocTagsUsed: 0, typeofGuardsUsed: 1 });
  });
  it("keeps an observed return type that is not unknown, and matches the function by parameter names", () => {
    const mined = mineLegacyTypes("/** @param {string} v\n * @param {boolean} flag\n * @returns {string} */\nfunction f(v, flag) { return v; }");
    const numeric = { ...observed, returns: { kind: "number" } as const };
    expect(renderType(refineSignature(numeric, mined).signature.returns)).toBe("number");
    const other = mineLegacyTypes("/** @param {string} q */\nfunction g(q) { return q; }");
    expect(refineSignature(observed, other)).toEqual({ signature: observed, jsdocTagsUsed: 0, typeofGuardsUsed: 0 });
  });
  it("never produces any", () => {
    const refined = refineSignature(observed, mineLegacyTypes("/** @param {*} v\n * @param {Function} flag */\nfunction f(v, flag) { return v; }"));
    expect(refined.signature).toEqual(observed);
  });
});

describe("countAny and summarizeTypeInference", () => {
  it("counts explicit any outside comments and strings only", () => {
    expect(countAny("function f(a: any, b: number): any[] { return [] as any[]; }")).toBe(3);
    expect(countAny('// any\n/* any */ const s: string = "any"; const t = `any ${1}`; function f(company: string, many: number) {}')).toBe(0);
  });
  it("reports precise annotations, the mined tags and the any count", () => {
    const sig: TypeSignature = { params: [{ name: "a", type: { kind: "number" }, fuzzedAs: "integer" }, { name: "b", type: { kind: "unknown" }, fuzzedAs: "json" }], returns: { kind: "string" }, returnNotes: [], samples: 1, throws: 0 };
    expect(summarizeTypeInference({ signature: sig, jsdocTagsUsed: 2, typeofGuardsUsed: 1 }, "export function f(a: number, b: any): string { return ''; }", false)).toEqual({ inferredAnnotations: 2, jsdocTagsUsed: 2, typeofGuardsUsed: 1, anyCount: 1 });
    expect(summarizeTypeInference({ signature: sig, jsdocTagsUsed: 0, typeofGuardsUsed: 0 }, "", true).inferredAnnotations).toBe(1);
  });
});

describe("applyBoundaryFixes: an object used as a record is declared Record<string, unknown>, never any", () => {
  it("fixes TS7053 on `const copy = {}`", () => {
    const code = "export function f(k: string): number {\n  const copy = {};\n  copy[k] = 1;\n  return 1;\n}\n";
    const diagnostics = [{ file: "resurrected.ts", line: 3, column: 3, code: 7053, message: "Element implicitly has an 'any' type because expression of type 'string' can't be used to index type '{}'. No index signature with a parameter of type 'string' was found on type '{}'." }];
    const fixed = applyBoundaryFixes(code, diagnostics, "resurrected.ts");
    expect(fixed.code).toContain("const copy: Record<string, unknown> = {};");
    expect(fixed.adjustments).toEqual([]);
    expect(fixed.refinements).toHaveLength(1);
    expect(countAny(fixed.code)).toBe(0);
  });
  it("leaves an index error on anything else alone", () => {
    const code = "const other = { a: 1 };\nother[k];\n";
    const diagnostics = [{ file: "resurrected.ts", line: 2, column: 1, code: 7053, message: "Element implicitly has an 'any' type because expression of type 'string' can't be used to index type '{ a: number; }'." }];
    expect(applyBoundaryFixes(code, diagnostics, "resurrected.ts").changed).toBe(false);
  });
});

describe("POST /api/resurrect: typeInference and strict TypeScript from JSDoc and typeof guards", () => {
  const server = createWebServer();
  let baseUrl = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });
  interface Result {
    success: boolean;
    typeSignatureText?: string;
    typecheck?: { errorCount: number; passed: boolean; adjustments: string[] };
    typeInference?: { inferredAnnotations: number; jsdocTagsUsed: number; typeofGuardsUsed: number; anyCount: number };
  }
  async function resurrect(name: string, legacyCode: string, schema: Record<string, string>): Promise<Result> {
    const res = await fetch(`${baseUrl}/api/resurrect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, legacyCode, schema, fuzzRuns: 100, seed: 5 }) });
    const frames = (await res.text()).split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { kind: string; result?: Result });
    const result = frames.find((f) => f.kind === "result")?.result;
    if (result === undefined) throw new Error("no result");
    return result;
  }

  it("emits string | number from two typeof branches and the JSDoc, with 0 any and tsc --strict: 0 errors", async () => {
    const code = [
      "/**",
      " * @param {string|number} v the value",
      " * @param {boolean} flag upper-case strings",
      " * @returns {string}",
      " */",
      "function describeValue(v, flag) {",
      '  if (typeof v === "string") { return flag ? v.toUpperCase() : v; }',
      '  if (typeof v === "number") { return "n" + v; }',
      '  return "?";',
      "}",
      "module.exports = describeValue;",
    ].join("\n");
    const r = await resurrect("describeValue", code, { v: "json", flag: "boolean" });
    expect(r.success).toBe(true);
    expect(r.typecheck).toMatchObject({ errorCount: 0, passed: true });
    expect(r.typecheck?.adjustments).toEqual([]);
    expect(r.typeSignatureText).toBe("describeValue(v: number | string, flag: boolean): string");
    expect(r.typeInference).toEqual({ inferredAnnotations: 3, jsdocTagsUsed: 3, typeofGuardsUsed: 2, anyCount: 0 });
  }, 90_000);

  it("narrows with Array.isArray and typeof alone (no JSDoc): unknown[] and a union instead of unknown", async () => {
    const code = [
      "function measure(list, label) {",
      "  if (!Array.isArray(list)) { return 0; }",
      '  if (typeof label === "string") { return list.length + label.length; }',
      '  if (typeof label === "number") { return list.length + label; }',
      "  return list.length;",
      "}",
      "module.exports = measure;",
    ].join("\n");
    const r = await resurrect("measure", code, { list: "json", label: "json" });
    expect(r.success).toBe(true);
    expect(r.typecheck?.errorCount).toBe(0);
    expect(r.typeSignatureText).toBe("measure(list: unknown[], label: number | string): number");
    expect(r.typeInference).toMatchObject({ jsdocTagsUsed: 0, typeofGuardsUsed: 3, anyCount: 0 });
  }, 90_000);

  it("falls back to the observed types when a mined type does not pass tsc --strict, so 0 errors holds", async () => {
    const code = ["/**", " * @param {number} s a wrong tag: the body treats s as a string", " * @returns {number}", " */", "function lengthOf(s) {", "  return s.length;", "}", "module.exports = lengthOf;"].join("\n");
    const r = await resurrect("lengthOf", code, { s: "string" });
    expect(r.success).toBe(true);
    expect(r.typecheck).toMatchObject({ errorCount: 0, passed: true });
    expect(r.typeSignatureText).toBe("lengthOf(s: string): number");
    expect(r.typeInference).toMatchObject({ jsdocTagsUsed: 0, typeofGuardsUsed: 0, anyCount: 0 });
  }, 90_000);

  it("reports the migration-boundary any that remains for code without mined types", async () => {
    const code = "function merge(target, source) { for (var key in source) { target[key] = source[key]; } return target; }\nmodule.exports = merge;";
    const r = await resurrect("merge", code, { target: "json", source: "json" });
    expect(r.success).toBe(true);
    expect(r.typecheck?.errorCount).toBe(0);
    expect(r.typeInference?.anyCount).toBeGreaterThan(0);
  }, 90_000);
});
