#!/usr/bin/env tsx
// lazarus-cli: resurrect one legacy file and print a judge-readable summary.
//   npm run resurrect -- ./examples/legacy-quantize.cjs [--out resurrected.ts] [--json]
// Directories, `audit` and `verify` are handed to the full CLI in ../cli.ts. Legacy code is only parsed here;
// it runs exclusively inside the pooled sandbox workers.
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { main as fullCli, type CliIo } from "../cli.js";
import { resurrectAny, type ResurrectAnyResult } from "../resurrect-any.js";
import { scanLegacyAst } from "../sandbox/ast-scanner.js";
import { describeManualReview, scanManualReview, type ManualReviewWarning } from "../sandbox/manual-review.js";

export type { CliIo };

const MAX_SOURCE_BYTES = 256_000;
const DEFAULT_RUNS = 100;

export const RESURRECT_USAGE = `lazarus <legacy.js|.cjs|.mjs> [options]
Resurrect one legacy file and print: detected legacy patterns, Attempt 1 -> Attempt 2 self-healing status,
Object.is parity count and the tsc --strict result.
Options:
  --out, -o <file.ts>  write the resurrected TypeScript to this file (only when parity is proven)
  --out-dir <dir>      write resurrected.ts and the Vitest suite resurrected.test.ts (and the ESM twin, if any) into this directory.
                       Without --out and --out-dir a proven run writes them to resurrected/<name>/ under the current directory
  --json               print one JSON document on stdout instead of the text summary
  --runs <n>           fuzz runs per attempt, 5-2000 (default ${DEFAULT_RUNS})
  --seed <n>           deterministic fuzz seed
  --function <name>    function (or export name) to resurrect when the file has several
  --help, -h           show this help
Directories, "audit" and "verify" run the full CLI (src/cli.ts). Exit codes: 0 parity proven, 1 not resurrected, 2 bad usage.`;

export type ParsedResurrectArgs =
  | { readonly kind: "help" }
  | { readonly kind: "delegate"; readonly argv: readonly string[] }
  | { readonly kind: "error"; readonly message: string; readonly json: boolean }
  | {
      readonly kind: "run";
      readonly file: string;
      readonly out?: string;
      readonly outDir?: string;
      readonly json: boolean;
      readonly runs: number;
      readonly seed?: number;
      readonly fn?: string;
    };

/** Pure argument parser. Never touches the file system except to tell a directory from a file in `runResurrect`. */
export function parseResurrectArgs(argv: readonly string[]): ParsedResurrectArgs {
  if (argv[0] === "audit" || argv[0] === "verify") return { kind: "delegate", argv };
  let file: string | undefined;
  let out: string | undefined;
  let outDir: string | undefined;
  let fn: string | undefined;
  let seed: number | undefined;
  let runs = DEFAULT_RUNS;
  let json = false;
  let help = false;
  const fail = (message: string): ParsedResurrectArgs => ({ kind: "error", message, json });
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--out" || arg === "-o" || arg === "--out-dir" || arg === "--function" || arg === "--runs" || arg === "--seed") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) return fail(`${arg} needs a value`);
      i++;
      if (arg === "--out" || arg === "-o") out = value;
      else if (arg === "--out-dir") outDir = value;
      else if (arg === "--function") fn = value;
      else {
        const num = Number(value);
        if (value.trim() === "" || !Number.isInteger(num)) return fail(`${arg} must be an integer`);
        if (arg === "--runs") {
          if (num < 5 || num > 2000) return fail("--runs must be between 5 and 2000");
          runs = num;
        } else seed = num;
      }
    } else if (arg.startsWith("-")) return fail(`unknown option ${arg}`);
    else if (file !== undefined) return fail(`unexpected extra argument ${arg}`);
    else file = arg;
  }
  if (help) return { kind: "help" };
  if (file === undefined) return fail("no input file given");
  return { kind: "run", file, json, runs, ...(out !== undefined ? { out } : {}), ...(outDir !== undefined ? { outDir } : {}), ...(seed !== undefined ? { seed } : {}), ...(fn !== undefined ? { fn } : {}) };
}

