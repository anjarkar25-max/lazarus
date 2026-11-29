// V23 R5: Typed JSDoc ES2022 (.mjs) and CJS-Compat TS (.cts) targets, POST /api/emit-target, and the untouched default bundle.
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ResurrectionOrchestrator } from "../../crew/orchestrator.js";
import { annotateModuleJsDoc, compareRuntimeAst, emitCjsCompat, jsDocFunctionOf } from "../../crew/ts-emit.js";
import { scanLegacyAst } from "../../sandbox/ast-scanner.js";
import { closeSharedTsVerifier, verifyStrictTypeScript } from "../../crew/ts-verifier.js";
import { TARGET_FILES, bundleToZipEntries, generateResurrectionBundle } from "../../exporter/bundle.js";
import { readZip } from "../../exporter/zip.js";
import { createWebServer } from "../server.js";

const LEGACY = "function avg(a, b) { var s = (a + b) | 0; return s / 2; }";
const SCHEMA = { a: "number", b: "number" } as const;

describe("annotateModuleJsDoc", () => {
  const SOURCE = "export function add(a, b) {\n  return a + b;\n}\n";
  it("adds `// @ts-check` and @param/@returns blocks from the inferred types, and nothing else (the runtime AST is unchanged)", () => {
    const out = annotateModuleJsDoc(SOURCE, [{ name: "add", params: [{ name: "a", type: "number" }, { name: "b", type: "number" }], returns: "number" }]);
    expect(out.annotated).toEqual(["add"]);
    expect(out.code).toBe("// @ts-check\n/**\n * @param {number} a\n * @param {number} b\n * @returns {number}\n */\nexport function add(a, b) {\n  return a + b;\n}\n");
    expect(compareRuntimeAst(out.code, SOURCE)).toEqual({ equivalent: true, compared: 1 });
  });
  it("keeps the module as it is (plus the header) when a function has no types or the source does not parse", () => {
    expect(annotateModuleJsDoc(SOURCE, []).code).toBe(`// @ts-check\n${SOURCE}`);
    expect(annotateModuleJsDoc("export function (", [{ name: "x", params: [], returns: "unknown" }]).annotated).toEqual([]);
  });
  it("reuses a Type Alchemist V2 signature (jsDocFunctionOf)", () => {
    const sig = { params: [{ name: "n", type: { kind: "number" as const }, fuzzedAs: "integer" as const }], returns: { kind: "string" as const }, samples: 5, throws: 0, returnNotes: [] };
    expect(jsDocFunctionOf("f", sig as never)).toEqual({ name: "f", params: [{ name: "n", type: "number" }], returns: "string" });
  });
});

describe("emitCjsCompat", () => {
  it("drops `export` from each function and closes with export = name; for one function", () => {
    const ts = "/** doc */\nexport function add(a: number, b: number): number {\n  return a + b;\n}\n";
    expect(emitCjsCompat(ts)).toBe("/** doc */\nfunction add(a: number, b: number): number {\n  return a + b;\n}\n\nexport = add;\n");
  });
  it("exports several functions as one object", () => {
    const out = emitCjsCompat("export function a(): number { return 1; }\nexport function b(): number { return 2; }\n");
    expect(out).toContain("export = { a, b };");
    expect(out).not.toMatch(/^export function/m);
  });
});

