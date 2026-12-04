import { createHash } from "node:crypto";
import * as fs from "node:fs";
import type { AddressInfo } from "node:net";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runInlineScript } from "./fake-dom.js";
import { createWebServer } from "../server.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";
// Impact & Off-Script Polish (recorded in the v29-first-impression-polish spec): crew link, drag-and-drop, diagnostic shield, CLI SVG.
const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
const readme = fs.readFileSync(nodePath.join(root, "README.md"), "utf8");
const cliSvg = fs.readFileSync(nodePath.join(root, "docs", "cli-demo.svg"), "utf8");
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
interface FileVerdict { ok: boolean; reason?: string }
interface Core {
  MAX_CHARS: number;
  modernSignals: (t: string) => string[];
  classifyInput: (t: unknown) => string;
  auditHints: (t: string) => Array<{ id: string; label: string }>;
  parseLocation: (m: unknown) => { message: string; line: number | null; column: number | null };
  syntaxOk: (t: string) => boolean;
  checkFile: (name: string, text: unknown, meta?: { size?: number; type?: string }) => FileVerdict;
}
const core = (): Core => runInlineScript(`${region("lz-impact-core")}\nlzMakeImpactCore();`, {}) as Core;
const CREW = "https://lazarus-kiro-crew.onrender.com";
describe("Impact Polish constraints on the page", () => {
  it("keeps 40 specs, 3 tabs, the bundle count and no new URL, fetch in lz-v20 or Spec 41", () => {
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_COUNT).toBe(44);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(region("lz-v20")).not.toContain("fetch(");
    expect(html).toContain("Files in the bundle (");
    expect(html).toContain('<pre id="modernOut">// Modernized code will appear here after parity verification</pre>');
    const hrefs = Array.from(html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)).map((m) => m[1]);
    for (const h of hrefs) expect(["https://github.com/anjarkar25-max/lazarus-kiro-crew", CREW]).toContain(h);
    expect(region("lz-v29-impact")).not.toMatch(/XMLHttpRequest|WebSocket|https?:\/\//);
    expect(fs.readdirSync(nodePath.join(root, ".kiro", "specs")).some((d) => /^v29-impact/.test(d))).toBe(false);
  });
  it("keeps the three Tab 3 locks byte-identical, no new redteam line, and CSS in its own section", () => {
    const c = html.indexOf("/* ---- Red-Team Lab");
    const a = html.indexOf('<div class="studio-pane" id="pane-redteam"');
    const tab3 = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs"));
    expect(sha(html.slice(c, html.indexOf("\n/* ----", c + 5)))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(html.slice(a, html.indexOf('<div class="dna-scrim"', a)))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(sha(tab3 ?? "")).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html.split("\n").filter((l) => /redteam/i.test(l)).length).toBe(10);
    const own = html.indexOf("/* ---- V29 Impact Polish ---- */");
    expect(own).toBeGreaterThan(html.indexOf("/* ---- V29 UI Craft ---- */"));
    expect(own).toBeLessThan(c);
    expect(between("/* ---- V29 Impact Polish ---- */", "/* ---- Red-Team Lab")).not.toMatch(/url\(|@import|https?:|redteam/i);
  });
});
describe("Kiro Crew card live link", () => {
  const card = (): string => between('<section id="kiroCrewCard"', "</section>");
  it("links to the Render dashboard and the GitHub repo with the exact combined tally", () => {
    const badge = /id="badgeTests">(\d+) Verified Tests</.exec(html);
    expect(badge).not.toBeNull();
    expect(card()).toContain(`<a class="v29c-launch" id="kiroCrewLaunch" href="${CREW}" target="_blank" rel="noopener noreferrer">Launch Live Crew Dashboard &#8599;</a>`);
    expect(card()).toContain('href="https://github.com/anjarkar25-max/lazarus-kiro-crew"');
    expect(card()).toContain("<li>385 tests</li>");
    expect(card()).toContain(`<li>${(Number(badge?.[1]) + 385).toLocaleString("en-US")} combined verified tests</li>`);
    expect(card()).not.toContain("PASTE_CREW_RENDER_URL");
  });
});
describe("Legacy drop zone (#legacyIn)", () => {
  it("has the overlay, the Load .js picker and the file input inside the Legacy pane", () => {
    const zone = between('<div id="legacyIn">', '<div class="paste-pill"');
    expect(zone).toContain('id="legacyCode"');
    expect(zone).toContain('id="legacyLoadBtn"');
    expect(zone).toContain('accept=".js,.cjs,.mjs,text/javascript"');
    expect(html).toContain('<div id="legacyDropOverlay" aria-hidden="true" hidden>');
    expect(html).toContain("Drop legacy .js / .cjs file to resurrect");
    const script = region("lz-v29-impact");
    for (const t of ["dragenter", "dragover", "dragleave", "drop"]) expect(script).toContain(`"${t}"`);
    expect(script).toContain('"Loaded " + name');
    expect(script).toContain("modName.value");
  });
  it("accepts small text .js, .cjs and .mjs files and rejects binary, oversized, empty and wrong types", () => {
    const c = core();
    for (const n of ["a.js", "b.CJS", "c.mjs"]) expect(c.checkFile(n, "var a = 1;", { size: 10, type: "text/javascript" }).ok).toBe(true);
    expect(c.checkFile("a.cjs", "x", { size: 1, type: "" }).ok).toBe(true);
    expect(c.checkFile("a.ts", "var a;").ok).toBe(false);
    expect(c.checkFile("a.js", "a\u0000b").reason).toMatch(/binary/);
    expect(c.checkFile("a.js", "x".repeat(64001)).reason).toMatch(/64 KB/);
    expect(c.checkFile("a.js", "x", { size: 400000 }).reason).toMatch(/64 KB/);
    expect(c.checkFile("a.js", "   ").reason).toMatch(/empty/);
    expect(c.checkFile("a.js", "x", { type: "application/octet-stream" }).reason).toMatch(/not plain text/);
    expect(c.checkFile("a.js", undefined).ok).toBe(false);
  });
});
describe("Off-script diagnostic shield (#offscriptDiagCard)", () => {
  it("is hidden by default, announced politely, sits above the output panel body, and offers the demo", () => {
    expect(html).toContain('<div id="offscriptDiagCard" role="status" aria-live="polite" data-tone="calm" hidden>');
    expect(html.indexOf('id="offscriptDiagCard"')).toBeLessThan(html.indexOf('<div id="judgeLaunchpad"'));
    expect(html.indexOf('id="resurrectionDeltaStrip"')).toBeLessThan(html.indexOf('id="offscriptDiagCard"'));
    expect(html).toContain('id="offscriptDemoBtn">Run 30-Sec Flagship Demo</button>');
    const script = region("lz-v29-impact");
    expect(script).toContain('runBtn.addEventListener("click"');
    expect(script).toContain("stopImmediatePropagation");
    expect(script).toContain('"lazarus:run-start"');
    expect(script).not.toMatch(/\.stack|innerHTML/);
  });
  it("classifies empty, whitespace-only and oversized input before any request", () => {
    const c = core();
    expect(c.classifyInput("")).toBe("empty");
    expect(c.classifyInput("  \n\t ")).toBe("empty");
    expect(c.classifyInput(undefined)).toBe("empty");
    expect(c.classifyInput("a".repeat(64000))).toBe("code");
    expect(c.classifyInput("a".repeat(64001))).toBe("oversize");
    expect(c.classifyInput("var half = (n / 2) | 0; half;")).toBe("code");
  });
  it("recognizes modern TypeScript / ESM and ignores signals in comments", () => {
    const c = core();
    expect(plain(c.modernSignals("interface Point { x: number }"))).toContain("interface");
    expect(c.classifyInput("function f(n: number) { return n; }")).toBe("modern");
    expect(c.classifyInput("export const total = 1;")).toBe("modern");
    expect(c.classifyInput("type Id = string;")).toBe("modern");
    expect(c.classifyInput("// export const x: number\nvar a = 1;")).toBe("code");
    expect(c.classifyInput("/* interface A { } */ var a = { b: 1 };")).toBe("code");
  });
  it("lists the audit checks that still apply", () => {
    const hints = core().auditHints("export const a = new Buffer(4); eval(x); o.__proto__ = 1; var r = /(a+)+$/;");
    expect(plain(hints).map((h) => h.id)).toEqual(["LAZ011", "LAZ012", "LAZ009", "LAZ013"]);
    expect(core().auditHints("export const a = 1;")).toEqual([]);
  });
  it("turns an acorn message into a line and column hint", () => {
    const c = core();
    expect(plain(c.parseLocation("Unexpected token (3:4)"))).toEqual({ message: "Unexpected token", line: 3, column: 5 });
    expect(plain(c.parseLocation("weird"))).toEqual({ message: "weird", line: null, column: null });
    expect(plain(c.parseLocation(undefined))).toEqual({ message: "Unexpected syntax", line: null, column: null });
    expect(c.syntaxOk("var a = 1;")).toBe(true);
    expect(c.syntaxOk("function (")).toBe(false);
  });
  describe("with /api/scan (the syntax-error path)", () => {
    const server = createWebServer();
    let baseUrl = "";
    beforeAll(async () => {
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
          resolve();
        });
      });
    });
    afterAll(async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    });
    const scan = async (legacyCode: string): Promise<{ status: number; body: { parsed?: boolean; parseError?: string } }> => {
      const res = await fetch(`${baseUrl}/api/scan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ legacyCode }) });
      return { status: res.status, body: (await res.json()) as { parsed?: boolean; parseError?: string } };
    };
    it("reports a parse message with line and column that the card can render", async () => {
      const r = await scan("var a = 1;\nfunction broken( {\n");
      expect(r.status).toBe(200);
      expect(r.body.parsed).toBe(false);
      const loc = core().parseLocation(r.body.parseError);
      expect(loc.line).toBe(2);
      expect(loc.column).toBeGreaterThan(0);
      expect(loc.message.length).toBeGreaterThan(0);
    });
    it("fails to parse TypeScript, which the card reports as already modern, and parses ESM", async () => {
      expect((await scan("interface P { x: number }")).body.parsed).toBe(false);
      expect((await scan("export const total = 1;")).body.parsed).toBe(true);
    });
    it("refuses an oversized payload with a clean 400 instead of a stack trace", async () => {
      const r = await scan("a".repeat(64001));
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).not.toMatch(/\bat\s+\S+\s+\(/);
    });
  });
});
describe("docs/cli-demo.svg", () => {
  it("is a 960x420 dark animated terminal with no script and no external URL", () => {
    expect(cliSvg.startsWith("<?xml")).toBe(true);
    expect(cliSvg).toMatch(/<svg [^>]*width="960" height="420"/);
    expect(cliSvg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(cliSvg).not.toMatch(/<script|<image|<foreignObject|@import|url\(\s*["']?https?:/);
    const urls = cliSvg.match(/https?:\/\/[^"'\s)<]+/g) ?? [];
    expect(urls.filter((u) => u !== "http://www.w3.org/2000/svg")).toEqual([]);
    expect(cliSvg).toContain("@keyframes");
    expect(cliSvg).toContain("prefers-reduced-motion: no-preference");
    expect(cliSvg).not.toContain("\u00c2");
  });
  it("shows the three commands and their results", () => {
    for (const t of [
      "$ npx lazarus audit ./legacy --sarif --fail-on high",
      "LAZ009", "LAZ011", "LAZ013", "EXIT 1 \u00b7 CI GATE BLOCKED",
      "$ npx lazarus resurrect ./legacy/packet.js --verify",
      "Object.is 100% Parity \u00b7 0 Drift \u00b7 Ed25519 Signed \u00b7 tsc --strict 0 errors",
      "$ npx lazarus verify ./resurrection-bundle.zip",
      "CRYPTOGRAPHICALLY VERIFIED \u00b7 TAMPER-FREE",
    ]) expect(cliSvg).toContain(t);
  });
});
describe("README", () => {
  it("lists both live Render URLs near the top and embeds the CLI demo below Quick Start", () => {
    const top = readme.slice(0, readme.indexOf("## 60-Second Judge Verification Guide"));
    expect(top).toContain("https://lazarus-yf0a.onrender.com");
    expect(top).toContain(CREW);
    expect(readme.startsWith('<p align="center"><img src="docs/hero-banner.svg"')).toBe(true);
    const qs = readme.indexOf("## Quick Start");
    const embed = readme.indexOf("docs/cli-demo.svg");
    expect(qs).toBeGreaterThan(0);
    expect(embed).toBeGreaterThan(qs);
    expect(readme).toContain("44 Kiro Specs");
    expect(readme).toContain("385");
    expect(readme).not.toMatch(/\u00e2\u20ac|\u00c3|\u00c2/);
    const badge = /id="badgeTests">(\d+) Verified Tests</.exec(html);
    const n = Number(badge?.[1]);
    expect(readme).toContain(`**${n.toLocaleString("en-US")} verified tests**`);
    expect(readme).toContain(`\`${(n + 385).toLocaleString("en-US")}\` combined`);
  });
});
