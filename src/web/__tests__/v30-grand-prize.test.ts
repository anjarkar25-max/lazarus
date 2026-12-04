import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FakeDocument, runInlineScript } from "./fake-dom.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";

// V30 Grand Prize Triple-Play (recorded in the v29-first-impression-polish spec): Exploit Lab, Cycle Topology Map, Crew deep link.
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
const CREW = "https://lazarus-kiro-crew.onrender.com";

interface Edge { from: string; to: string }
interface Topo {
  names: string[]; entry: string; waves: Record<number, string[]>; cycles: string[][]; cycleEdgeCount: number; width: number; height: number;
  nodes: Array<{ name: string; wave: number; cyclic: boolean; x: number; y: number }>; edges: Array<{ from: string; to: string; cyc: boolean; d: string }>;
}
interface Core {
  protoAttack: () => { payload: string; globalClean: boolean; legacy: { compromised: boolean; isAdmin: unknown; protoKeysMutated: number; verdict: string }; lazarus: { immune: boolean; isAdmin: unknown; protoKeysMutated: number; blocked: string[]; verdict: string } };
  clampLen: (v: unknown) => number;
  redosPoint: (v: unknown) => { n: number; legacyMs: number; linearMs: number; legacySteps: number; linearSteps: number };
  redosSeries: () => { legacy: Array<{ n: number; x: number; y: number; ms: number }>; linear: Array<{ n: number; ms: number }>; legacyPath: string; linearPath: string };
  fmtMs: (ms: number) => string;
  precisionProbe: () => { reference: string; naive: { pass: boolean; text: string }; lazarus: { pass: boolean; text: string } };
  topology: (files: Record<string, string>, edges: Edge[], entry?: string) => Topo;
  migrationPlan: (t: Topo, project: string) => string;
  rulesFromBlame: (e: unknown) => string[];
  crewLink: (s: { run: unknown; preset: string }) => string;
  safeName: (s: unknown) => string;
}
const core = (): Core => runInlineScript(`${region("lz-v30-core")}\nlzMakeV30Core();`, {}) as Core;
const project = (dir: string): { files: Record<string, string>; edges: Edge[]; entry: string } => {
  const files: Record<string, string> = {};
  for (const f of fs.readdirSync(nodePath.join(root, "examples", dir))) files[f] = fs.readFileSync(nodePath.join(root, "examples", dir, f), "utf8");
  const out = runInlineScript(`${region("lz-intake")}\n(function(f){ var e = lzRequireEdges(f); return JSON.stringify({ edges: e, entry: lzPickEntry(f, e) }); })(${JSON.stringify(files)});`, {}) as string;
  return { files, ...(JSON.parse(out) as { edges: Edge[]; entry: string }) };
};

