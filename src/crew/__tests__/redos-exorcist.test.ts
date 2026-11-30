import * as fs from "node:fs";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import { parse } from "acorn";
import type * as ESTree from "estree";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BENCHMARK_PRESETS } from "../../benchmark-presets.js";
import { AUDIT_USAGE, auditSources, renderSarif, runAuditCli, SARIF_EXTENSION_RULES } from "../../cli-audit.js";
import { PooledProbeRunner } from "../../sandbox/pool.js";
import { scanLegacyAst } from "../../sandbox/ast-scanner.js";
import { createWebServer } from "../../web/server.js";
import { analyze } from "../ast-scope.js";
import { decodeLevels, defaultLevels, encodeLevels, modernize, RULE_ORDER } from "../ast-modernizer.js";
import { computeDebtScore, DEBT_CATEGORIES, DEBT_RULE_NAMES } from "../debt-score.js";
import { analyzeRegex, attackString, findRegexDosSites, parseRegex } from "../redos-exorcist.js";
import { BENIGN_LIMIT_MS, REDOS_PROBE_TIMEOUT_MS, runRedosProof } from "../redos-proof.js";
import { REDOS_VALIDATOR_CODE, REDOS_VALIDATOR_LABEL, REDOS_VALIDATOR_NAME, REDOS_VALIDATOR_SCHEMA } from "../redos-specimen.js";
import { computeRuleBlame } from "../rule-blame.js";
import { closeSharedTsVerifier } from "../ts-verifier.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
afterAll(async () => {
  await closeSharedTsVerifier();
});

const kinds = (pattern: string, flags = ""): string[] => analyzeRegex(pattern, flags)?.hazards.map((h) => h.kind) ?? ["unparsed"];
const program = (source: string): ESTree.Program => parse(source, { ecmaVersion: "latest", sourceType: "script", locations: true }) as unknown as ESTree.Program;
const sites = (source: string) => findRegexDosSites(analyze(program(source)));
const ids = (source: string): string[] => (renderSarif(auditSources(new Map([["a.cjs", source]]), [], ".")).runs[0]?.results ?? []).map((r) => r.ruleId);

describe("redos-exorcist: catastrophic backtracking hazards in a regex pattern", () => {
  it.each([
    ["(a+)+$", "nested-quantifier"],
    ["([a-zA-Z0-9._-]+)+@", "nested-quantifier"],
    ["(\\w+\\s?)+$", "nested-quantifier"],
    ["^([a-z0-9]+)+$", "nested-quantifier"],
    ["^(([a-z])+.)+[A-Z]([a-z])+$", "nested-quantifier"],
    ["(x*)*y", "nested-quantifier"],
    ["(?:a+)*b", "nested-quantifier"],
    ["^(\\d+\\s*)+$", "nested-quantifier"],
    ["(a|a)+", "overlapping-alternation"],
    ["(a|aa)*", "overlapping-alternation"],
    ["(\\w|\\d)+", "overlapping-alternation"],
    ["(a|b|ab)+", "overlapping-alternation"],
  ])("flags %s as %s", (pattern, kind) => {
    expect(kinds(pattern)).toContain(kind);
  });
  it.each(["(a+b)+", "(ab+)+", "(\\d+,)+", "(foo|fob)+", "(a|ab)+", "^(\\d+\\.)*\\d+$", "^[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+$", "(\\d{3}-?)+", "^\\s+|\\s+$", "a+b+", "(a+)?", "(abc)+", "[a-z]+@[a-z]+"])("does not flag the linear pattern %s", (pattern) => {
    expect(kinds(pattern)).toEqual([]);
  });
  it("reads flags: the i flag folds case, and a pattern the parser cannot read is skipped, never guessed", () => {
    expect(kinds("(a|A)+")).toEqual([]);
    expect(kinds("(a|A)+", "i")).toContain("overlapping-alternation");
    expect(parseRegex("(", "")).toBeUndefined();
    expect(parseRegex("a**", "")).toBeUndefined();
    expect(parseRegex("[b-a]", "")).toBeUndefined();
    expect(parseRegex("(?<n>a+)+", "")).toBeDefined();
    expect(analyzeRegex("(a+", "")).toBeUndefined();
  });
  it("builds a 32-character attack string from the hazard: a pump the loop takes two ways, then a character it rejects", () => {
    for (const pattern of ["^([a-z0-9]+)+$", "([a-zA-Z0-9._-]+)+@", "(\\w+\\s?)+$", "(\\w|\\d)+"]) {
      const hazard = analyzeRegex(pattern, "i")?.hazards[0];
      expect(hazard).toBeDefined();
      const text = attackString(hazard as NonNullable<typeof hazard>);
      expect(text).toHaveLength(32);
      expect(text.endsWith(hazard?.breaker ?? "?")).toBe(true);
      expect(text.slice(0, 31)).toMatch(/^[A-Za-z0-9_.-]+$/);
    }
    expect(attackString(analyzeRegex("(a+)+$")?.hazards[0] as never, 12)).toBe("aaaaaaaaaaa!");
  });
});

