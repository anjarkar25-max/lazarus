import type { AddressInfo } from "node:net";
import { parse } from "acorn";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonicalPayload, CertificatePayloadSchema, signCertificate, verifyBundleZip, verifyCertificate } from "../../exporter/cert-crypto.js";
import { readZip } from "../../exporter/zip.js";
import { PooledProbeRunner } from "../../sandbox/pool.js";
import { createWebServer } from "../../web/server.js";
import { COUNTER_NAME, coverageInputs, coverageProbe, instrumentBranches, measureBranchCoverage, summarizeCoverage, type BranchCoverage } from "../branch-coverage.js";
import { FRANKENSTEIN_CODE, FRANKENSTEIN_SCHEMA } from "../frankenstein-specimen.js";
import { ResurrectionOrchestrator } from "../orchestrator.js";
import { closeSharedTsVerifier } from "../ts-verifier.js";

afterAll(async () => {
  await closeSharedTsVerifier();
});

const kindsOf = (source: string): string[] => instrumentBranches(source).branches.map((b) => b.kind);

describe("instrumentBranches: every conditional branch, found with Acorn", () => {
  it("finds if consequent and alternate, ternary arms, short-circuit operands, loop bodies, switch cases and catch clauses", () => {
    const source = [
      "function f(a, b) {",
      "  if (a) { b = 1; } else { b = 2; }", // if-consequent + if-alternate
      "  var t = a ? 1 : 2;", // ternary x2
      "  var u = a && b;", // logical
      "  var v = a || b;", // logical
      "  for (var i = 0; i < 2; i++) { b++; }", // loop
      "  while (b < 0) { b++; }", // loop
      "  do { b++; } while (b < 0);", // loop
      "  for (var k in a) { b++; }", // loop
      "  for (var x of [1]) { b++; }", // loop
      "  switch (a) { case 1: b = 1; break; case 2: b = 2; break; default: b = 3; }", // 3 switch-case
      "  try { b = 1; } catch (e) { b = 2; }", // catch
      "  return b ?? 0;", // logical (??)
      "}",
    ].join("\n");
    expect(kindsOf(source).sort()).toEqual(
      [
        "if-consequent", "if-alternate", "ternary", "ternary", "logical", "logical", "loop", "loop", "loop", "loop", "loop",
        "switch-case", "switch-case", "switch-case", "catch", "logical",
      ].sort()
    );
  });
  it("reports the 1-based line of each branch and numbers the ids in source order", () => {
    const { branches } = instrumentBranches("function f(a) {\n  if (a) {\n    return 1;\n  } else {\n    return a ? 2 : 3;\n  }\n}");
    expect(branches.map((b) => [b.id, b.kind, b.line])).toEqual([
      ["b0", "if-consequent", 2],
      ["b1", "if-alternate", 4],
      ["b2", "ternary", 5],
      ["b3", "ternary", 5],
    ]);
  });
  it("only inserts text, so the instrumented code has the same number of lines and still parses", () => {
    const source = "// header\nfunction f(a, b) {\n  if (a) b = 1; else b = 2\n  var t = a ? (b ? 1 : 2) : 3\n  while (b < 5) b++\n  return a && (b || t)\n}\n";
    const out = instrumentBranches(source);
    expect(out.code.split("\n").length).toBe(source.split("\n").length);
    expect(() => parse(out.code, { ecmaVersion: "latest", sourceType: "script" })).not.toThrow();
    expect(out.code).toContain(`${COUNTER_NAME}[0]++`);
  });
  it("wraps a braceless arm in a block so the counter runs only with that arm", () => {
    const out = instrumentBranches("var r; if (a) r = 1; else r = 2;");
    expect(out.code).toBe(`var r; if (a) { ${COUNTER_NAME}[0]++; r = 1; } else { ${COUNTER_NAME}[1]++; r = 2; }`);
  });
  it("returns source that does not parse unchanged, with no branches", () => {
    expect(instrumentBranches("function (")).toEqual({ code: "function (", branches: [] });
    expect(instrumentBranches("var x = 1;").branches).toEqual([]);
  });
  it("leaves out the Studio harness arguments (typeof a !== \"undefined\" ? a : undefined)", () => {
    const wrapped = '(function f(a) { return a ? 1 : 2; })(typeof a !== "undefined" ? a : undefined);';
    expect(kindsOf(wrapped)).toEqual(["ternary", "ternary"]);
    // The same shape anywhere else is the specimen's own branch.
    expect(kindsOf('var q = typeof a !== "undefined" ? a : undefined;')).toEqual(["ternary", "ternary"]);
  });
});

