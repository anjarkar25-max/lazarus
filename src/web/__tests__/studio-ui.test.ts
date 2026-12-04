import { createHash, generateKeyPairSync, webcrypto } from "node:crypto";
import * as fs from "node:fs";
import type { AddressInfo } from "node:net";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import * as vm from "node:vm";
import { parse } from "acorn";
import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_LCS_CELLS, diffLines, diffStats, splitLines, type DiffLine } from "../line-diff.js";
import { analyzeGraph } from "../../crew/graph-resurrector.js";
import { FakeDocument, FakeElement, runInlineScript } from "./fake-dom.js";
import { computeDebtScore, renderVerifiedBadgeSvg, simulateCiGate } from "../../crew/debt-score.js";
import { signCertificate, verifyCertificate, type SignatureBlock } from "../../exporter/cert-crypto.js";
import { renderGateWorkflow } from "../../exporter/bundle.js";
import { createZip, readZip } from "../../exporter/zip.js";
import { createWebServer } from "../server.js";
import { runAuditSarif } from "../audit-sarif.js";
import { FRANKENSTEIN_CODE } from "../../crew/frankenstein-specimen.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("GET / serves Lazarus Studio", () => {
  const server = createWebServer();
  let baseUrl = "";
  let html = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
    });
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    html = await res.text();
  });
  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  const scripts = (): string[] => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
  /** Markup of one tab pane (from its opening tag to the next pane, or the first script). */
  const pane = (id: string): string => {
    const start = html.indexOf(`<div class="studio-pane" id="${id}"`);
    expect(start).toBeGreaterThan(0);
    const nextPane = html.indexOf('<div class="studio-pane"', start + 1);
    const end = nextPane > 0 ? nextPane : html.indexOf("<script>", start);
    return html.slice(start, end);
  };

  it("parses as a document, and every inline script parses cleanly with acorn", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html.match(/<body>/g)).toHaveLength(1);
    expect(html.match(/<\/body>/g)).toHaveLength(1);
    const all = scripts();
    expect(all.length).toBeGreaterThanOrEqual(8);
    for (const [i, code] of all.entries()) {
      expect(() => parse(code, { ecmaVersion: "latest", sourceType: "script" }), `inline script #${i}`).not.toThrow();
    }
  });

  it("has unique element ids", () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(dupes).toEqual([]);
  });

  it("has a header with brand, honest proof badges and the tour controls", () => {
    expect(html).toContain("<h1>LAZARUS STUDIO</h1>");
    const specs = fs.readdirSync(nodePath.join(root, ".kiro", "specs"), { withFileTypes: true }).filter((d) => d.isDirectory()).length;
    expect(html).toContain(`<span class="proof-badge" id="badgeSpecs">${specs} Kiro Specs</span>`);
    expect(html).toMatch(/<span class="proof-badge" id="badgeTests">\d+ Verified Tests<\/span>/);
    expect(html).toContain(">Exact Object.is<");
    expect(html).toContain(">tsc --strict<");
    expect(html).toContain('id="tourBtn">&#9654; Flagship Tour</button>');
    expect(html).not.toContain('Run 20s Guided Judge Tour');
    expect(html).toContain('id="tourCancel" hidden>Cancel Tour</button>');
    expect(html).toContain('id="tourHud" role="status" aria-live="polite" hidden');
  });

  it("has three accessible tabs linked to their panels, the first selected", () => {
    const tabs = [...html.matchAll(/<button type="button" role="tab" class="studio-tab" id="(tab-\w+)" data-studio-tab="(\w+)" aria-controls="(pane-\w+)" aria-selected="(true|false)"/g)];
    expect(tabs.map((m) => [m[1], m[2], m[3], m[4]])).toEqual([
      ["tab-single", "single", "pane-single", "true"],
      ["tab-graph", "graph", "pane-graph", "false"],
      ["tab-redteam", "redteam", "pane-redteam", "false"],
    ]);
    expect(html).toContain("1 &middot; Single File &amp; npm Graveyard");
    expect(html).toContain("2 &middot; Multi-File Project (Stitch Graph)");
    expect(html).toContain("3 &middot; Sandbox Red-Team Lab");
    expect(html).toContain('role="tablist"');
    expect(html).toContain('<div class="studio-pane" id="pane-single" role="tabpanel" aria-labelledby="tab-single">');
    expect(html).toContain('<div class="studio-pane" id="pane-graph" role="tabpanel" aria-labelledby="tab-graph" hidden>');
    expect(html).toContain('<div class="studio-pane" id="pane-redteam" role="tabpanel" aria-labelledby="tab-redteam" hidden>');
  });

  it("puts each workspace's tools in its own tab", () => {
    const single = pane("pane-single");
    for (const id of ["presetSelect", "runBtn", "exportBtn", "legacyCode", "githubUrl", "npmGraveyard", "card-exorcist", "logList", "sigPill", "modernOut", "tscBadge", "legacyDiffToggle", "healingMatrix", "matrixDiff", "certCard", "mutCard", "probeCard", "bundlePanel", "downloadZipBtn"]) {
      expect(single, id).toContain(`id="${id}"`);
    }
    expect(single).toContain("LAZARUS // OPERATING TABLE");
    const graph = pane("pane-graph");
    for (const id of ["graphPanel", "graphPreset", "graphTabs", "graphEditor", "graphSvg", "graphVerdict", "graphEsmOut", "graphZipBtn"]) expect(graph, id).toContain(`id="${id}"`);
    const lab = pane("pane-redteam");
    for (const id of ["redteamCard", "rtButtons", "rtLog"]) expect(lab, id).toContain(`id="${id}"`);
    for (const attack of ["infinite-loop", "process-exit", "heap-bomb", "prototype-escape"]) expect(lab).toContain(`data-attack="${attack}"`);
    expect(lab).toContain("1 + 1 === 2");
    expect(lab).toContain("Sandbox isolation spec");
    for (const fact of ["256 MB", "3000 ms", "/tmp/lazarus-sandbox", "JSON-RPC 2.0"]) expect(lab).toContain(fact);
    // Nothing from one workspace leaks into another.
    expect(single).not.toContain('id="graphSvg"');
    expect(single).not.toContain('id="rtButtons"');
    expect(graph).not.toContain('id="probeCard"');
  });

  it("ships the diff renderer and wires it into the Self-Healing Matrix and the Legacy vs. Resurrected view", () => {
    expect(html).toContain("/* lz-diff:start */");
    expect(html).toContain("/* lz-diff:end */");
    expect(html).toContain("Self-Healing Diff &middot; rejected draft (&minus;) vs verified code (+)");
    expect(html).toContain('window.LazarusDiff.render($("matrixDiff"), String(draft).trim(), String(r.modernCode || "").trim(), $("matrixDiffStats"));');
    expect(html).toContain("Legacy vs. Resurrected Diff");
    expect(html).toContain('id="legacyDiffBlock" hidden');
    for (const cls of [".d-del", ".d-add", ".d-same", ".d-no"]) expect(html).toContain(cls);
  });

  it("drives the five-step Flagship Tour through the page's own live controls, never canned data", () => {
    for (const event of ["lazarus:result", "lazarus:run-end", "lazarus:mutation", "lazarus:mutation-end", "lazarus:probe", "lazarus:probe-end"]) {
      expect(html).toContain(`new CustomEvent("${event}"`);
    }
    const studio = scripts().find((s) => s.includes("Guided Judge Tour")) ?? "";
    expect(studio).toContain("const STEPS = 5;");
    expect(studio).toContain('"Flagship Tour \\u00b7 step "');
    // 1. Boss resurrection after the health guard, with a 90 s timeout and a self-healed run.
    expect(studio).toContain('await guard(window.LazarusHealth.run(), 20000, "the server health check")');
    expect(studio).toContain('preset.value = "legacyFrankensteinEngine";');
    expect(studio).toContain('const result = await guard(window.LazarusRun.start(), 90000, "the resurrection");');
    expect(studio).toContain('if (!(result.attempts >= 2)) throw new Error(');
    // 2. The rollback pill of the Time-Travel Stepper.
    expect(studio).toContain('p.dataset.id === "rollback"');
    expect(studio).toContain("window.LazarusStepper.select(at);");
    expect(studio).toContain('focusOn($("ttBar"));');
    expect(studio).toContain('diffBlock && diffBlock.hidden');
    // 3. Branches Proven: every branch hit.
    expect(studio).toContain('focusOn($("covChip"));');
    expect(studio).toContain("window.LazarusV21.branchesProvenText(cov)");
    expect(studio).toContain("cov.hitBranches !== cov.totalBranches");
    // 4. The 12-case gauntlet, 45 s, 12/12 required.
    expect(studio).toContain('await guard(window.LazarusGauntlet.run(), 45000, "the edge gauntlet")');
    expect(studio).toContain("gauntlet.total !== 12 || gauntlet.lazarusPassed !== 12");
    // 5. Ed25519 through the shared WebCrypto verifier, 10 s.
    expect(studio).toContain("await guard(window.LazarusWebCrypto.verify(sig, result.modernCode), 10000");
    expect(studio).toContain('focusOn($("pillEd"));');
    // Every step resumes the full banner first, and the finished tour docks into the pill.
    expect(studio).toContain("if (!dock.dismissed()) dock.resume();");
    expect(studio).toContain("dock.dock();");
    expect(studio).not.toContain("waitFor(");
    // Cancel aborts the tour's in-flight requests, the gauntlet included.
    expect(studio).toContain('abortInFlight("cancelled with the tour");');
    expect(studio).toContain('window.LazarusRun.abort(reason)');
    expect(studio).toContain("window.LazarusGauntlet.abort()");
    expect(studio).toContain("Open Tab 2");
    expect(studio).toContain("Open Tab 3");
    expect(studio).toContain('arena.textContent = "Open Benchmark Arena"');
    // The tour itself never calls fetch: every request comes from the existing, tested controls.
    expect(studio).not.toContain("fetch(");
  });  it("has a full-width Verification Deck under the three-column table, in the pinned order", () => {
    const single = pane("pane-single");
    const deckAt = single.indexOf('<section class="verify-deck" id="verifyDeck"');
    expect(deckAt).toBeGreaterThan(single.indexOf("</main>"));
    const deck = single.slice(deckAt);
    const at = (id: string): number => deck.indexOf(`id="${id}"`);
    // Full width: the matrix (Attempt 1 vs. verified code + LCS diff) and the legacy diff.
    expect(at("healingMatrix")).toBeLessThan(deck.indexOf('<div class="deck-grid">'));
    expect(at("legacyDiffBlock")).toBeLessThan(deck.indexOf('<div class="deck-grid">'));
    // Two columns: certificate + audit, then bundle + probe.
    const order = ["healingMatrix", "matrixDiff", "legacyDiffBlock", "certCard", "mutCard", "bundlePanel", "copyPrSummaryBtn", "probeCard"].map(at);
    expect(order.every((v) => v > 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    // The three-column row keeps input, spec/code output and telemetry only.
    const main = single.slice(single.indexOf("<main>"), single.indexOf("</main>"));
    for (const id of ["legacyCode", "specOut", "sigPill", "modernOut", "tscBadge", "legacyDiffToggle", "logList"]) expect(main, id).toContain(`id="${id}"`);
    for (const id of ["healingMatrix", "certCard", "mutCard", "bundlePanel", "probeCard"]) expect(main, id).not.toContain(`id="${id}"`);
  });

  it("has the Crew Log | MCP Wire Trace toggle in the telemetry card, Crew Log by default", () => {
    const main = pane("pane-single");
    expect(main).toContain('id="teleCrewBtn" aria-pressed="true" aria-controls="logList">Crew Log</button>');
    expect(main).toContain('id="teleTraceBtn" aria-pressed="false" aria-controls="traceList">MCP Wire Trace');
    expect(main).toContain('<div class="trace-list" id="traceList" hidden');
    expect(main.indexOf('id="traceList"')).toBeGreaterThan(main.indexOf('id="logList"'));
    // Trace events go to the trace view only.
    // Inside the frame callback of the run handler (`return` skips the crew-card and log handling).
    expect(html).toContain('if (ev.type === "mcp_trace") { if (window.LazarusTrace) window.LazarusTrace.add(ev); return; }');
  });

  it("has the Copy GitHub PR Summary button in the PR Bundle bar, fed by the server export", () => {
    const bar = html.slice(html.indexOf('<div id="bundlePanel"'), html.indexOf('<pre id="bundleOut"'));
    expect(bar).toContain('id="copyPrSummaryBtn"');
    expect(bar).toContain(">Copy GitHub PR Summary</button>");
    expect(html).toContain("window.LazarusBundle = { build: buildBundleFromCurrentUI };");
    expect(html).toContain('typeof bundle.prSummary !== "string"');
  });

  it("uses correct singular/plural forms in tsc labels", () => {
    expect(html).not.toMatch(/file\(s\)|" typed \.ts files"/);
    expect(html).toContain('" typed .ts file" + (tc.filesChecked === 1 ? "" : "s")');
    expect(html).toContain('" file" + (tc.filesChecked === 1 ? "" : "s") + " checked with TypeScript "');
  });

  it("adds Kiro DNA and Audio to the header without a new tab, the drawer closed by default", () => {
    const header = html.slice(html.indexOf('<header class="studio-header">'), html.indexOf("</header>"));
    expect(header).toContain('id="dnaBtn" aria-haspopup="dialog" aria-controls="dnaDrawer" aria-expanded="false">Kiro DNA</button>');
    expect(header).toContain('id="audioBtn" aria-pressed="false"');
    expect(header).toContain(">Audio: OFF</button>");
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toContain('<aside class="dna-drawer" id="dnaDrawer" role="dialog" aria-modal="true" aria-labelledby="dnaTitle" hidden>');
    expect(html).toContain('<div class="dna-scrim" id="dnaScrim" hidden></div>');
    for (const organ of ["acorn", "sandbox", "fuzzer", "tsc"]) expect(html).toContain(`data-organ="${organ}"`);
    for (const label of ["Acorn AST Parser", "Node VM Sandbox", "fast-check Fuzzer", "tsc --strict"]) expect(html).toContain(label);
    // The drawer is fixed-position, so it adds no height to the page.
    expect(html).toMatch(/\.dna-drawer \{ position: fixed;/);
    expect(html).toContain('fetch("/api/kiro-dna")');
  });

  it("shows the smart-paste pill under the editor and fills the schema only when not hand-edited", () => {
    const single = pane("pane-single");
    expect(single.indexOf('id="pastePill"')).toBeGreaterThan(single.indexOf('<textarea id="legacyCode">'));
    expect(single.indexOf('id="pastePill"')).toBeLessThan(single.indexOf('id="schemaJson"'));
    expect(html).toContain('fetch("/api/scan"');
    expect(html).toContain(': "Auto-detected: ";');
    expect(html).toContain("const filled = !schemaTouched && Object.keys(r.schema).length > 0;");
  });

  it("downloads the server-built SVG certificate and keeps audio muted until the user turns it on", () => {
    expect(html).toContain('svgBtn.textContent = "DOWNLOAD CERTIFICATE (.SVG)"');
    expect(html).toContain('typeof bundle.certificateSvg !== "string"');
    const audio = scripts().find((s) => s.includes("Lab audio")) ?? "";
    expect(audio).toContain("let ctx = null, on = false;");
    // The AudioContext is created only inside the toggle's click handler.
    expect(audio.match(/new AC\(\)/g)).toHaveLength(1);
    expect(audio.indexOf("new AC()")).toBeGreaterThan(audio.indexOf('audioBtn.addEventListener("click"'));
    expect(audio).toContain("if (!on || !ctx) return;");
  });

  it("keeps the routes the tour relies on", async () => {
    const audit = await fetch(`${baseUrl}/api/mutation-audit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(audit.status).toBe(400);
    const probe = await fetch(`${baseUrl}/api/probe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(probe.status).toBe(400);
  });

  describe("the shipped inline diff is the tested one", () => {
    const shipped = (): ((a: string, b: string) => DiffLine[]) => {
      const start = html.indexOf("/* lz-diff:start */");
      const end = html.indexOf("/* lz-diff:end */");
      const code = html.slice(start, end);
      const fn: unknown = new vm.Script(`(function () { ${code}; return lzDiffLines; })()`).runInNewContext({ Uint32Array, Math });
      if (typeof fn !== "function") throw new Error("lzDiffLines not found");
      return (a, b) => JSON.parse(JSON.stringify((fn as (x: string, y: string) => unknown)(a, b))) as DiffLine[];
    };

    it("agrees with src/web/line-diff.ts on random line edits (property)", () => {
      const inline = shipped();
      const line = fc.constantFrom("a", "b", "c", "return x;", "", "  }", "let h = 0;", "h = h | 0;");
      fc.assert(
        fc.property(fc.array(line, { maxLength: 14 }), fc.array(line, { maxLength: 14 }), fc.boolean(), (a, b, crlf) => {
          const sep = crlf ? "\r\n" : "\n";
          const oldText = a.join(sep);
          const newText = b.join(sep);
          expect(inline(oldText, newText)).toEqual(JSON.parse(JSON.stringify(diffLines(oldText, newText))));
        }),
        { numRuns: 300 }
      );
    });
  });
});

describe("diffLines (LCS line diff)", () => {
  const show = (lines: readonly DiffLine[]): string[] => lines.map((l) => `${l.kind === "del" ? "-" : l.kind === "add" ? "+" : " "}${l.text}`);

  it("single-line edit: the classic self-healing fix", () => {
    const lines = diffLines("return Math.floor(n / 2);", "return Math.trunc(n / 2) || 0;");
    expect(lines).toEqual([
      { kind: "del", text: "return Math.floor(n / 2);", oldLine: 1 },
      { kind: "add", text: "return Math.trunc(n / 2) || 0;", newLine: 1 },
    ]);
  });

  it("multi-line edit keeps unchanged context with both line numbers", () => {
    const draft = "// attempt 1\nlet h = 0;\nfor (let i = 0; i < text.length; i++) {\n  h = Math.trunc(h * 31 + text.charCodeAt(i)) || 0;\n}\nh;";
    const final = "// attempt 2\n// ast-refine: rolled back bitor0-trunc\nlet h = 0;\nfor (let i = 0; i < text.length; i++) {\n  h = h * 31 + text.charCodeAt(i) | 0;\n}\nh;";
    const lines = diffLines(draft, final);
    expect(show(lines)).toEqual([
      "-// attempt 1",
      "+// attempt 2",
      "+// ast-refine: rolled back bitor0-trunc",
      " let h = 0;",
      " for (let i = 0; i < text.length; i++) {",
      "-  h = Math.trunc(h * 31 + text.charCodeAt(i)) || 0;",
      "+  h = h * 31 + text.charCodeAt(i) | 0;",
      " }",
      " h;",
    ]);
    expect(lines[3]).toEqual({ kind: "same", text: "let h = 0;", oldLine: 2, newLine: 3 });
    expect(lines.at(-1)).toEqual({ kind: "same", text: "h;", oldLine: 6, newLine: 7 });
    expect(diffStats(lines)).toEqual({ added: 3, removed: 2, unchanged: 4 });
  });

  it.each([
    ["identical", "a\nb", "a\nb", [" a", " b"]],
    ["both empty", "", "", []],
    ["pure addition", "", "x\ny", ["+x", "+y"]],
    ["pure deletion", "x\ny", "", ["-x", "-y"]],
    ["insert in the middle", "a\nc", "a\nb\nc", [" a", "+b", " c"]],
    ["delete in the middle", "a\nb\nc", "a\nc", [" a", "-b", " c"]],
    ["trailing newline adds no line", "a\n", "a", [" a"]],
    ["CRLF equals LF", "a\r\nb\r\n", "a\nb", [" a", " b"]],
    ["blank lines are lines", "a\n\nb", "a\nb", [" a", "-", " b"]],
  ])("%s", (_label, a, b, expected) => {
    expect(show(diffLines(a, b))).toEqual(expected);
  });

  /** Reference LCS length, to check minimality. */
  const lcsLength = (a: string[], b: string[]): number => {
    const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    return dp[0]![0]!;
  };

  it("reconstructs both texts, numbers lines in order, and is minimal (property)", () => {
    const line = fc.constantFrom("a", "b", "c", "d", "");
    fc.assert(
      fc.property(fc.array(line, { maxLength: 16 }), fc.array(line, { maxLength: 16 }), (a, b) => {
        const lines = diffLines(a.join("\n"), b.join("\n"));
        const oldSide = lines.filter((l) => l.kind !== "add");
        const newSide = lines.filter((l) => l.kind !== "del");
        expect(oldSide.map((l) => l.text)).toEqual(splitLines(a.join("\n")));
        expect(newSide.map((l) => l.text)).toEqual(splitLines(b.join("\n")));
        expect(oldSide.map((l) => l.oldLine)).toEqual(oldSide.map((_, i) => i + 1));
        expect(newSide.map((l) => l.newLine)).toEqual(newSide.map((_, i) => i + 1));
        expect(lines.filter((l) => l.kind === "same").length).toBe(lcsLength(splitLines(a.join("\n")), splitLines(b.join("\n"))));
        // Inside each change run, every deletion comes before every addition.
        for (let i = 1; i < lines.length; i++) expect(lines[i - 1]?.kind === "add" && lines[i]?.kind === "del").toBe(false);
      }),
      { numRuns: 300 }
    );
  });

  it("falls back to a correct (non-minimal) diff for very large changes", () => {
    const size = Math.ceil(Math.sqrt(MAX_LCS_CELLS)) + 5;
    const a = Array.from({ length: size }, (_, i) => `old ${i}`);
    const b = Array.from({ length: size }, (_, i) => `new ${i}`);
    const lines = diffLines(["head", ...a, "tail"].join("\n"), ["head", ...b, "tail"].join("\n"));
    expect(lines[0]).toEqual({ kind: "same", text: "head", oldLine: 1, newLine: 1 });
    expect(lines.at(-1)).toEqual({ kind: "same", text: "tail", oldLine: size + 2, newLine: size + 2 });
    expect(diffStats(lines)).toEqual({ added: size, removed: size, unchanged: 2 });
  });
});

// ---------------------------------------------------------------------------------------------
// Production bugfix regressions. The page's own shipped scripts run in node:vm (no DOM library).
// ---------------------------------------------------------------------------------------------
const pageHtml = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8");
const inlineScripts = [...pageHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

describe("Tab 3 Red-Team Lab buttons (shipped script, minimal DOM, scripted fetch)", () => {
  const source = inlineScripts.find((s) => s.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
  const ATTACKS = [...pageHtml.matchAll(/<button type="button" class="rt-btn" data-attack="([\w-]+)">([^<]+)<\/button>/g)].map((m) => ({ attack: m[1] ?? "", label: m[2] ?? "" }));

  interface Harness {
    doc: FakeDocument;
    buttons: FakeElement[];
    log: FakeElement;
    calls: Array<{ url: string; init: RequestInit | undefined }>;
    timeouts: Array<{ ms: number; fn: () => void }>;
    settle: () => Promise<void>;
  }
  function setup(respond: (url: string, init: RequestInit | undefined) => Promise<Response>): Harness {
    const doc = new FakeDocument();
    const container = doc.element("div", "rtButtons");
    const buttons = ATTACKS.map(({ attack, label }) => {
      const b = doc.createElement("button");
      b.className = "rt-btn";
      b.dataset["attack"] = attack;
      b.textContent = label;
      container.append(b);
      return b;
    });
    doc.selectors.set("#rtButtons .rt-btn", buttons);
    const log = doc.element("div", "rtLog");
    const calls: Harness["calls"] = [];
    const timeouts: Harness["timeouts"] = [];
    runInlineScript(source, {
      document: doc,
      fetch: (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return respond(url, init);
      },
      setTimeout: (fn: () => void, ms: number) => { timeouts.push({ ms, fn }); return timeouts.length; },
      clearTimeout: () => undefined,
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    };
    return { doc, buttons, log, calls, timeouts, settle };
  }
  const byAttack = (h: Harness, attack: string): FakeElement => {
    const b = h.buttons.find((x) => x.dataset["attack"] === attack);
    if (b === undefined) throw new Error(`no button for ${attack}`);
    return b;
  };
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const RESULT = {
    attack: "process-exit",
    label: "process.exit(1)",
    description: "tries to terminate the host process",
    contained: true,
    recovered: true,
    respawned: false,
    canaryResult: 2,
    elapsedMs: 6,
    outcome: { ok: false, errorCode: "EXECUTION_ERROR", message: "process.exit is not a function" },
  };

  it("finds exactly the four attack buttons the page ships", () => {
    expect(ATTACKS.map((a) => a.attack)).toEqual(["infinite-loop", "process-exit", "heap-bomb", "prototype-escape"]);
    expect(ATTACKS.map((a) => a.label)).toEqual(["Infinite Loop", "process.exit(1)", "256MB Heap Bomb", "Hostile Escape"]);
  });

  it("posts the attack to /api/redteam and shows RUNNING ATTACK... immediately, with the buttons disabled", async () => {
    let release: (r: Response) => void = () => undefined;
    const h = setup(() => new Promise<Response>((resolve) => { release = resolve; }));
    byAttack(h, "heap-bomb").click();
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.url).toBe("/api/redteam");
    expect(h.calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(h.calls[0]?.init?.body))).toEqual({ attack: "heap-bomb" });
    const first = h.log.children[0];
    expect(first?.textContent).toContain("RUNNING ATTACK...");
    expect(first?.textContent).toContain("256MB Heap Bomb");
    expect(h.buttons.every((b) => b.disabled)).toBe(true);
    // A second click while running does not start another attack.
    byAttack(h, "infinite-loop").click();
    expect(h.calls).toHaveLength(1);
    release(json({ ...RESULT, attack: "heap-bomb", label: "256MB Heap Bomb", respawned: true, outcome: { ok: false, errorCode: "MEMORY_EXCEEDED", message: "heap" } }));
    await h.settle();
    expect(h.log.children).toHaveLength(1);
    expect(h.log.children[0]?.textContent).not.toContain("RUNNING ATTACK...");
    expect(h.buttons.every((b) => !b.disabled)).toBe(true);
  });

  it.each([
    [false, "NO RESPAWN NEEDED"],
    [true, "WORKER RESPAWNED & HEALTHY"],
  ])("renders the containment result into the timeline (respawned: %s)", async (respawned, recovery) => {
    const h = setup(() => Promise.resolve(json({ ...RESULT, respawned })));
    byAttack(h, "process-exit").click();
    await h.settle();
    const row = h.log.children[0];
    expect(row?.className).toBe("rt-row");
    const text = row?.textContent ?? "";
    for (const part of ["process.exit(1)", "CONTAINED", "EXECUTION_ERROR", "6 ms", "canary 1 + 1 = 2", recovery]) expect(text).toContain(part);
  });

  it.each([
    ["a 429 from the guard", () => Promise.resolve(json({ error: "Another red-team attack is still running", code: "BUSY" }, 429)), ["ATTACK NOT RUN", "HTTP 429", "Another red-team attack is still running", "another attack is still running"]],
    ["a non-JSON 502 proxy page", () => Promise.resolve(new Response("<html><h1>502 Bad Gateway</h1></html>", { status: 502, statusText: "Bad Gateway" })), ["HTTP 502 Bad Gateway", "non-JSON response", "502 Bad Gateway</h1>"]],
    ["a malformed 200 body", () => Promise.resolve(json({ hello: "world" })), ["Unexpected response from /api/redteam", "hello"]],
    ["an empty 200 body", () => Promise.resolve(new Response("", { status: 200 })), ["Unexpected response from /api/redteam: empty body"]],
    ["a network error", () => Promise.reject(new TypeError("Failed to fetch")), ["Network error: Failed to fetch"]],
  ])("surfaces %s visibly and re-enables the buttons", async (_label, respond, parts) => {
    const h = setup(respond);
    byAttack(h, "prototype-escape").click();
    await h.settle();
    expect(h.log.children).toHaveLength(1);
    const row = h.log.children[0];
    expect(row?.className).toBe("rt-row bad");
    for (const part of parts) expect(row?.textContent).toContain(part);
    expect(h.buttons.every((b) => !b.disabled)).toBe(true);
  });

  it("times out a hung request after 60 s, aborts it and says so", async () => {
    const h = setup((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    byAttack(h, "infinite-loop").click();
    const deadline = h.timeouts.find((x) => x.ms === 60000);
    expect(deadline).toBeDefined();
    deadline?.fn();
    await h.settle();
    expect(h.log.children[0]?.textContent).toContain("No answer within 60 s (request timed out and was aborted)");
    expect(h.buttons.every((b) => !b.disabled)).toBe(true);
  });
});

describe("resurrection run control (shipped lz-run core): a new run aborts the old stream", () => {
  /** The shipped core, looked up per test so a missing marker fails each test instead of the whole file. */
  const core = (): string => {
    const start = pageHtml.indexOf("/* lz-run:start */");
    const end = pageHtml.indexOf("/* lz-run:end */");
    expect(start, "lz-run markers in public/index.html").toBeGreaterThan(0);
    return pageHtml.slice(start, end);
  };
  interface RunControl {
    begin(): { token: number; signal: AbortSignal };
    isCurrent(token: number): boolean;
    abort(): void;
    token(): number;
  }
  type ReadSse = (response: Response, onData: (data: unknown) => void, isCurrent: () => boolean) => Promise<boolean>;
  const load = (): { make: () => RunControl; read: ReadSse } => {
    const exported = runInlineScript(`${core()}; ({ make: lzMakeRunControl, read: lzReadSse })`, {}) as { make: () => RunControl; read: ReadSse };
    return exported;
  };
  /** A streamed SSE response whose chunks the test pushes one by one. */
  function stream(): { response: Response; push: (text: string) => void; end: () => void } {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c; } });
    const enc = new TextEncoder();
    return { response: new Response(body), push: (text) => controller?.enqueue(enc.encode(text)), end: () => controller?.close() };
  }
  const frame = (data: unknown): string => `data: ${JSON.stringify(data)}\n\n`;
  const tick = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

  it("begin() aborts the previous run's signal and makes its token stale", () => {
    const rc = load().make();
    const first = rc.begin();
    expect(rc.isCurrent(first.token)).toBe(true);
    const second = rc.begin();
    expect(first.signal.aborted).toBe(true);
    expect(rc.isCurrent(first.token)).toBe(false);
    expect(rc.isCurrent(second.token)).toBe(true);
    expect(second.token).toBeGreaterThan(first.token);
    rc.abort();
    expect(second.signal.aborted).toBe(true);
    expect(rc.isCurrent(second.token)).toBe(false);
  });

  it("delivers every frame of the current run, across chunk boundaries", async () => {
    const { make, read } = load();
    const rc = make();
    const run = rc.begin();
    const s = stream();
    const got: unknown[] = [];
    const done = read(s.response, (d) => got.push(d), () => rc.isCurrent(run.token));
    const text = frame({ kind: "event", n: 1 }) + frame({ kind: "result", n: 2 });
    s.push(text.slice(0, 17));
    s.push(text.slice(17));
    s.end();
    expect(await done).toBe(true);
    expect(got).toEqual([{ kind: "event", n: 1 }, { kind: "result", n: 2 }]);
  });

  it("drops every frame of a superseded run (an earlier cjsMathUtils run cannot answer for the tour)", async () => {
    const { make, read } = load();
    const rc = make();
    const old = rc.begin();
    const oldStream = stream();
    const oldFrames: unknown[] = [];
    const oldDone = read(oldStream.response, (d) => oldFrames.push(d), () => rc.isCurrent(old.token));
    oldStream.push(frame({ kind: "event", name: "cjsMathUtils", step: 1 }));
    await tick();
    expect(oldFrames).toHaveLength(1);
    // The tour starts its own run.
    const tour = rc.begin();
    const tourStream = stream();
    const tourFrames: unknown[] = [];
    const tourDone = read(tourStream.response, (d) => tourFrames.push(d), () => rc.isCurrent(tour.token));
    oldStream.push(frame({ kind: "result", result: { name: "cjsMathUtils" } }));
    oldStream.end();
    tourStream.push(frame({ kind: "result", result: { name: "stringHash32" } }));
    tourStream.end();
    expect(await oldDone).toBe(false);
    expect(await tourDone).toBe(true);
    expect(oldFrames).toEqual([{ kind: "event", name: "cjsMathUtils", step: 1 }]);
    expect(tourFrames).toEqual([{ kind: "result", result: { name: "stringHash32" } }]);
    expect(old.signal.aborted).toBe(true);
  });

  it("treats a read rejected by the abort as a quiet stop, but rethrows real errors of the current run", async () => {
    const { make, read } = load();
    const rc = make();
    const run = rc.begin();
    const failing = new Response(new ReadableStream<Uint8Array>({ pull: () => Promise.reject(new DOMException("aborted", "AbortError")) }));
    const pending = read(failing, () => undefined, () => rc.isCurrent(run.token));
    rc.begin();
    expect(await pending).toBe(false);
    const current = rc.begin();
    const broken = new Response(new ReadableStream<Uint8Array>({ pull: () => Promise.reject(new Error("socket hang up")) }));
    await expect(read(broken, () => undefined, () => rc.isCurrent(current.token))).rejects.toThrow("socket hang up");
  });

  it("the page's run handler is built on it: one controller, token checks, no stale run-end", () => {
    expect(pageHtml).toContain("const runControl = lzMakeRunControl();");
    expect(pageHtml).toContain("const run = runControl.begin();");
    expect(pageHtml).toContain("signal: run.signal");
    expect(pageHtml).toContain("}, mine);");
    expect(pageHtml).toMatch(/finally \{\r?\n\s+if \(mine\(\)\) \{\r?\n\s+runBtn\.disabled = false;\r?\n\s+document\.dispatchEvent\(new CustomEvent\("lazarus:run-end"\)\);/);
    expect(pageHtml).toContain('parityBadge.textContent = "RUN FAILED";');
    expect(pageHtml).toContain('if (runBtn.disabled) this.abort("superseded by a new run");');
  });
});

describe("stale exports (shipped lz-stale script, minimal DOM): exports belong to the exact proven source", () => {
  const EXPORT_IDS = ["exportBtn", "downloadZipBtn", "copyPrSummaryBtn", "copyBundleBtn", "downloadFileBtn", "downloadBundleBtn", "certSvgBtn"];
  const PROOF_IDS = ["modernOut", "specOut", "parityBadge", "verifyDeck", "certCard", "bundlePanel"];
  const HINT = "Code changed — click Resurrect Specimen to refresh proof";
  const script = (): string => {
    const start = pageHtml.indexOf("/* lz-stale:start */");
    const end = pageHtml.indexOf("/* lz-stale:end */");
    expect(start, "lz-stale markers in public/index.html").toBeGreaterThan(0);
    return pageHtml.slice(start, end);
  };
  interface StaleApi {
    check(): boolean;
    isStale(): boolean;
    hint: string;
  }
  function setup(): {
    doc: FakeDocument;
    api: StaleApi;
    editor: FakeElement;
    preset: FakeElement;
    hint: FakeElement;
    button: (id: string) => FakeElement;
    run: (source: string, success: boolean) => void;
    type: (text: string) => void;
  } {
    const doc = new FakeDocument();
    const editor = doc.element("textarea", "legacyCode");
    const preset = doc.element("select", "presetSelect");
    const hint = doc.element("span", "staleHint");
    hint.hidden = true;
    for (const id of EXPORT_IDS) doc.element("button", id);
    for (const id of PROOF_IDS) doc.element("div", id);
    const win: { LazarusStale?: StaleApi } = {};
    runInlineScript(script(), { document: doc, window: win });
    if (win.LazarusStale === undefined) throw new Error("window.LazarusStale was not installed");
    const button = (id: string): FakeElement => {
      const el = doc.getElementById(id);
      if (el === null) throw new Error(id);
      return el;
    };
    return {
      doc,
      api: win.LazarusStale,
      editor,
      preset,
      hint,
      button,
      run: (source, success) => {
        doc.dispatchEvent({ type: "lazarus:run-start", detail: { source } });
        doc.dispatchEvent({ type: "lazarus:result", detail: { success } });
      },
      type: (text) => {
        editor.value = text;
        editor.dispatch("input");
      },
    };
  }
  const exportsDisabled = (t: ReturnType<typeof setup>): boolean[] => EXPORT_IDS.map((id) => t.button(id).disabled);
  const allOf = (v: boolean): boolean[] => EXPORT_IDS.map(() => v);

  it("changes nothing before the first successful resurrection", () => {
    const t = setup();
    t.type("function f(a) { return a; }");
    expect(t.api.isStale()).toBe(false);
    expect(exportsDisabled(t)).toEqual(allOf(false));
    expect(t.hint.hidden).toBe(true);
  });

  it("disables every export, dims the proof and shows the hint when the editor is edited", () => {
    const t = setup();
    t.editor.value = "function f(a) { return a; }";
    t.run(t.editor.value, true);
    expect(exportsDisabled(t)).toEqual(allOf(false));
    t.type("function f(a) { return a + 1; }");
    expect(t.api.isStale()).toBe(true);
    expect(exportsDisabled(t)).toEqual(allOf(true));
    expect(t.hint.hidden).toBe(false);
    expect(t.api.hint).toBe(HINT);
    for (const id of EXPORT_IDS) expect(t.button(id).title).toBe(HINT);
    for (const id of PROOF_IDS) expect(t.button(id).className.split(" ")).toContain("lz-stale");
    // Typing back to the exact proven source restores the proof.
    t.type("function f(a) { return a; }");
    expect(t.api.isStale()).toBe(false);
    expect(exportsDisabled(t)).toEqual(allOf(false));
    expect(t.hint.hidden).toBe(true);
    for (const id of PROOF_IDS) expect(t.button(id).className).toBe("");
  });

  it("goes stale on a preset switch and on a GitHub/npm import (programmatic writes, no input event)", () => {
    const t = setup();
    t.editor.value = "A";
    t.run("A", true);
    t.editor.value = "preset code";
    t.preset.dispatch("change");
    expect(exportsDisabled(t)).toEqual(allOf(true));
    t.run("preset code", true);
    expect(exportsDisabled(t)).toEqual(allOf(false));
    // The importers write the editor and then call check().
    t.editor.value = "module.exports = function imported(s) { return s.length; };";
    t.api.check();
    expect(t.api.isStale()).toBe(true);
    expect(exportsDisabled(t)).toEqual(allOf(true));
    const importerHooks = pageHtml.match(/legacyCode\.value = data\.source;\r?\n\s+if \(window\.LazarusStale\) window\.LazarusStale\.check\(\);/g) ?? [];
    expect(importerHooks, "GitHub and npm importers both re-check after writing the editor").toHaveLength(2);
  });

  it("re-enables only after a successful run of the current text; a failed run keeps the stale state", () => {
    const t = setup();
    t.editor.value = "A";
    t.run("A", true);
    t.type("B");
    t.run("B", false);
    expect(t.api.isStale()).toBe(true);
    expect(exportsDisabled(t)).toEqual(allOf(true));
    t.run("B", true);
    expect(t.api.isStale()).toBe(false);
    expect(exportsDisabled(t)).toEqual(allOf(false));
    expect(t.hint.hidden).toBe(true);
  });

  it("uses the source captured at run start: an edit made during the run stays stale", () => {
    const t = setup();
    t.editor.value = "A";
    t.doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "A" } });
    t.type("A edited mid-run");
    t.doc.dispatchEvent({ type: "lazarus:result", detail: { success: true } });
    expect(t.api.isStale()).toBe(true);
    expect(exportsDisabled(t)).toEqual(allOf(true));
  });

  it("does not re-enable a button that something else had disabled (for example a zip in progress)", () => {
    const t = setup();
    t.editor.value = "A";
    t.run("A", true);
    t.button("downloadZipBtn").disabled = true;
    t.type("B");
    t.type("A");
    expect(t.button("downloadZipBtn").disabled).toBe(true);
    expect(t.button("exportBtn").disabled).toBe(false);
  });

  it("is wired into the page: run-start carries the posted source, the bundle builder refuses while stale", () => {
    expect(pageHtml).toMatch(/const run = runControl\.begin\(\);\r?\n\s+const mine = [^\n]+\r?\n\s+document\.dispatchEvent\(new CustomEvent\("lazarus:run-start", \{ detail: \{ source: legacyCode\.value \} \}\)\);/);
    expect(pageHtml).toMatch(/async function buildBundleFromCurrentUI\(\) \{\r?\n\s+if \(window\.LazarusStale && window\.LazarusStale\.isStale\(\)\) \{\r?\n\s+showStatus\(window\.LazarusStale\.hint, true\);\r?\n\s+return null;/);
    expect(pageHtml).toContain('<span id="staleHint" class="stale-hint" role="status" hidden>' + HINT + "</span>");
    // Loaded after every other script, so its preset listener runs after the preset handlers wrote the editor.
    expect(pageHtml.lastIndexOf("<script>")).toBeLessThan(pageHtml.indexOf("/* lz-stale:start */"));
    // Tab 3 is out of scope: the stale script never references the Red-Team controls.
    expect(script()).not.toMatch(/redteam|redTeam|rt-/i);
  });
});

describe("repo intake and lab link (shipped lz-intake helpers and link script, minimal DOM)", () => {
  const region = (): string => {
    const start = pageHtml.indexOf("/* lz-intake:start */");
    const end = pageHtml.indexOf("/* lz-intake:end */");
    expect(start, "lz-intake markers in public/index.html").toBeGreaterThan(0);
    return pageHtml.slice(start, end);
  };
  interface Accepted { name: string; item: { name: string; size: number } }
  interface Helpers {
    check(list: Array<{ name: string; size: number }>): { accepted: Accepted[]; rejected: Array<{ name: string; reason: string }>; error: string | null };
    edges(files: Record<string, string>): Array<{ from: string; to: string }>;
    pick(files: Record<string, string>): string;
    encode(s: { name: string; code: string }): { ok: boolean; hash?: string; length: number; error?: string };
    decode(hash: unknown): { ok: boolean; name?: string; code?: string; error?: string };
    limits: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number; maxHash: number };
  }
  const load = (): Helpers =>
    runInlineScript(`${region()}; ({ check: lzIntakeCheck, edges: lzRequireEdges, pick: lzPickEntry, encode: lzEncodeSpecimen, decode: lzDecodeSpecimen, limits: LZ_INTAKE })`, { atob, btoa }) as Helpers;
  /** Plain-data copy, so vm-realm arrays compare with toEqual. */
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

  it("uses the same caps as the GitHub folder importer", () => {
    expect(plain(load().limits)).toEqual({ maxFiles: 8, maxFileBytes: 32 * 1024, maxTotalBytes: 128 * 1024, maxHash: 4096 });
  });

  it("accepts .js/.cjs files and rejects the rest with a reason", () => {
    const r = load().check([
      { name: "money.cjs", size: 120 },
      { name: "invoice.JS", size: 300 },
      { name: "logo.png", size: 10 },
      { name: "notes.txt", size: 10 },
      { name: ".hidden.js", size: 10 },
      { name: "a b.js", size: 10 },
      { name: "MONEY.cjs", size: 5 },
      { name: "empty.js", size: 0 },
      { name: "C:\\fakepath\\tax.cjs", size: 40 },
    ]);
    expect(r.error).toBeNull();
    expect(r.accepted.map((a) => a.name)).toEqual(["money.cjs", "invoice.JS", "tax.cjs"]);
    expect(plain(r.rejected)).toEqual([
      { name: "logo.png", reason: "not a .js or .cjs file" },
      { name: "notes.txt", reason: "not a .js or .cjs file" },
      { name: ".hidden.js", reason: "unsafe file name (letters, digits, dot, dash, underscore)" },
      { name: "a b.js", reason: "unsafe file name (letters, digits, dot, dash, underscore)" },
      { name: "MONEY.cjs", reason: "duplicate file name" },
      { name: "empty.js", reason: "empty file" },
    ]);
  });

  it("loads nothing when a cap is exceeded", () => {
    const shipped = load();
    const h = { check: (l: Array<{ name: string; size: number }>) => plain(shipped.check(l)) };
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `m${i}.js`, size: 10 }));
    expect(h.check(many)).toMatchObject({ error: expect.stringContaining("the limit is 8") as unknown, accepted: [] });
    expect(h.check(many.slice(0, 8)).accepted).toHaveLength(8);
    expect(h.check([{ name: "big.js", size: 32 * 1024 + 1 }])).toMatchObject({ error: expect.stringContaining("per-file limit") as unknown, accepted: [] });
    expect(h.check([{ name: "edge.js", size: 32 * 1024 }]).error).toBeNull();
    const heavy = Array.from({ length: 5 }, (_, i) => ({ name: `h${i}.js`, size: 32 * 1024 }));
    expect(h.check(heavy)).toMatchObject({ error: expect.stringContaining("131072") as unknown, accepted: [] });
    expect(h.check(heavy.slice(0, 4)).error).toBeNull();
    expect(h.check([{ name: "x.png", size: 1 }]).error).toBe("No .js or .cjs files to load.");
  });

  it("auto-selects the entry module the way the server analyzer does", () => {
    const h = load();
    const invoice = { "money.cjs": "exports.a = 1;", "tax.cjs": "var m = require('./money.cjs');", "invoice.cjs": "var m = require('./money.cjs'); var t = require('./tax.cjs');" };
    expect(h.pick(invoice)).toBe("invoice.cjs");
    expect(plain(h.edges(invoice)).map((e) => e.from + ">" + e.to).sort()).toEqual(["invoice.cjs>money.cjs", "invoice.cjs>tax.cjs", "tax.cjs>money.cjs"]);
    // A root with outgoing require() edges wins over an isolated index/main; among linked roots index/main wins.
    expect(h.pick({ "a.js": "require('./b')", "b.js": "", "main.js": "" })).toBe("a.js");
    expect(h.pick({ "a.js": "require('./b')", "b.js": "", "main.js": "require('./b')" })).toBe("main.js");
    expect(h.pick({ "a.js": "", "index.js": "", "index.cjs": "" })).toBe("index.cjs");
    expect(h.pick({ "b.js": "", "a.js": "", "index.js": "" })).toBe("index.js");
    expect(h.pick({ "b.js": "", "a.js": "" })).toBe("a.js");
    expect(h.pick({ "z.js": "require('./lib/util.js')", "lib/util.js": "", "a.js": "" })).toBe("z.js");
    const shapes = fc.array(fc.array(fc.nat(7), { maxLength: 3 }), { minLength: 1, maxLength: 7 });
    const special = fc.constantFrom("main.js", "index.js", "index.cjs", "main.cjs");
    fc.assert(
      fc.property(shapes, fc.option(special), (deps, last) => {
        // File i may only require files with a higher index, so the graph is acyclic.
        const names = deps.map((_, i) => (last !== null && i === deps.length - 1 ? last : `m${i}.js`));
        const files: Record<string, string> = {};
        deps.forEach((ds, i) => {
          files[names[i] ?? ""] = ds.filter((d) => d > i && d < deps.length).map((d) => `var x${d} = require('./${names[d] ?? ""}');`).join("\n") + "\nmodule.exports = 1;\n";
        });
        expect(h.pick(files)).toBe(analyzeGraph(files).entry ?? "");
      }),
      { numRuns: 150 }
    );
  });

  it("round-trips any specimen through a #specimen= base64url link", () => {
    const h = load();
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", minLength: 1, maxLength: 200 }).filter((c) => c.trim() !== ""), fc.stringMatching(/^[A-Za-z0-9_$.-]{0,30}$/), (code, name) => {
        const enc = h.encode({ name, code });
        expect(enc.ok).toBe(true);
        expect(enc.hash).toMatch(/^#specimen=[A-Za-z0-9_-]+$/);
        expect(plain(h.decode(enc.hash))).toEqual({ ok: true, name, code });
      }),
      { numRuns: 200 }
    );
  });

  it("refuses a specimen that does not fit in 4 KB instead of truncating it", () => {
    const h = load();
    const big = h.encode({ name: "big", code: "var x = 1;\n".repeat(400) });
    expect(big.ok).toBe(false);
    expect(big.length).toBeGreaterThan(4096);
    expect(big.error).toContain("the limit is 4096");
    expect(big.hash).toBeUndefined();
  });

  it("rejects malformed, oversized or hostile links without throwing", () => {
    const h = load();
    const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64url");
    for (const hash of [
      undefined,
      "",
      "#single",
      "#specimen=",
      "#specimen=not*base64",
      "#specimen=" + b64("not json"),
      "#specimen=" + b64(JSON.stringify({ v: 2, name: "a", code: "x" })),
      "#specimen=" + b64(JSON.stringify({ v: 1, name: "a", code: "   " })),
      "#specimen=" + b64(JSON.stringify({ v: 1, name: "<img src=x onerror=alert(1)>", code: "x" })),
      "#specimen=" + b64(JSON.stringify({ v: 1, name: "a", code: 5 })),
      "#specimen=" + Buffer.from([0xff, 0xfe, 0x00]).toString("base64url"),
      "#specimen=" + "A".repeat(5000),
    ]) {
      const r = h.decode(hash);
      expect(r.ok, String(hash).slice(0, 40)).toBe(false);
      expect(typeof r.error).toBe("string");
    }
  });

  function linkPage(hash: string): { doc: FakeDocument; code: FakeElement; name: FakeElement; note: FakeElement; btn: FakeElement; run: FakeElement; inputs: number; clipboard: string[]; win: Record<string, unknown> } {
    const doc = new FakeDocument();
    const code = doc.element("textarea", "legacyCode");
    const name = doc.element("input", "modName");
    const note = doc.element("span", "linkNote");
    const btn = doc.element("button", "copyLinkBtn");
    const run = doc.element("button", "runBtn");
    let runs = 0;
    run.addEventListener("click", () => { runs++; });
    code.value = "var half = (n / 2) | 0; half;";
    name.value = "legacy-int-halve";
    const clipboard: string[] = [];
    const out = { doc, code, name, note, btn, run, inputs: 0, clipboard, win: {} as Record<string, unknown> };
    code.addEventListener("input", () => { out.inputs++; });
    const win: Record<string, unknown> = {
      addEventListener: () => undefined,
      isSecureContext: true,
    };
    out.win = win;
    const source = scriptWith("/* Tab 1 lab link:");
    runInlineScript(`${region()};\n${source}`, {
      document: doc,
      window: win,
      atob,
      btoa,
      location: { hash, origin: "https://lazarus.example", pathname: "/" },
      history: { replaceState: () => undefined },
      navigator: { clipboard: { writeText: async (t: string) => { clipboard.push(t); } } },
      Event: class { constructor(readonly type: string) {} },
    });
    expect(runs, "opening a link never starts a resurrection").toBe(0);
    return out;
  }
  const scriptWith = (marker: string): string => {
    const found = [...pageHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((s) => s.includes(marker));
    expect(found, marker).toBeDefined();
    return found ?? "";
  };

  it("Copy Lab Link copies origin + #specimen= for the current code and name", async () => {
    const page = linkPage("");
    expect(page.inputs).toBe(0);
    page.btn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(page.clipboard).toHaveLength(1);
    const link = page.clipboard[0] ?? "";
    expect(link.startsWith("https://lazarus.example/#specimen=")).toBe(true);
    expect(plain(load().decode(link.slice(link.indexOf("#"))))).toEqual({ ok: true, name: "legacy-int-halve", code: "var half = (n / 2) | 0; half;" });
    expect(page.note.hidden).toBe(false);
    expect(page.note.textContent).toContain("Lab link copied");
  });

  it("Copy Lab Link refuses an oversized specimen with a visible note", async () => {
    const page = linkPage("");
    page.code.value = "var x = 1;\n".repeat(400);
    page.btn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(page.clipboard).toEqual([]);
    expect(page.note.textContent).toContain("the limit is 4096");
  });

  it("opening a #specimen= link loads the code and name and fires input (smart paste), without running", () => {
    const hash = load().encode({ name: "stringHash32", code: "function stringHash32(s) { return s.length | 0; }" }).hash ?? "";
    const page = linkPage(hash);
    expect(page.code.value).toBe("function stringHash32(s) { return s.length | 0; }");
    expect(page.name.value).toBe("stringHash32");
    expect(page.inputs).toBe(1);
    expect(plain(page.win["lazarusProvenance"])).toEqual({ kind: "paste", label: "shared lab link" });
    expect(page.note.textContent).toContain("Click RESURRECT SPECIMEN");
  });

  it("an invalid link leaves the editor alone and says why", () => {
    const page = linkPage("#specimen=%%%");
    expect(page.code.value).toBe("var half = (n / 2) | 0; half;");
    expect(page.inputs).toBe(0);
    expect(page.note.textContent).toContain("Lab link ignored");
  });

  it("ships the Tab 2 intake (dropzone, picker, GitHub folder bar) without new tabs, and the Tab 1 link button", () => {
    const graphPane = pageHtml.slice(pageHtml.indexOf('<div class="studio-pane" id="pane-graph"'), pageHtml.indexOf('<div class="studio-pane" id="pane-redteam"'));
    expect(graphPane).toContain('<input type="file" id="graphFiles" multiple accept=".js,.cjs"');
    expect(graphPane).toContain('<label class="gi-drop" id="graphDrop" for="graphFiles" tabindex="0">');
    expect(graphPane).toContain('id="graphRepoUrl"');
    expect(graphPane).toContain('id="graphRepoBtn"');
    expect(graphPane).toContain("legacy-invoice-engine");
    expect(graphPane).toContain("legacy-text-pipeline");
    // The intake bar sits between the header and the editor/graph body.
    expect(graphPane.indexOf('id="graphIntake"')).toBeGreaterThan(graphPane.indexOf('id="graphRunBtn"'));
    expect(graphPane.indexOf('id="graphIntake"')).toBeLessThan(graphPane.indexOf('class="graph-body"'));
    expect(pageHtml.match(/class="studio-tab"/g)).toHaveLength(3);
    const single = pageHtml.slice(pageHtml.indexOf('<div class="studio-pane" id="pane-single"'), pageHtml.indexOf('<div class="studio-pane" id="pane-graph"'));
    expect(single).toContain('<button id="copyLinkBtn" type="button" class="link-btn"');
    const graph = scriptWith("Multi-File Project (Stitch Graph): file-tab editor");
    expect(graph).toContain('fetch("/api/import/github-dir"');
    expect(graph).toContain("const checked = lzIntakeCheck(list);");
    expect(graph).toContain('drop.addEventListener("drop"');
    expect(graph).toContain("function guessEntry(edges) { return lzPickEntry(files, edges)");
    // Helpers load before every script that uses them; the stale guard stays the last script.
    expect(pageHtml.indexOf("/* lz-intake:start */")).toBeLessThan(pageHtml.indexOf("Multi-File Project (Stitch Graph): file-tab editor"));
    expect(pageHtml.indexOf("/* lz-intake:start */")).toBeLessThan(pageHtml.indexOf("/* Tab 1 lab link:"));
    expect(pageHtml.indexOf("/* Tab 1 lab link:")).toBeLessThan(pageHtml.indexOf("/* lz-stale:start */"));
  });

  it("dismisses the finished Guided Tour banner on Tab 2 and Tab 3, and keeps Close on Tab 1", () => {
    const studio = scriptWith("// ---- Guided Judge Tour: real live API calls only ----");
    expect(studio).toMatch(/history\.replaceState\(null, "", "#" \+ name\);\r?\n\s+document\.dispatchEvent\(new CustomEvent\("lazarus:tab", \{ detail: \{ name: name \} \}\)\);/);
    expect(studio).toContain('document.addEventListener("lazarus:tab", (e) => { if (!tour && e.detail && e.detail.name !== "single") hud.hidden = true; });');
    expect(studio).toContain('close.textContent = "Close"; close.addEventListener("click", () => { hud.hidden = true; });');
  });

  it("shows the hooks and the Kiro Power in the Kiro DNA drawer, and the 31-spec badge", () => {
    expect(pageHtml).toContain('<div class="dna-grid" id="dnaHooks"></div>');
    expect(pageHtml).toContain('"Agent hooks (" + dna.hooks.length + ")"');
    expect(pageHtml).toContain(SPEC_BADGE);
    expect(pageHtml).toContain('<div class="dna-power" id="dnaPower"></div>');
    expect(pageHtml).toContain('"Installable Kiro Power (" + power.name + ")"');
    expect(pageHtml).toContain('copy.id = "dnaPowerCopy";');
    expect(pageHtml.indexOf('id="dnaPower"')).toBeLessThan(pageHtml.indexOf('id="dnaAgents"'));
  });
});

// ---------------------------------------------------------------------------
// V12: Mutant Autopsy Inspector, Naive AI trap card, cold-start guard, /api/health, untouched Tab 3
// ---------------------------------------------------------------------------
const v12Script = (marker: string): string => {
  const found = inlineScripts.find((s) => s.includes(marker));
  expect(found, marker).toBeDefined();
  return found ?? "";
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

describe("V12 Mutant Autopsy Inspector (shipped script, minimal DOM)", () => {
  const AUDIT = {
    totalMutants: 2,
    killed: 1,
    mutants: [
      {
        id: "M1",
        runs: 2,
        autopsy: {
          id: "M1",
          operator: "Math.trunc → Math.floor",
          status: "killed",
          originalLine: "const half = Math.trunc(n / 2) || 0;",
          mutatedLine: "const half = Math.floor(n / 2) || 0;",
          killerInput: { display: "n = -1", inputs: { n: -1 }, source: "boundary-corpus" },
          legacyOutput: "+0",
          mutantOutput: "-1",
          divergence: "Output mismatch: legacy=0 vs modern=-1",
        },
      },
      {
        id: "M2",
        runs: 30,
        autopsy: { id: "M2", operator: "< → <=", status: "survived", originalLine: "a < b", mutatedLine: "a <= b", killerInput: null, legacyOutput: null, mutantOutput: null, divergence: null },
      },
    ],
  };
  function setup(): { doc: FakeDocument; score: FakeElement; box: FakeElement } {
    const doc = new FakeDocument();
    const score = doc.element("div", "mutScore");
    score.textContent = "1/2 MUTANTS KILLED";
    const box = doc.element("div", "mutAutopsy");
    box.hidden = true;
    runInlineScript(v12Script("Mutant Autopsy Inspector: the mutation score toggles"), { document: doc, window: {} });
    return { doc, score, box };
  }
  const key = (el: FakeElement, k: string): boolean => el.dispatchEvent({ type: "keydown", key: k });

  it("is inert until an audit arrives, then arms the score as a collapsed toggle", () => {
    const { doc, score, box } = setup();
    score.click();
    expect(box.hidden).toBe(true);
    expect(score.getAttribute("role")).toBeNull();
    doc.dispatchEvent({ type: "lazarus:mutation", detail: AUDIT });
    expect(score.getAttribute("role")).toBe("button");
    expect(score.getAttribute("tabindex")).toBe("0");
    expect(score.getAttribute("aria-controls")).toBe("mutAutopsy");
    expect(score.getAttribute("aria-expanded")).toBe("false");
    expect(box.hidden).toBe(true);
    expect(box.children).toHaveLength(2);
    expect(score.textContent).toContain("Open Mutant Autopsy");
  });

  it("toggles with a click, Enter and Space (and ignores other keys)", () => {
    const { doc, score, box } = setup();
    doc.dispatchEvent({ type: "lazarus:mutation", detail: AUDIT });
    score.click();
    expect(box.hidden).toBe(false);
    expect(score.getAttribute("aria-expanded")).toBe("true");
    expect(score.textContent).toContain("Hide Mutant Autopsy");
    expect(key(score, "Enter")).toBe(false);
    expect(box.hidden).toBe(true);
    key(score, "a");
    expect(box.hidden).toBe(true);
    key(score, " ");
    expect(box.hidden).toBe(false);
  });

  it("shows each mutant's injected diff, killer input and exact Object.is divergence", () => {
    const { doc, box } = setup();
    doc.dispatchEvent({ type: "lazarus:mutation", detail: AUDIT });
    const [killed, survived] = box.children;
    expect(killed?.className).toBe("autopsy-row killed");
    const text = killed?.textContent ?? "";
    for (const s of ["M1", "Math.trunc → Math.floor", "KILLED", "- const half = Math.trunc(n / 2) || 0;", "+ const half = Math.floor(n / 2) || 0;", "n = -1  (boundary corpus)", "legacy+0", "mutant-1", "Object.isOutput mismatch: legacy=0 vs modern=-1"]) {
      expect(text, s).toContain(s);
    }
    expect(survived?.className).toBe("autopsy-row survived");
    expect(survived?.textContent).toContain("survived: no input among 30 exact probes told it apart");
  });

  it("collapses and disarms on a new run, and re-collapses after every new audit", () => {
    const { doc, score, box } = setup();
    doc.dispatchEvent({ type: "lazarus:mutation", detail: AUDIT });
    score.click();
    doc.dispatchEvent({ type: "lazarus:mutation", detail: AUDIT });
    expect(box.hidden).toBe(true);
    doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "x" } });
    expect(box.hidden).toBe(true);
    expect(box.children).toHaveLength(0);
    expect(score.getAttribute("role")).toBeNull();
    expect(score.getAttribute("tabindex")).toBeNull();
    // An audit without autopsy data (an old server) leaves the score as plain text.
    doc.dispatchEvent({ type: "lazarus:mutation", detail: { mutants: [{ id: "M1" }] } });
    expect(score.getAttribute("role")).toBeNull();
  });

  it("is wired into the deck: collapsed container right after the mutation table", () => {
    const card = pageHtml.slice(pageHtml.indexOf('<div class="mut-card" id="mutCard"'), pageHtml.indexOf('<div class="deck-col">', pageHtml.indexOf('<div class="mut-card" id="mutCard"')));
    expect(card).toMatch(/<\/table>\r?\n\s+<div class="mut-autopsy" id="mutAutopsy" aria-label="Mutant Autopsy Inspector" hidden><\/div>/);
    expect(card).toContain('<div class="mut-score" id="mutScore" role="status"></div>');
  });
});

describe("V12 Compare vs. Naive AI trap card (shipped script, minimal DOM, scripted fetch)", () => {
  const RESULT = { success: true, name: "legacy-int-halve", modernCode: "const half = Math.trunc(n / 2) || 0;\nhalf;", fuzzReport: { totalRuns: 100 }, attempts: 2, typecheck: { errorCount: 0 } };
  const TRAP = {
    naiveCode: "let half = Math.floor(n / 2);\nhalf;",
    rewrites: [{ rule: "bitor0-floor", before: "n / 2 | 0", after: "Math.floor(n / 2)", why: "looks like integer division" }],
    passed: false,
    totalRuns: 2,
    counterexample: { input: "n = -0", legacyOutput: "+0", naiveOutput: "-0", reason: "Output mismatch: legacy=0 vs modern=-0 (sign of zero differs)" },
  };
  function setup(reply: () => Response | Promise<Response> = () => new Response(JSON.stringify(TRAP), { status: 200 })) {
    const doc = new FakeDocument();
    const btn = doc.element("button", "naiveBtn");
    btn.hidden = true;
    const card = doc.element("div", "trapCard");
    card.hidden = true;
    const code = doc.element("textarea", "legacyCode");
    code.value = "var half = (n / 2) | 0; half;";
    const schema = doc.element("textarea", "schemaJson");
    schema.value = '{"n": "integer"}';
    const win: Record<string, unknown> = {};
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = async (url: string, init?: { body?: string }): Promise<Response> => {
      calls.push({ url, body: init?.body !== undefined ? JSON.parse(init.body) : undefined });
      return reply();
    };
    runInlineScript(v12Script("Naive AI vs. Lazarus: a deterministic naive rewrite"), { document: doc, window: win, fetch: fetchImpl });
    const resurrect = (r: Record<string, unknown> = RESULT, source = code.value): void => {
      doc.dispatchEvent({ type: "lazarus:run-start", detail: { source } });
      doc.dispatchEvent({ type: "lazarus:result", detail: r });
    };
    return { doc, btn, card, code, schema, win, calls, resurrect };
  }

  it("shows the button only after a successful single-function resurrection", () => {
    const t = setup();
    expect(t.btn.hidden).toBe(true);
    t.resurrect({ ...RESULT, success: false });
    expect(t.btn.hidden).toBe(true);
    t.resurrect({ ...RESULT, module: { functions: [] } });
    expect(t.btn.hidden).toBe(true);
    t.resurrect();
    expect(t.btn.hidden).toBe(false);
    t.doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "x" } });
    expect(t.btn.hidden).toBe(true);
  });

  it("posts the proven source and schema, then renders the red naive side and the green Lazarus side", async () => {
    const t = setup();
    t.resurrect();
    t.code.value = "edited after the run";
    t.btn.click();
    await settle();
    expect(t.calls).toEqual([{ url: "/api/compare-naive", body: { legacyCode: "var half = (n / 2) | 0; half;", schema: { n: "integer" }, seed: 1337 } }]);
    expect(t.card.hidden).toBe(false);
    expect(t.btn.getAttribute("aria-pressed")).toBe("true");
    const [naive, lazarus] = t.card.children;
    expect(naive?.className).toBe("trap-side naive");
    expect(naive?.textContent).toContain("Naive AI Refactor");
    expect(naive?.textContent).toContain("n = -0 → Legacy: +0 vs Naive: -0");
    expect(naive?.textContent).toContain("let half = Math.floor(n / 2);");
    expect(naive?.textContent).toContain("n / 2 | 0  →  Math.floor(n / 2)");
    expect(lazarus?.className).toBe("trap-side lazarus");
    for (const s of ["Lazarus Proven", "100% Exact Object.is Parity · 100 fuzz runs · 2 attempts", "const half = Math.trunc(n / 2) || 0;", "Mutation audit: not run yet", "tsc --strict: 0 errors"]) expect(lazarus?.textContent, s).toContain(s);
  });

  it("updates the kill score live, toggles closed, and reopens from cache without refetching", async () => {
    const t = setup();
    t.resurrect();
    t.btn.click();
    await settle();
    // The audit fires lazarus:mutation before it sets window.lastMutationScore: the card must read the event.
    t.doc.dispatchEvent({ type: "lazarus:mutation", detail: { killed: 4, totalMutants: 4, baselineVerified: true } });
    expect(t.card.children[1]?.textContent).toContain("Mutation audit: 4/4 mutants killed (100% proof strength)");
    t.btn.click();
    expect(t.card.hidden).toBe(true);
    expect(t.btn.getAttribute("aria-pressed")).toBe("false");
    t.btn.click();
    await settle();
    expect(t.card.hidden).toBe(false);
    expect(t.calls).toHaveLength(1);
  });

  it("reports an honest pass instead of faking a failure", async () => {
    const t = setup(() => new Response(JSON.stringify({ naiveCode: "let s = 0;", rewrites: [], passed: true, totalRuns: 100, note: "The naive rewrite matched the legacy code on all 100 exact Object.is runs" }), { status: 200 }));
    t.resurrect();
    t.btn.click();
    await settle();
    expect(t.card.children[0]?.className).toBe("trap-side naive honest");
    expect(t.card.children[0]?.textContent).toContain("No trap: The naive rewrite matched the legacy code on all 100 exact Object.is runs");
  });

  it("shows server and network errors as they are", async () => {
    const busy = setup(() => new Response(JSON.stringify({ error: "A naive comparison is already running", code: "BUSY" }), { status: 429 }));
    busy.resurrect();
    busy.btn.click();
    await settle();
    expect(busy.card.textContent).toBe("Naive comparison failed (HTTP 429): A naive comparison is already running");
    const down = setup(() => Promise.reject(new TypeError("Failed to fetch")));
    down.resurrect();
    down.btn.click();
    await settle();
    expect(down.card.textContent).toBe("Naive comparison failed: Failed to fetch");
    expect(down.btn.disabled).toBe(false);
  });

  it("sits next to the diff toggle, with the trap card in the deck", () => {
    expect(pageHtml).toMatch(/id="legacyDiffToggle"[^\n]*<\/button>\r?\n\s+<button type="button" class="diff-toggle naive-toggle" id="naiveBtn" aria-pressed="false" aria-controls="trapCard"[^>]* hidden>Compare vs\. Naive AI<\/button>/);
    const deck = pageHtml.slice(pageHtml.indexOf('<section class="verify-deck"'), pageHtml.indexOf('<div class="deck-grid">'));
    expect(deck).toContain('<div class="trap-card" id="trapCard" aria-live="polite" hidden></div>');
    expect(v12Script("Naive AI vs. Lazarus")).toContain('fetch("/api/compare-naive"');
    expect(v12Script("Naive AI vs. Lazarus")).not.toMatch(/innerHTML/);
  });
});

describe("V12 Render cold-start guard (shipped lz-health core)", () => {
  const core = (): string => {
    const start = pageHtml.indexOf("/* lz-health:start */");
    const end = pageHtml.indexOf("/* lz-health:end */");
    expect(start, "lz-health markers").toBeGreaterThan(0);
    return pageHtml.slice(start, end);
  };
  type Step = { status: number } | { error: string } | { status: number; delayMs: number };
  async function run(steps: Step[]): Promise<{ outcome: string; shown: string[]; hidden: number; failed: string[]; fetches: number }> {
    const shown: string[] = [];
    const failed: string[] = [];
    let hidden = 0;
    let fetches = 0;
    const make = runInlineScript(`${core()}; lzHealthGuard`, {}) as (deps: Record<string, unknown>) => { run: () => Promise<string> };
    const guard = make({
      fetch: async (url: string) => {
        expect(url).toBe("/api/health");
        const step = steps[Math.min(fetches++, steps.length - 1)] ?? { status: 200 };
        if ("error" in step) throw new TypeError(step.error);
        if ("delayMs" in step) await new Promise((r) => setTimeout(r, step.delayMs));
        return new Response("{}", { status: step.status });
      },
      setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
      show: (t: string) => shown.push(t),
      hide: () => hidden++,
      fail: (t: string) => failed.push(t),
      slowMs: 40,
      retryMs: 5,
      timeoutMs: 2000,
    });
    const outcome = await guard.run();
    return { outcome, shown, hidden, failed, fetches };
  }

  it("stays silent when the server answers quickly", async () => {
    expect(await run([{ status: 200 }])).toEqual({ outcome: "ok", shown: [], hidden: 1, failed: [], fetches: 1 });
  });

  it("shows the waking pill only after the slow threshold, and clears it on 200", async () => {
    const r = await run([{ status: 200, delayMs: 120 }]);
    expect(r).toMatchObject({ outcome: "ok", hidden: 1, failed: [], fetches: 1 });
    expect(r.shown).toEqual(["Waking Lazarus sandbox on Render…"]);
  });

  it.each([502, 503, 504])("retries a %i cold-boot answer once and recovers", async (status) => {
    const r = await run([{ status }, { status: 200 }]);
    expect(r).toMatchObject({ outcome: "ok", hidden: 1, failed: [], fetches: 2 });
    expect(r.shown).toEqual([`Lazarus is still booting (HTTP ${status}); retrying once…`]);
  });

  it("gives a clear message after one failed retry instead of a raw browser error", async () => {
    const r = await run([{ status: 503 }, { status: 503 }]);
    expect(r).toMatchObject({ outcome: "failed", fetches: 2, hidden: 0 });
    expect(r.failed).toEqual(["Lazarus sandbox is not ready (HTTP 503). Render may still be starting the service."]);
    const offline = await run([{ error: "Failed to fetch" }, { error: "Failed to fetch" }]);
    expect(offline).toMatchObject({ outcome: "failed", fetches: 2 });
    expect(offline.failed).toEqual(["Cannot reach the Lazarus server (Failed to fetch)."]);
    expect(offline.shown).toEqual(["Lazarus did not answer yet; retrying once…"]);
  });

  it("does not retry a non-cold-boot error", async () => {
    const r = await run([{ status: 500 }, { status: 200 }]);
    expect(r).toMatchObject({ outcome: "failed", fetches: 1 });
  });

  it("is wired into the page with a fixed, non-blocking pill and a Retry button", () => {
    expect(pageHtml).toContain('<div class="wake-pill" id="wakePill" role="status" aria-live="polite" hidden></div>');
    expect(pageHtml).toMatch(/\.wake-pill \{ position: fixed;/);
    const boot = v12Script("/* lz-health:start */");
    expect(boot).toContain('fetch: (u, o) => fetch(u, o)');
    expect(boot).toContain('b.textContent = "Retry";');
    expect(boot).toContain("guard.run();");
  });
});

describe("V12 GET /api/health", () => {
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

  it("returns { ok, uptimeSec, tests, specs } without caching", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["ok", "specs", "tests", "uptimeSec"]);
    expect(body["ok"]).toBe(true);
    expect(Number.isInteger(body["uptimeSec"])).toBe(true);
    const badge = Number(/id="badgeTests">(\d+) Verified Tests</.exec(pageHtml)?.[1]);
    expect(body["tests"]).toBe(badge);
    expect(body["specs"]).toBe(fs.readdirSync(nodePath.join(root, ".kiro", "specs"), { withFileTypes: true }).filter((d) => d.isDirectory()).length);
    expect(body["specs"]).toBe(SPEC_COUNT);
  });

  it("leaves the existing /health route unchanged", async () => {
    expect(await (await fetch(`${baseUrl}/health`)).json()).toMatchObject({ status: "ok", service: "lazarus-operating-table", engine: "lazarus" });
  });
});

describe("V12 leaves Tab 3 (Red-Team) untouched", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const between = (a: string, b: string): string => {
    const s = html.indexOf(a);
    const e = html.indexOf(b, s + a.length);
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    return html.slice(s, e);
  };
  const sha = async (text: string): Promise<string> => (await import("node:crypto")).createHash("sha256").update(text).digest("hex");

  it("the Red-Team CSS, pane markup and script are byte-identical to V11", async () => {
    // SHA-256 of the three Tab 3 regions on main (V11), with LF line endings.
    expect(await sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(await sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(await sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
  });

  it("the V12 scripts never touch the Red-Team controls", () => {
    for (const marker of ["Mutant Autopsy Inspector: the mutation score", "Naive AI vs. Lazarus: a deterministic", "/* lz-health:start */"]) {
      expect(v12Script(marker)).not.toMatch(/redteam|rtLog|rtButtons|rt-btn/);
    }
  });

  it("shows the live Kiro Specs count", () => {
    expect(pageHtml).toContain(SPEC_BADGE);
  });
});

describe("V13 Grand Prize Finisher (shipped scripts, minimal DOM, live server)", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const server = createWebServer();
  let baseUrl = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  };

  describe("Self-Healing Causal Strip", () => {
    type Node = { kind: string; step: string; label: string };
    const nodes = (r: unknown): Node[] => {
      const fn = runInlineScript(`${regionOf("lz-causal")}; lzCausalNodes`, {}) as (r: unknown, fmt: (v: unknown) => string) => Node[];
      return fn(r, (v) => JSON.stringify(v));
    };
    it("sits in the Verification Deck above the diffs, and adds no tab", () => {
      const deck = html.slice(html.indexOf('<section class="verify-deck"'), html.indexOf('<div class="studio-pane" id="pane-graph"'));
      expect(deck).toContain('<div id="causalStrip" class="causal-strip" role="list" aria-label="Self-Healing Causal Strip" hidden></div>');
      expect(deck.indexOf('id="causalStrip"')).toBeLessThan(deck.indexOf('id="healingMatrix"'));
      expect(deck.indexOf('id="causalStrip"')).toBeLessThan(deck.indexOf('id="legacyDiffBlock"'));
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    });
    it("shows Draft 1 -> Counterexample Caught -> Rule Rolled Back -> Draft 2 Proven after a rollback", () => {
      const result = {
        success: true,
        attempts: 2,
        modernCode: "// ast-rules: bitor0-trunc=off\n// ast-refine: attempt 2 blamed bitor0-trunc; rolled back bitor0-trunc;\nx",
        events: [{ type: "counterexample_found", payload: { counterexample: { inputs: { text: "abcdefgh" } } } }],
        certificate: { rolledBack: ["| 0 → Math.trunc(x) || 0"] },
      };
      expect(nodes(result).map((n) => n.label)).toEqual(["Draft 1", 'Counterexample Caught (text = "abcdefgh")', "Rule Rolled Back (bitor0-trunc)", "Draft 2 Proven (Object.is 100%)"]);
      expect(nodes(result).map((n) => n.kind)).toEqual(["bad", "bad", "heal", "ok"]);
    });
    it("falls back to the certificate's rolled-back rule, and truncates a long input", () => {
      const result = { success: true, attempts: 2, modernCode: "x", events: [{ type: "counterexample_found", payload: { counterexample: { inputs: { n: "z".repeat(80) } } } }], certificate: { rolledBack: ["var → const/let"] } };
      const labels = nodes(result).map((n) => n.label);
      expect(labels[1]?.length).toBeLessThan(80);
      expect(labels[2]).toBe("Rule Rolled Back (var → const/let)");
    });
    it("shows AST Lifted -> Exorcist Fuzzed -> Zero Divergences -> 100% Exact Parity when draft 1 passed", () => {
      expect(nodes({ success: true, attempts: 1, modernCode: "x", events: [], certificate: { rolledBack: [] } }).map((n) => n.label)).toEqual(["AST Lifted", "Exorcist Fuzzed", "Zero Divergences", "100% Exact Parity"]);
    });
    it("shows nothing for a failed run, and is rebuilt (not accumulated) on every result", () => {
      expect(nodes({ success: false, attempts: 3, modernCode: "x", events: [] })).toEqual([]);
      const script = html.slice(html.indexOf("function renderCausalStrip(r)"), html.indexOf("// ---- Probe Custom Edge Case"));
      expect(script).toContain('strip.textContent = "";');
      expect(script).toContain("strip.hidden = nodes.length === 0;");
      expect(html).toContain("renderCausalStrip(r);");
      expect(html).toContain('strip.hidden = true; strip.textContent = "";');
    });
  });

  describe("Guided Tour auto-dock", () => {
    interface Rig { dock: { dock(): void; dismiss(): void; resume(): void; reset(): void; isDocked(): boolean; dismissed(): boolean }; hud: { hidden: boolean }; body: { on: boolean }; doc: FakeDocument }
    const rig = (): Rig => {
      const makeClassList = (cls: string, flag: { on: boolean } | undefined, set: Set<string>) => ({
        add: (c: string) => { set.add(c); if (flag !== undefined && c === cls) flag.on = true; },
        remove: (c: string) => { set.delete(c); if (flag !== undefined && c === cls) flag.on = false; },
        contains: (c: string) => set.has(c),
      });
      const hud = { hidden: false, classList: makeClassList("docked", undefined, new Set<string>()) };
      const body = { on: false, classList: makeClassList("tour-docked", undefined, new Set<string>()) };
      const flagBody = { get on(): boolean { return body.classList.contains("tour-docked"); } };
      const doc = new FakeDocument();
      const make = runInlineScript(`${regionOf("lz-dock")}; lzMakeDock`, {}) as (h: unknown, b: unknown, d: unknown) => Rig["dock"];
      return { dock: make(hud, body, doc), hud, body: flagBody as { on: boolean }, doc };
    };
    const click = (doc: FakeDocument, selectorHit: boolean): void => {
      doc.dispatchEvent({ type: "click", ...({ target: { closest: () => (selectorHit ? {} : null) } } as object) });
    };
    it("collapses to a pill when a resurrection completes", () => {
      const { dock, doc, body } = rig();
      expect(dock.isDocked()).toBe(false);
      doc.dispatchEvent({ type: "lazarus:result", detail: { success: true } });
      expect(dock.isDocked()).toBe(true);
      expect(body.on).toBe(true);
    });
    it("collapses when the Trap Card, Mutant Autopsy or Certificate controls are clicked, not on other clicks", () => {
      const { dock, doc } = rig();
      click(doc, false);
      expect(dock.isDocked()).toBe(false);
      click(doc, true);
      expect(dock.isDocked()).toBe(true);
    });
    it("Resume Tour expands the banner again, and x dismisses it until the next tour", () => {
      const { dock, doc, hud, body } = rig();
      doc.dispatchEvent({ type: "lazarus:result" });
      dock.resume();
      expect(dock.isDocked()).toBe(false);
      expect(body.on).toBe(false);
      doc.dispatchEvent({ type: "lazarus:result" });
      dock.dismiss();
      expect(hud.hidden).toBe(true);
      expect(dock.dismissed()).toBe(true);
      expect(dock.isDocked()).toBe(false);
      hud.hidden = false;
      doc.dispatchEvent({ type: "lazarus:result" });
      expect(dock.isDocked()).toBe(false);
      dock.reset();
      doc.dispatchEvent({ type: "lazarus:result" });
      expect(dock.isDocked()).toBe(true);
    });
    it("does not dock a hidden banner, and undocks when the user leaves Tab 1", () => {
      const { dock, doc, hud } = rig();
      hud.hidden = true;
      doc.dispatchEvent({ type: "lazarus:result" });
      expect(dock.isDocked()).toBe(false);
      hud.hidden = false;
      doc.dispatchEvent({ type: "lazarus:result" });
      doc.dispatchEvent({ type: "lazarus:tab", detail: { name: "graph" } });
      expect(dock.isDocked()).toBe(false);
    });
    it("ships the pill markup, the CSS that keeps it in a corner, and keeps the original tour hooks", () => {
      expect(html).toContain('id="tourResume">Resume Tour</button>');
      expect(html).toContain('id="tourPillClose"');
      expect(html).toContain(".tour-hud.docked { left: auto; right: 14px; bottom: 14px; transform: none;");
      expect(html).toContain(".tour-hud.docked > :not(.tour-pill) { display: none; }");
      expect(html).toContain("body.tour-docked { padding-bottom: 64px; }");
      expect(html).toContain('id="tourHud" role="status" aria-live="polite" hidden');
      expect(html).toContain('resumeBtn.addEventListener("click", () => dock.resume());');
      expect(html).toContain('pillClose.addEventListener("click", () => dock.dismiss());');
    });
  });

  describe("Ed25519 badge and Simulate 1-Byte Tamper (shipped script, live /api/verify-certificate)", () => {
    const LEGACY = "function half(n) { return (n / 2) | 0; }";
    async function resurrect(): Promise<{ modernCode: string; certificate: { signature: { keyId: string; payload: Record<string, unknown>; signatureB64: string; publicKeyPem: string } } }> {
      const res = await fetch(`${baseUrl}/api/resurrect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "half", legacyCode: LEGACY, schema: { n: "integer" }, fuzzRuns: 60, seed: 7 }) });
      const text = await res.text();
      const line = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { kind: string; result?: unknown }).find((m) => m.kind === "result");
      return line?.result as Awaited<ReturnType<typeof resurrect>>;
    }
    it("/api/resurrect attaches an Ed25519 signature that verifies against the resurrected code", async () => {
      const r = await resurrect();
      const sig = r.certificate.signature;
      expect(sig.keyId).toMatch(/^[0-9a-f]{16}$/);
      expect(Object.keys(sig.payload)).toEqual(["legacySha256", "resurrectedSha256", "paritySummary", "mutantsKilled", "tscStrictErrors", "issuedAt", "proofSeed", "branchesHit", "branchesTotal"]);
      expect(sig.payload["proofSeed"]).toBe(7);
      const ok = await fetch(`${baseUrl}/api/verify-certificate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payload: sig.payload, signatureB64: sig.signatureB64, publicKeyPem: sig.publicKeyPem, resurrectedCode: r.modernCode, legacyCode: LEGACY }) });
      expect(((await ok.json()) as { valid: boolean }).valid).toBe(true);
    }, 60_000);
    it("flips the badge to TAMPER DETECTED on a 1-byte change and back with Restore Verified", async () => {
      const r = await resurrect();
      const doc = new FakeDocument();
      const window = { lastResurrectedCode: r.modernCode };
      const calls: string[] = [];
      const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
        calls.push(String(init?.body ?? ""));
        return fetch(`${baseUrl}${url}`, init);
      };
      const signatureRow = runInlineScript(`${regionOf("lz-sig")}; signatureRow`, { document: doc, window, fetch: fetchImpl }) as (sig: unknown) => FakeElement;
      const row = signatureRow(r.certificate.signature);
      const find = (id: string): FakeElement => {
        const walk = (el: FakeElement): FakeElement | undefined => (el.id === id ? el : el.children.map(walk).find((x) => x !== undefined));
        const hit = walk(row);
        if (hit === undefined) throw new Error(`no #${id}`);
        return hit;
      };
      await settle();
      expect(find("certSigBadge").textContent).toBe("Ed25519 Signed \u00b7 VERIFIED");
      expect(find("certRestoreBtn").hidden).toBe(true);
      find("certTamperBtn").click();
      await settle();
      expect(find("certSigBadge").textContent).toBe("TAMPER DETECTED (Digest / Signature Mismatch)");
      expect(find("certSigBadge").className).toContain("tamper");
      expect(find("certRestoreBtn").hidden).toBe(false);
      // Exactly one character of a copy changed; the real code is untouched.
      const sent = JSON.parse(calls[1] ?? "{}") as { resurrectedCode: string };
      let differing = 0;
      for (let i = 0; i < r.modernCode.length; i++) if (sent.resurrectedCode[i] !== r.modernCode[i]) differing++;
      expect(sent.resurrectedCode.length).toBe(r.modernCode.length);
      expect(differing).toBe(1);
      expect(window.lastResurrectedCode).toBe(r.modernCode);
      find("certRestoreBtn").click();
      await settle();
      expect(find("certSigBadge").textContent).toBe("Ed25519 Signed \u00b7 VERIFIED");
      expect(find("certRestoreBtn").hidden).toBe(true);
    }, 60_000);
    it("renders the badge from certificate.signature and keeps old certificates (no signature) unchanged", () => {
      expect(html).toContain("if (c.signature) card.append(signatureRow(c.signature));");
      expect(html).toContain("window.lastResurrectedCode = r.modernCode;");
      expect(html).toContain('badge.textContent = "Ed25519 Signed \\u00b7 VERIFYING..."');
    });
  });

  describe("3-way Judge Probe card", () => {
    it("has Legacy, Naive AI and Lazarus cells, a RUN PROBE button, and still hides for the async preset", () => {
      const card = html.slice(html.indexOf('<div id="probeCard"'), html.indexOf("</section>", html.indexOf('<div id="probeCard"')));
      expect(card).toContain('id="probeBtn" type="button" class="primary">RUN PROBE</button>');
      expect(card.indexOf('id="probeLegacySide"')).toBeLessThan(card.indexOf('id="probeNaiveSide"'));
      expect(card.indexOf('id="probeNaiveSide"')).toBeLessThan(card.indexOf('id="probeModernSide"'));
      expect(card).toContain("<h4>Naive AI</h4>");
      expect(card).toContain("<h4>Lazarus Proven</h4>");
      expect(html).toContain("compareNaive: !$(\"probeCard\").hidden");
      expect(html).toContain("if (probe) probe.hidden = true;");
      expect(html).toContain("naive-diverges");
      expect(html).toContain("(Object.is: true)");
    });
  });

  describe("scope guard", () => {
    const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
    const between = (a: string, b: string): string => {
      const s = html.indexOf(a);
      const e = html.indexOf(b, s + a.length);
      expect(s).toBeGreaterThan(0);
      expect(e).toBeGreaterThan(s);
      return html.slice(s, e);
    };
    it("changes 0 Tab 3 Red-Team lines (CSS, pane markup and script hashes equal V12)", () => {
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(html.match(/^.*(?:redteam|\.rt-|Red-Team Lab).*$/gm)?.filter((l) => /^\s*</.test(l) === false)).toHaveLength(30);
    });
    it("needs no external API key or new dependency", () => {
      const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string>; scripts: Record<string, string> };
      expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
      expect(pkg.scripts["verify"]).toBe("tsx src/cli.ts verify");
    });
    it("shows the live Kiro Specs count", () => {
      expect(html).toContain(SPEC_BADGE);
    });
  });
});

describe("V14 Final Boss (shipped scripts, minimal DOM)", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  };

  describe("Tab 2: cycle edges in the SVG dependency graph", () => {
    const cycleEdges = (edges: Array<{ from: string; to: string }>): string[] => {
      const fn = runInlineScript(`${regionOf("lz-cycle")}; lzCycleEdges`, {}) as (e: unknown) => Record<string, boolean>;
      return Object.keys(fn(edges)).sort();
    };
    it("flags exactly the edges inside a strongly connected component", () => {
      expect(cycleEdges([{ from: "tax.cjs", to: "discount.cjs" }, { from: "discount.cjs", to: "tax.cjs" }, { from: "index.cjs", to: "tax.cjs" }, { from: "index.cjs", to: "discount.cjs" }])).toEqual(["discount.cjs->tax.cjs", "tax.cjs->discount.cjs"]);
      expect(cycleEdges([{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "c", to: "d" }])).toEqual(["a->b", "b->c", "c->a"]);
    });
    it("leaves acyclic graphs (and self-requires, which stay a blocking error) unflagged", () => {
      expect(cycleEdges([{ from: "invoice.cjs", to: "money.cjs" }, { from: "invoice.cjs", to: "tax.cjs" }, { from: "tax.cjs", to: "money.cjs" }])).toEqual([]);
      expect(cycleEdges([{ from: "trim.cjs", to: "pad.cjs" }])).toEqual([]);
      expect(cycleEdges([{ from: "self.cjs", to: "self.cjs" }])).toEqual([]);
      expect(cycleEdges([])).toEqual([]);
    });
    it("agrees with the server's analyzeGraph on the shipped presets and on random graphs (property)", () => {
      const clientEdges = (files: Record<string, string>): Array<{ from: string; to: string }> => analyzeGraph(files).edges.map((e) => ({ from: e.from, to: e.to }));
      for (const dir of ["legacy-circular-ledger", "legacy-invoice-engine", "legacy-text-pipeline"]) {
        const files: Record<string, string> = {};
        for (const f of fs.readdirSync(nodePath.join(root, "examples", dir))) files[f] = fs.readFileSync(nodePath.join(root, "examples", dir, f), "utf8");
        const g = analyzeGraph(files);
        expect(cycleEdges(clientEdges(files)), dir).toEqual(g.cycleEdges.map((e) => `${e.from}->${e.to}`).sort());
      }
      fc.assert(
        fc.property(fc.integer({ min: 2, max: 6 }), fc.array(fc.tuple(fc.nat(5), fc.nat(5)), { maxLength: 12 }), (n, pairs) => {
          const files: Record<string, string> = {};
          for (let i = 0; i < n; i++) files[`m${i}.cjs`] = `${[...new Set(pairs.filter(([a, b]) => a % n === i && b % n !== i).map(([, b]) => b % n))].map((d) => `var d${d} = require('./m${d}.cjs');`).join("\n")}\nexports.v = function (x) { return x; };`;
          expect(cycleEdges(clientEdges(files))).toEqual(analyzeGraph(files).cycleEdges.map((e) => `${e.from}->${e.to}`).sort());
        }),
        { numRuns: 60 }
      );
    });
    it("adds legacy-circular-ledger to Tab 2's preset list with the exact example files, amber edges and the pill", () => {
      const graphPane = html.slice(html.indexOf('<div class="studio-pane" id="pane-graph"'), html.indexOf('<div class="studio-pane" id="pane-redteam"'));
      expect(graphPane).toContain('<option value="circular">legacy-circular-ledger (tax &harr; discount, cycle)</option>');
      expect(graphPane).toContain('<option value="invoice">legacy-invoice-engine');
      expect(graphPane).toContain('<option value="text">legacy-text-pipeline');
      for (const f of ["tax.cjs", "discount.cjs", "index.cjs"]) {
        const source = fs.readFileSync(nodePath.join(root, "examples", "legacy-circular-ledger", f), "utf8").replace(/\r\n/g, "\n");
        expect(html, f).toContain(`${JSON.stringify(f)}: ${JSON.stringify(source)}`);
      }
      expect(html).toContain('<span class="cycle-pill" id="graphCyclePill" role="status" hidden></span>');
      expect(html).toContain("#graphSvg .edge.cycle, #graphSvg .edge.cycle.stitched { stroke: #f59e0b;");
      expect(html).toContain('"Cycle Resolved (ESM Live Bindings)"');
      expect(html).toContain('"Cycle detected (resolves as ESM live bindings)"');
      expect(html).toContain('id: "lzArrowCycle"');
      // The acyclic presets keep their geometry and styling: importers sit to the right of their dependencies.
      expect(html).toContain("const backward = a.x <= b.x;");
      expect(html).toContain('x.path.setAttribute("class", "edge" + (x.cycle ? " cycle" : "") + (stitched ? " stitched" : ""));');
      expect(html).toContain("#graphSvg .edge.stitched { stroke: #10b981; stroke-width: 2; }");
    });
  });

  describe("Tab 1: Perf Parity chip", () => {
    const perfApi = (): { label: (p: unknown) => string; cls: (v: string) => string; micros: (n: number) => string } => {
      const out = runInlineScript(`${regionOf("lz-perf")}; ({ label: lzPerfLabel, cls: lzPerfClass, micros: lzPerfMicros })`, {}) as { label: (p: unknown) => string; cls: (v: string) => string; micros: (n: number) => string };
      return out;
    };
    it("labels the chip like `Perf: 1.12x \u00b7 3.4\u00b5s vs 3.8\u00b5s` and classifies the verdict", () => {
      const { label, cls, micros } = perfApi();
      expect(label({ ratio: 1.118, resurrectedMedianUs: 3.4, legacyMedianUs: 3.8 })).toBe("Perf: 1.12x \u00b7 3.4\u00b5s vs 3.8\u00b5s");
      expect(label({ ratio: 0.8, resurrectedMedianUs: 125, legacyMedianUs: 100 })).toBe("Perf: 0.80x \u00b7 125\u00b5s vs 100\u00b5s");
      expect(label({ ratio: 1, resurrectedMedianUs: 0.0215, legacyMedianUs: 0.0215 })).toBe("Perf: 1.00x \u00b7 0.02\u00b5s vs 0.02\u00b5s");
      expect(micros(12.34)).toBe("12.3\u00b5s");
      expect([cls("faster"), cls("parity"), cls("slower")]).toEqual(["pass", "neutral", "warn"]);
    });
    it("sits beside the proof badges, and its script comes before the stale guard (which stays last)", () => {
      expect(html).toContain('<span class="tsc-badge" id="tscBadge" hidden></span>\n              <span class="tsc-badge perf-chip" id="perfBadge" role="status" hidden></span>');
      const perfAt = html.indexOf("Perf Parity chip: POST /api/perf-parity");
      expect(perfAt).toBeGreaterThan(0);
      expect(perfAt).toBeLessThan(html.indexOf("/* lz-stale:start */"));
      const run = html.slice(html.indexOf("async function startRun") > 0 ? html.indexOf("async function startRun") : 0, html.indexOf("let lastStarted = null;"));
      expect(run).not.toContain("perf-parity");
    });

    interface Rig { doc: FakeDocument; chip: FakeElement; calls: Array<{ url: string; body: Record<string, unknown> }>; fire: (type: string, detail: unknown) => void; release: Array<() => void> }
    function rig(respond: (n: number) => Response | Promise<Response>, schema = '{"n":"integer"}'): Rig {
      const doc = new FakeDocument();
      const chip = doc.element("span", "perfBadge");
      chip.hidden = true;
      doc.element("textarea", "schemaJson").value = schema;
      doc.element("textarea", "legacyCode").value = HALVE_SOURCE;
      const calls: Rig["calls"] = [];
      const script = [...pageHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((s) => s.includes("Perf Parity chip: POST /api/perf-parity")) ?? "";
      expect(script.length).toBeGreaterThan(500);
      runInlineScript(script, {
        document: doc,
        CustomEvent: class { constructor(readonly type: string, readonly init?: { detail?: unknown }) {} get detail(): unknown { return this.init?.detail; } },
        fetch: async (url: string, init: RequestInit) => {
          calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
          return respond(calls.length);
        },
      });
      return { doc, chip, calls, release: [], fire: (type, detail) => void doc.dispatchEvent({ type, detail }) };
    }
    const HALVE_SOURCE = "function half(n) { return (n / 2) | 0; }";
    const PAYLOAD = { iterations: 5000, legacyMedianUs: 3.8, resurrectedMedianUs: 3.4, legacyOpsPerSec: 263158, resurrectedOpsPerSec: 294118, ratio: 1.118, verdict: "faster", inputs: 16, elapsedMs: 140, budgetMs: 136 };
    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

    it("calls POST /api/perf-parity after a proven synchronous resurrection and shows the chip (non-blocking)", async () => {
      const r = rig(() => json(PAYLOAD));
      r.fire("lazarus:run-start", { source: HALVE_SOURCE });
      expect(r.chip.hidden).toBe(true);
      r.fire("lazarus:result", { success: true, modernCode: "Math.trunc(n / 2) || 0" });
      expect(r.chip.hidden).toBe(false);
      expect(r.chip.textContent).toBe("Perf: measuring...");
      expect(r.calls).toHaveLength(1);
      expect(r.calls[0]).toEqual({ url: "/api/perf-parity", body: { legacyCode: HALVE_SOURCE, modernCode: "Math.trunc(n / 2) || 0", schema: { n: "integer" } } });
      await settle();
      expect(r.chip.textContent).toBe("Perf: 1.12x \u00b7 3.4\u00b5s vs 3.8\u00b5s");
      expect(r.chip.className).toBe("tsc-badge perf-chip pass");
      expect(r.chip.title).toContain("Verdict: faster");
      expect(r.chip.title).toContain("294118 ops/s");
    });
    it("shows slower and parity verdicts honestly", async () => {
      const slower = rig(() => json({ ...PAYLOAD, ratio: 0.8, verdict: "slower", resurrectedMedianUs: 4.75, legacyMedianUs: 3.8 }));
      slower.fire("lazarus:run-start", { source: HALVE_SOURCE });
      slower.fire("lazarus:result", { success: true, modernCode: "x" });
      await settle();
      expect(slower.chip.textContent).toBe("Perf: 0.80x \u00b7 4.8\u00b5s vs 3.8\u00b5s");
      expect(slower.chip.className).toContain("warn");
      const parity = rig(() => json({ ...PAYLOAD, ratio: 1.01, verdict: "parity" }));
      parity.fire("lazarus:run-start", { source: HALVE_SOURCE });
      parity.fire("lazarus:result", { success: true, modernCode: "x" });
      await settle();
      expect(parity.chip.className).toContain("neutral");
    });
    it("skips with a note for async callback presets and multi-export modules, and for failed runs shows nothing", async () => {
      const r = rig(() => json(PAYLOAD));
      r.fire("lazarus:result", { success: true, asyncCallback: { entry: "legacyReadConfigCb" }, modernCode: "x" });
      expect(r.chip.hidden).toBe(false);
      expect(r.chip.textContent).toBe("Perf: skipped (async callback)");
      r.fire("lazarus:result", { success: true, module: { functions: [] }, modernCode: "x" });
      expect(r.chip.textContent).toBe("Perf: skipped (multi-export module)");
      r.fire("lazarus:result", { success: false, modernCode: "x" });
      expect(r.chip.hidden).toBe(true);
      await settle();
      expect(r.calls).toEqual([]);
    });
    it("discards a stale answer when a newer run started, and reports an unavailable or skipped benchmark", async () => {
      let first: (r: Response) => void = () => undefined;
      const r = rig((n) => (n === 1 ? new Promise<Response>((resolve) => (first = resolve)) : json({ ...PAYLOAD, ratio: 2, verdict: "faster" })));
      r.fire("lazarus:run-start", { source: HALVE_SOURCE });
      r.fire("lazarus:result", { success: true, modernCode: "old" });
      r.fire("lazarus:run-start", { source: HALVE_SOURCE });
      expect(r.chip.hidden).toBe(true);
      r.fire("lazarus:result", { success: true, modernCode: "new" });
      await settle();
      expect(r.chip.textContent).toContain("2.00x");
      first(json({ ...PAYLOAD, ratio: 9, verdict: "faster" }));
      await settle();
      expect(r.chip.textContent).toContain("2.00x");
      const down = rig(() => json({ error: "A performance benchmark is already running" }, 429));
      down.fire("lazarus:result", { success: true, modernCode: "x" });
      await settle();
      expect(down.chip.textContent).toBe("Perf: unavailable");
      expect(down.chip.title).toContain("already running");
      const skip = rig(() => json({ skipped: true, reason: "nothing to time" }));
      skip.fire("lazarus:result", { success: true, modernCode: "x" });
      await settle();
      expect(skip.chip.textContent).toBe("Perf: skipped");
      expect(skip.chip.title).toBe("nothing to time");
    });
    it("omits the schema when the field is not a flat kind map (the server falls back to the scanner)", async () => {
      const r = rig(() => json(PAYLOAD), '{"a":{"n":"integer"}}');
      r.fire("lazarus:result", { success: true, modernCode: "x" });
      expect(r.calls[0]?.body).not.toHaveProperty("schema");
    });
  });

  it("adds no tab, keeps Tab 3 byte-identical, shows the live Kiro Specs count and needs no new dependency", () => {
    expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
    const start = html.indexOf('/* ---- Red-Team Lab');
    expect(sha(html.slice(start, html.indexOf("\n/* ----", start + 5)))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html).toContain(SPEC_BADGE);
    const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
  });
});

describe("V15 Compiler Depth: Shrink Trace waterfall and Rule Blame X-Ray (shipped scripts, minimal DOM)", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

  describe("Shrink Trace", () => {
    const TRACE = {
      initialFailure: { step: 0, input: `text = "${"x".repeat(40)}"`, legacyOutput: "-1424315703", modernOutput: "5.1e+19" },
      steps: [
        { step: 0, input: `text = "${"x".repeat(40)}"`, legacyOutput: "-1424315703", modernOutput: "5.1e+19" },
        { step: 3, input: `text = "${"x".repeat(21)}"`, legacyOutput: "1", modernOutput: "2" },
        { step: 9, input: `text = "${"x".repeat(9)}"`, legacyOutput: "3", modernOutput: "4" },
        { step: 14, input: `text = "${"x".repeat(7)}"`, legacyOutput: "-2147483648", modernOutput: "2147483648" },
      ],
      finalMinimal: { step: 14, input: `text = "${"x".repeat(7)}"`, legacyOutput: "-2147483648", modernOutput: "2147483648" },
      totalShrinks: 14,
    };
    const lib = (): { size: (s: unknown) => number; summary: (t: unknown) => string; widths: (t: unknown) => number[]; nodes: (r: unknown, fmt: (v: unknown) => string) => Array<{ label: string; kind: string; shrink: unknown }> } =>
      runInlineScript(`${regionOf("lz-causal")}; ${regionOf("lz-shrink")}; ({ size: lzShrinkSize, summary: lzShrinkSummary, widths: lzShrinkWidths, nodes: lzCausalNodes })`, {}) as ReturnType<typeof lib>;

    it("summarizes the journey as `40-char input -> ... -> minimal killer` and sizes the bars to the largest input", () => {
      const { size, summary, widths } = lib();
      expect(size(TRACE.initialFailure)).toBe(40);
      expect(size(TRACE.finalMinimal)).toBe(7);
      expect(size({ input: "n = -0" })).toBe(2);
      expect(summary(TRACE)).toBe("40-char input \u2192 \u2026 \u2192 minimal killer (7 chars) \u00b7 14 shrinks");
      expect(summary({ ...TRACE, steps: TRACE.steps.slice(0, 2), totalShrinks: 1, finalMinimal: { ...TRACE.finalMinimal, input: 'text = "x"' } })).toBe("40-char input \u2192 minimal killer (1 char) \u00b7 1 shrink");
      const w = widths(TRACE);
      expect(w[0]).toBe(100);
      expect(w.every((n) => n >= 6 && n <= 100)).toBe(true);
      expect([...w].sort((a, b) => b - a)).toEqual(w);
    });

    it("hangs the trace on the Counterexample Caught node only when the run recorded one", () => {
      const { nodes } = lib();
      const cx = { inputs: { text: "abc" }, shrinkTrace: TRACE };
      const withTrace = nodes({ success: true, attempts: 2, modernCode: "// ast-refine: attempt 2 blamed bitor0-trunc; rolled back bitor0-trunc (trunc-or0 -> off); x", events: [{ type: "counterexample_found", payload: { counterexample: cx } }], certificate: { rolledBack: [] } }, (v) => JSON.stringify(v));
      expect(withTrace[1]?.label).toBe('Counterexample Caught (text = "abc")');
      expect(withTrace[1]?.shrink).toEqual(TRACE);
      expect(withTrace.filter((n) => n.shrink)).toHaveLength(1);
      const without = nodes({ success: true, attempts: 2, modernCode: "x", events: [{ type: "counterexample_found", payload: { counterexample: { inputs: { text: "abc" } } } }], certificate: { rolledBack: ["r"] } }, (v) => JSON.stringify(v));
      expect(without[1]?.shrink).toBeNull();
      const noRollback = nodes({ success: true, attempts: 1, modernCode: "x", events: [], certificate: { rolledBack: [] } }, (v) => JSON.stringify(v));
      expect(noRollback.map((n) => n.label)).toEqual(["AST Lifted", "Exorcist Fuzzed", "Zero Divergences", "100% Exact Parity"]);
      expect(noRollback.every((n) => n.shrink === undefined)).toBe(true);
    });

    it("renders a collapsed `Shrink Trace (N steps)` toggle that opens and closes the waterfall", () => {
      const script = [...pageHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((s) => s.includes("Judge Playground: Self-Healing Matrix")) ?? "";
      expect(script.length).toBeGreaterThan(1000);
      const doc = new FakeDocument();
      for (const id of ["causalStrip", "cxDraft", "cxInput", "cxLegacy", "cxReason", "healingMatrix", "legacyCode", "matrixDiff", "matrixDiffStats", "matrixDraft", "matrixFinal", "matrixFinalTitle", "matrixRules", "matrixSummary", "modernOut", "presetSelect", "probeBtn", "probeCard", "probeChips", "probeInputs", "probeModernSide", "probeNaiveMeta", "probeNaiveSide", "probeResults", "probeStatus", "probeVerdict", "schemaJson", "shrinkWaterfall"]) {
        const el = doc.element("div", id);
        Object.assign(el, { querySelectorAll: () => [] });
      }
      const strip = doc.getElementById("causalStrip") as FakeElement;
      const wf = doc.getElementById("shrinkWaterfall") as FakeElement;
      strip.hidden = true;
      wf.hidden = true;
      const win: Record<string, unknown> = {};
      runInlineScript(script, { document: doc, window: win, fetch: () => Promise.reject(new Error("no network in this test")), CustomEvent: class {} });
      const ui = win["LazarusUI"] as { onResult(r: unknown): void; onRunStart(): void };
      ui.onResult({
        success: true,
        attempts: 2,
        modernCode: "// ast-refine: attempt 2 blamed bitor0-trunc; rolled back bitor0-trunc (trunc-or0 -> off); counterexample {}\nx",
        events: [{ type: "counterexample_found", payload: { counterexample: { inputs: { text: "xxxxxxx" }, shrinkTrace: TRACE } } }],
        certificate: { rolledBack: ["| 0 \u2192 Math.trunc(x) || 0"] },
      });
      expect(strip.hidden).toBe(false);
      const find = (el: FakeElement, pick: (e: FakeElement) => boolean): FakeElement | undefined => (pick(el) ? el : el.children.map((c) => find(c, pick)).find((x) => x !== undefined));
      const toggle = find(strip, (e) => e.id === "shrinkToggle");
      expect(toggle?.textContent).toBe("Shrink Trace (4 steps)");
      expect(toggle?.getAttribute("aria-expanded")).toBe("false");
      expect(toggle?.getAttribute("aria-controls")).toBe("shrinkWaterfall");
      // The toggle lives on the counterexample node, which is the second node.
      const nodes = strip.children.filter((c) => c.className.startsWith("causal-node"));
      expect(nodes[1]?.textContent).toContain("Counterexample Caught");
      expect(find(nodes[1] as FakeElement, (e) => e === toggle)).toBe(toggle);
      expect(nodes.filter((n) => find(n, (e) => e === toggle) !== undefined)).toHaveLength(1);
      // Collapsed by default: nothing rendered, not visible.
      expect(wf.hidden).toBe(true);
      expect(wf.children).toHaveLength(0);
      toggle?.click();
      expect(wf.hidden).toBe(false);
      expect(toggle?.getAttribute("aria-expanded")).toBe("true");
      expect(wf.children[0]?.textContent).toBe("Shrink Trace \u00b7 40-char input \u2192 \u2026 \u2192 minimal killer (7 chars) \u00b7 14 shrinks");
      const rows = wf.children.filter((c) => c.className.startsWith("sw-row"));
      expect(rows).toHaveLength(4);
      expect(rows.map((r) => r.children[0]?.textContent)).toEqual(["#0", "#3", "#9", "#14"]);
      expect(rows[0]?.children[2]?.textContent).toBe(`text = "${"x".repeat(40)}"`);
      expect(rows[3]?.className).toContain("minimal");
      expect(rows[3]?.children[3]?.textContent).toBe("legacy -2147483648 \u00b7 draft 2147483648");
      expect(rows[0]?.children[1]?.children[0]?.style["width"]).toBe("100%");
      toggle?.click();
      expect(wf.hidden).toBe(true);
      expect(toggle?.getAttribute("aria-expanded")).toBe("false");
      // A new result starts collapsed again, and a run without a trace has no toggle.
      toggle?.click();
      ui.onResult({ success: true, attempts: 2, modernCode: "x", events: [{ type: "counterexample_found", payload: { counterexample: { inputs: { n: 1 } } } }], certificate: { rolledBack: ["r"] } });
      expect(wf.hidden).toBe(true);
      expect(find(strip, (e) => e.id === "shrinkToggle")).toBeUndefined();
      ui.onResult({ success: true, attempts: 1, modernCode: "x", events: [], certificate: { rolledBack: [] } });
      expect(find(strip, (e) => e.id === "shrinkToggle")).toBeUndefined();
    });

    it("ships the waterfall element after the strip, hidden, and the styles", () => {
      expect(html).toContain('<div id="shrinkWaterfall" class="shrink-waterfall" role="region" aria-label="Shrink Trace waterfall" hidden></div>');
      expect(html.indexOf('id="causalStrip"')).toBeLessThan(html.indexOf('id="shrinkWaterfall"'));
      expect(html.indexOf('id="shrinkWaterfall"')).toBeLessThan(html.indexOf('id="healingMatrix"'));
      expect(html).toContain(".shrink-waterfall[hidden] { display: none; }");
      expect(html).toContain('toggle.textContent = "Shrink Trace (" + n.shrink.steps.length + " step"');
    });
  });

  describe("Rule Blame X-Ray", () => {
    const LEGACY = "\n\nvar h = 0;\nfor (var i = 0; i < text.length; i++) {\n  h = (h * 31 + text.charCodeAt(i)) | 0;\n}\nh;\n";
    const MODERN = "// Resurrected by Lazarus Necromancer (attempt 2)\n// ast-rules: var-scoping=let-const bitor0-trunc=off\nlet h = 0;\nfor (let i = 0; i < text.length; i++) {\n  h = h * 31 + text.charCodeAt(i) | 0;\n}\nh;";
    // Blame as the server sends it, with legacy lines counted on the untrimmed text (2 blank lines first).
    const BLAME = [
      { rule: "var-scoping", status: "applied", legacyLines: [3, 4], resurrectedLines: [3, 4], sites: 2, reason: "`var` became block-scoped `let`/`const` at 2 sites; the Exorcist found no divergence." },
      { rule: "bitor0-trunc", status: "rolled-back", legacyLines: [5], resurrectedLines: [5], sites: 1, reason: "Rolled back: `x | 0` became `Math.trunc(x) || 0` was blamed for the counterexample text = \"abcdefg\".", counterexample: { attempt: 1, input: 'text = "abcdefg"', legacyOutput: "-1", modernOutput: "2" } },
    ];
    // The page's own renderDiff and diff algorithm, so the rows are exactly what the Studio draws.
    const renderDiff = (doc: FakeDocument): ((container: FakeElement, a: string, b: string, stats: FakeElement | null, expand?: boolean) => void) => {
      const start = html.indexOf("/** Renders a diff with line numbers");
      const end = html.indexOf("window.LazarusDiff = {");
      expect(start).toBeGreaterThan(0);
      return runInlineScript(`${regionOf("lz-diff")}\n${html.slice(start, end)}; renderDiff`, { document: doc }) as ReturnType<typeof renderDiff>;
    };
    interface Rig {
      doc: FakeDocument;
      xray: { setBlame(l: unknown): void; toggle(r: string): void; clear(): void; register(el: FakeElement, rule: string): void; has(r: string): boolean; active(): string | null };
      bar: FakeElement;
      chips: FakeElement;
      callout: FakeElement;
      diffBlock: FakeElement;
      diff: FakeElement;
      toggleBtn: FakeElement;
    }
    function rig(legacy = LEGACY, modern = MODERN): Rig {
      const doc = new FakeDocument();
      const bar = doc.element("div", "xrayBar");
      const chips = doc.element("span", "xrayChips");
      const callout = doc.element("div", "xrayCallout");
      const block = doc.element("div", "legacyDiffBlock");
      const diff = doc.element("div", "legacyDiff");
      const stats = doc.element("span", "legacyDiffStats");
      const toggleBtn = doc.element("button", "legacyDiffToggle");
      block.hidden = true;
      const make = runInlineScript(`${regionOf("lz-xray")}; lzMakeXray`, {}) as (env: unknown) => Rig["xray"];
      const xray = make({ bar, chips, callout, diffBlock: block, diffEl: diff, statsEl: stats, toggle: toggleBtn, legacyText: () => legacy, modernText: () => modern, renderDiff: renderDiff(doc), createEl: (t: string) => doc.createElement(t) });
      return { doc, xray, bar, chips, callout, diffBlock: block, diff, toggleBtn } as unknown as Rig;
    }
    const marked = (r: Rig, cls: string): string[] => r.diff.children.filter((row) => row.className.split(/\s+/).includes(cls)).map((row) => `${row.children[0]?.textContent ?? ""}|${row.children[1]?.textContent ?? ""}`);

    it("computes the lines to mark and the one-line callout, shifting legacy lines by the trimmed blank lines", () => {
      const { marks, leading } = runInlineScript(`${regionOf("lz-xray")}; ({ marks: lzXrayMarks, leading: lzXrayLeading })`, {}) as { marks: (e: unknown, l: number) => { kind: string; legacy: number[]; modern: number[]; callout: string }; leading: (t: string) => number };
      expect(leading(LEGACY)).toBe(2);
      expect(leading("var a;")).toBe(0);
      expect(leading("  \n\t\nvar a;")).toBe(2);
      const m = marks(BLAME[1], 2);
      expect(m).toMatchObject({ kind: "rolled-back", legacy: [3], modern: [5] });
      expect(m.callout).toBe('bitor0-trunc (rolled back): Rolled back: `x | 0` became `Math.trunc(x) || 0` was blamed for the counterexample text = "abcdefg". [legacy line 3 \u2192 resurrected line 5]');
      expect(marks(BLAME[0], 2)).toMatchObject({ kind: "applied", legacy: [1, 2], modern: [3, 4] });
      expect(marks({ rule: "r", status: "applied", legacyLines: [1], resurrectedLines: [], reason: "why" }, 0).callout).toBe("r (applied): why [legacy line 1]");
      expect(marks({ rule: "r", status: "applied", legacyLines: [], resurrectedLines: [], reason: "why" }, 0).callout).toBe("r (applied): why");
    });

    it("renders keyboard-accessible button chips, one per rule, hidden when there is no blame", () => {
      const r = rig();
      r.xray.setBlame(BLAME);
      expect(r.bar.hidden).toBe(false);
      expect(r.chips.children.map((c) => c.tagName)).toEqual(["button", "button"]);
      expect(r.chips.children.map((c) => c.textContent)).toEqual(["var-scoping", "bitor0-trunc \u00b7 rolled back"]);
      expect(r.chips.children.map((c) => c.className)).toEqual(["chip-rule xray-chip xray-applied", "chip-rule xray-chip xray-rolled-back"]);
      expect(r.chips.children.map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
      expect(r.chips.children.every((c) => (c as unknown as { type: string }).type === "button")).toBe(true);
      expect(r.chips.children[1]?.title).toContain("blamed for the counterexample");
      expect(r.xray.has("bitor0-trunc")).toBe(true);
      expect(r.xray.has("function-arrow")).toBe(false);
      r.xray.setBlame([]);
      expect(r.bar.hidden).toBe(true);
      expect(r.chips.children).toHaveLength(0);
      r.xray.setBlame(undefined);
      expect(r.bar.hidden).toBe(true);
    });

    it("highlights the exact lines of an applied rule in green, opens the diff, and shows the callout", () => {
      const r = rig();
      r.xray.setBlame(BLAME);
      expect(r.diffBlock.hidden).toBe(true);
      r.chips.children[0]?.click();
      expect(r.diffBlock.hidden).toBe(false);
      expect(r.toggleBtn.getAttribute("aria-pressed")).toBe("true");
      expect(r.xray.active()).toBe("var-scoping");
      // Legacy lines 1-2 of the trimmed text are `var h = 0;` and `for (var i ...`; their replacements are lines 3-4 of the candidate.
      expect(marked(r, "xray-applied")).toEqual(["1|", "2|", "|3", "|4"]);
      expect(marked(r, "xray-rolled-back")).toEqual([]);
      expect(r.callout.hidden).toBe(false);
      expect(r.callout.className).toBe("xray-callout applied");
      expect(r.callout.textContent).toContain("var-scoping (applied): `var` became block-scoped");
      expect(r.callout.textContent).toContain("[legacy lines 1, 2 \u2192 resurrected lines 3, 4]");
      expect(r.chips.children.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    });

    it("highlights a rolled-back rule in amber on the lines that kept the legacy `| 0`, with its counterexample reason", () => {
      const r = rig();
      r.xray.setBlame(BLAME);
      r.chips.children[1]?.click();
      // The kept `| 0` line is printed without its redundant parentheses, so it is a removed row (old 3) and an added row (new 5).
      expect(marked(r, "xray-rolled-back")).toEqual(["3|", "|5"]);
      expect(marked(r, "xray-applied")).toEqual([]);
      expect(r.callout.className).toBe("xray-callout rolled-back");
      expect(r.callout.textContent).toContain("bitor0-trunc (rolled back): Rolled back: `x | 0` became");
      expect(r.callout.textContent).toContain("[legacy line 3 \u2192 resurrected line 5]");
    });

    it("selecting another chip moves the highlight; selecting the active chip again clears it and the callout", () => {
      const r = rig();
      r.xray.setBlame(BLAME);
      r.chips.children[0]?.click();
      r.chips.children[1]?.click();
      expect(marked(r, "xray-applied")).toEqual([]);
      expect(marked(r, "xray-rolled-back")).toEqual(["3|", "|5"]);
      expect(r.chips.children.map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
      r.chips.children[1]?.click();
      expect(r.xray.active()).toBeNull();
      expect(marked(r, "xray-applied")).toEqual([]);
      expect(marked(r, "xray-rolled-back")).toEqual([]);
      expect(r.callout.hidden).toBe(true);
      expect(r.callout.textContent).toBe("");
      expect(r.chips.children.map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
      // The diff was closed before the first click, so it is closed again.
      expect(r.diffBlock.hidden).toBe(true);
      expect(r.toggleBtn.getAttribute("aria-pressed")).toBe("false");
    });

    it("keeps an already-open diff open, and goes back to its collapsed view when cleared", () => {
      const r = rig();
      r.diffBlock.hidden = false;
      r.xray.setBlame(BLAME);
      r.xray.toggle("var-scoping");
      expect(r.diff.children.some((row) => row.className.includes("d-gap"))).toBe(false);
      r.xray.clear();
      expect(r.diffBlock.hidden).toBe(false);
      expect(marked(r, "xray-applied")).toEqual([]);
    });

    it("registers external chips (the Self-Healing Matrix) so they share the pressed state", () => {
      const r = rig();
      r.xray.setBlame(BLAME);
      const matrixChip = r.doc.createElement("button");
      r.xray.register(matrixChip, "bitor0-trunc");
      expect(matrixChip.getAttribute("aria-pressed")).toBe("false");
      r.xray.toggle("bitor0-trunc");
      expect(matrixChip.getAttribute("aria-pressed")).toBe("true");
      r.xray.toggle("var-scoping");
      expect(matrixChip.getAttribute("aria-pressed")).toBe("false");
      r.xray.toggle("not-a-rule");
      expect(r.xray.active()).toBe("var-scoping");
    });

    it("a new run or result resets the bar, the highlight and the diff it opened", () => {
      const r = rig();
      r.xray.setBlame(BLAME);
      r.xray.toggle("var-scoping");
      expect(r.diffBlock.hidden).toBe(false);
      r.xray.setBlame([]);
      expect(r.diffBlock.hidden).toBe(true);
      expect(r.bar.hidden).toBe(true);
      expect(r.callout.hidden).toBe(true);
      expect(r.xray.active()).toBeNull();
    });

    it("ships the bar markup, the row styles, and wires the chips of the Self-Healing Matrix", () => {
      expect(html).toContain('<div id="xrayBar" class="xray-bar" hidden>');
      expect(html).toContain('<div id="xrayCallout" class="xray-callout" role="status" aria-live="polite" hidden></div>');
      expect(html).toContain(".d-row.xray-applied { box-shadow: inset 3px 0 0 var(--emerald);");
      expect(html).toContain(".d-row.xray-rolled-back { box-shadow: inset 3px 0 0 var(--amber);");
      expect(html).toContain("button.xray-chip:focus-visible { outline: 2px solid var(--violet);");
      expect(html).toContain('chip("blamed", "AST rule blamed: " + refine.blamed, refine.blamed)');
      expect(html).toContain('chips.append(chip("active", p[0] + " \\u00b7 " + p[1], p[0]))');
      expect(html).toContain('document.addEventListener("lazarus:result", (e) => { const r = e.detail || {}; xray.setBlame(r.success ? r.ruleBlame : []); });');
      expect(html.indexOf('id="xrayBar"')).toBeLessThan(html.indexOf('id="healingMatrix"'));
      expect(html.indexOf('id="causalStrip"')).toBeLessThan(html.indexOf('id="xrayBar"'));
    });
  });

  it("ships Preset 12 and Preset 13 in the Tab 1 dropdown and a Promise-chain note, without a new tab", () => {
    expect(html).toContain('label: "Preset 12: ES5 Inheritance (Object.create + arguments.apply -> class extends + rest/spread)"');
    expect(html).toContain('label: "Preset 13: Promise Chain (.then().catch() -> async/await try/catch)"');
    expect(html).toContain('value: "legacySubclassMeter"');
    expect(html).toContain('value: "legacyPromiseChain"');
    expect(html).toContain('a.kind === "promise-chain" ? "Promise chain \\u2192 async/await. " : "Error-first callback \\u2192 async/await. "');
    expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    const pane = html.slice(html.indexOf('<div class="studio-pane" id="pane-single"'), html.indexOf('<div class="studio-pane" id="pane-graph"'));
    expect(pane).toContain('id="xrayBar"');
    expect(pane).toContain('id="shrinkWaterfall"');
  });

  it("keeps Tab 3 Red-Team byte-identical (the three SHA-256 invariants) and shows the live Kiro Specs count", () => {
    const between = (a: string, b: string): string => {
      const s = html.indexOf(a);
      const e = html.indexOf(b, s + a.length);
      expect(s).toBeGreaterThan(0);
      expect(e).toBeGreaterThan(s);
      return html.slice(s, e);
    };
    expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html).toContain(SPEC_BADGE);
    const tab3 = between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"');
    expect(tab3).not.toMatch(/xray|shrink|ruleBlame|legacySubclassMeter|legacyPromiseChain/i);
  });
});

describe("V16 Zero-Trust offline verify, Verify Bundle drawer and SARIF Risk Explorer (shipped scripts, minimal DOM)", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
  const server = createWebServer();
  let baseUrl = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 10));
  };
  const LEGACY = "function half(n) { return (n / 2) | 0; }";
  const MODERN = "export function half(n: number): number {\n  return Math.trunc(n / 2) || 0;\n}\n";
  const sign = (): SignatureBlock => signCertificate({ legacySource: LEGACY, resurrectedSource: MODERN, paritySummary: "100/100 identical", mutantsKilled: 5, tscStrictErrors: 0, issuedAt: "2025-01-01T00:00:00.000Z" });
  const flipFirst = (text: string): string => `${text.slice(0, 7)}${text[7] === "a" ? "b" : "a"}${text.slice(8)}`;
  type Verdict = { supported: boolean; valid?: boolean; reason?: string; expectedDigest?: string; actualDigest?: string; keyId?: string };
  const offline = (subtle: unknown): ((sig: unknown, code: string) => Promise<Verdict>) => {
    const fn = runInlineScript(`${regionOf("lz-sig")}; lzOfflineVerify`, { window: {}, document: new FakeDocument() }) as (s: unknown, sig: unknown, code: string) => Promise<Verdict>;
    return (sig, code) => fn(subtle, sig, code);
  };
  const asSig = (b: SignatureBlock): Record<string, unknown> => ({ payload: b.payload, signatureB64: b.signatureB64, publicKeyPem: b.publicKeyPem, keyId: b.keyId });

  describe("lz-sig offline verification (node WebCrypto Ed25519, same verdicts as the server)", () => {
    it("accepts the signed code and agrees with the server verifier", async () => {
      const block = sign();
      const v = await offline(webcrypto.subtle)(asSig(block), MODERN);
      expect(v).toMatchObject({ supported: true, valid: true, keyId: block.keyId, expectedDigest: block.payload.resurrectedSha256, actualDigest: block.payload.resurrectedSha256 });
      expect(verifyCertificate({ payload: block.payload, signatureB64: block.signatureB64, publicKeyPem: block.publicKeyPem, resurrectedCode: MODERN }).valid).toBe(true);
    });
    it("verifies CRLF text as the LF text that was signed", async () => {
      expect((await offline(webcrypto.subtle)(asSig(sign()), MODERN.replace(/\n/g, "\r\n"))).valid).toBe(true);
    });
    it("rejects a 1-byte change with the server's reason and digests", async () => {
      const block = sign();
      const tampered = flipFirst(MODERN);
      const v = await offline(webcrypto.subtle)(asSig(block), tampered);
      const server = verifyCertificate({ payload: block.payload, signatureB64: block.signatureB64, publicKeyPem: block.publicKeyPem, resurrectedCode: tampered });
      expect(v).toMatchObject({ supported: true, valid: false, expectedDigest: server.expectedDigest, actualDigest: server.actualDigest });
      expect(v.reason).toMatch(/^Digest mismatch/);
      expect(server.valid).toBe(false);
    });
    it("rejects an altered signature, a rewritten payload digest, a foreign key and malformed input", async () => {
      const block = sign();
      const run = offline(webcrypto.subtle);
      const sigBytes = Buffer.from(block.signatureB64, "base64");
      sigBytes[0] = (sigBytes[0] ?? 0) ^ 1;
      expect((await run({ ...asSig(block), signatureB64: sigBytes.toString("base64") }, MODERN)).reason).toMatch(/^Signature mismatch/);
      const rewritten = { ...block.payload, resurrectedSha256: sha(flipFirst(MODERN)) };
      expect((await run({ ...asSig(block), payload: rewritten }, flipFirst(MODERN))).reason).toMatch(/^Signature mismatch/);
      const foreign = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
      expect((await run({ ...asSig(block), publicKeyPem: foreign }, MODERN)).valid).toBe(false);
      expect(await run({ ...asSig(block), payload: { nope: 1 } }, MODERN)).toMatchObject({ supported: true, valid: false, reason: "Invalid certificate payload" });
      expect(await run({ ...asSig(block), publicKeyPem: "not a pem" }, MODERN)).toMatchObject({ supported: true, valid: false, reason: "Invalid Ed25519 public key" });
    });
    it("reports supported:false when WebCrypto is missing or has no Ed25519, so the caller can fall back", async () => {
      const block = asSig(sign());
      expect((await offline(undefined)(block, MODERN)).supported).toBe(false);
      expect((await offline({})(block, MODERN)).supported).toBe(false);
      const noEd = {
        digest: (a: string, d: Uint8Array<ArrayBuffer>) => webcrypto.subtle.digest(a, d),
        verify: () => Promise.resolve(true),
        importKey: () => Promise.reject(Object.assign(new Error("Unrecognized name"), { name: "NotSupportedError" })),
      };
      expect((await offline(noEd)(block, MODERN)).supported).toBe(false);
    });
  });

  describe("signatureRow: the Verified Offline pill and the API fallback", () => {
    type Rig = { row: FakeElement; find: (id: string) => FakeElement; calls: string[]; window: Record<string, unknown> };
    const rig = (window: Record<string, unknown>, block: SignatureBlock = sign(), fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>): Rig => {
      const calls: string[] = [];
      const doc = new FakeDocument();
      const f = (url: string, init?: RequestInit): Promise<Response> => {
        calls.push(url);
        return (fetchImpl ?? ((u: string, i?: RequestInit) => fetch(`${baseUrl}${u}`, i)))(url, init);
      };
      const signatureRow = runInlineScript(`${regionOf("lz-sig")}; signatureRow`, { document: doc, window, fetch: f, Uint8Array }) as (sig: unknown) => FakeElement;
      const row = signatureRow(asSig(block));
      const find = (id: string): FakeElement => {
        const walk = (el: FakeElement): FakeElement | undefined => (el.id === id ? el : el.children.map(walk).find((x) => x !== undefined));
        const hit = walk(row);
        if (hit === undefined) throw new Error(`no #${id}`);
        return hit;
      };
      return { row, find, calls, window };
    };
    it("verifies in the browser with no request, shows the pill, and fails cleanly on a 1-byte tamper", async () => {
      const r = rig({ crypto: webcrypto, lastResurrectedCode: MODERN });
      await settle();
      expect(r.find("certSigBadge").textContent).toBe("Ed25519 Signed \u00b7 VERIFIED");
      expect(r.find("certOfflinePill").hidden).toBe(false);
      expect(r.find("certOfflinePill").textContent).toBe("Verified Offline (Browser WebCrypto)");
      r.find("certTamperBtn").click();
      await settle();
      expect(r.find("certSigBadge").textContent).toBe("TAMPER DETECTED (Digest / Signature Mismatch)");
      expect(r.find("certOfflinePill").textContent).toBe("Offline check failed (Browser WebCrypto)");
      expect(r.find("certOfflinePill").className).toContain("tamper");
      expect(r.find("certRestoreBtn").hidden).toBe(false);
      r.find("certRestoreBtn").click();
      await settle();
      expect(r.find("certSigBadge").textContent).toBe("Ed25519 Signed \u00b7 VERIFIED");
      expect(r.find("certOfflinePill").textContent).toBe("Verified Offline (Browser WebCrypto)");
      expect(r.calls).toEqual([]);
    });
    it("falls back to POST /api/verify-certificate when there is no WebCrypto, with no offline pill", async () => {
      const r = rig({ lastResurrectedCode: MODERN });
      await settle();
      expect(r.calls).toEqual(["/api/verify-certificate"]);
      expect(r.find("certSigBadge").textContent).toBe("Ed25519 Signed \u00b7 VERIFIED");
      expect(r.find("certOfflinePill").hidden).toBe(true);
    });
    it("falls back to the API when this WebCrypto has no Ed25519", async () => {
      const noEd = { subtle: { digest: webcrypto.subtle.digest.bind(webcrypto.subtle), verify: () => Promise.resolve(false), importKey: () => Promise.reject(Object.assign(new Error("x"), { name: "NotSupportedError" })) } };
      const r = rig({ crypto: noEd, lastResurrectedCode: MODERN });
      await settle();
      expect(r.calls).toEqual(["/api/verify-certificate"]);
      expect(r.find("certSigBadge").textContent).toBe("Ed25519 Signed \u00b7 VERIFIED");
      expect(r.find("certOfflinePill").hidden).toBe(true);
    });
    it("never retries a real offline failure on the server", async () => {
      const r = rig({ crypto: webcrypto, lastResurrectedCode: flipFirst(MODERN) });
      await settle();
      expect(r.calls).toEqual([]);
      expect(r.find("certSigBadge").textContent).toBe("TAMPER DETECTED (Digest / Signature Mismatch)");
    });
    it("tamper with no WebCrypto fails through the API too", async () => {
      const r = rig({ lastResurrectedCode: MODERN });
      await settle();
      r.find("certTamperBtn").click();
      await settle();
      expect(r.calls).toEqual(["/api/verify-certificate", "/api/verify-certificate"]);
      expect(r.find("certSigBadge").textContent).toBe("TAMPER DETECTED (Digest / Signature Mismatch)");
    });
  });

  describe("Verify Bundle drawer", () => {
    type Bundle = { classify: (f: Array<{ name: string }>) => Record<string, unknown>; read: (t: string) => Record<string, unknown>; pick: (c: Array<{ name: string }>, s: string) => { name: string } | undefined };
    const pure = (): Bundle => {
      const o = runInlineScript(`${regionOf("lz-bundle")}; ({ classify: lzClassifyBundleFiles, read: lzReadCertificateJson, pick: lzPickSubject })`, {}) as Bundle;
      return o;
    };
    it("classifies a lone zip, certificate.json + code, and rejects everything else with a reason", () => {
      const { classify } = pure();
      expect(classify([{ name: "half.zip" }])).toMatchObject({ kind: "zip" });
      expect(classify([{ name: "certificate.json" }, { name: "resurrected.ts" }])).toMatchObject({ kind: "files" });
      expect(classify([{ name: "x.zip" }, { name: "y.zip" }]).error).toMatch(/one \.zip on its own/);
      expect(classify([{ name: "resurrected.ts" }]).error).toMatch(/certificate\.json/);
      expect(classify([{ name: "certificate.json" }]).error).toMatch(/resurrected \.ts/);
      expect(classify([]).error).toBe("Nothing was selected.");
    });
    it("reads certificate.json and picks the file it names", () => {
      const { read, pick } = pure();
      const block = sign();
      const text = JSON.stringify({ format: "lazarus-certificate/v1", algorithm: "Ed25519", ...asSig(block), subjectFile: "resurrected.ts" });
      expect(read(text)).toMatchObject({ subjectFile: "resurrected.ts" });
      expect(read("{")).toEqual({ error: "certificate.json is not valid JSON." });
      expect(read(JSON.stringify({ format: "other" })).error).toMatch(/not a Lazarus certificate/);
      expect(read(JSON.stringify({ format: "lazarus-certificate/v1", algorithm: "Ed25519" })).error).toMatch(/missing/);
      expect(pick([{ name: "a.ts" }, { name: "dir/resurrected.ts" }], "resurrected.ts")?.name).toBe("dir/resurrected.ts");
      expect(pick([{ name: "only.ts" }], "resurrected.ts")?.name).toBe("only.ts");
      expect(pick([{ name: "a.ts" }, { name: "b.ts" }], "resurrected.ts")).toBeUndefined();
    });
    type FakeFile = { name: string; size: number; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> };
    const file = (name: string, data: string | Buffer): FakeFile => {
      const buf = Buffer.from(data);
      return { name, size: buf.length, text: () => Promise.resolve(buf.toString("utf8")), arrayBuffer: () => Promise.resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)) };
    };
    const drawer = (win: Record<string, unknown>) => {
      const doc = new FakeDocument();
      const els: Record<string, FakeElement & { focus?: () => void }> = {};
      for (const [tag, id] of [["button", "verifyBtn"], ["aside", "verifyDrawer"], ["div", "verifyScrim"], ["button", "verifyClose"], ["label", "verifyDrop"], ["input", "verifyFiles"], ["div", "verifyResult"]] as const) {
        const e = doc.element(tag, id) as FakeElement & { focus?: () => void };
        e.focus = () => undefined;
        els[id] = e;
      }
      els["verifyDrawer"]!.hidden = true;
      els["verifyScrim"]!.hidden = true;
      const script = inlineScripts.find((s) => s.includes("lz-bundle:start")) ?? "";
      runInlineScript(script, { document: doc, window: win, fetch: (u: string, i?: RequestInit) => fetch(`${baseUrl}${u}`, i), Blob, URL, Array, Uint8Array });
      const verify = (win["LazarusVerifyBundle"] as { verifyFiles: (f: FakeFile[]) => Promise<void> }).verifyFiles;
      return { els, verify, doc };
    };
    const winWithCrypto = (): Record<string, unknown> => {
      const win: Record<string, unknown> = { crypto: webcrypto };
      runInlineScript(`${regionOf("lz-sig")}; 0`, { document: new FakeDocument(), window: win, fetch: () => Promise.reject(new Error("no")), Uint8Array });
      return win;
    };
    it("opens from the header button, closes on the scrim and Escape, and is not a tab", () => {
      const { els, doc } = drawer({});
      els["verifyBtn"]!.click();
      expect(els["verifyDrawer"]!.hidden).toBe(false);
      els["verifyScrim"]!.click();
      expect(els["verifyDrawer"]!.hidden).toBe(true);
      els["verifyBtn"]!.click();
      doc.dispatchEvent({ type: "keydown", key: "Escape" });
      expect(els["verifyDrawer"]!.hidden).toBe(true);
    });
    it("reports VERIFIED then TAMPER DETECTED for a real export zip, through the server", async () => {
      const res = await fetch(`${baseUrl}/api/export-zip`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ specimenName: "half", legacyCode: LEGACY, modernCode: "Math.trunc(n / 2) || 0", schema: { n: "integer" }, fuzzRuns: 50 }) });
      const zip = Buffer.from(await res.arrayBuffer());
      const { els, verify } = drawer({});
      await verify([file("half.zip", zip)]);
      expect(els["verifyResult"]!.textContent).toContain("VERIFIED");
      expect(els["verifyResult"]!.className).toContain("pass");
      expect(els["verifyResult"]!.textContent).toContain("resurrected.ts");
      const tampered = createZip(readZip(zip).map((e) => ({ name: e.name, data: e.name === "resurrected.ts" ? Buffer.from(e.data.toString("utf8").replace("trunc", "truns")) : e.data })));
      await verify([file("half.zip", tampered)]);
      expect(els["verifyResult"]!.textContent).toContain("TAMPER DETECTED");
      expect(els["verifyResult"]!.className).toContain("fail");
      expect(els["verifyResult"]!.textContent).toContain("Digest mismatch");
    }, 60_000);
    it("verifies certificate.json + resurrected.ts offline, and flags a changed byte", async () => {
      const block = sign();
      const cert = JSON.stringify({ format: "lazarus-certificate/v1", algorithm: "Ed25519", ...asSig(block), subjectFile: "resurrected.ts" });
      const { els, verify } = drawer(winWithCrypto());
      await verify([file("certificate.json", cert), file("resurrected.ts", MODERN)]);
      expect(els["verifyResult"]!.textContent).toContain("VERIFIED");
      expect(els["verifyResult"]!.textContent).toContain("Verified Offline (Browser WebCrypto): no request was made");
      await verify([file("certificate.json", cert), file("resurrected.ts", flipFirst(MODERN))]);
      expect(els["verifyResult"]!.textContent).toContain("TAMPER DETECTED");
      expect(els["verifyResult"]!.textContent).toContain("Digest mismatch");
    });
    it("explains what is missing instead of guessing", async () => {
      const { els, verify } = drawer(winWithCrypto());
      await verify([file("resurrected.ts", MODERN)]);
      expect(els["verifyResult"]!.textContent).toContain("CANNOT VERIFY");
      await verify([file("certificate.json", "{"), file("resurrected.ts", MODERN)]);
      expect(els["verifyResult"]!.textContent).toContain("not valid JSON");
    });
  });

  describe("SARIF Risk Explorer drawer", () => {
    it("groups findings by severity then rule id, and builds the request and file name", () => {
      const lib = runInlineScript(`${regionOf("lz-sarif")}; ({ group: lzGroupFindings, request: lzAuditRequest, file: LZ_SARIF_FILE, text: lzSarifText })`, {}) as { group: (f: unknown[]) => Array<{ severity: string; count: number; rules: Array<{ ruleId: string; findings: Array<{ line: number }> }> }>; request: (v: string, c: string) => unknown; file: string; text: (s: unknown) => string };
      const f = (ruleId: string, severity: string, uri: string, line: number): Record<string, unknown> => ({ ruleId, ruleName: ruleId, severity, uri, line });
      const groups = lib.group([f("LAZ003", "medium", "a.js", 2), f("LAZ002", "high", "b.js", 9), f("LAZ001", "high", "b.js", 3), f("LAZ001", "high", "a.js", 7)]);
      expect(groups.map((g) => [g.severity, g.count])).toEqual([["high", 3], ["medium", 1]]);
      expect(groups[0]?.rules.map((r) => r.ruleId)).toEqual(["LAZ001", "LAZ002"]);
      expect(groups[0]?.rules[0]?.findings.map((x) => x.line)).toEqual([7, 3]);
      expect(lib.group([])).toEqual([]);
      expect(lib.request("example:legacy-circular-ledger", "ignored")).toEqual({ example: "legacy-circular-ledger" });
      expect(lib.request("code", "var a;")).toEqual({ code: "var a;" });
      expect(lib.file).toBe("lazarus-report.sarif");
      expect(lib.text({ a: 1 })).toBe('{\n  "a": 1\n}\n');
    });
    it("runs an example audit, shows 7 rule chips and grouped findings, expands a snippet and downloads lazarus-report.sarif", async () => {
      const doc = new FakeDocument();
      const els: Record<string, FakeElement & { focus?: () => void }> = {};
      for (const [tag, id] of [["button", "sarifBtn"], ["aside", "sarifDrawer"], ["div", "sarifScrim"], ["button", "sarifClose"], ["select", "sarifSource"], ["button", "sarifRun"], ["button", "sarifDownload"], ["div", "sarifSummary"], ["div", "sarifChips"], ["div", "sarifList"], ["textarea", "legacyCode"]] as const) {
        const e = doc.element(tag, id) as FakeElement & { focus?: () => void };
        e.focus = () => undefined;
        els[id] = e;
      }
      els["sarifDrawer"]!.hidden = true;
      els["sarifScrim"]!.hidden = true;
      els["sarifDownload"]!.disabled = true;
      els["sarifSource"]!.value = "example:legacy-circular-ledger";
      const blobs: Blob[] = [];
      const made: Array<{ href: string; download: string; clicked: boolean }> = [];
      doc.createElement = (tag: string): FakeElement => {
        const e = new FakeElement(tag);
        if (tag === "a") {
          const rec = { href: "", download: "", clicked: false };
          made.push(rec);
          Object.defineProperty(e, "href", { get: () => rec.href, set: (v: string) => { rec.href = v; } });
          Object.defineProperty(e, "download", { get: () => rec.download, set: (v: string) => { rec.download = v; } });
          e.click = () => { rec.clicked = true; };
        }
        return e;
      };
      const win: Record<string, unknown> = {};
      const url = { createObjectURL: (b: Blob) => { blobs.push(b); return "blob:fake"; }, revokeObjectURL: () => undefined };
      const script = inlineScripts.find((s) => s.includes("lz-sarif:start")) ?? "";
      runInlineScript(script, { document: doc, window: win, fetch: (u: string, i?: RequestInit) => fetch(`${baseUrl}${u}`, i), Blob, URL: url, Array, Uint8Array });
      els["sarifBtn"]!.click();
      expect(els["sarifDrawer"]!.hidden).toBe(false);
      els["sarifRun"]!.click();
      for (let i = 0; i < 200 && els["sarifRun"]!.disabled; i++) await new Promise((r) => setTimeout(r, 25));
      expect(els["sarifSummary"]!.textContent).toMatch(/^legacy-circular-ledger: \d+ findings?/);
      expect(els["sarifChips"]!.children).toHaveLength(7);
      expect(els["sarifChips"]!.textContent).toContain("LAZ001");
      expect(els["sarifList"]!.textContent).toContain("High");
      expect(els["sarifDownload"]!.disabled).toBe(false);
      const button = els["sarifList"]!.querySelector(".sarif-finding");
      expect(button).not.toBeNull();
      const detail = button!.parent!.children[button!.parent!.children.indexOf(button!) + 1]!;
      expect(detail.hidden).toBe(true);
      button!.click();
      expect(detail.hidden).toBe(false);
      expect(detail.textContent).toContain("Fix: ");
      els["sarifDownload"]!.click();
      expect(made[0]).toMatchObject({ download: "lazarus-report.sarif", clicked: true, href: "blob:fake" });
      const sarif = JSON.parse(await blobs[0]!.text()) as { version: string; runs: unknown[] };
      expect(sarif.version).toBe("2.1.0");
      expect(sarif.runs).toHaveLength(1);
    }, 30_000);
  });

  describe("page structure and scope", () => {
    it("adds two header buttons and two hidden drawers, no 4th tab, and unique ids", () => {
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
      for (const id of ["verifyBtn", "sarifBtn", "verifyDrawer", "sarifDrawer", "verifyDrop", "sarifRun", "sarifDownload"]) expect(html).toContain(`id="${id}"`);
      expect(html).toContain('offline.id = "certOfflinePill"');
      expect(html.indexOf('id="sarifBtn"')).toBeLessThan(html.indexOf('id="dnaBtn"'));
      expect(html).toMatch(/id="verifyDrawer"[^>]*\shidden>/);
      expect(html).toMatch(/id="sarifDrawer"[^>]*\shidden>/);
      expect(html).toContain("Download .sarif");
      const ids = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    });
    it("keeps Tab 3 Red-Team byte-identical, shows the live Kiro Specs count and adds no dependency", () => {
      const between = (a: string, b: string): string => {
        const s = html.indexOf(a);
        const e = html.indexOf(b, s + a.length);
        expect(s).toBeGreaterThan(0);
        expect(e).toBeGreaterThan(s);
        return html.slice(s, e);
      };
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(html).toContain(SPEC_BADGE);
      const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
      expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
    });
  });
});

describe("V17 UX polish: one drawer at a time, Escape, focus return, focus trap, busy states (shipped scripts, minimal DOM)", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  type Drawers = { register(name: string, api: { isOpen(): boolean; close(restore: boolean): void }): void; opening(name: string): void; active(): string | null; escape(): boolean; trap(shift: boolean): boolean };
  type Focusable = { name: string; focus(): void };
  const makeDrawers = (env: { expanded?: () => Array<{ click(): void; focus?(): void }>; focusables?: (n: string) => Focusable[]; active?: () => unknown }): Drawers => {
    const make = runInlineScript(`${regionOf("lz-drawers")}; lzMakeDrawers`, {}) as (e: unknown) => Drawers;
    return make({ expanded: () => [], focusables: () => [], active: () => null, ...env });
  };
  /** A drawer stand-in that records how it was closed. */
  const fakeDrawer = (log: string[], name: string): { open: boolean; api: { isOpen(): boolean; close(restore: boolean): void } } => {
    const state = { open: false, api: { isOpen: () => state.open, close: (restore: boolean) => { state.open = false; log.push(`close ${name} restore=${restore}`); } } };
    return state;
  };

  describe("lzMakeDrawers (pure)", () => {
    it("closes every other open drawer, without focus return, when one opens", () => {
      const log: string[] = [];
      const m = makeDrawers({});
      const [dna, verify, sarif] = [fakeDrawer(log, "dna"), fakeDrawer(log, "verify"), fakeDrawer(log, "sarif")];
      m.register("dna", dna.api);
      m.register("verify", verify.api);
      m.register("sarif", sarif.api);
      dna.open = true;
      m.opening("verify");
      verify.open = true;
      expect(log).toEqual(["close dna restore=false"]);
      expect(m.active()).toBe("verify");
      m.opening("sarif");
      sarif.open = true;
      expect(log).toEqual(["close dna restore=false", "close verify restore=false"]);
      expect([dna.open, verify.open, sarif.open]).toEqual([false, false, true]);
      expect(m.active()).toBe("sarif");
    });
    it("Escape closes the open drawer with focus return, and reports false when there is nothing to close", () => {
      const log: string[] = [];
      const m = makeDrawers({});
      const d = fakeDrawer(log, "dna");
      m.register("dna", d.api);
      expect(m.escape()).toBe(false);
      d.open = true;
      expect(m.escape()).toBe(true);
      expect(log).toEqual(["close dna restore=true"]);
      expect(m.escape()).toBe(false);
    });
    it("with no drawer open, Escape collapses the first expanded popover and focuses it; a drawer wins over a popover", () => {
      const calls: string[] = [];
      const pop = (n: string) => ({ click: () => calls.push(`click ${n}`), focus: () => calls.push(`focus ${n}`) });
      const log: string[] = [];
      const m = makeDrawers({ expanded: () => [pop("shrink"), pop("autopsy")] });
      const d = fakeDrawer(log, "sarif");
      m.register("sarif", d.api);
      expect(m.escape()).toBe(true);
      expect(calls).toEqual(["click shrink", "focus shrink"]);
      d.open = true;
      expect(m.escape()).toBe(true);
      expect(calls).toHaveLength(2);
      expect(log).toEqual(["close sarif restore=true"]);
    });
    it("keeps Tab inside an open drawer: wraps forward at the last control and backward at the first", () => {
      const focused: string[] = [];
      const mk = (name: string): Focusable => ({ name, focus: () => focused.push(name) });
      const [a, b, c] = [mk("a"), mk("b"), mk("c")];
      let current: unknown = c;
      const m = makeDrawers({ focusables: () => [a, b, c], active: () => current });
      expect(m.trap(false)).toBe(false);
      const d = fakeDrawer([], "verify");
      m.register("verify", d.api);
      expect(m.trap(false)).toBe(false);
      d.open = true;
      expect(m.trap(false)).toBe(true);
      current = a;
      expect(m.trap(true)).toBe(true);
      current = b;
      expect(m.trap(false)).toBe(false);
      expect(m.trap(true)).toBe(false);
      current = { outside: true };
      expect(m.trap(false)).toBe(true);
      expect(m.trap(true)).toBe(true);
      expect(focused).toEqual(["a", "c", "a", "c"]);
    });
    it("does nothing for Tab when the drawer has no focusable control", () => {
      const m = makeDrawers({ focusables: () => [] });
      const d = fakeDrawer([], "dna");
      m.register("dna", d.api);
      d.open = true;
      expect(m.trap(false)).toBe(false);
    });
  });

  describe("the real header drawers, wired through the manager", () => {
    type El = FakeElement & { focus: () => void; focused: number };
    const rig = () => {
      const doc = new FakeDocument();
      const els: Record<string, El> = {};
      const mk = (tag: string, id: string): El => {
        const e = doc.element(tag, id) as El;
        e.focused = 0;
        e.focus = () => { e.focused++; };
        els[id] = e;
        return e;
      };
      for (const [tag, id] of [["button", "verifyBtn"], ["aside", "verifyDrawer"], ["div", "verifyScrim"], ["button", "verifyClose"], ["label", "verifyDrop"], ["input", "verifyFiles"], ["div", "verifyResult"], ["button", "sarifBtn"], ["aside", "sarifDrawer"], ["div", "sarifScrim"], ["button", "sarifClose"], ["select", "sarifSource"], ["button", "sarifRun"], ["button", "sarifDownload"], ["div", "sarifSummary"], ["div", "sarifChips"], ["div", "sarifList"], ["textarea", "legacyCode"]] as const) mk(tag, id);
      for (const id of ["verifyDrawer", "verifyScrim", "sarifDrawer", "sarifScrim"]) els[id]!.hidden = true;
      els["sarifDownload"]!.disabled = true;
      const win: Record<string, unknown> = {};
      const globals = { document: doc, window: win, fetch: () => new Promise<Response>(() => undefined), Blob, URL, Array, Uint8Array };
      runInlineScript(inlineScripts.find((s) => s.includes("lz-drawers:start")) ?? "", globals);
      runInlineScript(inlineScripts.find((s) => s.includes("lz-bundle:start")) ?? "", globals);
      // A third drawer standing in for Kiro DNA, registered the way the shipped script does.
      let dnaOpen = false;
      const dnaBtn = mk("button", "dnaBtn");
      (win["LazarusDrawers"] as Drawers).register("dna", { isOpen: () => dnaOpen, close: (restore: boolean) => { dnaOpen = false; if (restore) dnaBtn.focus(); } });
      const openDna = (): void => { (win["LazarusDrawers"] as Drawers).opening("dna"); dnaOpen = true; };
      const key = (k: string): boolean => {
        let prevented = false;
        doc.dispatchEvent({ type: "keydown", key: k, preventDefault: () => { prevented = true; } });
        return prevented;
      };
      return { els, key, openDna, isDnaOpen: () => dnaOpen, win };
    };
    it("opening SARIF Audit while Verify Bundle is open closes Verify Bundle first (no stacked drawers or scrims)", () => {
      const r = rig();
      r.els["verifyBtn"]!.click();
      expect([r.els["verifyDrawer"]!.hidden, r.els["verifyScrim"]!.hidden]).toEqual([false, false]);
      r.els["sarifBtn"]!.click();
      expect([r.els["verifyDrawer"]!.hidden, r.els["verifyScrim"]!.hidden]).toEqual([true, true]);
      expect([r.els["sarifDrawer"]!.hidden, r.els["sarifScrim"]!.hidden]).toEqual([false, false]);
      expect(r.els["verifyBtn"]!.getAttribute("aria-expanded")).toBe("false");
      expect(r.els["sarifBtn"]!.getAttribute("aria-expanded")).toBe("true");
      expect(r.els["verifyBtn"]!.focused).toBe(0);
      r.openDna();
      expect([r.els["sarifDrawer"]!.hidden, r.els["sarifScrim"]!.hidden, r.isDnaOpen()]).toEqual([true, true, true]);
      expect((r.win["LazarusDrawers"] as Drawers).active()).toBe("dna");
    });
    it("Escape closes only the open drawer, returns focus to the button that opened it and is consumed once", () => {
      const r = rig();
      r.els["sarifBtn"]!.click();
      expect(r.els["sarifClose"]!.focused).toBe(1);
      expect(r.key("Escape")).toBe(true);
      expect([r.els["sarifDrawer"]!.hidden, r.els["sarifScrim"]!.hidden]).toEqual([true, true]);
      expect(r.els["sarifBtn"]!.focused).toBe(1);
      expect(r.els["sarifBtn"]!.getAttribute("aria-expanded")).toBe("false");
      expect(r.key("Escape")).toBe(false);
      expect(r.els["sarifBtn"]!.focused).toBe(1);
      r.els["verifyBtn"]!.click();
      expect(r.key("Escape")).toBe(true);
      expect(r.els["verifyBtn"]!.focused).toBe(1);
      expect(r.els["sarifBtn"]!.focused).toBe(1);
      r.openDna();
      expect(r.key("Escape")).toBe(true);
      expect(r.isDnaOpen()).toBe(false);
      expect(r.els["dnaBtn"]!.focused).toBe(1);
    });
    it("the scrim and the Close button still close a drawer, and the header button toggles it", () => {
      const r = rig();
      r.els["verifyBtn"]!.click();
      r.els["verifyClose"]!.click();
      expect(r.els["verifyDrawer"]!.hidden).toBe(true);
      r.els["sarifBtn"]!.click();
      r.els["sarifScrim"]!.click();
      expect(r.els["sarifDrawer"]!.hidden).toBe(true);
      r.els["sarifBtn"]!.click();
      r.els["sarifBtn"]!.click();
      expect(r.els["sarifDrawer"]!.hidden).toBe(true);
    });
  });

  describe("busy and disabled states on the async buttons", () => {
    it("Run SARIF Audit shows aria-busy while the request is in flight and clears it afterwards", async () => {
      const doc = new FakeDocument();
      const els: Record<string, FakeElement & { focus?: () => void }> = {};
      for (const [tag, id] of [["button", "sarifBtn"], ["aside", "sarifDrawer"], ["div", "sarifScrim"], ["button", "sarifClose"], ["select", "sarifSource"], ["button", "sarifRun"], ["button", "sarifDownload"], ["div", "sarifSummary"], ["div", "sarifChips"], ["div", "sarifList"], ["textarea", "legacyCode"]] as const) {
        const e = doc.element(tag, id) as FakeElement & { focus?: () => void };
        e.focus = () => undefined;
        els[id] = e;
      }
      els["sarifSource"]!.value = "code";
      els["legacyCode"]!.value = "var h = (n / 2) | 0;";
      let answer: (r: Response) => void = () => undefined;
      const win: Record<string, unknown> = {};
      runInlineScript(inlineScripts.find((s) => s.includes("lz-sarif:start")) ?? "", { document: doc, window: win, fetch: () => new Promise<Response>((resolve) => { answer = resolve; }), Blob, URL, Array, Uint8Array });
      els["sarifRun"]!.click();
      expect(els["sarifRun"]!.getAttribute("aria-busy")).toBe("true");
      expect(els["sarifRun"]!.disabled).toBe(true);
      answer(new Response(JSON.stringify({ error: "nope" }), { status: 400 }));
      for (let i = 0; i < 40 && els["sarifRun"]!.disabled; i++) await new Promise((r) => setTimeout(r, 10));
      expect(els["sarifRun"]!.getAttribute("aria-busy")).toBeNull();
      expect(els["sarifRun"]!.disabled).toBe(false);
      expect(els["sarifSummary"]!.textContent).toContain("Audit rejected");
    });
    it("Simulate 1-Byte Tamper is busy while its verification runs, then stays disabled with Restore shown", async () => {
      const block = signCertificate({ legacySource: "function f(n) { return n; }", resurrectedSource: "export const f = (n: number) => n;\n", paritySummary: "100/100", issuedAt: "2025-01-01T00:00:00.000Z" });
      const doc = new FakeDocument();
      let release: (r: Response) => void = () => undefined;
      let calls = 0;
      const fetchImpl = (): Promise<Response> => {
        calls++;
        if (calls === 1) return Promise.resolve(new Response(JSON.stringify({ valid: true, reason: "ok", expectedDigest: "e", actualDigest: "e", keyId: block.keyId }), { status: 200 }));
        return new Promise<Response>((resolve) => { release = resolve; });
      };
      const win = { lastResurrectedCode: "export const f = (n: number) => n;\n" };
      const regionSrc = html.slice(html.indexOf("/* lz-sig:start */"), html.indexOf("/* lz-sig:end */"));
      const signatureRow = runInlineScript(`${regionSrc}; signatureRow`, { document: doc, window: win, fetch: fetchImpl, Uint8Array }) as (sig: unknown) => FakeElement;
      const row = signatureRow({ payload: block.payload, signatureB64: block.signatureB64, publicKeyPem: block.publicKeyPem, keyId: block.keyId });
      const find = (id: string): FakeElement => {
        const walk = (el: FakeElement): FakeElement | undefined => (el.id === id ? el : el.children.map(walk).find((x) => x !== undefined));
        const hit = walk(row);
        if (hit === undefined) throw new Error(`no #${id}`);
        return hit;
      };
      for (let i = 0; i < 40 && find("certSigBadge").textContent.includes("VERIFYING"); i++) await new Promise((r) => setTimeout(r, 10));
      expect(find("certTamperBtn").getAttribute("aria-busy")).toBeNull();
      find("certTamperBtn").click();
      expect(find("certTamperBtn").getAttribute("aria-busy")).toBe("true");
      expect(find("certTamperBtn").disabled).toBe(true);
      release(new Response(JSON.stringify({ valid: false, reason: "Digest mismatch", expectedDigest: "e", actualDigest: "f", keyId: block.keyId }), { status: 200 }));
      for (let i = 0; i < 40 && find("certTamperBtn").getAttribute("aria-busy") === "true"; i++) await new Promise((r) => setTimeout(r, 10));
      expect(find("certTamperBtn").getAttribute("aria-busy")).toBeNull();
      expect(find("certTamperBtn").disabled).toBe(true);
      expect(find("certRestoreBtn").hidden).toBe(false);
      expect(find("certSigBadge").textContent).toBe("TAMPER DETECTED (Digest / Signature Mismatch)");
    });
    it("Compare vs. Naive AI and RUN PROBE set aria-busy next to disabled and clear it in every exit path", () => {
      const naive = html.slice(html.indexOf("async function compare()"), html.indexOf('btn.addEventListener("click", compare);'));
      expect(naive).toContain('btn.disabled = true; btn.setAttribute("aria-busy", "true");');
      expect(naive).toContain('btn.removeAttribute("aria-busy")');
      const reset = html.slice(html.indexOf("function reset() {\n    if (ctl) ctl.abort();"), html.indexOf("let pendingSource = null"));
      expect(reset).toContain('btn.removeAttribute("aria-busy")');
      const probe = html.slice(html.indexOf("async function runProbe()"), html.indexOf("window.LazarusProbe = {"));
      expect(probe).toContain('probeBtn.setAttribute("aria-busy", "true");');
      expect(probe).toContain('probeBtn.removeAttribute("aria-busy");');
      expect(html).toContain('probeBtn.disabled = false; probeBtn.removeAttribute("aria-busy"); }');
    });
  });

  describe("markup and CSS", () => {
    it("labels the SARIF run button Run SARIF Audit and registers the three drawers with the manager", () => {
      expect(html).toContain('<button type="button" class="primary" id="sarifRun">Run SARIF Audit</button>');
      expect(html).toContain('window.LazarusDrawers.register("dna"');
      expect(html).toContain('wireDrawer("verify", verifyBtn');
      expect(html).toContain('wireDrawer("sarif", sarifBtn');
      expect(html).toContain('window.LazarusDrawers.opening("dna");');
      expect(html.indexOf("lz-drawers:start")).toBeLessThan(html.indexOf('const btn = $("dnaBtn")'));
      expect(html.indexOf("lz-drawers:start")).toBeLessThan(html.indexOf("lz-bundle:start"));
    });
    it("has the V17 focus-visible, disabled, busy and narrow-screen rules, after the Red-Team CSS and outside it", () => {
      const css = html.slice(html.indexOf("/* ---- V17: UX polish"), html.indexOf("</style>"));
      expect(css.length).toBeGreaterThan(500);
      for (const s of [":focus-visible { outline: 2px solid var(--violet)", "button.primary):focus-visible { outline-color: var(--emerald)", 'button[aria-busy="true"]::after', "pointer-events: none", "@keyframes lzSpin", "prefers-reduced-motion: reduce", ".dna-drawer { max-width: 100vw; overflow-x: hidden; }", "button:disabled:not(.primary)"]) expect(css, s).toContain(s);
      expect(html.indexOf("/* ---- V17: UX polish")).toBeGreaterThan(html.indexOf("/* ---- Red-Team Lab"));
      expect(css).not.toMatch(/redteam|\.rt-|Red-Team/i);
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    });
    it("keeps the three Tab 3 SHA-256 invariants and the unique-id rule", () => {
      const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
      const between = (a: string, b: string): string => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + a.length));
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(html).toContain(SPEC_BADGE);
      const ids = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    });
  });
});

describe("V18 5-Pill Proof Strip, PR Preview drawer and Kiro Ecosystem Map (shipped scripts, minimal DOM)", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  type Pill = { id: string; label: string; value: string; tone: string };
  const pills = (r: unknown, ctx: Record<string, unknown> = {}): Pill[] => (runInlineScript(`${regionOf("lz-proof")}; lzProofPills`, {}) as (r: unknown, c: unknown) => Pill[])(r, ctx);
  const byId = (list: Pill[], id: string): Pill => list.find((p) => p.id === id) ?? { id, label: "", value: "", tone: "" };
  const PROVEN = { success: true, fuzzReport: { totalRuns: 80 }, certificate: { signature: {} }, purityProof: { globalLeaksDetected: ["total"], globalLeaksEliminated: true, prototypeSafe: true, inputMutationParity: true, legacyMutatesInput: true, samples: 6, proven: true } };

  describe("lzProofPills (pure)", () => {
    it("is five idle pills before a result, in the order parity, purity, mutants, Ed25519, perf", () => {
      const list = pills(null);
      expect(list.map((p) => p.id)).toEqual(["parity", "purity", "mutants", "ed25519", "perf"]);
      expect(list.map((p) => p.label)).toEqual(["Object.is Parity", "Purity / Zero Leaks", "Mutants Killed", "Ed25519 Offline", "Perf Parity"]);
      expect(list.every((p) => p.tone === "idle" && p.value === "-")).toBe(true);
    });
    it("shows proven parity with the run count and a purity pill that names how many leaks were fixed", () => {
      const list = pills(PROVEN);
      expect(byId(list, "parity")).toMatchObject({ tone: "ok", value: "PROVEN \u00b7 80 runs" });
      expect(byId(list, "purity")).toMatchObject({ tone: "ok", value: "Fixed 1 leak" });
      expect(byId(pills({ ...PROVEN, purityProof: { ...PROVEN.purityProof, globalLeaksDetected: [] } }), "purity").value).toBe("Zero leaks");
      expect(byId(pills({ ...PROVEN, purityProof: { ...PROVEN.purityProof, globalLeaksDetected: ["a", "b"] } }), "purity").value).toBe("Fixed 2 leaks");
    });
    it("never shows a pillar as proven that was not: failed parity, failed purity, no purity proof, async", () => {
      expect(byId(pills({ ...PROVEN, success: false }), "parity")).toMatchObject({ tone: "bad", value: "NOT PROVEN" });
      expect(byId(pills({ ...PROVEN, purityProof: { ...PROVEN.purityProof, proven: false } }), "purity")).toMatchObject({ tone: "bad", value: "NOT PROVEN" });
      expect(byId(pills({ success: true, fuzzReport: { totalRuns: 5 } }), "purity")).toMatchObject({ tone: "idle", value: "not measured" });
      expect(byId(pills({ success: true, fuzzReport: { totalRuns: 5 }, asyncCallback: { kind: "promise-chain" } }), "purity").value).toBe("n/a (async / module)");
    });
    it("reports the mutation score, the Ed25519 state (offline, API, tamper, unsigned) and the performance ratio or skip", () => {
      expect(byId(pills(PROVEN, { mutation: { killed: 5, total: 5 } }), "mutants")).toMatchObject({ tone: "ok", value: "5/5 killed" });
      expect(byId(pills(PROVEN, { mutation: { killed: 4, total: 5 } }), "mutants").tone).toBe("warn");
      expect(byId(pills(PROVEN), "mutants").value).toBe("run the audit");
      expect(byId(pills(PROVEN, { sig: { valid: true, tamper: false, offline: true } }), "ed25519")).toMatchObject({ tone: "ok", value: "Verified offline" });
      expect(byId(pills(PROVEN, { sig: { valid: true, tamper: false, offline: false } }), "ed25519").value).toBe("Verified (Studio API)");
      expect(byId(pills(PROVEN, { sig: { valid: false, tamper: true, offline: true } }), "ed25519")).toMatchObject({ tone: "bad", value: "TAMPER DETECTED" });
      expect(byId(pills(PROVEN), "ed25519").value).toBe("verifying...");
      expect(byId(pills({ success: true, fuzzReport: { totalRuns: 5 } }), "ed25519").value).toBe("unsigned");
      expect(byId(pills(PROVEN, { perf: { ratio: 1.123, verdict: "faster" } }), "perf")).toMatchObject({ tone: "ok", value: "1.12x faster" });
      expect(byId(pills(PROVEN, { perf: { ratio: 0.8, verdict: "slower" } }), "perf").tone).toBe("warn");
      expect(byId(pills(PROVEN, { perf: { skipped: "async / module" } }), "perf").value).toBe("skipped: async / module");
      expect(byId(pills(PROVEN), "perf").value).toBe("measuring...");
      expect(byId(pills(PROVEN, { perfText: "1.05x \u00b7 3.1\u00b5s vs 3.3\u00b5s" }), "perf").value).toContain("1.05x");
      expect(byId(pills({ ...PROVEN, asyncCallback: { kind: "error-first" } }), "perf").value).toBe("skipped (async / module)");
    });
  });

  describe("PR Preview helpers (pure)", () => {
    const lib = (): { tree: (n: string[]) => string; apply: (z: string) => string; checks: (i: Record<string, unknown>) => Array<{ text: string; done: boolean }>; cls: (l: string) => string } => {
      const o = runInlineScript(`${regionOf("lz-pr")}; ({ tree: lzPrTree, apply: lzGitApply, checks: lzPrChecks, cls: lzDiffClass })`, {}) as ReturnType<typeof lib>;
      return o;
    };
    it("draws the archive tree with folders once, sorted, including the report and the audit workflow", () => {
      const tree = lib().tree(["resurrected.ts", ".github/workflows/lazarus-audit.yml", "RESURRECTION_REPORT.html", ".github/workflows/lazarus-parity.yml", "SPEC.md"]);
      expect(tree.split("\n")).toEqual(["\u25be .github/", "  \u25be workflows/", "    \u00b7 lazarus-audit.yml", "    \u00b7 lazarus-parity.yml", "\u00b7 RESURRECTION_REPORT.html", "\u00b7 SPEC.md", "\u00b7 resurrected.ts"]);
    });
    it("builds a git apply one-liner that checks before it applies", () => {
      expect(lib().apply("lazarus-pr-bundle.zip")).toBe("unzip -o lazarus-pr-bundle.zip -d lazarus-pr && git apply --check lazarus-pr/resurrection.patch && git apply lazarus-pr/resurrection.patch");
    });
    it("ticks only what the run produced", () => {
      const done = lib().checks({ runs: 100, tscErrors: 0, mutation: { killed: 5, total: 5 }, purity: { proven: true }, signed: true, report: true });
      expect(done.map((c) => c.done)).toEqual([true, true, true, true, true, true]);
      const bare = lib().checks({ runs: 100, tscErrors: 2, mutation: null, purity: null, signed: false, report: false });
      expect(bare.map((c) => c.done)).toEqual([true, false, false, false, false, false]);
      expect(bare[1]?.text).toBe("tsc --strict: 2 errors");
      expect(bare[2]?.text).toContain("not run");
    });
    it("classes unified diff lines", () => {
      const cls = lib().cls;
      expect(["+a", "-a", "@@ -1 +1 @@", "+++ b/x", "--- a/x", "diff --git a/x b/x", " same"].map(cls)).toEqual(["add", "del", "hunk", "hunk", "hunk", "hunk", ""]);
    });
  });

  describe("the PR Preview drawer under the single-active-drawer manager", () => {
    type El = FakeElement & { focus: () => void; focused: number };
    const BUNDLE = {
      specimenName: "half",
      files: { "resurrected.ts": "export const x = 1;", "SPEC.md": "# spec", "resurrected.test.ts": "// t", ".github/workflows/lazarus-parity.yml": "name: p" },
      prDiff: "diff --git a/legacy.cjs b/resurrected.ts\n--- a/legacy.cjs\n+++ b/resurrected.ts\n@@ -1,1 +1,1 @@\n-var x;\n+export const x = 1;",
      prSummary: "## Resurrect half\n- parity proven",
      typecheck: { errorCount: 0 },
      signature: { keyId: "k1" },
      reportHtml: "<!DOCTYPE html><html><body>report</body></html>",
    };
    const rig = (build: () => Promise<unknown>) => {
      const doc = new FakeDocument();
      const els: Record<string, El> = {};
      const mk = (tag: string, id: string): El => {
        const e = doc.element(tag, id) as El;
        e.focused = 0;
        e.focus = () => { e.focused++; };
        els[id] = e;
        return e;
      };
      for (const [tag, id] of [["button", "verifyBtn"], ["aside", "verifyDrawer"], ["div", "verifyScrim"], ["button", "verifyClose"], ["label", "verifyDrop"], ["input", "verifyFiles"], ["div", "verifyResult"], ["button", "sarifBtn"], ["aside", "sarifDrawer"], ["div", "sarifScrim"], ["button", "sarifClose"], ["select", "sarifSource"], ["button", "sarifRun"], ["button", "sarifDownload"], ["div", "sarifSummary"], ["div", "sarifChips"], ["div", "sarifList"], ["textarea", "legacyCode"], ["button", "prPreviewBtn"], ["aside", "prDrawer"], ["div", "prScrim"], ["button", "prClose"], ["div", "prBody"], ["button", "prDownloadReport"]] as const) mk(tag, id);
      for (const id of ["verifyDrawer", "verifyScrim", "sarifDrawer", "sarifScrim", "prDrawer", "prScrim"]) els[id]!.hidden = true;
      const made: Array<{ href: string; download: string; clicked: boolean }> = [];
      const create = doc.createElement.bind(doc);
      doc.createElement = (tag: string): FakeElement => {
        const e = create(tag);
        if (tag === "a") {
          const rec = { href: "", download: "", clicked: false };
          made.push(rec);
          Object.defineProperty(e, "href", { get: () => rec.href, set: (v: string) => { rec.href = v; } });
          Object.defineProperty(e, "download", { get: () => rec.download, set: (v: string) => { rec.download = v; } });
          e.click = () => { rec.clicked = true; };
        }
        return e;
      };
      const blobs: Blob[] = [];
      const win: Record<string, unknown> = { lastFuzzRuns: 80, LazarusBundle: { build } };
      const globals = { document: doc, window: win, fetch: () => new Promise<Response>(() => undefined), Blob, URL: { createObjectURL: (b: Blob) => { blobs.push(b); return "blob:fake"; }, revokeObjectURL: () => undefined }, Array, Uint8Array, Promise, Object, navigator: {} };
      runInlineScript(inlineScripts.find((s) => s.includes("lz-drawers:start")) ?? "", globals);
      runInlineScript(inlineScripts.find((s) => s.includes("lz-bundle:start")) ?? "", globals);
      runInlineScript(inlineScripts.find((s) => s.includes("lz-proof:start")) ?? "", globals);
      const key = (k: string): boolean => {
        let prevented = false;
        doc.dispatchEvent({ type: "keydown", key: k, preventDefault: () => { prevented = true; } });
        return prevented;
      };
      return { els, key, made, blobs };
    };
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
    };
    const textOf = (e: FakeElement): string => e.textContent;
    it("opens beside the zip button, builds the preview from the verified bundle, and offers the offline report", async () => {
      const r = rig(() => Promise.resolve(BUNDLE));
      r.els["prPreviewBtn"]!.click();
      expect([r.els["prDrawer"]!.hidden, r.els["prScrim"]!.hidden]).toEqual([false, false]);
      expect(r.els["prPreviewBtn"]!.getAttribute("aria-expanded")).toBe("true");
      expect(r.els["prClose"]!.focused).toBe(1);
      await settle();
      const body = textOf(r.els["prBody"]!);
      for (const s of ["Resurrect half: ES5 \u2192 ES2022 + strict TypeScript", "tsc --strict: 0 errors", "Files in the bundle (8)", "RESURRECTION_REPORT.html", "lazarus-audit.yml", "certificate.json", "unzip -o lazarus-pr-bundle.zip -d lazarus-pr && git apply --check lazarus-pr/resurrection.patch && git apply lazarus-pr/resurrection.patch", "git diff", "+export const x = 1;", "-var x;", "Ed25519 certificate signed", "RESURRECTION_REPORT.html included"]) expect(body, s).toContain(s);
      expect(r.els["prDownloadReport"]!.disabled).toBe(false);
      r.els["prDownloadReport"]!.click();
      expect(r.made[0]).toMatchObject({ download: "RESURRECTION_REPORT.html", clicked: true, href: "blob:fake" });
      expect(await r.blobs[0]!.text()).toBe(BUNDLE.reportHtml);
    });
    it("explains what to do first when there is no verified bundle, and keeps the report button disabled", async () => {
      const r = rig(() => Promise.resolve(null));
      r.els["prPreviewBtn"]!.click();
      await settle();
      expect(textOf(r.els["prBody"]!)).toContain("Run RESURRECT SPECIMEN first");
      expect(r.els["prDownloadReport"]!.disabled).toBe(true);
    });
    it("disables the report button when the server sent none (an older export)", async () => {
      const r = rig(() => Promise.resolve({ ...BUNDLE, reportHtml: undefined }));
      r.els["prPreviewBtn"]!.click();
      await settle();
      expect(r.els["prDownloadReport"]!.disabled).toBe(true);
      expect(textOf(r.els["prBody"]!)).toContain("No offline report");
    });
    it("closes the other drawers when it opens, and is closed by them (never two at once)", async () => {
      const r = rig(() => Promise.resolve(BUNDLE));
      r.els["sarifBtn"]!.click();
      expect(r.els["sarifDrawer"]!.hidden).toBe(false);
      r.els["prPreviewBtn"]!.click();
      expect([r.els["sarifDrawer"]!.hidden, r.els["sarifScrim"]!.hidden, r.els["prDrawer"]!.hidden, r.els["prScrim"]!.hidden]).toEqual([true, true, false, false]);
      expect(r.els["sarifBtn"]!.focused).toBe(0);
      r.els["verifyBtn"]!.click();
      expect([r.els["prDrawer"]!.hidden, r.els["prScrim"]!.hidden, r.els["verifyDrawer"]!.hidden]).toEqual([true, true, false]);
      expect(r.els["prPreviewBtn"]!.getAttribute("aria-expanded")).toBe("false");
      expect(r.els["prPreviewBtn"]!.focused).toBe(0);
      await settle();
    });
    it("Escape closes it, returns focus to PR Preview and is consumed once; the scrim and Close work too", async () => {
      const r = rig(() => Promise.resolve(BUNDLE));
      r.els["prPreviewBtn"]!.click();
      await settle();
      expect(r.key("Escape")).toBe(true);
      expect([r.els["prDrawer"]!.hidden, r.els["prScrim"]!.hidden]).toEqual([true, true]);
      expect(r.els["prPreviewBtn"]!.focused).toBe(1);
      expect(r.key("Escape")).toBe(false);
      r.els["prPreviewBtn"]!.click();
      r.els["prScrim"]!.click();
      expect(r.els["prDrawer"]!.hidden).toBe(true);
      r.els["prPreviewBtn"]!.click();
      r.els["prClose"]!.click();
      expect(r.els["prDrawer"]!.hidden).toBe(true);
      r.els["prPreviewBtn"]!.click();
      r.els["prPreviewBtn"]!.click();
      expect(r.els["prDrawer"]!.hidden).toBe(true);
    });
  });

  describe("markup, export payload and CSS", () => {
    it("has the proof strip above the causal strip and the diff, with five keyboard-operable pills and a purity detail region", () => {
      const strip = html.slice(html.indexOf('<div id="proofStrip"'), html.indexOf('<div id="purityDetail"'));
      expect([...strip.matchAll(/<button type="button" class="proof-pill" id="(\w+)"/g)].map((m) => m[1])).toEqual(["pillParity", "pillPurity", "pillMutants", "pillEd", "pillPerf"]);
      expect(strip).toContain('role="group" aria-label="5-Pill Proof Strip" hidden');
      expect(html).toContain('id="purityDetail" class="purity-detail" role="region"');
      const deck = html.indexOf('id="verifyDeck"');
      expect(html.indexOf('id="proofStrip"')).toBeGreaterThan(deck);
      expect(html.indexOf('id="proofStrip"')).toBeLessThan(html.indexOf('id="causalStrip"'));
      expect(html.indexOf('id="proofStrip"')).toBeLessThan(html.indexOf('id="legacyDiffBlock"'));
      expect(html).toContain("(document.getElementById(\"shrinkToggle\") || cs).focus();");
      expect(html).toContain('$("pillMutants").addEventListener("click"');
      expect(html).toContain('(document.getElementById("certTamperBtn") || card).focus();');
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    });
    it("puts PR Preview right after the .zip button, and its drawer is hidden, modal and labelled", () => {
      expect(html).toMatch(/id="downloadZipBtn"[^\n]*Download \.zip PR Archive<\/button>\n\s*<button id="prPreviewBtn" type="button"[^\n]*>PR Preview<\/button>/);
      expect(html).toMatch(/id="prDrawer" role="dialog" aria-modal="true" aria-labelledby="prTitle" hidden>/);
      expect(html).toContain('id="prDownloadReport"');
      expect(html).toContain("Download Offline Report (.html)");
      expect(html).toContain('mgr.register("pr"');
      expect(html).toContain('pr: "prDrawer"');
      expect(html).toContain('a.download = "RESURRECTION_REPORT.html";');
    });
    it("sends the session's Performance Parity, Mutant Autopsy and rollback summaries with the export", () => {
      expect(html).toContain("mutationAudit: window.lastMutationScore || undefined,");
      for (const s of ["perfParity: window.lastPerf || undefined,", "mutants: window.lastMutants || undefined,", "causal: window.lastCausal || undefined"]) expect(html, s).toContain(s);
    });
    it("adds the Kiro Ecosystem Architecture Map to the Kiro DNA drawer, in pillar order, filled from /api/kiro-dna", () => {
      const map = html.slice(html.indexOf('<svg id="dnaMap"'), html.indexOf("</svg>", html.indexOf('<svg id="dnaMap"')));
      const titles = [...map.matchAll(/class="dm-title"[^>]*>([^<]+)</g)].map((m) => m[1]);
      expect(titles).toEqual(["Specs", "Crew Agents", "Hooks", "Steering Docs", "lazarus-sandbox MCP", "power-lazarus Kiro Power", "lazarus-kiro-crew App"]);
      expect(map).not.toMatch(LOADS_IN_SVG);
      expect(html.indexOf('id="dnaMap"')).toBeGreaterThan(html.indexOf('id="dnaDrawer"'));
      expect(html.indexOf('id="dnaMap"')).toBeLessThan(html.indexOf('id="chimera"'));
      for (const s of ['set("dmSpecs", dna.specCount + " Specs");', 'set("dmAgents", dna.agents.length + " Crew Agents");', 'set("dmHooks", dna.hooks.length + " Hooks");', 'set("dmSteering", dna.steering.length + " Steering Docs");', "fillDnaMap(dna);"]) expect(html, s).toContain(s);
      expect(html).toContain("Kiro Ecosystem Architecture Map");
    });
    it("ships the legacyLeakyMutator preset (leak + input mutation) and the V18 CSS outside the Red-Team region", () => {
      expect(html).toContain('value: "legacyLeakyMutator"');
      expect(html).toContain("total = 0;\\n  if (!Array.isArray(list)) return total;");
      expect(html).toContain("list[i] = list[i] * factor;");
      const css = html.slice(html.indexOf("/* ---- V18:"), html.indexOf("</style>"));
      for (const s of [".proof-strip", ".proof-pill", '.proof-pill[data-tone="ok"]', ".pr-card", ".pr-diff", "#dnaMap"]) expect(css, s).toContain(s);
      expect(css).not.toMatch(/redteam|\.rt-|Red-Team/i);
      expect(html.indexOf("/* ---- V18:")).toBeGreaterThan(html.indexOf("/* ---- Red-Team Lab"));
    });
    it("keeps the three Tab 3 SHA-256 invariants, 3 tabs, unique ids and the live Kiro Specs count", () => {
      const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
      const between = (a: string, b: string): string => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + a.length));
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(html).toContain(SPEC_BADGE);
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
      const ids = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    });
  });
});
const LOADS_IN_SVG = /<script|<image|<foreignObject|xlink:href|\shref\s*=|https?:\/\//i;

// ---------------------------------------------------------------------------
// V19: 12-Case Edge Gauntlet card, Seed Replay control, the legacyUnsafeMerge preset (shipped scripts, minimal DOM)
// ---------------------------------------------------------------------------
describe("V19 Edge Gauntlet, Seed Replay and the legacyUnsafeMerge preset", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const v19 = (): string => regionOf("lz-v19");
  const all = (root: FakeElement, test: (el: FakeElement) => boolean): FakeElement[] => [...(test(root) ? [root] : []), ...root.children.flatMap((c) => all(c, test))];
  const withClass = (root: FakeElement, cls: string): FakeElement[] => all(root, (el) => el.className.split(/\s+/).includes(cls));
  class FakeCustomEvent {
    readonly detail: unknown;
    constructor(readonly type: string, init?: { detail?: unknown }) {
      this.detail = init?.detail;
    }
  }
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  };

  const SCORE = {
    total: 5,
    lazarusPassed: 5,
    naivePassed: 2,
    naiveApplies: true,
    rows: [
      { label: "-0", inputDisplay: "n = -0", legacyOut: "+0", naiveOut: "-0", lazarusOut: "+0", naiveMatch: false, lazarusMatch: true },
      { label: "2147483647", inputDisplay: "n = 2147483647", legacyOut: "1073741823", naiveOut: "1073741823", lazarusOut: "1073741823", naiveMatch: true, lazarusMatch: true },
      { label: "2147483648", inputDisplay: "n = 2147483648", legacyOut: "1073741824", naiveOut: "1073741824", lazarusOut: "1073741824", naiveMatch: true, lazarusMatch: true },
      { label: "-2147483648", inputDisplay: "n = -2147483648", legacyOut: "-1073741824", naiveOut: "-1073741824", lazarusOut: "-1073741824", naiveMatch: true, lazarusMatch: true },
      { label: "-3", inputDisplay: "n = -3", legacyOut: "-1", naiveOut: "-2", lazarusOut: "-1", naiveMatch: false, lazarusMatch: true },
    ],
  };

  function rig(respond: (url: string, init?: RequestInit) => Promise<Response>) {
    const doc = new FakeDocument();
    const el = (id: string, tag = "div"): FakeElement => doc.element(tag, id);
    const gBtn = el("gauntletBtn", "button");
    const gBox = el("gauntletResults");
    gBox.hidden = true;
    const modernOut = el("modernOut", "pre");
    modernOut.textContent = "Math.trunc(n / 2) || 0;";
    const legacy = el("legacyCode", "textarea");
    legacy.value = "var half = (n / 2) | 0; half;";
    const schema = el("schemaJson", "textarea");
    schema.value = '{"n": "integer"}';
    const bar = el("seedBar");
    bar.hidden = true;
    const seedValue = el("seedValue", "b");
    const reseed = el("reseedBtn", "button");
    const note = el("seedNote");
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
      return respond(url, init);
    };
    const win: Record<string, unknown> = {};
    const starts: Array<{ override: unknown }> = [];
    win["LazarusRun"] = { start: () => { starts.push({ override: win["lazarusSeedOverride"] }); return Promise.resolve(null); } };
    runInlineScript(v19(), {
      document: doc,
      window: win,
      fetch: fetchImpl,
      CustomEvent: FakeCustomEvent,
      Uint32Array,
      crypto: { getRandomValues: (a: Uint32Array) => { a[0] = Math.floor(Math.random() * 2 ** 32); return a; } },
    });
    return { doc, gBtn, gBox, modernOut, legacy, schema, bar, seedValue, reseed, note, calls, win, starts };
  }

  it("ships the gauntlet button inside the 3-Way Judge Probe card and the seed controls inside the Verification Deck, with no new tab", () => {
    const probeCard = html.slice(html.indexOf('<div id="probeCard"'), html.indexOf('<div class="studio-pane" id="pane-graph"'));
    expect(probeCard).toContain('<button id="gauntletBtn" type="button" class="gauntlet-btn" aria-controls="gauntletResults">Run 12-Case Edge Gauntlet</button>');
    expect(probeCard).toContain('<div id="gauntletResults" class="gauntlet" role="region" aria-label="12-Case Edge Gauntlet scorecard" aria-live="polite" hidden></div>');
    const deck = html.slice(html.indexOf('<section class="verify-deck" id="verifyDeck"'), html.indexOf('<div class="deck-wide">'));
    expect(deck).toContain('<span id="seedBar" class="seed-bar" hidden>');
    expect(deck).toContain('Seed: <b id="seedValue">-</b>');
    expect(deck).toContain('>Re-Verify New Seed</button>');
    expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
  });

  it("ships the legacyUnsafeMerge preset, byte for byte the benchmark preset, and sends the proof seed on export", () => {
    expect(html).toContain('value: "legacyUnsafeMerge"');
    expect(html).toContain("Preset 15: Prototype-Pollution Merge");
    expect(html).toContain("for (var key in source) {");
    expect(html).toContain("legacyUnsafeMerge(target[key], source[key]);");
    expect(html).toContain("schema: '{\"target\": \"json\", \"source\": \"json\"}'");
    expect(html).toContain("...(window.lazarusSeedOverride !== undefined ? { seed: window.lazarusSeedOverride } : {}),");
    expect(html).toContain("seed: window.lastProofSeed,");
    expect(html).not.toContain("seed: 1337,\n            simulateBuggyFirstDraft");
    expect(html).toContain("Proto-Pollution Blocked");
  });

  it("loads after the other scripts and before the stale-proof script, adds its CSS outside the Red-Team region and never touches Tab 3", () => {
    expect(html.indexOf("/* lz-v19:start */")).toBeGreaterThan(html.indexOf("/* ---- V18:") - 1);
    expect(html.indexOf("/* lz-v19:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
    expect(html.lastIndexOf("<script>")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
    expect(v19()).not.toMatch(/redteam|redTeam|rtLog|rtButtons|rt-btn/i);
    const css = html.slice(html.indexOf("/* ---- V19:"), html.indexOf("</style>"));
    for (const s of [".gauntlet-btn", ".gauntlet td.g-ok", ".gauntlet td.g-bad", ".gauntlet tr.g-trap", ".seed-chip", ".reseed-btn"]) expect(css, s).toContain(s);
    expect(css).not.toMatch(/redteam|\.rt-|Red-Team/i);
    expect(html.indexOf("/* ---- V19:")).toBeGreaterThan(html.indexOf("/* ---- Red-Team Lab"));
    // The only request the V19 script makes is the gauntlet.
    expect(v19().match(/fetch\(/g)).toHaveLength(1);
    expect(v19()).toContain('fetch("/api/edge-gauntlet"');
  });

  it("keeps the three Tab 3 SHA-256 invariants, unique ids and the live Kiro Specs count", () => {
    const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
    const between = (a: string, b: string): string => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + a.length));
    expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html).toContain(SPEC_BADGE);
    const ids = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    for (const id of ["gauntletBtn", "gauntletResults", "seedBar", "seedChip", "seedValue", "reseedBtn", "seedNote"]) expect(ids.filter((x) => x === id), id).toHaveLength(1);
    expect(html).toMatch(/id="badgeTests">\d+ Verified Tests</);
  });

  describe("Run 12-Case Edge Gauntlet (shipped script, scripted fetch)", () => {
    it("posts the specimen, the resurrected code and the schema, then renders a 3-column red/green scorecard that highlights the traps", async () => {
      const t = rig(() => Promise.resolve(json(SCORE)));
      let seen: unknown;
      t.doc.addEventListener("lazarus:gauntlet", (e) => { seen = e.detail; });
      t.gBtn.click();
      await flush();
      expect(t.calls).toEqual([{ url: "/api/edge-gauntlet", body: { legacyCode: "var half = (n / 2) | 0; half;", modernCode: "Math.trunc(n / 2) || 0;", schema: { n: "integer" } } }]);
      expect(t.gBox.hidden).toBe(false);
      expect(withClass(t.gBox, "g-lazarus")[0]?.textContent).toBe("Lazarus: 5/5 Exact Parity");
      expect(withClass(t.gBox, "g-naive")[0]?.textContent).toBe("Naive AI: 2/5");
      expect(withClass(t.gBox, "gauntlet-traps")[0]?.textContent).toBe("Naive AI diverges from Legacy on 2 traps where Lazarus holds exact parity: -0, -3");
      const th = all(t.gBox, (el) => el.tagName === "th").map((c) => c.textContent);
      expect(th).toEqual(["Edge input", "Legacy", "Naive AI", "Lazarus Proven"]);
      const rows = all(t.gBox, (el) => el.tagName === "tr").slice(1);
      expect(rows).toHaveLength(5);
      expect(rows.map((r) => r.className)).toEqual(["g-trap", "", "", "", "g-trap"]);
      const cells = (r: FakeElement): FakeElement[] => r.children;
      expect(cells(rows[0] as FakeElement).map((c) => c.className)).toEqual(["", "", "g-bad", "g-ok"]);
      expect(cells(rows[0] as FakeElement).map((c) => c.textContent)).toEqual(["-0TRAP", "+0", "\u2717 -0", "\u2713 +0"]);
      expect(cells(rows[1] as FakeElement).map((c) => c.className)).toEqual(["", "", "g-ok", "g-ok"]);
      expect(cells(rows[4] as FakeElement).map((c) => c.textContent)).toEqual(["-3TRAP", "-1", "\u2717 -2", "\u2713 -1"]);
      expect((seen as { total: number }).total).toBe(5);
      expect(t.gBtn.disabled).toBe(false);
    });

    it("shows a failing Lazarus row in red and says so in the score", async () => {
      const bad = { ...SCORE, lazarusPassed: 4, rows: SCORE.rows.map((r, i) => (i === 1 ? { ...r, lazarusOut: "9", lazarusMatch: false } : r)) };
      const t = rig(() => Promise.resolve(json(bad)));
      t.gBtn.click();
      await flush();
      expect(withClass(t.gBox, "g-lazarus")[0]?.textContent).toBe("Lazarus: 4/5 Exact Parity (1 MISMATCH)");
      expect(all(t.gBox, (el) => el.tagName === "tr").slice(1)[1]?.children.map((c) => c.className)).toEqual(["", "", "g-ok", "g-bad"]);
    });

    it("says when the specimen has no naive trap, and when naive AI held on every case", async () => {
      const clean = { total: 2, lazarusPassed: 2, naivePassed: 2, rows: SCORE.rows.slice(1, 3).map((r) => ({ ...r })) };
      const noTrap = rig(() => Promise.resolve(json({ ...clean, naiveApplies: false })));
      noTrap.gBtn.click();
      await flush();
      expect(withClass(noTrap.gBox, "g-naive")[0]?.className).toBe("g-naive clean");
      expect(withClass(noTrap.gBox, "gauntlet-traps")[0]?.textContent).toContain("No naive-trap pattern");
      const held = rig(() => Promise.resolve(json({ ...clean, naiveApplies: true })));
      held.gBtn.click();
      await flush();
      expect(withClass(held.gBox, "gauntlet-traps")[0]?.textContent).toBe("Naive AI matched Legacy on every case of this specimen.");
    });

    it("asks for a resurrection first, and for a valid schema, without calling the server", async () => {
      const t = rig(() => Promise.resolve(json(SCORE)));
      t.modernOut.textContent = "// Modernized code will appear here";
      t.gBtn.click();
      await flush();
      expect(t.calls).toEqual([]);
      expect(t.gBox.textContent).toBe("Run RESURRECT SPECIMEN first, so there is resurrected code to attack.");
      t.modernOut.textContent = "n;";
      t.schema.value = "{nope";
      t.gBtn.click();
      await flush();
      expect(t.calls).toEqual([]);
      expect(t.gBox.textContent).toBe("Fix the Input Fuzz Schema JSON first.");
    });

    it("surfaces server errors, malformed bodies and network failures visibly, and re-enables the button", async () => {
      const cases: Array<[() => Promise<Response>, string]> = [
        [() => Promise.resolve(json({ error: "No input to probe", code: "NO_SCHEMA" }, 422)), "Edge gauntlet failed: No input to probe"],
        [() => Promise.resolve(json({ error: "An edge gauntlet is already running", code: "BUSY" }, 429)), "Edge gauntlet failed: An edge gauntlet is already running"],
        [() => Promise.resolve(new Response("<html>502</html>", { status: 502 })), "Edge gauntlet failed: HTTP 502"],
        [() => Promise.resolve(json({ hello: "world" })), "Edge gauntlet failed: HTTP 200"],
        [() => Promise.reject(new TypeError("Failed to fetch")), "Edge gauntlet failed: Failed to fetch"],
      ];
      for (const [respond, message] of cases) {
        const t = rig(respond);
        t.gBtn.click();
        await flush();
        expect(t.gBox.textContent, message).toBe(message);
        expect(t.gBox.hidden).toBe(false);
        expect(t.gBtn.disabled).toBe(false);
        expect(t.gBtn.getAttribute("aria-busy")).toBeNull();
      }
    });

    it("disables the button while the gauntlet runs, targets the picked function of a module, and clears on the next resurrection", async () => {
      let release: (r: Response) => void = () => undefined;
      const t = rig(() => new Promise<Response>((resolve) => { release = resolve; }));
      t.schema.value = '{"halve": {"n": "integer"}, "twice": {"n": "integer"}}';
      t.win["lastModuleFunctions"] = [{ exportedAs: "halve", modernCode: "M1;" }, { exportedAs: "twice", modernCode: "M2;" }];
      const picker = t.doc.element("select", "probeFn");
      picker.value = "twice";
      t.gBtn.click();
      expect(t.gBtn.disabled).toBe(true);
      expect(t.gBtn.getAttribute("aria-busy")).toBe("true");
      expect(t.gBox.textContent).toContain("Running the 12 edge cases");
      expect(t.calls[0]?.body).toEqual({ legacyCode: "var half = (n / 2) | 0; half;", modernCode: "M2;", schema: { n: "integer" }, functionName: "twice" });
      release(json(SCORE));
      await flush();
      expect(t.gBtn.disabled).toBe(false);
      expect(t.gBox.hidden).toBe(false);
      t.doc.dispatchEvent({ type: "lazarus:run-start" });
      expect(t.gBox.hidden).toBe(true);
      expect(t.gBox.textContent).toBe("");
    });

    it("drops the answer of a gauntlet that a new resurrection superseded", async () => {
      let release: (r: Response) => void = () => undefined;
      const t = rig(() => new Promise<Response>((resolve) => { release = resolve; }));
      t.gBtn.click();
      t.doc.dispatchEvent({ type: "lazarus:run-start" });
      release(json(SCORE));
      await flush();
      expect(t.gBox.hidden).toBe(true);
      expect(t.gBox.textContent).toBe("");
    });
  });

  describe("Seed chip and Re-Verify New Seed (shipped script)", () => {
    const result = (proofSeed: number, success = true): { detail: unknown; type: string } => ({ type: "lazarus:result", detail: { success, proofSeed, numRuns: 100 } });

    it("shows Seed: N and the run count once a result carries a proofSeed, and ignores one that does not", () => {
      const t = rig(() => Promise.resolve(json(SCORE)));
      expect(t.bar.hidden).toBe(true);
      t.doc.dispatchEvent({ type: "lazarus:result", detail: { success: true } });
      expect(t.bar.hidden).toBe(true);
      t.doc.dispatchEvent(result(1375503261));
      expect(t.bar.hidden).toBe(false);
      expect(t.seedValue.textContent).toBe("1375503261");
      expect(t.win["lastProofSeed"]).toBe(1375503261);
      expect(t.note.textContent).toBe("Parity held over 100 runs with this seed.");
      expect(t.note.className).toBe("seed-note ok");
      t.doc.dispatchEvent(result(5, false));
      expect(t.note.className).toBe("seed-note bad");
      expect(t.note.textContent).toContain("Divergence");
    });

    it("re-runs the verification with a fresh integer seed, and clears the override afterwards", async () => {
      const t = rig(() => Promise.resolve(json(SCORE)));
      t.doc.dispatchEvent(result(1375503261));
      t.reseed.click();
      await flush();
      expect(t.starts).toHaveLength(1);
      const seed = t.starts[0]?.override as number;
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(2 ** 31 - 16);
      expect(seed).not.toBe(1375503261);
      expect(t.win["lazarusSeedOverride"]).toBeUndefined();
      expect(t.note.textContent).toBe(`Re-verifying with seed ${seed}...`);
      t.reseed.click();
      await flush();
      expect(t.starts).toHaveLength(2);
    });

    it("disables the button during a run and re-enables it afterwards", () => {
      const t = rig(() => Promise.resolve(json(SCORE)));
      t.doc.dispatchEvent({ type: "lazarus:run-start" });
      expect(t.reseed.disabled).toBe(true);
      t.reseed.click();
      expect(t.starts).toHaveLength(0);
      t.doc.dispatchEvent({ type: "lazarus:run-end" });
      expect(t.reseed.disabled).toBe(false);
    });

    it("draws a new integer each time, never the previous one", () => {
      const t = rig(() => Promise.resolve(json(SCORE)));
      const fresh = (t.win["LazarusSeed"] as { freshSeed: (p?: number) => number }).freshSeed;
      const seen = new Set<number>();
      for (let i = 0; i < 40; i++) {
        const n = fresh(7);
        expect(Number.isInteger(n) && n >= 0 && n < 2 ** 31 - 16 && n !== 7).toBe(true);
        seen.add(n);
      }
      expect(seen.size).toBeGreaterThan(30);
    });
  });

  describe("offline Ed25519 verification of a certificate that signs its proof seed (shipped lz-sig script, node WebCrypto)", () => {
    type Verdict = { supported: boolean; valid?: boolean; reason?: string };
    const verifyOffline = (sig: unknown, code: string): Promise<Verdict> => {
      const fn = runInlineScript(`${regionOf("lz-sig")}; lzOfflineVerify`, { window: {}, document: new FakeDocument() }) as (s: unknown, sig: unknown, code: string) => Promise<Verdict>;
      return fn(webcrypto.subtle, sig, code);
    };
    const CODE = "export const x = 1;\n";
    const seeded = (): ReturnType<typeof signCertificate> => signCertificate({ legacySource: "var x = 1;", resurrectedSource: CODE, paritySummary: "exact Object.is parity, 100 fuzz runs, 1 attempt", tscStrictErrors: 0, issuedAt: "2026-01-01T00:00:00.000Z", proofSeed: 1375503261 });
    const asSig = (b: ReturnType<typeof signCertificate>, payload: unknown = b.payload): Record<string, unknown> => ({ payload, signatureB64: b.signatureB64, publicKeyPem: b.publicKeyPem, keyId: b.keyId });
    it("builds the same canonical bytes as the server, with and without a seed", async () => {
      const canonical = runInlineScript(`${regionOf("lz-sig")}; lzCanonicalPayload`, { window: {}, document: new FakeDocument() }) as (p: unknown) => string;
      const block = seeded();
      expect(canonical(block.payload)).toBe(block.canonical);
      const plain = signCertificate({ legacySource: "var x = 1;", resurrectedSource: CODE, paritySummary: "x", issuedAt: "2026-01-01T00:00:00.000Z" });
      expect(canonical(plain.payload)).toBe(plain.canonical);
      expect(plain.canonical).not.toContain("proofSeed");
    });
    it("verifies a seeded certificate offline, and catches a changed or malformed seed", async () => {
      const block = seeded();
      expect(await verifyOffline(asSig(block), CODE)).toMatchObject({ supported: true, valid: true });
      expect((await verifyOffline(asSig(block, { ...block.payload, proofSeed: 1375503262 }), CODE)).reason).toMatch(/^Signature mismatch/);
      const { proofSeed: _seed, ...stripped } = block.payload;
      expect((await verifyOffline(asSig(block, stripped), CODE)).reason).toMatch(/^Signature mismatch/);
      for (const bad of [1.5, "7", 2 ** 31, null]) expect(await verifyOffline(asSig(block, { ...block.payload, proofSeed: bad }), CODE), String(bad)).toMatchObject({ valid: false, reason: "Invalid certificate payload" });
    });
    it("still verifies a certificate signed without a seed", async () => {
      const plain = signCertificate({ legacySource: "var x = 1;", resurrectedSource: CODE, paritySummary: "x", issuedAt: "2026-01-01T00:00:00.000Z" });
      expect(await verifyOffline(asSig(plain), CODE)).toMatchObject({ supported: true, valid: true });
    });
  });

  describe("Purity proof details", () => {
    const pill = (r: unknown): { value: string; tone: string } => (runInlineScript(`${regionOf("lz-proof")}; lzProofPills`, {}) as (r: unknown, c: unknown) => Array<{ id: string; value: string; tone: string }>)(r, {}).find((p) => p.id === "purity") ?? { value: "", tone: "" };
    const proof = (extra: Record<string, unknown>): Record<string, unknown> => ({ success: true, fuzzReport: { totalRuns: 80 }, certificate: { signature: {} }, purityProof: { globalLeaksDetected: [], globalLeaksEliminated: true, prototypeSafe: true, inputMutationParity: true, legacyMutatesInput: true, legacyLeakedGlobals: [], samples: 6, proven: true, details: [], ...extra } });
    it("names Proto-Pollution Blocked on the purity pill when the exploit probe was blocked, and Zero leaks otherwise", () => {
      expect(pill(proof({ protoPollutionBlocked: true }))).toMatchObject({ tone: "ok", value: "Proto-Pollution Blocked" });
      expect(pill(proof({}))).toMatchObject({ tone: "ok", value: "Zero leaks" });
      expect(pill(proof({ protoPollutionBlocked: false, proven: false }))).toMatchObject({ tone: "bad", value: "NOT PROVEN" });
      expect(pill(proof({ protoPollutionBlocked: true, globalLeaksDetected: ["total"] })).value).toBe("Fixed 1 leak");
    });
    it("lists a Proto-Pollution Blocked row in the purity details", () => {
      expect(html).toContain('["protoPollutionBlocked", p.protoPollutionBlocked ? "Proto-Pollution Blocked: JSON.parse(');
      expect(html).toContain("Proto-Pollution NOT blocked: the exploit payload polluted Object.prototype");
    });
  });
});
// ---------------------------------------------------------------------------
// V19 Graveyard and Graph Studio: Famous npm Classics, the Tab 2 Module Inspector and the Public API Contract badge
// ---------------------------------------------------------------------------
describe("V19 Famous npm Classics, Module Inspector and Public API Contract badge", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const SPECS = ["left-pad@1.3.0", "is-number@3.0.0", "ms@0.7.1", "decamelize@1.2.0", "pad-left@2.1.0"];
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  };

  describe("markup", () => {
    it("ships the Famous npm Classics chip strip inside the npm Graveyard panel, next to the older chips, with no new tab", () => {
      const panel = html.slice(html.indexOf('<div class="graveyard" id="npmGraveyard">'), html.indexOf('<input id="modName"'));
      expect(panel).toContain('<div class="gy-classics" id="classicChips" role="group"');
      expect(panel).toContain('<span class="gy-classics-title">Famous npm Classics</span>');
      const chips = [...panel.matchAll(/<button type="button" class="gy-chip gy-classic" data-spec="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map((m) => [m[1], m[2]]);
      expect(chips).toEqual([["left-pad@1.3.0", "left-pad"], ["is-number@3.0.0", "is-number"], ["ms@0.7.1", "ms"], ["decamelize@1.2.0", "decamelize"], ["pad-left@2.1.0", "pad-left"]]);
      // V23: the older duplicate chip row (#npmChips) is gone; the classics strip and the IMPORT NPM box are the only ways in.
      expect(html).not.toContain("npmChips");
      expect(panel).not.toMatch(/<button type="button" class="gy-chip" data-spec=/);
      expect(panel).toContain('<button id="npmImportBtn" class="gy-go" type="button">IMPORT NPM</button>');
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    });

    it("ships the Tab 2 contract badge, the Module Inspector region and an accessible graph", () => {
      const graph = html.slice(html.indexOf('<div class="studio-pane" id="pane-graph"'), html.indexOf('<div class="studio-pane" id="pane-redteam"'));
      expect(graph).toContain('<span class="cycle-pill" id="graphCyclePill" role="status" hidden></span>\n          <span class="api-pill" id="graphApiPill" role="status" hidden></span>');
      expect(graph).toContain('<section class="module-inspector" id="moduleInspector" role="region" aria-label="Module Inspector" aria-live="polite" hidden>');
      for (const id of ["miFile", "miRoles", "miTsc", "miApi", "miRightTitle", "miDiff"]) expect(graph, id).toContain(`id="${id}"`);
      expect(graph.indexOf('id="graphVerdict"')).toBeLessThan(graph.indexOf('id="moduleInspector"'));
      expect(graph.indexOf('id="moduleInspector"')).toBeLessThan(graph.indexOf('id="graphLog"'));
      expect(graph).toContain('<svg id="graphSvg" role="group" aria-label="Dependency graph: select a module to inspect it"></svg>');
    });

    it("makes every graph node a keyboard- and click-operable button with a selection ring", () => {
      expect(html).toContain('role: "button", "aria-pressed": f === selected ? "true" : "false"');
      expect(html).toContain('tabindex: "0"');
      expect(html).toContain('g.addEventListener("click", () => selectNode(f));');
      expect(html).toContain('if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectNode(f); }');
      expect(html).toContain('n.g.setAttribute("class", nodeClass(file));');
      const css = html.slice(html.indexOf("/* ---- V20:"), html.indexOf("/* ---- V19:"));
      for (const s of [".gy-classics", ".gy-classic", ".gy-origin.snap", ".api-pill", ".api-pill.bad", "#graphSvg .node.selected rect", ".module-inspector", ".mi-role.cycle-member", ".mi-tsc.ok", ".mi-cell.del", ".mi-cell.add"]) expect(css, s).toContain(s);
      expect(css).not.toMatch(/redteam|\.rt-|Red-Team/i);
      expect(html.indexOf("/* ---- V20:")).toBeGreaterThan(html.indexOf("/* ---- Red-Team Lab"));
    });

    it("adds no script block: the stale-proof script is still the last one, and Tab 3 stays byte-identical", () => {
      expect(html.lastIndexOf("<script>")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
      const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
      const between = (a: string, b: string): string => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + a.length));
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(html).toContain(SPEC_BADGE);
      const tab3 = html.slice(html.indexOf('<div class="studio-pane" id="pane-redteam"'), html.indexOf('<div class="dna-scrim"'));
      expect(tab3).not.toMatch(/classicChips|moduleInspector|graphApiPill|graveyard|apiContract/i);
      const ids = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
      for (const id of ["classicChips", "graphApiPill", "moduleInspector", "miFile", "miRoles", "miTsc", "miApi", "miRightTitle", "miDiff"]) expect(ids.filter((x) => x === id), id).toHaveLength(1);
      expect(html).toMatch(/id="badgeTests">\d+ Verified Tests</);
    });
  });

  describe("the Module Inspector's pure helpers (shipped lz-inspect region)", () => {
    const api = runInlineScript(`${regionOf("lz-cycle")}\n${regionOf("lz-inspect")}\n({ roles: lzRolesOf, align: lzAlignRows, pill: lzApiPillText, label: lzExportLabel, errors: lzFileErrors })`, {}) as {
      roles: (file: string, edges: Array<{ from: string; to: string }>, entry: string) => string[];
      align: (lines: Array<{ kind: string; text: string }>, limit: number) => Array<{ left: string | null; right: string | null; leftKind: string; rightKind: string }>;
      pill: (c: { breakingChanges: number; totalExports: number; preservedExports: number }) => string;
      label: (d: { name: string; form: string; kind: string; arity: number | null }) => string;
      errors: (tc: unknown, file: { tsPath: string; esmPath: string }) => number | null;
    };
    const edge = (from: string, to: string): { from: string; to: string } => ({ from, to });

    it("names the cycle role first, then Entry, Leaf or Intermediate (circular ledger)", () => {
      const edges = [edge("index.cjs", "tax.cjs"), edge("index.cjs", "discount.cjs"), edge("tax.cjs", "discount.cjs"), edge("discount.cjs", "tax.cjs")];
      expect(api.roles("tax.cjs", edges, "index.cjs")).toEqual(["Cycle Member"]);
      expect(api.roles("discount.cjs", edges, "index.cjs")).toEqual(["Cycle Member"]);
      expect(api.roles("index.cjs", edges, "index.cjs")).toEqual(["Entry"]);
    });
    it("names Leaf for a module without dependencies, Intermediate for a middle one, and both for a lone entry", () => {
      const edges = [edge("invoice.cjs", "tax.cjs"), edge("invoice.cjs", "money.cjs"), edge("tax.cjs", "money.cjs")];
      expect(api.roles("money.cjs", edges, "invoice.cjs")).toEqual(["Leaf"]);
      expect(api.roles("tax.cjs", edges, "invoice.cjs")).toEqual(["Intermediate"]);
      expect(api.roles("invoice.cjs", edges, "invoice.cjs")).toEqual(["Entry"]);
      expect(api.roles("only.cjs", [], "only.cjs")).toEqual(["Entry", "Leaf"]);
      expect(api.roles("self.cjs", [edge("self.cjs", "self.cjs")], "x.cjs")).toEqual(["Cycle Member"]);
    });
    it("aligns a diff into side-by-side rows: unchanged on both sides, a changed block as removed left and added right", () => {
      const lines = [
        { kind: "same", text: "a" },
        { kind: "del", text: "var x = 1;" },
        { kind: "del", text: "var y = 2;" },
        { kind: "add", text: "const x = 1;" },
        { kind: "same", text: "b" },
        { kind: "add", text: "export default x;" },
      ];
      expect(api.align(lines, 100)).toEqual([
        { left: "a", right: "a", leftKind: "same", rightKind: "same" },
        { left: "var x = 1;", right: "const x = 1;", leftKind: "del", rightKind: "add" },
        { left: "var y = 2;", right: null, leftKind: "del", rightKind: "blank" },
        { left: "b", right: "b", leftKind: "same", rightKind: "same" },
        { left: null, right: "export default x;", leftKind: "blank", rightKind: "add" },
      ]);
      expect(api.align(lines, 2)).toHaveLength(3);
      expect(api.align([], 10)).toEqual([]);
    });
    it("words the contract badge as the spec says, singular and plural", () => {
      expect(api.pill({ breakingChanges: 0, totalExports: 6, preservedExports: 6 })).toBe("Public API Contract: 0 Breaking Changes (6/6 Exports Preserved)");
      expect(api.pill({ breakingChanges: 1, totalExports: 6, preservedExports: 5 })).toBe("Public API Contract: 1 Breaking Change (5/6 Exports Preserved)");
      expect(api.pill({ breakingChanges: 2, totalExports: 3, preservedExports: 1 })).toBe("Public API Contract: 2 Breaking Changes (1/3 Exports Preserved)");
    });
    it("labels exports by name and arity, defaults, values and classes", () => {
      expect(api.label({ name: "taxOf", form: "named", kind: "function", arity: 1 })).toBe("taxOf(1)");
      expect(api.label({ name: "default", form: "default", kind: "function", arity: 2 })).toBe("default(2)");
      expect(api.label({ name: "RATE", form: "named", kind: "value", arity: null })).toBe("RATE");
      expect(api.label({ name: "Counter", form: "named", kind: "class", arity: 1 })).toBe("Counter(1) class");
      expect(api.label({ name: "f", form: "named", kind: "function", arity: null })).toBe("f(0)");
    });
    it("counts the tsc diagnostics of one file, and is null without a typecheck", () => {
      const tc = { diagnostics: [{ file: "tax.ts" }, { file: "tax.ts" }, { file: "money.ts" }] };
      expect(api.errors(tc, { tsPath: "tax.ts", esmPath: "tax.js" })).toBe(2);
      expect(api.errors(tc, { tsPath: "slug.ts", esmPath: "slug.js" })).toBe(0);
      expect(api.errors({ diagnostics: [] }, { tsPath: "a.ts", esmPath: "a.js" })).toBe(0);
      expect(api.errors({}, { tsPath: "a.ts", esmPath: "a.js" })).toBe(0);
      expect(api.errors(undefined, { tsPath: "a.ts", esmPath: "a.js" })).toBeNull();
    });
  });

  describe("the npm Graveyard script (shipped, minimal DOM, scripted fetch)", () => {
    interface Rig {
      doc: FakeDocument;
      calls: Array<{ url: string; body: Record<string, unknown> }>;
      el: Record<string, FakeElement>;
      classics: FakeElement[];
      win: Record<string, unknown>;
      starts: number;
    }
    function rig(respond: (url: string, body: Record<string, unknown>) => Response | Promise<Response>): Rig {
      const doc = new FakeDocument();
      const names = ["legacyCode", "modName", "schemaJson", "simulateBug", "presetSelect", "runBtn", "certCard", "npmPill", "npmError", "npmImportBtn", "npmSpec", "classicChips"];
      const el: Record<string, FakeElement> = {};
      for (const n of names) el[n] = doc.element(n.endsWith("Btn") ? "button" : "div", n);
      const chip = (spec: string, cls: string): FakeElement => { const c = new FakeElement("button"); c.dataset["spec"] = spec; c.className = cls; return c; };
      const classics = SPECS.map((s) => chip(s, "gy-chip gy-classic"));
      (el["classicChips"] as unknown as { querySelectorAll: () => FakeElement[] }).querySelectorAll = () => classics;
      const calls: Rig["calls"] = [];
      const win: Record<string, unknown> = {};
      const state = { starts: 0 };
      win["LazarusRun"] = { start: () => { state.starts++; return Promise.resolve(null); } };
      const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        calls.push({ url, body });
        return Promise.resolve(respond(url, body));
      };
      const source = inlineScripts.find((s) => s.includes("// ---- npm Graveyard importer")) ?? "";
      runInlineScript(source, { document: doc, window: win, fetch: fetchImpl, navigator: {}, Blob, URL });
      const rg = { doc, calls, el, classics, win } as Rig;
      Object.defineProperty(rg, "starts", { get: () => state.starts });
      return rg;
    }
    const SNAP = (spec: string, extra: Record<string, unknown> = {}): Record<string, unknown> => {
      const [name = "", version = ""] = [spec.slice(0, spec.lastIndexOf("@")), spec.slice(spec.lastIndexOf("@") + 1)];
      return { packageName: name, version, spec, cdnHost: "lazarus-curated", url: `https://www.npmjs.com/package/${name}/v/${version}`, byteLength: 1137, sha256: "a".repeat(64), source: `// ${spec}\nmodule.exports = function (a) { return a; };`, detectedIdioms: ["CommonJS export"], suggestedSchema: { str: "string", len: "integer" }, functionName: "anonymousSpecimen", functions: [], origin: "curated-snapshot", license: "WTFPL", classic: { author: "azer (Azer Koçulu)", homepage: "h", repository: "r", summary: "s", traps: ["string coercion", "bitwise halving"], modifications: [] }, ...extra };
    };

    it("a Famous npm Classics chip imports the curated snapshot, shows its provenance badge and starts the resurrection", async () => {
      const t = rig((_url, body) => json(SNAP(String(body["packageSpec"]))));
      t.classics[0]?.click();
      expect(t.classics.every((c) => c.disabled)).toBe(true);
      await flush();
      expect(t.calls).toEqual([{ url: "/api/import/npm", body: { packageSpec: "left-pad@1.3.0", source: "snapshot" } }]);
      expect(t.el["npmSpec"]?.value).toBe("left-pad@1.3.0");
      expect(t.el["legacyCode"]?.value).toBe("// left-pad@1.3.0\nmodule.exports = function (a) { return a; };");
      expect(t.el["modName"]?.value).toBe("leftPad");
      expect(JSON.parse(t.el["schemaJson"]?.value ?? "{}")).toEqual({ str: "string", len: "integer" });
      expect(t.win["lazarusProvenance"]).toEqual({ kind: "npm", label: "left-pad", version: "1.3.0", cdnHost: "lazarus-curated", url: "https://www.npmjs.com/package/left-pad/v/1.3.0", byteLength: 1137, license: "WTFPL" });
      const pill = t.el["npmPill"];
      expect(pill?.style["display"]).toBe("block");
      expect(pill?.textContent).toContain("left-pad@1.3.0");
      expect(pill?.textContent).toContain("CURATED SNAPSHOT");
      expect(pill?.textContent).toContain("WTFPL license");
      expect(pill?.textContent).toContain("azer (Azer Koçulu)");
      expect(pill?.textContent).toContain("Legacy traps: string coercion; bitwise halving");
      expect(t.starts).toBe(1);
      expect(t.classics.every((c) => !c.disabled)).toBe(true);
    });

    it("names each classic after its package (leftPad, isNumber, ms, decamelize, padLeft)", async () => {
      const names: string[] = [];
      for (const [i, spec] of SPECS.entries()) {
        const t = rig((_u, body) => json(SNAP(String(body["packageSpec"]))));
        t.classics[i]?.click();
        await flush();
        expect(t.calls[0]?.body).toEqual({ packageSpec: spec, source: "snapshot" });
        names.push(t.el["modName"]?.value ?? "");
        expect(t.starts, spec).toBe(1);
      }
      expect(names).toEqual(["leftPad", "isNumber", "ms", "decamelize", "padLeft"]);
    });

    it("does not start a resurrection when the import fails, and shows why", async () => {
      const t = rig(() => json({ error: "ms@0.7.1 is not one of the curated npm Graveyard Classics", code: "NOT_FOUND" }, 404));
      t.classics[2]?.click();
      await flush();
      expect(t.starts).toBe(0);
      expect(t.el["npmError"]?.style["display"]).toBe("block");
      expect(t.el["npmError"]?.textContent).toContain("NOT_FOUND");
      expect(t.classics.every((c) => !c.disabled)).toBe(true);
    });

    it("IMPORT NPM asks for auto (live first, curated fallback); a typed classic never flakes", async () => {
      const t = rig((_u, body) => json(SNAP(String(body["packageSpec"]), { origin: "curated-snapshot", fallback: { code: "UPSTREAM_ERROR", message: "unpkg.com answered HTTP 429" } })));
      t.el["npmSpec"]!.value = "left-pad@1.3.0";
      t.el["npmImportBtn"]?.click();
      await flush();
      expect(t.calls[0]?.body).toEqual({ packageSpec: "left-pad@1.3.0", source: "auto" });
      expect(t.el["npmPill"]?.textContent).toContain("The live CDN answered UPSTREAM_ERROR; the curated snapshot was used instead.");
      expect(t.starts).toBe(0);
      t.el["npmSpec"]!.value = "is-number@3.0.0";
      t.el["npmImportBtn"]?.click();
      await flush();
      expect(t.calls[1]?.body).toEqual({ packageSpec: "is-number@3.0.0", source: "auto" });
    });

    it("keeps a plain live import of any other package as it was (no origin line)", async () => {
      const t = rig(() => json(SNAP("escape-string-regexp@1.0.5", { origin: undefined, license: undefined, classic: undefined, cdnHost: "unpkg.com" })));
      t.el["npmSpec"]!.value = "escape-string-regexp@1.0.5";
      t.el["npmImportBtn"]?.click();
      await flush();
      expect(t.el["npmPill"]?.textContent).not.toContain("CURATED");
      expect(t.el["npmPill"]?.textContent).not.toContain("LIVE CDN");
      expect(t.win["lazarusProvenance"]).not.toHaveProperty("license");
      expect(t.starts).toBe(0);
    });

    it("exposes LazarusNpm for the page", () => {
      const t = rig(() => json(SNAP("left-pad@1.3.0")));
      expect(typeof (t.win["LazarusNpm"] as { importNpm: unknown }).importNpm).toBe("function");
    });
  });
});
// ---------------------------------------------------------------------------
// V20 Time-Travel and Adoption: the Time-Travel Stepper, the #proof= permalink, the Debt Scorecard, the CI gate and the shield
// ---------------------------------------------------------------------------
describe("V20 Time-Travel Stepper, #proof= permalink, Debt Scorecard + CI Gate and Copy Badge SVG", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const v20Script = (): string => regionOf("lz-v20");

  describe("markup, CSS and script placement", () => {
    it("puts the stepper bar in the legacy diff card, between its head and the diff, hidden until a run", () => {
      const card = html.slice(html.indexOf('<div class="diff-block" id="legacyDiffBlock" hidden>'), html.indexOf('<div class="trap-card" id="trapCard"'));
      expect(card.indexOf('class="diff-head"')).toBeLessThan(card.indexOf('id="ttBar"'));
      expect(card.indexOf('id="ttBar"')).toBeLessThan(card.indexOf('id="legacyDiff"'));
      expect(card).toContain('<div class="tt-bar" id="ttBar" role="group" aria-label="Time-Travel Stepper: scrub through the real pipeline stages" hidden>');
      for (const [id, label] of [["ttPrev", "Prev"], ["ttPlay", "Play"], ["ttNext", "Next"]]) expect(card).toMatch(new RegExp(`<button type="button" class="tt-btn[^"]*" id="${id}"[^>]*>${label}</button>`));
      expect(card).toContain('<span class="tt-pills" id="ttPills"></span>');
      expect(card).toContain('<span class="tt-note" id="ttNote" role="status" aria-live="polite"></span>');
      expect(card).toContain('id="ttPlay" aria-pressed="false"');
    });

    it("keeps the four primary bundle actions visible in order (PR Summary, .zip, PR Preview, Proof Link) and tucks the five secondary ones into the More menu with their ids", () => {
      expect(html).toMatch(/id="copyPrSummaryBtn"[^\n]*>Copy GitHub PR Summary<\/button>\r?\n\s*<button id="downloadZipBtn"[^\n]*Download \.zip PR Archive<\/button>\r?\n\s*<button id="prPreviewBtn" type="button"[^\n]*>PR Preview<\/button>\r?\n\s*<button id="copyProofLinkBtn" type="button" class="proof-link-btn"[^\n]*>Copy Proof Link<\/button>\r?\n\s*<details class="more-menu" id="moreMenu">/);
      const menuStart = html.indexOf('<details class="more-menu" id="moreMenu">');
      const menu = html.slice(menuStart, html.indexOf("</details>", menuStart));
      expect([...menu.matchAll(/<button id="(\w+)"/g)].map((m) => m[1])).toEqual(["copyBundleBtn", "downloadFileBtn", "downloadBundleBtn", "copyBadgeBtn", "copyLinkBtn"]);
      for (const id of ["copyPrSummaryBtn", "downloadZipBtn", "prPreviewBtn", "copyProofLinkBtn"]) expect(menu).not.toContain(`id="${id}"`);
      expect(html.indexOf('id="bundlePanel"')).toBeLessThan(html.indexOf('id="copyPrSummaryBtn"'));
      expect(html.indexOf('id="copyPrSummaryBtn"')).toBeLessThan(html.indexOf('id="probeCard"'));
      const allIds = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
      expect(allIds.filter((id, i) => allIds.indexOf(id) !== i)).toEqual([]);
      expect(html).toContain('<div class="badge-preview" id="badgePreview" role="status" aria-live="polite" hidden></div>');
      expect(html).toContain('<span id="proofReplayPill" class="proof-replay-pill" role="status" aria-live="polite" hidden></span>');
    });

    it("puts the Debt Scorecard and the CI gate toggle in the SARIF Audit drawer", () => {
      const drawer = html.slice(html.indexOf('<aside class="dna-drawer" id="sarifDrawer"'), html.indexOf('<div class="dna-scrim" id="prScrim"'));
      expect(drawer.indexOf('id="sarifSummary"')).toBeLessThan(drawer.indexOf('id="debtCard"'));
      expect(drawer.indexOf('id="debtCard"')).toBeLessThan(drawer.indexOf('id="sarifChips"'));
      expect(drawer).toContain('<h3 id="debtTitle">Legacy Debt Scorecard</h3>');
      expect(drawer).toContain('<button type="button" class="hdr-btn debt-ci-btn" id="ciToggle" aria-expanded="false" aria-controls="ciLog">Simulate GitHub CI Gate</button>');
      expect(drawer).toContain('<div class="ci-gate" id="ciLog" role="region"');
      expect(drawer).toContain("hidden></div>");
    });

    it("loads one new script before the stale-proof script, adds no tab, and keeps its CSS outside the Red-Team region", () => {
      expect(html.indexOf("/* lz-v20:start */")).toBeGreaterThan(html.indexOf("/* lz-v19:end */"));
      expect(html.indexOf("/* lz-v20:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
      expect(html.lastIndexOf("<script>")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
      const css = html.slice(html.indexOf("/* ---- Time-Travel and Adoption (spec v20)"), html.indexOf("/* ---- V20:"));
      for (const s of [".tt-bar", ".tt-pill.on", ".tt-pill.tt-rollback.on", ".proof-link-btn", ".badge-btn", ".badge-preview", ".proof-replay-pill", ".debt-card", ".debt-grade.A", ".debt-fill.bad", ".ci-run.FAIL h4", ".ci-run.PASS h4", ".ci-run pre .err"]) expect(css, s).toContain(s);
      expect(css).not.toMatch(/redteam|\.rt-|Red-Team/i);
      expect(html.indexOf("/* ---- Time-Travel and Adoption (spec v20)")).toBeGreaterThan(html.indexOf("/* ---- Red-Team Lab"));
      expect(v20Script()).not.toMatch(/redteam|redTeam|rtLog|rtButtons|rt-btn/i);
      // The only network traffic of the new script is none: the link is client-side and the shield is built in the page.
      expect(v20Script()).not.toContain("fetch(");
    });

    it("keeps the three Tab 3 SHA-256 invariants, unique ids and the live Kiro Specs count", () => {
      const sha = (x: string): string => createHash("sha256").update(x).digest("hex");
      const between = (a: string, b: string): string => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + a.length));
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(html).toContain(SPEC_BADGE);
      const tab3 = html.slice(html.indexOf('<div class="studio-pane" id="pane-redteam"'), html.indexOf('<div class="dna-scrim"'));
      expect(tab3).not.toMatch(/ttBar|copyProofLinkBtn|copyBadgeBtn|debtCard|proofReplayPill|#proof=|pipelineStages/i);
      const ids = [...html.slice(0, html.indexOf("<script>")).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
      for (const id of ["ttBar", "ttPrev", "ttPlay", "ttNext", "ttPills", "ttNote", "copyProofLinkBtn", "copyBadgeBtn", "badgePreview", "proofReplayPill", "debtCard", "debtScoreVal", "debtGrade", "debtBars", "ciToggle", "ciLog"]) expect(ids.filter((x) => x === id), id).toHaveLength(1);
      expect(html).toMatch(/id="badgeTests">\d+ Verified Tests</);
    });
  });

  describe("lzMakeStepper (shipped lz-timetravel region, fake timers)", () => {
    interface Stage { stage: number; id: string; label: string; code: string; compareTo: string | null; summary: string }
    const STAGES: Stage[] = [
      { stage: 0, id: "legacy", label: "Legacy", code: "var h = 0;", compareTo: null, summary: "The specimen as written: 1 line." },
      { stage: 1, id: "candidate", label: "Candidate", code: "let h = Math.trunc(0) || 0;", compareTo: "legacy", summary: "2 AST rewrites." },
      { stage: 2, id: "rollback", label: "Rollback", code: "let h = 0 | 0;", compareTo: "candidate", summary: "Counterexample n = -0 broke Object.is parity." },
      { stage: 3, id: "typed", label: "Typed", code: "export function f(n: number): number { return 0 | 0; }", compareTo: "rollback", summary: "tsc --strict: 0 errors." },
      { stage: 4, id: "verified", label: "Verified", code: "let h = 0 | 0;", compareTo: "legacy", summary: "Verified artifact." },
    ];
    function rig() {
      const doc = new FakeDocument();
      const el = (tag: string): FakeElement => doc.createElement(tag);
      const env = { bar: el("div"), pills: el("span"), note: el("span"), prev: el("button"), next: el("button"), play: el("button"), diffEl: el("div"), statsEl: el("span"), delayMs: 1500 };
      env.bar.hidden = true;
      const drawn: Array<{ old: string; next: string }> = [];
      let defaults = 0;
      const timers = new Map<number, () => void>();
      let nextId = 1;
      const full = {
        ...env,
        legacyText: () => "var h = 0;\n",
        showDefault: () => { defaults++; },
        renderDiff: (_c: unknown, old: string, next: string) => { drawn.push({ old, next }); },
        createEl: (tag: string) => doc.createElement(tag),
        setTimer: (fn: () => void) => { const id = nextId++; timers.set(id, fn); return id; },
        clearTimer: (id: number) => { timers.delete(id); },
      };
      type Stepper = { setStages(l: unknown): void; select(i: number): boolean; next(): boolean; prev(): boolean; play(): void; pause(): void; settle(): void; reset(): void; index(): number; count(): number; playing(): boolean };
      const stepper = (runInlineScript(`${regionOf("lz-timetravel")}; lzMakeStepper`, {}) as (e: typeof full) => Stepper)(full);
      const fire = (): void => { const [id, fn] = [...timers.entries()][0] ?? []; if (id !== undefined && fn !== undefined) { timers.delete(id); fn(); } };
      return { env, stepper, drawn, defaults: () => defaults, timers, fire };
    }
    const pillState = (t: ReturnType<typeof rig>): string[] => t.env.pills.children.map((c) => `${c.textContent}${c.getAttribute("aria-pressed") === "true" ? "*" : ""}`);

    it("shows one pill per real stage with the last one selected, and does not touch the diff (the default view stays the final verified diff)", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      expect(t.env.bar.hidden).toBe(false);
      expect(pillState(t)).toEqual(["0 \u00b7 Legacy", "1 \u00b7 Candidate", "2 \u00b7 Rollback", "3 \u00b7 Typed", "4 \u00b7 Verified*"]);
      expect(t.stepper.index()).toBe(4);
      expect(t.drawn).toEqual([]);
      expect(t.defaults()).toBe(0);
      expect(t.env.note.textContent).toBe("Stage 4 \u00b7 Verified: Verified artifact.");
      expect(t.env.prev.disabled).toBe(false);
      expect(t.env.next.disabled).toBe(true);
      expect(t.env.play.textContent).toBe("Play");
    });

    it("clicking a pill shows that stage against its base: the previous candidate for a rollback, the legacy text for a candidate", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      t.env.pills.children[2]?.click();
      expect(t.drawn.at(-1)).toEqual({ old: "let h = Math.trunc(0) || 0;", next: "let h = 0 | 0;" });
      expect(t.env.note.textContent).toBe("Stage 2 \u00b7 Rollback: Counterexample n = -0 broke Object.is parity.");
      expect(pillState(t)[2]).toBe("2 \u00b7 Rollback*");
      expect(t.env.pills.children[2]?.className).toBe("tt-pill tt-rollback on");
      t.env.pills.children[1]?.click();
      expect(t.drawn.at(-1)).toEqual({ old: "var h = 0;", next: "let h = Math.trunc(0) || 0;" });
      t.env.pills.children[3]?.click();
      expect(t.drawn.at(-1)).toEqual({ old: "let h = 0 | 0;", next: "export function f(n: number): number { return 0 | 0; }" });
      t.env.pills.children[0]?.click();
      expect(t.drawn.at(-1)).toEqual({ old: "var h = 0;", next: "var h = 0;" });
      expect(t.env.prev.disabled).toBe(true);
      expect(t.env.next.disabled).toBe(false);
    });

    it("shows the default diff again on the last stage", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      t.stepper.select(1);
      const drawn = t.drawn.length;
      t.env.pills.children[4]?.click();
      expect(t.defaults()).toBe(1);
      expect(t.drawn).toHaveLength(drawn);
    });

    it("Prev and Next stop at the ends", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      expect(t.stepper.next()).toBe(false);
      expect(t.stepper.prev()).toBe(true);
      expect(t.stepper.index()).toBe(3);
      t.stepper.select(0);
      expect(t.stepper.prev()).toBe(false);
      expect(t.stepper.next()).toBe(true);
      expect(t.stepper.index()).toBe(1);
      expect(t.stepper.select(9)).toBe(false);
      expect(t.stepper.select(-1)).toBe(false);
    });

    it("Play animates the stages in order with a timer and stops on the last; Play again restarts from the first", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      t.stepper.select(2);
      t.stepper.play();
      expect(t.stepper.playing()).toBe(true);
      expect(t.env.play.textContent).toBe("Pause");
      expect(t.env.play.getAttribute("aria-pressed")).toBe("true");
      expect(t.timers.size).toBe(1);
      t.fire();
      expect(t.stepper.index()).toBe(3);
      expect(t.stepper.playing()).toBe(true);
      t.fire();
      expect(t.stepper.index()).toBe(4);
      expect(t.stepper.playing()).toBe(false);
      expect(t.env.play.textContent).toBe("Play");
      expect(t.timers.size).toBe(0);
      t.stepper.play();
      expect(t.stepper.index()).toBe(0);
      expect(t.drawn.at(-1)).toEqual({ old: "var h = 0;", next: "var h = 0;" });
      const visited: number[] = [];
      while (t.stepper.playing()) { t.fire(); visited.push(t.stepper.index()); }
      expect(visited).toEqual([1, 2, 3, 4]);
    });

    it("Pause stops the animation, and choosing a stage while it plays pauses it", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      t.stepper.select(0);
      t.stepper.play();
      t.fire();
      expect(t.stepper.index()).toBe(1);
      t.stepper.play();
      expect(t.stepper.playing()).toBe(false);
      expect(t.timers.size).toBe(0);
      expect(t.env.play.textContent).toBe("Play");
      t.stepper.play();
      t.stepper.select(3);
      expect(t.stepper.playing()).toBe(false);
      expect(t.timers.size).toBe(0);
      expect(t.stepper.index()).toBe(3);
    });

    it("settle() puts it back on the last stage without redrawing (another control took over the diff)", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      t.stepper.select(1);
      const drawn = t.drawn.length;
      t.stepper.settle();
      expect(t.stepper.index()).toBe(4);
      expect(t.drawn).toHaveLength(drawn);
      expect(pillState(t)[4]).toBe("4 \u00b7 Verified*");
    });

    it("hides itself for fewer than two stages, ignores malformed stages, and reset() clears everything", () => {
      const t = rig();
      t.stepper.setStages([STAGES[0]]);
      expect(t.env.bar.hidden).toBe(true);
      expect(t.stepper.count()).toBe(1);
      t.stepper.setStages(undefined);
      expect(t.stepper.count()).toBe(0);
      t.stepper.setStages([null, 5, { id: "x" }, ...STAGES.slice(0, 2)]);
      expect(t.stepper.count()).toBe(2);
      expect(t.env.bar.hidden).toBe(false);
      t.stepper.setStages(STAGES);
      t.stepper.select(0);
      t.stepper.play();
      t.stepper.reset();
      expect(t.env.bar.hidden).toBe(true);
      expect(t.env.pills.children).toHaveLength(0);
      expect(t.env.note.textContent).toBe("");
      expect(t.timers.size).toBe(0);
      expect(t.stepper.playing()).toBe(false);
      t.stepper.play();
      expect(t.stepper.playing()).toBe(false);
    });

    it("loading new stages stops a running animation", () => {
      const t = rig();
      t.stepper.setStages(STAGES);
      t.stepper.select(0);
      t.stepper.play();
      t.stepper.setStages(STAGES.slice(0, 3));
      expect(t.stepper.playing()).toBe(false);
      expect(t.timers.size).toBe(0);
      expect(t.stepper.index()).toBe(2);
    });
  });

  describe("lzEncodeProof and lzDecodeProof (shipped lz-proof-link region)", () => {
    const api = runInlineScript(`${regionOf("lz-proof-link")}; ({ enc: lzEncodeProof, dec: lzDecodeProof, max: LZ_PROOF_MAX, keys: LZ_PROOF_KEYS })`, { btoa, atob }) as {
      keys: string[];
      enc: (s: unknown) => { ok: boolean; hash?: string; length?: number; error?: string };
      dec: (h: unknown, ids?: string[]) => Record<string, unknown>;
      max: number;
    };
    const hashOf = (obj: unknown): string => `#proof=${Buffer.from(JSON.stringify(obj), "utf8").toString("base64url")}`;
    const SCHEMA = { n: "integer" };
    const PRESETS = ["bitwise", "es5-string-hash", "legacyLeakyMutator"];

    it("round-trips a preset: id, schema and seed, as URL-safe base64 under 8 KB", () => {
      const enc = api.enc({ presetId: "es5-string-hash", schema: { text: "string" }, seed: 1375503261 });
      expect(enc.ok).toBe(true);
      expect(enc.hash).toMatch(/^#proof=[A-Za-z0-9_-]+$/);
      expect(enc.length).toBe(enc.hash?.length);
      expect(enc.length ?? 0).toBeLessThan(200);
      expect(api.max).toBe(8192);
      expect(api.dec(enc.hash, PRESETS)).toEqual({ ok: true, presetId: "es5-string-hash", schema: { text: "string" }, seed: 1375503261, simulateBuggyFirstDraft: false });
    });

    it("round-trips custom code with any characters, a module name and a nested module schema", () => {
      const code = "// \u00e9\u6f22\ud83d\ude00 </script><b>x</b>\nfunction f(a) { return a | 0; }\nmodule.exports = f;\n";
      const schema = { clamp: { n: "integer", lo: "integer" }, halve: { n: "integer" } };
      const enc = api.enc({ code, name: "my.Module-1", schema, seed: -5 });
      expect(enc.ok).toBe(true);
      expect(api.dec(enc.hash)).toEqual({ ok: true, code, name: "my.Module-1", schema, seed: -5, simulateBuggyFirstDraft: false });
    });

    it("matches an independent base64url encoder byte for byte", () => {
      const enc = api.enc({ presetId: "bitwise", schema: SCHEMA, seed: 7 });
      expect(enc.hash).toBe(hashOf({ v: 1, p: "bitwise", s: SCHEMA, seed: 7 }));
    });

    it("stores the first-draft checkbox in the compact `b` key, written only when it was on, and reads links without `b` as false", () => {
      expect(api.keys).toEqual(["v", "p", "c", "s", "n", "seed", "b"]);
      const on = api.enc({ presetId: "bitwise", schema: SCHEMA, seed: 7, simulateBuggyFirstDraft: true });
      expect(on.hash).toBe(hashOf({ v: 1, p: "bitwise", s: SCHEMA, seed: 7, b: 1 }));
      expect(api.dec(on.hash, PRESETS)).toEqual({ ok: true, presetId: "bitwise", schema: SCHEMA, seed: 7, simulateBuggyFirstDraft: true });
      // Off: no `b` at all, so the link is byte-identical to one made before V23.
      const off = api.enc({ presetId: "bitwise", schema: SCHEMA, seed: 7, simulateBuggyFirstDraft: false });
      expect(off.hash).toBe(hashOf({ v: 1, p: "bitwise", s: SCHEMA, seed: 7 }));
      expect(api.dec(hashOf({ v: 1, p: "bitwise", s: SCHEMA, seed: 7 }), PRESETS)["simulateBuggyFirstDraft"]).toBe(false);
      const code = api.enc({ code: "var a = 1;", name: "n", schema: SCHEMA, seed: 3, simulateBuggyFirstDraft: true });
      expect(api.dec(code.hash)).toMatchObject({ ok: true, code: "var a = 1;", simulateBuggyFirstDraft: true });
      for (const b of [0, 2, true, "1", null]) expect(String((api.dec(hashOf({ v: 1, p: "bitwise", s: SCHEMA, seed: 7, b }), PRESETS) as { error?: string }).error), String(b)).toContain("first-draft flag");
    });
    it("refuses a link over the 8192-character budget, with the size and the limit, and accepts one just under it", () => {
      const big = api.enc({ code: "x".repeat(9000), name: "big", schema: SCHEMA, seed: 1 });
      expect(big.ok).toBe(false);
      expect(big.length ?? 0).toBeGreaterThan(8192);
      expect(big.error).toContain("limit is 8192");
      const header = api.enc({ code: "", name: "x", schema: SCHEMA, seed: 1 });
      expect(header.ok).toBe(false);
      let low = 1, high = 9000;
      while (low < high) { const mid = Math.ceil((low + high) / 2); if (api.enc({ code: "y".repeat(mid), name: "n", schema: SCHEMA, seed: 1 }).ok) low = mid; else high = mid - 1; }
      const edge = api.enc({ code: "y".repeat(low), name: "n", schema: SCHEMA, seed: 1 });
      expect(edge.ok).toBe(true);
      expect(edge.length ?? 0).toBeLessThanOrEqual(8192);
      expect(edge.length ?? 0).toBeGreaterThan(8100);
      expect(api.enc({ code: "y".repeat(low + 1), name: "n", schema: SCHEMA, seed: 1 }).ok).toBe(false);
      expect(api.dec(edge.hash)["ok"]).toBe(true);
    });

    it("refuses to encode without a seed, with a bad schema or without code", () => {
      expect(api.enc({ presetId: "bitwise", schema: SCHEMA }).error).toContain("no proof seed");
      expect(api.enc({ presetId: "bitwise", schema: SCHEMA, seed: 1.5 }).ok).toBe(false);
      expect(api.enc({ presetId: "bitwise", schema: SCHEMA, seed: 2 ** 31 }).ok).toBe(false);
      expect(api.enc({ presetId: "bitwise", schema: { n: "float" }, seed: 1 }).error).toContain("schema");
      expect(api.enc({ presetId: "bitwise", schema: null, seed: 1 }).ok).toBe(false);
      expect(api.enc({ code: "   ", name: "n", schema: SCHEMA, seed: 1 }).error).toContain("no code");
      expect(api.enc(null).ok).toBe(false);
    });

    it("decodes only what it understands: wrong prefix, alphabet, size, JSON and version are all refused, never thrown", () => {
      const bad = (hash: unknown, ids?: string[]): string => String((api.dec(hash, ids) as { error?: string }).error);
      expect(bad("#specimen=abc")).toContain("no proof");
      expect(bad(undefined)).toContain("no proof");
      expect(bad("#proof=")).toContain("not valid base64url");
      expect(bad("#proof=a+b/c=")).toContain("not valid base64url");
      expect(bad(`#proof=${"A".repeat(9000)}`)).toContain("longer than 8192");
      expect(bad("#proof=AAAA")).toContain("could not be decoded");
      expect(bad(`#proof=${Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url")}`)).toContain("could not be decoded");
      expect(bad(`#proof=${Buffer.from("[1,2]").toString("base64url")}`)).toContain("unknown link version");
      expect(bad(hashOf({ v: 2, p: "bitwise", s: SCHEMA, seed: 1 }))).toContain("unknown link version");
      expect(bad(hashOf(null))).toContain("unknown link version");
    });

    it("validates every field: unknown keys, seed, schema, preset, code and name", () => {
      const bad = (obj: unknown, ids?: string[]): string => String((api.dec(hashOf(obj), ids) as { error?: string }).error);
      const base = { v: 1, p: "bitwise", s: SCHEMA, seed: 1 };
      expect(bad({ ...base, extra: 1 })).toContain("unknown fields");
      expect(bad({ ...base, __proto__x: 1 })).toContain("unknown fields");
      expect(bad(JSON.parse('{"v":1,"p":"bitwise","s":{"n":"integer"},"seed":1,"__proto__":{"polluted":true}}'))).toContain("unknown fields");
      for (const seed of [undefined, 1.5, "7", null, 2 ** 31, -(2 ** 31) - 1, Number.NaN]) expect(bad({ ...base, seed }), String(seed)).toContain("proof seed");
      for (const s of [undefined, null, [], "x", { n: "float" }, { "bad name": "integer" }, JSON.parse('{"__proto__":"integer"}'), { constructor: "integer" }, Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`p${i}`, "integer"])), { f: { n: "float" } }, { f: "integer", g: { n: "integer" } }]) expect(bad({ ...base, s }), JSON.stringify(s)).toContain("invalid input schema");
      expect(bad({ v: 1, s: SCHEMA, seed: 1 })).toContain("either a preset or code");
      expect(bad({ v: 1, p: "bitwise", c: "x", n: "m", s: SCHEMA, seed: 1 })).toContain("either a preset or code");
      expect(bad({ ...base, p: 5 })).toContain("invalid preset");
      expect(bad({ ...base, p: "../etc" })).toContain("invalid preset");
      expect(bad({ ...base, p: "<img src=x onerror=1>" })).toContain("invalid preset");
      expect(bad({ ...base, p: "unknown-preset" }, PRESETS)).toContain("does not exist here");
      expect(bad({ v: 1, c: "   ", n: "m", s: SCHEMA, seed: 1 })).toContain("no code");
      expect(bad({ v: 1, c: 5, n: "m", s: SCHEMA, seed: 1 })).toContain("no code");
      expect(bad({ v: 1, c: "x", n: "has space", s: SCHEMA, seed: 1 })).toContain("invalid module name");
      expect(bad({ v: 1, c: "x", n: "<b>", s: SCHEMA, seed: 1 })).toContain("invalid module name");
      expect(bad({ v: 1, c: "x", n: "a".repeat(81), s: SCHEMA, seed: 1 })).toContain("invalid module name");
      expect(bad({ v: 1, c: "x", s: SCHEMA, seed: 1 })).toContain("invalid module name");
      expect((api.dec(hashOf({ ...base }), PRESETS) as { ok: boolean }).ok).toBe(true);
      expect((api.dec(hashOf({ v: 1, c: "x", n: "", s: {}, seed: 0 })) as { ok: boolean }).ok).toBe(true);
    });
  });

  describe("the shield twin (shipped lz-badge region) writes the same SVG as the server", () => {
    const twin = runInlineScript(`${regionOf("lz-badge")}; lzBadgeSvg`, {}) as (i: unknown) => string;
    it.each([
      [{ parity: 100, tscErrors: 0, seed: 1375503261 }],
      [{ parity: 100, tscErrors: 0 }],
      [{ parity: 100, tscErrors: 3, seed: -5 }],
      [{ parity: 97.8, tscErrors: 0 }],
      [{ label: "Acme Corp", parity: 100, tscErrors: 0, seed: 1 }],
      [{ label: '<script>alert(1)</script>"&\'', parity: 100, tscErrors: 0, seed: 7 }],
      [{ label: "  \u0000 spaced\n ", parity: 250, tscErrors: -4 }],
      [{ label: "x".repeat(60), parity: Number.NaN, tscErrors: Number.POSITIVE_INFINITY }],
      [{ label: "", parity: 100, tscErrors: 0, seed: 1.5 }],
    ])("%j", (input) => {
      expect(twin(input)).toBe(renderVerifiedBadgeSvg(input as Parameters<typeof renderVerifiedBadgeSvg>[0]));
    });
  });

  describe("the Debt Scorecard helpers (shipped lz-debt-ui region)", () => {
    const api = runInlineScript(`${regionOf("lz-debt-ui")}; ({ tone: lzDebtTone, cls: lzCiLineClass, blocks: lzCiBlocks, verification: lzVerificationFor })`, {}) as {
      tone: (n: number) => string;
      cls: (l: string) => string;
      blocks: (g: unknown) => Array<{ title: string; status: string; headline: string; lines: Array<{ cls: string; text: string }> }>;
      verification: (source: string, code: string, v: unknown) => Record<string, unknown>;
    };
    it("colours a category score and a CI log line", () => {
      expect([100, 75, 74, 40, 39, 0].map(api.tone)).toEqual(["", "", "warn", "warn", "bad", "bad"]);
      expect(["##[group]Run x", "##[endgroup]", "::error file=a.js::m", "##[error]boom", "::warning file=a.js::m", "##[warning]w", "\u2713 passed", "> lazarus audit", "plain"].map(api.cls)).toEqual(["grp", "grp", "err", "err", "warn", "warn", "ok", "cmd", ""]);
    });
    it("turns a real gate into the two blocks the drawer shows", () => {
      const gate = simulateCiGate([{ ruleId: "LAZ008", level: "warning", file: "specimen.js", line: 3, message: "leak" }], { verified: true, parity: true, tscErrors: 0, signed: true, keyId: "abc", runs: 100, seed: 7 });
      const blocks = api.blocks(gate);
      expect(blocks.map((b) => [b.title, b.status, b.headline])).toEqual([["Pre-Resurrection", "FAIL", "FAIL \u00b7 exit 1 \u00b7 1 High Finding"], ["Post-Resurrection", "PASS", "PASS \u00b7 exit 0 \u00b7 0 High Findings \u00b7 Ed25519 Verified"]]);
      expect(blocks[0]?.lines.some((l) => l.cls === "warn" && l.text.startsWith("::warning file=specimen.js,line=3,title=LAZ008"))).toBe(true);
      expect(blocks[0]?.lines.at(-1)).toEqual({ cls: "err", text: "##[error]Process completed with exit code 1." });
      expect(blocks[1]?.lines.some((l) => l.cls === "ok")).toBe(true);
      expect(blocks.flatMap((b) => b.lines.map((l) => l.text)).join("\n")).toBe(`${gate.before.text}\n${gate.after.text}`);
    });
    it("sends the verification only for the editor code and only when it is the code that was resurrected", () => {
      const v = { legacyCode: "var a = 1;", payload: { x: 1 }, signatureB64: "s", publicKeyPem: "p", resurrectedCode: "let a = 1;" };
      expect(api.verification("code", "var a = 1;", v)).toEqual({ verification: { payload: { x: 1 }, signatureB64: "s", publicKeyPem: "p", resurrectedCode: "let a = 1;" } });
      expect(api.verification("code", "var a = 2;", v)).toEqual({});
      expect(api.verification("example:legacy-text-pipeline", "var a = 1;", v)).toEqual({});
      expect(api.verification("code", "var a = 1;", null)).toEqual({});
      expect(api.verification("code", "var a = 1;", undefined)).toEqual({});
    });
  });

  describe("the lz-v20 script (shipped, minimal DOM, scripted clipboard)", () => {
    class FakeEvent { constructor(readonly type: string, readonly detail?: unknown) {} }
    interface Rig {
      doc: FakeDocument;
      els: Record<string, FakeElement>;
      win: Record<string, unknown>;
      loc: { hash: string; origin: string; pathname: string };
      copied: string[];
      replaced: string[];
      starts: Array<{ override: unknown }>;
      changes: string[];
      inputs: string[];
      healthRuns: number[];
      fire: (hash: string) => void;
    }
    function rig(options: { hash?: string; stale?: boolean; run?: (override: unknown) => unknown; clipboard?: boolean; simulate?: boolean; health?: () => Promise<unknown> } = {}): Rig {
      const doc = new FakeDocument();
      const els: Record<string, FakeElement> = {};
      const make = (tag: string, id: string): FakeElement => { els[id] = doc.element(tag, id); return els[id] as FakeElement; };
      for (const [tag, id] of [["textarea", "legacyCode"], ["input", "modName"], ["textarea", "schemaJson"], ["select", "presetSelect"], ["button", "copyProofLinkBtn"], ["span", "proofReplayPill"], ["button", "copyBadgeBtn"], ["div", "badgePreview"], ["section", "debtCard"], ["span", "debtScoreVal"], ["span", "debtGrade"], ["span", "debtHint"], ["div", "debtBars"], ["button", "ciToggle"], ["div", "ciLog"], ["input", "simulateBug"], ["div", "gateBox"], ["button", "gateCopyBtn"], ["pre", "gateYaml"]] as const) make(tag, id);
      (els["simulateBug"] as unknown as { checked: boolean }).checked = options.simulate === true;
      els["gateBox"]!.hidden = true;
      els["gateCopyBtn"]!.disabled = true;
      (els["presetSelect"] as unknown as { options: Array<{ value: string }> }).options = ["selfHeal", "bitwise", "es5-string-hash"].map((value) => ({ value }));
      els["ciToggle"]?.setAttribute("aria-expanded", "false");
      els["debtCard"]!.hidden = true;
      els["proofReplayPill"]!.hidden = true;
      els["badgePreview"]!.hidden = true;
      els["ciLog"]!.hidden = true;
      els["legacyCode"]!.value = "var half = (n / 2) | 0; half;";
      els["modName"]!.value = "legacy-int-halve";
      els["schemaJson"]!.value = '{"n": "integer"}';
      els["presetSelect"]!.value = "bitwise";
      const copied: string[] = [];
      const replaced: string[] = [];
      const starts: Rig["starts"] = [];
      const changes: string[] = [];
      const inputs: string[] = [];
      const healthRuns: number[] = [];
      const hashListeners: Array<() => void> = [];
      els["presetSelect"]!.addEventListener("change", () => changes.push(els["presetSelect"]!.value));
      els["legacyCode"]!.addEventListener("input", () => inputs.push(els["legacyCode"]!.value));
      const win: Record<string, unknown> = {
        isSecureContext: true,
        lazarusProvenance: { kind: "preset", label: "bitwise" },
        LazarusStale: { isStale: () => options.stale === true },
        LazarusStudio: { switchTab: () => undefined },
        // A cold Render instance: the replay waits for the health guard. Hash changes are fired by hand through `fire`.
        LazarusHealth: { run: () => { healthRuns.push(1); return options.health === undefined ? Promise.resolve("ok") : options.health(); } },
        addEventListener: (type: string, fn: () => void) => { if (type === "hashchange") hashListeners.push(fn); },
      };
      win["LazarusRun"] = { start: () => { starts.push({ override: win["lazarusSeedOverride"] }); return Promise.resolve(options.run === undefined ? { success: true, proofSeed: win["lazarusSeedOverride"] } : options.run(win["lazarusSeedOverride"])); } };
      const loc = { hash: options.hash ?? "", origin: "https://lazarus.example", pathname: "/studio/" };
      runInlineScript(v20Script(), {
        document: doc,
        window: win,
        location: loc,
        history: { replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url); } },
        navigator: options.clipboard === false ? {} : { clipboard: { writeText: (x: string) => { copied.push(x); return Promise.resolve(); } } },
        Event: FakeEvent,
        btoa,
        atob,
        Uint8Array,
        encodeURIComponent,
        setTimeout,
        clearTimeout,
      });
      return { doc, els, win, loc, copied, replaced, starts, changes, inputs, healthRuns, fire: (hash: string) => { loc.hash = hash; hashListeners.forEach((fn) => fn()); } };
    }
    const decodeLink = (link: string): Record<string, unknown> => {
      const json = Buffer.from(link.slice(link.indexOf("#proof=") + 7), "base64url").toString("utf8");
      return JSON.parse(json) as Record<string, unknown>;
    };
    const result = (extra: Record<string, unknown> = {}): { type: string; detail: Record<string, unknown> } => ({ type: "lazarus:result", detail: { success: true, proofSeed: 77, fuzzReport: { passed: true }, typecheck: { errorCount: 0 }, modernCode: "let half = 0;", certificate: { signature: { payload: { a: 1 }, signatureB64: "sig", publicKeyPem: "pem" } }, ...extra } });

    describe("Copy Proof Link", () => {
      it("copies a full #proof= URL for an unchanged preset, updates the address bar and says Proof Link Copied", async () => {
        const t = rig();
        t.win["lastProofSeed"] = 77;
        t.els["copyProofLinkBtn"]!.textContent = "Copy Proof Link";
        t.els["copyProofLinkBtn"]!.className = "proof-link-btn";
        t.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(t.copied).toHaveLength(1);
        expect(t.copied[0]).toMatch(/^https:\/\/lazarus\.example\/studio\/#proof=[A-Za-z0-9_-]+$/);
        expect(decodeLink(t.copied[0] ?? "")).toEqual({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 77 });
        expect(t.replaced).toEqual([t.copied[0]?.slice(t.copied[0].indexOf("#"))]);
        expect(t.els["copyProofLinkBtn"]?.textContent).toBe("Proof Link Copied");
        expect(t.els["copyProofLinkBtn"]?.className).toBe("proof-link-btn done");
        expect(t.els["copyProofLinkBtn"]?.title).toMatch(/^\d+ of 8192 characters$/);
        expect(t.win["lastProofLink"]).toBe(t.copied[0]);
      });

      it("shares the code itself once it is no longer the preset's (an edit, an import)", async () => {
        const t = rig();
        t.win["lastProofSeed"] = 5;
        t.win["lazarusProvenance"] = { kind: "paste", label: "pasted specimen" };
        t.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(decodeLink(t.copied[0] ?? "")).toEqual({ v: 1, c: "var half = (n / 2) | 0; half;", n: "legacy-int-halve", s: { n: "integer" }, seed: 5 });
        t.copied.length = 0;
        t.win["lazarusProvenance"] = { kind: "npm", label: "left-pad" };
        t.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(Object.keys(decodeLink(t.copied[0] ?? "")).sort()).toEqual(["c", "n", "s", "seed", "v"]);
        t.copied.length = 0;
        t.win["lazarusProvenance"] = { kind: "preset", label: "selfHeal" };
        t.els["copyProofLinkBtn"]!.click();
        await flush();
        expect("c" in decodeLink(t.copied[0] ?? "")).toBe(true);
      });

      it("says Link too large instead of truncating when the code does not fit the 8 KB budget", async () => {
        const t = rig();
        t.win["lastProofSeed"] = 1;
        t.win["lazarusProvenance"] = { kind: "paste", label: "pasted specimen" };
        t.els["legacyCode"]!.value = `// ${"x".repeat(9000)}\nvar a = 1;`;
        t.els["copyProofLinkBtn"]!.textContent = "Copy Proof Link";
        t.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(t.copied).toEqual([]);
        expect(t.replaced).toEqual([]);
        expect(t.els["copyProofLinkBtn"]?.textContent).toBe("Link too large");
        expect(t.els["copyProofLinkBtn"]?.className).toContain("err");
        expect(String(t.win["lastProofLinkError"])).toContain("limit is 8192");
        expect(t.els["copyProofLinkBtn"]?.title).toContain("Share a preset or shorten the code");
      });

      it("asks for a resurrection first, and for a fresh one when the code changed since the proof", async () => {
        const t = rig();
        t.els["copyProofLinkBtn"]!.textContent = "Copy Proof Link";
        t.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(t.els["copyProofLinkBtn"]?.textContent).toBe("Resurrect first");
        expect(t.copied).toEqual([]);
        const stale = rig({ stale: true });
        stale.win["lastProofSeed"] = 1;
        stale.els["copyProofLinkBtn"]!.textContent = "Copy Proof Link";
        stale.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(stale.els["copyProofLinkBtn"]?.textContent).toBe("Resurrect again first");
        expect(stale.copied).toEqual([]);
        const badSchema = rig();
        badSchema.win["lastProofSeed"] = 1;
        badSchema.els["schemaJson"]!.value = "{nope";
        badSchema.els["copyProofLinkBtn"]!.textContent = "Copy Proof Link";
        badSchema.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(badSchema.els["copyProofLinkBtn"]?.textContent).toBe("Resurrect first");
        expect(badSchema.copied).toEqual([]);
      });

      it("reports a blocked clipboard honestly (the link stays in the address bar)", async () => {
        const t = rig({ clipboard: false });
        t.win["lastProofSeed"] = 9;
        (t.doc as unknown as { body: FakeElement }).body = new FakeElement("body");
        const make = t.doc.createElement.bind(t.doc);
        t.doc.createElement = (tag: string): FakeElement => Object.assign(make(tag), { select: () => undefined });
        t.els["copyProofLinkBtn"]!.textContent = "Copy Proof Link";
        t.els["copyProofLinkBtn"]!.click();
        await flush();
        expect(t.replaced).toHaveLength(1);
        expect(t.copied).toEqual([]);
        expect(t.els["copyProofLinkBtn"]?.textContent).toBe("Copy blocked: link is in the address bar");
        expect(t.els["copyProofLinkBtn"]?.className).toContain("err");
      });
    });

    describe("replay on load", () => {
      const hashOf = (obj: unknown): string => `#proof=${Buffer.from(JSON.stringify(obj), "utf8").toString("base64url")}`;

      it("loads the preset with its exact seed, runs the resurrection with it and shows 'Replayed from Proof Permalink (Seed N)'", async () => {
        const t = rig({ hash: hashOf({ v: 1, p: "es5-string-hash", s: { text: "string" }, seed: 1375503261 }) });
        await flush();
        expect(t.els["presetSelect"]?.value).toBe("es5-string-hash");
        expect(t.changes).toEqual(["es5-string-hash"]);
        expect(JSON.parse(t.els["schemaJson"]?.value ?? "")).toEqual({ text: "string" });
        expect(t.starts).toEqual([{ override: 1375503261 }]);
        expect(t.win["lazarusSeedOverride"]).toBeUndefined();
        expect(t.els["proofReplayPill"]?.hidden).toBe(false);
        expect(t.els["proofReplayPill"]?.textContent).toBe("Replayed from Proof Permalink (Seed 1375503261)");
        expect(t.els["proofReplayPill"]?.className).toBe("proof-replay-pill");
      });

      it("waits for LazarusHealth.run() before it replays, so a cold Render instance is awake first", async () => {
        let wake: (v: unknown) => void = () => undefined;
        const t = rig({ hash: hashOf({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 9 }), health: () => new Promise((r) => { wake = r; }) });
        await flush();
        expect(t.healthRuns).toEqual([1]);
        expect(t.starts).toEqual([]);
        expect(t.els["proofReplayPill"]?.textContent).toContain("Waking the Lazarus server");
        wake("ok");
        await flush();
        expect(t.starts).toEqual([{ override: 9 }]);
        const down = rig({ hash: hashOf({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 9 }), health: () => Promise.resolve("failed") });
        await flush();
        expect(down.starts).toEqual([]);
        expect(down.els["proofReplayPill"]?.className).toBe("proof-replay-pill bad");
        expect(down.els["proofReplayPill"]?.textContent).toContain("not reachable");
      });
      it("replays a #proof= link that arrives later through hashchange, and ignores other hashes", async () => {
        const t = rig();
        await flush();
        expect(t.starts).toEqual([]);
        t.fire("#single");
        await flush();
        expect(t.starts).toEqual([]);
        t.fire(hashOf({ v: 1, p: "es5-string-hash", s: { text: "string" }, seed: 42 }));
        await flush();
        expect(t.starts).toEqual([{ override: 42 }]);
        expect(t.els["presetSelect"]?.value).toBe("es5-string-hash");
      });
      it("restores the first-draft checkbox from `b` (and clears it for a link without `b`)", async () => {
        const on = rig({ hash: hashOf({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 3, b: 1 }) });
        await flush();
        expect((on.els["simulateBug"] as unknown as { checked: boolean }).checked).toBe(true);
        const off = rig({ hash: hashOf({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 3 }), simulate: true });
        await flush();
        expect((off.els["simulateBug"] as unknown as { checked: boolean }).checked).toBe(false);
      });
      it("loads a custom snippet, its module name and schema, then replays it", async () => {
        const t = rig({ hash: hashOf({ v: 1, c: "var x = (n * 3) | 0; x;", n: "triple", s: { n: "integer" }, seed: 0 }) });
        await flush();
        expect(t.els["legacyCode"]?.value).toBe("var x = (n * 3) | 0; x;");
        expect(t.els["modName"]?.value).toBe("triple");
        expect(t.inputs).toEqual(["var x = (n * 3) | 0; x;"]);
        expect(t.win["lazarusProvenance"]).toEqual({ kind: "paste", label: "proof permalink" });
        expect(t.starts).toEqual([{ override: 0 }]);
        expect(t.els["proofReplayPill"]?.textContent).toBe("Replayed from Proof Permalink (Seed 0)");
      });

      it("does not claim a replay that did not verify under that seed", async () => {
        const failed = rig({ hash: hashOf({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 5 }), run: () => ({ success: false, proofSeed: 5 }) });
        await flush();
        expect(failed.els["proofReplayPill"]?.textContent).toBe("Proof Permalink replay did not verify (Seed 5): a counterexample was found");
        expect(failed.els["proofReplayPill"]?.className).toBe("proof-replay-pill bad");
        const other = rig({ hash: hashOf({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 5 }), run: () => ({ success: true, proofSeed: 6 }) });
        await flush();
        expect(other.els["proofReplayPill"]?.textContent).toContain("did not verify (Seed 5)");
        const aborted = rig({ hash: hashOf({ v: 1, p: "bitwise", s: { n: "integer" }, seed: 5 }), run: () => null });
        await flush();
        expect(aborted.els["proofReplayPill"]?.className).toContain("bad");
      });

      it.each([
        ["garbage", "#proof=!!!", "not valid base64url"],
        ["an unknown version", hashOf({ v: 9, p: "bitwise", s: {}, seed: 1 }), "unknown link version"],
        ["an unknown preset", hashOf({ v: 1, p: "no-such-preset", s: {}, seed: 1 }), "does not exist here"],
        ["a float seed", hashOf({ v: 1, p: "bitwise", s: {}, seed: 1.5 }), "valid proof seed"],
        ["an injected field", hashOf({ v: 1, p: "bitwise", s: {}, seed: 1, html: "<img src=x onerror=alert(1)>" }), "unknown fields"],
        ["an invalid schema", hashOf({ v: 1, p: "bitwise", s: { n: "float" }, seed: 1 }), "invalid input schema"],
        ["a bad module name", hashOf({ v: 1, c: "x", n: "<b>", s: {}, seed: 1 }), "invalid module name"],
        ["an oversized link", `#proof=${"A".repeat(9000)}`, "longer than 8192"],
      ])("ignores %s, says why and loads and runs nothing", async (_label, hash, why) => {
        const t = rig({ hash });
        await flush();
        expect(t.starts).toEqual([]);
        expect(t.changes).toEqual([]);
        expect(t.inputs).toEqual([]);
        expect(t.els["legacyCode"]?.value).toBe("var half = (n / 2) | 0; half;");
        expect(t.els["presetSelect"]?.value).toBe("bitwise");
        expect(t.win["lazarusSeedOverride"]).toBeUndefined();
        expect(t.els["proofReplayPill"]?.hidden).toBe(false);
        expect(t.els["proofReplayPill"]?.className).toBe("proof-replay-pill bad");
        expect(t.els["proofReplayPill"]?.textContent).toContain("Proof link ignored: ");
        expect(t.els["proofReplayPill"]?.textContent).toContain(why);
      });

      it("does nothing for any other hash, and the code from a link is only ever put in .value", async () => {
        for (const hash of ["", "#single", "#graph", "#specimen=abc", "#proofs=abc"]) {
          const t = rig({ hash });
          await flush();
          expect(t.starts, hash).toEqual([]);
          expect(t.els["proofReplayPill"]?.hidden, hash).toBe(true);
        }
        const evil = "</script><img src=x onerror=alert(1)>";
        const t = rig({ hash: hashOf({ v: 1, c: evil, n: "m", s: {}, seed: 3 }) });
        await flush();
        expect(t.els["legacyCode"]?.value).toBe(evil);
        expect(t.els["legacyCode"]?.children).toHaveLength(0);
        expect(t.els["proofReplayPill"]?.textContent).not.toContain("<img");
      });

      it("round-trips with Copy Proof Link: the link a run produced replays that run", async () => {
        const first = rig();
        first.win["lastProofSeed"] = 424242;
        first.els["copyProofLinkBtn"]!.click();
        await flush();
        const link = first.copied[0] ?? "";
        const second = rig({ hash: link.slice(link.indexOf("#")) });
        await flush();
        expect(second.starts).toEqual([{ override: 424242 }]);
        expect(second.els["presetSelect"]?.value).toBe("bitwise");
        expect(second.els["proofReplayPill"]?.textContent).toBe("Replayed from Proof Permalink (Seed 424242)");
      });
    });

    describe("Copy Badge SVG", () => {
      it("previews and copies the shield built from the result (100% parity, tsc errors, seed)", async () => {
        const t = rig();
        t.doc.dispatchEvent(result());
        t.els["copyBadgeBtn"]!.textContent = "Copy Badge SVG";
        t.els["copyBadgeBtn"]!.click();
        await flush();
        const expected = renderVerifiedBadgeSvg({ parity: 100, tscErrors: 0, seed: 77 });
        expect(t.copied).toEqual([expected]);
        expect(t.win["lastBadgeSvg"]).toBe(expected);
        const preview = t.els["badgePreview"];
        expect(preview?.hidden).toBe(false);
        expect(preview?.children[0]?.tagName).toBe("img");
        expect((preview?.children[0] as unknown as { src: string }).src).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(expected)}`);
        expect(preview?.children[1]?.textContent).toContain(`Copied ${expected.length} bytes of self-contained SVG, no script and no external resource.`);
        expect(t.els["copyBadgeBtn"]?.textContent).toBe("Badge SVG Copied");
        expect(t.els["copyBadgeBtn"]?.className).toContain("done");
      });

      it("shows the tsc error count and a parity below 100 honestly", async () => {
        const t = rig();
        t.doc.dispatchEvent(result({ typecheck: { errorCount: 2 } }));
        t.els["copyBadgeBtn"]!.click();
        await flush();
        expect(t.copied[0]).toContain("100% Parity \u00b7 tsc 2");
        const failing = rig();
        failing.doc.dispatchEvent(result({ fuzzReport: { passed: false } }));
        failing.els["copyBadgeBtn"]!.click();
        await flush();
        expect(failing.copied[0]).toContain("0% Parity");
      });

      it("refuses without a verified result or with stale code, and a new run clears the preview", async () => {
        const none = rig();
        none.els["copyBadgeBtn"]!.textContent = "Copy Badge SVG";
        none.els["copyBadgeBtn"]!.click();
        await flush();
        expect(none.els["copyBadgeBtn"]?.textContent).toBe("Resurrect first");
        expect(none.copied).toEqual([]);
        const failed = rig();
        failed.doc.dispatchEvent(result({ success: false }));
        failed.els["copyBadgeBtn"]!.textContent = "Copy Badge SVG";
        failed.els["copyBadgeBtn"]!.click();
        await flush();
        expect(failed.els["copyBadgeBtn"]?.textContent).toBe("Resurrect first");
        const stale = rig({ stale: true });
        stale.doc.dispatchEvent(result());
        stale.els["copyBadgeBtn"]!.textContent = "Copy Badge SVG";
        stale.els["copyBadgeBtn"]!.click();
        await flush();
        expect(stale.els["copyBadgeBtn"]?.textContent).toBe("Resurrect again first");
        const t = rig();
        t.doc.dispatchEvent(result());
        t.els["copyBadgeBtn"]!.click();
        await flush();
        expect(t.els["badgePreview"]?.hidden).toBe(false);
        t.doc.dispatchEvent({ type: "lazarus:run-start" });
        expect(t.els["badgePreview"]?.hidden).toBe(true);
        expect(t.els["badgePreview"]?.children).toHaveLength(0);
        t.els["copyBadgeBtn"]!.textContent = "Copy Badge SVG";
        t.els["copyBadgeBtn"]!.click();
        await flush();
        expect(t.els["copyBadgeBtn"]?.textContent).toBe("Resurrect first");
      });
    });

    describe("Legacy Debt Scorecard and Simulate GitHub CI Gate", () => {
      const audit = (): { debtScore: ReturnType<typeof computeDebtScore>; ciGate: ReturnType<typeof simulateCiGate> } => {
        const findings = [{ ruleId: "LAZ001", level: "error" as const, file: "specimen.js", line: 1, message: "truncation" }, { ruleId: "LAZ008", level: "warning" as const, file: "specimen.js", line: 4, message: "leak" }, { ruleId: "LAZ002", level: "note" as const }];
        return { debtScore: computeDebtScore(findings), ciGate: simulateCiGate(findings) };
      };
      const api = (t: Rig): { render: (d: unknown) => void; verificationFor: (s: string, c: string) => Record<string, unknown> } => t.win["LazarusDebt"] as never;

      it("fills the lazarus-gate.yml box from the audit and copies it with the shared copy helper (no fetch in this script)", async () => {
        const t = rig();
        const yaml = renderGateWorkflow();
        expect([t.els["gateBox"]?.hidden, t.els["gateCopyBtn"]?.disabled]).toEqual([true, true]);
        // The Tab 2 debt render has no workflow: the box stays closed.
        api(t).render(audit());
        expect(t.els["gateBox"]?.hidden).toBe(true);
        api(t).render({ ...audit(), gateWorkflow: yaml });
        expect([t.els["gateBox"]?.hidden, t.els["gateCopyBtn"]?.disabled, t.els["gateYaml"]?.textContent]).toEqual([false, false, yaml]);
        t.els["gateCopyBtn"]!.textContent = "Copy Gate Workflow";
        t.els["gateCopyBtn"]!.className = "hdr-btn";
        t.els["gateCopyBtn"]!.click();
        await flush();
        expect(t.copied).toEqual([yaml]);
        expect(t.els["gateCopyBtn"]?.textContent).toBe("Gate Workflow Copied");
        expect(t.els["gateCopyBtn"]?.className).toBe("hdr-btn done");
      });
      it("renders the score, the grade and the four category bars", () => {
        const t = rig();
        const data = audit();
        api(t).render(data);
        expect(t.els["debtCard"]?.hidden).toBe(false);
        expect(t.els["debtScoreVal"]?.textContent).toBe(`${data.debtScore.score}/100`);
        expect(t.els["debtGrade"]?.textContent).toBe(`Grade ${data.debtScore.grade}`);
        expect(t.els["debtGrade"]?.className).toBe(`debt-grade ${data.debtScore.grade}`);
        expect(t.els["debtHint"]?.textContent).toContain(`higher = healthier \u00b7 debt ${data.debtScore.debtScore}`);
        const rows = t.els["debtBars"]?.children ?? [];
        expect(rows.map((r) => r.dataset["category"])).toEqual(["bitwise-numeric", "async-callbacks", "security-scope", "module-cycles"]);
        expect(rows.map((r) => r.children[0]?.textContent)).toEqual(["Bitwise/Numeric", "Async/Callbacks", "Security/Scope", "Module Cycles"]);
        const bitwise = data.debtScore.breakdown[0];
        expect(rows[0]?.children[2]?.textContent).toBe(`${bitwise?.score}/100 \u00b7 1 finding`);
        expect(rows[0]?.children[1]?.children[0]?.style["width"]).toBe(`${bitwise?.score}%`);
        expect(rows[0]?.children[1]?.children[0]?.className).toBe(`debt-fill ${bitwise !== undefined && bitwise.score >= 75 ? "" : bitwise !== undefined && bitwise.score >= 40 ? "warn" : "bad"}`);
      });

      it("keeps the CI gate hidden until Simulate GitHub CI Gate is pressed, then shows the pre and post logs; pressing again hides it", () => {
        const t = rig();
        api(t).render(audit());
        expect(t.els["ciLog"]?.hidden).toBe(true);
        expect(t.els["ciLog"]?.children).toHaveLength(2);
        t.els["ciToggle"]!.click();
        expect(t.els["ciToggle"]?.getAttribute("aria-expanded")).toBe("true");
        expect(t.els["ciLog"]?.hidden).toBe(false);
        const [pre, post] = t.els["ciLog"]?.children ?? [];
        expect(pre?.className).toBe("ci-run FAIL");
        expect(pre?.children[0]?.textContent).toBe("Pre-Resurrection \u00b7 FAIL \u00b7 exit 1 \u00b7 2 High Findings");
        expect(post?.className).toBe("ci-run PENDING");
        expect(post?.children[0]?.textContent).toBe("Post-Resurrection \u00b7 PENDING \u00b7 run RESURRECT SPECIMEN");
        expect(pre?.children[1]?.textContent).toContain("##[group]Run npm run audit -- . --sarif --out lazarus.sarif");
        t.els["ciToggle"]!.click();
        expect(t.els["ciToggle"]?.getAttribute("aria-expanded")).toBe("false");
        expect(t.els["ciLog"]?.hidden).toBe(true);
      });

      it("renders a fresh audit into an already open gate without closing it", () => {
        const t = rig();
        api(t).render(audit());
        t.els["ciToggle"]!.click();
        api(t).render(audit());
        expect(t.els["ciLog"]?.hidden).toBe(false);
        expect(t.els["ciLog"]?.children).toHaveLength(2);
        api(t).render({});
        expect(t.els["ciLog"]?.children).toHaveLength(2);
      });

      it("sends the verification of the last resurrection only while the editor still holds that code", () => {
        const t = rig();
        expect(api(t).verificationFor("code", "var half = (n / 2) | 0; half;")).toEqual({});
        t.doc.dispatchEvent(result());
        expect(api(t).verificationFor("code", "var half = (n / 2) | 0; half;")).toEqual({ verification: { payload: { a: 1 }, signatureB64: "sig", publicKeyPem: "pem", resurrectedCode: "let half = 0;" } });
        expect(api(t).verificationFor("code", "edited")).toEqual({});
        expect(api(t).verificationFor("example:legacy-text-pipeline", "var half = (n / 2) | 0; half;")).toEqual({});
        t.doc.dispatchEvent({ type: "lazarus:run-start" });
        expect(api(t).verificationFor("code", "var half = (n / 2) | 0; half;")).toEqual({});
        t.doc.dispatchEvent(result({ success: false }));
        expect(api(t).verificationFor("code", "var half = (n / 2) | 0; half;")).toEqual({});
      });
    });
  });
});

// ---------------------------------------------------------------------------
// V21: Branches Proven chip, coverage gutter, Types Inferred badge, legacyFrankensteinEngine (shipped scripts, minimal DOM)
// ---------------------------------------------------------------------------
describe("V21 Branch-Coverage chip and gutter, Types Inferred badge and the Frankenstein preset", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
  const between = (a: string, b: string): string => {
    const s = html.indexOf(a);
    const e = html.indexOf(b, s + a.length);
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    return html.slice(s, e);
  };
  const COVERAGE = {
    totalBranches: 4,
    hitBranches: 3,
    percentage: 75,
    coveredLines: [2, 5],
    uncoveredLines: [3],
    branches: [
      { id: "b0", kind: "if-consequent", line: 2, hits: 47 },
      { id: "b1", kind: "if-alternate", line: 3, hits: 0 },
      { id: "b2", kind: "ternary", line: 5, hits: 1 },
      { id: "b3", kind: "ternary", line: 5, hits: 9 },
    ],
  };
  const v21 = (): { marks: (c: unknown, lead: number) => Map<number, { covered: boolean; hits: number; text: string }>; chip: (c: unknown) => string; types: (t: unknown) => string } =>
    runInlineScript(`${regionOf("lz-v21")}; ({ marks: lzCoverageMarks, chip: lzBranchesProvenText, types: lzTypesInferredText })`, {}) as ReturnType<typeof v21>;

  it("words the chip and the badge exactly like RESURRECTION_REPORT.html", () => {
    const { chip, types } = v21();
    expect(chip({ totalBranches: 20, hitBranches: 20 })).toBe("Branches Proven: 20/20 (100%)");
    expect(chip(COVERAGE)).toBe("Branches Proven: 3/4 (75%)");
    expect(chip({ totalBranches: 3, hitBranches: 2 })).toBe("Branches Proven: 2/3 (66.7%)");
    expect(types({ inferredAnnotations: 5, anyCount: 0 })).toBe("Types Inferred: 5 strict (0 any)");
    expect(types({ inferredAnnotations: 3, anyCount: 1 })).toBe("Types Inferred: 3 strict (1 any)");
  });

  it("maps every branch line to a covered or uncovered mark with the exact fuzz hit count", () => {
    const { marks } = v21();
    const m = marks(COVERAGE, 0);
    expect([...m.keys()]).toEqual([2, 3, 5]);
    expect(m.get(2)).toMatchObject({ covered: true, hits: 47, text: "Covered \u00b7 47 fuzz hits" });
    expect(m.get(3)).toMatchObject({ covered: false, hits: 0, text: "Uncovered \u00b7 0 fuzz hits" });
    expect(m.get(5)).toMatchObject({ covered: true, hits: 10, text: "Covered \u00b7 10 fuzz hits" });
    expect(marks({ ...COVERAGE, branches: [{ id: "b0", kind: "catch", line: 1, hits: 1 }], uncoveredLines: [] }, 0).get(1)?.text).toBe("Covered \u00b7 1 fuzz hit");
  });

  it("says how many branches of a mixed line were never hit, and shifts lines by the blank lines the diff trims", () => {
    const { marks } = v21();
    const mixed = marks({ branches: [{ id: "b0", kind: "ternary", line: 4, hits: 8 }, { id: "b1", kind: "ternary", line: 4, hits: 0 }], uncoveredLines: [4] }, 2);
    expect([...mixed.keys()]).toEqual([2]);
    expect(mixed.get(2)).toMatchObject({ covered: false, text: "Uncovered \u00b7 8 fuzz hits (1 of 2 branches never hit)" });
    expect(marks(null, 0).size).toBe(0);
  });

  describe("the diff draws the gutter on the code the coverage was measured on", () => {
    const CODE = "let a = 1;\nif (a) {\n  a = 2;\n} else {\n  a = 3;\n}\na;";
    const draw = (shown: string, coverage: unknown): FakeElement => {
      const doc = new FakeDocument();
      const draw2 = runInlineScript(`${regionOf("lz-v21")}\n${regionOf("lz-diff")}\n${between("/** Renders a diff with line numbers", "window.LazarusDiff = {")}\nfunction setCov(v) { lzCoverageState = v; }\n({ renderDiff: renderDiff, setCov: setCov, marks: lzCoverageMarks })`, { document: doc }) as {
        renderDiff(c: FakeElement, a: string, b: string, s: FakeElement | null, e?: boolean): void;
        setCov(v: unknown): void;
        marks(c: unknown, l: number): unknown;
      };
      draw2.setCov(coverage === null ? null : { code: CODE, marks: draw2.marks(coverage, 0) });
      const container = doc.createElement("div");
      draw2.renderDiff(container, "var a = 1;", shown, null, true);
      return container;
    };
    const gutters = (container: FakeElement): Array<{ line: string; cls: string; title: string }> =>
      container.children
        .map((row) => ({ row, no: row.children[1] as FakeElement }))
        .filter(({ no }) => /cov-(hit|miss)/.test(no.className))
        .map(({ row, no }) => ({ line: no.textContent, cls: /cov-hit/.test(no.className) ? "hit" : "miss", title: row.title }));
    const COV = { uncoveredLines: [4], branches: [{ id: "b0", kind: "if-consequent", line: 2, hits: 47 }, { id: "b1", kind: "if-alternate", line: 4, hits: 0 }] };
    it("marks covered lines green and uncovered lines amber with the hover text", () => {
      expect(gutters(draw(CODE, COV))).toEqual([
        { line: "2", cls: "hit", title: "Covered \u00b7 47 fuzz hits" },
        { line: "4", cls: "miss", title: "Uncovered \u00b7 0 fuzz hits" },
      ]);
    });
    it("marks nothing for another stage of the Time-Travel Stepper, or when no coverage was measured", () => {
      expect(gutters(draw(`${CODE}\n// not the verified code`, COV))).toEqual([]);
      expect(gutters(draw(CODE, null))).toEqual([]);
    });
    it("never marks a removed legacy line", () => {
      const container = draw(CODE, COV);
      const removed = container.children.filter((row) => /d-del/.test(row.className));
      expect(removed.length).toBeGreaterThan(0);
      expect(removed.every((row) => row.title === "" && !/cov-/.test((row.children[1] as FakeElement).className))).toBe(true);
    });
  });

  it("ships the chip beside the proof strip, the badge beside the tsc badge, and the gutter styles", () => {
    expect(html).toContain('<div class="cov-chip-row" id="covChipRow" hidden><span class="cov-chip" id="covChip" role="status" tabindex="0"></span></div>');
    expect(html).toContain('<span class="types-badge" id="typesBadge" role="status" hidden></span>\n              <span class="tsc-badge" id="tscBadge" hidden></span>');
    expect(html).toContain(".d-row > .d-no.cov-hit { box-shadow: inset -3px 0 0 var(--emerald); }");
    expect(html).toContain(".d-row > .d-no.cov-miss { box-shadow: inset -3px 0 0 var(--amber);");
    expect(html).toContain("window.LazarusV21 = {");
    expect(html).toContain('"Covered \\u00b7 "');
  });

  it("shows the chip, the badge and the gutter state from the live result, and hides them on a new run", () => {
    const handler = between('document.addEventListener("lazarus:result", (e) => {\n    const r = e.detail || {};\n    const tc = r.typecheck;', "toggle.disabled = !r.success;");
    expect(handler).toContain("lzBranchesProvenText(cov)");
    expect(handler).toContain("lzTypesInferredText(ti)");
    expect(handler).toContain("lzCoverageState = cov ?");
    expect(handler).toContain('covChip.className = "cov-chip" + (cov.hitBranches === cov.totalBranches ? "" : " partial");');
    expect(html).toContain('$("runBtn").addEventListener("click", () => { tscBadge.hidden = true; $("typesBadge").hidden = true; $("covChipRow").hidden = true; lzCoverageState = null; });');
    // The chip is also a row of the Purity Proof details.
    expect(html).toContain("window.LazarusV21.branchesProvenText(bc)");
  });

  it("accepts the signed coverage fields in the offline verifier's payload check and canonical bytes", () => {
    const { ok, canonical } = runInlineScript(`${regionOf("lz-sig")}; ({ ok: lzPayloadOk, canonical: lzCanonicalPayload })`, { window: {} }) as { ok: (p: unknown) => boolean; canonical: (p: unknown) => string };
    const base = { legacySha256: "a".repeat(64), resurrectedSha256: "b".repeat(64), paritySummary: "p", mutantsKilled: null, tscStrictErrors: 0, issuedAt: "2026-01-01T00:00:00.000Z" };
    expect(ok(base)).toBe(true);
    expect(ok({ ...base, proofSeed: 7 })).toBe(true);
    expect(ok({ ...base, proofSeed: 7, branchesHit: 20, branchesTotal: 20 })).toBe(true);
    expect(ok({ ...base, branchesHit: 1, branchesTotal: 2 })).toBe(true);
    expect(ok({ ...base, branchesHit: -1 })).toBe(false);
    expect(ok({ ...base, branchesHit: 1.5 })).toBe(false);
    expect(ok({ ...base, extra: 1 })).toBe(false);
    expect(canonical({ ...base, branchesTotal: 20, proofSeed: 7, branchesHit: 20 })).toBe(`${JSON.stringify({ ...base, proofSeed: 7 }).slice(0, -1)},"branchesHit":20,"branchesTotal":20}`);
  });

  it("ships legacyFrankensteinEngine as Preset 16 and counts the live Kiro Specs count", () => {
    expect(html).toContain('value: "legacyFrankensteinEngine"');
    expect(html).toMatch(/label: "Preset 16: Frankenstein Boss Fight \([^"]*\)"/);
    expect(html).toContain(SPEC_BADGE);
  });

  it("adds no tab, keeps unique ids, and leaves Tab 3 Red-Team byte-identical (the three SHA-256 invariants)", () => {
    expect([...html.matchAll(/role="tab"/g)]).toHaveLength(3);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(script).not.toMatch(/covChip|typesBadge|lzCoverage|LazarusV21/);
  });
});
describe("V22 Migration Wave Plan strip, Benchmark Arena drawer and the legacyBufferPacket preset", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
  const between = (a: string, b: string): string => {
    const s = html.indexOf(a);
    const e = html.indexOf(b, s + a.length);
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    return html.slice(s, e);
  };
  const helpers = (): Record<string, (...a: unknown[]) => unknown> =>
    runInlineScript(`${regionOf("lz-v22")}; ({ row: lzArenaRow, badges: lzArenaBadges, json: lzArenaJson, csv: lzArenaCsv, cell: lzCsvCell, waveText: lzWaveDebtText, summary: lzWaveSummaryText, risk: lzWaveRiskClass, specs: LZ_ARENA_SPECS })`, {}) as Record<string, (...a: unknown[]) => unknown>;
  const SPEC = { name: "stringHash32", label: "Bitwise 32-bit" };
  const GOOD = { success: true, numRuns: 100, attempts: 2, fuzzReport: { exact: true, totalRuns: 100 }, branchCoverage: { hitBranches: 3, totalBranches: 3 }, typecheck: { errorCount: 0 }, purityProof: { proven: true, globalLeaksDetected: ["total"], protoPollutionBlocked: true }, certificate: { signature: { payload: {}, signatureB64: "AA==", publicKeyPem: "pem" } }, modernCode: "const x = Buffer.alloc(1);" };

  describe("the pure helpers (shipped lz-v22 region)", () => {
    it("lists the six flagship classes in run order", () => {
      expect(plain(helpers()["specs"]) as unknown).toEqual([
        { name: "legacyFrankensteinEngine", label: "All-in-One Boss" },
        { name: "stringHash32", label: "Bitwise 32-bit" },
        { name: "legacyReadConfigCb", label: "Async Callback" },
        { name: "legacyPromiseChain", label: "Promise Chain" },
        { name: "legacyLeakyMutator", label: "Global Leak / Purity" },
        { name: "legacyBufferPacket", label: "new Buffer() CVE" },
      ]);
    });
    it("builds a row only from the measured result, and shows a missing measurement as n/a", () => {
      const h = helpers();
      const row = plain(h["row"]?.(SPEC, GOOD, { valid: true }, "var a = new Buffer(1);", 1234)) as Record<string, unknown>;
      expect(row).toMatchObject({ name: "stringHash32", success: true, parityExact: true, fuzzRuns: 100, branchesHit: 3, branchesTotal: 3, purityProven: true, tscErrors: 0, ed25519: "verified", durationMs: 1234 });
      expect(row["securityPurity"]).toBe("Purity proven, proto-pollution blocked, 1 global leak fixed, new Buffer() CVE cleared (LAZ011: 0)");
      const asyncRow = plain(h["row"]?.(SPEC, { success: true, numRuns: 100, fuzzReport: { exact: true, totalRuns: 100 }, typecheck: { errorCount: 0 }, certificate: GOOD.certificate }, { valid: true }, "x", 5)) as Record<string, unknown>;
      expect(asyncRow).toMatchObject({ branchesHit: null, branchesTotal: null, purityProven: null, securityPurity: "n/a (async)" });
      const failed = plain(h["row"]?.(SPEC, { success: false }, null, "x", 5)) as Record<string, unknown>;
      expect(failed).toMatchObject({ success: false, parityExact: false, tscErrors: null, ed25519: "unsigned" });
    });
    it("marks an invalid or unchecked Ed25519 signature and a Buffer ctor that survived", () => {
      const h = helpers();
      expect((plain(h["row"]?.(SPEC, GOOD, { valid: false }, "x", 1)) as Record<string, unknown>)["ed25519"]).toBe("invalid");
      expect((plain(h["row"]?.(SPEC, GOOD, null, "x", 1)) as Record<string, unknown>)["ed25519"]).toBe("unchecked");
      const survived = plain(h["row"]?.(SPEC, { ...GOOD, purityProof: undefined, modernCode: "new Buffer(1)" }, { valid: true }, "new Buffer(1)", 1)) as Record<string, unknown>;
      expect(survived["securityPurity"]).toBe("n/a (async)");
    });
    it("turns a row into five badges: Parity, Branches, Security/Purity, tsc --strict and Ed25519", () => {
      const h = helpers();
      const row = h["row"]?.(SPEC, GOOD, { valid: true }, "x", 1);
      const badges = plain(h["badges"]?.(row)) as Array<{ key: string; text: string; cls: string }>;
      expect(badges.map((b) => b.key)).toEqual(["parity", "branches", "security", "tsc", "ed25519"]);
      expect(badges.map((b) => b.text)).toEqual(["Object.is \u00b7 100 runs", "3/3", "Purity proven, proto-pollution blocked, 1 global leak fixed", "0 errors", "verified"]);
      expect(badges.every((b) => b.cls === "pass")).toBe(true);
      const bad = plain(h["badges"]?.(h["row"]?.(SPEC, { ...GOOD, success: false, typecheck: { errorCount: 2 } }, { valid: false }, "x", 1))) as Array<{ text: string; cls: string }>;
      expect([bad[0]?.text, bad[0]?.cls, bad[3]?.text, bad[3]?.cls, bad[4]?.cls]).toEqual(["NOT PROVEN", "fail", "2 errors", "fail", "fail"]);
    });
    it("exports the measured rows as JSON with a verified count", () => {
      const h = helpers();
      const rows = [h["row"]?.(SPEC, GOOD, { valid: true }, "x", 10), h["row"]?.(SPEC, { ...GOOD, success: false }, { valid: true }, "x", 11)];
      const parsed = JSON.parse(String(h["json"]?.(rows, "2026-01-01T00:00:00.000Z"))) as { generator: string; generatedAt: string; specimens: number; fullyVerified: number; rows: Array<{ durationMs: number }> };
      expect(parsed).toMatchObject({ generator: "Lazarus Benchmark Arena", generatedAt: "2026-01-01T00:00:00.000Z", specimens: 2, fullyVerified: 1 });
      expect(parsed.rows.map((r) => r.durationMs)).toEqual([10, 11]);
    });
    it("exports CSV with a header, CRLF rows, quoting, and a defense against spreadsheet formulas", () => {
      const h = helpers();
      const csv = String(h["csv"]?.([h["row"]?.({ name: "=cmd|' /C calc'!A0", label: "a,b" }, GOOD, { valid: true }, "x", 3)]));
      const lines = csv.split("\r\n");
      expect(lines[0]).toBe("specimen,class,success,parity_exact,fuzz_runs,branches_hit,branches_total,security_purity,tsc_errors,ed25519,duration_ms");
      expect(lines[1]).toBe(`'=cmd|' /C calc'!A0,"a,b",true,true,100,3,3,"Purity proven, proto-pollution blocked, 1 global leak fixed",0,verified,3`);
      expect(lines[2]).toBe("");
      expect([h["cell"]?.("+1"), h["cell"]?.("-1"), h["cell"]?.("@x"), h["cell"]?.('say "hi"'), h["cell"]?.(null), h["cell"]?.("plain")]).toEqual(["'+1", "'-1", "'@x", '"say ""hi"""', "", "plain"]);
    });
    it("words the wave debt, the summary and the risk class", () => {
      const h = helpers();
      expect(h["waveText"]?.({ debtBefore: 58, debtAfter: 24, debtReduction: 34 })).toBe("Legacy Debt 58 \u2192 24 (-34)");
      expect(h["summary"]?.({ totalFiles: 3, totalDebtBefore: 58, totalDebtAfter: 0, totalDebtReduction: 58 })).toBe("3 modules in 3 PR waves \u00b7 Legacy Debt 58 \u2192 0 (-58)");
      expect([h["risk"]?.("Low"), h["risk"]?.("Medium"), h["risk"]?.("High")]).toEqual(["low", "medium", "high"]);
    });
  });

  describe("the shipped script on a minimal DOM", () => {
    const script = (): string => {
      const start = html.indexOf("/* V22: Migration Wave Plan strip");
      return html.slice(start, html.indexOf("</script>", start));
    };
    const mount = (fetchImpl: (url: string, init: { body?: string }) => Promise<unknown>, presets: Array<Record<string, string>>) => {
      const doc = new FakeDocument();
      let focused: unknown = null;
      const el = (tag: string, id: string): FakeElement => Object.assign(doc.element(tag, id), { focus: () => { focused = id; } });
      for (const [tag, id] of [["button", "arenaBtn"], ["button", "arenaClose"], ["button", "arenaRun"], ["button", "arenaStop"], ["button", "arenaJson"], ["button", "arenaCsv"], ["div", "arenaScrim"], ["aside", "arenaDrawer"], ["span", "arenaStatus"], ["tbody", "arenaRows"], ["section", "waveStrip"], ["div", "waveCards"], ["span", "waveSummary"]] as const) el(tag, id);
      for (const id of ["arenaScrim", "arenaDrawer", "waveStrip", "arenaStop"]) (doc.getElementById(id) as FakeElement).hidden = true;
      (doc.getElementById("arenaJson") as FakeElement).disabled = true;
      (doc.getElementById("arenaCsv") as FakeElement).disabled = true;
      const mgr = runInlineScript(`${regionOf("lz-drawers")}; lzMakeDrawers({ expanded: () => [], focusables: () => [], active: () => null })`, {}) as { opening(n: string): void; register(n: string, api: { isOpen(): boolean; close(r?: boolean): void }): void; escape(): boolean; active(): string | null };
      const downloads: Array<{ name: string; text: string }> = [];
      const created: FakeElement[] = [];
      const realCreate = doc.createElement.bind(doc);
      doc.createElement = (tag: string): FakeElement => {
        const node = realCreate(tag);
        if (tag === "a") { created.push(node); (node as unknown as { click: () => void }).click = () => downloads.push({ name: (node as unknown as { download: string }).download, text: String((node as unknown as { blobText: string }).blobText) }); }
        return node;
      };
      const window: Record<string, unknown> = { LazarusDrawers: mgr, LazarusPresets: presets };
      runInlineScript(regionOf("lz-v28"), { document: doc, window });
      runInlineScript(script(), {
        document: doc,
        window,
        fetch: fetchImpl,
        AbortController,
        Blob: class { constructor(readonly parts: string[]) { lastBlob = parts.join(""); } },
        URL: { createObjectURL: () => { created.at(-1) && ((created.at(-1) as unknown as { blobText: string }).blobText = lastBlob); return "blob:x"; }, revokeObjectURL: () => undefined },
      });
      const get = (id: string): FakeElement => doc.getElementById(id) as FakeElement;
      return { doc, window, mgr, get, downloads, focused: () => focused };
    };
    let lastBlob = "";
    const sseResponse = (frames: unknown[]): unknown => {
      const bytes = new TextEncoder().encode(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(""));
      let sent = false;
      return { ok: true, status: 200, body: { getReader: () => ({ read: () => (sent ? Promise.resolve({ done: true }) : ((sent = true), Promise.resolve({ done: false, value: bytes }))) }) } };
    };
    const PRESETS = ["legacyFrankensteinEngine", "stringHash32", "legacyReadConfigCb", "legacyPromiseChain", "legacyLeakyMutator", "legacyBufferPacket"].map((name) => ({ name, code: name === "legacyBufferPacket" ? "var a = new Buffer(1);" : `// ${name}\nvar a = 1;`, schema: '{"n":"integer"}' }));
    const settle = async (ms = 30): Promise<void> => {
      await new Promise((r) => setTimeout(r, ms));
    };

    it("opens and closes like the other drawers: one at a time, scrim and Escape, focus back on the button", () => {
      const m = mount(() => Promise.reject(new Error("no network")), PRESETS);
      let dnaOpen = true;
      m.mgr.register("dna", { isOpen: () => dnaOpen, close: () => { dnaOpen = false; } });
      m.get("arenaBtn").click();
      expect([m.get("arenaDrawer").hidden, m.get("arenaScrim").hidden, m.get("arenaBtn").getAttribute("aria-expanded"), dnaOpen, m.mgr.active(), m.focused()]).toEqual([false, false, "true", false, "arena", "arenaClose"]);
      expect(m.mgr.escape()).toBe(true);
      expect([m.get("arenaDrawer").hidden, m.get("arenaScrim").hidden, m.get("arenaBtn").getAttribute("aria-expanded"), m.focused()]).toEqual([true, true, "false", "arenaBtn"]);
      m.get("arenaBtn").click();
      m.get("arenaScrim").click();
      expect(m.get("arenaDrawer").hidden).toBe(true);
      m.get("arenaBtn").click();
      m.get("arenaClose").click();
      expect(m.get("arenaDrawer").hidden).toBe(true);
    });
    it("lists the six specimens as queued rows before anything runs, with the export buttons disabled", () => {
      const m = mount(() => Promise.reject(new Error("no network")), PRESETS);
      const rows = m.get("arenaRows").children;
      expect(rows.map((r) => r.dataset["specimen"])).toEqual(["legacyFrankensteinEngine", "stringHash32", "legacyReadConfigCb", "legacyPromiseChain", "legacyLeakyMutator", "legacyBufferPacket"]);
      expect(rows.every((r) => r.dataset["state"] === "queued" && r.children.length === 6)).toBe(true);
      expect([m.get("arenaJson").disabled, m.get("arenaCsv").disabled]).toEqual([true, true]);
    });
    it("runs six live resurrections one after another, fills each row from its own result, and exports the scorecard", async () => {
      const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
      let running = 0;
      let overlapped = false;
      const fetchImpl = async (url: string, init: { body?: string }): Promise<unknown> => {
        const body = JSON.parse(init.body ?? "{}") as Record<string, unknown>;
        calls.push({ url, body });
        if (url === "/api/verify-certificate") return { ok: true, json: () => Promise.resolve({ valid: body["resurrectedCode"] !== "BAD" }) };
        running++;
        if (running > 1) overlapped = true;
        await settle(5);
        running--;
        const name = String(body["name"]);
        const result = name === "legacyPromiseChain" ? { success: false } : name === "legacyReadConfigCb" ? { ...GOOD, branchCoverage: undefined, purityProof: undefined, modernCode: name } : { ...GOOD, modernCode: name };
        return sseResponse([{ kind: "event", event: {} }, { kind: "result", result }]);
      };
      const m = mount(fetchImpl, PRESETS);
      m.get("arenaRun").click();
      expect(m.get("arenaRun").disabled).toBe(true);
      await settle(2200);
      expect(overlapped).toBe(false);
      const posts = calls.filter((c) => c.url === "/api/resurrect");
      expect(posts.map((c) => c.body["name"])).toEqual(PRESETS.map((p) => p.name));
      expect(posts.every((c) => c.body["legacyCode"] !== undefined && typeof c.body["schema"] === "object" && c.body["fuzzRuns"] === 100)).toBe(true);
      const rows = m.get("arenaRows").children;
      const texts = (r: FakeElement): string[] => r.children.slice(1).map((td) => td.textContent);
      expect(texts(rows[0] as FakeElement)).toEqual(["Object.is \u00b7 100 runs", "3/3", "Purity proven, proto-pollution blocked, 1 global leak fixed", "0 errors", "verified"]);
      expect(texts(rows[2] as FakeElement)).toEqual(["Object.is \u00b7 100 runs", "n/a", "n/a (async)", "0 errors", "verified"]);
      expect(texts(rows[3] as FakeElement)[0]).toBe("NOT PROVEN");
      expect(rows.map((r) => r.dataset["state"])).toEqual(["done", "done", "done", "done", "done", "done"]);
      expect(m.get("arenaStatus").textContent).toBe("Done: 5 of 6 specimens fully verified (parity, tsc --strict, Ed25519).");
      expect([m.get("arenaRun").disabled, m.get("arenaJson").disabled, m.get("arenaCsv").disabled]).toEqual([false, false, false]);
      m.get("arenaJson").click();
      m.get("arenaCsv").click();
      expect(m.downloads.map((d) => d.name)).toEqual(["lazarus-benchmark-arena.json", "lazarus-benchmark-arena.csv"]);
      const json = JSON.parse(m.downloads[0]?.text ?? "") as { specimens: number; fullyVerified: number; rows: Array<{ name: string }> };
      expect(json).toMatchObject({ specimens: 6, fullyVerified: 5 });
      expect(json.rows.map((r) => r.name)).toEqual(PRESETS.map((p) => p.name));
      expect((m.downloads[1]?.text ?? "").split("\r\n")).toHaveLength(8);
    });
    it("Stop aborts the in-flight run, drops the server request and frees the suite; closing the drawer does the same", async () => {
      const signals: AbortSignal[] = [];
      const hang = (url: string, init: { body?: string; signal?: AbortSignal }): Promise<unknown> => {
        if (url === "/api/verify-certificate") return Promise.resolve({ ok: true, json: () => Promise.resolve({ valid: true }) });
        const signal = init.signal as AbortSignal;
        signals.push(signal);
        return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
      };
      const m = mount(hang as never, PRESETS);
      expect(m.get("arenaStop").hidden).toBe(true);
      m.get("arenaRun").click();
      await settle(20);
      expect([m.get("arenaStop").hidden, m.get("arenaRun").disabled, signals.length]).toEqual([false, true, 1]);
      m.get("arenaStop").click();
      await settle(20);
      expect(signals[0]?.aborted).toBe(true);
      expect(signals).toHaveLength(1); // no further specimen starts after Stop
      expect([m.get("arenaStop").hidden, m.get("arenaRun").disabled]).toEqual([true, false]);
      expect(m.get("arenaStatus").textContent).toContain("Stopped: 0 of 6 specimens finished");
      expect(m.get("arenaRows").children.every((r) => r.dataset["state"] === "queued")).toBe(true);
      // Closing the drawer aborts a new suite the same way.
      m.get("arenaBtn").click();
      m.get("arenaRun").click();
      await settle(20);
      expect(signals).toHaveLength(2);
      m.get("arenaClose").click();
      await settle(20);
      expect(signals[1]?.aborted).toBe(true);
      expect(m.get("arenaStatus").textContent).toContain("Stopped");
    });    it("shows a failed request in its row and keeps going with the next specimen", async () => {
      let n = 0;
      const m = mount(async (url) => {
        if (url === "/api/verify-certificate") return { ok: true, json: () => Promise.resolve({ valid: true }) };
        n++;
        if (n === 1) throw new Error("HTTP 500");
        return sseResponse([{ kind: "result", result: { ...GOOD } }]);
      }, PRESETS);
      m.get("arenaRun").click();
      await settle(2200);
      const rows = m.get("arenaRows").children;
      expect(rows[0]?.dataset["state"]).toBe("error");
      expect(rows[0]?.children[1]?.textContent).toBe("FAILED: HTTP 500");
      expect(rows[5]?.dataset["state"]).toBe("done");
      expect(m.get("arenaStatus").textContent).toBe("Done: 5 of 6 specimens fully verified (parity, tsc --strict, Ed25519).");
    });
    it("retries a transient 503 once after a short delay, but never retries a parity failure", async () => {
      const seen: string[] = [];
      const m = mount(async (url, init) => {
        if (url === "/api/verify-certificate") return { ok: true, json: () => Promise.resolve({ valid: true }) };
        const name = String(JSON.parse(init.body ?? "{}").name);
        seen.push(name);
        if (name === "legacyFrankensteinEngine" && seen.filter((s) => s === name).length === 1) return { ok: false, status: 503 };
        if (name === "stringHash32") return sseResponse([{ kind: "error", message: "parity diverged" }]);
        return sseResponse([{ kind: "result", result: { ...GOOD } }]);
      }, PRESETS);
      m.get("arenaRun").click();
      await settle(3500);
      expect(seen.filter((s) => s === "legacyFrankensteinEngine")).toHaveLength(2);
      expect(seen.filter((s) => s === "stringHash32")).toHaveLength(1);
      const rows = m.get("arenaRows").children;
      expect(rows[0]?.dataset["state"]).toBe("done");
      expect(rows[1]?.dataset["state"]).toBe("error");
      expect(rows[1]?.children[1]?.textContent).toBe("FAILED: parity diverged");
    });
    it("waits at least 250 ms between specimens", async () => {
      const starts: number[] = [];
      const m = mount(async (url) => {
        if (url === "/api/verify-certificate") return { ok: true, json: () => Promise.resolve({ valid: true }) };
        starts.push(Date.now());
        return sseResponse([{ kind: "result", result: { ...GOOD } }]);
      }, PRESETS);
      m.get("arenaRun").click();
      await settle(2200);
      expect(starts).toHaveLength(6);
      for (let i = 1; i < starts.length; i++) expect((starts[i] as number) - (starts[i - 1] as number)).toBeGreaterThanOrEqual(240);
    });    it("reports a specimen that is not in the Tab 1 selector instead of inventing a row", async () => {
      const m = mount(async () => sseResponse([{ kind: "result", result: GOOD }]), PRESETS.slice(1));
      m.get("arenaRun").click();
      await settle(300);
      expect(m.get("arenaRows").children[0]?.children[1]?.textContent).toBe("FAILED: preset legacyFrankensteinEngine is not in the Tab 1 selector");
    });
    it("renders the Migration Wave Plan strip from a result, and hides it on null", () => {
      const m = mount(() => Promise.reject(new Error("x")), PRESETS);
      const api = m.window["LazarusV22"] as { renderWaves(plan: unknown): void };
      const file = (path: string, role: string): Record<string, unknown> => ({ path, esmPath: path, role, dependsOn: [], rationale: `${path} because` });
      const wave = (n: number, title: string, risk: string, files: unknown[]): Record<string, unknown> => ({ wave: n, title, risk, rationale: `why ${n}`, files, debtBefore: 58, debtAfter: 24, debtReduction: 34 });
      api.renderWaves({ totalFiles: 2, totalDebtBefore: 58, totalDebtAfter: 0, totalDebtReduction: 58, waves: [wave(1, "Wave 1 \u00b7 Pure Leaves", "Low", [file("money.cjs", "leaf")]), wave(2, "Wave 2 \u00b7 Mid-Tier Modules", "Low", []), wave(3, "Wave 3 \u00b7 Circular SCCs & Entry", "High", [file("<img src=x onerror=alert(1)>.cjs", "entry")])] });
      expect(m.get("waveStrip").hidden).toBe(false);
      expect(m.get("waveSummary").textContent).toBe("2 modules in 3 PR waves \u00b7 Legacy Debt 58 \u2192 0 (-58)");
      const cards = m.get("waveCards").children;
      expect(cards.map((c) => c.dataset["wave"])).toEqual(["1", "2", "3"]);
      expect(cards[0]?.textContent).toContain("Wave 1 \u00b7 Pure Leaves Low riskwhy 1money.cjs \u00b7 leafmoney.cjs becauseLegacy Debt 58 \u2192 24 (-34)");
      expect(cards[1]?.textContent).toContain("Nothing to migrate in this wave");
      expect(cards[2]?.querySelector(".wave-risk")?.className).toBe("wave-risk high");
      expect(cards[2]?.textContent).toContain("<img src=x onerror=alert(1)>.cjs");
      api.renderWaves(null);
      expect([m.get("waveStrip").hidden, m.get("waveCards").children.length]).toEqual([true, 0]);
    });
  });

  describe("markup, placement and the Tab 3 invariants", () => {
    it("adds a header button, one drawer registered as 'arena', and no tab", () => {
      expect(html).toContain('<button type="button" class="hdr-btn" id="arenaBtn" aria-haspopup="dialog" aria-controls="arenaDrawer" aria-expanded="false"');
      expect(html).toContain('<aside class="dna-drawer" id="arenaDrawer" role="dialog" aria-modal="true" aria-labelledby="arenaTitle" hidden>');
      expect(html).toContain('<div class="dna-scrim" id="arenaScrim" hidden></div>');
      expect(html).toContain('const ids = { dna: "dnaDrawer", verify: "verifyDrawer", sarif: "sarifDrawer", pr: "prDrawer", arena: "arenaDrawer", scorecard: "scorecardModal", cmdpalette: "cmdPaletteModal" };');
      expect(html).toContain('mgr.register("arena"');
      for (const text of ["Benchmark Arena", "Run Live Suite", "Export JSON", "Export CSV"]) expect(html).toContain(text);
      expect([...html.matchAll(/role="tab"/g)]).toHaveLength(3);
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    });
    it("puts the Migration Wave Plan strip in Tab 2 right below the Module Inspector", () => {
      const pane = between('<div class="studio-pane" id="pane-graph"', '<div class="studio-pane" id="pane-redteam"');
      const inspector = pane.indexOf('id="moduleInspector"');
      const strip = pane.indexOf('<section class="wave-strip" id="waveStrip" role="region" aria-label="Migration Wave Plan"');
      const log = pane.indexOf('id="graphLog"');
      expect(inspector).toBeGreaterThan(0);
      expect(strip).toBeGreaterThan(inspector);
      expect(log).toBeGreaterThan(strip);
      expect(pane.slice(inspector, strip)).not.toContain("<section");
      expect(html).toContain('window.LazarusV22.renderWaves(r.migrationWaves || null);');
    });
    it("ships the legacyBufferPacket preset as Preset 17 and the Arena helpers for it", () => {
      expect(html).toContain('value: "legacyBufferPacket"');
      expect(html).toMatch(/label: "Preset 17: Buffer CVE Exorcist \([^"]*\)"/);
      expect(html).toContain("window.LazarusPresets = extraPresets;");
      expect(html).toContain('{ name: "legacyBufferPacket", label: "new Buffer() CVE" }');
    });
    it("loads its one script before the stale-proof script and keeps its CSS outside the Red-Team region", () => {
      expect(html.indexOf("/* lz-v22:start */")).toBeGreaterThan(html.indexOf("/* lz-v20:end */"));
      expect(html.indexOf("/* lz-v22:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
      expect(html.lastIndexOf("<script>")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
      expect(html.indexOf("/* ---- V22:")).toBeLessThan(html.indexOf("/* ---- Red-Team Lab"));
      expect(html.indexOf('id="arenaDrawer"')).toBeGreaterThan(html.indexOf('<div class="dna-scrim"'));
    });
    it("keeps unique ids and leaves Tab 3 Red-Team byte-identical (the three SHA-256 invariants)", () => {
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const tab3 = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(tab3)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(tab3).not.toMatch(/arena|LazarusV22|waveStrip|legacyBufferPacket/i);
      expect(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"')).not.toMatch(/arena|waveStrip|migration/i);
    });
    it("shows the live Kiro Specs count, a numeric tests badge and adds no dependency", () => {
      expect(html).toContain(SPEC_BADGE);
      expect(html).toMatch(/<span class="proof-badge" id="badgeTests">\d+ Verified Tests<\/span>/);
      const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
      expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
    });
  });
});
describe("V24 live-recording polish, ReDoS Exorcised readout and the Rule-Blame X-Ray banner (shipped scripts, minimal DOM)", () => {
  const html = pageHtml.replace(/\r\n/g, "\n");
  const regionOf = (name: string): string => {
    const start = html.indexOf(`/* ${name}:start */`);
    const end = html.indexOf(`/* ${name}:end */`);
    expect(start, name).toBeGreaterThan(0);
    expect(end, name).toBeGreaterThan(start);
    return html.slice(start, end);
  };
  const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
  const between = (a: string, b: string): string => {
    const s = html.indexOf(a);
    const e = html.indexOf(b, s + a.length);
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    return html.slice(s, e);
  };
  /** The whole lz-v24 script block (it is one IIFE that ends with the Tab 1 ReDoS readout). */
  const v24Script = (): string => {
    const start = html.lastIndexOf("<script>", html.indexOf("/* lz-v24:start */")) + "<script>".length;
    return html.slice(start, html.indexOf("</script>", start));
  };
  const pure = (): Record<string, (...a: unknown[]) => unknown> => (runInlineScript(`${regionOf("lz-v24")}; ({ elapsed: lzArenaElapsedText, progress: lzArenaProgress, running: lzArenaRunningIndex, runnable: lzMutPillRunnable, chip: lzRedosChipText, readout: lzRedosReadout })`, {}) as Record<string, (...a: unknown[]) => unknown>);
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

  describe("the pure helpers (shipped lz-v24 region)", () => {
    it("formats the Arena timer as `running… 0.0s`, from a real millisecond count", () => {
      const h = pure();
      expect(h["elapsed"]?.(0)).toBe("running\u2026 0.0s");
      expect(h["elapsed"]?.(1234)).toBe("running\u2026 1.2s");
      expect(h["elapsed"]?.(61_000)).toBe("running\u2026 61.0s");
      expect(h["elapsed"]?.(-5)).toBe("running\u2026 0.0s");
      expect(h["elapsed"]?.(Number.NaN)).toBe("running\u2026 0.0s");
    });
    it("builds `k / n` and the filled share of the bar, clamped", () => {
      const h = pure();
      expect(plain(h["progress"]?.(1, 6))).toEqual({ text: "1 / 6", percent: 17, at: 1, total: 6 });
      expect(plain(h["progress"]?.(6, 6))).toMatchObject({ text: "6 / 6", percent: 100 });
      expect(plain(h["progress"]?.(9, 6))).toMatchObject({ text: "6 / 6" });
      expect(plain(h["progress"]?.(0, 6))).toMatchObject({ text: "0 / 6", percent: 0 });
      expect(plain(h["progress"]?.(2, 0))).toMatchObject({ total: 1 });
    });
    it("finds the 1-based running row, or 0 when nothing runs", () => {
      const h = pure();
      expect(h["running"]?.(["done", "running", "queued"])).toBe(2);
      expect(h["running"]?.(["queued", "queued"])).toBe(0);
      expect(h["running"]?.(["done", "done", "error"])).toBe(0);
      expect(h["running"]?.([])).toBe(0);
    });
    it("makes the Mutants Killed pill runnable only while it says `run the audit` and the audit button is free", () => {
      const h = pure();
      expect(h["runnable"]?.("run the audit", false, false)).toBe(true);
      expect(h["runnable"]?.(" run the audit ", false, false)).toBe(true);
      expect(h["runnable"]?.("run the audit", true, false)).toBe(false);
      expect(h["runnable"]?.("run the audit", false, true)).toBe(false);
      expect(h["runnable"]?.("12/12 killed", false, false)).toBe(false);
      expect(h["runnable"]?.("-", false, false)).toBe(false);
    });
    it("writes the ReDoS Exorcised chip only when the whole cliff was proven, and the latency readout", () => {
      const h = pure();
      const proof = { proven: true, timeoutMs: 400, attack: { length: 32, legacyTimedOut: true, legacyMs: 400, resurrectedMs: 0 }, benign: { legacyMs: 0, resurrectedMs: 0, parity: true } };
      expect(h["chip"]?.(proof)).toBe("ReDoS Exorcised");
      expect(h["chip"]?.({ ...proof, proven: false })).toContain("not fully measured");
      expect(h["chip"]?.(null)).toContain("not fully measured");
      expect(h["readout"]?.(proof)).toBe("Latency cliff on a 32-character input: legacy timeout > 400 ms \u2192 resurrected 0 ms. Benign input: legacy 0 ms, resurrected 0 ms, identical result (Object.is).");
      expect(h["readout"]?.({ ...proof, attack: { ...proof.attack, legacyTimedOut: false, legacyMs: 7 } })).toContain("legacy 7 ms \u2192");
      expect(h["readout"]?.({})).toBe("");
    });
  });

  describe("the shipped lz-v24 script on a minimal DOM", () => {
    class FakeObserver {
      static all: FakeObserver[] = [];
      constructor(readonly cb: () => void) { FakeObserver.all.push(this); }
      observe(): void { /* the test fires the callbacks by hand */ }
    }
    const fire = (): void => { for (const o of [...FakeObserver.all]) o.cb(); };
    const withKids = (el: FakeElement): FakeElement => {
      Object.defineProperty(el, "firstElementChild", { get: () => el.children[0] ?? null });
      Object.defineProperty(el, "lastElementChild", { get: () => el.children.at(-1) ?? null });
      return el;
    };
    function mount(clipboard?: { writeText(t: string): Promise<void> }) {
      FakeObserver.all = [];
      const doc = new FakeDocument();
      const el = (tag: string, id: string): FakeElement => withKids(doc.element(tag, id));
      const arenaRows = el("tbody", "arenaRows");
      const arenaDrawer = el("aside", "arenaDrawer");
      arenaDrawer.hidden = false;
      const bar = el("div", "arenaProgress");
      bar.hidden = true;
      const fill = el("i", "arenaProgressFill");
      const count = el("span", "arenaProgressText");
      count.textContent = "0 / 6";
      const rows: FakeElement[] = [];
      for (let i = 0; i < 6; i++) {
        const tr = withKids(doc.createElement("tr"));
        tr.dataset["state"] = "queued";
        const name = doc.createElement("td");
        const cell = withKids(doc.createElement("td"));
        const badge = doc.createElement("span");
        badge.className = "arena-badge";
        badge.textContent = "queued";
        cell.append(badge);
        tr.append(name, cell);
        arenaRows.append(tr);
        rows.push(tr);
      }
      const pill = el("button", "pillMutants");
      pill.append(doc.createElement("b"), doc.createElement("span"));
      const pillValue = pill.children[1] as FakeElement;
      pillValue.textContent = "-";
      const mutBtn = el("button", "mutBtn");
      let mutClicks = 0;
      mutBtn.addEventListener("click", () => { mutClicks++; mutBtn.setAttribute("aria-busy", "true"); });
      const quick = el("button", "gateCopyQuick");
      quick.textContent = "Copy lazarus-gate.yml";
      const gateBtn = el("button", "gateCopyBtn");
      gateBtn.disabled = true;
      const gateYaml = el("pre", "gateYaml");
      const redosRow = el("div", "redosRow");
      redosRow.hidden = true;
      const redosChip = el("span", "redosChip");
      const redosReadout = el("span", "redosReadout");
      const intervals = new Map<number, () => void>();
      let nextId = 1;
      const timeouts: Array<() => void> = [];
      const copied: string[] = [];
      const window: Record<string, unknown> = {};
      runInlineScript(v24Script(), {
        document: doc,
        window,
        MutationObserver: FakeObserver,
        navigator: { clipboard: clipboard ?? { writeText: (t: string) => { copied.push(t); return Promise.resolve(); } } },
        setInterval: (fn: () => void) => { const id = nextId++; intervals.set(id, fn); return id; },
        clearInterval: (id: number) => { intervals.delete(id); },
        setTimeout: (fn: () => void) => { timeouts.push(fn); return timeouts.length; },
        clearTimeout: () => undefined,
      });
      return { doc, rows, arenaDrawer, bar, fill, count, pill, pillValue, mutBtn, quick, gateBtn, gateYaml, redosRow, redosChip, redosReadout, intervals, timeouts, copied, window, mutClicks: () => mutClicks };
    }
    const badgeOf = (tr: FakeElement): FakeElement => (tr.children[1] as FakeElement).children[0] as FakeElement;
    const flush = async (): Promise<void> => { await new Promise((r) => setTimeout(r, 0)); };

    it("shows `running… 0.0s` and `1 / 6` while a row runs, ticks, moves to 2 / 6 and clears when nothing runs", () => {
      const m = mount();
      expect(m.bar.hidden).toBe(true);
      m.rows[0]!.dataset["state"] = "running";
      fire();
      expect(m.bar.hidden).toBe(false);
      expect(m.count.textContent).toBe("1 / 6");
      expect(m.bar.getAttribute("aria-valuenow")).toBe("1");
      expect(m.fill.style["width"]).toBe("17%");
      expect(badgeOf(m.rows[0]!).textContent).toMatch(/^running\u2026 \d+\.\ds$/);
      expect(badgeOf(m.rows[0]!).className).toBe("arena-badge run live");
      expect(m.intervals.size).toBe(1);
      for (const tick of m.intervals.values()) tick();
      expect(badgeOf(m.rows[0]!).textContent).toMatch(/^running\u2026 \d+\.\ds$/);
      m.rows[0]!.dataset["state"] = "done";
      m.rows[1]!.dataset["state"] = "running";
      fire();
      expect(m.count.textContent).toBe("2 / 6");
      expect(m.intervals.size).toBe(1);
      m.rows[1]!.dataset["state"] = "done";
      fire();
      expect(m.bar.hidden).toBe(true);
      expect(m.bar.getAttribute("aria-valuenow")).toBe("0");
      expect(m.intervals.size).toBe(0);
    });
    it("clears the timer and the bar when the run is stopped (rows back to queued) and when the drawer closes", () => {
      const m = mount();
      m.rows[2]!.dataset["state"] = "running";
      fire();
      expect(m.count.textContent).toBe("3 / 6");
      m.rows[2]!.dataset["state"] = "queued";
      fire();
      expect(m.bar.hidden).toBe(true);
      expect(m.intervals.size).toBe(0);
      m.rows[3]!.dataset["state"] = "running";
      fire();
      expect(m.intervals.size).toBe(1);
      m.arenaDrawer.hidden = true;
      fire();
      expect(m.bar.hidden).toBe(true);
      expect(m.intervals.size).toBe(0);
    });
    it("turns the `run the audit` pill into a runnable button that clicks #mutBtn once", () => {
      const m = mount();
      expect(m.pill.dataset["runnable"]).toBe("false");
      m.pillValue.textContent = "run the audit";
      fire();
      expect(m.pill.dataset["runnable"]).toBe("true");
      expect(m.pill.title).toContain("run the mutation audit");
      let propagated = 0;
      const stop = (): void => { propagated++; };
      m.pill.dispatchEvent({ type: "click", stopImmediatePropagation: stop } as never);
      expect(m.mutClicks()).toBe(1);
      expect(propagated).toBe(1);
      expect(m.pill.dataset["runnable"]).toBe("false");
      // The audit is running now: a second click does nothing and keeps the V18 behavior.
      fire();
      expect(m.pill.dataset["runnable"]).toBe("false");
      m.pill.dispatchEvent({ type: "click", stopImmediatePropagation: stop } as never);
      expect(m.mutClicks()).toBe(1);
      expect(propagated).toBe(1);
    });
    it("leaves the pill alone once the audit has a verdict, and while #mutBtn is disabled", () => {
      const m = mount();
      m.pillValue.textContent = "12/12 killed";
      fire();
      expect(m.pill.dataset["runnable"]).toBe("false");
      m.pillValue.textContent = "run the audit";
      m.mutBtn.disabled = true;
      fire();
      expect(m.pill.dataset["runnable"]).toBe("false");
      m.pill.dispatchEvent({ type: "click", stopImmediatePropagation: () => undefined } as never);
      expect(m.mutClicks()).toBe(0);
    });
    it("mirrors #gateCopyBtn on the top `Copy lazarus-gate.yml` button, copies #gateYaml and confirms in place", async () => {
      const m = mount();
      expect(m.quick.disabled).toBe(true);
      m.gateBtn.disabled = false;
      fire();
      expect(m.quick.disabled).toBe(false);
      m.gateYaml.textContent = "name: Lazarus Gate\non: pull_request\n";
      m.quick.click();
      await flush();
      expect(m.copied).toEqual(["name: Lazarus Gate\non: pull_request\n"]);
      expect(m.quick.textContent).toBe("Copied lazarus-gate.yml");
      expect(m.quick.dataset["copied"]).toBe("true");
      for (const t of m.timeouts) t();
      expect(m.quick.textContent).toBe("Copy lazarus-gate.yml");
      expect(m.quick.dataset["copied"]).toBeUndefined();
      m.gateBtn.disabled = true;
      fire();
      expect(m.quick.disabled).toBe(true);
    });
    it("says so when there is nothing to copy yet", async () => {
      const m = mount();
      m.gateBtn.disabled = false;
      fire();
      m.quick.click();
      await flush();
      expect(m.quick.textContent).toBe("Run the audit first");
      expect(m.copied).toEqual([]);
    });
    it("shows the ReDoS Exorcised chip and readout for a resurrection that carried a redosProof, and hides them on a new run", () => {
      const m = mount();
      const proof = { proven: true, timeoutMs: 400, legacyRegex: "/^([a-z0-9]+)+$/i", fixedRegex: "/^([a-z0-9]+)$/i", summary: "linear now", attack: { length: 32, legacyTimedOut: true, legacyMs: 400, resurrectedMs: 0 }, benign: { legacyMs: 0, resurrectedMs: 0, parity: true } };
      m.doc.dispatchEvent({ type: "lazarus:result", detail: { success: true, redosProof: proof } });
      expect(m.redosRow.hidden).toBe(false);
      expect(m.redosChip.textContent).toBe("ReDoS Exorcised");
      expect(m.redosChip.className).toBe("redos-chip");
      expect(m.redosChip.title).toContain("/^([a-z0-9]+)+$/i \u2192 /^([a-z0-9]+)$/i");
      expect(m.redosReadout.textContent).toContain("legacy timeout > 400 ms \u2192 resurrected 0 ms");
      m.doc.dispatchEvent({ type: "lazarus:run-start", detail: { source: "x" } });
      expect(m.redosRow.hidden).toBe(true);
      m.doc.dispatchEvent({ type: "lazarus:result", detail: { success: true, redosProof: { ...proof, proven: false } } });
      expect(m.redosChip.className).toBe("redos-chip partial");
      m.doc.dispatchEvent({ type: "lazarus:result", detail: { success: true } });
      expect(m.redosRow.hidden).toBe(true);
      m.doc.dispatchEvent({ type: "lazarus:result", detail: { success: false, redosProof: proof } });
      expect(m.redosRow.hidden).toBe(true);
    });
  });

  describe("the X-Ray banner (shipped lz-xray region)", () => {
    const LEGACY = "\n\nvar h = 0;\nfor (var i = 0; i < text.length; i++) {\n  h = (h * 31 + text.charCodeAt(i)) | 0;\n}\nh;\n";
    const MODERN = "// ast-rules: var-scoping=let-const bitor0-trunc=off\nlet h = 0;\nfor (let i = 0; i < text.length; i++) {\n  h = h * 31 + text.charCodeAt(i) | 0;\n}\nh;";
    const BLAME = [
      { rule: "redos-regex-fix", status: "applied", legacyLines: [3], resurrectedLines: [3], sites: 1, reason: "Collapsed the nested quantifier at 1 site.", hazard: "LAZ013 catastrophic backtracking (ReDoS) on /^([a-z0-9]+)+$/i." },
      { rule: "bitor0-trunc", status: "rolled-back", legacyLines: [5], resurrectedLines: [5], sites: 1, reason: "Rolled back.", hazard: "Truncation of non-integers.", counterexample: { attempt: 1, input: 'text = "abcdefg"', legacyOutput: "-1", modernOutput: "2" } },
      { rule: "var-scoping", status: "applied", legacyLines: [3], resurrectedLines: [3], sites: 1, reason: "var became let." },
    ];
    const renderDiff = (doc: FakeDocument): ((container: FakeElement, a: string, b: string, stats: FakeElement | null, expand?: boolean) => void) => {
      const start = html.indexOf("/** Renders a diff with line numbers");
      const end = html.indexOf("window.LazarusDiff = {");
      return runInlineScript(`${regionOf("lz-diff")}\n${html.slice(start, end)}; renderDiff`, { document: doc }) as ReturnType<typeof renderDiff>;
    };
    function rig(withBanner = true) {
      const doc = new FakeDocument();
      const bar = doc.element("div", "xrayBar");
      const chips = doc.element("span", "xrayChips");
      const callout = doc.element("div", "xrayCallout");
      const banner = doc.element("div", "xrayBanner");
      banner.hidden = true;
      banner.className = "xray-banner";
      const block = doc.element("div", "legacyDiffBlock");
      block.hidden = true;
      const diff = doc.element("div", "legacyDiff");
      const stats = doc.element("span", "legacyDiffStats");
      const toggleBtn = doc.element("button", "legacyDiffToggle");
      const make = runInlineScript(`${regionOf("lz-xray")}; lzMakeXray`, {}) as (env: unknown) => { setBlame(l: unknown): void; toggle(r: string): void; clear(): void; active(): string | null };
      const xray = make({ bar, chips, callout, ...(withBanner ? { banner } : {}), diffBlock: block, diffEl: diff, statsEl: stats, toggle: toggleBtn, legacyText: () => LEGACY, modernText: () => MODERN, renderDiff: renderDiff(doc), createEl: (t: string) => doc.createElement(t) });
      return { xray, chips, banner, diff, block };
    }
    const bannerFn = runInlineScript(`${regionOf("lz-xray")}; lzXrayBanner`, {}) as (x: unknown) => { kind: string; title: string; why: string; more: string; text: string };
    const banner = (e: unknown): { kind: string; title: string; why: string; more: string; text: string } => plain(bannerFn(e));
    const marked = (r: ReturnType<typeof rig>): number => r.diff.children.filter((row) => /xray-/.test(row.className)).length;

    it("explains an applied rule with the hazard it removed, and a rolled-back one with the fast-check counterexample", () => {
      const a = banner(BLAME[0]);
      expect(a).toMatchObject({ kind: "applied", title: "X-Ray \u00b7 redos-regex-fix \u00b7 applied", why: "LAZ013 catastrophic backtracking (ReDoS) on /^([a-z0-9]+)+$/i.", more: "What changed: Collapsed the nested quantifier at 1 site." });
      const r = banner(BLAME[1]);
      expect(r.kind).toBe("rolled-back");
      expect(r.why).toBe('the fast-check counterexample text = "abcdefg" gave legacy -1 but the rewrite 2 (attempt 1), so the legacy form is kept.');
      expect(r.more).toBe("The rule guards against: Truncation of non-integers.");
      expect(banner(BLAME[2])).toMatchObject({ why: "var became let.", more: "" });
      expect(banner({ rule: "x", status: "rolled-back", reason: "r" }).why).toContain("did not keep exact Object.is parity");
    });
    it("shows the banner on select, moves it on switch and clears it on a second click, a new blame and clear()", () => {
      const r = rig();
      r.xray.setBlame(BLAME);
      expect(r.chips.children.map((c) => c.tagName)).toEqual(["button", "button", "button"]);
      expect(r.chips.children.map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "false", "false"]);
      expect(r.banner.hidden).toBe(true);
      r.chips.children[0]?.click();
      expect(r.banner.hidden).toBe(false);
      expect(r.banner.className).toBe("xray-banner applied");
      expect(r.banner.textContent).toContain("redos-regex-fix");
      expect(r.banner.textContent).toContain("LAZ013 catastrophic backtracking");
      expect(r.chips.children.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
      expect(marked(r)).toBeGreaterThan(0);
      r.chips.children[1]?.click();
      expect(r.banner.className).toBe("xray-banner rolled-back");
      expect(r.banner.textContent).toContain('text = "abcdefg"');
      expect(r.banner.textContent).not.toContain("redos-regex-fix");
      expect(r.chips.children.map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
      r.chips.children[1]?.click();
      expect(r.banner.hidden).toBe(true);
      expect(r.banner.textContent).toBe("");
      expect(r.banner.className).toBe("xray-banner");
      expect(marked(r)).toBe(0);
      expect(r.block.hidden).toBe(true);
      r.chips.children[2]?.click();
      expect(r.banner.hidden).toBe(false);
      r.xray.setBlame(BLAME);
      expect(r.banner.hidden).toBe(true);
      expect(r.banner.textContent).toBe("");
      r.xray.toggle("redos-regex-fix");
      r.xray.clear();
      expect(r.banner.hidden).toBe(true);
      expect(r.xray.active()).toBeNull();
    });
    it("still works when the page has no banner element", () => {
      const r = rig(false);
      r.xray.setBlame(BLAME);
      r.chips.children[0]?.click();
      expect(r.xray.active()).toBe("redos-regex-fix");
      r.chips.children[0]?.click();
      expect(r.xray.active()).toBeNull();
    });
  });

  describe("markup, placement and the Tab 3 invariants", () => {
    it("ships Preset 18 in the Tab 1 selector", () => {
      expect(html).toContain('value: "legacyRedosValidator"');
      expect(html).toMatch(/label: "Preset 18: ReDoS CVE Exorcist \([^"]*LAZ013\)"/);
      expect(html).toContain('name: "legacyRedosValidator",');
    });
    it("puts the quick copy button right after Download .sarif in the SARIF drawer header, and keeps the gate card ids", () => {
      const row = between('<button type="button" class="hdr-btn" id="sarifDownload"', '<div class="sarif-summary"');
      expect(row).toContain('id="gateCopyQuick"');
      expect(row.indexOf('id="sarifDownload"')).toBeLessThan(row.indexOf('id="gateCopyQuick"'));
      expect(row).toContain(">Copy lazarus-gate.yml</button>");
      expect(row).toMatch(/id="gateCopyQuick" disabled/);
      for (const id of ["gateCopyBtn", "gateYaml", "ciLog"]) expect(html).toContain(`id="${id}"`);
      expect(html.indexOf('id="gateCopyQuick"')).toBeLessThan(html.indexOf('id="gateCopyBtn"'));
    });
    it("ships the Arena progress bar above the table, the hero pill as a native button, and the banner inside the diff card", () => {
      expect(html).toMatch(/<div class="arena-progress" id="arenaProgress" role="progressbar"[^>]*aria-valuemax="6" aria-valuenow="0" hidden>/);
      expect(html.indexOf('id="arenaProgress"')).toBeLessThan(html.indexOf('id="arenaTable"'));
      expect(html).toContain('<button type="button" class="proof-pill" id="pillMutants"');
      expect(html).toContain('<div id="xrayBanner" class="xray-banner" role="status" aria-live="polite" hidden></div>');
      const block = between('<div class="diff-block" id="legacyDiffBlock"', 'id="ttBar"');
      expect(block).toContain('id="xrayBanner"');
      expect(html).toContain("@media (prefers-reduced-motion: reduce) { .arena-badge.live { animation: none; }");
      expect(html).toContain('.proof-pill[data-runnable="true"]:focus-visible');
    });
    it("loads one script before the stale-proof script, puts its CSS after V23 and before the Red-Team CSS is irrelevant: it lives outside it", () => {
      expect(html.indexOf("/* lz-v24:start */")).toBeGreaterThan(html.indexOf("/* lz-v20:end */"));
      expect(html.indexOf("/* lz-v24:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
      expect(html.indexOf("/* ---- V24")).toBeGreaterThan(html.indexOf("/* ---- V23"));
      const css = html.slice(html.indexOf("/* ---- V24"), html.indexOf("</style>", html.indexOf("/* ---- V24")));
      expect(css).not.toContain("Red-Team");
      expect(html.match(/\/\* lz-v24:start \*\//g)).toHaveLength(1);
    });
    it("keeps lz-v20 free of fetch( and lz-v24 free of network calls", () => {
      expect(regionOf("lz-v20")).not.toContain("fetch(");
      expect(v24Script()).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|EventSource/);
    });
    it("adds no tab, keeps unique ids and Tab 3 Red-Team byte-identical (the three SHA-256 invariants)", () => {
      expect([...html.matchAll(/role="tab"/g)]).toHaveLength(3);
      expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
      expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
      expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
      const tab3 = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
      expect(sha(tab3)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
      expect(tab3).not.toMatch(/redos|xray|arenaProgress|gateCopyQuick|LazarusV24/i);
      expect(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"')).not.toMatch(/redos|xrayBanner|arenaProgress|gateCopyQuick/i);
    });
    it("shows the live Kiro Specs count, a numeric tests badge, LAZ001\u2013LAZ013 and adds no dependency", () => {
      expect(html).toContain(SPEC_BADGE);
      expect(SPEC_COUNT).toBeGreaterThanOrEqual(35);
      expect(html).toMatch(/<span class="proof-badge" id="badgeTests">\d+ Verified Tests<\/span>/);
      expect(html).toContain("The Legacy Risk Audit (LAZ001\u2013LAZ013), ready for GitHub Code Scanning");
      const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
      expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
    });
  });
});

describe("V25 Studio visual design and polish (spec v25)", () => {
  const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n"); // the server serves LF
  const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
  const between = (a: string, b: string): string => {
    const s = html.indexOf(a);
    const e = html.indexOf(b, s + a.length);
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    return html.slice(s, e);
  };
  const v25Script = (): string => {
    const s = html.indexOf("/* lz-v25:start */");
    const e = html.indexOf("/* lz-v25:end */");
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    return html.slice(s, e);
  };
  const v25Css = (): string => between("/* ---- V25:", "/* ---- Red-Team Lab");
  const plain = <T = unknown>(v: unknown): T => JSON.parse(JSON.stringify(v)) as T;
  interface Rig {
    doc: FakeDocument;
    win: Record<string, unknown>;
    el: (id: string) => FakeElement;
    v25: { tourRail(step: number): void; paintPipeline(): void; renderDebt(data: unknown): void; helpers: Record<string, (...a: unknown[]) => unknown> };
    debtCalls: unknown[];
  }
  function rig(): Rig {
    const doc = new FakeDocument();
    const win: Record<string, unknown> = {};
    for (const a of ["archaeologist", "architect", "necromancer", "exorcist"]) {
      const card = doc.element("div", `card-${a}`);
      card.className = "agent-card";
      doc.element("g", `v25Node-${a}`);
      doc.element("text", `v25NodeSt-${a}`);
    }
    for (const i of [0, 1, 2]) doc.element("line", `v25Flow-${i}`);
    doc.element("div", "healingMatrix").hidden = true;
    doc.element("div", "v25PipeTip").hidden = true;
    for (const id of ["v25Gauge", "v25GaugeArc", "v25GaugeScore", "v25GaugeGrade", "v25TourRail"]) doc.element("svg", id);
    for (const k of ["memory", "proto", "redos", "bitwise"]) { doc.element("div", `v25Shield-${k}`); doc.element("span", `v25ShieldCount-${k}`); }
    for (const n of [1, 2, 3, 4, 5]) { doc.element("g", `v25Rail-${n}`); if (n < 5) doc.element("line", `v25RailLine-${n}`); }
    const debtCalls: unknown[] = [];
    win["LazarusDebt"] = { render: (d: unknown) => { debtCalls.push(d); } };
    runInlineScript(v25Script(), { document: doc, window: win });
    const el = (id: string): FakeElement => {
      const e = doc.getElementById(id);
      if (e === null) throw new Error(`missing ${id}`);
      return e;
    };
    return { doc, win, el, v25: win["LazarusV25"] as Rig["v25"], debtCalls };
  }

  it("fixes the Benchmark Arena table: fixed layout, the six column widths and wrapping cells", () => {
    expect(v25Css()).toMatch(/\.arena-table \{ table-layout: fixed; width: 100%; \}/);
    expect(v25Css()).toMatch(/\.arena-table th, \.arena-table td \{[^}]*overflow-wrap: anywhere; word-break: normal;/);
    const table = between('<table class="arena-table" id="arenaTable"', "</table>");
    const widths = [...table.matchAll(/<col style="width: (\d+)%">/g)].map((m) => Number(m[1]));
    expect(widths).toEqual([27, 16, 10, 26, 11, 10]); // V26 retuned the columns (R4)
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
    expect(table.indexOf("<colgroup>")).toBeLessThan(table.indexOf("<thead>"));
    expect(table).toContain("<th>Specimen</th><th>Parity</th><th>Branches</th><th>Security / Purity</th><th>tsc --strict</th><th>Ed25519</th>");
  });

  it("adds the brand crest, the 4-agent pipeline, the radial gauge with four shields and the 5-node tour rail", () => {
    expect(between('<div class="brand">', "</header>")).toContain('<svg class="v25-crest" id="v25Crest" viewBox="0 0 48 48" aria-hidden="true" focusable="false">');
    expect(html.indexOf('id="v25Crest"')).toBeLessThan(html.indexOf("<h1>LAZARUS STUDIO</h1>"));
    const pipe = between('<section class="v25-pipeline-wrap"', '<section class="crew-bar">');
    expect([...pipe.matchAll(/<g class="v25-node" id="v25Node-(\w+)"/g)].map((m) => m[1])).toEqual(["archaeologist", "architect", "necromancer", "exorcist"]);
    expect(pipe.match(/class="v25-flow"/g)).toHaveLength(3);
    expect(pipe.match(/role="button" tabindex="0"/g)).toHaveLength(4);
    expect(pipe).toContain('id="v25PipeTip" role="status"');
    const debt = between('<section class="debt-card" id="debtCard"', '<div class="sarif-chips" id="sarifChips">');
    expect(debt).toContain('id="v25Gauge"');
    expect(debt).toContain('pathLength="100"');
    expect(debt.match(/class="v25-shield" id="v25Shield-(memory|proto|redos|bitwise)"/g)).toHaveLength(4);
    for (const title of ["Memory &amp; Buffer", "Prototype &amp; Leaks", "ReDoS &amp; Eval", "Bitwise &amp; Types"]) expect(debt).toContain(`<b>${title}</b>`);
    expect(debt.match(/<svg viewBox="0 0 24 28"/g)).toHaveLength(4);
    expect(debt.indexOf('id="v25Viz"')).toBeLessThan(debt.indexOf('id="debtBars"'));
    const hud = between('<div class="tour-hud" id="tourHud"', '<div class="tour-text" id="tourText">');
    expect(hud.match(/<g class="v25-rail-node" id="v25Rail-\d" data-state="upcoming">/g)).toHaveLength(5);
    expect(hud.match(/class="v25-rail-line"/g)).toHaveLength(4);
    expect(html).toContain('window.LazarusV25.tourRail(step);');
  });

  it("keeps the target switcher labels and adds color-coded TS / MJS / CTS badges with an active pill in CSS only", () => {
    const group = between('<div class="target-switch" id="targetSwitch"', "</div>");
    expect(group).toContain('data-target="ts">Strict TS</button>');
    expect(group).toContain('data-target="mjs">JSDoc .mjs</button>');
    expect(group).toContain('data-target="cts">CJS .cts</button>');
    const css = v25Css();
    for (const [t, label] of [["ts", "TS"], ["mjs", "MJS"], ["cts", "CTS"]] as const) expect(css).toContain(`.target-switch button[data-target="${t}"]::before { content: "${label}";`);
    expect(css).toContain('.target-switch button[aria-checked="true"]::after { content: "ACTIVE";');
  });

  it("derives the gauge arc, the grade tone, the shield counts, the stage state and the rail states purely and clamps them", () => {
    const h = rig().v25.helpers as Record<string, (...a: unknown[]) => unknown>;
    expect([0, 50, 100, -20, 400, Number.NaN].map((s) => h["lzV25GaugeOffset"]?.(s))).toEqual([0, 37.5, 75, 0, 75, 0]);
    expect(["A", "B", "C", "D", "F", "?"].map((g) => h["lzV25GradeTone"]?.(g))).toEqual(["good", "good", "warn", "warn", "bad", "idle"]);
    const counts = plain<Record<string, unknown>>(h["lzV25ShieldCounts"]?.([
      { id: "LAZ011", count: 2, level: "error" }, { id: "LAZ003", count: 1, level: "warning" }, { id: "LAZ009", count: 1, level: "error" },
      { id: "LAZ013", count: Number.NaN, level: "error" }, { id: "LAZ001", count: 3, level: "warning" }, { id: "LAZ010", count: 1, level: "warning" }, { id: "LAZ002", count: 9, level: "warning" },
    ]));
    expect(counts).toEqual({ memory: { count: 2, high: 2, tone: "bad" }, proto: { count: 2, high: 1, tone: "bad" }, redos: { count: 0, high: 0, tone: "clear" }, bitwise: { count: 4, high: 0, tone: "warn" } });
    expect(plain<Record<string, unknown>>(h["lzV25ShieldCounts"]?.(undefined))["memory"]).toEqual({ count: 0, high: 0, tone: "clear" });
    expect(["agent-card", "agent-card active", "agent-card done"].map((c) => h["lzV25StageState"]?.(c, "exorcist", true))).toEqual(["idle", "active", "verified"]);
    expect([h["lzV25StageState"]?.("agent-card done", "necromancer", true), h["lzV25StageState"]?.("agent-card done", "necromancer", false)]).toEqual(["healed", "verified"]);
    expect([0, 1, 3, 5, 9].map((s) => h["lzV25RailStates"]?.(s))).toEqual([
      ["upcoming", "upcoming", "upcoming", "upcoming", "upcoming"],
      ["active", "upcoming", "upcoming", "upcoming", "upcoming"],
      ["completed", "completed", "active", "upcoming", "upcoming"],
      ["completed", "completed", "completed", "completed", "active"],
      ["completed", "completed", "completed", "completed", "active"],
    ]);
  });

  it("paints the pipeline from the real cards, animates connectors, and toggles stage tooltips by click and keyboard", () => {
    const r = rig();
    r.v25.paintPipeline();
    expect(["archaeologist", "architect", "necromancer", "exorcist"].map((a) => r.el(`v25Node-${a}`).getAttribute("data-state"))).toEqual(["idle", "idle", "idle", "idle"]);
    r.el("card-archaeologist").className = "agent-card done";
    r.el("card-architect").className = "agent-card active";
    r.v25.paintPipeline();
    expect(r.el("v25Node-archaeologist").getAttribute("data-state")).toBe("verified");
    expect(r.el("v25Node-architect").getAttribute("data-state")).toBe("active");
    expect(r.el("v25NodeSt-architect").textContent).toBe("active");
    expect([0, 1, 2].map((i) => r.el(`v25Flow-${i}`).getAttribute("data-flow"))).toEqual(["on", "on", "off"]);
    r.el("card-necromancer").className = "agent-card done";
    r.el("healingMatrix").hidden = false;
    r.v25.paintPipeline();
    expect(r.el("v25Node-necromancer").getAttribute("data-state")).toBe("healed");
    const tip = r.el("v25PipeTip");
    r.el("v25Node-necromancer").click();
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain("Necromancer \u00b7 healed.");
    r.el("v25Node-necromancer").click();
    expect(tip.hidden).toBe(true);
    const key = (k: string): void => { r.el("v25Node-exorcist").dispatchEvent({ type: "keydown", key: k }); };
    key("Enter");
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain("Exorcist \u00b7 idle.");
    key("x");
    expect(tip.hidden).toBe(false);
    key(" ");
    expect(tip.hidden).toBe(true);
  });

  it("renders the radial gauge and the shield matrix through the Debt render wrapper, and ignores a report without a score", () => {
    const r = rig();
    const render = (r.win["LazarusDebt"] as { render(d: unknown): void }).render;
    render({ debtScore: { score: 63, grade: "C" }, byRule: [{ id: "LAZ012", count: 2, level: "error" }, { id: "LAZ001", count: 1, level: "warning" }] });
    expect(r.debtCalls).toHaveLength(1);
    expect(r.el("v25Gauge").getAttribute("data-tone")).toBe("warn");
    expect(r.el("v25Gauge").getAttribute("data-score")).toBe("63");
    expect(r.el("v25GaugeScore").textContent).toBe("63");
    expect(r.el("v25GaugeGrade").textContent).toBe("Grade C");
    expect(r.el("v25GaugeArc").style["strokeDasharray"]).toBe("47.25 100");
    expect(["memory", "proto", "redos", "bitwise"].map((k) => r.el(`v25Shield-${k}`).getAttribute("data-tone"))).toEqual(["clear", "clear", "bad", "warn"]);
    expect(["memory", "proto", "redos", "bitwise"].map((k) => r.el(`v25ShieldCount-${k}`).textContent)).toEqual(["clear", "clear", "2 findings", "1 finding"]);
    render({ debtScore: { score: 250, grade: "F" }, byRule: [] });
    expect(r.el("v25GaugeArc").style["strokeDasharray"]).toBe("75 100");
    expect(r.el("v25Gauge").getAttribute("data-tone")).toBe("bad");
    render({ byRule: [{ id: "LAZ011", count: 5, level: "error" }] });
    expect(r.el("v25Gauge").getAttribute("data-tone")).toBe("bad");
    expect(r.el("v25Shield-memory").getAttribute("data-tone")).toBe("clear");
  });

  it("moves the tour rail with the step: completed, active, upcoming, and a reset on step 0", () => {
    const r = rig();
    const states = (): Array<string | null> => [1, 2, 3, 4, 5].map((n) => r.el(`v25Rail-${n}`).getAttribute("data-state"));
    r.v25.tourRail(3);
    expect(states()).toEqual(["completed", "completed", "active", "upcoming", "upcoming"]);
    expect([1, 2, 3, 4].map((n) => r.el(`v25RailLine-${n}`).getAttribute("data-on"))).toEqual(["true", "true", "false", "false"]);
    expect(r.el("v25TourRail").getAttribute("aria-label")).toBe("Tour progress: step 3 of 5");
    r.v25.tourRail(0);
    expect(states()).toEqual(["upcoming", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(r.el("v25TourRail").getAttribute("aria-label")).toBe("Tour progress: not started");
  });

  it("adds no tab, no external URL, no network call and no dependency, keeps lz-v20 free of fetch( and ids unique", () => {
    expect([...html.matchAll(/role="tab"/g)]).toHaveLength(3);
    expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(v25Script()).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|EventSource/);
    const lz20 = html.slice(html.indexOf("/* lz-v20:start */"), html.indexOf("/* lz-v20:end */"));
    expect(lz20).not.toContain("fetch(");
    const added = [v25Css(), v25Script(), between('<section class="v25-pipeline-wrap"', '<section class="crew-bar">'), between('<div class="v25-viz"', '<div class="debt-bars"'), between('<svg class="v25-rail"', '<div class="tour-text"'), between('<svg class="v25-crest"', "<h1>")].join("\n");
    expect(added).not.toMatch(/https?:\/\/|url\((?!#)|@import|<image|<img|\.woff|\.ttf|@font-face/i);
    const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
    expect(html.indexOf("/* lz-v25:start */")).toBeGreaterThan(html.indexOf("/* lz-v24:end */"));
    expect(html.indexOf("/* lz-v25:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
    expect(html.lastIndexOf("<script>")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
  });

  it("keeps Tab 3 Red-Team byte-identical (the three SHA-256 locks), adds nothing in it, and shows 36 specs", () => {
    expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    const tab3 = between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"');
    expect(sha(tab3)).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(tab3).not.toMatch(/v25|LazarusV25/i);
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(script).not.toMatch(/v25|LazarusV25/i);
    expect(between("/* ---- Red-Team Lab", "\n/* ----")).not.toMatch(/v25/i);
    expect(html.indexOf("/* ---- V25:")).toBeLessThan(html.indexOf("/* ---- Red-Team Lab"));
    expect(SPEC_COUNT).toBeGreaterThanOrEqual(36);
    expect(html).toContain(SPEC_BADGE);
    expect(html).toMatch(/<span class="proof-badge" id="badgeTests">\d+ Verified Tests<\/span>/);
  });
});

describe("V26 Design craft and visual fixes (spec v26)", () => {
  const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n"); // the server serves LF
  const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
  const between = (a: string, b: string): string => {
    const s = html.indexOf(a);
    const e = html.indexOf(b, s + a.length);
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    return html.slice(s, e);
  };
  const region = (name: string): string => between(`/* ${name}:start */`, `/* ${name}:end */`);
  const v26Css = (): string => between("/* ---- V26:", "/* ---- Red-Team Lab");
  const SHIELDS = ["memory", "proto", "redos", "bitwise"] as const;
  interface ShieldRig {
    doc: FakeDocument;
    win: Record<string, unknown>;
    render: (data: unknown) => void;
    tone: (k: string) => string | null;
    text: (k: string) => string;
  }
  function shieldRig(): ShieldRig {
    const doc = new FakeDocument();
    const win: Record<string, unknown> = {};
    for (const k of SHIELDS) { doc.element("div", `v25Shield-${k}`).setAttribute("data-tone", "idle"); doc.element("span", `v25ShieldCount-${k}`); }
    for (const id of ["v25Gauge", "v25GaugeArc", "v25GaugeScore", "v25GaugeGrade"]) doc.element("svg", id);
    win["LazarusDebt"] = { render: () => undefined };
    runInlineScript(region("lz-v25"), { document: doc, window: win });
    runInlineScript(region("lz-v26"), { document: doc, window: win });
    const get = (id: string): FakeElement => {
      const e = doc.getElementById(id);
      if (e === null) throw new Error(`missing ${id}`);
      return e;
    };
    return {
      doc,
      win,
      render: (data) => (win["LazarusDebt"] as { render(d: unknown): void }).render(data),
      tone: (k) => get(`v25Shield-${k}`).getAttribute("data-tone"),
      text: (k) => get(`v25ShieldCount-${k}`).textContent,
    };
  }

  it("fixes the Security Shield Matrix: the real /api/audit-sarif payload of legacyFrankensteinEngine flips Bitwise & Types and Prototype & Leaks out of CLEAR", () => {
    const real = runAuditSarif({ code: FRANKENSTEIN_CODE }, nodePath.join(root, "examples"));
    // The exact shape the page receives: the counts live at summary.byRule, not at a top-level byRule.
    const wire = JSON.parse(JSON.stringify(real)) as { byRule?: unknown; summary: { byRule: Array<{ id: string; count: number }> }; findings: Array<{ ruleId: string }> };
    expect(wire.byRule).toBeUndefined();
    expect(wire.summary.byRule.filter((r) => r.count > 0).map((r) => r.id)).toEqual(["LAZ001", "LAZ004", "LAZ008", "LAZ009"]);
    const r = shieldRig();
    expect(SHIELDS.map((k) => r.tone(k))).toEqual(["idle", "idle", "idle", "idle"]);
    r.render(wire);
    expect(SHIELDS.map((k) => r.text(k))).toEqual(["clear", "2 findings", "clear", "4 findings"]);
    expect(SHIELDS.map((k) => r.tone(k))).toEqual(["clear", "bad", "clear", "bad"]);
    // A result list without a rule summary is tallied from `findings` and gives the same cards.
    const r2 = shieldRig();
    r2.render({ debtScore: { score: 40, grade: "D" }, findings: wire.findings.map((f) => ({ ruleId: f.ruleId, level: f.ruleId === "LAZ009" || f.ruleId === "LAZ001" ? "error" : "warning" })) });
    expect(SHIELDS.map((k) => r2.text(k))).toEqual(["clear", "2 findings", "clear", "4 findings"]);
    // Amber for a warning-only pillar, a singular label, and a clean audit resets the cards to CLEAR.
    const r3 = shieldRig();
    r3.render({ summary: { byRule: [{ id: "LAZ008", level: "warning", count: 1 }, { id: "LAZ011", level: "error", count: 0 }] } });
    expect([r3.tone("proto"), r3.text("proto"), r3.tone("memory"), r3.text("memory")]).toEqual(["warn", "1 finding", "clear", "clear"]);
    r3.render({ summary: { byRule: [{ id: "LAZ008", level: "warning", count: 0 }] }, findings: [] });
    expect(SHIELDS.map((k) => r3.tone(k))).toEqual(["clear", "clear", "clear", "clear"]);
  });

  it("keeps the top control row of the SARIF drawer inline: the quick copy button right after Download .sarif, one compact gate button", () => {
    const row = between('<div class="zt-actions">\n      <label for="sarifSource"', '<div class="sarif-summary"');
    expect(row.indexOf('id="sarifDownload"')).toBeGreaterThan(0);
    expect(row.indexOf('id="gateCopyQuick"')).toBeGreaterThan(row.indexOf('id="sarifDownload"'));
    expect(row.slice(row.indexOf('id="sarifDownload"'), row.indexOf('id="gateCopyQuick"'))).not.toMatch(/<button[^>]*id="(?!sarifDownload)/);
    expect(html.match(/id="gateCopyBtn"/g)).toHaveLength(1);
    expect(html.match(/id="gateCopyQuick"/g)).toHaveLength(1);
    const css = v26Css();
    expect(css).toMatch(/body #sarifDrawer \.zt-actions \{ display: flex; flex-wrap: wrap; align-items: center;/);
    expect(css).toMatch(/body #sarifDrawer \.zt-actions button \{ flex: 0 0 auto; width: auto; white-space: nowrap; \}/);
    expect(css).toMatch(/body #gateCopyBtn \{ flex: 0 0 auto; width: auto;/);
  });

  it("compacts the crew cards into a one-row strip and caps #specBox at 135px behind a Hide Spec / Show Spec toggle", () => {
    const css = v26Css();
    expect(css).toMatch(/body \.agent-card \{ display: flex; align-items: center; justify-content: space-between;/);
    expect(css).toMatch(/body \.crew-bar \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
    for (const a of ["archaeologist", "architect", "necromancer", "exorcist"]) {
      expect(html).toContain(`id="card-${a}"`);
      expect(html).toContain(`id="status-${a}"`);
    }
    expect(css).toMatch(/#specBox \{ max-height: 135px; overflow: auto;/);
    expect(css).toMatch(/#specBox\[data-open="false"\] \{ display: none; \}/);
    const spec = between('<div class="spec-head">', "</div>\n          <div>\n            <label>Necromancer Resurrected ES2022 Code</label>");
    expect(spec).toContain('<button type="button" class="spec-toggle" id="specToggle" aria-controls="specBox">Hide Spec</button>');
    // The Drawer manager's Escape collapses the first [aria-expanded="true"] in the page, so the toggle must never carry that attribute.
    expect(spec).not.toContain("aria-expanded");
    expect(spec).toContain('<div class="spec-box" id="specBox" data-open="true">');
    expect(spec).toContain('<pre id="specOut">');
    expect(html.indexOf('id="specToggle"')).toBeLessThan(html.indexOf('id="targetSwitch"'));
    const doc = new FakeDocument();
    const toggle = doc.element("button", "specToggle");
    toggle.textContent = "Hide Spec";
    const box = doc.element("div", "specBox");
    box.setAttribute("data-open", "true");
    runInlineScript(region("lz-v26"), { document: doc, window: {} });
    toggle.click();
    expect([box.getAttribute("data-open"), toggle.getAttribute("aria-expanded"), toggle.textContent]).toEqual(["false", null, "Show Spec"]);
    toggle.click();
    expect([box.getAttribute("data-open"), toggle.getAttribute("aria-expanded"), toggle.textContent]).toEqual(["true", null, "Hide Spec"]);
  });

  it("tunes the Benchmark Arena table: colgroup 27/16/10/26/11/10, 12px Specimen, nowrap pills", () => {
    const table = between('<table class="arena-table" id="arenaTable"', "</table>");
    expect([...table.matchAll(/<col style="width: (\d+)%">/g)].map((m) => Number(m[1]))).toEqual([27, 16, 10, 26, 11, 10]);
    const css = v26Css();
    expect(css).toMatch(/body \.arena-table td\.spec \{ font-size: 12px; overflow-wrap: break-word; word-break: keep-all;/);
    expect(css).toMatch(/body \.arena-table td \.arena-badge \{[^}]*white-space: nowrap;/);
    expect(css).toMatch(/body \.arena-table \.arena-badge\.live \{ white-space: nowrap;/);
  });

  it("shows one `running` pill per active Arena row, in Parity only, with a muted dash in the other five columns", () => {
    const doc = new FakeDocument();
    const make = (tag: string, id: string): FakeElement => Object.assign(doc.element(tag, id), { focus: () => undefined });
    for (const [tag, id] of [["button", "arenaBtn"], ["button", "arenaClose"], ["button", "arenaRun"], ["button", "arenaStop"], ["button", "arenaJson"], ["button", "arenaCsv"], ["div", "arenaScrim"], ["aside", "arenaDrawer"], ["span", "arenaStatus"], ["tbody", "arenaRows"], ["section", "waveStrip"], ["div", "waveCards"], ["span", "waveSummary"]] as const) make(tag, id);
    for (const id of ["arenaScrim", "arenaDrawer", "waveStrip", "arenaStop"]) (doc.getElementById(id) as FakeElement).hidden = true;
    const start = html.indexOf("/* V22: Migration Wave Plan strip");
    const presets = ["legacyFrankensteinEngine", "stringHash32", "legacyReadConfigCb", "legacyPromiseChain", "legacyLeakyMutator", "legacyBufferPacket"].map((name) => ({ name, code: "var a = 1;", schema: '{"n":"integer"}' }));
    const win: Record<string, unknown> = { LazarusPresets: presets };
    runInlineScript(region("lz-v28"), { document: doc, window: win });
    runInlineScript(html.slice(start, html.indexOf("</script>", start)), { document: doc, window: win, fetch: () => new Promise(() => undefined), AbortController, Blob, URL });
    (doc.getElementById("arenaRun") as FakeElement).click();
    const rows = (doc.getElementById("arenaRows") as FakeElement).children;
    expect(rows[0]?.dataset["state"]).toBe("running");
    const cells = rows[0]?.children.slice(1) ?? [];
    expect(cells.map((c) => c.children[0]?.className)).toEqual(["arena-badge run", "arena-dash", "arena-dash", "arena-dash", "arena-dash"]);
    expect(cells.map((c) => c.textContent)).toEqual(["running", "\u2014", "\u2014", "\u2014", "\u2014"]);
    expect(rows.filter((r) => r.dataset["state"] === "running")).toHaveLength(1);
    expect(rows[1]?.children.slice(1).map((c) => c.textContent)).toEqual(["queued", "queued", "queued", "queued", "queued"]);
  });

  it("joins the Branches Proven chip to the deck's row, gives the action row one control height, and docks the tour bottom-right", () => {
    const css = v26Css();
    expect(css).toMatch(/body \.deck-wide > \.cov-chip-row, body \.deck-wide > \.redos-row \{ flex: 0 1 auto; margin: 0; \}/);
    expect(css).toMatch(/body \.out-actions > \* \{[^}]*min-height: 28px;/);
    expect(css).toMatch(/body \.tour-hud \{ left: auto; right: 20px; bottom: 18px; transform: none; max-width: 440px;/);
    expect(css).toMatch(/body \.tour-hud\.docked \{ right: 20px; bottom: 18px; \}/);
    expect(html).toContain('<div class="cov-chip-row" id="covChipRow" hidden><span class="cov-chip" id="covChip" role="status" tabindex="0"></span></div>');
  });

  it("adds the polish layer: tab glow, specular hairline, dark scrollbars and animated Tab 2 edges with their arrowhead markers, all motion reducible", () => {
    const css = v26Css();
    expect(css).toMatch(/body \.studio-tab\[aria-selected="true"\] \{ box-shadow:/);
    expect(css).toMatch(/inset 0 1px 0 rgba\(226, 232, 240, 0\.08\)/);
    expect(css).toContain("scrollbar-color: #334155 #0b1120;");
    expect(css).toContain("*::-webkit-scrollbar-thumb");
    expect(css).toMatch(/#graphSvg \.edge\.stitched \{ stroke-dasharray: 8 6; animation: v26EdgeFlow /);
    expect(css).toMatch(/#graphSvg \.edge\.cycle, #graphSvg \.edge\.cycle\.stitched \{ stroke: #f59e0b;[^}]*animation: v26EdgeFlowCycle /);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ #graphSvg \.edge\.stitched, #graphSvg \.edge\.cycle, #graphSvg \.edge\.cycle\.stitched \{ animation: none; \} \}/);
    for (const id of ["lzArrow", "lzArrowOk", "lzArrowCycle"]) expect(html).toContain(`id: "${id}"`);
    expect(html).toContain('"marker-end": cycle ? "url(#lzArrowCycle)" : "url(#lzArrow)"');
  });

  it("adds no tab, no external URL, no network call and no dependency, keeps lz-v20 free of fetch( and ids unique", () => {
    expect([...html.matchAll(/role="tab"/g)]).toHaveLength(3);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(region("lz-v26")).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|EventSource/);
    expect(region("lz-v20")).not.toContain("fetch(");
    expect(v26Css()).not.toMatch(/https?:\/\/|url\((?!#)|@import|<image|<img|\.woff|\.ttf|@font-face/i);
    const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
    expect(html.indexOf("/* lz-v26:start */")).toBeGreaterThan(html.indexOf("/* lz-v25:end */"));
    expect(html.indexOf("/* lz-v26:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
    expect(html.indexOf("/* ---- V26:")).toBeGreaterThan(html.indexOf("/* ---- V25:"));
    expect(html.indexOf("/* ---- V26:")).toBeLessThan(html.indexOf("/* ---- Red-Team Lab"));
  });

  it("keeps Tab 3 Red-Team byte-identical (the three SHA-256 locks), adds nothing in it, and shows the live spec count (37 or more)", () => {
    expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    const tab3 = between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"');
    expect(sha(tab3)).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(tab3).not.toMatch(/v26|LazarusV26|specBox/i);
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs")) ?? "";
    expect(sha(script)).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(script).not.toMatch(/v26|LazarusV26/i);
    expect(between("/* ---- Red-Team Lab", "\n/* ----")).not.toMatch(/v26/i);
    expect(SPEC_COUNT).toBeGreaterThanOrEqual(37);
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_BADGE).toContain("Kiro Specs");
    expect(html).toMatch(/<span class="proof-badge" id="badgeTests">\d+ Verified Tests<\/span>/);
  });
});