describe("compareRuntimeAst", () => {
  it("ignores comments, formatting and the export wrapper, and compares the IIFE the Necromancer emits", () => {
    const modern = "// header\n(function avg(a, b) {\n  const s = Math.trunc(a + b) || 0;\n  return s / 2;\n})(typeof a !== \"undefined\" ? a : undefined, typeof b !== \"undefined\" ? b : undefined);";
    const mjs = "// @ts-check\n/** @param {number} a */\nexport function avg(a, b) { const s = Math.trunc(a+b) || 0; return s/2; }";
    expect(compareRuntimeAst(mjs, modern)).toEqual({ equivalent: true, compared: 1 });
  });
  it("reports a changed body, changed parameters, a missing function and unparseable input", () => {
    const modern = "function f(a) { return a + 1; }";
    expect(compareRuntimeAst("export function f(a) { return a + 2; }", modern)).toMatchObject({ equivalent: false, reason: "f: body differs" });
    expect(compareRuntimeAst("export function f(b) { return b + 1; }", modern)).toMatchObject({ equivalent: false, reason: "f: parameters differ" });
    expect(compareRuntimeAst("export function g(a) { return a + 1; }\nexport function h() {}", modern)).toMatchObject({ equivalent: false });
    expect(compareRuntimeAst("export function (", modern)).toMatchObject({ equivalent: false, reason: "the emitted .mjs does not parse" });
    expect(compareRuntimeAst("export function f(a) { return a; }", "function (")).toMatchObject({ equivalent: false, reason: "modernCode does not parse" });
    expect(compareRuntimeAst("// nothing", modern)).toMatchObject({ equivalent: false, reason: "the emitted .mjs has no function" });
  });
  it("compares a bare script specimen (a statement list ending in an expression) with the function body that returns it", () => {
    const modern = "// Resurrected\nlet h = 0;\nfor (let i = 0; i < text.length; i++) {\n  h = h * 31 + text.charCodeAt(i) | 0;\n}\nh;";
    const mjs = "// @ts-check\n/** @param {string} text */\nexport function stringHash32(text) {\n  let h = 0;\n  for (let i = 0; i < text.length; i++) {\n    h = h * 31 + text.charCodeAt(i) | 0;\n  }\n  return h;\n}\n";
    expect(compareRuntimeAst(mjs, modern)).toEqual({ equivalent: true, compared: 1 });
    // A different return value or loop body is still caught.
    expect(compareRuntimeAst(mjs.replace("return h;", "return h + 1;"), modern).equivalent).toBe(false);
    expect(compareRuntimeAst(mjs.replace("* 31", "* 33"), modern).equivalent).toBe(false);
    expect(compareRuntimeAst(mjs, "")).toMatchObject({ equivalent: false, reason: "modernCode has no function stringHash32" });
  });
  it("compares every function of a multi-export module by name", () => {
    const modern = "function a(x) { return x; }\nfunction b(y) { return y * 2; }";
    expect(compareRuntimeAst("export function a(x) { return x; }\nexport function b(y) { return y * 2; }", modern)).toEqual({ equivalent: true, compared: 2 });
    expect(compareRuntimeAst("export function a(x) { return x; }\nexport function b(y) { return y * 3; }", modern)).toMatchObject({ equivalent: false, reason: "b: body differs" });
  });
});

describe("the shared tsc verifier with allowJs + checkJs", () => {
  afterAll(() => closeSharedTsVerifier());
  it("checks a .mjs file as strict JavaScript: JSDoc types are enforced", async () => {
    const good = await verifyStrictTypeScript({ "m.mjs": "// @ts-check\n/**\n * @param {number} a\n * @returns {number}\n */\nexport function f(a) { return a + 1; }\n" });
    expect(good).toMatchObject({ passed: true, errorCount: 0, filesChecked: 1 });
    const bad = await verifyStrictTypeScript({ "m.mjs": "// @ts-check\n/**\n * @param {number} a\n * @returns {string}\n */\nexport function f(a) { return a + 1; }\n" });
    expect(bad.passed).toBe(false);
    expect(bad.diagnostics[0]?.file).toBe("m.mjs");
    expect(bad.diagnostics[0]?.message).toMatch(/not assignable|number/);
    const implicit = await verifyStrictTypeScript({ "m.mjs": "// @ts-check\nexport function f(a) { return a; }\n" });
    expect(implicit.passed).toBe(false); // strict: noImplicitAny applies to JavaScript too
  });
  it("a .cts file is checked as CommonJS TypeScript and `export =` is accepted", async () => {
    const ok = await verifyStrictTypeScript({ "m.cts": "function f(a: number): number { return a + 1; }\nexport = f;\n" });
    expect(ok.passed).toBe(true);
    const bad = await verifyStrictTypeScript({ "m.cts": "function f(a: number): number { return a + 'x'; }\nexport = f;\n" });
    expect(bad.passed).toBe(false);
  });
  it("leaves the TypeScript-only check as it was (no JavaScript is allowed without a .mjs file)", async () => {
    const ts = await verifyStrictTypeScript({ "resurrected.ts": "export function f(a: number): number { return a; }\n" });
    expect(ts).toMatchObject({ passed: true, filesChecked: 1 });
  });
});

