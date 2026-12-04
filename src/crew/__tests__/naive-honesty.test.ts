// V35: the Naive AI baseline is a strawman if it fails for a reason a compiler would catch. Every naive output of every specimen
// Lazarus ships must parse, declare every name it uses, and fail (when it fails) only on a genuine semantic divergence.
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { BENCHMARK_PRESETS } from "../../benchmark-presets.js";
import type { InputSchema } from "../../fuzzer/types.js";
import { scanLegacyAst } from "../../sandbox/ast-scanner.js";
import { PooledProbeRunner } from "../../sandbox/pool.js";
import { decodeTagged, encodeTagged } from "../../sandbox/tagged.js";
import { closeSharedTsVerifier, verifyStrictTypeScript } from "../ts-verifier.js";
import { buildDuelProgram, DUEL_RELICS } from "../edge-duel.js";
import { buildEdgeContext, EDGE_CASES } from "../edge-gauntlet.js";
import { naiveRefactor } from "../naive-refactor.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** Failures that mean the baseline is broken code, not a wrong answer. */
const STRAWMAN = /ReferenceError|is not defined|SyntaxError|Unexpected (token|identifier|end)|Invalid or unexpected|Assignment to constant/;
/** TypeScript: syntax errors (1xxx) and undeclared names (2304, 2552, 2663, 2686) are the strawman class. */
const UNDECLARED = new Set([2304, 2552, 2663, 2686]);

// Single-file specimens only: the multi-file examples (examples/legacy-*/) call require() between files and are resurrected by the graph path.
const examples: Array<{ name: string; source: string }> = [
  ...["legacy-quantize.cjs", "npm-real/ini-legacy.cjs", "npm-real/minimist-legacy.cjs"].map((f) => ({ name: f, source: fs.readFileSync(nodePath.join(root, "examples", f), "utf8") })),
  ...BENCHMARK_PRESETS.map((p) => ({ name: p.name, source: p.code })),
];

const pool = new PooledProbeRunner();
afterAll(async () => {
  await pool[Symbol.asyncDispose]();
  await closeSharedTsVerifier();
});

describe("Naive AI baselines never fail with ReferenceError, undeclared names or syntax errors", () => {
  const prepared = examples.flatMap(({ name, source }) => {
    const scan = scanLegacyAst(source);
    if (!scan.parsed) return [];
    const naive = naiveRefactor(scan.primaryExpression);
    return [{ name, scan, naive }];
  });

  it("covers every shipped specimen, and the naive pass parses all of them", () => {
    expect(prepared.length).toBeGreaterThanOrEqual(20);
    for (const p of prepared) expect(p.naive.parseError, p.name).toBeUndefined();
  });

  it("compiles: no undeclared name and no syntax error in any naive output (typed with the inputs declared)", async () => {
    for (const p of prepared) {
      const names = Object.keys(p.scan.suggestedSchema);
      const file = `${names.map((n) => `declare const ${n}: any;`).join("\n")}\n${p.naive.naiveCode}\n`;
      const result = await verifyStrictTypeScript({ "naive.ts": file });
      const bad = result.diagnostics.filter((d) => d.code < 2000 || UNDECLARED.has(d.code));
      expect(bad.map((d) => `${d.code} ${d.message}`), p.name).toEqual([]);
    }
  });

  it("runs the 12 edge inputs through every naive output: 0 ReferenceError / undeclared-variable / syntax failures", async () => {
    let runs = 0;
    const strawmen: string[] = [];
    for (const p of prepared) {
      const schema = p.scan.suggestedSchema as InputSchema;
      if (Object.keys(schema).length === 0) continue;
      for (const edge of EDGE_CASES) {
        const context = buildEdgeContext(schema, edge);
        if (context === undefined) continue;
        runs++;
        try {
          await pool.run({ code: p.naive.naiveCode, context: encodeTagged(context) as Record<string, unknown>, encoding: "tagged" });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          if (STRAWMAN.test(message)) strawmen.push(`${p.name} @ ${edge.label}: ${message.slice(0, 120)}`);
        }
      }
    }
    expect(runs).toBeGreaterThan(100);
    expect(strawmen).toEqual([]);
  }, 600_000);

  it("the three edge-duel relics: naive sources parse, declare their names and never throw ReferenceError / SyntaxError", async () => {
    for (const relic of DUEL_RELICS) {
      const tsc = await verifyStrictTypeScript({ "naive.ts": `declare const module: any;\ndeclare const exports: any;\n${relic.naive}\n` });
      expect(tsc.diagnostics.filter((d) => d.code < 2000 || UNDECLARED.has(d.code)).map((d) => `${d.code} ${d.message}`), relic.id).toEqual([]);
      for (const input of [relic.defaultInput, "0", "-0", "NaN", "null", '{"a":null}', '{"__proto__":{"x":1}}', "\"\"", "[]", "-1"]) {
        const out = await pool.run({ code: buildDuelProgram(relic, relic.naive), context: { duelInput: input } });
        const result = out.output as { ok: boolean; error?: string };
        if (!result.ok) expect(result.error ?? "", `${relic.id} <- ${input}`).not.toMatch(STRAWMAN);
      }
    }
  });
});