describe("findRegexDosSites: RegExp literals and RegExp(...) calls in the AST", () => {
  it("finds literals, new RegExp(...) and RegExp(...) with string patterns, with line and the regex as written", () => {
    const found = sites('var a = /^([a-z0-9]+)+$/i;\nvar b = new RegExp("(x+)+y", "g");\nvar c = RegExp(`(\\\\w+\\\\s?)+$`);\nvar d = /fine+/;');
    expect(found.map((s) => [s.kind, s.line, s.text])).toEqual([
      ["literal", 1, "/^([a-z0-9]+)+$/i"],
      ["constructor", 2, 'RegExp("(x+)+y", "g")'],
      ["constructor", 3, 'RegExp("(\\\\w+\\\\s?)+$")'],
    ]);
    expect(found[0]?.fixedPattern).toBe("^([a-z0-9]+)$");
    expect(found[1]?.fixedPattern).toBe("(x+)y");
    expect(found[2]?.fixedPattern).toBeUndefined();
    expect(found[2]?.keptBecause).toBeDefined();
  });
  it("ignores a local RegExp, a dynamic pattern and a regex with no hazard", () => {
    expect(sites("function f(RegExp) { return new RegExp('(a+)+$'); }")).toEqual([]);
    expect(sites("var r = new RegExp(userInput);\nvar s = new RegExp(a + '(b+)+');")).toEqual([]);
    expect(sites("var t = /^[a-z]+$/; var u = new RegExp('^(ab)+$');")).toEqual([]);
  });
});

