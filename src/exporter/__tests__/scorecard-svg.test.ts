import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { renderScorecardSvg, type ScorecardInput } from "../scorecard-svg.js";

const FULL: ScorecardInput = {
  name: "stringHash32",
  parity: { exact: true, runs: 100 },
  branches: { hit: 6, total: 6 },
  strict: { anyCount: 0, tscErrors: 0 },
  security: true,
  perfRatio: 1.4,
  gauntlet: { passed: 12, total: 12 },
  applied: ["var \u2192 const/let", "function \u2192 arrow"],
  rolledBack: ["| 0 \u2192 Math.trunc(x) || 0"],
  signature: { keyId: "abcd1234efgh5678", signatureB64: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=", verified: true },
};
const EMPTY: ScorecardInput = {
  name: "x",
  parity: { exact: null, runs: null },
  branches: null,
  strict: { anyCount: null, tscErrors: null },
  security: null,
  perfRatio: null,
  gauntlet: null,
  applied: [],
  rolledBack: [],
  signature: null,
};

describe("renderScorecardSvg (V28)", () => {
  it("returns a standalone 1200x630 svg with no script and no external reference", () => {
    const svg = renderScorecardSvg(FULL);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"')).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg).not.toMatch(/<script|href=|xlink|https?:\/\/(?!www\.w3\.org\/2000\/svg)|url\(["']?http/i);
  });

  it("shows the crest, specimen name, transformation pill and the four metric tiles with real values", () => {
    const svg = renderScorecardSvg(FULL);
    expect(svg).toContain('class="crest"');
    expect(svg).toContain(">stringHash32</text>");
    expect(svg).toContain("ES5 CJS \u2192 Strict TS");
    expect((svg.match(/class="tile"/g) ?? []).length).toBe(4);
    expect(svg).toContain("EXACT OBJECT.IS PARITY");
    expect(svg).toContain(">100%</text>");
    expect(svg).toContain("100 fuzz runs");
    expect(svg).toContain("AST BRANCH COVERAGE");
    expect(svg).toContain(">6/6</text>");
    expect(svg).toContain("STRICT TS \u00b7 0 ANY \u00b7 TSC 0");
    expect(svg).toContain(">Clean</text>");
    expect(svg).toContain("SECURITY / PERF / GAUNTLET");
    expect(svg).toContain("Pure \u00b7 1.4x \u00b7 12/12");
  });

  it("draws applied and rolled-back chips and a truncated fingerprint marked Verified, Signed or Unsigned", () => {
    const svg = renderScorecardSvg(FULL);
    expect(svg).toContain('data-kind="applied"');
    expect(svg).toContain('data-kind="rolled-back"');
    expect(svg).toContain("rolled back: | 0 \u2192 Math.trunc(x) || 0");
    expect(svg).toContain("ed25519:QUJDREVG\u2026ldYWVo");
    expect(svg).toContain(">Verified</text>");
    expect(svg).not.toContain("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=");
    expect(renderScorecardSvg({ ...FULL, signature: { ...FULL.signature!, verified: false } })).toContain(">Signed</text>");
    expect(renderScorecardSvg({ ...FULL, signature: null })).toContain(">Unsigned</text>");
  });

  it("renders n/a for every missing source and invents nothing", () => {
    const svg = renderScorecardSvg(EMPTY);
    expect(svg).not.toContain(">100%</text>");
    expect(svg).toContain("Strict TS \u00b7 n/a any \u00b7 tsc n/a".toUpperCase());
    expect(svg).toContain("n/a \u00b7 n/a \u00b7 n/a");
    expect(svg).toContain("No legacy idioms needed rewriting.");
    expect(svg).not.toMatch(/NaN|Infinity|undefined|null/);
  });

  it("never prints NaN or Infinity for non-finite numbers", () => {
    const svg = renderScorecardSvg({ ...FULL, perfRatio: Number.NaN, parity: { exact: true, runs: Number.POSITIVE_INFINITY }, branches: { hit: 1, total: Number.NaN } });
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it("escapes XML in every dynamic string", () => {
    const evil = `<script>alert("x")</script> & 'q'`;
    const svg = renderScorecardSvg({ ...FULL, name: evil, applied: [evil], rolledBack: [evil], signature: { keyId: evil, signatureB64: evil, verified: true } });
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain('alert("x")');
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&amp;");
  });

  it("clips long names and caps the chip list with a +N chip", () => {
    const many = Array.from({ length: 20 }, (_, i) => `rule number ${i} with a long label`);
    const svg = renderScorecardSvg({ ...FULL, name: "n".repeat(80), applied: many });
    expect(svg).toContain(`>${"n".repeat(27)}\u2026</text>`);
    expect(svg).toMatch(/data-kind="more"/);
    expect((svg.match(/data-kind="applied"/g) ?? []).length).toBeLessThanOrEqual(8);
  });

  it("is deterministic and well-formed for arbitrary text", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), fc.string({ maxLength: 40 }), (name, rule) => {
        const input = { ...FULL, name, applied: [rule], rolledBack: [rule] };
        const svg = renderScorecardSvg(input);
        expect(svg).toBe(renderScorecardSvg(input));
        // No raw "<" can appear inside a text node: every "<" starts a known element.
        expect(svg.replace(/<\/?(svg|title|defs|linearGradient|stop|rect|g|circle|path|text|line)\b[^>]*>/g, "")).not.toMatch(/[<>]/);
      }),
      { numRuns: 200 },
    );
  });
});
