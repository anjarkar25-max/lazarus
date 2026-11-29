import { createHash, webcrypto } from "node:crypto";
import * as fs from "node:fs";
import type { AddressInfo } from "node:net";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BENCHMARK_PRESETS } from "../../benchmark-presets.js";
import { canonicalPayload, CertificatePayloadSchema } from "../../exporter/cert-crypto.js";
import { scanLegacyAst } from "../../sandbox/ast-scanner.js";
import { createWebServer } from "../../web/server.js";
import { countAny } from "../ts-emit.js";
import { EXPLOIT_PAYLOAD } from "../security-exorcist.js";
import { FRANKENSTEIN_CODE, FRANKENSTEIN_LABEL, FRANKENSTEIN_NAME, FRANKENSTEIN_SCHEMA } from "../frankenstein-specimen.js";
import type { BranchCoverage } from "../branch-coverage.js";
import type { PipelineStage } from "../pipeline-stages.js";
import { closeSharedTsVerifier } from "../ts-verifier.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");

afterAll(async () => {
  await closeSharedTsVerifier();
});

describe("legacyFrankensteinEngine: the preset", () => {
  it("ships in the Tab 1 selector and in the curated presets, with the same code and schema", () => {
    expect(FRANKENSTEIN_NAME).toBe("legacyFrankensteinEngine");
    const preset = BENCHMARK_PRESETS.find((p) => p.name === "legacyFrankensteinEngine");
    expect(preset?.code).toBe(FRANKENSTEIN_CODE);
    expect(preset?.schema).toEqual(FRANKENSTEIN_SCHEMA);
    expect(html).toContain('value: "legacyFrankensteinEngine"');
    expect(html).toContain(`label: ${JSON.stringify(FRANKENSTEIN_LABEL)}`);
    expect(FRANKENSTEIN_LABEL).toContain("Frankenstein Boss Fight");
    expect(html).toContain(`code: ${JSON.stringify(FRANKENSTEIN_CODE)}`);
  });
  it("is synchronous ES5 with every trap in one function: var hoisting, | 0, a leaked global, a for..in copy, JSDoc and typeof guards", () => {
    expect(FRANKENSTEIN_CODE).not.toMatch(/\b(let|const|async|await|=>|class)\b/);
    expect(FRANKENSTEIN_CODE).toContain("var i = 0; i < 3");
    expect(FRANKENSTEIN_CODE).toContain("keys + i) | 0");
    expect(FRANKENSTEIN_CODE).toContain("  ledgerTotal = 0;");
    expect(FRANKENSTEIN_CODE).toContain("for (var key in meta)");
    expect(FRANKENSTEIN_CODE).toContain("@param {string|number} tag");
    expect(FRANKENSTEIN_CODE).toContain('typeof tag === "string"');
    expect(FRANKENSTEIN_CODE).toContain("@returns {number}");
    expect(scanLegacyAst(FRANKENSTEIN_CODE).suggestedSchema).toEqual(FRANKENSTEIN_SCHEMA);
  });
});