describe("the bundle keeps the default 8 files and puts the targets beside them", () => {
  const input = { specimenName: "avg", legacyCode: LEGACY, modernCode: "function avg(a, b) { return (a + b) / 2; }", specMarkdown: "# s", schema: SCHEMA };
  it("`targets` is separate from `files`; files and the certificate subject (resurrected.ts) are untouched", () => {
    const bundle = generateResurrectionBundle(input);
    expect(Object.keys(bundle.files).sort()).toEqual(["resurrected.test.ts", "resurrected.ts", ".github/workflows/lazarus-parity.yml", "SPEC.md"].sort());
    expect(Object.keys(bundle.targets ?? {}).sort()).toEqual(["cts", "mjs"]);
    expect(Object.keys(bundle.files).some((f) => /\.(cts|jsdoc\.mjs)$/.test(f))).toBe(false);
    expect(bundle.targets?.mjs).toMatch(/^\/\/ @ts-check\n/);
    expect(bundle.targets?.cts).toMatch(/export = avg;\n$/);
  });
  it("a default .zip lists no target file; a selected target adds exactly that one file", () => {
    const bundle = generateResurrectionBundle(input);
    const base = bundleToZipEntries(bundle).map((e) => e.name);
    expect(base).not.toContain(TARGET_FILES.mjs);
    expect(base).not.toContain(TARGET_FILES.cts);
    expect(bundleToZipEntries(bundle, undefined).map((e) => e.name)).toEqual(base);
    const mjs = bundleToZipEntries(bundle, "mjs").map((e) => e.name);
    expect(mjs).toEqual([...base.slice(0, base.indexOf("resurrection.patch")), TARGET_FILES.mjs, ...base.slice(base.indexOf("resurrection.patch"))]);
    expect(bundleToZipEntries(bundle, "cts").map((e) => e.name)).toContain("resurrected.cts");
    expect(TARGET_FILES).toEqual({ mjs: "resurrected.jsdoc.mjs", cts: "resurrected.cts" });
  });
  it("a multi-export module gets both targets too", () => {
    const bundle = generateResurrectionBundle({
      ...input,
      functions: [
        { name: "inc", schema: { n: "integer" }, legacyCode: "function inc(n) { return n + 1; }", modernCode: "function inc(n) { return n + 1; }" },
        { name: "dec", schema: { n: "integer" }, legacyCode: "function dec(n) { return n - 1; }", modernCode: "function dec(n) { return n - 1; }" },
      ],
    });
    expect(bundle.targets?.cts).toContain("export = { inc, dec };");
    expect(bundle.targets?.mjs).toContain("@param {number} n");
  });
});