describe("V30 constraints on the page", () => {
  it("keeps 40 specs (no Spec 41), 3 tabs, the bundle count, #modernOut and no fetch in lz-v20", () => {
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_COUNT).toBe(44);
    expect(fs.readdirSync(nodePath.join(root, ".kiro", "specs")).some((d) => /^v30/.test(d))).toBe(false);
    expect(fs.readFileSync(nodePath.join(root, ".kiro", "specs", "v29-first-impression-polish", "tasks.md"), "utf8")).toContain("V30 Grand Prize Triple-Play");
    expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(region("lz-v20")).not.toContain("fetch(");
    expect(html).toContain("Files in the bundle (");
    expect(html).toContain('<pre id="modernOut">// Modernized code will appear here after parity verification</pre>');
    expect(html).toMatch(/id="badgeTests">\d+ Verified Tests</);
  });

  it("uses no network call, worker or external URL in lz-v30, and only the two allowed external hrefs", () => {
    const v30 = region("lz-v30");
    expect(v30).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|import\(|new Worker|eval\(|new Function|innerHTML/);
    const urls = v30.match(/https?:\/\/[^"'\s)]+/g) ?? [];
    expect(urls.filter((u) => u !== CREW)).toEqual([]);
    const hrefs = Array.from(html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)).map((m) => m[1]);
    for (const h of hrefs) expect(["https://github.com/anjarkar25-max/lazarus-kiro-crew", CREW]).toContain(h);
    expect(html).not.toMatch(/@import|@font-face|<link[^>]+href="https?:|<script[^>]+src=|cdn\./i);
  });

  it("keeps the three Tab 3 SHA-256 locks byte-identical, no new redteam line, and CSS in its own section", () => {
    const c = html.indexOf("/* ---- Red-Team Lab");
    const a = html.indexOf('<div class="studio-pane" id="pane-redteam"');
    const tab3Script = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs"));
    expect(sha(html.slice(c, html.indexOf("\n/* ----", c + 5)))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(html.slice(a, html.indexOf('<div class="dna-scrim"', a)))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(sha(tab3Script ?? "")).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html.split("\n").filter((l) => /redteam/i.test(l)).length).toBe(10);
    const own = html.indexOf("/* ---- V30 Grand Prize Triple-Play ---- */");
    expect(own).toBeGreaterThan(html.indexOf("/* ---- V29 Judge Power-Ups ---- */"));
    expect(own).toBeLessThan(c);
    const css = between("/* ---- V30 Grand Prize Triple-Play ---- */", "/* ---- Red-Team Lab");
    expect(css).not.toMatch(/@import|url\(|@font-face|header|\.hdr|redteam/i);
    expect(html.slice(a, html.indexOf('<div class="dna-scrim"', a))).not.toMatch(/exploitLab|cycleTopology|openSpecimenCrew|v30-/);
    expect(region("lz-v30")).not.toMatch(/redteam|redTeam/i);
  });

  it("adds no dependency, keeps lz-stale as the last script and has unique ids", () => {
    const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    const head = JSON.parse(execFileSync("git", ["show", "HEAD:package.json"], { cwd: root, encoding: "utf8" })) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies ?? {}).toEqual(head.dependencies ?? {});
    expect(html.lastIndexOf("<script>")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
    expect(html.indexOf("/* lz-v30:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
    expect(html.indexOf("/* lz-v30:start */")).toBeGreaterThan(html.indexOf("/* lz-v29-power:end */"));
    const ids = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    for (const id of ["exploitLabCard", "redosSlider", "redosCurveSvg", "cycleTopologyCard", "cycleTopologySvg", "downloadMigrationPlanBtn", "openSpecimenCrewBtn", "cycleWaveStrip"]) expect(ids.filter((x) => x === id), id).toHaveLength(1);
  });
});

describe("Tab 1 Exploit Lab", () => {
  it("opens the Tab 1 Verification Deck, below the LLM Trap Torture Bar, with three attack modes, the slider and the SVG chart", () => {
    const i = html.indexOf('id="exploitLabCard"');
    expect(i).toBeGreaterThan(html.indexOf('id="llmTrapResult"'));
    expect(i).toBeGreaterThan(html.indexOf('id="verifyDeck"'));
    expect(i).toBeGreaterThan(html.indexOf('id="forensicFilterBar"'));
    expect(i).toBeLessThan(html.indexOf('class="deck-wide"'));
    // The V26 layout rule keeps the Multi-Target Switcher above the fold, so the lab lives in the deck, not above the code.
    expect(i).toBeGreaterThan(html.indexOf('id="targetSwitch"'));
    expect(i).toBeGreaterThan(html.indexOf('id="pane-single"'));
    expect(i).toBeLessThan(html.indexOf('id="pane-graph"'));
    const card = between('<section id="exploitLabCard"', "</section>");
    expect([...card.matchAll(/data-attack="(\w+)"/g)].map((m) => m[1])).toEqual(["proto", "redos", "precision"]);
    expect(card).toContain('id="exploitInjectBtn"');
    expect(card).toContain('Inject { "__proto__": { "isAdmin": true } }');
    expect(card).toMatch(/<input type="range" id="redosSlider" min="10" max="28" step="1" value="22"/);
    expect(card).toContain('<svg id="redosCurveSvg"');
    expect(card).toContain('id="precisionProbeBtn"');
    expect(card).toContain('id="exploitLabToggle" aria-controls="exploitLabBody">Hide Lab</button>');
    expect(card).toContain('<div class="v30-body" id="exploitLabBody">');
    // The drawer manager's Escape collapses the first aria-expanded="true" control, so the lab toggle must not carry one.
    expect(card).not.toContain("aria-expanded");
  });

  it("prototype pollution: the legacy copy is compromised, the guarded copy is immune, Object.prototype stays clean", () => {
    const r = core().protoAttack();
    expect(r.payload).toBe('{"__proto__":{"isAdmin":true}}');
    expect(r.legacy).toMatchObject({ compromised: true, isAdmin: true, protoKeysMutated: 1, verdict: "COMPROMISED \u00b7 isAdmin: true" });
    expect(r.lazarus).toMatchObject({ immune: true, isAdmin: undefined, protoKeysMutated: 0, blocked: ["__proto__"], verdict: "IMMUNE \u00b7 0 Prototype Keys Mutated" });
    expect(r.globalClean).toBe(true);
  });

  it("ReDoS: slider 10..28, 12,000 ms cliff versus a flat linear line, bounded and deterministic", () => {
    const c = core();
    expect([c.clampLen(0), c.clampLen(99), c.clampLen("abc"), c.clampLen(22.4)]).toEqual([10, 28, 22, 22]);
    expect(c.redosPoint(28).legacyMs).toBeGreaterThan(12000);
    expect(c.redosPoint(28).linearMs).toBeLessThan(0.2);
    expect(c.redosPoint(22).legacyMs).toBeGreaterThan(150);
    expect(c.redosPoint(22).linearSteps).toBe(23);
    const s = c.redosSeries();
    expect(s.legacy).toHaveLength(19);
    expect(s.legacy.every((p, i) => i === 0 || p.ms > (s.legacy[i - 1]?.ms ?? 0))).toBe(true);
    expect(s.linear.every((p) => p.ms < 0.2)).toBe(true);
    expect(s.legacy.every((p) => p.x >= 36 && p.x <= 346 && p.y >= 14 && p.y <= 150)).toBe(true);
    expect(s.legacyPath.startsWith("M36 ")).toBe(true);
    expect(JSON.stringify(c.redosSeries())).toBe(JSON.stringify(s));
    expect(c.fmtMs(12079.6)).toBe("12,080 ms");
    expect(c.fmtMs(0.168)).toBe("0.168 ms");
    const t0 = performance.now();
    for (let n = 10; n <= 28; n++) c.redosPoint(n);
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it("precision probe: naive drift fails and Lazarus passes with Object.is", () => {
    const r = core().precisionProbe();
    expect(r.reference).toBe("-0 / -1294967296");
    expect(r.naive).toMatchObject({ pass: false, text: "FAIL: +0 / 3000000000" });
    expect(r.lazarus).toMatchObject({ pass: true, text: "PASS: -0 / -1294967296" });
  });
});

describe("Tab 2 Cycle Topology Map", () => {
  it("is inside #pane-graph with the SVG, the toggle, the wave strip and the download button", () => {
    const i = html.indexOf('id="cycleTopologyCard"');
    expect(i).toBeGreaterThan(html.indexOf('id="pane-graph"'));
    expect(i).toBeLessThan(html.indexOf('id="pane-redteam"'));
    const card = between('<section id="cycleTopologyCard"', "</section>");
    expect(card).toContain('<svg id="cycleTopologySvg"');
    expect(card).toContain("Before: CJS Circular Cycle");
    expect(card).toContain("After: Resurrected ESM Live Bindings");
    expect(card).toContain("Wave 1: Leaf Pure Modules");
    expect(card).toContain("Wave 2: Cycle Breaker Interfaces");
    expect(card).toContain("Wave 3: Entry Facade");
    expect(card).toContain('id="downloadMigrationPlanBtn"');
    expect(card).toContain("money.cjs");
    expect(html).toContain('document.dispatchEvent(new CustomEvent("lazarus:graph-redraw"))');
    expect(html).toContain("window.LazarusGraphModel = {");
    expect(region("lz-v30")).toContain("MIGRATION_PLAN.md");
    expect(region("lz-v30")).toContain("LazarusCraft.toast");
  });

  it("finds the tax <-> discount cycle and the three waves of legacy-circular-ledger", () => {
    const p = project("legacy-circular-ledger");
    const t = core().topology(p.files, p.edges, p.entry);
    expect(t.cycles).toEqual([["discount.cjs", "tax.cjs"]]);
    expect(t.cycleEdgeCount).toBe(2);
    expect(t.waves[1]).toEqual([]);
    expect(t.waves[2]).toEqual(["discount.cjs", "tax.cjs"]);
    expect(t.waves[3]).toEqual(["index.cjs"]);
    const cyc = t.edges.filter((e) => e.cyc);
    expect(cyc.map((e) => `${e.from}->${e.to}`).sort()).toEqual(["discount.cjs->tax.cjs", "tax.cjs->discount.cjs"]);
    expect(new Set(cyc.map((e) => e.d)).size).toBe(2);
    expect(t.nodes.filter((n) => n.cyclic).map((n) => n.name).sort()).toEqual(["discount.cjs", "tax.cjs"]);
  });

  it("orders the acyclic default and text projects leaf to entry", () => {
    const inv = project("legacy-invoice-engine");
    const ti = core().topology(inv.files, inv.edges, inv.entry);
    expect(ti.cycles).toEqual([]);
    expect(ti.waves).toEqual({ 1: ["money.cjs"], 2: ["tax.cjs"], 3: ["invoice.cjs"] });
    expect(ti.edges.every((e) => !e.cyc)).toBe(true);
    const txt = project("legacy-text-pipeline");
    const tt = core().topology(txt.files, txt.edges, txt.entry);
    expect(tt.waves).toEqual({ 1: ["trim.cjs"], 2: ["pad.cjs"], 3: ["slug.cjs"] });
    expect(core().topology({ "a.cjs": "x" }, [], "a.cjs").waves).toEqual({ 1: [], 2: [], 3: ["a.cjs"] });
  });

  it("builds a deterministic MIGRATION_PLAN.md with waves, cycle fixes and a verification checklist", () => {
    const p = project("legacy-circular-ledger");
    const t = core().topology(p.files, p.edges, p.entry);
    const md = core().migrationPlan(t, "legacy-circular-ledger");
    expect(md.startsWith("# MIGRATION_PLAN.md")).toBe(true);
    for (const h of ["### Wave 1: Leaf Pure Modules", "### Wave 2: Cycle Breaker Interfaces", "### Wave 3: Entry Facade", "## Cycle fixes", "## Verification checklist"]) expect(md).toContain(h);
    expect(md).toContain("`discount.cjs` <-> `tax.cjs`");
    expect(md).toContain("- `index.cjs` -> `index.ts` (requires `tax.cjs`, `discount.cjs`)");
    expect(md).toContain("- [ ] tsc --strict reports 0 errors");
    expect(md).toBe(core().migrationPlan(t, "legacy-circular-ledger"));
    const inv = project("legacy-invoice-engine");
    expect(core().migrationPlan(core().topology(inv.files, inv.edges, inv.entry), "legacy-invoice-engine")).toContain("No import cycle found.");
  });
});

describe("Deep-link bridge to lazarus-kiro-crew", () => {
  it("adds #openSpecimenCrewBtn in the Tab 1 bundle action row, opening in a new tab and pointing only at the live dashboard", () => {
    const row = between('<div class="bundle-actions"', '<div class="badge-preview"');
    expect(row).toContain(`<a id="openSpecimenCrewBtn" class="v30-crew-link" href="${CREW}" target="_blank" rel="noopener noreferrer"`);
    expect(row.indexOf('id="openSpecimenCrewBtn"')).toBeGreaterThan(row.indexOf('id="copyPrReviewBtn"'));
    expect(html).toContain(`id="kiroCrewLaunch" href="${CREW}" target="_blank" rel="noopener noreferrer">Launch Live Crew Dashboard &#8599;</a>`);
  });

  it("builds specimen, parity, rules and source, falling back to the preset before any run", () => {
    const c = core();
    expect(c.crewLink({ run: null, preset: "bitwise" })).toBe(`${CREW}/?specimen=bitwise&parity=pending&rules=&source=lazarus-studio`);
    const run = { name: "ledger total.js", success: true, ruleBlame: [{ rule: "redos-regex-fix", status: "applied" }, { rule: "proto-pollution-guard", status: "applied" }, { rule: "bitor0-trunc", status: "rolled-back" }, { rule: "global-leak-fix", status: "rolled-back" }, { rule: "redos-regex-fix", status: "applied" }] };
    expect(c.crewLink({ run, preset: "bitwise" })).toBe(`${CREW}/?specimen=ledger-total.js&parity=100&rules=LAZ009,LAZ013&source=lazarus-studio`);
    expect(c.crewLink({ run: { name: "x", success: false }, preset: "" })).toBe(`${CREW}/?specimen=x&parity=0&rules=&source=lazarus-studio`);
    expect(c.crewLink({ run: null, preset: "" })).toContain("specimen=specimen&");
    expect(c.safeName("../../evil&x=1#")).toBe("..-..-evil-x-1");
    expect(c.crewLink({ run: { name: "a&b=c", success: true }, preset: "" }).split("?")[1]?.split("&")).toHaveLength(4);
    expect(c.rulesFromBlame("nope")).toEqual([]);
    for (const url of [c.crewLink({ run, preset: "p" }), c.crewLink({ run: null, preset: "p" })]) expect(new URL(url).origin).toBe(CREW);
  });

  it("refreshes both links from lazarus:run-start and lazarus:result in the page script", () => {
    const doc = new FakeDocument();
    const open = doc.element("a", "openSpecimenCrewBtn");
    const launch = doc.element("a", "kiroCrewLaunch");
    const preset = doc.element("select", "presetSelect");
    preset.value = "selfHeal";
    const win: Record<string, unknown> = {};
    runInlineScript(region("lz-v30"), { document: doc, window: win });
    expect(open.getAttribute("href")).toBe(`${CREW}/?specimen=selfHeal&parity=pending&rules=&source=lazarus-studio`);
    doc.dispatchEvent({ type: "lazarus:result", detail: { name: "stringHash32", success: true, ruleBlame: [{ rule: "global-leak-fix", status: "applied" }] } });
    const expected = `${CREW}/?specimen=stringHash32&parity=100&rules=LAZ008&source=lazarus-studio`;
    expect(open.getAttribute("href")).toBe(expected);
    expect(launch.getAttribute("href")).toBe(expected);
    expect((win["buildCrewDeepLink"] as () => string)()).toBe(expected);
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "x" } });
    expect(open.getAttribute("href")).toBe(`${CREW}/?specimen=selfHeal&parity=pending&rules=&source=lazarus-studio`);
    preset.value = "bitwise";
    preset.dispatch("change");
    expect(launch.getAttribute("href")).toContain("specimen=bitwise&");
  });
});