describe("the linear rewrite is exact", () => {
  it("collapses the four nested-loop shapes and keeps the group, so capture numbers stay", () => {
    expect(analyzeRegex("^([a-z0-9]+)+$", "i")?.fixedPattern).toBe("^([a-z0-9]+)$");
    expect(analyzeRegex("^(a*)+$")?.fixedPattern).toBe("^(a*)$");
    expect(analyzeRegex("^(a+)*$")?.fixedPattern).toBe("^(a+)?$");
    expect(analyzeRegex("^(?:a*)*$")?.fixedPattern).toBe("^(?:a*)?$");
    expect(analyzeRegex("([a-zA-Z0-9._-]+)+@")?.fixedPattern).toBe("([a-zA-Z0-9._-]+)@");
    expect(analyzeRegex("^([a-z0-9]+)+$", "i")?.kept).toEqual([]);
  });
  it("keeps what it cannot prove: more than one atom, alternatives, a back reference, a lazy or counted quantifier", () => {
    for (const pattern of ["(\\w+\\s?)+$", "(a|a)+", "^(a+)+\\1$", "^(a+?)+$", "^(a+)+?$", "^(a{1,})+$", "^(?:a+b?)+$"]) {
      const a = analyzeRegex(pattern);
      expect(a?.fixedPattern, pattern).toBeUndefined();
    }
    expect(analyzeRegex("(\\w+\\s?)+$")?.kept[0]?.because).toContain("one quantified character");
    expect(analyzeRegex("^(a+)+\\1$")?.kept[0]?.because).toContain("back reference");
  });
  it("matches exactly like the original, captures and index included (property test over short inputs, run on the host)", () => {
    const atoms = ["a", "[ab]", "\\w", "[a-c]", ".", "\\d"];
    const shapes = (x: string): string[] => [`^(${x}+)+$`, `^(${x}*)+$`, `^(${x}+)*$`, `^(${x}*)*$`, `(${x}+)+b`, `^(?:${x}+)+c?`, `x(${x}*)*y`, `(${x}+)+`, `(?<g>${x}+)*z`];
    const patterns = atoms.flatMap(shapes);
    const alphabet = fc.constantFrom("a", "b", "c", "x", "y", "z", "1", " ");
    const sig = (m: RegExpExecArray | null): string => (m === null ? "null" : `${m.index}:${JSON.stringify(Array.from(m, (x) => (x === undefined ? "<undefined>" : x)))}`);
    fc.assert(
      fc.property(fc.constantFrom(...patterns), fc.constantFrom("", "i"), fc.array(alphabet, { maxLength: 11 }).map((a) => a.join("")), (pattern, flags, text) => {
        const fixed = analyzeRegex(pattern, flags)?.fixedPattern;
        expect(fixed, pattern).toBeDefined();
        const before = sig(new RegExp(pattern, flags).exec(text));
        const after = sig(new RegExp(fixed as string, flags).exec(text));
        expect(after, `${pattern} -> ${fixed} on ${JSON.stringify(text)}`).toBe(before);
      }),
      { numRuns: 600, seed: 24 }
    );
  });
});

describe("redos-regex-fix in the Necromancer", () => {
  const legacy = 'function ok(s) { return /^([a-z0-9]+)+$/i.test(s) && new RegExp("(\\\\w+\\\\s?)+$").test(s); }';
  it("rewrites the provable nested loop in a literal and in new RegExp(...), keeps the rest flagged", () => {
    const r = modernize('var a = /^(\\w+)+$/;\nvar b = new RegExp("^([ab]*)*$", "i");\nvar c = new RegExp("(\\\\w+\\\\s?)+$");');
    expect(r.code).toContain("/^(\\w+)$/");
    expect(r.code).toContain('new RegExp("^([ab]*)?$", "i")');
    expect(r.code).toContain('new RegExp("(\\\\w+\\\\s?)+$")');
    expect(r.applied.filter((a) => a.rule === "redos-regex-fix").map((a) => [a.line, a.speculative])).toEqual([[1, false], [2, false]]);
    expect(r.flagged.map((f) => [f.kind, f.line])).toEqual([["regex-dos", 3]]);
  });
  it("is on the ladder after buffer-ctor-fix, round-trips in the ast-rules header, and rolls back to the legacy regex", () => {
    expect(RULE_ORDER.indexOf("redos-regex-fix")).toBe(RULE_ORDER.indexOf("buffer-ctor-fix") + 1);
    expect(RULE_ORDER[RULE_ORDER.length - 1]).toBe("global-leak-fix");
    expect(encodeLevels(defaultLevels())).toContain("redos-regex-fix=fix");
    expect(decodeLevels(encodeLevels({ ...defaultLevels(), "redos-regex-fix": 1 }))?.["redos-regex-fix"]).toBe(1);
    const off = modernize(legacy, { levels: { ...defaultLevels(), "redos-regex-fix": 1 } });
    expect(off.code).toContain("/^([a-z0-9]+)+$/i");
    expect(off.applied.filter((a) => a.rule === "redos-regex-fix")).toEqual([]);
    expect(off.flagged.filter((f) => f.kind === "regex-dos")).toHaveLength(2);
  });
  it("leaves a safe regex and a local RegExp alone", () => {
    expect(modernize("var r = /^[a-z]+$/;").applied.filter((a) => a.rule === "redos-regex-fix")).toEqual([]);
    expect(modernize("function f(RegExp) { return new RegExp('(a+)+$'); }").code).toContain("(a+)+$");
  });
  it("gives the Rule Blame X-Ray an entry with the hazard text", () => {
    const m = modernize(REDOS_VALIDATOR_CODE);
    const blame = computeRuleBlame(REDOS_VALIDATOR_CODE, `// ast-rules: ${encodeLevels(m.levels)}\n${m.code}`);
    const entry = blame.find((b) => b.rule === "redos-regex-fix");
    expect(entry).toMatchObject({ status: "applied", sites: 1, legacyLines: [9] });
    expect(entry?.hazard).toContain("ReDoS");
    expect(entry?.hazard).toContain("LAZ013");
    expect(blame.every((b) => typeof b.hazard === "string" && b.hazard.length > 20)).toBe(true);
  });
});

