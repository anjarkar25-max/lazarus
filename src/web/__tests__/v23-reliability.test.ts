// V23 R1: resurrection semaphore, disconnect cancellation, MAX_CODE_CHARS on /api/resurrect, idle pools, and the gate workflow on /api/audit-sarif.
import * as fs from "node:fs";
import type { AddressInfo } from "node:net";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ResurrectionOrchestrator } from "../../crew/orchestrator.js";
import { renderGateWorkflow } from "../../exporter/bundle.js";
import { POOL_IDLE_CLOSE_MS, createResurrectGate, createWebServer, resolveMaxResurrect, type WebServerOptions } from "../server.js";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "../../..");
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const HALVE = "var half = (n / 2) | 0; half;";

async function withServer<T>(options: WebServerOptions, fn: (base: string) => Promise<T>): Promise<T> {
  const server = createWebServer(options);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}
const frames = (text: string): Array<Record<string, unknown>> => text.split("\n\n").filter((f) => f.startsWith("data: ")).map((f) => JSON.parse(f.slice(6)) as Record<string, unknown>);
const resurrect = (base: string, extra: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Response> =>
  fetch(`${base}/api/resurrect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "halve", legacyCode: HALVE, schema: { n: "integer" }, fuzzRuns: 20, ...extra }), ...(signal !== undefined ? { signal } : {}) });

describe("LAZARUS_MAX_RESURRECT", () => {
  it("defaults to 1 on Render and 2 elsewhere, and accepts a positive integer", () => {
    expect(resolveMaxResurrect({})).toBe(2);
    expect(resolveMaxResurrect({ RENDER: "true" })).toBe(1);
    expect(resolveMaxResurrect({ RENDER: "" })).toBe(2);
    expect(resolveMaxResurrect({ RENDER: "true", LAZARUS_MAX_RESURRECT: "3" })).toBe(3);
    expect(resolveMaxResurrect({ LAZARUS_MAX_RESURRECT: "1" })).toBe(1);
    for (const bad of ["0", "-2", "1.5", "abc", ""]) expect(resolveMaxResurrect({ LAZARUS_MAX_RESURRECT: bad }), bad).toBe(2);
    expect(resolveMaxResurrect({ RENDER: "1", LAZARUS_MAX_RESURRECT: "0" })).toBe(1);
  });
});

describe("createResurrectGate (the semaphore)", () => {
  it("lets `max` runs in, queues the rest in order with their position, and frees a slot on release", async () => {
    const gate = createResurrectGate(1);
    const waits: number[] = [];
    const a = await gate.acquire(() => waits.push(0), () => false);
    expect(a).not.toBeNull();
    expect([gate.active, gate.waiting]).toEqual([1, 0]);
    const order: string[] = [];
    const b = gate.acquire((p) => waits.push(p), () => false).then((r) => { order.push("b"); return r; });
    const c = gate.acquire((p) => waits.push(p), () => false).then((r) => { order.push("c"); return r; });
    await sleep(10);
    expect(waits).toEqual([1, 2]);
    expect([gate.active, gate.waiting, order]).toEqual([1, 2, []]);
    a?.();
    const rb = await b;
    expect(order).toEqual(["b"]);
    expect(gate.active).toBe(1);
    rb?.();
    const rc = await c;
    expect(order).toEqual(["b", "c"]);
    rc?.();
    expect([gate.active, gate.waiting]).toEqual([0, 0]);
  });

  it("allows `max` concurrent holders and never more", async () => {
    const gate = createResurrectGate(2);
    const waited: number[] = [];
    const holders = [await gate.acquire((p) => waited.push(p), () => false), await gate.acquire((p) => waited.push(p), () => false)];
    expect(waited).toEqual([]);
    let third = false;
    const t = gate.acquire((p) => waited.push(p), () => false).then(() => { third = true; });
    await sleep(10);
    expect([third, waited, gate.active]).toEqual([false, [1], 2]);
    holders[0]?.();
    await t;
    expect(third).toBe(true);
  });

  it("a waiter that disconnected leaves the queue without running and hands its slot on", async () => {
    const gate = createResurrectGate(1);
    const first = await gate.acquire(() => undefined, () => false);
    let gone = false;
    const ghost = gate.acquire(() => undefined, () => gone);
    const live = gate.acquire(() => undefined, () => false);
    gone = true;
    first?.();
    expect(await ghost).toBeNull();
    const release = await live;
    expect(release).not.toBeNull();
    expect(gate.active).toBe(1);
    release?.();
    expect(gate.active).toBe(0);
  });

  it("release is idempotent: a double release never frees a slot twice", async () => {
    const gate = createResurrectGate(1);
    const a = await gate.acquire(() => undefined, () => false);
    a?.();
    a?.();
    const b = await gate.acquire(() => undefined, () => false);
    let third = false;
    const c = gate.acquire(() => undefined, () => false).then(() => { third = true; });
    await sleep(10);
    expect(third).toBe(false);
    b?.();
    await c;
  });
});

describe("POST /api/resurrect (V23)", () => {
  it("rejects code over MAX_CODE_CHARS (64,000) with a 400 JSON error, and accepts code at the limit", async () => {
    await withServer({}, async (base) => {
      const over = await resurrect(base, { legacyCode: `// ${"x".repeat(64_000)}\n${HALVE}` });
      expect(over.status).toBe(400);
      expect(over.headers.get("content-type")).toContain("application/json");
      expect(((await over.json()) as { error: string }).error).toContain("64000");
      const at = await resurrect(base, { legacyCode: `${HALVE}${" ".repeat(64_000 - HALVE.length)}` });
      expect(at.status).toBe(200);
      expect(frames(await at.text()).some((f) => f["kind"] === "result")).toBe(true);
    });
  });

  it("queues a second run behind the first with an additive `queued` status, then runs it", async () => {
    await withServer({ maxResurrect: 1 }, async (base) => {
      const [a, b] = await Promise.all([resurrect(base, { fuzzRuns: 100 }).then((r) => r.text()), sleep(5).then(() => resurrect(base, { fuzzRuns: 100 })).then((r) => r.text())]);
      const fa = frames(a);
      const fb = frames(b);
      const queued = [...fa, ...fb].filter((f) => f["kind"] === "status");
      expect(queued).toEqual([{ kind: "status", status: "queued", position: 1 }]);
      // Both runs finish with a verified result, whichever one had to wait.
      for (const f of [fa, fb]) expect((f.find((x) => x["kind"] === "result") as { result: { success: boolean } }).result.success).toBe(true);
    });
  });

  it("emits no `queued` event when a slot is free, and stays byte-compatible for existing clients", async () => {
    await withServer({ maxResurrect: 2 }, async (base) => {
      const f = frames(await (await resurrect(base)).text());
      expect(f.some((x) => x["kind"] === "status")).toBe(false);
      expect(new Set(f.map((x) => x["kind"]))).toEqual(new Set(["event", "result"]));
    });
  });

  it("a client that disconnects mid-run skips buildExportBundle, frees its slot, and the next run starts at once", async () => {
    const settled: Array<{ cancelled: boolean; exported: boolean }> = [];
    await withServer({ maxResurrect: 1, onResurrectSettled: (info) => settled.push(info) }, async (base) => {
      const controller = new AbortController();
      const res = await resurrect(base, { fuzzRuns: 400, simulateBuggyFirstDraft: true }, controller.signal);
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      await reader.read(); // the first event (the AST scan trace) proves the run started
      controller.abort();
      await reader.read().catch(() => undefined);
      const deadline = Date.now() + 15_000;
      while (settled.length === 0 && Date.now() < deadline) await sleep(25);
      expect(settled).toEqual([{ cancelled: true, exported: false }]);
      // The slot is free again: this run is not queued.
      const next = frames(await (await resurrect(base)).text());
      expect(next.some((x) => x["kind"] === "status")).toBe(false);
      expect(next.some((x) => x["kind"] === "result")).toBe(true);
      await sleep(50);
      expect(settled[1]).toEqual({ cancelled: false, exported: true });
    });
  });

  it("a queued run that disconnects never runs", async () => {
    const settled: Array<{ cancelled: boolean; exported: boolean }> = [];
    await withServer({ maxResurrect: 1, onResurrectSettled: (info) => settled.push(info) }, async (base) => {
      const first = resurrect(base, { fuzzRuns: 300, simulateBuggyFirstDraft: true }).then((r) => r.text());
      await sleep(30);
      const controller = new AbortController();
      const second = await resurrect(base, {}, controller.signal);
      const reader = (second.body as ReadableStream<Uint8Array>).getReader();
      const queued = new TextDecoder().decode((await reader.read()).value);
      expect(queued).toContain('"status":"queued"');
      controller.abort();
      await reader.read().catch(() => undefined);
      const firstFrames = frames(await first);
      expect(firstFrames.some((f) => f["kind"] === "result")).toBe(true);
      const deadline = Date.now() + 15_000;
      while (settled.length < 2 && Date.now() < deadline) await sleep(25);
      expect(settled.map((s) => s.cancelled).sort()).toEqual([false, true]);
      expect(settled.find((s) => s.cancelled)?.exported).toBe(false);
    });
  });
});

