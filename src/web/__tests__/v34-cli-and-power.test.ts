import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { formatSummary, healingStatus, parseResurrectArgs, runResurrect, type CliIo, type ResurrectSummary } from "../../cli/resurrect.js";
import { SPEC_COUNT } from "./spec-count.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (...p: string[]): string => fs.readFileSync(nodePath.join(root, ...p), "utf8").replace(/\r\n/g, "\n");
const quantize = nodePath.join(root, "examples", "legacy-quantize.cjs");

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "lazarus-v34-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});
function capture(): { io: CliIo; out: () => string; err: () => string } {
  let stdout = "";
  let stderr = "";
  return { io: { stdout: (t) => void (stdout += t), stderr: (t) => void (stderr += t), cwd: dir }, out: () => stdout, err: () => stderr };
}

const SummarySchema = z.object({
  file: z.string(),
  name: z.string(),
  kind: z.string(),
  success: z.boolean(),
  patterns: z.array(z.string()),
  attempts: z.number().int().min(1),
  healed: z.boolean(),
  parity: z.object({ runs: z.number().int(), passed: z.boolean() }),
  tsc: z.object({ passed: z.boolean(), summary: z.string() }),
  out: z.string().optional(),
});

describe("v34 lazarus-cli: argument parsing", () => {
  it("parses a file with every flag", () => {
    expect(parseResurrectArgs(["a.cjs", "--out", "o.ts", "--json", "--runs", "20", "--seed", "7", "--function", "f"])).toEqual({
      kind: "run",
      file: "a.cjs",
      out: "o.ts",
      json: true,
      runs: 20,
      seed: 7,
      fn: "f",
    });
    expect(parseResurrectArgs(["a.cjs"])).toEqual({ kind: "run", file: "a.cjs", json: false, runs: 100 });
  });

  it("recognises help, delegation, and bad usage", () => {
    expect(parseResurrectArgs(["--help"]).kind).toBe("help");
    expect(parseResurrectArgs(["audit", "./dir"])).toEqual({ kind: "delegate", argv: ["audit", "./dir"] });
    expect(parseResurrectArgs(["verify", "b.zip"]).kind).toBe("delegate");
    for (const bad of [[], ["a.cjs", "--out"], ["a.cjs", "--runs", "2"], ["a.cjs", "--runs", "x"], ["a.cjs", "--nope"], ["a.cjs", "b.cjs"]]) {
      expect(parseResurrectArgs(bad).kind, bad.join(" ")).toBe("error");
    }
    expect(parseResurrectArgs(["--json", "--nope"])).toMatchObject({ kind: "error", json: true });
  });

  it("describes self-healing and formats the four summary lines", () => {
    expect(healingStatus({ success: true, attempts: 1 })).toContain("Attempt 1:");
    expect(healingStatus({ success: true, attempts: 2 })).toContain("Attempt 1 -> Attempt 2: self-healed");
    expect(healingStatus({ success: false, attempts: 3 })).toContain("not healed");
    const summary: ResurrectSummary = {
      file: "x.cjs",
      name: "x",
      kind: "sync",
      success: true,
      patterns: ["ES5 var declaration"],
      attempts: 2,
      healed: true,
      parity: { runs: 50, passed: true },
      tsc: { passed: true, summary: "tsc --strict: 0 errors" },
    };
    const text = formatSummary(summary);
    for (const t of ["ES5 var declaration", "Attempt 1 -> Attempt 2", "50/50 fuzz runs identical", "tsc --strict: 0 errors"]) expect(text).toContain(t);
  });
});

describe("v34 lazarus-cli: resurrection", () => {
  it("resurrects the example .cjs, prints the summary and writes --out", async () => {
    const cli = capture();
    const code = await runResurrect([quantize, "--runs", "20", "--seed", "5", "--out", "built/q.ts"], cli.io);
    expect(code).toBe(0);
    const text = cli.out();
    for (const t of ["RESURRECTED", "Legacy patterns", "32-bit bitwise truncation", "Self-healing", "Object.is parity  20/20", "tsc --strict: 0 errors", "Wrote"]) expect(text).toContain(t);
    expect(fs.readFileSync(nodePath.join(dir, "built", "q.ts"), "utf8")).toContain("export function quantizeClamp");
  }, 120_000);

  it("--json prints one valid JSON document and nothing else", async () => {
    const cli = capture();
    const code = await runResurrect([quantize, "--runs", "20", "--json"], cli.io);
    expect(code).toBe(0);
    const parsed = SummarySchema.parse(JSON.parse(cli.out()));
    expect(parsed).toMatchObject({ success: true, healed: false, parity: { runs: 20, passed: true } });
    expect(parsed.tsc.passed).toBe(true);
    expect(parsed.patterns.length).toBeGreaterThan(0);
    expect(cli.err()).toBe("");
  }, 120_000);
});

