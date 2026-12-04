import * as fs from "node:fs";
import * as nodePath from "node:path";
import * as vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { signCertificate } from "../../exporter/cert-crypto.js";
import {
  MAX_TOKEN_LENGTH,
  buildPermalink,
  buildPrMarkdown,
  decodePermalink,
  encodeAttestation,
  fingerprintOf,
  signatureHashPrefix,
} from "../pr-proof-shield.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";

// V33 PR Proof Shield: Markdown block, base64url permalink, malformed ?verify= safety and UI wiring.
const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");

const block = signCertificate({
  legacySource: "var a = 1;",
  resurrectedSource: "export const a = 1;",
  paritySummary: "exact Object.is parity, 100 fuzz runs, 1 attempt",
  mutantsKilled: null,
  tscStrictErrors: 0,
  branchCoverage: { hit: 7, total: 8 },
});
const att = { payload: block.payload, signatureB64: block.signatureB64, publicKeyPem: block.publicKeyPem };
const shield = () => ({ payload: block.payload, fingerprint: fingerprintOf(block.publicKeyPem), signatureHash: signatureHashPrefix(block.signatureB64), permalink: buildPermalink(att) });

describe("Markdown generation", () => {
  it("contains the badge, table rows, fingerprint, signature prefix and permalink", () => {
    const md = buildPrMarkdown(shield());
    expect(md).toContain("![Lazarus Verified: 100% Object.is Parity](https://img.shields.io/badge/Lazarus_Verified-100%25_Object.is_Parity-10b981)");
    expect(md).toContain("| Parity Score | 100/100 Object.is |");
    expect(md).toContain("| Strict TS Errors | 0 |");
    expect(md).toContain("| Branches Covered | 7/8 |");
    expect(md).toContain(`\`${block.keyId}\``);
    expect(md).toContain(`\`${signatureHashPrefix(block.signatureB64)}\``);
    expect(md).toContain("(https://lazarus-yf0a.onrender.com/?verify=");
  });
  it("reports n/a for unmeasured values and never claims 100/100 for a non-exact run", () => {
    const p = { ...block.payload, paritySummary: "partial parity", tscStrictErrors: null };
    delete (p as { branchesHit?: number }).branchesHit;
    const md = buildPrMarkdown({ ...shield(), payload: p });
    expect(md).toContain("| Branches Covered | n/a |");
    expect(md).toContain("| Strict TS Errors | n/a |");
    expect(md).not.toContain("100/100");
    expect(md).toContain("Ed25519 Signed");
  });
});

describe("permalink", () => {
  it("round-trips the attestation through base64url", () => {
    const link = buildPermalink(att);
    const token = link.split("?verify=")[1] ?? "";
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    const res = decodePermalink(token);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.attestation.payload).toEqual(block.payload);
  });
  it("matches the fingerprint of the signer", () => {
    expect(fingerprintOf(block.publicKeyPem)).toBe(block.keyId);
    expect(fingerprintOf("nope")).toBe("n/a");
  });
});

describe("malformed ?verify= values never throw", () => {
  const enc = (v: unknown): string => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");
  const bad: unknown[] = [
    undefined, null, 42, "", "***", "a".repeat(MAX_TOKEN_LENGTH + 1), "e30", enc([]), enc({ v: 2, ...att }), enc({ v: 1, ...att, extra: 1 }),
    enc({ v: 1, ...att, payload: { ...att.payload, legacySha256: "xyz" } }), enc({ v: 1, ...att, signatureB64: "!!" }), enc({ v: 1, ...att, publicKeyPem: "<script>" }),
    Buffer.from("not json", "utf8").toString("base64url"),
  ];
  it.each(bad.map((b, i) => [i, b] as const))("rejects case %i", (_i, value) => {
    const res = decodePermalink(value);
    expect(res.ok).toBe(false);
  });
  it("accepts a token exactly at a valid shape", () => {
    expect(decodePermalink(encodeAttestation(att)).ok).toBe(true);
  });
});

