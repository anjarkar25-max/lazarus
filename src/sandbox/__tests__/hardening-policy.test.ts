import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPolicyReport, isMigrationPolicy } from "../hardening-policy.js";

const SOURCE = [
  "function pad(s, n) { return s.repeat(n); }",
  "function put(o, k, v) { o[k] = v; return o; }",
  "function leak() { counter = 1; return counter; }",
  "function dyn(name) { return require(name); }",
].join("\n");

describe("buildPolicyReport", () => {
  it("drop-in lists no hardening and no breaking changes, but still reports MANUAL_REVIEW", () => {
    const r = buildPolicyReport(SOURCE, "drop-in");
    expect(r.hardening).toEqual([]);
    expect(r.breakingChangeSummary).toEqual([]);
    expect(r.manualReview.map((w) => w.kind)).toEqual(["dynamic-require"]);
    expect(r.accidentalRegressions).toContain("parity gate");
  });
  it("hardened lists proto pollution, negative repeat and implicit global fixes with lines", () => {
    const r = buildPolicyReport(SOURCE, "hardened");
    expect(r.hardening.map((f) => `${f.kind}@${f.line}`)).toEqual(["negative-repeat@1", "proto-pollution@2", "implicit-global@3"]);
    expect(r.breakingChangeSummary).toHaveLength(3);
    expect(r.breakingChangeSummary[0]).toMatch(/^BREAKING \(line 1, negative-repeat\)/);
  });
  it("reports nothing for clean code and for source that does not parse", () => {
    expect(buildPolicyReport("function add(a, b) { return a + b; }", "hardened").hardening).toEqual([]);
    const bad = buildPolicyReport("function (", "hardened");
    expect(bad.hardening).toEqual([]);
    expect(bad.manualReview[0]?.kind).toBe("parse-error");
  });
  it("finds the pollution path in the real ini specimen", () => {
    const ini = fs.readFileSync("examples/npm-real/ini-legacy.cjs", "utf8");
    expect(buildPolicyReport(ini, "hardened").hardening.some((f) => f.kind === "proto-pollution")).toBe(true);
  });
  it("validates policy names", () => {
    expect(isMigrationPolicy("drop-in")).toBe(true);
    expect(isMigrationPolicy("hardened")).toBe(true);
    expect(isMigrationPolicy("x")).toBe(false);
  });
});