describe("the orchestrator's shouldCancel", () => {
  it("skips the branch-coverage pass once the caller disconnected, and still measures it otherwise", async () => {
    const code = "var r = n > 0 ? 1 : 2; r;";
    const run = (shouldCancel?: () => boolean) =>
      new ResurrectionOrchestrator().resurrect({ name: "sign", legacyCode: code, schema: { n: "integer" }, fuzzRuns: 20, branchCoverage: true, ...(shouldCancel !== undefined ? { shouldCancel } : {}) });
    const normal = await run();
    expect(normal.success).toBe(true);
    expect(normal.branchCoverage?.totalBranches ?? 0).toBeGreaterThan(0);
    const cancelled = await run(() => true);
    expect(cancelled.success).toBe(true);
    expect(cancelled.branchCoverage).toBeUndefined();
  });
});
describe("idle sandbox pools", () => {
  it("closes every lazily created pool after 60 seconds (an option the server passes to each one)", () => {
    expect(POOL_IDLE_CLOSE_MS).toBe(60_000);
    const source = fs.readFileSync(nodePath.join(root, "src", "web", "server.ts"), "utf8");
    const lazy = [...source.matchAll(/\?\?= new PooledProbeRunner\(([^)]*)\)/g)].map((m) => m[1] ?? "");
    // probe x2, audit x2, naive x2, gauntlet x2, perf x2, red-team x1, duel x1
    expect(lazy).toHaveLength(12);
    for (const args of lazy) expect(args).toContain("idleCloseMs");
    expect(source).toContain("options.idleCloseMs ?? POOL_IDLE_CLOSE_MS");
  });
});

describe("POST /api/audit-sarif returns the gate workflow", () => {
  it("adds gateWorkflow (lazarus-gate.yml) next to the SARIF, for code and for an example", async () => {
    await withServer({}, async (base) => {
      const post = (body: unknown): Promise<Response> => fetch(`${base}/api/audit-sarif`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const code = (await (await post({ code: "var a = (x / 2) | 0;" })).json()) as { gateWorkflow: string; sarif: { version: string } };
      expect(code.sarif.version).toBe("2.1.0");
      expect(code.gateWorkflow).toBe(renderGateWorkflow());
      expect(code.gateWorkflow).toContain("--fail-on high");
      const example = (await (await post({ example: "legacy-circular-ledger" })).json()) as { gateWorkflow: string };
      expect(example.gateWorkflow).toBe(renderGateWorkflow());
    });
  });
});
