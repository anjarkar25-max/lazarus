import { createHash, createPublicKey } from "node:crypto";
import { z } from "zod";
import { CertificatePayloadSchema, type CertificatePayload } from "../exporter/cert-crypto.js";

// V33 PR Proof Shield: the pure helpers behind the Executive Scorecard's GitHub PR block and the shareable `?verify=` permalink.
// public/index.html carries a browser twin of these functions (lz-v33-core); a test keeps the two identical.

export const PERMALINK_ORIGIN = "https://lazarus-yf0a.onrender.com/";
/** The longest `?verify=` value accepted, in characters. */
export const MAX_TOKEN_LENGTH = 8192;
const MAX_SIGNATURE_B64 = 200;
const MAX_PEM = 600;

export interface Attestation {
  readonly v: 1;
  readonly payload: CertificatePayload;
  readonly signatureB64: string;
  readonly publicKeyPem: string;
}

export type DecodeResult = { readonly ok: true; readonly attestation: Attestation } | { readonly ok: false; readonly reason: string };

const AttestationSchema = z
  .object({
    v: z.literal(1),
    payload: CertificatePayloadSchema,
    signatureB64: z.string().min(1).max(MAX_SIGNATURE_B64).regex(/^[A-Za-z0-9+/]+={0,2}$/),
    publicKeyPem: z.string().min(1).max(MAX_PEM).regex(/^-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----\s*$/),
  })
  .strict();

/** The signed attestation as a base64url token (UTF-8 JSON, no padding). */
export function encodeAttestation(a: { payload: CertificatePayload; signatureB64: string; publicKeyPem: string }): string {
  const body: Attestation = { v: 1, payload: a.payload, signatureB64: a.signatureB64, publicKeyPem: a.publicKeyPem };
  return Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
}

export function buildPermalink(a: { payload: CertificatePayload; signatureB64: string; publicKeyPem: string }): string {
  return `${PERMALINK_ORIGIN}?verify=${encodeAttestation(a)}`;
}

/** Validates an untrusted `?verify=` value. Never throws. */
export function decodePermalink(token: unknown): DecodeResult {
  if (typeof token !== "string" || token.length === 0) return { ok: false, reason: "The verification link is empty." };
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: `The verification link is larger than ${MAX_TOKEN_LENGTH} characters.` };
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return { ok: false, reason: "The verification link is not base64url." };
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "The verification link does not hold valid JSON." };
  }
  const parsed = AttestationSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "The verification link is not a Lazarus attestation." };
  return { ok: true, attestation: parsed.data };
}

/** First 16 hex characters of the SHA-256 of the key's DER (the certificate's keyId). "n/a" when the PEM is not a key. */
export function fingerprintOf(publicKeyPem: string): string {
  try {
    const der = createPublicKey(publicKeyPem).export({ type: "spki", format: "der" });
    return createHash("sha256").update(der).digest("hex").slice(0, 16);
  } catch {
    return "n/a";
  }
}

/** First 16 hex characters of the SHA-256 of the raw signature bytes. */
export function signatureHashPrefix(signatureB64: string): string {
  return createHash("sha256").update(Buffer.from(signatureB64, "base64")).digest("hex").slice(0, 16);
}

export interface ShieldInput {
  readonly payload: CertificatePayload;
  readonly fingerprint: string;
  readonly signatureHash: string;
  readonly permalink: string;
}

const isExact = (p: CertificatePayload): boolean => /^exact Object\.is parity/.test(p.paritySummary);

export function parityLabel(p: CertificatePayload): string {
  return isExact(p) ? "100/100 Object.is" : p.paritySummary;
}

export function badgeUrl(p: CertificatePayload): string {
  const message = isExact(p) ? "100% Object.is Parity" : "Signed";
  const color = isExact(p) ? "10b981" : "8b5cf6";
  const enc = (s: string): string => encodeURIComponent(s.replace(/-/g, "--").replace(/_/g, "__").replace(/ /g, "_"));
  return `https://img.shields.io/badge/${enc("Lazarus Verified")}-${enc(message)}-${color}`;
}

const cell = (s: string): string => s.replace(/[|\r\n]/g, " ");

/** The ready-to-paste GitHub PR Verification Block. A value that was not measured reads `n/a`. */
export function buildPrMarkdown(i: ShieldInput): string {
  const p = i.payload;
  const label = isExact(p) ? "Lazarus Verified: 100% Object.is Parity" : "Lazarus Verified: Ed25519 Signed";
  const branches = p.branchesHit !== undefined && p.branchesTotal !== undefined ? `${p.branchesHit}/${p.branchesTotal}` : "n/a";
  const tsc = p.tscStrictErrors === null ? "n/a" : String(p.tscStrictErrors);
  return [
    "### Lazarus Verification",
    "",
    `![${label}](${badgeUrl(p)})`,
    "",
    "| Check | Result |",
    "| --- | --- |",
    `| Parity Score | ${cell(parityLabel(p))} |`,
    `| Strict TS Errors | ${tsc} |`,
    `| Branches Covered | ${branches} |`,
    `| Ed25519 Key Fingerprint | \`${cell(i.fingerprint)}\` |`,
    `| Signature Hash | \`${cell(i.signatureHash)}\` |`,
    "",
    `[Verify this proof in your browser (Ed25519, WebCrypto, no upload)](${i.permalink})`,
    "",
  ].join("\n");
}