/** The machine-readable result printed by `--json`. */
export interface ResurrectSummary {
  readonly file: string;
  readonly name: string;
  readonly kind: string;
  readonly success: boolean;
  readonly patterns: readonly string[];
  readonly attempts: number;
  readonly healed: boolean;
  readonly parity: { readonly runs: number; readonly passed: boolean };
  readonly tsc: { readonly passed: boolean; readonly summary: string };
  readonly out?: string;
  /** Directory that received resurrected.ts, resurrected.test.ts and the other bundle files. */
  readonly outDir?: string;
  /** Constructs Lazarus refuses to guess; any entry means the file is not claimed as safely auto-migrated. */
  readonly manualReview?: readonly ManualReviewWarning[];
  readonly counterexample?: { readonly input: string; readonly legacyOutput: string; readonly modernOutput: string; readonly reason: string };
}

export function healingStatus(result: Pick<ResurrectAnyResult, "success" | "attempts">): string {
  if (!result.success) return `Attempt 1 -> Attempt ${result.attempts}: not healed (parity not proven)`;
  if (result.attempts > 1) return `Attempt 1 -> Attempt ${result.attempts}: self-healed (counterexample found, rule rolled back, parity proven)`;
  return "Attempt 1: parity proven on the first try (no healing needed)";
}

export function formatSummary(s: ResurrectSummary): string {
  const lines = [
    `Lazarus: ${s.success ? "RESURRECTED" : "NOT resurrected"} ${s.name} (${s.kind}) from ${s.file}`,
    `  Legacy patterns   ${s.patterns.length > 0 ? s.patterns.join(", ") : "none detected"}`,
    `  Self-healing      ${healingStatus({ success: s.success, attempts: s.attempts })}`,
    `  Object.is parity  ${s.parity.passed ? `${s.parity.runs}/${s.parity.runs} fuzz runs identical` : "FAILED"}`,
    `  tsc --strict      ${s.tsc.summary}`,
  ];
  if (s.counterexample !== undefined) {
    lines.push(`  Counterexample    inputs ${s.counterexample.input}; legacy ${s.counterexample.legacyOutput}; modern ${s.counterexample.modernOutput}`);
  }
  const review = s.manualReview ?? [];
  lines.push(`  Manual review     ${review.length === 0 ? "none" : `${review.length} MANUAL_REVIEW warning(s), not claimed as safely auto-migrated`}`);
  if (review.length > 0) for (const l of describeManualReview(review)) lines.push(`                    ${l}`);
  if (s.out !== undefined) lines.push(`  Wrote             ${s.out}`);
  if (s.outDir !== undefined) lines.push(`  Wrote             ${s.outDir}${nodePath.sep} (resurrected.ts, resurrected.test.ts, ...)`);
  return `${lines.join("\n")}\n`;
}

