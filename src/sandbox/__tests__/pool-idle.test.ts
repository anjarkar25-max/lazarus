// V23 R1: idle auto-close of the warm worker (Render's 512 MB instance), and the compiled-worker path.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { SandboxClient } from "../client.js";
import { PooledProbeRunner, compiledWorkerIsFresh, resolveWorkerPath, type PoolWorker } from "../pool.js";
import type { ProbeParams, ProbeResult } from "../types.js";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const OK: ProbeResult = { output: 1, durationMs: 0, memoryUsedBytes: 0 };

class FakeWorker implements PoolWorker {
  alive = false;
  shutdowns = 0;
  kills = 0;
  stderrTail = "";
  readonly pid: number;
  static next = 100;
  constructor(private readonly probeMs = 0, private readonly shutdownMs = 0) {
    this.pid = FakeWorker.next++;
  }
  async spawn(): Promise<void> {
    this.alive = true;
  }
  async probe(_params: ProbeParams): Promise<ProbeResult> {
    if (this.probeMs > 0) await sleep(this.probeMs);
    return OK;
  }
  async shutdown(): Promise<void> {
    this.shutdowns++;
    if (this.shutdownMs > 0) await sleep(this.shutdownMs);
    this.alive = false;
  }
  async kill(): Promise<void> {
    this.kills++;
    this.alive = false;
  }
  get isAlive(): boolean {
    return this.alive;
  }
}

describe("PooledProbeRunner idleCloseMs", () => {
  it("stops the worker after the idle time and respawns lazily on the next probe (the runner stays usable)", async () => {
    const workers: FakeWorker[] = [];
    const pool = new PooledProbeRunner({ idleCloseMs: 40, workerFactory: () => { const w = new FakeWorker(); workers.push(w); return w; } });
    await pool.run({ code: "1" });
    expect(workers).toHaveLength(1);
    expect(workers[0]?.alive).toBe(true);
    await sleep(150);
    expect(workers[0]?.alive).toBe(false);
    expect(workers[0]?.shutdowns).toBe(1);
    expect(workers[0]?.kills).toBe(1);
    expect(pool.workerPid).toBeUndefined();
    await pool.run({ code: "1" });
    expect(workers).toHaveLength(2);
    expect(workers[1]?.alive).toBe(true);
    expect(pool.stats.spawns).toBe(2);
    await pool.close();
    expect(workers[1]?.alive).toBe(false);
  });

  it("never closes the worker while a probe is running or queued, and restarts the idle clock after each probe", async () => {
    const workers: FakeWorker[] = [];
    const pool = new PooledProbeRunner({ idleCloseMs: 30, workerFactory: () => { const w = new FakeWorker(120); workers.push(w); return w; } });
    const first = pool.run({ code: "1" });
    const second = pool.run({ code: "2" });
    await Promise.all([first, second]);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.alive).toBe(true);
    await sleep(25);
    expect(workers[0]?.alive).toBe(true); // 25 ms after the last probe: still inside the 30 ms window
    await sleep(120);
    expect(workers[0]?.alive).toBe(false);
    await pool.close();
  });

  it("a probe arriving just before the timer fires keeps the worker", async () => {
    const workers: FakeWorker[] = [];
    const pool = new PooledProbeRunner({ idleCloseMs: 60, workerFactory: () => { const w = new FakeWorker(); workers.push(w); return w; } });
    for (let i = 0; i < 4; i++) {
      await pool.run({ code: "1" });
      await sleep(30);
    }
    expect(workers).toHaveLength(1);
    expect(workers[0]?.alive).toBe(true);
    await pool.close();
    expect(workers[0]?.alive).toBe(false);
  });

  it("is off by default: an idle worker stays up until close()", async () => {
    const workers: FakeWorker[] = [];
    const pool = new PooledProbeRunner({ workerFactory: () => { const w = new FakeWorker(); workers.push(w); return w; } });
    await pool.run({ code: "1" });
    await sleep(120);
    expect(workers[0]?.alive).toBe(true);
    await pool.close();
    expect(workers[0]?.alive).toBe(false);
  });

  it("close() during an idle shutdown waits for that worker to be gone", async () => {
    const workers: FakeWorker[] = [];
    const pool = new PooledProbeRunner({ idleCloseMs: 20, workerFactory: () => { const w = new FakeWorker(0, 150); workers.push(w); return w; } });
    await pool.run({ code: "1" });
    await sleep(60); // the idle timer fired and the 150 ms graceful shutdown is in progress
    expect(workers[0]?.shutdowns).toBe(1);
    expect(workers[0]?.alive).toBe(true);
    await pool.close();
    expect(workers[0]?.alive).toBe(false);
    expect(workers[0]?.kills).toBe(1);
  });

  it("a real worker process is gone after the idle time (no leaked process)", async () => {
    const pool = new PooledProbeRunner({ idleCloseMs: 150 });
    await pool.run({ code: "1 + 1" });
    const pid = pool.workerPid;
    expect(pid).toBeTypeOf("number");
    const alive = (p: number): boolean => { try { process.kill(p, 0); return true; } catch { return false; } };
    expect(alive(pid as number)).toBe(true);
    const deadline = Date.now() + 5000;
    while (alive(pid as number) && Date.now() < deadline) await sleep(50);
    expect(alive(pid as number)).toBe(false);
    expect(pool.workerPid).toBeUndefined();
    const again = await pool.run({ code: "2 + 2" });
    expect(again.output).toBe(4);
    await pool.close();
  });
});

