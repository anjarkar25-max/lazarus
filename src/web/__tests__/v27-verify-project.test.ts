import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeSharedTsVerifier } from "../../crew/ts-verifier.js";
import { createZip, readZip } from "../../exporter/zip.js";
import { createWebServer } from "../server.js";

const server = createWebServer();
let baseUrl = "";
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  await closeSharedTsVerifier();
});

interface VerifyReply { kind?: string; valid?: boolean; reason?: string; sourceFiles?: string[]; hasMigrationPlan?: boolean; hasReport?: boolean; note?: string; entries?: string[]; bytes?: number }
const postZip = async (body: Buffer): Promise<{ status: number; json: VerifyReply }> => {
  const res = await fetch(`${baseUrl}/api/verify-bundle`, { method: "POST", headers: { "Content-Type": "application/zip" }, body: Buffer.from(body) });
  return { status: res.status, json: (await res.json()) as VerifyReply };
};

describe("POST /api/verify-bundle with a Tab 2 project archive (V27)", () => {
  const project = createZip([
    { name: "MIGRATION_PLAN.md", data: "# Migration plan" },
    { name: "RESURRECTION_REPORT.html", data: "<html></html>" },
    { name: "src/index.ts", data: "export const a = 1;\n" },
    { name: "src/util.ts", data: "export const b = 2;\n" },
    { name: "legacy/index.js", data: "exports.a = 1;\n" },
  ]);

  it("answers a calm project-archive description with no valid flag and no tamper wording", async () => {
    const r = await postZip(project);
    expect(r.status).toBe(200);
    expect(r.json.kind).toBe("project-archive");
    expect(r.json.valid).toBeUndefined();
    expect(r.json.sourceFiles).toEqual(["src/index.ts", "src/util.ts"]);
    expect(r.json.hasMigrationPlan).toBe(true);
    expect(r.json.hasReport).toBe(true);
    expect(r.json.note).toContain("Ed25519");
    expect(JSON.stringify(r.json)).not.toMatch(/tamper/i);
    expect(r.json.bytes).toBe(project.length);
  });

  it("still fails a tampered signed single-file bundle, and a bundle whose certificate was removed", async () => {
    const res = await fetch(`${baseUrl}/api/export-zip`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ specimenName: "half", legacyCode: "function half(n) { return (n / 2) | 0; }", modernCode: "Math.trunc(n / 2) || 0", schema: { n: "integer" }, fuzzRuns: 100 }) });
    expect(res.status).toBe(200);
    const signed = readZip(Buffer.from(await res.arrayBuffer()));
    const names = signed.map((e) => e.name);
    expect(names).toContain("certificate.json");
    const flipped = createZip(signed.map((e) => (e.name === "resurrected.ts" ? { name: e.name, data: `${e.data.toString("utf8")}// tampered\n` } : { name: e.name, data: e.data })));
    const tampered = await postZip(flipped);
    expect(tampered.json.kind).toBeUndefined();
    expect(tampered.json.valid).toBe(false);
    const noCert = await postZip(createZip(signed.filter((e) => e.name !== "certificate.json").map((e) => ({ name: e.name, data: e.data }))));
    expect(noCert.json.kind).toBeUndefined();
    expect(noCert.json.valid).toBe(false);
  }, 60_000);

  it("never lets a project-shaped archive that contains certificate.json skip the signature check", async () => {
    const r = await postZip(createZip([{ name: "MIGRATION_PLAN.md", data: "x" }, { name: "RESURRECTION_REPORT.html", data: "x" }, { name: "src/a.ts", data: "x" }, { name: "certificate.json", data: "{}" }]));
    expect(r.json.kind).toBeUndefined();
    expect(r.json.valid).toBe(false);
  });
});
