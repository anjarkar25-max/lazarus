import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { renderMigrationPlan, MIGRATION_PLAN_FILE } from "../../exporter/migration-plan.js";
import { buildGraphBundle, graphBundleZip } from "../../exporter/graph-bundle.js";
import { readZip } from "../../exporter/zip.js";
import { PooledProbeRunner } from "../../sandbox/pool.js";
import { analyzeGraph, resurrectGraph } from "../graph-resurrector.js";
import { ENTRYPOINTS_TITLE, WAVE_TITLES, planMigrationWaves, waveTitle } from "../migration-waves.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "../../..");
const readProject = (dir: string): Record<string, string> => {
  const files: Record<string, string> = {};
  for (const f of fs.readdirSync(nodePath.join(root, "examples", dir)).sort()) files[f] = fs.readFileSync(nodePath.join(root, "examples", dir, f), "utf8");
  return files;
};
const INVOICE = readProject("legacy-invoice-engine");
const CIRCULAR = readProject("legacy-circular-ledger");
const TEXT = readProject("legacy-text-pipeline");
const plan = (files: Record<string, string>, name: string): ReturnType<typeof planMigrationWaves> => planMigrationWaves(analyzeGraph(files), files, name);
const paths = (p: ReturnType<typeof planMigrationWaves>, wave: 0 | 1 | 2): string[] => p.waves[wave].files.map((f) => f.path);

const legacyPool = new PooledProbeRunner();
const modernPool = new PooledProbeRunner();
afterAll(async () => {
  await Promise.all([legacyPool.close(), modernPool.close()]);
});

describe("planMigrationWaves: leaf, mid-tier, circular SCC ordering", () => {
  it("puts the invoice engine in three waves: money (leaf), tax (mid-tier), invoice (entry)", () => {
    const p = plan(INVOICE, "legacy-invoice-engine");
    expect(p.waves.map((w) => w.wave)).toEqual([1, 2, 3]);
    expect(p.waves.map((w) => w.id)).toEqual(["pure-leaves", "mid-tier", "cycles-and-entry"]);
    expect(paths(p, 0)).toEqual(["money.cjs"]);
    expect(paths(p, 1)).toEqual(["tax.cjs"]);
    expect(paths(p, 2)).toEqual(["invoice.cjs"]);
    expect(p.waves[0].files[0]).toMatchObject({ role: "leaf", dependsOn: [], esmPath: "money.js" });
    expect(p.waves[1].files[0]).toMatchObject({ role: "mid-tier", dependsOn: ["money.cjs"] });
    expect(p.waves[2].files[0]).toMatchObject({ role: "entry", dependsOn: ["money.cjs", "tax.cjs"] });
    expect(p.waves.map((w) => w.risk)).toEqual(["Low", "Medium", "Medium"]);
    expect(p.totalFiles).toBe(3);
  });
  it("lifts the tax and discount cycle together in wave 3 with the entry, and leaves waves 1 and 2 empty", () => {
    const p = plan(CIRCULAR, "legacy-circular-ledger");
    expect(paths(p, 0)).toEqual([]);
    expect(paths(p, 1)).toEqual([]);
    expect(paths(p, 2).sort()).toEqual(["discount.cjs", "index.cjs", "tax.cjs"]);
    expect(p.waves[2].cycleGroups).toEqual([["discount.cjs", "tax.cjs"]]);
    expect(p.waves[2].files.filter((f) => f.role === "cycle").map((f) => f.path)).toEqual(["discount.cjs", "tax.cjs"]);
    expect(p.waves[2].files.at(-1)).toMatchObject({ path: "index.cjs", role: "entry" });
    expect(p.waves.map((w) => w.risk)).toEqual(["Low", "Low", "High"]);
    expect(p.waves[2].rationale).toContain("live bindings");
  });
  it("orders the text pipeline trim, pad, slug", () => {
    const p = plan(TEXT, "legacy-text-pipeline");
    expect([paths(p, 0), paths(p, 1), paths(p, 2)]).toEqual([["trim.cjs"], ["pad.cjs"], ["slug.cjs"]]);
  });
  it("never schedules a file before the files it requires, except inside a cycle", () => {
    for (const [files, name] of [[INVOICE, "a"], [CIRCULAR, "b"], [TEXT, "c"]] as const) {
      const g = analyzeGraph(files);
      const p = planMigrationWaves(g, files, name);
      const at = new Map(p.waves.flatMap((w, i) => w.files.map((f, j) => [f.path, i * 1000 + j] as const)));
      const inCycle = new Set(g.cycles.flat());
      for (const e of g.edges) if (!(inCycle.has(e.from) && inCycle.has(e.to))) expect(at.get(e.to) ?? 0, `${e.from} -> ${e.to}`).toBeLessThan(at.get(e.from) ?? 0);
      expect([...at.keys()].sort()).toEqual([...g.files].sort());
    }
  });
  it("is deterministic and independent of the order the files were given in", () => {
    const reversed = Object.fromEntries(Object.entries(INVOICE).reverse());
    expect(plan(reversed, "legacy-invoice-engine")).toEqual(plan(INVOICE, "legacy-invoice-engine"));
    expect(JSON.stringify(plan(CIRCULAR, "x"))).toBe(JSON.stringify(plan(CIRCULAR, "x")));
  });
  it("places a module that needs a cycle in wave 3 as cycle-dependent, never in wave 2", () => {
    const files = { ...CIRCULAR, "report.cjs": "var tax = require('./tax.cjs');\nexports.report = function (c) { return tax.settle(c, 1); };\n", "index.cjs": `${CIRCULAR["index.cjs"] ?? ""}var report = require('./report.cjs');\n` };
    const p = plan(files, "with-report");
    expect(paths(p, 1)).toEqual([]);
    expect(p.waves[2].files.find((f) => f.path === "report.cjs")).toMatchObject({ role: "cycle-dependent" });
    const order = p.waves[2].files.map((f) => f.path);
    expect(order.indexOf("report.cjs")).toBeGreaterThan(order.indexOf("tax.cjs"));
    expect(order.indexOf("report.cjs")).toBeLessThan(order.indexOf("index.cjs"));
  });
});

