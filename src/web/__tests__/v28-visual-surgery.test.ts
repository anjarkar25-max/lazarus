import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { renderScorecardSvg, type ScorecardInput } from "../../exporter/scorecard-svg.js";
import { FakeDocument, FakeElement, runInlineScript } from "./fake-dom.js";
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

interface Op { op: "eq" | "del" | "add"; text: string }
interface Row { kind: string; left: { n: number; text: string } | null; right: { n: number; text: string } | null }
interface Badge { id: string; text: string; state: string; pattern: RegExp }
interface V28 {
  ARENA_SPECIMEN_TIMEOUT_MS: number;
  ARENA_COOLDOWN_MS: number;
  ARENA_MAX_RETRIES: number;
  isTransientArenaError: (err: unknown, aborted: boolean) => boolean;
  sleepAbortable: (ms: number, signal?: AbortSignal) => Promise<void>;
  lines: (text: string) => string[];
  lcs: (a: string[], b: string[]) => Op[];
  rows: (ops: Op[]) => Row[];
  badges: (cert: unknown) => Badge[];
  place: (rows: Row[], badges: Badge[]) => number[];
  scorecardSvg: (input: ScorecardInput) => string;
  scorecardInput: (r: Record<string, unknown>, extra: Record<string, unknown>) => ScorecardInput;
  safeName: (name: string) => string;
}
function load(doc: FakeDocument, extra: Record<string, unknown> = {}): { v28: V28; win: Record<string, unknown> } {
  const win: Record<string, unknown> = { ...extra };
  runInlineScript(region("lz-v28"), { document: doc, window: win, MutationObserver: undefined, ...extra });
  return { v28: win["LazarusV28"] as V28, win };
}
const { v28 } = load(new FakeDocument());

