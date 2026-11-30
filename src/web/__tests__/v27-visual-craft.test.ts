import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FakeDocument, runInlineScript } from "./fake-dom.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const between = (a: string, b: string): string => {
  const s = html.indexOf(a);
  const e = html.indexOf(b, s + a.length);
  expect(s).toBeGreaterThan(0);
  expect(e).toBeGreaterThan(s);
  return html.slice(s, e);
};
const region = (name: string): string => between(`/* ${name}:start */`, `/* ${name}:end */`);

interface DeltaItem { k: string; tone: string; text: string }
interface V27 {
  tokenize: (code: string) => Array<{ kind: string; text: string }>;
  highlightCodeToHtml: (code: string) => string;
  highlightSpecToHtml: (text: string) => string;
  countAny: (code: string) => number;
  deltaItems: (r: Record<string, unknown>) => DeltaItem[];
}
function load(): V27 {
  const win: Record<string, unknown> = {};
  runInlineScript(region("lz-v27"), { document: new FakeDocument(), window: win });
  return win["LazarusV27"] as V27;
}
const v27 = load();
/** The text a browser reads from highlighted HTML: tags dropped, the three escapes undone. */
const textOf = (h: string): string => h.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

describe("V27 syntax highlighter keeps textContent byte-identical", () => {
  it("round-trips arbitrary strings, including \\r, tabs, quotes, html and unterminated tokens", () => {
    fc.assert(fc.property(fc.string({ maxLength: 300 }), (s) => { expect(textOf(v27.highlightCodeToHtml(s))).toBe(s); expect(v27.tokenize(s).map((t) => t.text).join("")).toBe(s); }), { numRuns: 400 });
    fc.assert(fc.property(fc.stringMatching(/^[a-z0-9 "'`/*<>&\\\n\r\t(){};:.=+-]{0,120}$/), (s) => { expect(textOf(v27.highlightCodeToHtml(s))).toBe(s); }), { numRuns: 400 });
    fc.assert(fc.property(fc.string({ maxLength: 200 }), (s) => { expect(textOf(v27.highlightSpecToHtml(s))).toBe(s); }), { numRuns: 300 });
  });

  it("round-trips real resurrected code and the empty string", () => {
    const code = '/**\n * Hash.\n * @param {string} s\n */\nexport function hash(s: string): number {\r\n  let h = 0x811c9dc5; // fnv\n  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;\n  return h < 1n ? 0 : h;\n}';
    expect(textOf(v27.highlightCodeToHtml(code))).toBe(code);
    expect(v27.highlightCodeToHtml("")).toBe("");
  });

  it("wraps keyword, type, string, number, comment, fn and punct tokens in tok-* spans", () => {
    const out = v27.highlightCodeToHtml('// note\nexport function add(a: number, b: Foo): string { return "x" + 0x1f; }');
    for (const kind of ["keyword", "type", "string", "number", "comment", "fn", "punct"]) expect(out, kind).toContain(`class="tok-${kind}"`);
    expect(out).toContain('<span class="tok-comment">// note</span>');
    expect(out).toContain('<span class="tok-fn">add</span>');
    expect(out).toContain('<span class="tok-type">number</span>');
  });

  it("escapes markup so a code string can never inject elements", () => {
    const out = v27.highlightCodeToHtml('const a = "<img src=x onerror=1>"; a < b && c > d;');
    expect(out).not.toContain("<img");
    expect(textOf(out)).toBe('const a = "<img src=x onerror=1>"; a < b && c > d;');
  });

  it("counts any only as a type, never in comments or strings", () => {
    expect(v27.countAny("const a: any = 1; // any\nconst b = 'any'; function f(x: unknown) {}")).toBe(1);
    expect(v27.countAny("export const n: number = 1;")).toBe(0);
  });

  it("marks spec headings, keys and type words", () => {
    const out = v27.highlightSpecToHtml("# Spec\n- input: string\nreturns: number");
    expect(out).toContain('<span class="spec-h"># Spec</span>');
    expect(out).toContain('<span class="spec-key">input:</span>');
    expect(out).toContain('<span class="tok-type">number</span>');
  });
});

describe("V27 Resurrection Delta Strip items", () => {
  it("reads only the run result and reports n/a for what is missing", () => {
    const full = v27.deltaItems({ modernCode: "const a: number = 1;", branchCoverage: { hitBranches: 3, totalBranches: 3 }, purityProof: { proven: true }, certificate: { signature: { keyId: "k" } } });
    expect(full.map((i) => i.k)).toEqual(["flow", "types", "branches", "purity", "sig"]);
    expect(full[0]?.text).toBe("ES5 CJS \u2192 Strict TS");
    expect(full[1]).toMatchObject({ text: "0 any", tone: "ok" });
    expect(full[2]).toMatchObject({ text: "3/3 branches proven", tone: "ok" });
    expect(full[3]?.tone).toBe("ok");
    expect(full[4]).toMatchObject({ text: "Ed25519 signed", tone: "ok" });
    const bare = v27.deltaItems({});
    expect(bare.map((i) => i.text)).toEqual(["ES5 CJS \u2192 Strict TS", "any n/a", "branches n/a", "purity n/a", "unsigned"]);
    expect(v27.deltaItems({ modernCode: "let a: any;" })[1]).toMatchObject({ text: "1 any", tone: "warn" });
  });
});

describe("V27 markup, CSS placement and locks", () => {
  const css = (): string => between("/* ---- V27:", "/* ---- Red-Team Lab");
  it("adds the blueprint, legend and strip ids with the flow nodes", () => {
    const svg = between('<svg id="kiroDnaArchSvg"', "</svg>");
    for (const t of ["Legacy Input", "Archaeologist", "Architect", "Necromancer", "Exorcist", "lazarus-sandbox MCP", "4 Agent Hooks", "Kiro Specs", "Strict TS / MJS / CTS", "Ed25519", "SARIF 2.1.0", "Kiro Power", "lazarus-kiro-crew"]) expect(svg, t).toContain(t);
    expect(html.indexOf('id="kiroDnaArchSvg"')).toBeGreaterThan(html.indexOf('id="dnaDrawer"'));
    expect(html.indexOf('id="kiroDnaArchSvg"')).toBeLessThan(html.indexOf('id="dnaMap"'));
    const legend = between('id="graphLegend"', "</div>");
    for (const t of ["Dead CJS", "Circular SCC", "Resurrected ESM", "Click node for diff"]) expect(legend, t).toContain(t);
    expect(html).toContain('id="resurrectionDeltaStrip"');
    expect(html).toMatch(/id="resurrectionDeltaStrip"[^>]*\shidden>/);
  });

  it("draws the Tab 2 dot-grid pattern and the status dots in drawGraph", () => {
    const draw = between("function drawGraph(edges, depth)", "function setState(");
    expect(draw).toContain('el("pattern", { id: "lzDotGrid"');
    expect(draw).toContain("url(#lzDotGrid)");
    expect(draw).toContain('class: "dot"');
    expect(css()).toMatch(/#graphSvg \.node\.probing rect \{[^}]*animation: v27Pulse/);
    expect(css()).toMatch(/#graphSvg \.node\.resurrected rect \{[^}]*drop-shadow/);
  });

  it("sizes the SARIF gauge at 108px beside the 2x2 shield matrix", () => {
    expect(css()).toMatch(/\.v25-viz \{ grid-template-columns: 108px minmax\(0, 1fr\)/);
    expect(css()).toMatch(/\.v25-gauge \{ width: 108px; height: 108px; \}/);
    for (const k of ["memory", "proto", "redos", "bitwise"]) expect(html).toContain(`id="v25Shield-${k}"`);
    expect(html.indexOf('id="v25Gauge"')).toBeLessThan(html.indexOf('id="v25Shields"'));
  });

  it("keeps V27 CSS outside the Red-Team block, motion-safe, and free of external URLs", () => {
    expect(css()).toMatch(/@media \(prefers-reduced-motion: reduce\)[^\n]*v27-flow[^\n]*animation: none/);
    expect(css()).not.toMatch(/url\(\s*["']?https?:|@import/);
    expect(between("/* ---- Red-Team Lab", "\n/* ----")).not.toMatch(/v27|tok-/i);
    expect(region("lz-v27")).not.toMatch(/fetch\(|XMLHttpRequest|https?:\/\/(?!www\.w3\.org)/);
    expect(region("lz-v20")).not.toContain("fetch(");
  });

  it("leaves the three Tab 3 regions byte-identical", () => {
    expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html.match(/role="tab" class="studio-tab"/g)).toHaveLength(3);
  });

  it("renders the calm project card and never labels it a tamper", () => {
    const fn = between("function showProject(data, name)", "function showError(text)");
    expect(fn).toContain("MULTI-FILE PROJECT ARCHIVE");
    expect(fn).toContain("MIGRATION_PLAN.md");
    expect(fn).toContain("RESURRECTION_REPORT.html");
    expect(fn).toContain("Tab 1");
    expect(fn).not.toMatch(/TAMPER|fail/);
    expect(html).toContain('data.kind === "project-archive"');
  });

  it("syncs the spec badge with the 38th spec", () => {
    expect(SPEC_COUNT).toBeGreaterThanOrEqual(38);
    expect(html).toContain(SPEC_BADGE);
  });
});
