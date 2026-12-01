import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FakeDocument, FakeElement, runInlineScript } from "./fake-dom.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";
// UI Craft polish (recorded in the v29-first-impression-polish spec): Neural ECG rail, command palette, forensic filter, toasts, crew card.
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
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
interface Action { id: string; group: string; label: string; hint: string }
interface EcgState { phase: string; lit: number; seen: string[]; startedAt: number; ms: number; checks: number | null }
interface Core {
  AGENTS: string[];
  LABELS: string[];
  FILTERS: string[];
  ACTIONS: Action[];
  fuzzyScore: (q: string, t: string) => number;
  filterActions: (actions: Action[], q: string) => Action[];
  stepIndex: (i: number, d: number, n: number) => number;
  ecgInitial: () => EcgState;
  ecgReduce: (s: EcgState, ev: Record<string, unknown>) => EcgState;
  ecgSummary: (s: EcgState) => { text: string; meta: string };
}
const core = (): Core => runInlineScript(`${region("lz-craft-core")}\nlzMakeCraftCore();`, {}) as Core;

describe("UI Craft constraints on the page", () => {
  it("keeps 40 specs, 3 tabs, the bundle count and no network call or URL in the new script", () => {
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_COUNT).toBe(40);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(region("lz-v20")).not.toContain("fetch(");
    expect(region("lz-v29-craft")).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|https?:\/\//);
    expect(html).toContain("Files in the bundle (");
    expect(html).toContain('<pre id="modernOut">// Modernized code will appear here after parity verification</pre>');
    expect(html).not.toMatch(/(?:src|href)="https?:\/\/(?!github\.com\/anjarkar25-max\/lazarus-kiro-crew"|lazarus-kiro-crew\.onrender\.com")/);
    expect(fs.existsSync(nodePath.join(root, ".kiro", "specs", "v29-ui-craft-polish"))).toBe(false);
  });
  it("keeps the three Tab 3 locks byte-identical with the new CSS in its own section before the Red-Team block", () => {
    const c = html.indexOf("/* ---- Red-Team Lab");
    const a = html.indexOf('<div class="studio-pane" id="pane-redteam"');
    const tab3 = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs"));
    expect(sha(html.slice(c, html.indexOf("\n/* ----", c + 5)))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(html.slice(a, html.indexOf('<div class="dna-scrim"', a)))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(sha(tab3 ?? "")).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    const own = html.indexOf("/* ---- V29 UI Craft ---- */");
    expect(own).toBeGreaterThan(html.indexOf("/* ---- V29:"));
    expect(own).toBeLessThan(c);
    expect(between("/* ---- V29 UI Craft ---- */", "/* ---- Red-Team Lab")).not.toMatch(/url\(|@import|https?:/);
    expect(html.slice(c, html.indexOf("\n/* ----", c + 5))).not.toMatch(/v29c|neuralEcg|cmdPalette|forensic|toastStack/);
    expect(html.slice(a, html.indexOf('<div class="dna-scrim"', a))).not.toMatch(/v29c|neuralEcg|cmdPalette|forensic|toastStack/);
  });
});

describe("Neural ECG rail (#neuralEcgRail)", () => {
  it("sits above the verification deck with the four agents in order and an inline SVG trace", () => {
    const rail = between('<section class="v29c-rail" id="neuralEcgRail"', "</section>");
    expect(html.indexOf('id="neuralEcgRail"')).toBeLessThan(html.indexOf('id="verifyDeck"'));
    expect(html.indexOf('id="neuralEcgRail"')).toBeGreaterThan(html.indexOf("</main>"));
    const order = [...rail.matchAll(/<b>(\w+)<\/b>/g)].map((m) => m[1]);
    expect(order).toEqual(["Archaeologist", "Architect", "Exorcist", "Necromancer"]);
    expect(rail).toContain('<svg class="v29c-ecg"');
    expect(rail).toContain('aria-hidden="true"');
    expect(rail).toContain('role="status" aria-live="polite"');
    expect(between("/* ---- V29 UI Craft ---- */", "/* ---- Red-Team Lab")).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.v29c-rail \*, \.v29c-toast \{ animation: none !important/);
    expect(between("/* ---- V29 UI Craft ---- */", "/* ---- Red-Team Lab")).toMatch(/\.v29c-rail\[data-phase="running"\] \.v29c-ecg-base \{[^}]*animation: v29cFlow/);
  });
  it("runs the state machine: start, one lit stage per distinct agent, then alive, drift or failed", () => {
    const c = core();
    expect(c.AGENTS).toEqual(["archaeologist", "architect", "exorcist", "necromancer"]);
    expect(c.LABELS).toEqual(["AST Parsed", "Object.is Fuzzing", "CVEs Exorcised", "Ed25519 Signed"]);
    let s = plain(c.ecgInitial());
    expect(plain(c.ecgSummary(s))).toEqual({ text: "STANDBY", meta: "" });
    s = plain(c.ecgReduce(s, { type: "agent", agent: "archaeologist" }));
    expect(s.lit).toBe(0);
    s = plain(c.ecgReduce(s, { type: "start", now: 1000 }));
    expect([s.phase, s.lit]).toEqual(["running", 0]);
    const lit: number[] = [];
    for (const agent of ["archaeologist", "archaeologist", "architect", "ignored", "necromancer", "exorcist"]) {
      s = plain(c.ecgReduce(s, { type: "agent", agent }));
      lit.push(s.lit);
    }
    expect(lit).toEqual([1, 1, 2, 2, 3, 4]);
    const alive = plain(c.ecgReduce(s, { type: "result", success: true, now: 2234, checks: 100 }));
    expect([alive.phase, alive.lit, alive.ms, alive.checks]).toEqual(["alive", 4, 1234, 100]);
    expect(plain(c.ecgSummary(alive))).toEqual({ text: "ALIVE \u00b7 0 Drift", meta: "1234 ms \u00b7 100 checks" });
    const drift = plain(c.ecgReduce(s, { type: "result", success: false, now: 1500, checks: null }));
    expect([drift.phase, plain(c.ecgSummary(drift)).text]).toEqual(["drift", "DRIFT DETECTED"]);
    const failed = plain(c.ecgReduce(s, { type: "end" }));
    expect([failed.phase, plain(c.ecgSummary(failed)).text]).toEqual(["failed", "RUN FAILED"]);
    expect(plain(c.ecgReduce(alive, { type: "end" })).phase).toBe("alive");
    expect(plain(c.ecgSummary(s)).text).toBe("RESURRECTING\u2026");
  });
  it("lights the stages live on lazarus:crew and settles into the emerald ALIVE pill", () => {
    const { doc, rail, text } = page();
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "x" } });
    expect(rail.getAttribute("data-phase")).toBe("running");
    expect(text("ecgStatus")).toBe("RESURRECTING\u2026");
    const steps: Array<[string, string, string]> = [["archaeologist", "archaeologist", "AST Parsed"], ["architect", "architect", "Object.is Fuzzing"], ["necromancer", "exorcist", "CVEs Exorcised"], ["exorcist", "necromancer", "Ed25519 Signed"]];
    for (const [agent, stage, label] of steps) {
      doc.dispatchEvent({ type: "lazarus:crew", detail: { agent, type: "x", message: "" } });
      expect(text("ecgLabel-" + stage)).toBe(label);
      expect(doc.getElementById("ecgStage-" + stage)?.getAttribute("data-state")).toBe("active");
    }
    expect(doc.getElementById("ecgStage-archaeologist")?.getAttribute("data-state")).toBe("done");
    doc.dispatchEvent({ type: "lazarus:crew", detail: { type: "mcp_trace" } });
    expect(rail.getAttribute("data-lit")).toBe("4");
    doc.dispatchEvent({ type: "lazarus:result", detail: { success: true, fuzzReport: { totalRuns: 100 } } });
    expect(rail.getAttribute("data-phase")).toBe("alive");
    expect(text("ecgStatus")).toBe("ALIVE \u00b7 0 Drift");
    expect(text("ecgMeta")).toMatch(/^\d+ ms \u00b7 100 checks$/);
    expect(doc.getElementById("ecgStage-archaeologist")?.getAttribute("data-state")).toBe("done");
    doc.dispatchEvent({ type: "lazarus:run-end" });
    expect(rail.getAttribute("data-phase")).toBe("alive");
  });
  it("shows crimson on a failed proof and amber when the run ends without a result, and resets on the next run", () => {
    const { doc, rail, text } = page();
    doc.dispatchEvent({ type: "lazarus:run-start", detail: {} });
    doc.dispatchEvent({ type: "lazarus:result", detail: { success: false } });
    expect([rail.getAttribute("data-phase"), text("ecgStatus")]).toEqual(["drift", "DRIFT DETECTED"]);
    doc.dispatchEvent({ type: "lazarus:run-start", detail: {} });
    expect([rail.getAttribute("data-lit"), text("ecgLabel-archaeologist")]).toEqual(["0", "standby"]);
    doc.dispatchEvent({ type: "lazarus:run-end" });
    expect([rail.getAttribute("data-phase"), text("ecgStatus")]).toEqual(["failed", "RUN FAILED"]);
  });
});