describe("V28 constraints on the page", () => {
  it("syncs the badges, keeps 3 tabs and has no fetch or external URL in lz-v20 or lz-v28", () => {
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_COUNT).toBe(39);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(region("lz-v20")).not.toContain("fetch(");
    expect(region("lz-v28")).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
    expect(html).toContain("Files in the bundle (");
  });

  it("keeps all three Tab 3 Red-Team locks byte-identical and puts V28 CSS outside the Red-Team block", () => {
    const c = html.indexOf("/* ---- Red-Team Lab");
    const a = html.indexOf('<div class="studio-pane" id="pane-redteam"');
    const tab3 = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs"));
    expect(sha(html.slice(c, html.indexOf("\n/* ----", c + 5)))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(html.slice(a, html.indexOf('<div class="dna-scrim"', a)))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(sha(tab3 ?? "")).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html.indexOf("/* ---- V28:")).toBeGreaterThan(0);
    expect(html.indexOf("/* ---- V28:")).toBeLessThan(c);
    expect(between("/* ---- Red-Team Lab", "\n/* ----")).not.toMatch(/v28|visualDiffOut/i);
    expect(between("/* ---- V28:", "/* ---- Red-Team Lab")).not.toMatch(/url\(\s*["']?https?:|@import/);
  });

  it("locks the SARIF select to one row and the Arena to a 120 s timeout, 250 ms cool-down and one retry", () => {
    const css = between("/* ---- V28:", "/* ---- Red-Team Lab");
    expect(css).toMatch(/#sarifDrawer \.zt-actions \{ flex-wrap: nowrap; \}/);
    expect(css).toMatch(/#sarifSource \{ flex: 1; min-width: 0; max-width: 340px; \}/);
    expect(v28.ARENA_SPECIMEN_TIMEOUT_MS).toBeGreaterThanOrEqual(120000);
    expect(v28.ARENA_COOLDOWN_MS).toBe(250);
    expect(v28.ARENA_MAX_RETRIES).toBe(1);
    const arena = between("async function runSpecimen(", "async function runSuite()");
    expect(arena).toContain("ARENA_SPECIMEN_TIMEOUT_MS");
    expect(arena).toContain("attemptCtl.abort()");
    expect(arena).toContain("if (signal.aborted) throw err;");
    expect(between("async function runSuite()", "function download(")).toContain("sleepAbortable(window.LazarusV28.ARENA_COOLDOWN_MS, signal)");
  });

  it("adds the Visual Diff radio after the three targets, unchecked, with a hidden container and an untouched #modernOut", () => {
    const group = between('id="targetSwitch"', '<pre id="modernOut">');
    const order = ["Strict TS", "Typed JSDoc .mjs", "CJS-Compat .cts", "Visual Diff"].map((t) => group.indexOf(`>${t}<`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(group).toMatch(/aria-checked="true" tabindex="0" data-target="ts">Strict TS/);
    expect(group).toMatch(/aria-checked="false" tabindex="-1" data-view="diff"[^>]*>Visual Diff/);
    expect(group).not.toContain('data-target="diff"');
    expect(html).toContain('<pre id="modernOut">// Modernized code will appear here after parity verification</pre>');
    expect(html).toMatch(/<div id="visualDiffOut" hidden><\/div>/);
    expect(region("lz-v28")).not.toMatch(/modernOut\.(textContent|innerHTML|innerText)\s*=/);
  });
});

describe("V28 Arena retry classifier", () => {
  it("retries timeouts, network errors and 429/502/503/504 but never abort, parity failures or 400", () => {
    const timeout = Object.assign(new Error("timed out after 120 s"), { lazarusTimeout: true });
    expect(v28.isTransientArenaError(timeout, false)).toBe(true);
    expect(v28.isTransientArenaError(new TypeError("Failed to fetch"), false)).toBe(true);
    for (const code of [429, 502, 503, 504]) expect(v28.isTransientArenaError(new Error(`HTTP ${code}`), false)).toBe(true);
    expect(v28.isTransientArenaError(new Error("HTTP 400"), false)).toBe(false);
    expect(v28.isTransientArenaError(new Error("HTTP 4290"), false)).toBe(false);
    expect(v28.isTransientArenaError(new Error("parity diverged"), false)).toBe(false);
    expect(v28.isTransientArenaError(timeout, true)).toBe(false);
    expect(v28.isTransientArenaError(Object.assign(new Error("x"), { name: "AbortError" }), false)).toBe(false);
  });

  it("sleepAbortable waits for the delay and returns at once when the signal aborts", async () => {
    const t0 = Date.now();
    await v28.sleepAbortable(40);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(30);
    const ctl = new AbortController();
    const started = Date.now();
    const pending = v28.sleepAbortable(5000, ctl.signal);
    setTimeout(() => ctl.abort(), 10);
    await pending;
    expect(Date.now() - started).toBeLessThan(1000);
    ctl.abort();
    const again = Date.now();
    await v28.sleepAbortable(5000, ctl.signal);
    expect(Date.now() - again).toBeLessThan(100);
  });
});

describe("V28 LCS split diff", () => {
  const replay = (ops: Op[]): { a: string[]; b: string[] } => ({
    a: ops.filter((o) => o.op !== "add").map((o) => o.text),
    b: ops.filter((o) => o.op !== "del").map((o) => o.text),
  });
  it("replays both sides exactly for arbitrary line lists", () => {
    const line = fc.constantFrom("a", "b", "c", "", "x y", "return 1;");
    fc.assert(
      fc.property(fc.array(line, { maxLength: 30 }), fc.array(line, { maxLength: 30 }), (a, b) => {
        const r = replay(v28.lcs(a, b));
        expect(r.a).toEqual(a);
        expect(r.b).toEqual(b);
      }),
      { numRuns: 300 },
    );
  });

  it("finds a minimal edit script and pairs a removed run with the added run beside it", () => {
    const ops = v28.lcs(["var a = 1;", "return a;"], ["const a = 1;", "return a;"]);
    expect(ops.map((o) => o.op)).toEqual(["del", "add", "eq"]);
    const rows = v28.rows(ops);
    expect(rows.map((r) => r.kind)).toEqual(["chg", "eq"]);
    expect(rows[0]?.left).toEqual({ n: 1, text: "var a = 1;" });
    expect(rows[0]?.right).toEqual({ n: 1, text: "const a = 1;" });
    expect(rows[1]?.left?.n).toBe(2);
    expect(v28.rows(v28.lcs(["a"], ["a", "b"])).map((r) => r.kind)).toEqual(["eq", "add"]);
    expect(v28.rows(v28.lcs(["a", "b"], ["a"])).map((r) => r.kind)).toEqual(["eq", "del"]);
  });

  it("splits lines the way a file reads, and bounds very large inputs with a fallback block", () => {
    expect(v28.lines("")).toEqual([]);
    expect(v28.lines("a\r\nb\n")).toEqual(["a", "b"]);
    const big = Array.from({ length: 2500 }, (_, i) => `l${i}`);
    const other = Array.from({ length: 2500 }, (_, i) => `m${i}`);
    const ops = v28.lcs(big, other);
    expect(ops.length).toBe(5000);
    expect(replay(ops)).toEqual({ a: big, b: other });
  });
});

describe("V28 rule badges", () => {
  const cert = {
    modernized: ["var \u2192 const/let", "undeclared global -> let (no global leak)", "key-copy loop guarded against __proto__ pollution", "new Buffer() -> Buffer.alloc / Buffer.from (DEP0005)", "nested regex quantifier -> linear form (ReDoS, LAZ013)"],
    rolledBack: ["| 0 \u2192 Math.trunc(x) || 0"],
  };
  it("derives only the applied and rolled-back rules of the run", () => {
    expect(v28.badges(cert).map((b) => b.text)).toEqual(["LAZ008 leak fixed", "LAZ009 proto-guarded", "LAZ011 Buffer safe", "LAZ013 ReDoS linear", "bitor0-trunc rolled back"]);
    expect(v28.badges(cert).map((b) => b.state)).toEqual(["applied", "applied", "applied", "applied", "rolled-back"]);
    expect(v28.badges({ modernized: ["var \u2192 const/let"], rolledBack: [] })).toEqual([]);
    expect(v28.badges(null)).toEqual([]);
    expect(v28.badges({ modernized: [], rolledBack: ["undeclared global -> let (no global leak)"] }).map((b) => b.text)).toEqual(["LAZ008 rolled back"]);
  });

  it("puts a badge on the first matching changed line, then an equal line, else in the header", () => {
    const rows = v28.rows(v28.lcs(["x = 1;", "y = a | 0;"], ["let x = 1;", "y = a | 0;"]));
    const badges = v28.badges(cert);
    const at = v28.place(rows, badges);
    expect(at[0]).toBe(0);
    expect(at[4]).toBe(1);
    expect(at[1]).toBe(-1);
  });
});

describe("V28 browser scorecard matches the TypeScript renderer", () => {
  const base: ScorecardInput = {
    name: "stringHash32",
    parity: { exact: true, runs: 100 },
    branches: { hit: 6, total: 6 },
    strict: { anyCount: 0, tscErrors: 0 },
    security: true,
    perfRatio: 1.4,
    gauntlet: { passed: 12, total: 12 },
    applied: ["var \u2192 const/let"],
    rolledBack: ["| 0 \u2192 Math.trunc(x) || 0"],
    signature: { keyId: "abcd1234efgh5678", signatureB64: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=", verified: true },
  };
  const empty: ScorecardInput = { name: "  ", parity: { exact: null, runs: null }, branches: null, strict: { anyCount: null, tscErrors: null }, security: null, perfRatio: null, gauntlet: null, applied: [], rolledBack: [], signature: null };
  it("renders byte-identical SVG for full, empty and hostile inputs", () => {
    const evil = `<script>"&'`;
    const cases: ScorecardInput[] = [base, empty, { ...base, name: evil, applied: [evil, evil], rolledBack: [evil], perfRatio: 12.6, signature: { keyId: evil, signatureB64: evil, verified: false } }, { ...base, parity: { exact: false, runs: 5 }, branches: { hit: 2, total: 5 }, strict: { anyCount: 2, tscErrors: 3 }, security: false, gauntlet: null }];
    for (const input of cases) expect(v28.scorecardSvg(input)).toBe(renderScorecardSvg(input));
    fc.assert(
      fc.property(fc.string({ maxLength: 50 }), fc.array(fc.string({ maxLength: 30 }), { maxLength: 12 }), fc.double({ min: 0, max: 50, noNaN: true }), (name, rules, perf) => {
        const input: ScorecardInput = { ...base, name, applied: rules, perfRatio: perf };
        expect(v28.scorecardSvg(input)).toBe(renderScorecardSvg(input));
      }),
      { numRuns: 150 },
    );
  });

  it("builds its input only from the run: n/a for a bare run, real values for a full one", () => {
    const bare = v28.scorecardInput({ success: true }, {});
    expect(bare).toMatchObject({ name: "specimen", parity: { exact: null, runs: null }, branches: null, security: null, perfRatio: null, gauntlet: null, signature: null });
    const run = {
      name: "stringHash32",
      success: true,
      modernCode: "export const a: number = 1;",
      branchCoverage: { hitBranches: 4, totalBranches: 5 },
      purityProof: { proven: true },
      certificate: { parity: { mode: "exact Object.is (tagged)", runs: 100 }, modernized: ["m"], rolledBack: ["r"], typecheck: { errorCount: 0 }, signature: { keyId: "k", signatureB64: "AAAA" } },
    };
    const input = v28.scorecardInput(run, { perf: { ratio: 2.5 }, gauntlet: { passed: 11, total: 12 }, verified: true });
    expect(input).toMatchObject({ name: "stringHash32", parity: { exact: true, runs: 100 }, branches: { hit: 4, total: 5 }, security: true, perfRatio: 2.5, gauntlet: { passed: 11, total: 12 }, applied: ["m"], rolledBack: ["r"], signature: { keyId: "k", verified: true } });
    expect(v28.safeName("String Hash/32!")).toBe("string-hash-32");
    expect(v28.safeName("***")).toBe("specimen");
  });
});

describe("V28 Visual Diff and Scorecard button wiring (shipped lz-v28 script, minimal DOM)", () => {
  const legacy = "var a = 1;\nfunction f(x) { return x | 0; }\nmodule.exports = f;\n";
  const modern = "const a = 1;\nexport function f(x: number): number { return x | 0; }\n";
  function setup(): { doc: FakeDocument; els: Record<string, FakeElement>; diffBtn: FakeElement; tsBtn: FakeElement; downloads: Array<{ name: string; text: string }> } {
    const doc = new FakeDocument();
    const downloads: Array<{ name: string; text: string }> = [];
    const els: Record<string, FakeElement> = {};
    for (const id of ["targetSwitch", "visualDiffOut", "modernOut", "targetOut", "targetNote", "legacyCode", "resurrectionDeltaStrip"]) els[id] = doc.element(id === "targetSwitch" || id === "resurrectionDeltaStrip" ? "div" : "pre", id);
    const group = els["targetSwitch"] as FakeElement;
    const mk = (attr: string, value: string, checked: boolean): FakeElement => {
      const b = doc.createElement("button");
      b.setAttribute("role", "radio"); b.setAttribute("aria-checked", checked ? "true" : "false"); b.dataset[attr] = value;
      if (attr === "view") b.setAttribute("data-view", "diff");
      group.append(b);
      return b;
    };
    const tsBtn = mk("target", "ts", true);
    mk("target", "mjs", false);
    mk("target", "cts", false);
    const diffBtn = mk("view", "diff", false);
    Object.assign(group, { querySelector: (sel: string) => (sel === '[data-view="diff"]' ? diffBtn : null) });
    (els["visualDiffOut"] as FakeElement).hidden = true;
    (els["modernOut"] as FakeElement).textContent = modern;
    (els["legacyCode"] as FakeElement).value = legacy;
    (els["resurrectionDeltaStrip"] as FakeElement).hidden = false;
    const created = doc.createElement.bind(doc);
    doc.createElement = (tag: string): FakeElement => {
      const el = created(tag);
      if (tag === "a") el.click = (): void => { downloads.push({ name: (el as unknown as { download: string }).download, text: lastBlob }); };
      return el;
    };
    let lastBlob = "";
    class FakeBlob { constructor(readonly parts: string[]) { lastBlob = parts.join(""); } }
    load(doc, { Blob: FakeBlob, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined } });
    return { doc, els, diffBtn, tsBtn, downloads };
  }
  const result = {
    success: true,
    name: "stringHash32",
    modernCode: modern,
    certificate: { modernized: ["undeclared global -> let (no global leak)"], rolledBack: ["| 0 \u2192 Math.trunc(x) || 0"], parity: { mode: "exact Object.is (tagged)", runs: 100 }, typecheck: { errorCount: 0 } },
  };
  const walk = (el: FakeElement, out: FakeElement[] = []): FakeElement[] => { out.push(el); el.children.forEach((c) => walk(c, out)); return out; };

  it("shows split rows with rule badges while #modernOut keeps its exact text, then restores on another radio", () => {
    const { doc, els, diffBtn, tsBtn } = setup();
    const modernOut = els["modernOut"] as FakeElement;
    const diffOut = els["visualDiffOut"] as FakeElement;
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: legacy } });
    doc.dispatchEvent({ type: "lazarus:result", detail: result });
    expect(diffOut.hidden).toBe(true);
    diffBtn.click();
    expect(diffOut.hidden).toBe(false);
    expect(modernOut.hidden).toBe(true);
    expect(modernOut.textContent).toBe(modern);
    expect(diffBtn.getAttribute("aria-checked")).toBe("true");
    expect(tsBtn.getAttribute("aria-checked")).toBe("false");
    const all = walk(diffOut);
    expect(all.filter((e) => e.className.split(" ").includes("v28-row")).length).toBeGreaterThanOrEqual(3);
    const badges = all.filter((e) => e.className === "v28-badge").map((e) => e.textContent);
    expect(badges).toContain("bitor0-trunc rolled back");
    expect(badges).toContain("LAZ008 leak fixed");
    expect(all.some((e) => e.className.includes("v28-cell") && e.className.includes("del"))).toBe(true);
    expect(all.some((e) => e.className.includes("v28-cell") && e.className.includes("add"))).toBe(true);
    tsBtn.click();
    expect(diffOut.hidden).toBe(true);
    expect(diffBtn.getAttribute("aria-checked")).toBe("false");
    expect(modernOut.textContent).toBe(modern);
  });

  it("shows a placeholder before a run and no badges when the run applied no rules", () => {
    const { doc, els, diffBtn } = setup();
    const diffOut = els["visualDiffOut"] as FakeElement;
    diffBtn.click();
    expect(diffOut.textContent).toContain("Run RESURRECT SPECIMEN first");
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: legacy } });
    doc.dispatchEvent({ type: "lazarus:result", detail: { ...result, certificate: { modernized: [], rolledBack: [] } } });
    return new Promise<void>((resolve) => setTimeout(() => {
      expect(walk(diffOut).filter((e) => e.className === "v28-badge")).toEqual([]);
      resolve();
    }, 20));
  });

  it("appends one Scorecard SVG button to the delta strip and downloads a valid svg named after the specimen", async () => {
    const { doc, els, downloads } = setup();
    const strip = els["resurrectionDeltaStrip"] as FakeElement;
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: legacy } });
    doc.dispatchEvent({ type: "lazarus:result", detail: result });
    const btn = strip.children.find((c) => c.id === "downloadScorecardBtn");
    expect(btn?.textContent).toBe("Scorecard SVG");
    expect(btn?.getAttribute("aria-label")).toBe("Download Scorecard SVG");
    doc.dispatchEvent({ type: "lazarus:result", detail: result });
    expect(strip.children.filter((c) => c.id === "downloadScorecardBtn").length).toBe(1);
    btn?.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(downloads.length).toBe(1);
    expect(downloads[0]?.name).toBe("lazarus-stringhash32-scorecard.svg");
    const svg = downloads[0]?.text ?? "";
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"')).toBe(true);
    expect(svg).toContain(">stringHash32</text>");
    expect(svg).toContain("100 fuzz runs");
    expect(svg).toContain("rolled back: | 0");
    doc.dispatchEvent({ type: "lazarus:result", detail: { ...result, success: false } });
  });

  it("adds no button for a failed run", () => {
    const { doc, els } = setup();
    doc.dispatchEvent({ type: "lazarus:result", detail: { success: false } });
    expect((els["resurrectionDeltaStrip"] as FakeElement).children.length).toBe(0);
  });
});