describe("v34 lazarus-cli: clean errors", () => {
  it("exits 2 with a clear message for a missing file (text and --json)", async () => {
    const text = capture();
    expect(await runResurrect(["missing.cjs"], text.io)).toBe(2);
    expect(text.err()).toContain("error: cannot read missing.cjs");
    expect(text.out()).toBe("");
    const json = capture();
    expect(await runResurrect(["missing.cjs", "--json"], json.io)).toBe(2);
    expect(z.object({ error: z.string() }).parse(JSON.parse(json.out())).error).toContain("missing.cjs");
  });

  it("rejects a non-JavaScript file and does not write --out", async () => {
    fs.writeFileSync(nodePath.join(dir, "notes.txt"), "hi");
    const cli = capture();
    expect(await runResurrect(["notes.txt", "--out", "o.ts"], cli.io)).toBe(2);
    expect(fs.existsSync(nodePath.join(dir, "o.ts"))).toBe(false);
  });

  it("runs as a real process and exits 2 on a missing file", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx/esm", "src/cli/resurrect.ts", nodePath.join(dir, "nope.cjs")], { cwd: root, encoding: "utf8", timeout: 90_000 });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("error: cannot read");
  }, 120_000);

  it("is wired in package.json (bin and resurrect script)", () => {
    const pkg = z.object({ bin: z.record(z.string(), z.string()), scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(read("package.json")));
    expect(pkg.bin["lazarus"]).toBe("./src/cli/resurrect.ts");
    expect(pkg.scripts["resurrect"]).toBe("tsx src/cli/resurrect.ts");
    expect(fs.existsSync(nodePath.join(root, "src", "cli", "resurrect.ts"))).toBe(true);
  });
});

describe("v34 Kiro Power package (power/)", () => {
  const Manifest = z.object({
    name: z.string().min(1),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    description: z.string().min(1),
    keywords: z.array(z.string()).min(1),
    files: z.object({ power: z.string(), mcp: z.string(), steering: z.array(z.string()).min(1) }),
  });
  const manifest = Manifest.parse(JSON.parse(read("power", "plugin.json")));

  it("plugin.json is valid and every referenced file exists", () => {
    for (const rel of [manifest.files.power, manifest.files.mcp, ...manifest.files.steering]) {
      expect(fs.existsSync(nodePath.join(root, "power", rel)), rel).toBe(true);
    }
  });

  it("POWER.md has frontmatter that matches the manifest name", () => {
    const md = read("power", manifest.files.power);
    const front = /^---\n([\s\S]*?)\n---\n/.exec(md)?.[1] ?? "";
    expect(front).toContain(`name: "${manifest.name}"`);
    expect(front).toMatch(/displayName: ".+"/);
    expect(front).toMatch(/description: ".+"/);
    expect(front).toMatch(/keywords: \[.+\]/);
  });

  it("mcp.json declares lazarus-sandbox and its entry point exists", () => {
    const mcp = z.object({ mcpServers: z.record(z.string(), z.object({ command: z.string(), args: z.array(z.string()) })) }).parse(JSON.parse(read("power", manifest.files.mcp)));
    const server = mcp.mcpServers["lazarus-sandbox"];
    expect(server).toBeDefined();
    const script = server?.args.find((a) => a.endsWith(".ts"));
    expect(script).toBe("src/mcp/server.ts");
    expect(fs.existsSync(nodePath.join(root, script ?? "missing"))).toBe(true);
    expect(JSON.parse(read(".kiro", "settings", "mcp.json"))).toHaveProperty(["mcpServers", "lazarus-sandbox"]);
  });
});

describe("v34 README, spec and counts", () => {
  it("the spec is complete and the count is 44", () => {
    for (const f of ["requirements.md", "design.md", "tasks.md"]) expect(fs.existsSync(nodePath.join(root, ".kiro", "specs", "v34-cli-and-kiro-power", f)), f).toBe(true);
    expect(SPEC_COUNT).toBe(44);
    expect(read("public", "index.html")).toContain('id="badgeSpecs">44 Kiro Specs<');
  });

  it("README has the 60-second guide with links that resolve, and the organs diagram", () => {
    const readme = read("README.md");
    const start = readme.indexOf("## 60-Second Judge Verification Guide");
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThan(readme.indexOf("## Quick Start"));
    const guide = readme.slice(start, readme.indexOf("\n## ", start + 5));
    for (const link of [".kiro/specs/", ".kiro/agents/", ".kiro/hooks/", ".kiro/steering/", ".kiro/settings/mcp.json", "power/plugin.json", "npm run resurrect"]) expect(guide).toContain(link);
    for (const m of guide.matchAll(/\]\((?!https?:)([^)#]+)\)/g)) expect(fs.existsSync(nodePath.join(root, m[1] ?? "missing")), m[1]).toBe(true);
    expect(readme).toContain("4 Stitched Organs");
    expect(readme).toContain("44 `.kiro/specs/`");
    expect(read("docs", "hero-banner.svg")).toContain("44 Kiro Specs");
  });
});