describe("POST /api/emit-target and the zip target", () => {
  const server = createWebServer();
  let base = "";
  let modernCode = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const scan = scanLegacyAst(LEGACY);
    modernCode = (await new ResurrectionOrchestrator().resurrect({ name: "avg", legacyCode: scan.primaryExpression, schema: SCHEMA, fuzzRuns: 20, exact: true })).modernCode;
  }, 60_000);
  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await closeSharedTsVerifier();
  });
  const post = (path: string, body: unknown): Promise<Response> => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const emit = (extra: Record<string, unknown> = {}): Promise<Response> => post("/api/emit-target", { legacyCode: LEGACY, modernCode, target: "mjs", name: "avg", schema: SCHEMA, ...extra });
  type Emitted = { target: string; file: string; code: string; typecheck: { passed: boolean; errorCount: number; engine: string }; astEquivalence?: { equivalent: boolean; compared: number }; verified: boolean; cached: boolean };

  it(".mjs: typed JSDoc ES2022, verified with tsc --strict --checkJs and an identical runtime AST", async () => {
    const res = await emit();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Emitted;
    expect(body).toMatchObject({ target: "mjs", file: "resurrected.jsdoc.mjs", verified: true, cached: false });
    expect(body.code.startsWith("// @ts-check\n")).toBe(true);
    expect(body.code).toContain("@param {number} a");
    expect(body.code).toMatch(/export function avg\(a, b\) \{/);
    expect(body.typecheck).toMatchObject({ passed: true, errorCount: 0 });
    expect(body.astEquivalence).toEqual({ equivalent: true, compared: 1 });
    expect(compareRuntimeAst(body.code, modernCode).equivalent).toBe(true);
  });
  it(".cts: a typed function with export = name;, verified by the same tsc verifier", async () => {
    const body = (await (await emit({ target: "cts" })).json()) as Emitted;
    expect(body).toMatchObject({ target: "cts", file: "resurrected.cts", verified: true });
    expect(body.code).toMatch(/\nexport = avg;\n$/);
    expect(body.code).not.toMatch(/^export function/m);
    expect(body.typecheck).toMatchObject({ passed: true, errorCount: 0 });
    expect(body.astEquivalence).toBeUndefined();
  });
  it("caches by SHA-256 of the request: the second identical call is served from the LRU", async () => {
    const first = (await (await emit({ name: "avgCache" })).json()) as Emitted;
    const second = (await (await emit({ name: "avgCache" })).json()) as Emitted;
    expect([first.cached, second.cached]).toEqual([false, true]);
    expect(second.code).toBe(first.code);
    const other = (await (await emit({ name: "avgCache", target: "cts" })).json()) as Emitted;
    expect(other.cached).toBe(false);
  });
  it("answers 429 BUSY while another emit is running", async () => {
    const results = await Promise.all([emit({ name: "busyA", modernCode: `${modernCode}\n// a` }), emit({ name: "busyB", modernCode: `${modernCode}\n// b` })]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 429]);
    const busy = results.find((r) => r.status === 429);
    expect(await busy?.json()).toMatchObject({ code: "BUSY" });
  });
  it("is strict: unknown keys, a bad target, empty or oversized code and bad JSON are 400, never a crash", async () => {
    expect((await emit({ extra: 1 })).status).toBe(400);
    expect((await emit({ target: "ts" })).status).toBe(400);
    expect((await emit({ modernCode: "" })).status).toBe(400);
    expect((await emit({ modernCode: "x".repeat(64_001) })).status).toBe(400);
    expect((await emit({ schema: { a: 1 } })).status).toBe(400);
    const bad = await fetch(`${base}/api/emit-target`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{nope" });
    expect(bad.status).toBe(400);
    const message = ((await (await emit({ extra: 1 })).json()) as { error: string }).error;
    expect(message).toContain("Invalid emit-target request");
  });
  it("reports a failing check honestly instead of hiding it", async () => {
    const res = await emit({ name: "broken", modernCode: "function broken(a) { return a +; }" });
    const body = (await res.json()) as { error?: string; verified?: boolean; astEquivalence?: { equivalent: boolean } };
    // Either the request is refused, or the answer says it is not verified (a false AST claim is never made).
    expect(body.error !== undefined || body.verified === false).toBe(true);
    if (body.astEquivalence !== undefined) expect(body.astEquivalence.equivalent).toBe(false);
  });

  const exportBody = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ specimenName: "avg", legacyCode: LEGACY, modernCode, specMarkdown: "# s", fuzzRuns: 20, seed: 7, schema: SCHEMA, ...extra });
  it("/api/export-zip: the default archive is byte-compatible (no target file) and a selected target adds one file", async () => {
    const readNames = async (extra: Record<string, unknown>): Promise<{ names: string[]; bytes: Buffer }> => {
      const res = await post("/api/export-zip", exportBody(extra));
      expect(res.status).toBe(200);
      const bytes = Buffer.from(await res.arrayBuffer());
      return { names: readZip(bytes).map((e) => e.name), bytes };
    };
    const plain = await readNames({});
    const explicit = await readNames({ target: "ts" });
    expect(explicit.names).toEqual(plain.names);
    expect(plain.names).toContain("resurrected.ts");
    expect(plain.names).not.toContain("resurrected.jsdoc.mjs");
    expect(plain.names).not.toContain("resurrected.cts");
    const mjs = await readNames({ target: "mjs" });
    expect(mjs.names.filter((n) => !plain.names.includes(n))).toEqual(["resurrected.jsdoc.mjs"]);
    const cts = await readNames({ target: "cts" });
    expect(cts.names.filter((n) => !plain.names.includes(n))).toEqual(["resurrected.cts"]);
    expect((await post("/api/export-zip", exportBody({ target: "wasm" }))).status).toBe(400);
  }, 60_000);
  it("/api/export-bundle: `targets` sits beside `files`, the file list stays the same and the Ed25519 subject is resurrected.ts", async () => {
    const body = (await (await post("/api/export-bundle", exportBody())).json()) as { files: Record<string, string>; targets: Record<string, string>; signature: { payload: { resurrectedSha256: string } } };
    expect(Object.keys(body.files)).not.toContain("resurrected.cts");
    expect(Object.keys(body.targets).sort()).toEqual(["cts", "mjs"]);
    expect(body.signature.payload.resurrectedSha256).toBe(createHash("sha256").update(body.files["resurrected.ts"] ?? "").digest("hex"));
    // The .cts target mirrors the final verified resurrected.ts.
    expect(body.targets["cts"]).toContain("export = avg;");
  }, 60_000);
});