describe("the naive rules are valid code with a real semantic divergence", () => {
  const run = async (code: string, context: Record<string, unknown>): Promise<unknown> => decodeTagged((await pool.run({ code, context: encodeTagged(context) as Record<string, unknown>, encoding: "tagged" })).output);
  const failure = async (code: string, context: Record<string, unknown>): Promise<string> => {
    try {
      await run(code, context);
      return "";
    } catch (err: unknown) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  it("`== null` becomes `=== null`: undefined is no longer matched", async () => {
    const legacy = "x == null ? 'none' : 'some'";
    const naive = naiveRefactor(legacy);
    expect(naive.rewrites.map((r) => r.rule)).toEqual(["nullish-strict"]);
    expect(await run(legacy, { x: undefined })).toBe("none");
    expect(await run(naive.naiveCode, { x: undefined })).toBe("some");
  });
  it("`Array(n + 1).join(s)` becomes `s.repeat(n)`: n = -1 throws a RangeError instead of returning ''", async () => {
    const legacy = "Array(n + 1).join('ab')";
    const naive = naiveRefactor(legacy);
    expect(naive.rewrites.map((r) => r.rule)).toEqual(["repeat-unguarded"]);
    expect(naive.naiveCode).toContain(".repeat(n)");
    expect(await run(legacy, { n: -1 })).toBe("");
    expect(await failure(naive.naiveCode, { n: -1 })).toMatch(/RangeError|Invalid count/);
    expect(await run(naive.naiveCode, { n: 2 })).toBe("abab");
  });
  it("`Number(x)` becomes `parseFloat(x)`: '12px' is 12 instead of NaN", async () => {
    const naive = naiveRefactor("Number(x)");
    expect(naive.rewrites.map((r) => r.rule)).toEqual(["number-parsefloat"]);
    expect(await run("Number(x)", { x: "12px" })).toBeNaN();
    expect(await run(naive.naiveCode, { x: "12px" })).toBe(12);
  });
  it("a leaked global is declared with let: the output compiles and returns the legacy answer", async () => {
    const legacy = "function f(list) { total = 0; for (var i = 0; i < list.length; i++) { total = total + list[i]; } return total; }\nf(list);";
    const naive = naiveRefactor(legacy);
    expect(naive.rewrites.map((r) => r.rule)).toContain("leak-hoisted-let");
    expect(naive.naiveCode).not.toContain("use strict");
    expect(await run(naive.naiveCode, { list: [1, 2, 3] })).toBe(6);
  });
  it("`(n / 2) | 0` becomes Math.floor: -3 gives -2 instead of -1 (still valid code)", async () => {
    const naive = naiveRefactor("(n / 2) | 0");
    expect(await run("(n / 2) | 0", { n: -3 })).toBe(-1);
    expect(await run(naive.naiveCode, { n: -3 })).toBe(-2);
  });
  it("no rule is named strict-mode any more", () => {
    const source = fs.readFileSync(nodePath.join(root, "src", "crew", "naive-refactor.ts"), "utf8");
    expect(source).not.toContain('"strict-mode"');
    expect(source).not.toContain("use strict");
  });
});
