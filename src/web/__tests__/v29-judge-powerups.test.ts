import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import * as vm from "node:vm";
import { describe, expect, it } from "vitest";
import { renderGateWorkflow } from "../../exporter/bundle.js";
import { runInlineScript } from "./fake-dom.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";

// Judge Power-Ups (recorded in the v29-first-impression-polish spec): LLM trap bar, PR review, CI gate builder, Kiro inspector.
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

interface TrapSide { code: string; text: string; pass: boolean; verdict: string; ms: number | null }
interface TrapResult {
  id: string; label: string; tag: string; input: string; code: string; schema: string; bug: string; note: string;
  legacy: { text: string }; naive: TrapSide; lazarus: TrapSide;
}
interface KiroItem {
  kind: "agent" | "hook"; id: string; label: string; name?: string; file: string; role?: string; tools?: string[]; trigger: string;
  matcher?: string; action?: string; enforcement: string; blocking: string; specs: string[];
}
interface Core {
  REDOS_LEN: number;
  runTrap: (id: string) => TrapResult | null;
  trapList: () => Array<{ id: string; label: string; code: string; schema: string }>;
  clampFiles: (v: unknown) => number;
  roi: (files: unknown, failOn?: string) => { files: number; failOn: string; hours: number; bugs: number; seconds: number; runtime: string };
  gateYaml: (failOn?: string) => string;
  yamlTokens: (line: string) => Array<[string, string]>;
  prReview: (r: unknown, ctx?: { name?: string; sarifDebt?: string }) => string | null;
  KIRO_ITEMS: KiroItem[];
  kiroItem: (id: string) => KiroItem | null;
}
const core = (): Core => runInlineScript(`${region("lz-power-core")}\nlzMakePowerCore();`, { performance }) as Core;
const TRAP_IDS = ["signed-zero", "bitor-trunc", "proto-pollution", "redos"];

