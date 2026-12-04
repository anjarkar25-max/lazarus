import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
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
const CREW_URL = "https://github.com/anjarkar25-max/lazarus-kiro-crew";

interface Badge { name: string; parity: { exact: boolean | null; runs: number | null }; branches: { hit: number; total: number } | null; strict: { anyCount: number | null; tscErrors: number | null }; security: boolean | null; signature: { verified: boolean } | null }
interface V29 { openScorecard: (svg: string, input: unknown) => void; closeScorecard: (restore?: boolean) => void; markdownBadge: (input: Partial<Badge>) => string }

describe("V29 constraints on the page", () => {
  it("syncs the badges, keeps 3 tabs and the bundle count, and adds no network call or external URL in lz-v29", () => {
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_COUNT).toBe(42);
    expect(html).toMatch(/<span class="proof-badge" id="badgeTests">[\d,]+ Verified Tests<\/span>/);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(region("lz-v20")).not.toContain("fetch(");
    expect(region("lz-v29")).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|https?:\/\//);
    expect(html).toContain("Files in the bundle (");
    expect(html).not.toMatch(/(?:src|href)="https?:\/\/(?!github\.com\/anjarkar25-max\/lazarus-kiro-crew"|lazarus-kiro-crew\.onrender\.com")/);
  });

  it("keeps all three Tab 3 Red-Team locks byte-identical and puts V29 CSS in its own section before the Red-Team block", () => {
    const c = html.indexOf("/* ---- Red-Team Lab");
    const a = html.indexOf('<div class="studio-pane" id="pane-redteam"');
    const tab3 = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs"));
    expect(sha(html.slice(c, html.indexOf("\n/* ----", c + 5)))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(html.slice(a, html.indexOf('<div class="dna-scrim"', a)))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(sha(tab3 ?? "")).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html.indexOf("/* ---- V29:")).toBeGreaterThan(html.indexOf("/* ---- V28:"));
    expect(html.indexOf("/* ---- V29:")).toBeLessThan(c);
    expect(between("/* ---- Red-Team Lab", "\n/* ----")).not.toMatch(/v29|judgeLaunchpad|scorecardModal|kiroCrewCard/i);
    expect(html.slice(a, html.indexOf('<div class="dna-scrim"', a))).not.toMatch(/v29|judgeLaunchpad|scorecardModal|kiroCrewCard/i);
    expect(between("/* ---- V29:", "/* ---- Red-Team Lab")).not.toMatch(/url\(|@import/);
  });
});

describe("V29 R1: the Delta Strip and the output switcher never clip", () => {
  const css = (): string => between("/* ---- V29:", "/* ---- Red-Team Lab");
  it("wraps the Delta Strip with compact items and keeps the Scorecard button on the right", () => {
    expect(css()).toMatch(/body \.v27-delta \{ flex-wrap: wrap; gap: 6px 10px; align-items: center; overflow: visible;/);
    expect(css()).toMatch(/body \.v27-delta \.v28-score-btn \{ margin-left: auto;/);
  });
  it("puts four compact nowrap labels in the switcher without touching roles, targets or order", () => {
    const group = between('<div class="target-switch" id="targetSwitch"', '<pre id="modernOut">');
    const labels = [...group.matchAll(/role="radio" aria-checked="(true|false)" tabindex="(-?\d)" data-(?:target|view)="(\w+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2], m[3], m[4]]);
    expect(labels).toEqual([["true", "0", "ts", "Strict TS"], ["false", "-1", "mjs", "JSDoc .mjs"], ["false", "-1", "cts", "CJS .cts"], ["false", "-1", "diff", "Visual Diff"]]);
    expect(css()).toMatch(/body \.target-switch button \{ white-space: nowrap;/);
  });
});

describe("V29 R3: the Judge Launchpad", () => {
  it("sits in the Tab 1 output panel before the spec box and #modernOut, with the three steps and inline SVGs", () => {
    const pad = between('<div id="judgeLaunchpad"', "</ol>");
    expect(html.indexOf('id="judgeLaunchpad"')).toBeGreaterThan(html.indexOf("Synthesized Spec &amp; Modern Output"));
    expect(html.indexOf('id="judgeLaunchpad"')).toBeLessThan(html.indexOf('<pre id="modernOut">'));
    expect(pad).toContain("1. Pick Legacy JS / CVE / npm Classic");
    expect(pad).toContain("2. 4-Agent Kiro Crew + Object.is Fuzzer");
    expect(pad).toContain("3. Verified Strict TS + Ed25519 + SARIF");
    expect((pad.match(/<svg /g) ?? []).length).toBe(3);
    expect(html).toContain('<pre id="modernOut">// Modernized code will appear here after parity verification</pre>');
    expect(html).toContain('id="launchpadDemoBtn">&#9654; Run 30-Sec Flagship Demo</button>');
    expect(html).toContain('id="launchpadArenaBtn">Open Benchmark Arena (6/6)</button>');
  });

  function setup(): { doc: FakeDocument; pad: FakeElement; clicks: string[] } {
    const doc = new FakeDocument();
    const clicks: string[] = [];
    const pad = doc.element("div", "judgeLaunchpad");
    for (const [id, target] of [["launchpadDemoBtn", "tourBtn"], ["launchpadArenaBtn", "arenaBtn"]] as const) {
      doc.element("button", id);
      const real = doc.element("button", target);
      real.addEventListener("click", () => { clicks.push(target); });
    }
    runInlineScript(region("lz-v29"), { document: doc, window: {}, navigator: {} });
    return { doc, pad, clicks };
  }
  it("triggers #tourBtn and #arenaBtn from its buttons", () => {
    const { doc, clicks } = setup();
    doc.getElementById("launchpadDemoBtn")?.click();
    doc.getElementById("launchpadArenaBtn")?.click();
    expect(clicks).toEqual(["tourBtn", "arenaBtn"]);
  });
  it("hides on run start and stays hidden after the result", () => {
    const { doc, pad } = setup();
    expect(pad.hidden).toBe(false);
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "x" } });
    expect(pad.hidden).toBe(true);
    doc.dispatchEvent({ type: "lazarus:result", detail: { success: true } });
    expect(pad.hidden).toBe(true);
  });
});

describe("V29 R2: the Scorecard preview modal", () => {
  it("ships an accessible dark-glass dialog with the three actions and the closing controls", () => {
    const m = between('<div class="v29-modal" id="scorecardModal"', "</script>");
    expect(m).toContain('role="dialog" aria-modal="true" aria-labelledby="scorecardTitle" hidden');
    expect(m).toContain('id="scorecardClose"');
    expect(m).toContain('id="scorecardPreview"');
    expect(m).toContain(">Download SVG</button>");
    expect(m).toContain(">Download PNG (1200&times;630)</button>");
    expect(m).toContain(">Copy Markdown Badge</button>");
    expect(html).toContain('<div class="dna-scrim v29-scrim" id="scorecardScrim" hidden></div>');
    expect(between("/* ---- V29:", "/* ---- Red-Team Lab")).toMatch(/\.v29-modal \{[^}]*backdrop-filter: blur\(16px\)/);
    expect(html).toContain('arena: "arenaDrawer", scorecard: "scorecardModal", cmdpalette: "cmdPaletteModal" };');
  });
  it("rasterizes with an Image and a 1200x630 canvas through canvas.toBlob as image/png", () => {
    const s = region("lz-v29");
    expect(s).toContain("new Image()");
    expect(s).toContain("canvas.width = PNG_W; canvas.height = PNG_H;");
    expect(s).toContain("var PNG_W = 1200, PNG_H = 630;");
    expect(s).toContain('canvas.toBlob(function (blob)');
    expect(s).toContain('"image/png"');
    expect(s).toContain('"-scorecard"');
  });

  const modernCode = "export const a: number = 1;";
  function setup(withV29: boolean): { doc: FakeDocument; btn: FakeElement | undefined; opened: Array<{ svg: string; name: unknown }>; downloads: string[]; win: Record<string, unknown> } {
    const doc = new FakeDocument();
    const opened: Array<{ svg: string; name: unknown }> = [];
    const downloads: string[] = [];
    const strip = doc.element("div", "resurrectionDeltaStrip");
    strip.hidden = false;
    for (const id of ["targetSwitch", "visualDiffOut", "modernOut", "targetOut", "targetNote", "legacyCode"]) doc.element(id === "targetSwitch" ? "div" : "pre", id);
    const group = doc.getElementById("targetSwitch") as FakeElement;
    Object.assign(group, { querySelector: () => null });
    const created = doc.createElement.bind(doc);
    doc.createElement = (tag: string): FakeElement => {
      const el = created(tag);
      if (tag === "a") el.click = (): void => { downloads.push((el as unknown as { download: string }).download); };
      return el;
    };
    const win: Record<string, unknown> = withV29 ? { LazarusV29: { openScorecard: (svg: string, input: { name: unknown }) => { opened.push({ svg, name: input.name }); } } } : {};
    const extra = { document: doc, window: win, MutationObserver: undefined, Blob: class { constructor(readonly parts: string[]) {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined } };
    runInlineScript(region("lz-v28"), extra);
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "var a = 1;" } });
    doc.dispatchEvent({ type: "lazarus:result", detail: { success: true, name: "stringHash32", modernCode, certificate: { modernized: [], rolledBack: [], parity: { mode: "exact Object.is (tagged)", runs: 100 }, signature: { keyId: "k", signatureB64: "AAAA" } } } });
    return { doc, btn: strip.children.find((c) => c.id === "downloadScorecardBtn"), opened, downloads, win };
  }
  it("opens the preview with the live SVG instead of downloading when lz-v29 is present", async () => {
    const { btn, opened, downloads } = setup(true);
    expect(btn?.textContent).toBe("Scorecard");
    expect(btn?.getAttribute("aria-label")).toBe("Preview Scorecard");
    btn?.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(downloads).toEqual([]);
    expect(opened.length).toBe(1);
    expect(opened[0]?.name).toBe("stringHash32");
    expect(opened[0]?.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"')).toBe(true);
  });
  it("keeps the V28 direct SVG download as the fallback", async () => {
    const { btn, opened, downloads } = setup(false);
    btn?.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(opened).toEqual([]);
    expect(downloads).toEqual(["lazarus-stringhash32-scorecard.svg"]);
  });

  function modal(): { doc: FakeDocument; v29: V29; els: Record<string, FakeElement>; copied: string[]; drawers: string[] } {
    const doc = new FakeDocument();
    const els: Record<string, FakeElement> = {};
    for (const id of ["scorecardModal", "scorecardScrim", "scorecardClose", "scorecardPreview", "scorecardStatus", "scorecardSvgBtn", "scorecardPngBtn", "scorecardMdBtn", "downloadScorecardBtn"]) els[id] = doc.element("div", id);
    (els["scorecardModal"] as FakeElement).hidden = true;
    (els["scorecardScrim"] as FakeElement).hidden = true;
    const focus: string[] = [];
    for (const id of ["scorecardClose", "downloadScorecardBtn"]) Object.assign(els[id] as FakeElement, { focus: () => { focus.push(id); } });
    const copied: string[] = [];
    const drawers: string[] = [];
    const registered: Array<{ name: string; api: { isOpen: () => boolean; close: (r?: boolean) => void } }> = [];
    const win: Record<string, unknown> = { LazarusDrawers: { opening: (n: string) => { drawers.push("opening:" + n); }, register: (name: string, api: { isOpen: () => boolean; close: (r?: boolean) => void }) => { registered.push({ name, api }); drawers.push("register:" + name); } } };
    runInlineScript(region("lz-v29"), { document: doc, window: win, navigator: { clipboard: { writeText: (t: string) => { copied.push(t); return Promise.resolve(); } } } });
    drawers.push(...focus);
    Object.assign(win, { __registered: registered, __focus: focus });
    return { doc, v29: win["LazarusV29"] as V29, els, copied, drawers };
  }
  it("registers with the drawer manager, opens, and closes from Close and the scrim with focus returning to the button", () => {
    const { v29, els, drawers } = modal();
    expect(drawers).toContain("register:scorecard");
    v29.openScorecard("<svg/>", { name: "x" });
    expect(drawers).toContain("opening:scorecard");
    expect((els["scorecardModal"] as FakeElement).hidden).toBe(false);
    expect((els["scorecardScrim"] as FakeElement).hidden).toBe(false);
    expect(els["downloadScorecardBtn"]?.getAttribute("aria-expanded")).toBe("true");
    els["scorecardClose"]?.click();
    expect((els["scorecardModal"] as FakeElement).hidden).toBe(true);
    expect(els["downloadScorecardBtn"]?.getAttribute("aria-expanded")).toBe("false");
    v29.openScorecard("<svg/>", { name: "x" });
    els["scorecardScrim"]?.click();
    expect((els["scorecardModal"] as FakeElement).hidden).toBe(true);
    expect((els["scorecardScrim"] as FakeElement).hidden).toBe(true);
  });
  it("copies a plain-text Markdown badge with live feedback", async () => {
    const { v29, els, copied } = modal();
    v29.openScorecard("<svg/>", { name: "stringHash32", parity: { exact: true, runs: 100 }, branches: { hit: 4, total: 5 }, strict: { anyCount: 0, tscErrors: 0 }, security: true, signature: { verified: true } });
    els["scorecardMdBtn"]?.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(copied.length).toBe(1);
    expect(els["scorecardMdBtn"]?.textContent).toBe("Copied");
    expect(copied[0]).toBe("> **Lazarus Resurrection Proof** \u00b7 `stringHash32`\n> ES5 CJS \u2192 Strict TS \u00b7 100 exact Object.is fuzz runs \u00b7 4/5 branches \u00b7 tsc --strict 0 errors \u00b7 0 any \u00b7 pure, no leaks \u00b7 Ed25519 verified\n> Verified in the browser, nothing leaves the page.");
  });
  it("builds a badge only from known values and strips backticks and newlines from the name", () => {
    const { v29 } = modal();
    expect(v29.markdownBadge({})).toBe("> **Lazarus Resurrection Proof** \u00b7 `specimen`\n> ES5 CJS \u2192 Strict TS\n> Verified in the browser, nothing leaves the page.");
    expect(v29.markdownBadge({ name: "a`b\nc" })).toContain("`a b c`");
    expect(v29.markdownBadge({ signature: { verified: false } })).toContain("Ed25519 signed");
    expect(v29.markdownBadge({})).not.toMatch(/https?:\/\//);
  });
});

describe("V29 R4: the Companion Kiro Crew card", () => {
  const card = (): string => between('<section id="kiroCrewCard"', "</section>");
  it("renders right after #kiroDnaArchSvg with the verified specs and a safe link", () => {
    const i = html.indexOf('<section id="kiroCrewCard"');
    expect(html.slice(html.indexOf("</svg>", html.indexOf('id="kiroDnaArchSvg"')), i)).toMatch(/^<\/svg>\s*$/);
    expect(card()).toContain(`<a class="v29-repo" href="${CREW_URL}" target="_blank" rel="noopener noreferrer">`);
    for (const t of ["304 tests", "10 specimens", "Fail-closed PreToolUse Hook (LAZ001&ndash;LAZ013)", "Cross-Session Crew Memory", "Signed Audit Ledger", `${(Number(/id="badgeTests">(\d+) Verified Tests</.exec(html)?.[1]) + 304).toLocaleString("en-US")} combined verified tests`]) expect(card()).toContain(`<li>${t}</li>`);
    expect(card()).toContain(`<code id="kiroCrewInstall">kirocrew app install ${CREW_URL}.git --ref main</code>`);
    expect(card()).toContain('id="kiroCrewCopy"');
    expect(card()).not.toMatch(/<img|<script|<link/);
  });
  it("copies the install command with feedback", async () => {
    const doc = new FakeDocument();
    const cmd = doc.element("code", "kiroCrewInstall");
    cmd.textContent = `kirocrew app install ${CREW_URL}.git --ref main`;
    const btn = doc.element("button", "kiroCrewCopy");
    btn.textContent = "Copy";
    const copied: string[] = [];
    runInlineScript(region("lz-v29"), { document: doc, window: {}, navigator: { clipboard: { writeText: (t: string) => { copied.push(t); return Promise.resolve(); } } } });
    btn.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(copied).toEqual([`kirocrew app install ${CREW_URL}.git --ref main`]);
    expect(btn.textContent).toBe("Copied");
  });
});