/** Run the CLI. Returns the exit code: 0 parity proven, 1 not resurrected, 2 bad usage or unreadable file. */
export async function runResurrect(argv: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseResurrectArgs(argv);
  if (parsed.kind === "delegate") return fullCli(parsed.argv, io);
  if (parsed.kind === "help") {
    io.stdout(`${RESURRECT_USAGE}\n`);
    return 0;
  }
  if (parsed.kind === "error") return usageError(io, parsed.json, parsed.message, 2, true);

  const inputPath = nodePath.resolve(io.cwd, parsed.file);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(inputPath);
  } catch {
    return usageError(io, parsed.json, `cannot read ${parsed.file}: no such file`);
  }
  if (stat.isDirectory()) return fullCli(argv, io);
  if (!stat.isFile() || !/\.(c|m)?js$/i.test(inputPath)) return usageError(io, parsed.json, `${parsed.file} is not a .js, .cjs or .mjs file`);
  if (stat.size > MAX_SOURCE_BYTES) return usageError(io, parsed.json, `${parsed.file} is ${stat.size} bytes; the limit is ${MAX_SOURCE_BYTES}`);
  let source: string;
  try {
    source = fs.readFileSync(inputPath, "utf8");
  } catch (err: unknown) {
    return usageError(io, parsed.json, `cannot read ${parsed.file}: ${err instanceof Error ? err.message : String(err)}`);
  }

  const scan = scanLegacyAst(source, parsed.fn !== undefined ? { functionName: parsed.fn } : {});
  if (!scan.parsed) return usageError(io, parsed.json, `${parsed.file} could not be parsed: ${scan.parseError ?? "syntax error"}`, 1);

  const fileName = nodePath.basename(inputPath).replace(/\.(c|m)?js$/i, "").replace(/[^\w$]/g, "_");
  const name = scan.primary !== undefined && /^[A-Za-z_$][\w$]*$/.test(scan.primary.name) ? scan.primary.name : fileName;
  const result = await resurrectAny({
    name: /^[A-Za-z_$]/.test(name) ? name : `_${name}`,
    source,
    fuzzRuns: parsed.runs,
    ...(parsed.seed !== undefined ? { seed: parsed.seed } : {}),
    ...(parsed.fn !== undefined ? { functionName: parsed.fn } : {}),
  });

  let written: string | undefined;
  const typescript = result.exported?.bundle.files["resurrected.ts"];
  if (result.success && parsed.out !== undefined && typescript !== undefined) {
    const target = nodePath.resolve(io.cwd, parsed.out);
    try {
      fs.mkdirSync(nodePath.dirname(target), { recursive: true });
      fs.writeFileSync(target, typescript, "utf8");
      written = target;
    } catch (err: unknown) {
      return usageError(io, parsed.json, `cannot write ${parsed.out}: ${err instanceof Error ? err.message : String(err)}`, 1);
    }
  }

  let writtenDir: string | undefined;
  const bundleFiles = result.exported?.bundle.files;
  if (result.success && bundleFiles !== undefined && (parsed.outDir !== undefined || parsed.out === undefined)) {
    const dir = nodePath.resolve(io.cwd, parsed.outDir ?? nodePath.join("resurrected", fileName));
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const [file, text] of Object.entries(bundleFiles)) {
        const target = nodePath.resolve(dir, file);
        // Bundle file names are fixed by Lazarus; refuse anything that would leave the directory.
        if (!target.startsWith(dir + nodePath.sep)) continue;
        fs.mkdirSync(nodePath.dirname(target), { recursive: true });
        fs.writeFileSync(target, text, "utf8");
      }
      writtenDir = dir;
    } catch (err: unknown) {
      return usageError(io, parsed.json, `cannot write ${dir}: ${err instanceof Error ? err.message : String(err)}`, 1);
    }
  }
  const summary: ResurrectSummary = {
    file: parsed.file,
    name: result.name,
    kind: result.kind,
    success: result.success,
    patterns: scan.detectedIdioms,
    attempts: result.attempts,
    healed: result.success && result.attempts > 1,
    parity: { runs: result.fuzzRuns, passed: result.success },
    tsc: { passed: result.tscPassed, summary: result.tsc },
    manualReview: scanManualReview(source),
    ...(written !== undefined ? { out: written } : {}),
    ...(writtenDir !== undefined ? { outDir: writtenDir } : {}),
    ...(result.counterexample !== undefined ? { counterexample: result.counterexample } : {}),
  };
  io.stdout(parsed.json ? `${JSON.stringify(summary, null, 2)}\n` : formatSummary(summary));
  return result.success ? 0 : 1;
}

function usageError(io: CliIo, json: boolean, message: string, code = 2, withUsage = false): number {
  if (json) io.stdout(`${JSON.stringify({ error: message })}\n`);
  io.stderr(`error: ${message}\n${withUsage ? `\n${RESURRECT_USAGE}\n` : ""}`);
  return code;
}

const entry = process.argv[1];
const isMain = entry !== undefined && safeRealpath(entry) === safeRealpath(fileURLToPath(import.meta.url));
function safeRealpath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return nodePath.resolve(p);
  }
}
if (isMain) {
  runResurrect(process.argv.slice(2), {
    stdout: (t) => void process.stdout.write(t),
    stderr: (t) => void process.stderr.write(t),
    cwd: process.cwd(),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      process.stderr.write(`fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
      process.exitCode = 1;
    }
  );
}
