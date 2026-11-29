// MIGRATION_PLAN.md: the wave-by-wave PR rollout of a multi-file resurrection, as plain text ready to commit.
import type { MigrationPlan } from "../crew/migration-waves.js";

export const MIGRATION_PLAN_FILE = "MIGRATION_PLAN.md";

const cell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const names = (files: readonly string[]): string => (files.length === 0 ? "none" : files.map((f) => `\`${f}\``).join(", "));

/** Renders the plan. `outputOf` maps a legacy path to the path of its resurrected module in the archive (default `src/<esmPath>`). */
export function renderMigrationPlan(plan: MigrationPlan, outputOf?: (legacyPath: string, esmPath: string) => string): string {
  const out = outputOf ?? ((_legacy: string, esm: string): string => `src/${esm}`);
  const lines = [
    `# Migration Plan: ${plan.name}`,
    ``,
    `A deterministic rollout of this CommonJS project to ES modules in three small pull requests, safest first. Each wave only imports modules that earlier waves`,
    `already migrated, and cycle groups move together so no ES module ever imports a half-migrated cycle.`,
    ``,
    `**${plan.summary}**`,
    ``,
    `| Wave | Risk | Files | Legacy Debt before | Legacy Debt after | Debt reduction |`,
    `| --- | --- | --- | --- | --- | --- |`,
    ...plan.waves.map((w) => `| ${cell(w.title)} | ${w.risk} | ${w.files.length === 0 ? "none" : cell(w.files.map((f) => `\`${f.path}\``).join(", "))} | ${w.debtBefore} | ${w.debtAfter} | -${w.debtReduction} |`),
    ``,
  ];
  for (const w of plan.waves) {
    lines.push(`## ${w.title} (risk: ${w.risk})`, ``, w.rationale, ``);
    if (w.files.length === 0) {
      lines.push(`Nothing to migrate in this wave.`, ``);
      continue;
    }
    lines.push(`| Legacy file | Resurrected module | Role | Depends on | Why this wave |`, `| --- | --- | --- | --- | --- |`);
    for (const f of w.files) lines.push(`| \`${f.path}\` | \`${out(f.path, f.esmPath)}\` | ${f.role} | ${cell(f.dependsOn.length === 0 ? "none" : f.dependsOn.map((d) => `\`${d}\``).join(", "))} | ${cell(f.rationale)} |`);
    lines.push(``);
    for (const group of w.cycleGroups) lines.push(`Cycle group: ${group.map((g) => `\`${g}\``).join(" \u2194 ")}. Merge these files in one pull request: ES module live bindings resolve the cycle only when the whole group is migrated together.`, ``);
    lines.push(
      `Pull request checklist:`,
      ``,
      `- [ ] Replace ${names(w.files.map((f) => f.path))} with the resurrected modules from the archive`,
      `- [ ] \`npx tsc --noEmit\` reports 0 errors`,
      `- [ ] \`npx vitest run\` passes (the whole-graph parity suite compares against \`legacy/\`)`,
      `- [ ] Legacy Debt after this wave: ${w.debtAfter} (was ${w.debtBefore})`,
      ``
    );
  }
  lines.push(
    `## Notes`,
    ``,
    `- Legacy Debt is the Legacy Migration Debt Score (0 is no debt) of the SARIF findings of the files that are not migrated yet.`,
    `- Parity is proven by differential fuzzing over the fuzzed input domain, not for all inputs.`,
    ``
  );
  return lines.join("\n");
}
