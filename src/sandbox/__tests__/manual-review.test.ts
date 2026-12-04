import { describe, expect, it } from "vitest";
import { describeManualReview, scanManualReview } from "../manual-review.js";

const kinds = (source: string): string[] => scanManualReview(source).map((w) => `${w.kind}@${w.line}`);

describe("scanManualReview (MANUAL_REVIEW static boundary diagnostics)", () => {
  it("flags require() with a computed argument, with its line, and not a literal one", () => {
    expect(kinds("var a = require('./a');\nvar n = 'b';\nvar b = require(n);\nvar c = require(`./c`);\nvar d = require('./' + n);")).toEqual(["dynamic-require@3", "dynamic-require@5"]);
  });
  it("flags eval, Function and new Function but not a method named eval", () => {
    expect(kinds("eval('1');\nvar f = new Function('a', 'return a');\nvar g = Function('return 1');\nobj.eval('x');")).toEqual(["eval@1", "new-function@2", "new-function@3"]);
  });
  it("flags a with statement", () => {
    expect(kinds("function f(o) {\n  with (o) { return a; }\n}")).toEqual(["with-statement@2"]);
  });
  it("flags this mutation in an unbound function, but not in constructors, prototype methods, class members or object methods", () => {
    const bound = [
      "function C() { this.n = 0; }\nvar c = new C();",
      "function P() {}\nP.prototype.inc = function () { this.n++; };",
      "function Q() {}\nQ.prototype = { set: function (v) { this.v = v; } };",
      "class K { set(v) { this.v = v; } }",
      "var o = { set: function (v) { this.v = v; } };",
      "var R = function () { this.x = 1; };\nnew R();",
    ];
    for (const source of bound) expect(scanManualReview(source), source).toEqual([]);
    expect(kinds("function setIt(v) {\n  this.value = v;\n}")).toEqual(["unbound-this-mutation@2"]);
    expect(kinds("this.top = 1;")).toEqual(["unbound-this-mutation@1"]);
    expect(kinds("items.forEach(function (x) {\n  this.sum += x;\n});")).toEqual(["unbound-this-mutation@2"]);
    expect(kinds("function N() { var s = this; [1].map(() => { this.deep.n = 1; }); }\nnew N();")).toEqual([]);
  });
  it("returns a parse-error warning instead of throwing, and says nothing for clean code", () => {
    const [w] = scanManualReview("function (");
    expect(w).toMatchObject({ code: "MANUAL_REVIEW", kind: "parse-error", line: 1 });
    expect(scanManualReview("function add(a, b) { return a + b; }")).toEqual([]);
    expect(describeManualReview([])).toEqual(["none"]);
  });
  it("reports line, column, code and a message, sorted by position", () => {
    const warnings = scanManualReview("eval('a');\n  eval('b');");
    expect(warnings.map((w) => [w.code, w.line, w.column])).toEqual([["MANUAL_REVIEW", 1, 0], ["MANUAL_REVIEW", 2, 2]]);
    expect(describeManualReview(warnings)[0]).toMatch(/^line 1: MANUAL_REVIEW eval: /);
  });
  it("finds nothing in the two real npm specimens", async () => {
    const fs = await import("node:fs");
    for (const f of ["ini-legacy.cjs", "minimist-legacy.cjs"]) expect(scanManualReview(fs.readFileSync(`examples/npm-real/${f}`, "utf8")), f).toEqual([]);
  });
});