describe("Judge Power-Ups constraints on the page", () => {
  it("keeps 40 specs, 3 tabs, the bundle count and no new URL, fetch or Spec 41", () => {
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_COUNT).toBe(43);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    expect(region("lz-v20")).not.toContain("fetch(");
    expect(region("lz-v29-power")).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|https?:\/\/|import\(|new Worker|eval\(/);
    expect(html).toContain("Files in the bundle (");
    expect(html).toContain('<pre id="modernOut">// Modernized code will appear here after parity verification</pre>');
    const hrefs = Array.from(html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)).map((m) => m[1]);
    for (const h of hrefs) expect(["https://github.com/anjarkar25-max/lazarus-kiro-crew", "https://lazarus-kiro-crew.onrender.com"]).toContain(h);
    expect(fs.readdirSync(nodePath.join(root, ".kiro", "specs")).some((d) => /^v29-(judge|power)/.test(d))).toBe(false);
    expect(fs.readFileSync(nodePath.join(root, ".kiro", "specs", "v29-first-impression-polish", "tasks.md"), "utf8")).toContain("Judge Power-Ups");
  });

  it("keeps the three Tab 3 locks byte-identical, no new redteam line, and CSS in its own section", () => {
    const c = html.indexOf("/* ---- Red-Team Lab");
    const a = html.indexOf('<div class="studio-pane" id="pane-redteam"');
    const tab3 = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map((m) => m[1] ?? "").find((x) => x.includes("Red-Team the Sandbox: one-click containment proofs"));
    expect(sha(html.slice(c, html.indexOf("\n/* ----", c + 5)))).toBe("e294212e10b8b7a7bff5c10b9f0b09868be7413a98da83c3a1ad5f665433553f");
    expect(sha(html.slice(a, html.indexOf('<div class="dna-scrim"', a)))).toBe("31457f48198687cc71b80f53a110ac4a47aa1302edea87b783cf3f19a021fee1");
    expect(sha(tab3 ?? "")).toBe("3d9381eebc0c47c143dfe25746d5510ef519f9fda66fe0243e4bc6f36be7e633");
    expect(html.split("\n").filter((l) => /redteam/i.test(l)).length).toBe(10);
    const own = html.indexOf("/* ---- V29 Judge Power-Ups ---- */");
    expect(own).toBeGreaterThan(html.indexOf("/* ---- V29 Impact Polish ---- */"));
    expect(own).toBeLessThan(c);
    const tab3Markup = html.slice(a, html.indexOf('<div class="dna-scrim"', a));
    expect(tab3Markup).not.toMatch(/llmTrap|copyPrReview|ciGate|kiroInspector|v29p-/);
  });

  it("adds no dependency and keeps the header on one row", () => {
    const pkg = JSON.parse(fs.readFileSync(nodePath.join(root, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    const head = JSON.parse(execFileSync("git", ["show", "HEAD:package.json"], { cwd: root, encoding: "utf8" })) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies ?? {}).toEqual(head.dependencies ?? {});
    const css = between("/* ---- V29 Judge Power-Ups ---- */", "/* ---- Red-Team Lab");
    expect(css).not.toMatch(/@import|url\(|@font-face|header|\.hdr/);
  });
});

describe("#llmTrapBar and #llmTrapResult", () => {
  it("renders four pills in order inside Tab 1, with a hidden result strip", () => {
    const bar = between('<div id="llmTrapBar"', '<div id="llmTrapResult"');
    const ids = Array.from(bar.matchAll(/data-trap="([^"]+)"/g)).map((m) => m[1]);
    expect(ids).toEqual(TRAP_IDS);
    for (const label of ["-0 Signed Zero", "| 0 32-Bit Truncation", "__proto__ Pollution", "ReDoS Backtrack"]) expect(bar).toContain(`>${label}</button>`);
    expect(html).toContain('<div id="llmTrapResult" role="region" aria-live="polite"');
    expect(html.indexOf('id="llmTrapBar"')).toBeGreaterThan(html.indexOf('id="judgeLaunchpad"'));
    expect(html.indexOf('id="llmTrapBar"')).toBeLessThan(html.indexOf('id="pane-graph"'));
    expect(plain(core().trapList().map((t) => t.id))).toEqual(TRAP_IDS);
    expect(region("lz-v29-power")).toContain("llmTrapLoad");
    expect(region("lz-v29-power")).toContain("Naive LLM Rewrite");
    expect(region("lz-v29-power")).toContain("Lazarus Deterministic Proof");
  });

  it("-0 Signed Zero: the naive rewrite fails Object.is, Lazarus passes", () => {
    const r = plain(core().runTrap("signed-zero")) as TrapResult;
    expect(r.legacy.text).toBe("-0");
    expect(r.naive).toMatchObject({ text: "0", pass: false, verdict: "Object.is(-0, 0) === false" });
    expect(r.lazarus).toMatchObject({ text: "-0", pass: true, verdict: "Object.is(-0, -0) === true" });
  });

  it("| 0 32-Bit Truncation: 3000000000 | 0 wraps to -1294967296", () => {
    const r = plain(core().runTrap("bitor-trunc")) as TrapResult;
    expect(r.legacy.text).toBe("-1294967296");
    expect(r.naive).toMatchObject({ text: "3000000000", pass: false, verdict: "Object.is(-1294967296, 3000000000) === false" });
    expect(r.lazarus).toMatchObject({ text: "-1294967296", pass: true });
  });

  it("__proto__ Pollution: Object.assign hijacks the prototype, the guarded copy does not", () => {
    const r = plain(core().runTrap("proto-pollution")) as TrapResult;
    expect(r.legacy.text).toContain("out.polluted = true");
    expect(r.naive.pass).toBe(false);
    expect(r.naive.text).toContain("out.polluted = true");
    expect(r.naive.text).toContain("=== Object.prototype: false");
    expect(r.lazarus.pass).toBe(true);
    expect(r.lazarus.text).toContain("out.polluted = undefined");
    expect(r.lazarus.text).toContain("=== Object.prototype: true");
    expect(r.lazarus.verdict).toBe("own prototype intact: true");
  });

  it("ReDoS Backtrack: ^(a+)+$ is flagged, ^a+$ gives the same boolean in linear form, and the input stays small", () => {
    const c = core();
    expect(c.REDOS_LEN).toBe(22);
    const r = plain(c.runTrap("redos")) as TrapResult;
    expect(r.naive.pass).toBe(false);
    expect(r.naive.verdict).toMatch(/^Object\.is\(false, false\) === true · nested quantifier$/);
    expect(r.lazarus.pass).toBe(true);
    expect(r.lazarus.verdict).toMatch(/^Object\.is\(false, false\) === true · linear form$/);
    expect(r.naive.text).toMatch(/^false in \d+\.\d ms$/);
    expect(r.lazarus.text).toMatch(/^false in \d+\.\d ms$/);
    expect(typeof r.naive.ms).toBe("number");
    expect(r.lazarus.ms as number).toBeLessThan(50);
    expect(c.runTrap("nope")).toBeNull();
  });

  it("every Load Specimen source runs to the legacy output the trap reports", () => {
    const c = core();
    const run = (id: string, vars: Record<string, unknown>): unknown => {
      const t = plain(c.trapList()).find((y) => y.id === id);
      if (!t) throw new Error(`missing trap ${id}`);
      expect(() => JSON.parse(t.schema)).not.toThrow();
      return vm.runInNewContext(t.code, vars, { timeout: 5000 });
    };
    expect(Object.is(run("signed-zero", { n: 0 }), -0)).toBe(true);
    expect(run("bitor-trunc", { n: 3000000000 })).toBe(-1294967296);
    expect((run("proto-pollution", { raw: '{"__proto__":{"polluted":true}}', JSON }) as { polluted?: boolean }).polluted).toBe(true);
    expect(run("redos", { s: "aaaaaaaaaaaaaaaaaaaaaa!" })).toBe(false);
  });
});

describe("#copyPrReviewBtn", () => {
  const result = {
    success: true,
    fuzzReport: { totalRuns: 1000 },
    certificate: {
      sha256: "f".repeat(64), debtScore: 31, debtGrade: "moderate", provenance: { label: "pasted specimen" },
      parity: { runs: 1000, attempts: 2 }, typecheck: { errorCount: 0, filesChecked: 1, tsVersion: "5.9.3" },
      signature: { keyId: "lz-key-1", signatureB64: "A".repeat(40), payload: { legacySha256: "a".repeat(64), resurrectedSha256: "b".repeat(64) } },
    },
  };

  it("sits in the Tab 1 bundle action row after the four primary actions and the More menu", () => {
    const row = between('<div class="bundle-actions"', '<div class="badge-preview"');
    expect(row).toContain('<button id="copyPrReviewBtn" type="button"');
    expect(row.indexOf('id="copyPrReviewBtn"')).toBeGreaterThan(row.indexOf("</details>"));
    expect(row.indexOf("</details>")).toBeGreaterThan(row.indexOf('id="copyProofLinkBtn"'));
    expect(html.match(/id="copyPrReviewBtn"/g)?.length).toBe(1);
    expect(region("lz-v29-power")).toContain("GitHub PR review copied");
    expect(region("lz-v29-power")).toContain("lazarus:result");
  });

  it("builds a Markdown audit: module, Object.is parity, tsc --strict, debt score and digests", () => {
    const md = core().prReview(result, { name: "ledger.js" }) as string;
    expect(md).toContain("### Lazarus Audit Review: `ledger.js`");
    expect(md).toContain("| Object.is parity | PASS, 1000 exact Object.is fuzz runs (2 attempts) |");
    expect(md).toContain("| tsc --strict | PASS, 0 errors (TypeScript 5.9.3) |");
    expect(md).toContain("| SARIF debt score | 31/100 legacy debt, moderate (certificate; run the SARIF audit for the full score) |");
    expect(md).toContain(`| Legacy SHA-256 | \`${"a".repeat(64)}\` |`);
    expect(md).toContain(`| Resurrected SHA-256 | \`${"b".repeat(64)}\` |`);
    expect(md).toContain(`| Ed25519 signature | \`lz-key-1\` \`${"A".repeat(32)}...\` |`);
    expect(md.endsWith("\n")).toBe(true);
  });

  it("prefers the SARIF debt score, escapes the name, and returns null without a certificate", () => {
    const c = core();
    expect(c.prReview(result, { name: "a|b`c", sarifDebt: "72/100, Grade B" })).toContain("| SARIF debt score | 72/100, Grade B (SARIF audit) |");
    expect(c.prReview(result, { name: "a|b`c" })).toContain("`a b c`");
    expect(c.prReview({ success: false }, {})).toBeNull();
    expect(c.prReview(null)).toBeNull();
    const failed = c.prReview({ ...result, success: false, certificate: { ...result.certificate, typecheck: { errorCount: 2 } } }, {}) as string;
    expect(failed).toContain("| Object.is parity | FAIL,");
    expect(failed).toContain("| tsc --strict | FAIL, 2 errors |");
  });
});

describe("#ciGateBuilder", () => {
  it("renders below the Legacy Debt Scorecard and above the CI gate simulation and the findings list", () => {
    const drawer = between('<aside class="dna-drawer" id="sarifDrawer"', '<div class="dna-scrim" id="prScrim"');
    const at = (needle: string): number => drawer.indexOf(needle);
    const order = ['id="sarifSummary"', 'id="debtTitle">Legacy Debt Scorecard', 'id="ciGateBuilder"', 'id="ciToggle"', 'id="sarifChips"', 'id="sarifList"'].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("lives in the SARIF drawer with a 25 to 500 slider (default 120) and a high / medium toggle", () => {
    const drawer = between('<aside class="dna-drawer" id="sarifDrawer"', '<div class="dna-scrim" id="prScrim"');
    expect(drawer).toContain('id="ciGateBuilder"');
    expect(drawer).toContain('<input type="range" id="ciFileCount" min="25" max="500" step="5" value="120">');
    expect(Array.from(drawer.matchAll(/data-sev="([^"]+)"/g)).map((m) => m[1])).toEqual(["high", "medium"]);
    expect(drawer).toContain('id="ciHours"');
    expect(drawer).toContain('id="ciBugs"');
    expect(drawer).toContain('id="ciRuntime"');
    expect(drawer).toContain('id="ciGateYaml"');
    expect(drawer).toContain('id="ciGateCopy"');
    expect(drawer).not.toMatch(/data-sev="critical"/);
  });

  it("computes a deterministic, clamped ROI readout", () => {
    const c = core();
    expect(plain(c.roi(120, "high"))).toEqual({ files: 120, failOn: "high", hours: 54, bugs: 22, seconds: 60, runtime: "1 min 0 s" });
    expect(plain(c.roi(25, "high"))).toMatchObject({ hours: 11, bugs: 5, seconds: 27, runtime: "27 s" });
    expect(plain(c.roi(500, "high"))).toMatchObject({ hours: 225, bugs: 90, seconds: 193, runtime: "3 min 13 s" });
    expect(c.roi(500, "medium").bugs).toBeGreaterThan(c.roi(500, "high").bugs);
    expect(c.roi(120, "medium")).toEqual(c.roi(120, "medium"));
    expect([c.clampFiles(0), c.clampFiles(9999), c.clampFiles("abc"), c.clampFiles(77.4)]).toEqual([25, 500, 120, 77]);
    expect(c.roi(120, "critical").failOn).toBe("high");
  });

  it("generates the server's lazarus-gate.yml for high, and the same file with --fail-on medium", () => {
    const c = core();
    expect(c.gateYaml("high")).toBe(renderGateWorkflow());
    const medium = c.gateYaml("medium");
    expect(medium).toContain("--fail-on medium\n");
    expect(medium).not.toContain("--fail-on high");
    expect(medium.split("\n").length).toBe(renderGateWorkflow().split("\n").length);
    const diff = medium.split("\n").filter((l, i) => l !== renderGateWorkflow().split("\n")[i]);
    expect(diff.length).toBe(2);
    expect(c.gateYaml("critical")).toBe(c.gateYaml("high"));
  });

  it("highlights YAML without losing a character", () => {
    const c = core();
    for (const sev of ["high", "medium"]) {
      for (const line of c.gateYaml(sev).split("\n")) expect(plain(c.yamlTokens(line)).map((t) => t[1]).join("")).toBe(line);
    }
    const classes = (line: string): string[] => plain(c.yamlTokens(line)).map((t) => t[0]);
    expect(classes("# note")).toEqual(["c"]);
    expect(classes("name: Lazarus Gate")).toEqual(["k", "p", "v"]);
    const flag = plain(c.yamlTokens('          npm run audit -- "$GITHUB_WORKSPACE/app" --sarif --out "x" --fail-on medium'));
    expect(flag.filter((t) => t[0] === "t")).toEqual([["t", "medium"]]);
    expect(flag.filter((t) => t[0] === "f").map((t) => t[1])).toEqual(["--sarif", "--out", "--fail-on"]);
    expect(flag.filter((t) => t[0] === "s").length).toBe(2);
  });

  it("copies with a toast and renders through textContent only", () => {
    const script = region("lz-v29-power");
    expect(script).toContain('toast(ok ? "lazarus-gate.yml copied"');
    expect(script).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
  });
});

describe("#kiroInspector", () => {
  const read = (rel: string): Record<string, unknown> => JSON.parse(fs.readFileSync(nodePath.join(root, rel), "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
  interface HookFile { hooks: Array<{ name: string; trigger: string; matcher: string; action: { type: string; command?: string }; timeout?: number }> }

  it("sits in the Kiro DNA drawer with four agent and four hook pills that match the data", () => {
    const drawer = between('<aside class="dna-drawer" id="dnaDrawer"', "</aside>");
    expect(drawer).toContain('id="kiroInspector"');
    expect(drawer).toContain('id="kiroInspectorCard"');
    const ids = Array.from(between('<section id="kiroInspector"', "</section>").matchAll(/data-kiro="([^"]+)"/g)).map((m) => m[1]);
    const items = plain(core().KIRO_ITEMS);
    expect(ids).toEqual(items.map((i) => i.id));
    expect(items.filter((i) => i.kind === "agent").map((i) => i.label)).toEqual(["Archaeologist", "Architect", "Exorcist", "Necromancer"]);
    expect(items.filter((i) => i.kind === "hook").length).toBe(4);
    for (const label of ["Security Guard", "run-tests-on-save", "strict-typecheck-on-crew", "kiro-dna-sync"]) expect(drawer).toContain(`>${label}</button>`);
  });

  it("lists each agent with its real .kiro/agents file, tools and description", () => {
    for (const item of plain(core().KIRO_ITEMS).filter((i) => i.kind === "agent")) {
      expect(item.file).toBe(`.kiro/agents/${item.id}.json`);
      const real = read(item.file);
      expect(real["name"]).toBe(item.id);
      expect(real["description"]).toBe(item.role);
      expect(real["tools"]).toEqual(item.tools);
    }
  });

  it("lists each hook with its real .kiro/hooks file, trigger, matcher and action", () => {
    const hooks = plain(core().KIRO_ITEMS).filter((i) => i.kind === "hook");
    expect(hooks.map((h) => h.file)).toEqual(fs.readdirSync(nodePath.join(root, ".kiro", "hooks")).sort((a, b) => ["sandbox-security-guard", "run-tests-on-save", "strict-typecheck-on-crew", "kiro-dna-sync-check"].indexOf(a.replace(".json", "")) - ["sandbox-security-guard", "run-tests-on-save", "strict-typecheck-on-crew", "kiro-dna-sync-check"].indexOf(b.replace(".json", ""))).map((f) => `.kiro/hooks/${f}`));
    for (const item of hooks) {
      expect(item.file).toBe(`.kiro/hooks/${item.id}.json`);
      const real = (read(item.file) as unknown as HookFile).hooks[0];
      expect(real).toBeTruthy();
      if (!real) continue;
      expect(item.name).toBe(real.name);
      expect(item.trigger).toBe(real.trigger);
      expect(item.matcher).toBe(real.matcher);
      expect(new RegExp(item.matcher ?? "").test("x")).toBe(false);
      if (real.action.type === "command") expect(item.action).toContain(real.action.command ?? "?");
      else expect(item.action).toContain("agent");
      if (real.timeout !== undefined) expect(item.action).toContain(`${real.timeout} s`);
    }
  });

  it("states blocking behavior truthfully: no hook here claims PreToolUse or exit 2 as its own", () => {
    for (const item of plain(core().KIRO_ITEMS).filter((i) => i.kind === "hook")) {
      expect(item.trigger).toBe("PostFileSave");
      expect(item.blocking.length).toBeGreaterThan(20);
    }
    const guard = core().kiroItem("sandbox-security-guard");
    expect(guard?.blocking).toContain("PreToolUse");
    expect(guard?.blocking).toContain("companion lazarus-kiro-crew");
    expect(core().kiroItem("missing")).toBeNull();
  });

  it("links only specs that exist, and every item has at least one", () => {
    const specs = new Set(fs.readdirSync(nodePath.join(root, ".kiro", "specs")));
    for (const item of plain(core().KIRO_ITEMS)) {
      expect(item.specs.length).toBeGreaterThan(0);
      for (const s of item.specs) expect(specs.has(s)).toBe(true);
    }
  });
});
