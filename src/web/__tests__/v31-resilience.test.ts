import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createWebServer } from "../server.js";

const html = fs.readFileSync(path.resolve(process.cwd(), "public/index.html"), "utf8");
const block = html.slice(html.indexOf("/* lz-resilient:start */"), html.indexOf("/* lz-resilient:end */"));

type Deps = {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  setTimeout: (f: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  onWait: (n: number, max: number) => void;
  onClear: () => void;
};
type ResilientFetch = (input: string, init?: RequestInit) => Promise<Response>;

function load(): (deps: Deps) => ResilientFetch {
  const ctx: Record<string, unknown> = { AbortController, DOMException, Promise };
  vm.createContext(ctx);
  vm.runInContext(`${block}\nthis.factory = lzResilientFetch;`, ctx);
  return ctx.factory as (deps: Deps) => ResilientFetch;
}

function makeDeps(fetchImpl: Deps["fetch"]): { deps: Deps; waits: string[]; clears: number[] } {
  const waits: string[] = [];
  const clears: number[] = [0];
  const deps: Deps = {
    fetch: fetchImpl,
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    onWait: (n, max) => waits.push(`${n}/${max}`),
    onClear: () => { clears[0] = (clears[0] ?? 0) + 1; },
  };
  return { deps, waits, clears };
}

const res = (status: number): Response => new Response("{}", { status });

describe("resilientFetch", () => {
  afterEach(() => vi.useRealTimers());

  it("recovers from 503 -> 200 with a 3s backoff and shows the banner", async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    const { deps, waits, clears } = makeDeps(async () => { calls.push(Date.now()); return calls.length === 1 ? res(503) : res(200); });
    const p = load()(deps)("/api/resurrect");
    await vi.advanceTimersByTimeAsync(3000);
    const out = await p;
    expect(out.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[1]! - calls[0]!).toBe(3000);
    expect(waits).toEqual(["1/3"]);
    expect(clears[0]).toBe(1);
  });

  it("retries a 45s timeout, then succeeds", async () => {
    vi.useFakeTimers();
    let n = 0;
    const { deps, waits } = makeDeps((_u, init) => {
      n++;
      if (n > 1) return Promise.resolve(res(200));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    });
    const p = load()(deps)("/api/probe");
    await vi.advanceTimersByTimeAsync(3500);
    expect(waits).toEqual(["1/3"]); // slow first byte banner
    await vi.advanceTimersByTimeAsync(45000 - 3500 + 3000);
    expect((await p).status).toBe(200);
    expect(n).toBe(2);
  });

  it("uses 3s, 6s, 10s backoff and throws the network error only after 3 retries", async () => {
    vi.useFakeTimers();
    const stamps: number[] = [];
    const { deps, waits, clears } = makeDeps(async () => { stamps.push(Date.now()); throw new TypeError("fetch failed"); });
    const p = load()(deps)("/api/redteam");
    const settled = p.then(() => "ok", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(19000);
    expect(await settled).toBe("fetch failed");
    expect(stamps.map((t) => t - stamps[0]!)).toEqual([0, 3000, 9000, 19000]);
    expect(waits).toEqual(["1/3", "2/3", "3/3"]);
    expect(clears[0]).toBe(1);
  });

  it("returns the last 503 response when retries are exhausted and does not retry 4xx", async () => {
    vi.useFakeTimers();
    const a = makeDeps(async () => res(503));
    const p = load()(a.deps)("/api/x");
    await vi.advanceTimersByTimeAsync(19000);
    expect((await p).status).toBe(503);
    let n = 0;
    const b = makeDeps(async () => { n++; return res(400); });
    expect((await load()(b.deps)("/api/x")).status).toBe(400);
    expect(n).toBe(1);
  });

  it("does not retry a caller-initiated abort", async () => {
    let n = 0;
    const ctl = new AbortController();
    const { deps } = makeDeps(async () => {
      n++;
      ctl.abort();
      throw new DOMException("aborted", "AbortError");
    });
    await expect(load()(deps)("/api/x", { signal: ctl.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(n).toBe(1);
  });
});

describe("page wiring", () => {
  it("ships the banner text, ribbon steps, warmup ping and keeps existing IDs", () => {
    expect(html).toContain("Waking up isolated execution sandbox on Render... (Attempt ");
    expect(html).toContain("1. Pick or Paste Legacy JS");
    expect(html).toContain("2. Prove &amp; Self-Heal (Object.is)");
    expect(html).toContain("3. Ship PR / Handoff to Kiro Crew");
    expect(html).toContain('rawFetch("/health"');
    for (const id of ["runBtn", "exportBtn", "legacyCode", "downloadZipBtn", "openSpecimenCrewBtn"]) expect(html).toContain(`id="${id}"`);
  });
});

describe("GET /health", () => {
  let server: ReturnType<typeof createWebServer>;
  let baseUrl = "";
  beforeAll(async () => {
    server = createWebServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

  it("returns ok, uptime, engine and CORS", async () => {
    const r = await fetch(`${baseUrl}/health`);
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const body = (await r.json()) as { status: string; uptime: number; engine: string };
    expect(body.status).toBe("ok");
    expect(body.engine).toBe("lazarus");
    expect(typeof body.uptime).toBe("number");
  });
});