describe("Command palette (#cmdPaletteModal)", () => {
  it("ships a header keycap button and an accessible dark-glass dialog next to the other modals", () => {
    const hdr = between('<div class="tour-controls">', "</header>");
    expect(hdr).toContain('<button type="button" class="hdr-btn" id="cmdPaletteBtn" aria-haspopup="dialog" aria-controls="cmdPaletteModal" aria-expanded="false"');
    expect(hdr).toContain("<kbd>&#8984;K</kbd>");
    const m = between('<div class="v29-modal v29c-palette" id="cmdPaletteModal"', "</script>");
    expect(m).toContain('role="dialog" aria-modal="true" aria-labelledby="cmdPaletteTitle" hidden');
    expect(m).toContain('id="cmdPaletteInput"');
    expect(m).toContain('id="cmdPaletteClose"');
    expect(html).toContain('<div class="dna-scrim v29-scrim" id="cmdPaletteScrim" hidden></div>');
    expect(html).toContain('cmdpalette: "cmdPaletteModal" };');
    expect(html).toContain('window.LazarusDrawers.register("cmdpalette"');
  });
  it("filters fuzzily across the three groups and ranks contiguous matches first", () => {
    const c = core();
    expect(c.ACTIONS.map((a) => a.group).filter((g, i, all) => all.indexOf(g) === i)).toEqual(["Specimens", "Drawers & Modals", "Tabs"]);
    expect(c.ACTIONS.filter((a) => a.group === "Specimens").map((a) => a.label)).toEqual(["legacyFrankensteinEngine", "legacyRedosValidator", "legacyBufferPacket", "legacyUnsafeMerge", "stringHash32", "left-pad"]);
    expect(c.ACTIONS.filter((a) => a.group === "Drawers & Modals").map((a) => a.label)).toEqual(["Run Flagship Tour", "Open Benchmark Arena (6/6)", "Open SARIF Audit", "Open Kiro DNA", "Preview Scorecard (PNG/SVG)", "Toggle Visual Diff"]);
    expect(c.ACTIONS.filter((a) => a.group === "Tabs").map((a) => a.label)).toEqual(["Tab 1 \u00b7 Resurrect", "Tab 2 \u00b7 Dependency Graph", "Tab 3 \u00b7 Red-Team Sandbox"]);
    expect(c.filterActions(c.ACTIONS, "").length).toBe(15);
    expect(c.filterActions(c.ACTIONS, "frank")[0]?.id).toBe("spec:legacyFrankensteinEngine");
    expect(c.filterActions(c.ACTIONS, "bench")[0]?.id).toBe("act:arena");
    expect(c.filterActions(c.ACTIONS, "lpd")[0]?.id).toBe("spec:left-pad");
    expect(c.filterActions(c.ACTIONS, "sarif").map((a) => a.id)).toContain("act:sarif");
    expect(c.filterActions(c.ACTIONS, "zzzqq")).toEqual([]);
    expect(c.fuzzyScore("xyz", "abc")).toBe(-1);
    expect(c.fuzzyScore("tab", "Tab 1")).toBeGreaterThan(c.fuzzyScore("tb", "Tab 1"));
    expect(c.stepIndex(0, -1, 3)).toBe(2);
    expect(c.stepIndex(2, 1, 3)).toBe(0);
    expect(c.stepIndex(-1, 1, 3)).toBe(0);
    expect(c.stepIndex(-1, -1, 3)).toBe(2);
    expect(c.stepIndex(0, 1, 0)).toBe(-1);
  });
  it("opens with Ctrl+K and Cmd+K (preventing the browser default), toggles, and leaves other keys alone", () => {
    const { doc, modal, scrim, key } = page();
    const first = key("k", { ctrlKey: true });
    expect(first.prevented).toBe(true);
    expect([modal.hidden, scrim.hidden]).toEqual([false, false]);
    expect(key("k", { ctrlKey: true }).prevented).toBe(true);
    expect(modal.hidden).toBe(true);
    expect(key("k", { metaKey: true }).prevented).toBe(true);
    expect(modal.hidden).toBe(false);
    key("k", { metaKey: true });
    for (const mods of [{}, { ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }]) expect(key("k", mods).prevented).toBe(false);
    expect(key("j", { ctrlKey: true }).prevented).toBe(false);
    expect(modal.hidden).toBe(true);
    expect(doc.getElementById("cmdPaletteBtn")?.getAttribute("aria-expanded")).toBe("false");
  });
  it("renders grouped rows, filters live, moves with the arrows and runs the highlighted action on Enter", () => {
    const { doc, modal, input, list, typed, press, tabs, toasts } = page();
    doc.getElementById("cmdPaletteBtn")?.click();
    expect(modal.hidden).toBe(false);
    expect(list.children.filter((c) => c.className === "v29c-opt").length).toBe(15);
    expect(list.children.filter((c) => c.className === "v29c-group-title").map((c) => c.textContent)).toEqual(["Specimens", "Drawers & Modals", "Tabs"]);
    typed("tab");
    const rows = (): FakeElement[] => list.children.filter((c) => c.className === "v29c-opt");
    expect(rows().length).toBeGreaterThan(0);
    expect(rows()[0]?.getAttribute("aria-selected")).toBe("true");
    typed("dependency");
    expect(rows().map((r) => r.getAttribute("data-action"))).toEqual(["tab:2"]);
    typed("tab");
    const ids = rows().map((r) => r.getAttribute("data-action"));
    expect(ids).toContain("tab:1");
    press("ArrowDown");
    expect(rows()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe("cmdOpt-1");
    press("ArrowUp");
    press("ArrowUp");
    expect(rows()[rows().length - 1]?.getAttribute("aria-selected")).toBe("true");
    typed("dependency");
    press("Enter");
    expect(tabs.clicks).toEqual([2]);
    expect(modal.hidden).toBe(true);
    expect(toasts()).toEqual(["Tab 2 \u00b7 Dependency Graph"]);
  });
  it("runs a specimen by loading its preset, and explains a Scorecard preview before any run", () => {
    const { doc, typed, press, preset, toasts } = page();
    doc.getElementById("cmdPaletteBtn")?.click();
    typed("legacyBufferPacket");
    press("Enter");
    expect(preset.value).toBe("legacyBufferPacket");
    expect(preset.changes).toBe(1);
    doc.getElementById("cmdPaletteBtn")?.click();
    typed("stringHash32");
    press("Enter");
    expect(preset.value).toBe("es5-string-hash");
    doc.getElementById("cmdPaletteBtn")?.click();
    typed("scorecard");
    press("Enter");
    expect(toasts().pop()).toBe("Run a resurrection first, then preview the Scorecard");
  });
  it("dismisses on Escape through the shared drawer manager and returns focus", () => {
    const { doc, modal, scrim, manager, focused, field } = page();
    Object.assign(doc, { activeElement: field });
    doc.getElementById("cmdPaletteBtn")?.click();
    expect(manager.active()).toBe("cmdpalette");
    expect(focused()).toBe("cmdPaletteInput");
    expect(manager.escape()).toBe(true);
    expect([modal.hidden, scrim.hidden]).toEqual([true, true]);
    expect(focused()).toBe("field");
    expect(manager.active()).toBe(null);
  });
  it("dismisses from the scrim and the Close button, and opening another drawer closes it without moving focus", () => {
    const { doc, modal, manager, focused } = page();
    const btn = doc.getElementById("cmdPaletteBtn");
    btn?.click();
    doc.getElementById("cmdPaletteScrim")?.click();
    expect(modal.hidden).toBe(true);
    expect(focused()).toBe("cmdPaletteBtn");
    btn?.click();
    doc.getElementById("cmdPaletteClose")?.click();
    expect(modal.hidden).toBe(true);
    btn?.click();
    manager.opening("dna");
    expect(modal.hidden).toBe(true);
  });
});

describe("Forensic Deck filter (#forensicFilterBar)", () => {
  it("ships five pills with All Proofs pressed by default and wraps the proof sections without moving any ID", () => {
    const bar = between('<div class="v29c-filter" id="forensicFilterBar"', "</div>");
    const pills = [...bar.matchAll(/data-filter="(\w+)" aria-pressed="(true|false)">([^<]+)</g)].map((m) => [m[1], m[2], m[3]]);
    expect(pills).toEqual([["all", "true", "All Proofs"], ["security", "false", "Security &amp; CVEs"], ["parity", "false", "Parity &amp; Fuzz"], ["ai", "false", "AI vs Lazarus"], ["time", "false", "Time-Travel"]]);
    expect(html.indexOf('id="forensicFilterBar"')).toBeGreaterThan(html.indexOf('id="verifyDeck"'));
    expect(html.indexOf('id="forensicFilterBar"')).toBeLessThan(html.indexOf('<div class="deck-wide">'));
    const owner = (id: string): string => {
      const at = html.indexOf(`id="${id}"`);
      const open = html.lastIndexOf('data-fgroup="', at);
      return html.slice(open + 13, html.indexOf('"', open + 13));
    };
    expect(["proofStrip", "covChipRow", "mutCard"].map(owner)).toEqual(["parity", "parity", "parity"]);
    expect(html).toContain('id="probeCard" class="probe-card" data-fgroup="parity"');
    expect(["redosRow", "purityDetail"].map(owner)).toEqual(["security", "security"]);
    expect(html).toContain('id="certCard" aria-live="polite" data-fgroup="security"');
    expect(["causalStrip", "shrinkWaterfall", "healingMatrix", "trapCard"].map(owner)).toEqual(["ai", "ai", "ai", "ai"]);
    expect(["xrayBar", "legacyDiffBlock"].map(owner)).toEqual(["time", "time"]);
    for (const id of ["proofStrip", "covChipRow", "redosRow", "purityDetail", "causalStrip", "shrinkWaterfall", "xrayBar", "healingMatrix", "legacyDiffBlock", "trapCard", "certCard", "mutCard", "bundlePanel", "probeCard", "bundleOut", "pillParity"]) expect(html.split(`id="${id}"`).length - 1, id).toBe(1);
    expect(between("/* ---- V29 UI Craft ---- */", "/* ---- Red-Team Lab")).toMatch(/\.v29c-group \{ display: contents; \}/);
    expect(between("/* ---- V29 UI Craft ---- */", "/* ---- Red-Team Lab")).toMatch(/\[data-fgroup\]\[hidden\] \{ display: none !important; \}/);
  });
  it("filters by category with hidden, keeps All Proofs one click away and resets on the next resurrection", () => {
    const { doc, groups, pills } = page();
    const state = (): string => groups.map((g) => (g.hidden ? "-" : "+")).join("");
    expect(state()).toBe("++++");
    expect(pills.map((p) => p.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false"]);
    pills[1]?.click();
    expect(state()).toBe("-+--");
    expect(pills.map((p) => p.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false", "false"]);
    pills[2]?.click();
    expect(state()).toBe("+---");
    pills[3]?.click();
    expect(state()).toBe("--+-");
    pills[4]?.click();
    expect(state()).toBe("---+");
    pills[0]?.click();
    expect(state()).toBe("++++");
    pills[1]?.click();
    doc.dispatchEvent({ type: "lazarus:run-start", detail: {} });
    expect(state()).toBe("++++");
    expect(doc.getElementById("forensicFilterBar")?.getAttribute("data-active")).toBe("all");
  });
});

describe("Toasts (#toastStack)", () => {
  it("ships a bottom-left dark-glass live region that never takes the pointer", () => {
    expect(html).toContain('<div id="toastStack" role="status" aria-live="polite"></div>');
    const css = between("/* ---- V29 UI Craft ---- */", "/* ---- Red-Team Lab");
    expect(css).toMatch(/#toastStack \{ position: fixed; left: 16px; bottom: 16px;[^}]*pointer-events: none;/);
    expect(css).toMatch(/\.v29c-toast \{ pointer-events: none;[^}]*backdrop-filter: blur\(12px\)/);
  });
  it("shows an emerald or violet toast for every key action, once per click", () => {
    const { doc, toasts, stack } = page();
    const expected: Array<[string, string, string]> = [
      ["copyBundleBtn", "Code copied to the clipboard", "emerald"],
      ["copyPrSummaryBtn", "GitHub PR summary copied", "violet"],
      ["copyBadgeBtn", "Badge SVG copied", "emerald"],
      ["copyProofLinkBtn", "#proof= permalink copied", "emerald"],
      ["gateCopyQuick", "lazarus-gate.yml copied", "violet"],
      ["scorecardMdBtn", "Markdown badge copied", "emerald"],
      ["scorecardSvgBtn", "Scorecard SVG downloaded", "violet"],
      ["scorecardPngBtn", "Scorecard PNG (1200\u00d7630) download started", "emerald"],
    ];
    for (const [id, message, tone] of expected) {
      doc.getElementById(id)?.click();
      const last = stack.children[stack.children.length - 1];
      expect([id, last?.textContent, last?.getAttribute("data-tone")]).toEqual([id, message, tone]);
    }
    expect(stack.children.length).toBe(4);
    expect(toasts().length).toBe(4);
  });
  it("dismisses itself after its time and caps the stack at four", async () => {
    const { win, stack } = page();
    const craft = win["LazarusCraft"] as { toast: (m: string, t: string, ttl: number) => FakeElement };
    const t = craft.toast("short", "emerald", 5);
    expect(stack.children).toContain(t);
    await new Promise((r) => setTimeout(r, 300));
    expect(t.getAttribute("data-out")).toBe("true");
    expect(stack.children).not.toContain(t);
    for (let i = 0; i < 6; i++) craft.toast("n" + i, "violet", 5000);
    expect(stack.children.map((c) => c.textContent)).toEqual(["n2", "n3", "n4", "n5"]);
  });
});

describe("Kiro Crew card (#kiroCrewCard)", () => {
  const card = (): string => between('<section id="kiroCrewCard"', "</section>");
  it("lists 304 tests and the exact combined tally with the live dashboard link", () => {
    const badge = /id="badgeTests">(\d+) Verified Tests</.exec(html);
    expect(badge).not.toBeNull();
    expect(card()).toContain("<li>304 tests</li>");
    expect(card()).toContain(`<li>${(Number(badge?.[1]) + 304).toLocaleString("en-US")} combined verified tests</li>`);
    expect(card()).toContain('<a class="v29c-launch" id="kiroCrewLaunch" href="https://lazarus-kiro-crew.onrender.com" target="_blank" rel="noopener noreferrer">Launch Live Crew Dashboard &#8599;</a>');
    expect(card()).not.toContain("276 tests");
  });
});

interface Page {
  doc: FakeDocument;
  win: Record<string, unknown>;
  rail: FakeElement;
  modal: FakeElement;
  scrim: FakeElement;
  input: FakeElement;
  list: FakeElement;
  stack: FakeElement;
  field: FakeElement;
  groups: FakeElement[];
  pills: FakeElement[];
  preset: FakeElement & { changes: number };
  tabs: { clicks: number[] };
  manager: { active: () => string | null; escape: () => boolean; opening: (n: string) => void };
  text: (id: string) => string;
  typed: (value: string) => void;
  press: (key: string) => void;
  key: (k: string, mods: Record<string, boolean>) => { prevented: boolean };
  focused: () => string;
  toasts: () => string[];
}
/** The shipped lz-v29-craft script running against a fake page that holds only the elements it reads. */
function page(): Page {
  const doc = new FakeDocument();
  const focus: string[] = [];
  const el = (id: string, tag = "div"): FakeElement => {
    const e = doc.element(tag, id);
    Object.assign(e, { focus: () => { focus.push(id); } });
    return e;
  };
  const rail = el("neuralEcgRail");
  rail.setAttribute("data-phase", "idle");
  for (const id of ["ecgStatus", "ecgMeta"]) el(id);
  for (const a of ["archaeologist", "architect", "exorcist", "necromancer"]) { el("ecgStage-" + a); el("ecgLabel-" + a); }
  const modal = el("cmdPaletteModal");
  modal.hidden = true;
  const scrim = el("cmdPaletteScrim");
  scrim.hidden = true;
  for (const id of ["cmdPaletteBtn", "cmdPaletteClose", "cmdPaletteInput", "cmdPaletteList", "toastStack", "forensicFilterBar"]) el(id);
  const input = doc.getElementById("cmdPaletteInput") as FakeElement;
  const list = doc.getElementById("cmdPaletteList") as FakeElement;
  const stack = doc.getElementById("toastStack") as FakeElement;
  doc.getElementById("cmdPaletteBtn")?.setAttribute("aria-expanded", "false");
  const field = el("field", "input");
  for (const id of ["copyBundleBtn", "copyPrSummaryBtn", "copyBadgeBtn", "copyLinkBtn", "copyProofLinkBtn", "gateCopyBtn", "gateCopyQuick", "scorecardMdBtn", "scorecardSvgBtn", "scorecardPngBtn", "kiroCrewCopy"]) el(id, "button");
  const pills = ["all", "security", "parity", "ai", "time"].map((f) => {
    const b = new FakeElement("button");
    b.setAttribute("data-filter", f);
    b.setAttribute("aria-pressed", f === "all" ? "true" : "false");
    return b;
  });
  const groups = ["parity", "security", "ai", "time"].map((g) => {
    const d = new FakeElement("div");
    d.setAttribute("data-fgroup", g);
    return d;
  });
  doc.selectors.set("#forensicFilterBar [data-filter]", pills);
  doc.selectors.set("[data-fgroup]", groups);
  const tabs: { clicks: number[] } = { clicks: [] };
  const tabEls = [1, 2, 3].map((n) => {
    const t = new FakeElement("button");
    t.addEventListener("click", () => { tabs.clicks.push(n); });
    return t;
  });
  doc.selectors.set("[data-studio-tab]", tabEls);
  const tab1 = el("tab-single", "button");
  tab1.setAttribute("aria-selected", "true");
  const preset = Object.assign(el("presetSelect", "select"), { changes: 0 });
  preset.addEventListener("change", () => { preset.changes++; });
  const known = new Set(["legacyBufferPacket", "es5-string-hash"]);
  let current = "";
  Object.defineProperty(preset, "value", { get: () => current, set: (v: string) => { current = known.has(v) ? v : ""; } });
  el("legacyCode", "textarea");
  // The real drawer manager from the page, so Escape and "one drawer at a time" are the shipped behaviour.
  const makeDrawers = runInlineScript(`${region("lz-drawers")}; lzMakeDrawers`, {}) as (env: unknown) => Page["manager"] & { register: (n: string, api: unknown) => void };
  const manager = makeDrawers({ expanded: () => [], focusables: () => [], active: () => null });
  const win: Record<string, unknown> = { LazarusDrawers: manager };
  runInlineScript(region("lz-v29-craft"), { document: doc, window: win });
  return {
    doc, win, rail, modal, scrim, input, list, stack, field, groups, pills, preset, tabs, manager,
    text: (id) => doc.getElementById(id)?.textContent ?? "",
    typed: (value) => { input.value = value; input.dispatchEvent({ type: "input" }); },
    press: (k) => { input.dispatchEvent({ type: "keydown", key: k }); },
    key: (k, mods) => {
      const e = { type: "keydown", key: k, prevented: false, preventDefault: (): void => { e.prevented = true; }, ...mods };
      doc.dispatchEvent(e);
      return { prevented: e.prevented };
    },
    focused: () => focus[focus.length - 1] ?? "",
    toasts: () => stack.children.map((c) => c.textContent),
  };
}
