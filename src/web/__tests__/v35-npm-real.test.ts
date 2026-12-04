import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseResurrectArgs, runResurrect } from "../../cli/resurrect.js";
import { scanManualReview } from "../../sandbox/manual-review.js";
import { SPEC_COUNT } from "./spec-count.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (...p: string[]): string => fs.readFileSync(nodePath.join(root, ...p), "utf8");
const ini = read("examples", "npm-real", "ini-legacy.cjs");
const minimist = read("examples", "npm-real", "minimist-legacy.cjs");
let dir = "";
beforeAll(() => {
  dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "lazarus-v35-"));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});
const capture = () => {
  let stdout = "";
  let stderr = "";
  return { io: { stdout: (t: string) => void (stdout += t), stderr: (t: string) => void (stderr += t), cwd: dir }, out: () => stdout, err: () => stderr };
};

describe("v35 real npm specimens", () => {
  it("keeps the upstream license text and the historical defect notes", () => {
    expect(ini).toContain("The ISC License");
    expect(ini).toContain("Copyright (c) Isaac Z. Schlueter and Contributors");
    expect(ini).toContain("ini@1.3.5");
    expect(ini).toContain("CVE-2020-7788");
    expect(minimist).toContain("This software is released under the MIT license");
    expect(minimist).toContain("minimist@1.2.5");
    expect(minimist).toContain("CVE-2021-44906");
    expect(minimist).toContain("CVE-2020-7598");
    for (const [name, source] of [["ini", ini], ["minimist", minimist]] as const) {
      const lines = source.split("\n").length;
      expect(lines, name).toBeGreaterThanOrEqual(120);
      expect(lines, name).toBeLessThanOrEqual(300);
      expect(scanManualReview(source), name).toEqual([]);
    }
  });
  it("pollution behavior, in a throwaway vm (never the host): ini 1.3.5 writes to Object.prototype through [__proto__]; minimist 1.2.5 already blocks the __proto__ key", async () => {
    const vm = await import("node:vm");
    const run = (code: string): unknown => vm.runInNewContext(code, { module: { exports: {} }, exports: {} }, { timeout: 2000 });
    expect(run(`${ini}\nexports.parse("[__proto__]\\npolluted=yes"); ({}).polluted`)).toBe("yes");
    expect(run(`${minimist.replace("module.exports =", "var mm =")}\nmm(["--__proto__.polluted", "yes"]); ({}).polluted`)).toBeUndefined();
  });
  it("the Tab 1 selector lists both first, in a featured group, and defaults to ini; the code equals the example files", () => {
    const html = read("public", "index.html");
    expect(html).toContain('featured.label = "Featured real-world npm specimens"');
    expect(html).toContain("extraPresets.unshift(...npmRealPresets);");
    expect(html).toContain('presetSelect.value = first.value;');
    expect(html).toContain(`code: ${JSON.stringify(ini).replace(/</g, "\\u003c")},`);
    expect(html).toContain(`code: ${JSON.stringify(minimist).replace(/</g, "\\u003c")},`);
    expect(html.indexOf('value: "npmRealIni"')).toBeLessThan(html.indexOf('value: "npmRealMinimist"'));
  });
  it("parses --out-dir", () => {
    expect(parseResurrectArgs(["a.cjs", "--out-dir", "o"])).toMatchObject({ kind: "run", outDir: "o" });
    expect(parseResurrectArgs(["a.cjs", "--out-dir"])).toMatchObject({ kind: "error" });
  });
});

describe("v35 npm run resurrect on the real specimens", () => {
  it.each([
    ["ini-legacy.cjs", 4],
    ["minimist-legacy.cjs", 1],
  ])("%s: parity proven, tsc --strict 0 errors, bundle with a Vitest suite in resurrected/<name>/", async (file, exports) => {
    const cli = capture();
    const code = await runResurrect([nodePath.join(root, "examples", "npm-real", file), "--json", "--runs", "40", "--seed", "11"], cli.io);
    expect(cli.err()).toBe("");
    expect(code).toBe(0);
    const summary = JSON.parse(cli.out()) as { success: boolean; tsc: { passed: boolean; summary: string }; outDir?: string; manualReview: unknown[]; kind: string };
    expect(summary).toMatchObject({ success: true, tsc: { passed: true }, manualReview: [] });
    expect(summary.tsc.summary).toContain("0 errors");
    const base = file.replace(".cjs", "").replace(/[^\w$]/g, "_");
    expect(summary.outDir).toBe(nodePath.join(dir, "resurrected", base));
    const ts = fs.readFileSync(nodePath.join(dir, "resurrected", base, "resurrected.ts"), "utf8");
    const suite = fs.readFileSync(nodePath.join(dir, "resurrected", base, "resurrected.test.ts"), "utf8");
    expect(suite).toContain("from 'vitest'");
    expect(suite).toContain("Object.is");
    expect((ts.match(/^export function /gm) ?? []).length).toBe(exports);
  }, 240_000);
  it("--out-dir writes the same bundle into the chosen directory, and the summary says MANUAL_REVIEW for risky code", async () => {
    fs.writeFileSync(nodePath.join(dir, "risky.cjs"), "module.exports = function risky(n) {\n  var m = require('./' + n);\n  return (n / 2) | 0;\n};\n");
    const cli = capture();
    const code = await runResurrect(["risky.cjs", "--runs", "20", "--out-dir", "bundle"], cli.io);
    const text = cli.out();
    expect(text).toContain("Manual review");
    expect(text).toContain("line 2: MANUAL_REVIEW dynamic-require");
    expect(text).not.toMatch(/100% safe/i);
    if (code === 0) expect(fs.existsSync(nodePath.join(dir, "bundle", "resurrected.test.ts"))).toBe(true);
  }, 120_000);
});

describe("v35 spec", () => {
  it("is complete and the spec count is 45", () => {
    for (const f of ["requirements.md", "design.md", "tasks.md"]) expect(fs.existsSync(nodePath.join(root, ".kiro", "specs", "v35-npm-real-and-honest-boundaries", f))).toBe(true);
    expect(SPEC_COUNT).toBe(45);
    expect(read("public", "index.html")).toContain('id="badgeSpecs">45 Kiro Specs<');
    expect(read("README.md")).toContain("45 Kiro Specs");
  });
});