describe("hit counts inside the sandbox", () => {
  it("counts exactly how often every arm ran for one input (if/else, ternary, loop)", async () => {
    await using pool = new PooledProbeRunner();
    const source = "var out = 0; for (var i = 0; i < n; i++) { if (i % 2 === 0) { out += 1; } else { out += 2; } } out > 3 ? 'big' : 'small';";
    const inst = instrumentBranches(source);
    const res = await pool.run({ code: coverageProbe(inst), context: { n: 5 } });
    const byKind = Object.fromEntries(inst.branches.map((b, i) => [`${b.kind}@${b.line}#${i}`, (res.output as number[])[i]]));
    expect(byKind).toEqual({ "loop@1#0": 5, "if-consequent@1#1": 3, "if-alternate@1#2": 2, "ternary@1#3": 1, "ternary@1#4": 0 });
  });
  it("keeps the hits of a run that throws", async () => {
    await using pool = new PooledProbeRunner();
    const inst = instrumentBranches("if (n > 0) { throw new Error('boom'); } else { 1; }");
    const res = await pool.run({ code: coverageProbe(inst), context: { n: 1 } });
    expect(res.output).toEqual([1, 0]);
  });
  it("proves 100% for a function whose arms the fuzz run reaches, with signed-ready totals", async () => {
    await using pool = new PooledProbeRunner();
    const code = "var s = n < 0 ? 'neg' : n === 0 ? 'zero' : 'pos'; if (s === 'zero') { s = 'z'; } s;";
    const cov = await measureBranchCoverage({ code, schema: { n: "integer" }, executor: pool, seed: 11 });
    expect(cov).toMatchObject({ totalBranches: 5, hitBranches: 5, percentage: 100, uncoveredLines: [] });
    expect(cov?.coveredLines).toEqual([1]);
    expect(cov?.branches.every((b) => b.hits > 0)).toBe(true);
  });
  it("reports an arm the fuzz run never reaches as uncovered, with its line", async () => {
    await using pool = new PooledProbeRunner();
    const code = "var r = 0;\nif (n === 424242424) {\n  r = 1;\n} else {\n  r = 2;\n}\nr;";
    const cov = await measureBranchCoverage({ code, schema: { n: "integer" }, executor: pool, seed: 3 });
    expect(cov).toMatchObject({ totalBranches: 2, hitBranches: 1, percentage: 50, coveredLines: [4], uncoveredLines: [2] });
    expect(cov?.branches.find((b) => b.line === 2)?.hits).toBe(0);
  });
  it("is deterministic for a given code, schema and seed, and the seed changes the inputs", async () => {
    await using pool = new PooledProbeRunner();
    const code = "n % 7 === 0 ? 'seven' : n % 3 === 0 ? 'three' : 'other';";
    const a = await measureBranchCoverage({ code, schema: { n: "integer" }, executor: pool, seed: 5 });
    const b = await measureBranchCoverage({ code, schema: { n: "integer" }, executor: pool, seed: 5 });
    const c = await measureBranchCoverage({ code, schema: { n: "integer" }, executor: pool, seed: 6 });
    expect(b).toEqual(a);
    expect(c?.branches.map((x) => x.hits)).not.toEqual(a?.branches.map((x) => x.hits));
  });
  it("runs the counters in the vm context only: nothing reaches the host, and one warm worker serves the whole measurement", async () => {
    await using pool = new PooledProbeRunner();
    await measureBranchCoverage({ code: "if (n > 0) { 1; } else { 2; }", schema: { n: "integer" }, executor: pool, seed: 1 });
    expect((globalThis as Record<string, unknown>)[COUNTER_NAME]).toBeUndefined();
    expect(pool.stats.spawns).toBe(1);
    expect(pool.stats.probes).toBeGreaterThan(100);
  });
  it("cannot be used to run code on the host: the instrumented source is evaluated inside the context", async () => {
    await using pool = new PooledProbeRunner();
    const inst = instrumentBranches("if (typeof process !== 'undefined' && typeof process.exit === 'function') { 1; } else { 2; }");
    const res = await pool.run({ code: coverageProbe(inst), context: {} });
    expect((res.output as number[]).slice(0, 1)).toEqual([0]);
  });
  it("exercises a prototype-pollution guard with the Security Exorcist's exploit payloads", async () => {
    await using pool = new PooledProbeRunner();
    const code = "var out = 0; for (var key in meta) { if (key === '__proto__' || key === 'constructor') { continue; } out += 1; } out;";
    const cov = await measureBranchCoverage({ code, schema: { meta: "json" }, executor: pool, seed: 2 });
    expect(cov?.percentage).toBe(100);
    expect(coverageInputs({ meta: "json" }, 2).some((i) => i.prelude.includes("__proto__"))).toBe(true);
  });
  it("claims nothing for code without branches or code that does not parse", async () => {
    await using pool = new PooledProbeRunner();
    expect(await measureBranchCoverage({ code: "n + 1;", schema: { n: "integer" }, executor: pool })).toBeUndefined();
    expect(await measureBranchCoverage({ code: "function (", schema: { n: "integer" }, executor: pool })).toBeUndefined();
  });
  it("summarizes lines: a line is covered only when every branch that starts on it was hit", () => {
    const cov: BranchCoverage = summarizeCoverage(
      [{ id: "b0", kind: "ternary", line: 3 }, { id: "b1", kind: "ternary", line: 3 }, { id: "b2", kind: "catch", line: 5 }],
      [4, 0, 2]
    );
    expect(cov).toMatchObject({ totalBranches: 3, hitBranches: 2, percentage: 66.7, coveredLines: [5], uncoveredLines: [3] });
  });
});