describe("planMigrationWaves: projected Legacy Debt", () => {
  it("drops the debt wave by wave to 0, and the reductions add up to the debt of the whole graph", () => {
    for (const [files, name] of [[INVOICE, "legacy-invoice-engine"], [CIRCULAR, "legacy-circular-ledger"], [TEXT, "legacy-text-pipeline"]] as const) {
      const p = plan(files, name);
      expect(p.totalDebtBefore).toBeGreaterThan(0);
      expect(p.totalDebtAfter).toBe(0);
      expect(p.waves[0].debtBefore).toBe(p.totalDebtBefore);
      for (let i = 1; i < 3; i++) expect(p.waves[i]?.debtBefore).toBe(p.waves[i - 1]?.debtAfter);
      for (const w of p.waves) expect(w.debtReduction).toBe(w.debtBefore - w.debtAfter);
      expect(p.waves.reduce((n, w) => n + w.debtReduction, 0)).toBe(p.totalDebtReduction);
      expect(p.totalDebtReduction).toBe(p.totalDebtBefore);
    }
    const invoice = plan(INVOICE, "legacy-invoice-engine");
    expect(invoice.waves.map((w) => w.debtReduction).every((n) => n > 0)).toBe(true);
    expect(plan(CIRCULAR, "c").waves.map((w) => w.debtReduction)).toEqual([0, 0, plan(CIRCULAR, "c").totalDebtBefore]);
  });
});

