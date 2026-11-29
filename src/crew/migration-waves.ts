// Migration Wave Planner (V22): turns a CommonJS dependency graph into three safe, incremental PR rollout waves.
//
// Pure and deterministic: the same graph and sources always give the same plan. Nothing is executed; the Legacy Risk Audit only parses.
//   Wave 1 (Pure Leaves):            modules with no internal dependency that are not in a cycle and are not the entry.
//   Wave 2 (Mid-Tier Modules):       acyclic modules whose internal dependencies are all in an earlier wave.
//   Wave 3 (Circular SCCs and Entry): every cycle group (lifted together as ES module live bindings), the entry, and what depends on them.
//                                      A graph with no cycle has no circular SCC to show, so the wave is titled "Entrypoints" (V24).
import { auditSources, renderSarif } from "../cli-audit.js";
import { computeDebtScore, type DebtFinding } from "./debt-score.js";
import type { ModuleGraph } from "./graph-resurrector.js";

export type WaveId = "pure-leaves" | "mid-tier" | "cycles-and-entry";
export type WaveRisk = "Low" | "Medium" | "High";
export type WaveFileRole = "leaf" | "mid-tier" | "cycle" | "entry" | "cycle-dependent";

/** The part of a `ModuleGraph` the planner reads. */
export type WaveGraph = Pick<ModuleGraph, "files" | "edges" | "cycles" | "entry" | "esmPaths">;

export interface WaveFile {
  readonly path: string;
  readonly esmPath: string;
  readonly role: WaveFileRole;
  /** Internal files this module requires, sorted. */
  readonly dependsOn: string[];
  readonly rationale: string;
}

export interface MigrationWave {
  readonly wave: 1 | 2 | 3;
  readonly id: WaveId;
  readonly title: string;
  readonly files: WaveFile[];
  /** Cycle groups lifted together in this wave (only wave 3 has any). */
  readonly cycleGroups: string[][];
  readonly risk: WaveRisk;
  readonly rationale: string;
  /** Legacy Debt (0 to 100, 100 - Debt Score health) before and after this wave is merged. */
  readonly debtBefore: number;
  readonly debtAfter: number;
  readonly debtReduction: number;
}

export interface MigrationPlan {
  readonly name: string;
  readonly waves: [MigrationWave, MigrationWave, MigrationWave];
  readonly totalFiles: number;
  readonly totalDebtBefore: number;
  readonly totalDebtAfter: number;
  readonly totalDebtReduction: number;
  readonly summary: string;
}

export const WAVE_TITLES: Readonly<Record<WaveId, string>> = {
  "pure-leaves": "Wave 1 \u00b7 Pure Leaves",
  "mid-tier": "Wave 2 \u00b7 Mid-Tier Modules",
  "cycles-and-entry": "Wave 3 \u00b7 Circular SCCs & Entry",
};

/** The title of the third wave when the graph has no cycle. */
export const ENTRYPOINTS_TITLE = "Wave 3 \u00b7 Entrypoints";
/** `Circular SCCs & Entry` only when a circular SCC exists; `Entrypoints` for an acyclic graph. */
export function waveTitle(id: WaveId, hasCycle: boolean): string {
  return id === "cycles-and-entry" && !hasCycle ? ENTRYPOINTS_TITLE : WAVE_TITLES[id];
}
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const list = (items: readonly string[]): string => items.map((i) => `\`${i}\``).join(", ");

/** Legacy Debt of the findings that still belong to files that are not migrated yet. */
function debtOf(findings: readonly DebtFinding[], migrated: ReadonlySet<string>): number {
  return computeDebtScore(findings.filter((f) => f.file === undefined || !migrated.has(f.file))).debtScore;
}

function auditFindings(sources: Readonly<Record<string, string>>): DebtFinding[] {
  const run = renderSarif(auditSources(new Map(Object.entries(sources)), [], ".")).runs[0];
  return (run?.results ?? []).map((r) => {
    const location = r.locations[0]?.physicalLocation;
    return { ruleId: r.ruleId, level: r.level, file: location?.artifactLocation.uri ?? "", line: location?.region.startLine ?? 1, message: r.message.text };
  });
}

