// V23 product polish: the static page (toolbar, header, bundle row, tour, switcher, gate), and the switcher script on a minimal DOM.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FakeDocument, FakeElement, runInlineScript } from "./fake-dom.js";
import { SPEC_BADGE } from "./spec-count.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "../../..");
const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const between = (a: string, b: string): string => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + a.length));
const scriptWith = (marker: string): string => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((s) => s.includes(marker)) ?? "";
const region = (name: string): string => {
  const start = html.indexOf(`/* ${name}:start */`);
  return html.slice(start, html.indexOf(`/* ${name}:end */`, start));
};

describe("V23 static page", () => {
  it("adds no tab and no dependency, and keeps Tab 3 byte-identical (the three SHA-256 invariants)", () => {
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(sha(between("/* ---- Red-Team Lab", "\n/* ----"))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(between('<div class="studio-pane" id="pane-redteam"', '<div class="dna-scrim"'))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(sha(scriptWith("Red-Team the Sandbox: one-click containment proofs"))).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "acorn", "astring", "typescript", "zod"]);
    expect(html).toContain(SPEC_BADGE.replace(/\r/g, ""));
    expect(html).toMatch(/id="badgeTests">\d+ Verified Tests</);
  });

  it("puts the V23 CSS in its own section, outside the Red-Team block, and caps the preset selector at 420 px", () => {
    const redTeamCss = between("/* ---- Red-Team Lab", "\n/* ----");
    const v23 = html.indexOf("/* ---- V23:");
    expect(v23).toBeGreaterThan(html.indexOf("/* ---- Red-Team Lab"));
    expect(redTeamCss).not.toContain("V23");
    expect(redTeamCss).not.toContain("#presetSelect");
    const css = html.slice(v23, html.indexOf("</style>", v23));
    expect(css).toContain("#presetSelect { max-width: 420px; }");
    expect(css).toContain("@media (max-width: 1440px) { .proof-badge.hdr-static { display: none; } }");
    expect(css).toContain(".gate-yaml pre { max-height: 240px; overflow: auto;");
    expect(css).toContain(".more-menu .more-menu-items { position: absolute;");
  });

  it("hides only the two static header badges at 1440 px, never the tests and specs badges", () => {
    const header = html.slice(html.indexOf('<div class="proof-badges"'), html.indexOf("</div>", html.indexOf('<div class="proof-badges"')));
    expect([...header.matchAll(/<span class="([^"]*)"[^>]*>([^<]*)<\/span>/g)].map((m) => [m[1]?.includes("hdr-static"), m[2]])).toEqual([
      [false, expect.stringMatching(/^\d+ Verified Tests$/)],
      [false, expect.stringMatching(/^\d+ Kiro Specs$/)],
      [true, "Exact Object.is"],
      [true, "tsc --strict"],
    ]);
    expect(header).toContain('id="badgeTests"');
    expect(header).toContain('id="badgeSpecs"');
    expect(html.match(/hdr-static/g)?.length).toBe(3); // the two spans and the CSS rule
  });

  it("puts Module Identifier right beside #modName, drops the duplicate npm chip row, and fixes the SARIF subtitle", () => {
    expect(html).toContain('<label for="modName">Module Identifier</label>\n  <input id="modName" value="legacy-int-halve" />');
    expect(html.match(/Module Identifier/g)).toHaveLength(1);
    expect(html).not.toContain("npmChips");
    expect(html).toContain("The Legacy Risk Audit (LAZ001\u2013LAZ013), ready for GitHub Code Scanning");
    expect(html).not.toContain("LAZ001 to LAZ007");
    // RUN PROBE is untouched.
    expect(html).toContain('<button id="probeBtn" type="button" class="primary">RUN PROBE</button>');
  });

  it("moves Copy Lab Link out of the toolbar into the More menu, with its markup and id unchanged", () => {
    const toolbar = html.slice(html.indexOf('<div class="controls">'), html.indexOf('id="linkNote"'));
    expect(toolbar).not.toContain("copyLinkBtn");
    expect(html.match(/id="copyLinkBtn"/g)).toHaveLength(1);
    expect(html).toContain('<button id="copyLinkBtn" type="button" class="link-btn" title="Copy a link that opens this exact specimen (code + name in the URL hash, max 4 KB)">COPY LAB LINK</button>');
  });

  it("renames the tour trigger, runs five steps and calls no fetch inside the tour", () => {
    expect(html).toContain('id="tourBtn">&#9654; Flagship Tour</button>');
    expect(html).not.toMatch(/\d+s Guided/);
    const tour = scriptWith("// ---- Guided Judge Tour: real live API calls only ----");
    expect(tour).toContain("const STEPS = 5;");
    expect(tour).not.toContain("fetch(");
    for (const step of ["1", "2", "3", "4", "5"]) expect(tour).toContain(`narrate(${step},`);
    expect(tour.match(/if \(!dock\.dismissed\(\)\) dock\.resume\(\);/g)).toHaveLength(1);
    expect(tour).toContain("lzMakeDock");
  });

  it("ships the output-target radiogroup above #modernOut with a sibling #targetOut, and leaves .out-actions as it was", () => {
    const group = '<div class="target-switch" id="targetSwitch" role="radiogroup" aria-label="Output target">';
    expect(html).toContain(group);
    expect(html.indexOf(group)).toBeLessThan(html.indexOf('<pre id="modernOut">'));
    expect(html).toContain('<pre id="modernOut">// Modernized code will appear here after parity verification</pre>\n            <pre id="targetOut" hidden></pre>');
    const labels = [...html.slice(html.indexOf(group), html.indexOf('<pre id="modernOut">')).matchAll(/role="radio" aria-checked="(true|false)" tabindex="(-?\d)" data-target="(\w+)">([^<]+)</g)].map((m) => [m[1], m[2], m[3], m[4]]);
    expect(labels).toEqual([["true", "0", "ts", "Strict TS"], ["false", "-1", "mjs", "Typed JSDoc .mjs"], ["false", "-1", "cts", "CJS-Compat .cts"]]);
    const actions = html.slice(html.indexOf('<div class="out-actions">'), html.indexOf("</div>", html.indexOf('<div class="out-actions">')));
    expect(actions).toContain('<span class="types-badge" id="typesBadge" role="status" hidden></span>');
    expect(actions).not.toMatch(/targetSwitch|targetOut|radio/);
    // The switcher never writes #modernOut's text: it only toggles `hidden`.
    const code = region("lz-v23");
    expect(code).not.toMatch(/modernOut\.textContent\s*=[^=]/);
    expect(code).not.toMatch(/modernOut\.innerHTML/);
    expect(code).not.toMatch(/\.innerHTML\s*=/);
  });

  it("ships the CI gate copy box after #ciLog inside the SARIF drawer, collapsed, with lz-v20 free of fetch(", () => {
    const drawer = html.slice(html.indexOf('<aside class="dna-drawer" id="sarifDrawer"'), html.indexOf('<div class="dna-scrim" id="prScrim"'));
    expect(drawer.indexOf('id="ciLog"')).toBeLessThan(drawer.indexOf('id="gateCopyBtn"'));
    expect(drawer).toContain('<button type="button" class="hdr-btn" id="gateCopyBtn" disabled>Copy Gate Workflow</button>');
    expect(drawer).toContain('<details class="gate-yaml"><summary>Show .github/workflows/lazarus-gate.yml</summary><pre id="gateYaml"></pre></details>');
    expect(drawer).not.toMatch(/<details class="gate-yaml" open/);
    expect(region("lz-v20")).not.toContain("fetch(");
  });

  it("replaces the native alert with an inline message and makes startRun await the pending paste scan", () => {
    expect(html).not.toMatch(/\balert\(/);
    expect(html).toContain('<div class="inline-msg" id="schemaMsg" role="alert" hidden></div>');
    const run = html.slice(html.indexOf("async function startRun() {"), html.indexOf("const run = runControl.begin();"));
    expect(run.indexOf("await window.LazarusPaste.settle()")).toBeGreaterThan(0);
    expect(run.indexOf("await window.LazarusPaste.settle()")).toBeLessThan(run.indexOf("JSON.parse(schemaJson.value)"));
    expect(run).toContain('"Invalid JSON in Input Fuzz Schema: "');
  });

  it("gives the Benchmark Arena a Stop button and one AbortController per suite, aborted on Stop and on close", () => {
    expect(html).toContain('<button type="button" class="hdr-btn" id="arenaStop" hidden');
    const arena = html.slice(html.indexOf("// ---- Benchmark Arena drawer ----"));
    expect(arena).toContain("ctl = new AbortController();");
    expect(arena).toContain("signal: signal");
    expect(arena).toContain("function close(restore) { stopSuite();");
    expect(arena).toContain('stopBtn.addEventListener("click", stopSuite)');
  });

  it("lets the tour cancel the gauntlet cleanly", () => {
    expect(html).toContain("window.LazarusGauntlet = { run: runGauntlet, abort: abortGauntlet };");
    expect(html).toContain('abortInFlight("cancelled with the tour");');
  });
});