describe("LAZ013 RegexDenialOfService (SARIF 2.1.0)", () => {
  const audit = (source: string): ReturnType<typeof renderSarif> => renderSarif(auditSources(new Map([["a.cjs", source]]), [], "."));
  it("adds the rule after LAZ012, High (error), listed only when used", () => {
    const rule = SARIF_EXTENSION_RULES.find((r) => r.id === "LAZ013");
    expect(rule).toMatchObject({ id: "LAZ013", name: "RegexDenialOfService", defaultConfiguration: { level: "error" } });
    expect(SARIF_EXTENSION_RULES.map((r) => r.id).slice(-2)).toEqual(["LAZ012", "LAZ013"]);
    expect(audit("var x = 1;").runs[0]?.tool.driver.rules.map((r) => r.id)).not.toContain("LAZ013");
    expect(audit("var r = /(a+)+$/;").runs[0]?.tool.driver.rules.map((r) => r.id)).toContain("LAZ013");
  });
  it("reports each site with its line, the hazard and the fix", () => {
    const log = audit("var a = 1;\nvar r = /^([a-z0-9]+)+$/i;\nvar q = new RegExp('(\\\\w+\\\\s?)+$');\n");
    const hits = log.runs[0]?.results.filter((r) => r.ruleId === "LAZ013") ?? [];
    expect(hits.map((r) => r.locations[0]?.physicalLocation.region.startLine)).toEqual([2, 3]);
    expect(hits.every((r) => r.level === "error")).toBe(true);
    expect(hits[0]?.message.text).toContain("redos-regex-fix");
    expect(hits[0]?.message.text).toContain("/^([a-z0-9]+)$/i");
    expect(hits[1]?.message.text).toContain("keeps the regex");
    expect(log.version).toBe("2.1.0");
  });
  it("counts in the Legacy Debt Score (Security/Scope) and is named", () => {
    expect(DEBT_RULE_NAMES["LAZ013"]).toBe("RegexDenialOfService");
    expect(DEBT_CATEGORIES.find((c) => c.id === "security-scope")?.rules).toContain("LAZ013");
    const d = computeDebtScore([{ ruleId: "LAZ013", level: "error" }]);
    expect(d.breakdown.find((c) => c.id === "security-scope")).toMatchObject({ findings: 1, high: 1, penalty: 12 });
    expect(d.score).toBe(88);
  });
  it("fails `--fail-on high` and passes once the rewrite removed it", () => {
    const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "lz-redos-"));
    try {
      fs.writeFileSync(nodePath.join(dir, "a.js"), "var ok = /^([a-z0-9]+)+$/i.test(process_input);\n");
      const run = (argv: string[]): { code: number; out: string; err: string } => {
        let out = "";
        let err = "";
        const code = runAuditCli(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir });
        return { code, out, err };
      };
      const bad = run([".", "--fail-on", "high"]);
      expect(bad.code).toBe(1);
      expect(bad.err).toContain("--fail-on high");
      expect(run([".", "--sarif"]).out).toContain('"ruleId": "LAZ013"');
      expect(AUDIT_USAGE).toContain("LAZ001-LAZ013");
      fs.writeFileSync(nodePath.join(dir, "a.js"), `${modernize("var ok = /^([a-z0-9]+)+$/i.test(process_input);").code}\n`);
      expect(run([".", "--fail-on", "high"]).code).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("legacyRedosValidator: the specimen", () => {
  it("is ES5 with a nested-quantifier regex and var hoisting, and ships as Preset 18 in the selector and the benchmark", () => {
    expect(REDOS_VALIDATOR_NAME).toBe("legacyRedosValidator");
    expect(REDOS_VALIDATOR_CODE).not.toMatch(/\b(let|const|async|await|=>|class)\b/);
    expect(REDOS_VALIDATOR_CODE).toContain("/^([a-z0-9]+)+$/i");
    expect(REDOS_VALIDATOR_CODE).toContain("var TOKEN_RE");
    expect(ids(REDOS_VALIDATOR_CODE)).toContain("LAZ013");
    expect(ids(REDOS_VALIDATOR_CODE)).toContain("LAZ004");
    const preset = BENCHMARK_PRESETS.find((p) => p.name === REDOS_VALIDATOR_NAME);
    expect(preset?.code).toBe(REDOS_VALIDATOR_CODE);
    expect(preset?.schema).toEqual(REDOS_VALIDATOR_SCHEMA);
    expect(html).toContain(`value: ${JSON.stringify(REDOS_VALIDATOR_NAME)}`);
    expect(html).toContain(`label: ${JSON.stringify(REDOS_VALIDATOR_LABEL)}`);
    expect(html).toContain(`code: ${JSON.stringify(REDOS_VALIDATOR_CODE)}`);
    expect(REDOS_VALIDATOR_LABEL).toMatch(/^Preset 18: ReDoS CVE Exorcist/);
  });
  it("resurrects to the linear regex and no LAZ013 is left", () => {
    const r = modernize(REDOS_VALIDATOR_CODE);
    expect(r.code).toContain("const TOKEN_RE = /^([a-z0-9]+)$/i;");
    expect(ids(r.code)).not.toContain("LAZ013");
  });
});

/** Waits until a pid no longer exists (a killed worker needs a moment to be reaped on Windows). */
async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

describe("Live Latency Cliff Proof (the sandbox worker, strict per-probe timeout)", () => {
  const scan = scanLegacyAst(REDOS_VALIDATOR_CODE);
  const modern = modernize(scan.primaryExpression).code;
  it("measures benign parity, a contained legacy timeout on a 32-character attack, and a fast resurrected answer", async () => {
    const started = Date.now();
    const proof = await runRedosProof({ legacyCode: scan.primaryExpression, modernCode: modern, schema: { ...REDOS_VALIDATOR_SCHEMA } });
    expect(proof).toBeDefined();
    expect(proof?.proven).toBe(true);
    expect(proof?.timeoutMs).toBe(REDOS_PROBE_TIMEOUT_MS);
    expect(REDOS_PROBE_TIMEOUT_MS).toBeLessThanOrEqual(400);
    expect(proof?.legacyRegex).toBe("/^([a-z0-9]+)+$/i");
    expect(proof?.fixedRegex).toBe("/^([a-z0-9]+)$/i");
    expect(proof?.benign).toMatchObject({ parity: true, fast: true });
    expect(proof?.benign.legacyMs).toBeLessThan(BENIGN_LIMIT_MS);
    expect(proof?.benign.resurrectedMs).toBeLessThan(BENIGN_LIMIT_MS);
    expect(proof?.shortAttack).toEqual({ length: 12, parity: true });
    expect(proof?.attack).toMatchObject({ length: 32, legacyTimedOut: true, resurrectedFast: true, resurrectedAnswer: '"invalid:0:"' });
    expect(proof?.attack.legacyMs).toBeGreaterThanOrEqual(REDOS_PROBE_TIMEOUT_MS - 20);
    expect(proof?.attack.legacyMs).toBeLessThan(3000);
    expect(proof?.attack.resurrectedMs).toBeLessThan(BENIGN_LIMIT_MS);
    expect(proof?.summary).toContain("legacy timed out after 400 ms");
    // Bounded: two worker starts, one 400 ms timeout and a few millisecond probes.
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 60_000);
  it("closes both of its pools and leaves no worker process behind, even after a timeout kill", async () => {
    const runners = new Set<PooledProbeRunner>();
    const pids = new Set<number>();
    const original = PooledProbeRunner.prototype.run;
    const spy = vi.spyOn(PooledProbeRunner.prototype, "run").mockImplementation(async function (this: PooledProbeRunner, params) {
      runners.add(this);
      try {
        return await original.call(this, params);
      } finally {
        if (this.workerPid !== undefined) pids.add(this.workerPid);
      }
    });
    try {
      const proof = await runRedosProof({ legacyCode: scan.primaryExpression, modernCode: modern, schema: { ...REDOS_VALIDATOR_SCHEMA } });
      expect(proof?.proven).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(runners.size).toBe(2);
    for (const runner of runners) expect(runner.workerPid).toBeUndefined();
    expect(pids.size).toBeGreaterThanOrEqual(1);
    for (const pid of pids) expect(await gone(pid), `worker ${pid}`).toBe(true);
  }, 60_000);
  it("has nothing to prove without a catastrophic regex, or when the rewrite did not remove it", async () => {
    const clean = scanLegacyAst("function f(s) { return /^[a-z]+$/.test(s); }\nmodule.exports = f;").primaryExpression;
    expect(await runRedosProof({ legacyCode: clean, modernCode: clean, schema: { s: "string" } })).toBeUndefined();
    expect(await runRedosProof({ legacyCode: scan.primaryExpression, modernCode: scan.primaryExpression, schema: { ...REDOS_VALIDATOR_SCHEMA } })).toBeUndefined();
    const alt = scanLegacyAst("function f(s) { return /^(a|a)+$/.test(s); }\nmodule.exports = f;").primaryExpression;
    expect(await runRedosProof({ legacyCode: alt, modernCode: alt.replace("(a|a)+", "a+"), schema: { s: "string" } })).toBeUndefined();
  });
  it("does not prove a specimen whose own guard keeps the legacy regex fast (no cliff, no false claim)", async () => {
    const guarded = scanLegacyAst("function f(s) { return s.length < 10 && /^([a-z0-9]+)+$/i.test(s); }\nmodule.exports = f;").primaryExpression;
    const proof = await runRedosProof({ legacyCode: guarded, modernCode: modernize(guarded).code, schema: { s: "string" } });
    expect(proof?.proven).toBe(false);
    expect(proof?.attack.legacyTimedOut).toBe(false);
  }, 60_000);
});

describe("legacyRedosValidator: a live resurrection", () => {
  let server: ReturnType<typeof createWebServer>;
  let baseUrl = "";
  interface Result {
    success: boolean;
    attempts: number;
    modernCode: string;
    fuzzReport: { exact?: boolean; totalRuns: number };
    typecheck?: { errorCount: number; passed: boolean; adjustments: string[] };
    purityProof?: { proven: boolean };
    ruleBlame?: Array<{ rule: string; status: string; hazard?: string }>;
    redosProof?: { proven: boolean; timeoutMs: number; benign: { parity: boolean; legacyMs: number; resurrectedMs: number }; attack: { legacyTimedOut: boolean; resurrectedMs: number } };
    certificate?: { signature: { signatureB64: string } };
  }
  let r: Result;
  beforeAll(async () => {
    server = createWebServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const res = await fetch(`${baseUrl}/api/resurrect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: REDOS_VALIDATOR_NAME, legacyCode: REDOS_VALIDATOR_CODE, schema: REDOS_VALIDATOR_SCHEMA, fuzzRuns: 100, seed: 11 }) });
    const frames = (await res.text()).split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { kind: string; result?: Result });
    const result = frames.find((f) => f.kind === "result")?.result;
    if (result === undefined) throw new Error("no result");
    r = result;
  }, 120_000);
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  it("resurrects with redos-regex-fix and exact Object.is parity across 100 fuzz runs", () => {
    expect(r.success).toBe(true);
    expect(r.fuzzReport).toMatchObject({ exact: true, totalRuns: 100 });
    expect(r.ruleBlame?.find((b) => b.rule === "redos-regex-fix")?.status).toBe("applied");
    expect(r.ruleBlame?.find((b) => b.rule === "redos-regex-fix")?.hazard).toContain("LAZ013");
    expect(r.modernCode).toContain("/^([a-z0-9]+)$/i");
    expect(r.modernCode).not.toContain("+)+");
    expect(r.purityProof?.proven).toBe(true);
  });
  it("passes tsc --strict with 0 errors and no LAZ013 is left", () => {
    expect(r.typecheck).toMatchObject({ errorCount: 0, passed: true, adjustments: [] });
    expect(ids(r.modernCode)).not.toContain("LAZ013");
  });
  it("carries an additive redosProof: both sides fast on a benign input, the legacy side contained by the timeout", () => {
    expect(r.redosProof?.proven).toBe(true);
    expect(r.redosProof?.timeoutMs).toBe(400);
    expect(r.redosProof?.benign.parity).toBe(true);
    expect(r.redosProof?.benign.legacyMs).toBeLessThan(5);
    expect(r.redosProof?.benign.resurrectedMs).toBeLessThan(5);
    expect(r.redosProof?.attack.legacyTimedOut).toBe(true);
    expect(r.redosProof?.attack.resurrectedMs).toBeLessThan(5);
  });
  it("matches the legacy validator exactly in the sandbox on fixed inputs (Object.is on the output string)", async () => {
    await using pool = new PooledProbeRunner();
    const call = (code: string, token: string, tags: string): Promise<unknown> => pool.run({ code: `${code};`, context: { token, tags }, encoding: "tagged" }).then((x) => x.output);
    const legacy = `${REDOS_VALIDATOR_CODE.replace("module.exports = legacyRedosValidator;", "")}\nlegacyRedosValidator(token, tags)`;
    for (const [token, tags] of [["release2024", "Alpha, beta ,GAMMA"], ["not valid", "x-y, ok"], ["", ""], ["a".repeat(32), "b".repeat(33)], ["a".repeat(33), "z"], ["caf\u00e9", "\u00fc,ab"]] as const) {
      const a = await call(legacy, token, tags);
      expect(typeof a).toBe("string");
      expect(Object.is(a, await call(r.modernCode, token, tags)), `${token} | ${tags}`).toBe(true);
    }
    expect(await call(legacy, "release2024", "Alpha, beta ,GAMMA")).toBe("valid:3:alpha|beta|gamma");
  });
  it("does not add redosProof for a specimen without a catastrophic regex", async () => {
    const res = await fetch(`${baseUrl}/api/resurrect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "mixAB", legacyCode: "var s = a * 3 + b; (s / 2) | 0;", schema: { a: "integer", b: "integer" }, fuzzRuns: 20, seed: 3 }) });
    const frames = (await res.text()).split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { kind: string; result?: Record<string, unknown> });
    const result = frames.find((f) => f.kind === "result")?.result;
    expect(result?.["success"]).toBe(true);
    expect("redosProof" in (result ?? {})).toBe(false);
  }, 60_000);
});