describe("the Orchestrator measures coverage only when asked", () => {
  it("returns branchCoverage for a proven resurrection and nothing by default", async () => {
    const legacyCode = "var r = n < 0 ? -1 : n === 0 ? 0 : 1; r;";
    const base = { name: "sign", legacyCode, schema: { n: "integer" as const }, fuzzRuns: 40, seed: 8, exact: true };
    const plain = await new ResurrectionOrchestrator().resurrect(base);
    expect(plain.success).toBe(true);
    expect(plain).not.toHaveProperty("branchCoverage");
    const measured = await new ResurrectionOrchestrator().resurrect({ ...base, branchCoverage: true });
    expect(measured.branchCoverage).toMatchObject({ totalBranches: 4, hitBranches: 4, percentage: 100 });
  }, 60_000);
});

describe("POST /api/resurrect and /api/export-zip carry the coverage into the signature and the report", () => {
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
    modernCode: string;
    numRuns: number;
    proofSeed: number;
    typeSignature?: unknown;
    branchCoverage?: BranchCoverage;
    certificate?: { signature: { payload: Record<string, unknown>; canonical: string; signatureB64: string; publicKeyPem: string } };
  }
  async function resurrect(name: string, legacyCode: string, schema: Record<string, string>, seed = 21): Promise<Result> {
    const res = await fetch(`${baseUrl}/api/resurrect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, legacyCode, schema, fuzzRuns: 100, seed }) });
    const frames = (await res.text()).split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { kind: string; result?: Result });
    const result = frames.find((f) => f.kind === "result")?.result;
    if (result === undefined) throw new Error("no result");
    return result;
  }

  it("adds the additive branchCoverage payload and signs branchesHit and branchesTotal", async () => {
    const r = await resurrect("legacyFrankensteinEngine", FRANKENSTEIN_CODE, { ...FRANKENSTEIN_SCHEMA });
    const cov = r.branchCoverage;
    expect(cov).toBeDefined();
    expect(Object.keys(cov ?? {})).toEqual(["totalBranches", "hitBranches", "percentage", "coveredLines", "uncoveredLines", "branches"]);
    expect(cov).toMatchObject({ totalBranches: 20, hitBranches: 20, percentage: 100, uncoveredLines: [] });
    for (const b of cov?.branches ?? []) expect(Object.keys(b)).toEqual(["id", "kind", "line", "hits"]);
    const sig = r.certificate?.signature;
    expect(sig?.payload).toMatchObject({ branchesHit: 20, branchesTotal: 20, proofSeed: 21 });
    expect(Object.keys(sig?.payload ?? {}).slice(-3)).toEqual(["proofSeed", "branchesHit", "branchesTotal"]);
    const checked = CertificatePayloadSchema.parse(sig?.payload);
    expect(canonicalPayload(checked)).toBe(sig?.canonical);
    expect(verifyCertificate({ payload: sig?.payload, signatureB64: sig?.signatureB64 ?? "", publicKeyPem: sig?.publicKeyPem ?? "", resurrectedCode: r.modernCode })).toMatchObject({ valid: true });
  }, 90_000);

  it("breaks the signature when the signed coverage is changed by one", async () => {
    const r = await resurrect("legacyFrankensteinEngine", FRANKENSTEIN_CODE, { ...FRANKENSTEIN_SCHEMA });
    const sig = r.certificate?.signature;
    const forged = { ...(sig?.payload ?? {}), branchesHit: 19 };
    const verdict = verifyCertificate({ payload: forged, signatureB64: sig?.signatureB64 ?? "", publicKeyPem: sig?.publicKeyPem ?? "", resurrectedCode: r.modernCode });
    expect(verdict.valid).toBe(false);
    expect(verdict.reason).toContain("Signature mismatch");
  }, 90_000);

  it("keeps the canonical bytes of a payload signed without coverage exactly as before", () => {
    const withoutCoverage = signCertificate({ legacySource: "a", resurrectedSource: "b", paritySummary: "p", issuedAt: "2026-01-01T00:00:00.000Z", proofSeed: 7 });
    expect(withoutCoverage.canonical).toBe(
      `{"legacySha256":"${withoutCoverage.payload.legacySha256}","resurrectedSha256":"${withoutCoverage.payload.resurrectedSha256}","paritySummary":"p","mutantsKilled":null,"tscStrictErrors":null,"issuedAt":"2026-01-01T00:00:00.000Z","proofSeed":7}`
    );
    const withCoverage = signCertificate({ legacySource: "a", resurrectedSource: "b", paritySummary: "p", issuedAt: "2026-01-01T00:00:00.000Z", proofSeed: 7, branchCoverage: { hit: 3, total: 4 } });
    expect(withCoverage.canonical).toBe(`${withoutCoverage.canonical.slice(0, -1).replace(withoutCoverage.payload.resurrectedSha256, withCoverage.payload.resurrectedSha256)},"branchesHit":3,"branchesTotal":4}`);
  });

  it("recomputes the coverage on the server for the zip, signs it, prints it in RESURRECTION_REPORT.html and verifies it via /api/verify-bundle", async () => {
    const r = await resurrect("legacyFrankensteinEngine", FRANKENSTEIN_CODE, { ...FRANKENSTEIN_SCHEMA });
    const body = { specimenName: "legacyFrankensteinEngine", legacyCode: FRANKENSTEIN_CODE, modernCode: r.modernCode, schema: FRANKENSTEIN_SCHEMA, fuzzRuns: r.numRuns, seed: r.proofSeed, attempts: 2, healed: true, typeSignature: r.typeSignature };
    const res = await fetch(`${baseUrl}/api/export-zip`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, branchCoverage: true }) });
    expect(res.status).toBe(200);
    const zip = Buffer.from(await res.arrayBuffer());
    const files = new Map(readZip(zip).map((e) => [e.name, e.data.toString("utf8")] as const));
    const cert = JSON.parse(files.get("certificate.json") ?? "{}") as { payload: Record<string, unknown>; signatureB64: string; publicKeyPem: string };
    expect(cert.payload).toMatchObject({ branchesHit: 20, branchesTotal: 20 });
    const report = files.get("RESURRECTION_REPORT.html") ?? "";
    expect(report).toContain("Branches Proven: 20/20 (100%)");
    expect(report).toContain("Types Inferred: 5 strict (0 any)");
    expect(report).toContain("tsc --strict: 0 errors");
    expect(verifyBundleZip(zip)).toMatchObject({ valid: true, trustedKey: true });
    const api = await fetch(`${baseUrl}/api/verify-bundle`, { method: "POST", headers: { "Content-Type": "application/zip" }, body: zip });
    expect(await api.json()).toMatchObject({ valid: true });
    // One changed byte of the signed coverage is a signature mismatch in the bundle verifier too.
    const forged = (files.get("certificate.json") ?? "").replace('"branchesHit": 20', '"branchesHit": 19');
    expect(forged).not.toBe(files.get("certificate.json"));
    const flipped = verifyCertificate({ payload: { ...cert.payload, branchesHit: 19 }, signatureB64: cert.signatureB64, publicKeyPem: cert.publicKeyPem, resurrectedCode: files.get("resurrected.ts") ?? "" });
    expect(flipped.valid).toBe(false);
  }, 120_000);

  it("never signs a client figure: without the flag the zip carries no coverage, and a client-sent number is ignored", async () => {
    const r = await resurrect("legacyFrankensteinEngine", FRANKENSTEIN_CODE, { ...FRANKENSTEIN_SCHEMA });
    const body = { specimenName: "legacyFrankensteinEngine", legacyCode: FRANKENSTEIN_CODE, modernCode: r.modernCode, schema: FRANKENSTEIN_SCHEMA, fuzzRuns: r.numRuns, seed: r.proofSeed, typeSignature: r.typeSignature, branchesHit: 1, branchesTotal: 1 };
    const res = await fetch(`${baseUrl}/api/export-zip`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const files = new Map(readZip(Buffer.from(await res.arrayBuffer())).map((e) => [e.name, e.data.toString("utf8")] as const));
    const cert = JSON.parse(files.get("certificate.json") ?? "{}") as { payload: Record<string, unknown> };
    expect(cert.payload).not.toHaveProperty("branchesHit");
    expect(files.get("RESURRECTION_REPORT.html") ?? "").not.toContain("Branches Proven");
  }, 120_000);
});