describe("V23 output-target switcher (the shipped script on a minimal DOM)", () => {
  interface Call { url: string; body: Record<string, unknown> }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const MODERN = "(function avg(a, b) {\n  return (a + b) / 2;\n})(a, b);";
  function mount(respond: (call: Call) => { status?: number; body: unknown }, options: { modern?: string } = {}) {
    const doc = new FakeDocument();
    const group = doc.element("div", "targetSwitch");
    const radios = ["ts", "mjs", "cts"].map((target) => {
      const r = new FakeElement("button");
      r.dataset["target"] = target;
      r.setAttribute("role", "radio");
      r.setAttribute("aria-checked", target === "ts" ? "true" : "false");
      group.append(r);
      return r;
    });
    const targetOut = doc.element("pre", "targetOut");
    targetOut.hidden = true;
    const note = doc.element("span", "targetNote");
    note.hidden = true;
    const modernOut = doc.element("pre", "modernOut");
    modernOut.textContent = options.modern ?? MODERN;
    doc.element("textarea", "legacyCode").value = "function avg(a, b) { return (a + b) / 2; }";
    doc.element("input", "modName").value = "avg";
    doc.element("input", "schemaJson").value = '{"a":"number","b":"number"}';
    const calls: Call[] = [];
    const win: Record<string, unknown> = { lastFuzzRuns: 100 };
    const fetchImpl = (url: string, init: { body?: string; signal?: AbortSignal }): Promise<unknown> => {
      const call = { url, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> };
      calls.push(call);
      const r = respond(call);
      return Promise.resolve({ ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: () => Promise.resolve(r.body) });
    };
    runInlineScript(region("lz-v23"), { document: doc, window: win, fetch: fetchImpl, AbortController });
    return { doc, group, radios, targetOut, note, modernOut, calls, win, api: win["LazarusTargets"] as { select(t: string): void; current(): string } };
  }
  const OK_MJS = { target: "mjs", file: "resurrected.jsdoc.mjs", code: "// @ts-check\nexport function avg(a, b) { return (a + b) / 2; }\n", typecheck: { passed: true, errorCount: 0 }, astEquivalence: { equivalent: true, compared: 1 }, verified: true, cached: false };

  it("starts on Strict TS, with #modernOut visible and #targetOut hidden", () => {
    const t = mount(() => ({ body: {} }));
    expect([t.api.current(), t.win["lazarusOutputTarget"], t.modernOut.hidden, t.targetOut.hidden]).toEqual(["ts", "ts", false, true]);
    expect(t.radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  });

  it("emits the .mjs target through /api/emit-target, shows it in #targetOut, and never touches #modernOut's text", async () => {
    const t = mount(() => ({ body: OK_MJS }));
    t.radios[1]?.click();
    await flush();
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.url).toBe("/api/emit-target");
    expect(t.calls[0]?.body).toMatchObject({ target: "mjs", modernCode: MODERN, name: "avg", schema: { a: "number", b: "number" }, legacyCode: "function avg(a, b) { return (a + b) / 2; }" });
    expect(t.targetOut.textContent).toBe(OK_MJS.code);
    expect([t.targetOut.hidden, t.modernOut.hidden]).toEqual([false, true]);
    expect(t.modernOut.textContent).toBe(MODERN);
    expect(t.win["lazarusOutputTarget"]).toBe("mjs");
    expect(t.radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(t.note.textContent).toBe("Typed JSDoc ES2022 (.mjs) \u00b7 tsc --strict --checkJs: 0 errors \u00b7 runtime AST identical to the resurrected code (Acorn + Astring)");
    expect(t.note.className).toBe("target-note");
    t.radios[0]?.click();
    expect([t.modernOut.hidden, t.targetOut.hidden, t.win["lazarusOutputTarget"]]).toEqual([false, true, "ts"]);
    expect(t.modernOut.textContent).toBe(MODERN);
  });

  it("flags a failed check or a different runtime AST in the note", async () => {
    const t = mount(() => ({ body: { ...OK_MJS, typecheck: { passed: false, errorCount: 2 }, astEquivalence: { equivalent: false, compared: 0, reason: "avg: body differs" }, verified: false } }));
    t.radios[1]?.click();
    await flush();
    expect(t.note.textContent).toContain("tsc --strict --checkJs: 2 errors");
    expect(t.note.textContent).toContain("runtime AST differs: avg: body differs");
    expect(t.note.className).toBe("target-note bad");
  });

  it("emits .cts without an AST claim, says busy on 429 and asks for a run first when there is no result", async () => {
    const cts = mount(() => ({ body: { target: "cts", code: "function avg() {}\nexport = avg;\n", typecheck: { passed: true, errorCount: 0 }, verified: true, cached: true } }));
    cts.radios[2]?.click();
    await flush();
    expect(cts.calls[0]?.body["target"]).toBe("cts");
    expect(cts.note.textContent).toBe("CJS-Compat TS (.cts) \u00b7 tsc --strict (NodeNext): 0 errors \u00b7 cached");
    const busy = mount(() => ({ status: 429, body: { error: "busy", code: "BUSY" } }));
    busy.radios[1]?.click();
    await flush();
    expect(busy.targetOut.textContent).toContain("Another target is being emitted");
    expect(busy.note.className).toBe("target-note bad");
    const empty = mount(() => ({ body: OK_MJS }), { modern: "// Modernized code will appear here after parity verification" });
    empty.radios[1]?.click();
    await flush();
    expect(empty.calls).toEqual([]);
    expect(empty.targetOut.textContent).toContain("Run RESURRECT SPECIMEN first");
  });

  it("moves with the arrow keys like a radiogroup, and re-emits after a new resurrection", async () => {
    const t = mount(() => ({ body: OK_MJS }));
    const key = (name: string): void => { t.group.dispatchEvent({ type: "keydown", key: name } as never); };
    key("ArrowRight");
    await flush();
    expect(t.api.current()).toBe("mjs");
    key("ArrowRight");
    await flush();
    expect(t.api.current()).toBe("cts");
    key("ArrowRight");
    await flush();
    expect(t.api.current()).toBe("ts");
    key("ArrowLeft");
    await flush();
    expect(t.api.current()).toBe("cts");
    const before = t.calls.length;
    t.doc.dispatchEvent({ type: "lazarus:result" });
    await flush();
    expect(t.calls.length).toBe(before + 1);
    t.api.select("ts");
    t.doc.dispatchEvent({ type: "lazarus:result" });
    await flush();
    expect(t.calls.length).toBe(before + 1);
  });
});
