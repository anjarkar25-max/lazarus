import { validateAndNormalizeGitHubUrl, fetchGitHubSpecimen } from "../importer/github.js";
import { bundleToZipEntries, generateResurrectionBundle, sanitizeIdentifier, TARGET_FILES, type OutputTarget } from "../exporter/bundle.js";
import { compareRuntimeAst } from "../crew/ts-emit.js";
import { createZip } from "../exporter/zip.js";
import { generateVerifiedBundle, type TypecheckReport, type VerifiedBundle } from "../exporter/verified-bundle.js";
import { closeSharedTsVerifier, describeTypecheck, verifyStrictTypeScript } from "../crew/ts-verifier.js";
import { TRACE_TOOLS, type WireTrace } from "../crew/orchestrator.js";
import { plural } from "../text/plural.js";
import { RedTeamBodySchema, runRedTeam } from "../sandbox/redteam.js";
import { randomInt, randomUUID } from "node:crypto";
import { planMigrationWaves } from "../crew/migration-waves.js";
import { resurrectGraph, type GraphProgress, type GraphResurrectionResult } from "../crew/graph-resurrector.js";
import { buildGraphBundle, graphBundleZip, type GraphBundle } from "../exporter/graph-bundle.js";
import { validateVirtualFiles } from "../sandbox/virtual-fs.js";
import { runMutationAudit } from "../crew/mutation-audit.js";
import { naiveRefactor } from "../crew/naive-refactor.js";
import { GRAVEYARD_CLASSICS, summarizeClassic } from "../crew/graveyard-classics.js";
import { DUEL_RELICS, DuelBodySchema, runDuel } from "../crew/edge-duel.js";
import { completePipeline } from "../crew/pipeline-stages.js";
import { EdgeGauntletBodySchema, EdgeGauntletError, prepareEdgeGauntlet, runEdgeGauntlet } from "../crew/edge-gauntlet.js";
import { buildExportReport, parseReportExtras } from "../exporter/export-report.js";
import { REPORT_FILE } from "../exporter/html-report.js";
import { PERF_PROBE_TIMEOUT_MS, PerfParityBodySchema, PerfParityError, runPerfParity } from "../crew/perf-parity.js";
import { buildLegacyHarness, buildModernHarness, detectErrorFirst, literalExamples, stripAsyncTypes, type ErrorFirstFunction } from "../crew/async-callback.js";
import { buildPromiseHarness, detectPromiseChain } from "../crew/es5-idioms.js";
import { AuditSarifBodySchema, AuditSarifError, debtOfSources, runAuditSarif } from "./audit-sarif.js";
import { generateAsyncVerifiedBundle } from "../exporter/async-bundle.js";
import { renderType, type TypeSignature } from "../crew/type-alchemist.js";
import { mineLegacyTypes, refineSignature, summarizeTypeInference, type RefinedSignature, type TypeInference } from "../crew/ts-emit.js";
import { measureBranchCoverage, type BranchCoverage } from "../crew/branch-coverage.js";
import { runRedosProof } from "../crew/redos-proof.js";
import { formatInputs, formatOutcome } from "../crew/exact-format.js";
import { DifferentialFuzzer } from "../fuzzer/differential.js";
import { inferSignature, parseSignature, renderSignature, widenReturn } from "../crew/type-alchemist.js";
import { scanLegacyAst } from "../sandbox/ast-scanner.js";
import { detectProjectArchive } from "../exporter/project-archive.js";
import { buildCertificateJson, embedSignatureInSvg, SIGNED_SUBJECT_FILE, signCertificate, verifyCertificate, verifyBundleZip, CERTIFICATE_JSON_FILE, type SignatureBlock } from "../exporter/cert-crypto.js";
import { generateCertificate, renderCertificateSvg, sanitizeProvenance, sha256Hex, type CertificateInput } from "../exporter/certificate.js";
import { readKiroDna, resolveKiroDocument, SPEC_DOCUMENTS } from "./kiro-dna.js";
import { describePaste } from "./smart-paste.js";
import { buildGitHubPrSummary } from "../exporter/pr-summary.js";
import { importNpmPackage, NpmImportError, statusFor, type FetchLike } from "../importer/npm.js";
import { GitHubDirError, importGitHubFolder, statusForGitHubDir } from "../importer/github-dir.js";
import type { ResurrectionResult } from "../crew/types.js";
import { readHeaderLevels } from "../crew/ast-modernizer.js";
import { listModuleFunctions, mergeLevels, resurrectModule } from "../crew/module-resurrection.js";
import { SandboxError } from "../sandbox/errors.js";
import { PooledProbeRunner } from "../sandbox/pool.js";
import { decodeTagged, describeValue } from "../sandbox/tagged.js";
import { areOutputsEquivalent } from "../fuzzer/differential.js";
import * as fs from "node:fs";
import * as http from "node:http";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { buildPolicyReport } from "../sandbox/hardening-policy.js";
import { ResurrectionOrchestrator } from "../crew/orchestrator.js";
import { toEsmModule } from "../crew/esm-export.js";
import { DeterministicModernizer } from "../crew/synthesizer.js";
import type { CodeSynthesizer, CrewEvent, ResurrectionRequest } from "../crew/types.js";
import type { InputSchema } from "../fuzzer/types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = nodePath.dirname(__filename);
const publicDir = nodePath.resolve(__dirname, "../../public");
const examplesDir = nodePath.resolve(__dirname, "../../examples");
/** Largest `.zip` POST /api/verify-bundle reads, and the caps on what it inflates. */
export const VERIFY_BUNDLE_MAX_BYTES = 4 * 1024 * 1024;
export const VERIFY_BUNDLE_LIMITS = { maxEntryBytes: 2 * 1024 * 1024, maxTotalBytes: 8 * 1024 * 1024, maxEntries: 64 } as const;

/** Warm sandbox workers make deep live fuzzing cheap; a full resurrection stays well under 3 s. */
export const DEFAULT_LIVE_FUZZ_RUNS = 100;
export const MAX_LIVE_FUZZ_RUNS = 150;

// ---------------------------------------------------------------------------
// POST /api/probe: run one custom input through legacy and resurrected code
// ---------------------------------------------------------------------------

const MAX_CODE_CHARS = 64_000;
const MAX_BODY_BYTES = 256_000;

/** Context keys become globals in the sandbox, so they must be plain identifiers (and not internals). */
const ContextKey = z.string().regex(/^(?!__lz)[A-Za-z_$][\w$]*$/, "context keys must be plain identifiers");

export const ProbeBodySchema = z
  .object({
    legacyCode: z.string().min(1, "legacyCode is required").max(MAX_CODE_CHARS),
    /** Probe this exported function of a multi-export module (name or export name). */
    functionName: z.string().min(1).max(200).optional(),
    modernCode: z.string().min(1, "modernCode is required").max(MAX_CODE_CHARS),
    /** 3-way probe: also run the deterministic Naive AI rewrite of the legacy code (synchronous specimens only). */
    compareNaive: z.boolean().optional(),
    context: z
      .record(ContextKey, z.unknown())
      .refine((record) => Object.keys(record).length <= 32, "context may have at most 32 keys")
      .default({}),
  })
  .strict();

export const VerifyCertificateBodySchema = z
  .object({
    payload: z.record(z.string(), z.unknown()),
    signatureB64: z.string().min(1).max(200),
    publicKeyPem: z.string().min(1).max(2000),
    resurrectedCode: z.string().max(MAX_CODE_CHARS),
    /** When given, its SHA-256 must also equal payload.legacySha256. */
    legacyCode: z.string().max(MAX_CODE_CHARS).optional(),
  })
  .strict();
export interface ProbeSide {
  ok: boolean;
  /** Human-readable value that keeps -0, NaN and undefined distinguishable. */
  display: string;
  /** The value in tagged form (see sandbox/tagged.ts), so clients can re-decode it exactly. */
  output?: unknown;
  errorCode?: string;
  errorMessage?: string;
  stdout?: string;
  stderr?: string;
  durationMs: number;
}

export interface ProbeResponse {
  legacy: ProbeSide;
  modern: ProbeSide;
  exactParity: boolean;
  /** Why the sides match or differ. */
  reason: string;
  /** Present only for `compareNaive: true`. */
  naive?: ProbeSide;
  naiveCode?: string;
  /** False when the specimen has no naive-trap pattern (the Naive AI rewrite is the legacy code unchanged). */
  naiveApplies?: boolean;
  /** Naive AI differs from Legacy under Object.is (or throws where legacy does not, and vice versa). */
  naiveDiverges?: boolean;
  naiveReason?: string;
  /** Lazarus matches Legacy bit-for-bit under Object.is. */
  lazarusMatchesLegacy?: boolean;
}

async function probeSide(runner: PooledProbeRunner, code: string, context: Record<string, unknown>): Promise<{ side: ProbeSide; value: unknown }> {
  const started = Date.now();
  try {
    const result = await runner.run({ code, context, encoding: "tagged" });
    const value = decodeTagged(result.output);
    return {
      value,
      side: {
        ok: true,
        display: describeValue(value),
        output: result.output,
        durationMs: result.durationMs,
        ...(result.stdout ? { stdout: result.stdout } : {}),
        ...(result.stderr ? { stderr: result.stderr } : {}),
      },
    };
  } catch (err: unknown) {
    const errorCode = err instanceof SandboxError ? err.code : "INTERNAL_ERROR";
    const errorMessage = err instanceof Error ? err.message : String(err);
    return { value: undefined, side: { ok: false, display: `${errorCode}: ${errorMessage}`, errorCode, errorMessage, durationMs: Date.now() - started } };
  }
}

function explainMismatch(legacy: unknown, modern: unknown): string {
  if (typeof legacy === "number" && typeof modern === "number") {
    if (legacy === 0 && modern === 0) return `sign of zero differs: legacy ${describeValue(legacy)} vs modern ${describeValue(modern)}`;
    if (Number.isNaN(legacy) !== Number.isNaN(modern)) return `NaN differs: legacy ${describeValue(legacy)} vs modern ${describeValue(modern)}`;
  }
  return `values differ: legacy ${describeValue(legacy)} vs modern ${describeValue(modern)}`;
}