describe("compiled worker (dist/worker.js)", () => {
  const repo = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const outDir = nodePath.join(repo, "dist-v23-test");
  afterAll(() => fs.rmSync(outDir, { recursive: true, force: true }));

  it("compiledWorkerIsFresh: a build newer than every sandbox source is used, a stale one is not", () => {
    const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "lz-fresh-"));
    try {
      const src = nodePath.join(dir, "sandbox");
      fs.mkdirSync(nodePath.join(src, "shims"), { recursive: true });
      fs.writeFileSync(nodePath.join(src, "worker.ts"), "export {};");
      fs.writeFileSync(nodePath.join(src, "shims", "fs.ts"), "export {};");
      const compiled = nodePath.join(dir, "worker.js");
      expect(compiledWorkerIsFresh(compiled, src)).toBe(false); // no build yet
      fs.writeFileSync(compiled, "");
      const now = Date.now() / 1000;
      fs.utimesSync(nodePath.join(src, "worker.ts"), now - 20, now - 20);
      fs.utimesSync(nodePath.join(src, "shims", "fs.ts"), now - 20, now - 20);
      fs.utimesSync(compiled, now - 10, now - 10);
      expect(compiledWorkerIsFresh(compiled, src)).toBe(true);
      fs.utimesSync(nodePath.join(src, "shims", "fs.ts"), now, now); // a shim edited after the build
      expect(compiledWorkerIsFresh(compiled, src)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolveWorkerPath returns an existing worker file", () => {
    const resolved = resolveWorkerPath();
    expect(fs.existsSync(resolved)).toBe(true);
    expect(resolved).toMatch(/worker\.(js|ts)$/);
  });

  it("tsc -p tsconfig.worker.json compiles worker.ts to plain JavaScript that answers a probe under plain node (no tsx)", async () => {
    const tsc = nodePath.join(repo, "node_modules", "typescript", "bin", "tsc");
    const build = spawnSync(process.execPath, [tsc, "-p", "tsconfig.worker.json", "--outDir", outDir], { cwd: repo, encoding: "utf8" });
    expect(build.status, build.stdout + build.stderr).toBe(0);
    const entry = nodePath.join(outDir, "worker.js");
    expect(fs.existsSync(entry)).toBe(true);
    expect(fs.existsSync(nodePath.join(outDir, "worker.d.ts"))).toBe(false);
    const client = new SandboxClient(entry, { execArgv: ["--max-old-space-size=256"], pipeStderr: false });
    await client.spawn();
    try {
      const res = await client.probe({ code: "6 * 7" });
      expect(res.output).toBe(42);
    } finally {
      await client.kill();
    }
    expect(client.isAlive).toBe(false);
  }, 60_000);
});