export function planMigrationWaves(graph: WaveGraph, sources: Readonly<Record<string, string>>, name: string): MigrationPlan {
  const files = [...graph.files].sort(compare);
  const deps = new Map<string, string[]>(files.map((f) => [f, []]));
  for (const e of graph.edges) {
    if (e.from === e.to || !deps.has(e.from) || !deps.has(e.to)) continue;
    const mine = deps.get(e.from);
    if (mine !== undefined && !mine.includes(e.to)) mine.push(e.to);
  }
  for (const d of deps.values()) d.sort(compare);
  const cycleGroups = graph.cycles.map((c) => [...c].sort(compare)).sort((a, b) => compare(a[0] ?? "", b[0] ?? ""));
  const inCycle = new Set(cycleGroups.flat());
  const entry = graph.entry !== undefined && deps.has(graph.entry) ? graph.entry : undefined;

  const placed = new Set<string>();
  const wave1: WaveFile[] = [];
  const wave2: WaveFile[] = [];
  const row = (path: string, role: WaveFileRole, rationale: string): WaveFile => ({ path, esmPath: graph.esmPaths[path] ?? path, role, dependsOn: deps.get(path) ?? [], rationale });

  // Rounds: a file is placed once all its dependencies are. Cycle members and the entry wait for wave 3.
  const waiting = files.filter((f) => !inCycle.has(f) && f !== entry);
  for (let round = 1; waiting.length > 0; round++) {
    const ready = waiting.filter((f) => (deps.get(f) ?? []).every((d) => placed.has(d)));
    if (ready.length === 0) break;
    for (const f of ready) {
      const own = deps.get(f) ?? [];
      if (own.length === 0) wave1.push(row(f, "leaf", "no internal dependencies: it can move on its own with the lowest risk"));
      else wave2.push(row(f, "mid-tier", `its dependencies ${list(own)} ${own.length === 1 ? "is" : "are"} already migrated in an earlier wave`));
      waiting.splice(waiting.indexOf(f), 1);
    }
    for (const f of ready) placed.add(f);
  }

  // Wave 3: cycle groups (together), then what depends on them, then the entry.
  const cycleRows = cycleGroups.flatMap((group) =>
    group.map((f) =>
      row(
        f,
        f === entry ? "entry" : "cycle",
        `member of the cycle ${group.map((g) => `\`${g}\``).join(" \u2194 ")}: the group moves together as ES module live bindings${f === entry ? "; it is also the entrypoint" : ""}`
      )
    )
  );
  const dependentRows = waiting
    .filter((f) => f !== entry)
    .map((f) => row(f, "cycle-dependent", `depends on ${list((deps.get(f) ?? []).filter((d) => !placed.has(d)))}, which move in this wave`));
  const entryRows = entry !== undefined && !inCycle.has(entry) ? [row(entry, "entry", "the entrypoint: it requires the modules of the earlier waves and goes last")] : [];

  // Dependency order inside a wave (dependencies first), then by name.
  const orderIn = (rows: WaveFile[]): WaveFile[] => {
    const names = new Set(rows.map((r) => r.path));
    const out: WaveFile[] = [];
    const done = new Set<string>();
    const remaining = [...rows].sort((a, b) => compare(a.path, b.path));
    while (remaining.length > 0) {
      const next = remaining.find((r) => r.dependsOn.every((d) => !names.has(d) || done.has(d))) ?? remaining[0];
      if (next === undefined) break;
      remaining.splice(remaining.indexOf(next), 1);
      out.push(next);
      done.add(next.path);
    }
    return out;
  };
  const w1 = orderIn(wave1);
  const w2 = orderIn(wave2);
  const w3Rows = [...cycleRows, ...orderIn(dependentRows), ...entryRows];
  // Debt: audit once, then drop the findings of each wave's files.
  const findings = auditFindings(Object.fromEntries(files.map((f) => [f, sources[f] ?? ""])));
  const migrated = new Set<string>();
  const totalDebtBefore = debtOf(findings, migrated);
  const build = (wave: 1 | 2 | 3, id: WaveId, rows: WaveFile[], risk: WaveRisk, rationale: string, groups: string[][]): MigrationWave => {
    const debtBefore = debtOf(findings, migrated);
    for (const r of rows) migrated.add(r.path);
    const debtAfter = debtOf(findings, migrated);
    return { wave, id, title: waveTitle(id, cycleGroups.length > 0), files: rows, cycleGroups: groups, risk, rationale, debtBefore, debtAfter, debtReduction: debtBefore - debtAfter };
  };
  const hasCycle = cycleGroups.length > 0;
  const waves: [MigrationWave, MigrationWave, MigrationWave] = [
    build(1, "pure-leaves", w1, "Low", w1.length === 0 ? "No pure leaf modules: every module requires another one." : "Leaf modules require nothing inside the project, so each can ship as its own small PR with the lowest blast radius.", []),
    build(2, "mid-tier", w2, w2.length === 0 ? "Low" : "Medium", w2.length === 0 ? "No acyclic mid-tier modules in this project." : "Acyclic modules whose dependencies already migrated: each PR only imports ES modules that are proven.", []),
    build(
      3,
      "cycles-and-entry",
      w3Rows,
      w3Rows.length === 0 ? "Low" : hasCycle ? "High" : "Medium",
      hasCycle
        ? `Cycle groups are lifted together as cycle-safe ES module live bindings (${cycleGroups.map((g) => g.map((f) => `\`${f}\``).join(" \u2194 ")).join("; ")}), then the entrypoint switches over.`
        : w3Rows.length === 0
          ? "No entrypoint or cycle to migrate."
          : "The entrypoint switches to the migrated modules last.",
      cycleGroups
    ),
  ];
  const totalDebtAfter = waves[2].debtAfter;
  const totalDebtReduction = totalDebtBefore - totalDebtAfter;
  const moved = waves.map((w) => w.files.length);
  return {
    name,
    waves,
    totalFiles: moved.reduce((n, c) => n + c, 0),
    totalDebtBefore,
    totalDebtAfter,
    totalDebtReduction,
    summary: `${moved[0]} leaf, ${moved[1]} mid-tier, ${moved[2]} cycle/entry module${moved[2] === 1 ? "" : "s"}; Legacy Debt ${totalDebtBefore} \u2192 ${totalDebtAfter} (-${totalDebtReduction}).`,
  };
}