export function compareProbeSides(legacy: { side: ProbeSide; value: unknown }, modern: { side: ProbeSide; value: unknown }): ProbeResponse {
  let exactParity: boolean;
  let reason: string;
  if (legacy.side.ok && modern.side.ok) {
    exactParity = areOutputsEquivalent(legacy.value, modern.value);
    reason = exactParity ? "Object.is parity: both returned the same value" : explainMismatch(legacy.value, modern.value);
  } else if (!legacy.side.ok && !modern.side.ok) {
    exactParity = true;
    reason = "both implementations rejected the input";
  } else {
    exactParity = false;
    reason = legacy.side.ok
      ? `modern failed (${modern.side.errorCode}) while legacy returned ${legacy.side.display}`
      : `legacy failed (${legacy.side.errorCode}) while modern returned ${modern.side.display}`;
  }
  return { legacy: legacy.side, modern: modern.side, exactParity, reason };
}

class PayloadTooLarge extends Error {}
/** The raw request body, refused as soon as it passes `limit` bytes. */
function readBuffer(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        reject(new PayloadTooLarge("Payload too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!tooLarge) resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

function readJsonUnknown(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = "";
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return;
      raw += chunk.toString("utf8");
      if (raw.length > MAX_BODY_BYTES) {
        tooLarge = true;
        reject(new PayloadTooLarge("Payload too large"));
      }
    });
    req.on("end", () => {
      if (tooLarge) return;
      try {
        resolve(raw ? (JSON.parse(raw) as unknown) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

interface ResurrectBody {
  name?: string;
  legacyCode?: string;
  /** Flat `{ param: kind }`, or nested `{ functionName: { param: kind } }` for multi-export modules. */
  schema?: InputSchema | Record<string, InputSchema>;
  /** Where the specimen came from (preset, GitHub, npm...); shown on the Resurrection Certificate. */
  provenance?: unknown;
  fuzzRuns?: number;
  seed?: number;
  simulateBuggyFirstDraft?: boolean;
}

function readJsonBody(req: http.IncomingMessage): Promise<ResurrectBody> {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
      if (raw.length > 256_000) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? (JSON.parse(raw) as ResurrectBody) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

/** A 32-bit integer: what fast-check accepts as a seed and what the signed certificate carries. */
export const isSeed = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
/** A fresh proof seed: a real integer, kept below 2^31 - 16 so the Exorcist's per-attempt offsets stay in range. */
export const freshSeed = (): number => randomInt(0, 2 ** 31 - 16);
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** `{ fn: { param: kind } }` rather than `{ param: kind }`. */
function isNestedSchema(schema: unknown): schema is Record<string, InputSchema> {
  return isPlainObject(schema) && Object.keys(schema).length > 0 && Object.values(schema).every(isPlainObject);
}
function flatSchemaOf(schema: InputSchema | Record<string, InputSchema>, preferred?: string): InputSchema {
  if (!isNestedSchema(schema)) return schema as InputSchema;
  return (preferred !== undefined ? schema[preferred] : undefined) ?? Object.values(schema)[0] ?? {};
}
/** Body of /api/export-bundle and /api/export-zip (also used by /api/resurrect to report the strict check). */
export type ExportRequest = {
  specimenName?: string;
  legacyCode?: string;
  modernCode?: string;
  specMarkdown?: string;
  fuzzRuns?: number;
  /** The fast-check seed of the proof (V19): signed into the certificate, shown in the report, printed in the Vitest suite. */
  seed?: number;
  healed?: boolean;
  schema?: Record<string, string> | Record<string, Record<string, string>>;
  functions?: Array<{ name?: string; schema?: Record<string, string>; modernCode?: string }>;
  /** V23 output target for /api/export-zip: `ts` (default, byte-identical bundle), `mjs` (Typed JSDoc ES2022) or `cts` (CJS-Compat TS). */
  target?: unknown;
  provenance?: unknown;
  attempts?: number;
  typeSignature?: unknown;
  mutationAudit?: unknown;
  /** V21: sign the AST branch coverage of `modernCode`. The server measures it again in its own sandbox from the posted code, schema and seed; a client figure is never signed. */
  branchCoverage?: boolean;
  /** Optional summaries from the Studio session for RESURRECTION_REPORT.html (validated in export-report.ts). */
  perfParity?: unknown;
  mutants?: unknown;
  causal?: unknown;
};
/**
 * Builds the PR bundle and verifies its TypeScript with the real compiler under --strict. The certificate and SPEC.md
 * carry that server-computed result; any client-supplied claim about it is ignored.
 */
/** The error-first entry when `legacyCode` is a callback module and `modernCode` its resurrected async TypeScript. */
export function asyncEntryOf(legacyCode: string, modernCode: string, name?: string): ErrorFirstFunction | undefined {
  const options = name !== undefined ? { entryName: name } : {};
  const entry = detectErrorFirst(legacyCode, options).entry;
  if (entry !== undefined) return stripAsyncTypes(modernCode, entry) !== undefined ? entry : undefined;
  // A legacy Promise chain (`return X.then(h).catch(c)`), resurrected as an `export async function`.
  const chain = detectPromiseChain(legacyCode, options).entry;
  return chain !== undefined && stripAsyncTypes(modernCode, chain) !== undefined ? chain : undefined;
}
/** What a bundle adds for the V21 Type Alchemist: the summary and the signature that reached `resurrected.ts`. */
export interface TypeAlchemistOutcome {
  readonly typeInference?: TypeInference;
  readonly typeSignature?: TypeSignature;
}
async function buildUnsignedExportBundle(parsed: ExportRequest & { legacyCode: string; modernCode: string }): Promise<VerifiedBundle & TypeAlchemistOutcome & { prSummary: string; certificateSvg: string }> {
  const typeSignature = parsed.typeSignature === undefined ? undefined : parseSignature(parsed.typeSignature);
  const checkedScore = parsed.mutationAudit === undefined ? undefined : MutationScoreSchema.safeParse(parsed.mutationAudit);
  const mutationScore = checkedScore?.success === true ? checkedScore.data : undefined;
  const asyncEntry = asyncEntryOf(parsed.legacyCode, parsed.modernCode, parsed.specimenName);
  if (asyncEntry !== undefined) {
    const flat = parsed.schema === undefined ? {} : flatSchemaOf(parsed.schema as InputSchema, asyncEntry.name);
    const schema = Object.fromEntries(asyncEntry.params.map((p) => [p, flat[p] ?? "string"]));
    const asyncCertificate = (typecheck: TypecheckReport): CertificateInput => ({
      provenance: sanitizeProvenance(parsed.provenance),
      legacySource: parsed.legacyCode,
      modernCode: parsed.modernCode,
      fuzz: { totalRuns: parsed.fuzzRuns ?? DEFAULT_LIVE_FUZZ_RUNS, exact: true },
      attempts: typeof parsed.attempts === "number" && parsed.attempts >= 1 ? Math.floor(parsed.attempts) : 1,
      esmComplete: false,
      ...(mutationScore !== undefined ? { mutation: mutationScore } : {}),
      typecheck,
    });
    const verified = await generateAsyncVerifiedBundle(
      {
        specimenName: asyncEntry.name,
        legacySource: parsed.legacyCode,
        modernTs: parsed.modernCode,
        entry: asyncEntry,
        schema,
        fuzzRuns: parsed.fuzzRuns ?? DEFAULT_LIVE_FUZZ_RUNS,
        ...(isSeed(parsed.seed) ? { seed: parsed.seed } : {}),
        attempts: typeof parsed.attempts === "number" && parsed.attempts >= 1 ? Math.floor(parsed.attempts) : 1,
        specMarkdown: parsed.specMarkdown ?? "# Synthesized Kiro Specification",
      },
      (typecheck) => generateCertificate(asyncCertificate(typecheck)).markdown
    );
    const name = sanitizeIdentifier(asyncEntry.name);
    return {
      ...verified,
      prSummary: buildGitHubPrSummary({ ...asyncCertificate(verified.typecheck), name }),
      certificateSvg: renderCertificateSvg(generateCertificate(asyncCertificate(verified.typecheck)), { name }),
    };
  }
  const fnEntries = (parsed.functions ?? []).filter(
    (f): f is { name: string; schema?: Record<string, string>; modernCode: string } =>
      typeof f.name === "string" && f.name.length > 0 && typeof f.modernCode === "string" && f.modernCode.length > 0
  );
  // Rollbacks recorded in the candidates' `// ast-rules:` headers must reach the ESM file too.
  const headerLevels = fnEntries.length > 0 ? mergeLevels(fnEntries.map((f) => f.modernCode)) : readHeaderLevels(parsed.modernCode);
  const esm = toEsmModule(parsed.legacyCode, headerLevels === undefined ? {} : { levels: headerLevels });
  const scan = scanLegacyAst(parsed.legacyCode);
  const requestedSchema = parsed.schema === undefined ? undefined : flatSchemaOf(parsed.schema as InputSchema, scan.primary?.exportedAs);
  const schema = requestedSchema ?? (Object.keys(scan.suggestedSchema).length > 0 ? scan.suggestedSchema : undefined);
  const certificateInput = (typecheck: TypecheckReport): CertificateInput => ({
    provenance: sanitizeProvenance(parsed.provenance),
    legacySource: parsed.legacyCode,
    modernCode: parsed.modernCode,
    fuzz: { totalRuns: parsed.fuzzRuns ?? DEFAULT_LIVE_FUZZ_RUNS, exact: true },
    attempts: typeof parsed.attempts === "number" && parsed.attempts >= 1 ? Math.floor(parsed.attempts) : parsed.healed ? 2 : 1,
    esmComplete: esm.complete,
    ...(mutationScore !== undefined ? { mutation: mutationScore } : {}),
    typecheck,
  });
  const moduleFunctions = fnEntries.map((f) => {
    const scanned = scanLegacyAst(parsed.legacyCode ?? "", { functionName: f.name });
    return {
      name: f.name,
      schema: f.schema ?? scanned.suggestedSchema,
      legacyCode: scanned.primaryExpression,
      modernCode: f.modernCode,
    };
  });
  const bundleInput = (signature: TypeSignature | undefined): Parameters<typeof generateVerifiedBundle>[0] => ({
    specimenName: parsed.specimenName ?? "resurrectedSpecimen",
    // The parity oracle runs the extracted expression; the diff shows the file as written.
    legacyCode: scan.primaryExpression,
    legacySource: parsed.legacyCode,
    modernCode: parsed.modernCode,
    specMarkdown: parsed.specMarkdown ?? "# Synthesized Kiro Specification",
    fuzzRuns: parsed.fuzzRuns ?? DEFAULT_LIVE_FUZZ_RUNS,
    ...(isSeed(parsed.seed) ? { seed: parsed.seed } : {}),
    healed: Boolean(parsed.healed),
    ...(schema ? { schema } : {}),
    ...(esm.complete ? { esmModule: { code: esm.code, exports: esm.exports } } : {}),
    ...(moduleFunctions.length > 0 ? { functions: moduleFunctions } : {}),
    ...(signature !== undefined && moduleFunctions.length === 0 ? { typeSignature: signature } : {}),
  });
  const certificateMarkdown = (typecheck: TypecheckReport): string => generateCertificate(certificateInput(typecheck)).markdown;
  // Type Alchemist V2: the types the legacy code states itself (JSDoc, typeof guards) refine the observed signature. They are kept only if tsc --strict still passes.
  const refined: RefinedSignature | undefined = typeSignature !== undefined && moduleFunctions.length === 0 ? refineSignature(typeSignature, mineLegacyTypes(parsed.legacyCode)) : undefined;
  const refinedAnything = refined !== undefined && JSON.stringify(refined.signature) !== JSON.stringify(typeSignature);
  let verified = await generateVerifiedBundle(bundleInput(refined?.signature ?? typeSignature), certificateMarkdown);
  let usedRefined = refined !== undefined;
  if (refinedAnything && !verified.typecheck.passed) {
    verified = await generateVerifiedBundle(bundleInput(typeSignature), certificateMarkdown);
    usedRefined = false;
  }
  const finalSignature = usedRefined ? refined?.signature : typeSignature;
  const typeInference =
    finalSignature === undefined
      ? undefined
      : summarizeTypeInference(usedRefined && refined !== undefined ? refined : { signature: finalSignature, jsdocTagsUsed: 0, typeofGuardsUsed: 0 }, verified.bundle.files["resurrected.ts"], verified.typecheck.widenedReturn);
  const name = sanitizeIdentifier(parsed.specimenName ?? "resurrectedSpecimen");
  return {
    ...verified,
    ...(typeInference !== undefined && finalSignature !== undefined ? { typeInference, typeSignature: finalSignature } : {}),
    prSummary: buildGitHubPrSummary({ ...certificateInput(verified.typecheck), name }),
    certificateSvg: renderCertificateSvg(generateCertificate(certificateInput(verified.typecheck)), { name }),
  };
}
/** The unsigned bundle plus the Ed25519 signature over its final `resurrected.ts` (see cert-crypto.ts). */
export async function buildExportBundle(
  parsed: ExportRequest & { legacyCode: string; modernCode: string },
  options: { readonly report?: boolean } = {}
): Promise<VerifiedBundle & TypeAlchemistOutcome & { prSummary: string; certificateSvg: string; certificateJson: string; signature: SignatureBlock; reportHtml?: string }> {
  const built = await buildUnsignedExportBundle(parsed);
  // Branch coverage is measured here, in a short-lived sandbox pool, from the posted code, schema and seed. It is never taken from the client.
  const coverageSchema = parsed.schema === undefined ? undefined : flatSchemaOf(parsed.schema as InputSchema, scanLegacyAst(parsed.legacyCode).primary?.exportedAs);
  const coverage: BranchCoverage | undefined =
    parsed.branchCoverage === true && coverageSchema !== undefined && Object.keys(coverageSchema).length > 0
      ? await (async () => {
          await using pool = new PooledProbeRunner();
          // `return await`: the pool must outlive the measurement.
          return await measureBranchCoverage({ code: parsed.modernCode, schema: coverageSchema, executor: pool, ...(isSeed(parsed.seed) ? { seed: parsed.seed } : {}) });
        })()
      : undefined;
  const checkedScore = parsed.mutationAudit === undefined ? undefined : MutationScoreSchema.safeParse(parsed.mutationAudit);
  const runs = parsed.fuzzRuns ?? DEFAULT_LIVE_FUZZ_RUNS;
  const proofSeed = isSeed(parsed.seed) ? parsed.seed : undefined;
  const attempts = typeof parsed.attempts === "number" && parsed.attempts >= 1 ? Math.floor(parsed.attempts) : parsed.healed ? 2 : 1;
  const signature = signCertificate({
    legacySource: parsed.legacyCode,
    resurrectedSource: built.bundle.files[SIGNED_SUBJECT_FILE],
    paritySummary: `exact Object.is parity, ${runs} fuzz runs, ${attempts} attempt${attempts === 1 ? "" : "s"}`,
    mutantsKilled: checkedScore?.success === true ? checkedScore.data.killed : null,
    tscStrictErrors: built.typecheck.errorCount,
    ...(proofSeed !== undefined ? { proofSeed } : {}),
    ...(coverage !== undefined ? { branchCoverage: { hit: coverage.hitBranches, total: coverage.totalBranches } } : {}),
  });
  const signed = { ...built, certificateSvg: embedSignatureInSvg(built.certificateSvg, signature), certificateJson: buildCertificateJson(signature), signature };
  if (options.report !== true) return signed;
  // RESURRECTION_REPORT.html joins the .zip next to the existing entries; the Ed25519 subject stays resurrected.ts.
  const fnCount = (parsed.functions ?? []).filter((f) => typeof f.name === "string" && f.name.length > 0 && typeof f.modernCode === "string" && f.modernCode.length > 0).length;
  const shape = asyncEntryOf(parsed.legacyCode, parsed.modernCode, parsed.specimenName) !== undefined ? "async" : fnCount > 0 ? "module" : "snippet";
  const entryName = scanLegacyAst(parsed.legacyCode).primary?.exportedAs;
  const schema = parsed.schema === undefined ? undefined : flatSchemaOf(parsed.schema as InputSchema, entryName);
  const zipNames = [...bundleToZipEntries(built.bundle).map((e) => e.name), CERTIFICATE_JSON_FILE, REPORT_FILE].sort();
  const reportHtml = await buildExportReport({
    name: sanitizeIdentifier(parsed.specimenName ?? "resurrectedSpecimen"),
    legacyCode: parsed.legacyCode,
    postedModernCode: parsed.modernCode,
    resurrectedTs: built.bundle.files[SIGNED_SUBJECT_FILE],
    fuzzRuns: runs,
    ...(proofSeed !== undefined ? { seed: proofSeed } : {}),
    attempts,
    healed: Boolean(parsed.healed) || attempts > 1,
    typecheck: built.typecheck,
    ...(checkedScore?.success === true ? { mutation: checkedScore.data } : {}),
    signature,
    ...(coverage !== undefined ? { branchCoverage: { hit: coverage.hitBranches, total: coverage.totalBranches } } : {}),
    ...(built.typeInference !== undefined ? { typeInference: built.typeInference } : {}),
    ...(schema !== undefined ? { schema } : {}),
    shape,
    extras: parseReportExtras(parsed),
    files: zipNames,
  });
  return { ...signed, bundle: { ...signed.bundle, report: reportHtml }, reportHtml };
}export interface WebServerOptions {
  /** `fetch` used by POST /api/import/npm. Tests inject a mock so they never touch the network. */
  npmFetch?: FetchLike;
  /** `fetch` used by POST /api/import/github-dir (api.github.com + raw.githubusercontent.com). Injected by tests. */
  githubFetch?: FetchLike;
  /** Max concurrent `/api/resurrect` runs. Defaults to LAZARUS_MAX_RESURRECT, else 1 on Render and 2 elsewhere. */
  maxResurrect?: number;
  /** Idle time before a lazily created sandbox pool stops its worker. Defaults to 60 s. */
  idleCloseMs?: number;
  /** Called when an `/api/resurrect` run ends: whether the client had disconnected and whether the export bundle was built. For tests and logs. */
  onResurrectSettled?: (info: { cancelled: boolean; exported: boolean }) => void;
}

/** Idle time after which a sandbox pool stops its worker, so a 512 MB Render instance never keeps 11 of them resident. */
export const POOL_IDLE_CLOSE_MS = 60_000;
/** `LAZARUS_MAX_RESURRECT` (positive integer), default 1 when `RENDER` is set, otherwise 2. */
export function resolveMaxResurrect(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env["LAZARUS_MAX_RESURRECT"];
  const n = raw === undefined ? NaN : Number(raw);
  if (Number.isInteger(n) && n >= 1) return n;
  return env["RENDER"] !== undefined && env["RENDER"] !== "" ? 1 : 2;
}
/** FIFO counting semaphore. `acquire` resolves a release function, or null when `isCancelled` became true while waiting. */
export function createResurrectGate(max: number): { acquire(onWait: (position: number) => void, isCancelled: () => boolean): Promise<(() => void) | null>; readonly active: number; readonly waiting: number } {
  let active = 0;
  const waiters: Array<() => void> = [];
  /** A freed slot goes straight to the first waiter (it stays counted as active), or back to the pool when nobody waits. */
  const handOver = (): void => {
    const next = waiters.shift();
    if (next !== undefined) next();
    else active--;
  };
  const makeRelease = (): (() => void) => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      handOver();
    };
  };
  return {
    get active() {
      return active;
    },
    get waiting() {
      return waiters.length;
    },
    async acquire(onWait, isCancelled) {
      if (active < max) {
        active++;
        return makeRelease();
      }
      onWait(waiters.length + 1);
      await new Promise<void>((resolve) => waiters.push(resolve));
      // The slot was handed to us. A client that left while it waited passes it on without running.
      if (isCancelled()) {
        handOver();
        return null;
      }
      return makeRelease();
    },
  };
}
/** `source` (V19 Graveyard): `live` (default), `snapshot` (a curated classic, no network) or `auto` (live CDN first, curated fallback). */
const NpmImportBody = z.object({ packageSpec: z.string().max(300), source: z.enum(["live", "snapshot", "auto"]).optional() }).strict();
const GitHubDirBody = z.object({ url: z.string().max(500) }).strict();
const KindSchema = z.enum(["integer", "number", "string", "boolean", "json"]);
const GraphSchemaArg = z.record(z.string().regex(/^[A-Za-z_$][\w$]*$/), KindSchema);
export const GraphBodySchema = z
  .object({
    name: z.string().max(80).optional(),
    files: z.record(z.string().min(1).max(200), z.string().max(64_000)),
    entry: z.string().max(200).optional(),
    /** Schemas for the entry module's exports: { exportName: { param: kind } } ("default" for module.exports = fn). */
    schemas: z.record(z.string().max(100), GraphSchemaArg).optional(),
    fileRuns: z.number().int().min(5).max(200).optional(),
    graphRuns: z.number().int().min(5).max(MAX_LIVE_FUZZ_RUNS).optional(),
    seed: z.number().int().optional(),
  })
  .strict();
const GraphZipBody = z.object({ bundleId: z.string().uuid() }).strict();
const ScanBody = z.object({ legacyCode: z.string().max(MAX_CODE_CHARS) }).strict();
const PolicyBody = z.object({ legacyCode: z.string().max(MAX_CODE_CHARS), policy: z.enum(["drop-in", "hardened"]).default("drop-in") }).strict();
/** Repository root: the anchor of `public/`, so `.kiro/` is found the same way locally and on Render. */
const repoRoot = nodePath.resolve(__dirname, "../..");
export const MutationAuditBodySchema = z
  .object({
    legacyCode: z.string().min(1).max(MAX_CODE_CHARS),
    modernCode: z.string().min(1).max(MAX_CODE_CHARS),
    schema: z.record(z.string().regex(/^[A-Za-z_$][\w$]*$/), KindSchema).refine((s) => Object.keys(s).length <= 16, "at most 16 parameters"),
    seed: z.number().int().optional(),
  })
  .strict();
/** Body of POST /api/compare-naive. `schema` defaults to the scanner's suggested schema. */
export const CompareNaiveBodySchema = z
  .object({
    legacyCode: z.string().min(1).max(MAX_CODE_CHARS),
    schema: z.record(z.string().regex(/^[A-Za-z_$][\w$]*$/), KindSchema).refine((s) => Object.keys(s).length <= 16, "at most 16 parameters").optional(),
    seed: z.number().int().optional(),
  })
  .strict();
export const COMPARE_NAIVE_RUNS = 100;
/** Verified test count shown on the Studio's badge (read once from the served page). */
function badgeTestCount(publicDirectory: string): number | null {
  try {
    const m = /id="badgeTests">(\d+) Verified Tests</.exec(fs.readFileSync(nodePath.join(publicDirectory, "index.html"), "utf8"));
    return m?.[1] !== undefined ? Number(m[1]) : null;
  } catch {
    return null;
  }
}
const MutationScoreSchema = z.object({ killed: z.number().int().min(0), total: z.number().int().min(1).max(50) }).strict().refine((m) => m.killed <= m.total);
/** Bundles of recent successful graph resurrections, so the zip button never has to trust client-sent code. */
const GRAPH_BUNDLE_CACHE = 16;
/** What the browser needs to render the result (no bundle file bodies). */
function summarizeGraph(result: GraphResurrectionResult, bundleId: string | undefined): Record<string, unknown> {
  return {
    success: result.success,
    name: result.name,
    ...(result.error !== undefined ? { error: result.error } : {}),
    ...(bundleId !== undefined ? { bundleId } : {}),
    durationMs: result.durationMs,
    order: result.graph.order,
    entry: result.graph.entry,
    edges: result.graph.edges,
    cycles: result.graph.cycles,
    cycleEdges: result.graph.cycleEdges,
    files: result.files.map((f) => ({
      path: f.path,
      esmPath: f.esmPath,
      esmCode: f.esmCode,
      tsPath: f.tsPath,
      tsCode: f.tsCode,
      exports: f.esmExports,
      attempts: f.attempts,
      healed: f.healed,
      rolledBack: f.rolledBack,
      fuzzRuns: f.fuzzRuns,
      success: f.success,
    })),
    ...(result.typecheck !== undefined ? { typecheck: result.typecheck } : {}),
    ...(result.apiContract !== undefined ? { apiContract: result.apiContract } : {}),
    // V22: the wave-by-wave PR rollout (additive).
    ...(result.success && result.graph.files.length > 0 ? { migrationWaves: planMigrationWaves(result.graph, Object.fromEntries(result.files.map((f) => [f.path, f.legacyCode])), result.name) } : {}),
    ...(result.success
      ? debtOfSources(Object.fromEntries(result.files.map((f) => [f.path, f.legacyCode])), result.name, {
          verified: result.parity?.passed === true && result.typecheck?.errorCount === 0 && (result.apiContract?.breakingChanges ?? 0) === 0,
          parity: result.parity?.passed === true,
          tscErrors: result.typecheck?.errorCount ?? null,
          signed: null,
          ...(result.parity !== undefined ? { runs: result.parity.totalRuns } : {}),
        })
      : {}),
    parity:
      result.parity === undefined
        ? undefined
        : {
            passed: result.parity.passed,
            exact: result.parity.exact,
            totalRuns: result.parity.totalRuns,
            functions: result.parity.functions.map((fn) => ({ exportedAs: fn.exportedAs, schema: fn.schema, passed: fn.passed, totalRuns: fn.totalRuns, ...(fn.counterexample !== undefined ? { reason: fn.counterexample.reason } : {}) })),
          },
  };
}
/** POST /api/emit-target (V23): the extra output targets, verified by the shared strict tsc verifier before they are shown. */
export const EmitTargetBodySchema = z
  .object({
    legacyCode: z.string().min(1).max(MAX_CODE_CHARS),
    modernCode: z.string().min(1).max(MAX_CODE_CHARS),
    target: z.enum(["mjs", "cts"]),
    name: z.string().max(80).optional(),
    schema: z.record(z.string(), z.string()).optional(),
    /** Multi-export CommonJS module: one entry per exported function (the same shape /api/export-bundle takes). */
    functions: z.array(z.object({ name: z.string().max(80), schema: z.record(z.string(), z.string()), modernCode: z.string().max(MAX_CODE_CHARS) }).strict()).max(32).optional(),
    fuzzRuns: z.number().int().min(1).max(10_000).optional(),
    typeSignature: z.unknown().optional(),
  })
  .strict();
export type EmitTargetBody = z.infer<typeof EmitTargetBodySchema>;
const EMIT_CACHE_MAX = 32;
export function createWebServer(options: WebServerOptions = {}): http.Server {
  // Two warm sandbox workers for interactive probing. Created on first use, closed with the server.
  let probeLegacy: PooledProbeRunner | undefined;
  let probeModern: PooledProbeRunner | undefined;
  // Dedicated worker for the V32 Edge-Case Duel: hostile relic code never shares a worker with probes, one duel at a time.
  let duelPool: PooledProbeRunner | undefined;
  let duelBusy = false;
  // Dedicated worker for the Red-Team card, so attacks never touch probe or resurrection pools.
  let redTeamPool: PooledProbeRunner | undefined;
  let redTeamBusy = false;
  const graphBundles = new Map<string, GraphBundle>();
  // Dedicated workers for the mutation auditor, one audit at a time (like the red-team card).
  let auditLegacy: PooledProbeRunner | undefined;
  let auditModern: PooledProbeRunner | undefined;
  let auditBusy = false;
  // Dedicated workers for the Naive AI trap comparison, one comparison at a time.
  let naiveLegacy: PooledProbeRunner | undefined;
  let naiveModern: PooledProbeRunner | undefined;
  let naiveBusy = false;
  // Dedicated workers for the 12-case Edge Gauntlet, one gauntlet at a time.
  let gauntletLegacy: PooledProbeRunner | undefined;
  let gauntletModern: PooledProbeRunner | undefined;
  let gauntletBusy = false;
  // Dedicated workers for the performance micro-benchmark (no other work shares them while it times), one run at a time.
  let perfLegacy: PooledProbeRunner | undefined;
  let perfModern: PooledProbeRunner | undefined;
  let perfBusy = false;
  const resurrectGate = createResurrectGate(options.maxResurrect ?? resolveMaxResurrect(process.env));
  const idleCloseMs = options.idleCloseMs ?? POOL_IDLE_CLOSE_MS;
  let emitBusy = false;
  const emitCache = new Map<string, Record<string, unknown>>();
  const serverStarted = Date.now();
  let healthTests: number | null | undefined;
  const probePools = (): { legacy: PooledProbeRunner; modern: PooledProbeRunner } => {
    probeLegacy ??= new PooledProbeRunner({ idleCloseMs });
    probeModern ??= new PooledProbeRunner({ idleCloseMs });
    return { legacy: probeLegacy, modern: probeModern };
  };

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = req.url ?? "/";

    if (method === "GET" && url.split("?")[0] === "/health") {
      // Zero-DB warmup/liveness probe: no sandbox, no filesystem.
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ status: "ok", service: "lazarus-operating-table", uptime: Math.round((Date.now() - serverStarted) / 1000), engine: "lazarus" }));
      return;
    }

    if (method === "GET" && url.split("?")[0] === "/api/graveyard-classics") {
      // The curated npm Graveyard Classics: static data, no sandbox, no network.
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ count: GRAVEYARD_CLASSICS.length, classics: GRAVEYARD_CLASSICS.map(summarizeClassic) }));
      return;
    }
    if (method === "GET" && url.split("?")[0] === "/api/health") {
      // Lightweight liveness probe for the Studio's cold-start guard (never touches the sandbox).
      healthTests ??= badgeTestCount(publicDir);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, uptimeSec: Math.round((Date.now() - serverStarted) / 1000), tests: healthTests, specs: readKiroDna(repoRoot).specCount }));
      return;
    }
    if (method === "GET" && (url === "/" || url === "/index.html")) {
      const indexPath = nodePath.join(publicDir, "index.html");
      if (!fs.existsSync(indexPath)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("index.html not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache, no-store, must-revalidate" });
      fs.createReadStream(indexPath).pipe(res);
      return;
    }

    if (method === "POST" && url === "/api/resurrect") {
      let body: ResurrectBody;
      try {
        body = await readJsonBody(req);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid JSON body" }));
        return;
      }

      if (!body.legacyCode || typeof body.legacyCode !== "string" || !body.schema || typeof body.schema !== "object") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "legacyCode and schema are required" }));
        return;
      }

      if (body.legacyCode.length > MAX_CODE_CHARS) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `legacyCode exceeds ${MAX_CODE_CHARS} characters` }));
        return;
      }
      if (body.seed !== undefined && !isSeed(body.seed)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "seed must be a 32-bit integer" }));
        return;
      }
      // Every proof is reproducible: the seed the client sent, or a real integer drawn now, goes straight into fast-check.
      const proofSeed = body.seed ?? freshSeed();

      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      // Disconnect handling: the response closing before it ended (or the socket dying) cancels the run, so exports and coverage are skipped.
      let cancelled = false;
      let exported = false;
      const markCancelled = (): void => {
        if (!res.writableEnded) cancelled = true;
      };
      res.on("close", markCancelled);
      req.on("close", () => {
        if (req.socket.destroyed) markCancelled();
      });
      const send = (chunk: string): void => {
        if (!cancelled && !res.writableEnded) res.write(chunk);
      };
      // Concurrency semaphore: a run that has to wait tells the client with an additive `queued` status event.
      const release = await resurrectGate.acquire((position) => send(`data: ${JSON.stringify({ kind: "status", status: "queued", position })}\n\n`), () => cancelled);
      if (release === null) {
        res.end();
        options.onResurrectSettled?.({ cancelled: true, exported: false });
        return;
      }
      const defaultModernizer = new DeterministicModernizer();
      const synthesizer: CodeSynthesizer = body.simulateBuggyFirstDraft
        ? {
            async synthesize(ctx) {
              if (ctx.attempt === 1) {
                return (
                  "// Attempt 1: Naive modernization using Math.floor\n" +
                  ctx.legacyCode.replace(/\(([^()]+)\)\s*\|\s*0\b/g, "Math.floor($1)")
                );
              }
              return defaultModernizer.synthesize(ctx);
            },
          }
        : defaultModernizer;

      const orchestrator = new ResurrectionOrchestrator({ synthesizer });

      /** Wire traces measured by the server itself (streamed now, and appended to the result's events). */
      const serverTraces: CrewEvent[] = [];
      const sendTrace = (agent: CrewEvent["agent"], trace: WireTrace): void => {
        const event: CrewEvent = { timestamp: new Date().toISOString(), agent, type: "mcp_trace", message: `${trace.tool} \u00b7 ${trace.durationMs} ms \u00b7 ${trace.summary}`, payload: { ...trace } };
        serverTraces.push(event);
        send(`data: ${JSON.stringify({ kind: "event", event })}\n\n`);
      };
      const scanStarted = performance.now();
      const scan = scanLegacyAst(body.legacyCode);
      sendTrace("archaeologist", {
        tool: TRACE_TOOLS.astScan,
        durationMs: Math.round((performance.now() - scanStarted) * 100) / 100,
        poolReused: null,
        summary: scan.parsed
          ? `specimen extracted: ${scan.primary !== undefined ? `function ${scan.primary.name}` : "script expression"}; ${plural(scan.detectedIdioms.length, "legacy idiom")}`
          : `parse failed: ${scan.parseError ?? "syntax error"}`,
      });
      /** Trace of the strict tsc check behind a verified bundle (timing and process reuse from the verifier). */
      const traceTypecheck = (tc: TypecheckReport): void =>
        sendTrace("exorcist", {
          tool: TRACE_TOOLS.tscStrict,
          durationMs: tc.elapsedMs,
          poolReused: tc.reusedProcess,
          summary: `${describeTypecheck(tc)} via ${tc.engine}${tc.rounds > 1 ? `, ${plural(tc.rounds, "compiler run")}` : ""}`,
        });
      const request: ResurrectionRequest = {
        name: body.name && body.name.trim() ? body.name.trim() : "legacy-specimen",
        legacyCode: scan.primaryExpression,
        schema: flatSchemaOf(body.schema, scan.primary?.exportedAs),
        fuzzRuns:
          typeof body.fuzzRuns === "number"
            ? Math.min(Math.max(body.fuzzRuns, 5), MAX_LIVE_FUZZ_RUNS)
            : DEFAULT_LIVE_FUZZ_RUNS,
        seed: proofSeed,
        maxHealingAttempts: 3,
        exact: true,
        collectObservations: true,
        purityAudit: true,
        recordPipeline: true,
        branchCoverage: true,
        shouldCancel: () => cancelled,
        onEvent: (event: CrewEvent) => {
          send(`data: ${JSON.stringify({ kind: "event", event })}\n\n`);
        },
      };

      const legacySource = body.legacyCode;
      const provenance = sanitizeProvenance(body.provenance);
      /** The certificate exists only for a verified resurrection. */
      const certificateFor = (r: ResurrectionResult, esmComplete: boolean, typecheck?: TypecheckReport): { certificate?: ReturnType<typeof generateCertificate> & { signature: SignatureBlock } } =>
        r.success
          ? {
              certificate: {
                ...generateCertificate({
                  provenance,
                  legacySource,
                  modernCode: r.modernCode,
                  fuzz: { totalRuns: r.fuzzReport.totalRuns, exact: r.fuzzReport.exact === true, ...(r.fuzzReport.boundaryRuns !== undefined ? { boundaryRuns: r.fuzzReport.boundaryRuns } : {}) },
                  attempts: r.attempts,
                  esmComplete,
                  ...(typecheck !== undefined ? { typecheck } : {}),
                }),
                // Ed25519 signature over the resurrected code shown in the Studio (cert-crypto.ts).
                signature: signCertificate({
                  legacySource,
                  resurrectedSource: r.modernCode,
                  paritySummary: `exact Object.is parity, ${r.fuzzReport.totalRuns} fuzz runs, ${r.attempts} attempt${r.attempts === 1 ? "" : "s"}`,
                  tscStrictErrors: typecheck?.errorCount ?? null,
                  proofSeed,
                  ...(r.branchCoverage !== undefined ? { branchCoverage: { hit: r.branchCoverage.hitBranches, total: r.branchCoverage.totalBranches } } : {}),
                }),
              },
            }
          : {};
      try {
        if (cancelled) return;
        const errorFirstEntry = detectErrorFirst(body.legacyCode, { entryName: request.name }).entry;
        // Additive async passes: an error-first callback, or a legacy `.then().catch()` Promise chain, becomes async/await.
        const errorFirst = errorFirstEntry ?? detectPromiseChain(body.legacyCode, { entryName: request.name }).entry;
        if (errorFirst !== undefined) {
          // Both settlements are fuzzed in the sandbox.
          const flat = flatSchemaOf(body.schema, errorFirst.name);
          const scanned = scanLegacyAst(body.legacyCode, { functionName: errorFirst.name }).suggestedSchema;
          const schema: InputSchema = Object.fromEntries(errorFirst.params.map((p) => [p, flat[p] ?? scanned[p] ?? "string"]));
          const resurrected = await (errorFirstEntry !== undefined ? orchestrator.resurrectErrorFirst : orchestrator.resurrectPromiseChain).call(orchestrator, {
            name: request.name,
            source: body.legacyCode,
            schema,
            ...(request.fuzzRuns !== undefined ? { fuzzRuns: request.fuzzRuns } : {}),
            ...(request.seed !== undefined ? { seed: request.seed } : {}),
            ...(request.onEvent !== undefined ? { onEvent: request.onEvent } : {}),
          });
          const verified = resurrected.success && !cancelled
            ? await buildExportBundle({ specimenName: errorFirst.name, legacyCode: body.legacyCode, modernCode: resurrected.modernCode, fuzzRuns: resurrected.fuzzReport.totalRuns, attempts: resurrected.attempts, schema })
            : undefined;
          if (verified !== undefined) {
            exported = true;
            traceTypecheck(verified.typecheck);
          }
          const sig: TypeSignature | undefined = resurrected.typeSignature;
          const returns = sig === undefined ? "unknown" : verified?.typecheck.widenedReturn === true ? "unknown" : renderType(sig.returns);
          const result = {
            ...resurrected,
            events: [...serverTraces.slice(0, 1), ...resurrected.events, ...serverTraces.slice(1)],
            proofSeed,
            numRuns: resurrected.fuzzReport.totalRuns,
            ...certificateFor(resurrected, false, verified?.typecheck),
            ...(verified !== undefined ? { typecheck: verified.typecheck } : {}),
            ...(sig !== undefined ? { typeSignature: sig, typeSignatureText: `${errorFirst.name}(${sig.params.map((p) => `${p.name}: ${renderType(p.type)}`).join(", ")}): Promise<${returns}>` } : {}),
          };
          send(`data: ${JSON.stringify({ kind: "result", result })}\n\n`);
          return;
        }
        const moduleFunctions = listModuleFunctions(body.legacyCode).functions;
        if (moduleFunctions.length >= 2) {
          // Multi-export CommonJS: one resurrection per function, merged into one result.
          const nested = isNestedSchema(body.schema) ? body.schema : undefined;
          const flat = nested === undefined ? (body.schema as InputSchema) : undefined;
          const schemas: Record<string, InputSchema> = {};
          for (const fn of moduleFunctions) {
            const key = fn.exportedAs ?? fn.name;
            const own = nested?.[key];
            const picked = Object.fromEntries(Object.entries(flat ?? {}).filter(([param]) => fn.paramNames.includes(param)));
            schemas[key] = own ?? (Object.keys(picked).length > 0 ? picked : fn.paramKinds);
          }
          const merged = await resurrectModule(body.legacyCode, {
            name: request.name,
            orchestrator,
            ...(request.fuzzRuns !== undefined ? { fuzzRuns: request.fuzzRuns } : {}),
            ...(request.seed !== undefined ? { seed: request.seed } : {}),
            maxHealingAttempts: 3,
            schemas,
            onEvent: request.onEvent ?? (() => undefined),
          });
          const { functions, skipped, esm, levels: _levels, ...aggregate } = merged;
          // The same strict check the export runs, so the live result and the PR bundle agree.
          const verified = merged.success && !cancelled
            ? await buildExportBundle({
                specimenName: sanitizeIdentifier(request.name),
                legacyCode: body.legacyCode,
                modernCode: merged.modernCode,
                fuzzRuns: merged.fuzzReport.totalRuns,
                attempts: merged.attempts,
                functions: functions.map((f) => ({ name: f.exportedAs, schema: f.schema, modernCode: f.modernCode })),
              })
            : undefined;
          if (verified !== undefined) {
            exported = true;
            traceTypecheck(verified.typecheck);
          }
          const result = {
            ...aggregate,
            events: [...serverTraces.slice(0, 1), ...aggregate.events, ...serverTraces.slice(1)],
            proofSeed,
            numRuns: merged.fuzzReport.totalRuns,
            ...certificateFor(merged, esm.complete, verified?.typecheck),
            ...(verified !== undefined ? { typecheck: verified.typecheck } : {}),
            module: {
              functions: functions.map((f) => ({
                name: f.name,
                exportedAs: f.exportedAs,
                schema: f.schema,
                success: f.success,
                attempts: f.attempts,
                modernCode: f.modernCode,
                events: f.events,
              })),
              skipped,
              esm: { complete: esm.complete, exports: esm.exports, notes: esm.notes },
            },
          };
          send(`data: ${JSON.stringify({ kind: "result", result })}\n\n`);
        } else {
          const { observations, ...resurrected } = await orchestrator.resurrect(request);
          // Type Alchemist: types observed during the passing fuzz run (fuzzed domain only).
          const observed = resurrected.success && observations !== undefined && observations.length > 0 ? inferSignature(observations, request.schema) : undefined;
          const verified = resurrected.success && !cancelled
            ? await buildExportBundle({
                specimenName: sanitizeIdentifier(request.name),
                legacyCode: body.legacyCode,
                modernCode: resurrected.modernCode,
                fuzzRuns: resurrected.fuzzReport.totalRuns,
                attempts: resurrected.attempts,
                healed: resurrected.attempts > 1,
                schema: request.schema,
                ...(observed !== undefined ? { typeSignature: observed } : {}),
              })
            : undefined;
          // If tsc rejected the observed return type, the exported (and displayed) signature is the widened one.
          const typeSignature = observed !== undefined && verified?.typecheck.widenedReturn === true ? widenReturn(observed) : observed;
          if (verified !== undefined) {
            exported = true;
            traceTypecheck(verified.typecheck);
          }
          const certified = certificateFor(resurrected, toEsmModule(body.legacyCode).complete, verified?.typecheck);
          // V24 Live Latency Cliff Proof: only when the legacy code had a catastrophic regex that `redos-regex-fix` removed. Its own 400 ms pools, closed before the result goes out.
          const redosProof = resurrected.success && !cancelled ? await runRedosProof({ legacyCode: request.legacyCode, modernCode: resurrected.modernCode, schema: request.schema, shouldCancel: () => cancelled }) : undefined;
          const signature = certified.certificate?.signature;
          // Time-Travel Stepper: the stages the run really went through, completed with the strict TypeScript and what the run proved.
          const pipelineStages =
            verified !== undefined && resurrected.pipelineStages !== undefined
              ? completePipeline(resurrected.pipelineStages, {
                  legacySource: body.legacyCode,
                  typedCode: verified.bundle.files["resurrected.ts"],
                  typecheck: { passed: verified.typecheck.passed, errorCount: verified.typecheck.errorCount, filesChecked: verified.typecheck.filesChecked, tsVersion: verified.typecheck.tsVersion, adjustments: verified.typecheck.adjustments },
                  finalCode: resurrected.modernCode,
                  pillars: {
                    parity: { runs: resurrected.fuzzReport.totalRuns, exact: resurrected.fuzzReport.exact === true },
                    purity: resurrected.purityProof === undefined ? null : { proven: resurrected.purityProof.proven },
                    mutants: null,
                    ed25519: signature === undefined ? null : { keyId: signature.keyId, resurrectedSha256: signature.payload.resurrectedSha256 },
                    seed: proofSeed,
                  },
                })
              : undefined;
          const result = {
            ...resurrected,
            events: [...serverTraces.slice(0, 1), ...resurrected.events, ...serverTraces.slice(1)],
            proofSeed,
            numRuns: resurrected.fuzzReport.totalRuns,
            ...certified,
            ...(pipelineStages !== undefined ? { pipelineStages } : {}),
            ...(redosProof !== undefined ? { redosProof } : {}),
            ...(verified !== undefined ? { typecheck: verified.typecheck } : {}),
            ...(verified?.typeInference !== undefined ? { typeInference: verified.typeInference } : {}),
            // The signature that reached resurrected.ts: observed, refined by the legacy JSDoc and typeof guards when tsc --strict accepted them.
            ...(typeSignature !== undefined
              ? (() => {
                  const shown = verified?.typeSignature !== undefined && verified.typecheck.widenedReturn !== true ? verified.typeSignature : typeSignature;
                  return { typeSignature: shown, typeSignatureText: renderSignature(shown, sanitizeIdentifier(request.name)) };
                })()
              : {}),
          };
          send(`data: ${JSON.stringify({ kind: "result", result })}\n\n`);
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        send(`data: ${JSON.stringify({ kind: "error", message })}\n\n`);
      } finally {
        release();
        if (!res.writableEnded) res.end();
        options.onResurrectSettled?.({ cancelled, exported });
      }
      return;
    }

    const routePath = req.url?.split("?")[0];

    if (req.method === "POST" && routePath === "/api/import-github") {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
      }
      try {
        const parsed = JSON.parse(raw || "{}") as { url?: string };
        if (!parsed.url) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Missing GitHub URL" }));
          return;
        }
        const imported = await fetchGitHubSpecimen(parsed.url);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(imported));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: message }));
      }
      return;
    }

    if (req.method === "POST" && (routePath === "/api/export-bundle" || routePath === "/api/export-zip")) {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
      }
      try {
        const parsed = JSON.parse(raw || "{}") as ExportRequest;
        if (!parsed.legacyCode || !parsed.modernCode) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "legacyCode and modernCode are required" }));
          return;
        }
        if (parsed.target !== undefined && parsed.target !== "ts" && parsed.target !== "mjs" && parsed.target !== "cts") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "target must be ts, mjs or cts" }));
          return;
        }
        const zipTarget: OutputTarget | undefined = parsed.target === "mjs" || parsed.target === "cts" ? parsed.target : undefined;
        const { bundle, typecheck, prSummary, certificateSvg, certificateJson, signature, reportHtml } = await buildExportBundle({ ...parsed, legacyCode: parsed.legacyCode, modernCode: parsed.modernCode }, { report: true });
        if (routePath === "/api/export-zip") {
          const archive = createZip([...bundleToZipEntries(bundle, zipTarget), { name: CERTIFICATE_JSON_FILE, data: certificateJson }]);
          res.writeHead(200, {
            "Content-Type": "application/zip",
            "Content-Disposition": "attachment; filename=\"lazarus-pr-bundle.zip\"",
            "Content-Length": archive.length,
            "Cache-Control": "no-store",
          });
          res.end(archive);
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        const { report: _report, ...bundleJson } = bundle;
        res.end(JSON.stringify({ ...bundleJson, typecheck, prSummary, certificateSvg, certificateJson, signature, ...(reportHtml !== undefined ? { reportHtml } : {}) }));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: message }));
      }
      return;
    }

    if (req.method === "POST" && routePath === "/api/import/npm") {
      const fail = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        const tooLarge = err instanceof PayloadTooLarge;
        fail(tooLarge ? 413 : 400, { error: tooLarge ? "Payload too large" : "Invalid JSON body", code: tooLarge ? "TOO_LARGE" : "INVALID_SPEC" });
        return;
      }
      const checked = NpmImportBody.safeParse(rawBody);
      if (!checked.success) {
        fail(400, { error: "Body must be { packageSpec: string, source?: live | snapshot | auto }", code: "INVALID_SPEC" });
        return;
      }
      try {
        const imported = await importNpmPackage(checked.data.packageSpec, { ...(options.npmFetch === undefined ? {} : { fetch: options.npmFetch }), ...(checked.data.source === undefined ? {} : { source: checked.data.source }) });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(imported));
      } catch (err: unknown) {
        if (err instanceof NpmImportError) {
          fail(statusFor(err.code), { error: err.message, code: err.code, ...(err.details !== undefined ? { details: err.details } : {}) });
        } else {
          fail(500, { error: "Unexpected importer failure", code: "UPSTREAM_ERROR" });
        }
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/import/github-dir") {
      const fail = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        const tooLarge = err instanceof PayloadTooLarge;
        fail(tooLarge ? 413 : 400, { error: tooLarge ? "Payload too large" : "Invalid JSON body", code: tooLarge ? "TOO_LARGE" : "INVALID_URL" });
        return;
      }
      const checked = GitHubDirBody.safeParse(rawBody);
      if (!checked.success) {
        fail(400, { error: "Body must be exactly { url: string }", code: "INVALID_URL" });
        return;
      }
      try {
        const imported = await importGitHubFolder(checked.data.url, options.githubFetch === undefined ? {} : { fetch: options.githubFetch });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(imported));
      } catch (err: unknown) {
        if (err instanceof GitHubDirError) {
          fail(statusForGitHubDir(err.code), { error: err.message, code: err.code, ...(err.details !== undefined ? { details: err.details } : {}) });
        } else {
          fail(500, { error: "Unexpected importer failure", code: "UPSTREAM_ERROR" });
        }
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/resurrect-graph") {
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        res.writeHead(err instanceof PayloadTooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" }));
        return;
      }
      const checked = GraphBodySchema.safeParse(rawBody);
      let problem: string | undefined = checked.success ? undefined : checked.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
      if (checked.success) {
        try {
          validateVirtualFiles(checked.data.files, checked.data.entry);
          if (Object.keys(checked.data.files).length === 0) problem = "files must contain at least one .js or .cjs file";
        } catch (err: unknown) {
          problem = err instanceof Error ? err.message : String(err);
        }
      }
      if (!checked.success || problem !== undefined) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Invalid project: ${problem ?? "malformed body"}` }));
        return;
      }
      const body = checked.data;
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
      const send = (payload: unknown): void => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };
      try {
        const result = await resurrectGraph(body.files, {
          name: sanitizeIdentifier(body.name ?? "legacy-project"),
          ...(body.entry !== undefined ? { entry: body.entry } : {}),
          ...(body.schemas !== undefined ? { schemas: body.schemas } : {}),
          fileRuns: body.fileRuns ?? 60,
          graphRuns: body.graphRuns ?? DEFAULT_LIVE_FUZZ_RUNS,
          ...(body.seed !== undefined ? { seed: body.seed } : {}),
          onProgress: (event: GraphProgress) => {
            if (event.kind === "graph") {
              const g = event.graph;
              send({ kind: "graph", graph: { files: g.files, edges: g.edges, order: g.order, entry: g.entry, depth: g.depth, esmPaths: g.esmPaths, cycles: g.cycles, cycleEdges: g.cycleEdges, problems: g.problems } });
            } else {
              send(event);
            }
          },
        });
        let bundleId: string | undefined;
        if (result.success) {
          bundleId = randomUUID();
          graphBundles.set(bundleId, buildGraphBundle(result, { runs: body.graphRuns ?? DEFAULT_LIVE_FUZZ_RUNS, report: true }));
          while (graphBundles.size > GRAPH_BUNDLE_CACHE) {
            const oldest = graphBundles.keys().next().value;
            if (oldest === undefined) break;
            graphBundles.delete(oldest);
          }
        }
        send({ kind: "result", result: summarizeGraph(result, bundleId) });
      } catch (err: unknown) {
        send({ kind: "error", message: err instanceof Error ? err.message : String(err) });
      } finally {
        res.end();
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/export-graph-zip") {
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid JSON body" }));
        return;
      }
      const checked = GraphZipBody.safeParse(rawBody);
      const bundle = checked.success ? graphBundles.get(checked.data.bundleId) : undefined;
      if (bundle === undefined) {
        res.writeHead(checked.success ? 404 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: checked.success ? "Unknown or expired bundleId; resurrect the project again" : "Body must be { bundleId: uuid }" }));
        return;
      }
      const archive = graphBundleZip(bundle);
      const fileName = `lazarus-${sanitizeIdentifier(bundle.name).replace(/[^\w-]/g, "_")}-project.zip`;
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": archive.length,
        "Cache-Control": "no-store",
      });
      res.end(archive);
      return;
    }
    if (req.method === "GET" && routePath === "/api/kiro-dna") {
      const reply = (status: number, payload: unknown): void => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      const query = new URL(req.url ?? "/", "http://localhost").searchParams;
      const spec = query.get("spec");
      const doc = query.get("doc") ?? "requirements";
      if (spec === null) {
        reply(200, readKiroDna(repoRoot));
        return;
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(spec) || spec.includes("..") || !(SPEC_DOCUMENTS as readonly string[]).includes(doc)) {
        reply(400, { error: `spec must be a spec folder name and doc one of ${SPEC_DOCUMENTS.join(", ")}` });
        return;
      }
      const text = resolveKiroDocument(repoRoot, spec, doc);
      if (text === undefined) {
        reply(404, { error: `no ${doc}.md for spec "${spec}"` });
        return;
      }
      reply(200, { spec, doc, text });
      return;
    }
    if (req.method === "POST" && routePath === "/api/scan") {
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        res.writeHead(err instanceof PayloadTooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" }));
        return;
      }
      const checked = ScanBody.safeParse(rawBody);
      if (!checked.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Body must be { legacyCode: string } (at most 64000 characters)" }));
        return;
      }
      // Parse only: the pasted code is never executed here.
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(describePaste(checked.data.legacyCode)));
      return;
    }
    if (req.method === "POST" && routePath === "/api/policy-report") {
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        res.writeHead(err instanceof PayloadTooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" }));
        return;
      }
      const checked = PolicyBody.safeParse(rawBody);
      if (!checked.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Body must be { legacyCode: string, policy?: \"drop-in\" | \"hardened\" }" }));
        return;
      }
      // Parse only: the code is never executed here.
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(buildPolicyReport(checked.data.legacyCode, checked.data.policy)));
      return;
    }
    if (req.method === "POST" && routePath === "/api/mutation-audit") {
      const reply = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        reply(err instanceof PayloadTooLarge ? 413 : 400, { error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" });
        return;
      }
      const checked = MutationAuditBodySchema.safeParse(rawBody);
      if (!checked.success) {
        reply(400, { error: `Invalid audit request: ${checked.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}` });
        return;
      }
      if (auditBusy) {
        reply(429, { error: "A mutation audit is already running", code: "BUSY" });
        return;
      }
      auditBusy = true;
      try {
        auditLegacy ??= new PooledProbeRunner({ idleCloseMs });
        auditModern ??= new PooledProbeRunner({ idleCloseMs });
        const body = checked.data;
        const asyncEntry = asyncEntryOf(body.legacyCode, body.modernCode);
        const asyncJs = asyncEntry !== undefined ? stripAsyncTypes(body.modernCode, asyncEntry) : undefined;
        const result =
          asyncEntry !== undefined && asyncJs !== undefined
            ? await runMutationAudit({
                // Error-first module: the legacy settle harness against the async module (and its mutants), settled in the sandbox.
                legacyCode: asyncEntry.style === "promise-chain" ? buildPromiseHarness(body.legacyCode, asyncEntry) : buildLegacyHarness(body.legacyCode, asyncEntry),
                modernCode: asyncJs,
                schema: Object.fromEntries(asyncEntry.params.map((p) => [p, body.schema[p] ?? "string"])),
                executors: { legacy: auditLegacy, modern: auditModern },
                asyncHarness: {
                  wrap: (code) => buildModernHarness(code, asyncEntry.name, asyncEntry.params),
                  // The same literal dictionary the resurrection fuzzed with, so validation branches are reached.
                  examples: literalExamples(body.legacyCode, Object.fromEntries(asyncEntry.params.map((p) => [p, body.schema[p] ?? "string"]))),
                },
                ...(body.seed !== undefined ? { seed: body.seed } : {}),
              })
            : await runMutationAudit({
                // The oracle runs exactly what /api/resurrect ran: the extracted specimen expression.
                legacyCode: scanLegacyAst(body.legacyCode).primaryExpression,
                modernCode: body.modernCode,
                schema: body.schema,
                executors: { legacy: auditLegacy, modern: auditModern },
                ...(body.seed !== undefined ? { seed: body.seed } : {}),
              });
        reply(200, { ...result });
      } catch (err: unknown) {
        reply(500, { error: err instanceof Error ? err.message : "Mutation audit failed", code: "INTERNAL_ERROR" });
      } finally {
        auditBusy = false;
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/compare-naive") {
      const reply = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        reply(err instanceof PayloadTooLarge ? 413 : 400, { error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" });
        return;
      }
      const checked = CompareNaiveBodySchema.safeParse(rawBody);
      if (!checked.success) {
        reply(400, { error: `Invalid comparison request: ${checked.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}` });
        return;
      }
      // Parse only: the legacy code runs exclusively inside the sandbox workers below.
      const scan = scanLegacyAst(checked.data.legacyCode);
      const schema = checked.data.schema ?? scan.suggestedSchema;
      if (Object.keys(schema).length === 0) {
        reply(422, { error: "No input to fuzz: give a schema or a specimen with parameters", code: "NO_SCHEMA" });
        return;
      }
      const legacy = scan.primaryExpression;
      const naive = naiveRefactor(legacy);
      if (naive.parseError !== undefined) {
        reply(422, { error: `The specimen does not parse: ${naive.parseError}`, code: "PARSE_ERROR" });
        return;
      }
      if (naive.rewrites.length === 0) {
        reply(200, { naiveCode: naive.naiveCode, rewrites: [], passed: true, totalRuns: 0, schema, note: "No naive-trap pattern (| 0, >> 0, ~~, ==, var) in this specimen: a typical LLM rewrite would leave it as is, so there is nothing to compare." });
        return;
      }
      if (naiveBusy) {
        reply(429, { error: "A naive comparison is already running", code: "BUSY" });
        return;
      }
      naiveBusy = true;
      try {
        naiveLegacy ??= new PooledProbeRunner({ idleCloseMs });
        naiveModern ??= new PooledProbeRunner({ idleCloseMs });
        const fuzzer = new DifferentialFuzzer({ legacy: naiveLegacy, modern: naiveModern });
        const report = await fuzzer.fuzz(legacy, naive.naiveCode, schema, { numRuns: COMPARE_NAIVE_RUNS, exact: true, boundary: true, seed: checked.data.seed ?? 1337 });
        const cx = report.counterexample;
        reply(200, {
          naiveCode: naive.naiveCode,
          rewrites: naive.rewrites,
          passed: report.passed,
          totalRuns: report.totalRuns,
          schema,
          ...(report.passed || cx === undefined
            ? { note: `The naive rewrite matched the legacy code on all ${report.totalRuns} exact Object.is runs: no trap for this specimen over the fuzzed domain.` }
            : { counterexample: { input: formatInputs(cx.inputs), inputs: cx.inputs, legacyOutput: formatOutcome(cx.legacy), naiveOutput: formatOutcome(cx.modern), reason: cx.reason } }),
        });
      } catch (err: unknown) {
        reply(500, { error: err instanceof Error ? err.message : "Naive comparison failed", code: "INTERNAL_ERROR" });
      } finally {
        naiveBusy = false;
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/edge-gauntlet") {
      const reply = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        reply(err instanceof PayloadTooLarge ? 413 : 400, { error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" });
        return;
      }
      const checked = EdgeGauntletBodySchema.safeParse(rawBody);
      if (!checked.success) {
        reply(400, { error: `Invalid edge gauntlet request: ${checked.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}` });
        return;
      }
      let prepared: ReturnType<typeof prepareEdgeGauntlet>;
      try {
        // Parse only: the specimen runs exclusively inside the sandbox workers below.
        prepared = prepareEdgeGauntlet(checked.data);
      } catch (err: unknown) {
        if (err instanceof EdgeGauntletError) reply(err.status, { error: err.message, code: err.code });
        else reply(500, { error: err instanceof Error ? err.message : "Edge gauntlet failed", code: "INTERNAL_ERROR" });
        return;
      }
      if (gauntletBusy) {
        reply(429, { error: "An edge gauntlet is already running", code: "BUSY" });
        return;
      }
      gauntletBusy = true;
      try {
        gauntletLegacy ??= new PooledProbeRunner({ idleCloseMs });
        gauntletModern ??= new PooledProbeRunner({ idleCloseMs });
        const result = await runEdgeGauntlet(checked.data, { legacy: gauntletLegacy, modern: gauntletModern });
        reply(200, { ...result, naiveApplies: prepared.naiveApplies, naiveCode: prepared.naiveCode });
      } catch (err: unknown) {
        if (err instanceof EdgeGauntletError) reply(err.status, { error: err.message, code: err.code });
        else reply(500, { error: err instanceof Error ? err.message : "Edge gauntlet failed", code: "INTERNAL_ERROR" });
      } finally {
        gauntletBusy = false;
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/redteam") {
      const reply = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        reply(err instanceof PayloadTooLarge ? 413 : 400, { error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" });
        return;
      }
      const checked = RedTeamBodySchema.safeParse(rawBody);
      if (!checked.success) {
        reply(400, { error: "attack must be one of: infinite-loop, process-exit, heap-bomb, prototype-escape" });
        return;
      }
      // One attack at a time, so this endpoint cannot be used to stack heap bombs.
      if (redTeamBusy) {
        reply(429, { error: "Another red-team attack is still running", code: "BUSY" });
        return;
      }
      redTeamBusy = true;
      try {
        redTeamPool ??= new PooledProbeRunner({ idleCloseMs });
        reply(200, { ...(await runRedTeam(redTeamPool, checked.data.attack)) });
      } catch (err: unknown) {
        reply(500, { error: err instanceof Error ? err.message : "Red-team run failed", code: "INTERNAL_ERROR" });
      } finally {
        redTeamBusy = false;
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/verify-certificate") {
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        const tooLarge = err instanceof PayloadTooLarge;
        res.writeHead(tooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: tooLarge ? "Payload too large" : "Invalid JSON body" }));
        return;
      }
      const checkedBody = VerifyCertificateBodySchema.safeParse(rawBody);
      if (!checkedBody.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Invalid verification request: ${checkedBody.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}` }));
        return;
      }
      let verdict = verifyCertificate(checkedBody.data);
      const signedLegacy = checkedBody.data.payload.legacySha256;
      if (verdict.valid && checkedBody.data.legacyCode !== undefined && sha256Hex(checkedBody.data.legacyCode) !== signedLegacy) {
        verdict = { ...verdict, valid: false, reason: "Legacy digest mismatch: the legacy code differs from the signed SHA-256" };
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(verdict));
      return;
    }    if (req.method === "POST" && routePath === "/api/perf-parity") {
      const reply = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        reply(err instanceof PayloadTooLarge ? 413 : 400, { error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" });
        return;
      }
      const checkedPerf = PerfParityBodySchema.safeParse(rawBody);
      if (!checkedPerf.success) {
        reply(400, { error: `Invalid perf-parity request: ${checkedPerf.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}` });
        return;
      }
      if (perfBusy) {
        reply(429, { error: "A performance benchmark is already running", code: "BUSY" });
        return;
      }
      perfBusy = true;
      try {
        perfLegacy ??= new PooledProbeRunner({ probeTimeoutMs: PERF_PROBE_TIMEOUT_MS, idleCloseMs });
        perfModern ??= new PooledProbeRunner({ probeTimeoutMs: PERF_PROBE_TIMEOUT_MS, idleCloseMs });
        const { legacyCode, modernCode, schema, functionName } = checkedPerf.data;
        reply(
          200,
          { ...(await runPerfParity({ legacy: perfLegacy, modern: perfModern, legacyCode, modernCode, ...(schema !== undefined ? { schema } : {}), ...(functionName !== undefined ? { functionName } : {}) })) }
        );
      } catch (err: unknown) {
        if (err instanceof PerfParityError) reply(err.status, { error: err.message });
        else if (err instanceof SandboxError) reply(err.code === "TIMEOUT" ? 422 : 500, { error: err.code === "TIMEOUT" ? "The benchmark exceeded its time limit, so no timing was reported" : `Sandbox error: ${err.message}`, code: err.code });
        else reply(500, { error: err instanceof Error ? err.message : "Performance benchmark failed", code: "INTERNAL_ERROR" });
      } finally {
        perfBusy = false;
      }
      return;
    }    if (req.method === "POST" && routePath === "/api/verify-bundle") {
      // The raw bytes of a Lazarus .zip PR archive: certificate.json is checked against the file it names (SHA-256 + Ed25519).
      let archive: Buffer;
      try {
        archive = await readBuffer(req, VERIFY_BUNDLE_MAX_BYTES);
      } catch (err: unknown) {
        const tooLarge = err instanceof PayloadTooLarge;
        res.writeHead(tooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: tooLarge ? `Archive too large (the limit is ${VERIFY_BUNDLE_MAX_BYTES} bytes)` : "Could not read the request body" }));
        return;
      }
      if (archive.length === 0) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Send the .zip archive as the request body" }));
        return;
      }
      // A Tab 2 multi-file project archive has no certificate.json by design: describe it instead of reporting a tamper. Archives with a certificate.json never match.
      const project = detectProjectArchive(archive);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(project !== null ? { ...project, bytes: archive.length } : { ...verifyBundleZip(archive, VERIFY_BUNDLE_LIMITS), bytes: archive.length }));
      return;
    }
    if (req.method === "POST" && routePath === "/api/emit-target") {
      const reply = (status: number, payload: Record<string, unknown>): void => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        reply(err instanceof PayloadTooLarge ? 413 : 400, { error: err instanceof PayloadTooLarge ? "Payload too large" : "Invalid JSON body" });
        return;
      }
      const checkedEmit = EmitTargetBodySchema.safeParse(rawBody);
      if (!checkedEmit.success) {
        reply(400, { error: `Invalid emit-target request: ${checkedEmit.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}` });
        return;
      }
      const emit = checkedEmit.data;
      const cacheKey = sha256Hex(JSON.stringify([emit.target, emit.name ?? "", emit.legacyCode, emit.modernCode, emit.schema ?? null, emit.functions ?? null, emit.fuzzRuns ?? null, emit.typeSignature ?? null]));
      const hit = emitCache.get(cacheKey);
      if (hit !== undefined) {
        emitCache.delete(cacheKey); // LRU: re-insert as the newest entry
        emitCache.set(cacheKey, hit);
        reply(200, { ...hit, cached: true });
        return;
      }
      if (emitBusy) {
        reply(429, { error: "Another target emit is still running", code: "BUSY" });
        return;
      }
      emitBusy = true;
      try {
        const { bundle } = await buildUnsignedExportBundle({
          legacyCode: emit.legacyCode,
          modernCode: emit.modernCode,
          ...(emit.name !== undefined ? { specimenName: emit.name } : {}),
          ...(emit.schema !== undefined ? { schema: emit.schema } : {}),
          ...(emit.functions !== undefined ? { functions: emit.functions } : {}),
          ...(emit.fuzzRuns !== undefined ? { fuzzRuns: emit.fuzzRuns } : {}),
          ...(emit.typeSignature !== undefined ? { typeSignature: emit.typeSignature } : {}),
        });
        const code = bundle.targets?.[emit.target];
        if (code === undefined) {
          reply(500, { error: "The bundle has no such target" });
          return;
        }
        const file = TARGET_FILES[emit.target];
        // The shared strict verifier; a .mjs file switches it to allowJs + checkJs (still strict).
        const typecheck = await verifyStrictTypeScript({ [file]: code });
        const ast = emit.target === "mjs" ? compareRuntimeAst(code, emit.modernCode) : undefined;
        const payload: Record<string, unknown> = {
          target: emit.target,
          file,
          code,
          typecheck: { passed: typecheck.passed, errorCount: typecheck.errorCount, filesChecked: typecheck.filesChecked, tsVersion: typecheck.tsVersion, engine: typecheck.engine, summary: describeTypecheck(typecheck), diagnostics: typecheck.diagnostics.slice(0, 5) },
          ...(ast !== undefined ? { astEquivalence: ast } : {}),
          verified: typecheck.passed && (ast === undefined || ast.equivalent),
        };
        emitCache.set(cacheKey, payload);
        while (emitCache.size > EMIT_CACHE_MAX) {
          const oldest = emitCache.keys().next();
          if (oldest.done === true) break;
          emitCache.delete(oldest.value);
        }
        reply(200, { ...payload, cached: false });
      } catch (err: unknown) {
        reply(400, { error: err instanceof Error ? err.message : "Could not emit the target" });
      } finally {
        emitBusy = false;
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/audit-sarif") {
      let rawBody: unknown;
      try {
        rawBody = await readJsonUnknown(req);
      } catch (err: unknown) {
        const tooLarge = err instanceof PayloadTooLarge;
        res.writeHead(tooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: tooLarge ? "Payload too large" : "Invalid JSON body" }));
        return;
      }
      const checkedAudit = AuditSarifBodySchema.safeParse(rawBody);
      if (!checkedAudit.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Invalid audit request: ${checkedAudit.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}` }));
        return;
      }
      try {
        const audit = runAuditSarif(checkedAudit.data, examplesDir);
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(audit));
      } catch (err: unknown) {
        const known = err instanceof AuditSarifError;
        res.writeHead(known ? err.status : 500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Audit failed" }));
      }
      return;
    }
    if (req.method === "GET" && routePath === "/api/duel-relics") {
      // Static data for the V32 card: no sandbox, no network.
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ relics: DUEL_RELICS.map(({ lazarusJs: _twin, invoke: _invoke, ...shown }) => shown) }));
      return;
    }
    if (req.method === "POST" && routePath === "/api/duel") {
      let raw: unknown;
      try {
        raw = await readJsonUnknown(req);
      } catch (err: unknown) {
        const tooLarge = err instanceof PayloadTooLarge;
        res.writeHead(tooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: tooLarge ? "Payload too large" : "Invalid JSON body" }));
        return;
      }
      const parsed = DuelBodySchema.safeParse(raw);
      if (!parsed.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid duel payload", issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) }));
        return;
      }
      if (duelBusy) {
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Another duel is running. Try again in a moment." }));
        return;
      }
      duelBusy = true;
      try {
        duelPool ??= new PooledProbeRunner({ idleCloseMs });
        const result = await runDuel(duelPool, parsed.data);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } finally {
        duelBusy = false;
      }
      return;
    }
    if (req.method === "POST" && routePath === "/api/probe") {
      let raw: unknown;
      try {
        raw = await readJsonUnknown(req);
      } catch (err: unknown) {
        const tooLarge = err instanceof PayloadTooLarge;
        res.writeHead(tooLarge ? 413 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: tooLarge ? "Payload too large" : "Invalid JSON body" }));
        return;
      }
      const parsed = ProbeBodySchema.safeParse(raw);
      if (!parsed.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "Invalid probe payload",
            issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
          })
        );
        return;
      }
      const { legacyCode, modernCode, context, functionName, compareNaive } = parsed.data;
      const pools = probePools();
      // Legacy runs exactly what /api/resurrect ran: the extracted specimen expression.
      const legacyRunnable = scanLegacyAst(legacyCode, functionName === undefined ? {} : { functionName }).primaryExpression;
      const [legacy, modern] = await Promise.all([
        probeSide(pools.legacy, legacyRunnable, context),
        probeSide(pools.modern, modernCode, context),
      ]);
      const base = compareProbeSides(legacy, modern);
      if (compareNaive !== true) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(base));
        return;
      }
      const naiveResult = naiveRefactor(legacyRunnable);
      const naive = await probeSide(pools.modern, naiveResult.naiveCode, context);
      const vsLegacy = compareProbeSides(legacy, naive);
      // 3-way view: positive zero is shown as "+0" so it reads differently from "-0".
      const exact = (entry: { side: ProbeSide; value: unknown }): ProbeSide => (entry.side.ok && Object.is(entry.value, 0) ? { ...entry.side, display: "+0" } : entry.side);
      const response: ProbeResponse = {
        ...base,
        legacy: exact(legacy),
        modern: exact(modern),
        naive: exact(naive),
        naiveCode: naiveResult.naiveCode,
        naiveApplies: naiveResult.parseError === undefined && naiveResult.rewrites.length > 0,
        naiveDiverges: !vsLegacy.exactParity,
        naiveReason: vsLegacy.reason.replace(/modern/g, "naive"),
        lazarusMatchesLegacy: base.exactParity,
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(response));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  server.on("close", () => {
    void Promise.all([probeLegacy?.close(), probeModern?.close(), duelPool?.close(), redTeamPool?.close(), auditLegacy?.close(), auditModern?.close(), naiveLegacy?.close(), naiveModern?.close(), gauntletLegacy?.close(), gauntletModern?.close(), perfLegacy?.close(), perfModern?.close(), closeSharedTsVerifier()]);
  });
  return server;
}

const isMain =
  process.argv[1] !== undefined &&
  nodePath.resolve(process.argv[1]) === nodePath.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createWebServer();
  server.listen(port, () => {
    console.log(`Lazarus Operating Table listening on http://localhost:${port}`);
  });
}