describe("Wave 3 label (V24): Entrypoints for an acyclic graph, Circular SCCs & Entry only with a cycle", () => {
  it("titles wave 3 `Entrypoints` for the invoice engine and the text pipeline (0 cycles)", () => {
    for (const [files, name] of [[INVOICE, "legacy-invoice-engine"], [TEXT, "legacy-text-pipeline"]] as const) {
      const p = plan(files, name);
      expect(p.waves[2].cycleGroups).toEqual([]);
      expect(p.waves[2].id).toBe("cycles-and-entry");
      expect(p.waves[2].title).toBe("Wave 3 \u00b7 Entrypoints");
      expect(p.waves.map((w) => w.title.slice(0, 6))).toEqual(["Wave 1", "Wave 2", "Wave 3"]);
    }
  });
  it("keeps `Circular SCCs & Entry` for legacy-circular-ledger, which has a circular SCC", () => {
    const p = plan(CIRCULAR, "legacy-circular-ledger");
    expect(p.waves[2].cycleGroups).toHaveLength(1);
    expect(p.waves[2].title).toBe("Wave 3 \u00b7 Circular SCCs & Entry");
    expect(p.waves[2].title).toBe(WAVE_TITLES["cycles-and-entry"]);
  });
  it("waveTitle is pure: only the third wave changes, and only without a cycle", () => {
    expect(waveTitle("cycles-and-entry", false)).toBe(ENTRYPOINTS_TITLE);
    expect(waveTitle("cycles-and-entry", true)).toBe("Wave 3 \u00b7 Circular SCCs & Entry");
    expect(waveTitle("pure-leaves", false)).toBe(WAVE_TITLES["pure-leaves"]);
    expect(waveTitle("mid-tier", false)).toBe(WAVE_TITLES["mid-tier"]);
    expect(plan(INVOICE, "x")).toEqual(plan(INVOICE, "x"));
  });
  it("MIGRATION_PLAN.md and the summary use the title the plan carries", () => {
    const md = renderMigrationPlan(plan(INVOICE, "legacy-invoice-engine"));
    expect(md).toContain("## Wave 3 \u00b7 Entrypoints (risk: Medium)");
    expect(md).not.toContain("Circular SCCs");
  });
});
describe("MIGRATION_PLAN.md", () => {
  it("renders the wave table, per-wave checklist and cycle note as plain text", () => {
    const md = renderMigrationPlan(plan(CIRCULAR, "legacy-circular-ledger"));
    expect(md).toContain("# Migration Plan: legacy-circular-ledger");
    for (const h of ["## Wave 1 \u00b7 Pure Leaves (risk: Low)", "## Wave 2 \u00b7 Mid-Tier Modules (risk: Low)", "## Wave 3 \u00b7 Circular SCCs & Entry (risk: High)"]) expect(md).toContain(h);
    expect(md).toContain("Cycle group: `discount.cjs` \u2194 `tax.cjs`");
    expect(md).toContain("Nothing to migrate in this wave.");
    expect(md).toContain("- [ ] `npx tsc --noEmit` reports 0 errors");
    expect(md).not.toMatch(/https?:\/\//);
  });
  it("ships in the multi-file .zip of a real resurrection, next to the code it describes", async () => {
    const result = await resurrectGraph(INVOICE, { name: "legacy-invoice-engine", executors: { legacy: legacyPool, modern: modernPool }, fileRuns: 20, graphRuns: 20, seed: 3 });
    expect(result.success).toBe(true);
    const bundle = buildGraphBundle(result, { runs: 20 });
    const entries = readZip(graphBundleZip(bundle));
    const entry = entries.find((e) => e.name === MIGRATION_PLAN_FILE);
    expect(entry).toBeDefined();
    const md = entry?.data.toString("utf8") ?? "";
    expect(md).toBe(bundle.files[MIGRATION_PLAN_FILE]);
    expect(md).toContain("| `money.cjs` | `src/money.ts` | leaf |");
    expect(md).toContain("| `invoice.cjs` | `src/invoice.ts` | entry |");
    expect(md).toBe(renderMigrationPlan(planMigrationWaves(result.graph, Object.fromEntries(result.files.map((f) => [f.path, f.legacyCode])), "legacy-invoice-engine"), (legacy, esm) => `src/${result.files.find((f) => f.path === legacy)?.tsPath ?? esm}`));
  }, 90_000);
});
