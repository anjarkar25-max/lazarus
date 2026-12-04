import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebServer } from "../server.js";

describe("POST /api/policy-report", () => {
  const server = createWebServer();
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const post = (body: unknown): Promise<Response> => fetch(`${base}/api/policy-report`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("defaults to drop-in and reports MANUAL_REVIEW", async () => {
    const res = await post({ legacyCode: "eval('1');" });
    expect(res.status).toBe(200);
    const j = (await res.json()) as { policy: string; hardening: unknown[]; manualReview: { kind: string }[] };
    expect(j.policy).toBe("drop-in");
    expect(j.hardening).toEqual([]);
    expect(j.manualReview.map((w) => w.kind)).toEqual(["eval"]);
  });
  it("returns hardening for the hardened policy", async () => {
    const j = (await (await post({ legacyCode: "function f(s, n) { return s.repeat(n); }", policy: "hardened" })).json()) as { hardening: { kind: string }[] };
    expect(j.hardening.map((f) => f.kind)).toEqual(["negative-repeat"]);
  });
  it("rejects an unknown policy and extra keys with 400", async () => {
    expect((await post({ legacyCode: "x", policy: "yolo" })).status).toBe(400);
    expect((await post({ legacyCode: "x", extra: 1 })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });
});