describe("legacyFrankensteinEngine: every single-file pillar in one run", () => {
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
    attempts: number;
    modernCode: string;
    proofSeed: number;
    typeSignatureText?: string;
    pipelineStages?: PipelineStage[];
    branchCoverage?: BranchCoverage;
    typecheck?: { errorCount: number; passed: boolean; adjustments: string[]; filesChecked: number };
    typeInference?: { inferredAnnotations: number; jsdocTagsUsed: number; typeofGuardsUsed: number; anyCount: number };
    purityProof?: { proven: boolean; protoPollutionBlocked?: boolean; globalLeaksDetected: string[]; globalLeaksEliminated: boolean; prototypeSafe: boolean };
    ruleBlame?: Array<{ rule: string; status: string }>;
    certificate?: { signature: { keyId: string; payload: Record<string, unknown>; canonical: string; signatureB64: string; publicKeyPem: string } };
  }
  const run = async (seed: number): Promise<Result> => {
    const res = await fetch(`${baseUrl}/api/resurrect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "legacyFrankensteinEngine", legacyCode: FRANKENSTEIN_CODE, schema: FRANKENSTEIN_SCHEMA, fuzzRuns: 100, seed }) });
    const frames = (await res.text()).split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { kind: string; result?: Result });
    const result = frames.find((f) => f.kind === "result")?.result;
    if (result === undefined) throw new Error("no result");
    return result;
  };
  let r: Result;
  beforeAll(async () => {
    r = await run(9);
  }, 120_000);

  it("proves parity after a real rollback: the 32-bit bitor0-trunc rewrite fails on overflow and is rolled back", () => {
    expect(r.success).toBe(true);
    expect(r.attempts).toBe(2);
    expect(r.ruleBlame?.find((b) => b.rule === "bitor0-trunc")?.status).toBe("rolled-back");
    expect(r.modernCode).toContain("| 0");
    expect(r.modernCode).not.toContain("Math.trunc");
  });

  it("shows the rollback and the security guards in pipelineStages (Time-Travel Stepper)", () => {
    expect((r.pipelineStages ?? []).map((s) => s.id)).toEqual(["legacy", "security-guards", "rollback", "typed", "verified"]);
    const guards = r.pipelineStages?.[1];
    expect(guards?.rules?.map((x) => x.rule)).toEqual(expect.arrayContaining(["global-leak-fix", "proto-pollution-guard"]));
    expect(guards?.summary).toContain("security guards: ");
    const rollback = r.pipelineStages?.[2];
    expect(rollback).toMatchObject({ stage: 2, compareTo: "security-guards", rolledBack: ["bitor0-trunc"] });
    expect(rollback?.counterexample?.reason).toContain("Output mismatch");
  });

  it("repairs LAZ008 with global-leak-fix and LAZ009 with proto-pollution-guard", () => {
    expect(r.ruleBlame?.filter((b) => b.status === "applied").map((b) => b.rule)).toEqual(expect.arrayContaining(["global-leak-fix", "proto-pollution-guard"]));
    expect(r.modernCode).toContain("let ledgerTotal = 0;");
    expect(r.modernCode).toContain('key === "__proto__"');
    expect(r.purityProof).toMatchObject({ proven: true, globalLeaksEliminated: true, prototypeSafe: true });
    expect(r.purityProof?.globalLeaksDetected).toEqual(["ledgerTotal"]);
  });

  it("blocks the live {\"__proto__\":{\"polluted\":true}} exploit in the sandbox", () => {
    expect(EXPLOIT_PAYLOAD).toBe('{"__proto__":{"polluted":true}}');
    expect(r.purityProof?.protoPollutionBlocked).toBe(true);
  });

  it("proves 100% branch coverage over every arm of the function", () => {
    expect(r.branchCoverage).toMatchObject({ totalBranches: 20, hitBranches: 20, percentage: 100, uncoveredLines: [] });
    const kinds = new Set(r.branchCoverage?.branches.map((b) => b.kind));
    expect([...kinds].sort()).toEqual(["catch", "if-alternate", "if-consequent", "logical", "loop", "switch-case", "ternary"]);
  });

  it("reaches 100% for other seeds too (the branches do not depend on a lucky draw)", async () => {
    for (const seed of [1, 2024, 31337]) {
      const other = await run(seed);
      expect(other.branchCoverage, `seed ${seed}`).toMatchObject({ percentage: 100 });
    }
  }, 240_000);

  it("emits strict types from the JSDoc and typeof guards: tsc --strict: 0 errors, 0 any", () => {
    expect(r.typecheck).toMatchObject({ errorCount: 0, passed: true, adjustments: [] });
    expect(r.typeSignatureText).toBe("legacyFrankensteinEngine(qty: number, rate: number, tag: number | string, meta: Record<string, unknown>): number");
    expect(r.typeInference).toEqual({ inferredAnnotations: 5, jsdocTagsUsed: 5, typeofGuardsUsed: 3, anyCount: 0 });
    const typed = r.pipelineStages?.find((s) => s.id === "typed")?.code ?? "";
    expect(typed).toContain("tag: number | string, meta: Record<string, unknown>): number");
    expect(typed).toContain("const copy: Record<string, unknown> = {};");
    expect(countAny(typed)).toBe(0);
  });

  it("signs the coverage with the Ed25519 certificate, and the browser's offline verifier agrees with the server byte for byte", async () => {
    const sig = r.certificate?.signature;
    expect(sig?.payload).toMatchObject({ branchesHit: 20, branchesTotal: 20, tscStrictErrors: 0, proofSeed: 9 });
    expect(canonicalPayload(CertificatePayloadSchema.parse(sig?.payload))).toBe(sig?.canonical);
    const start = html.indexOf("/* lz-sig:start */");
    const end = html.indexOf("/* lz-sig:end */");
    expect(start).toBeGreaterThan(0);
    const window: Record<string, unknown> = {};
    const lz = new Function("window", "document", "flipOneChar", `${html.slice(start, end)}; return window.LazarusWebCrypto;`)(window, {}, (c: string) => c) as {
      canonicalPayload(p: unknown): string;
      offlineVerify(subtle: unknown, sig: unknown, code: string): Promise<{ supported: boolean; valid: boolean; reason: string }>;
    };
    expect(lz.canonicalPayload(sig?.payload)).toBe(sig?.canonical);
    const subtle = webcrypto.subtle;
    const ok = await lz.offlineVerify(subtle, sig, r.modernCode);
    expect(ok).toMatchObject({ supported: true, valid: true });
    // Simulate 1-Byte Tamper: one changed character of the code, one changed coverage count.
    const i = r.modernCode.search(/[A-Za-z0-9]/);
    const flipped = r.modernCode.slice(0, i) + String.fromCharCode(r.modernCode.charCodeAt(i) + 1) + r.modernCode.slice(i + 1);
    expect(await lz.offlineVerify(subtle, sig, flipped)).toMatchObject({ valid: false, reason: expect.stringContaining("Digest mismatch") });
    const forged = { ...sig, payload: { ...(sig?.payload ?? {}), branchesHit: 19 } };
    expect(await lz.offlineVerify(subtle, forged, r.modernCode)).toMatchObject({ valid: false, reason: expect.stringContaining("Signature mismatch") });
    const stray = { ...sig, payload: { ...(sig?.payload ?? {}), branchesHit: -1 } };
    expect(await lz.offlineVerify(subtle, stray, r.modernCode)).toMatchObject({ valid: false, reason: "Invalid certificate payload" });
    expect(createHash("sha256").update(r.modernCode).digest("hex")).toBe(sig?.payload["resurrectedSha256"]);
  });

  it("runs the 12-Case Edge Gauntlet: Lazarus keeps exact parity where the Naive AI draft diverges", async () => {
    const res = await fetch(`${baseUrl}/api/edge-gauntlet`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ legacyCode: FRANKENSTEIN_CODE, modernCode: r.modernCode, schema: FRANKENSTEIN_SCHEMA }) });
    expect(res.status).toBe(200);
    const g = (await res.json()) as { total: number; lazarusPassed: number; naivePassed: number };
    expect(g.total).toBe(12);
    expect(g.lazarusPassed).toBe(12);
    expect(g.naivePassed).toBeLessThan(12);
  }, 120_000);

  it("is flagged by the audit as LAZ008 and LAZ009 before the resurrection", async () => {
    const res = await fetch(`${baseUrl}/api/audit-sarif`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: FRANKENSTEIN_CODE }) });
    const body = (await res.json()) as { findings: Array<{ ruleId: string }> };
    expect(body.findings.map((f) => f.ruleId)).toEqual(expect.arrayContaining(["LAZ008", "LAZ009"]));
  }, 60_000);
});