// The browser twin: evaluate the lz-v33-core block and compare it with the TypeScript helper.
describe("page twin parity", () => {
  const start = html.indexOf("/* lz-v33-core:start */");
  const end = html.indexOf("/* lz-v33-core:end */");
  const core = html.slice(start, end);
  const sandbox: Record<string, unknown> = { TextEncoder, TextDecoder, btoa, atob, encodeURIComponent, JSON, Object, Uint8Array, String, isFinite, Array };
  vm.createContext(sandbox);
  vm.runInContext(`${core}\nthis.api = { buildPermalink, decodePermalink, buildPrMarkdown };`, sandbox);
  const api = sandbox["api"] as {
    buildPermalink: (a: typeof att) => string;
    decodePermalink: (t: string) => { ok: boolean; reason?: string };
    buildPrMarkdown: (i: ReturnType<typeof shield>) => string;
  };
  it("builds the same permalink and Markdown", () => {
    expect(api.buildPermalink(att)).toBe(buildPermalink(att));
    expect(api.buildPrMarkdown(shield())).toBe(buildPrMarkdown(shield()));
  });
  it("decodes and rejects the same way", () => {
    expect(api.decodePermalink(encodeAttestation(att)).ok).toBe(true);
    for (const t of ["", "***", "e30", "a".repeat(MAX_TOKEN_LENGTH + 1), Buffer.from("zzz").toString("base64url")]) {
      expect(api.decodePermalink(t).ok).toBe(false);
    }
  });
});

describe("Ed25519 attestation check in the page", () => {
  it("verifies a real signature and flags a tampered payload", async () => {
    const fnSrc = /async function lzVerifyAttestation[\s\S]*?\n {2}\}\n/.exec(html)?.[0] ?? "";
    expect(fnSrc).not.toBe("");
    const pemSrc = [/function lzPemToDer[\s\S]*?\n {2}\}\n/, /function lzHex[^\n]*\n/, /function lzBase64ToBytes[\s\S]*?\n {2}\}\n/, /function lzCanonicalPayload[\s\S]*?\n {2}\}\n/, /function lzPayloadOk[\s\S]*?\n {2}\}\n/]
      .map((r) => r.exec(html)?.[0] ?? "").join("\n");
    const sandbox: Record<string, unknown> = { TextEncoder, Uint8Array, Object, JSON, String, Array, LZ_B64: "" };
    vm.createContext(sandbox);
    vm.runInContext(`var LZ_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";\n${pemSrc}\n${fnSrc}\nthis.fn = lzVerifyAttestation;`, sandbox);
    const fn = sandbox["fn"] as (s: typeof globalThis.crypto.subtle, sig: typeof att) => Promise<{ valid?: boolean; supported: boolean }>;
    const subtle = globalThis.crypto.subtle;
    expect((await fn(subtle, att)).valid).toBe(true);
    expect((await fn(subtle, { ...att, payload: { ...att.payload, tscStrictErrors: 5 } })).valid).toBe(false);
  });
});

describe("UI wiring", () => {
  it("adds #prShieldCard with both buttons inside the Executive Scorecard modal", () => {
    const modal = html.slice(html.indexOf('id="scorecardModal"'), html.indexOf('id="cmdPaletteScrim"'));
    expect(modal).toContain('id="prShieldCard"');
    expect(modal).toContain(">Copy GitHub PR Markdown</button>");
    expect(modal).toContain(">Copy Verification Permalink</button>");
    expect(modal).toContain('id="scorecardMdBtn"');
  });
  it("shows Copied! feedback, hydrates ?verify= and stays textContent-only", () => {
    const s = html.slice(html.indexOf("/* lz-v33:start */"), html.indexOf("/* lz-v33:end */"));
    expect(s).toContain('"Copied!"');
    expect(s).toContain('.get("verify")');
    expect(s).toContain("verifyAttestation");
    expect(s).not.toMatch(/innerHTML|eval\(|new Function/);
  });
  it("keeps the three tabs and existing selectors", () => {
    expect((html.match(/data-studio-tab="/g) ?? []).length).toBeGreaterThanOrEqual(3);
    for (const id of ["scorecardModal", "verifyDrawer", "verifyResult", "edgeDuelCard", "scorecardMdBtn"]) expect(html).toContain(`id="${id}"`);
  });
  it("pins the spec count and header badge to 44", () => {
    expect(SPEC_COUNT).toBe(44);
    expect(html).toContain(SPEC_BADGE);
    expect(SPEC_BADGE).toContain("44 Kiro Specs");
  });
});
