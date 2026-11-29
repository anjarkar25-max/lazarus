// Live Latency Cliff Proof (V24): measures a catastrophic regex before and after `redos-regex-fix`, inside the existing sandbox worker.
//
// Two short-lived pools of their own, each with a strict per-probe timeout (REDOS_PROBE_TIMEOUT_MS), closed when the proof ends. The legacy code
// is run on a short crafted attack string that makes its regex backtrack for seconds; the sandbox kills that worker after the timeout, so the
// proof can never hang the server (or a Render instance). Nothing runs on the host. Three measurements per side:
//   1. a benign valid input: both answer in under BENIGN_LIMIT_MS with exact Object.is parity;
//   2. a short (12 character) attack string: both answer, exact parity;
//   3. the 32 character attack string: the legacy side hits the timeout, the resurrected side answers in under BENIGN_LIMIT_MS.
import { areOutputsEquivalent } from "../fuzzer/differential.js";
import type { InputSchema, ParamKind } from "../fuzzer/types.js";
import { PooledProbeRunner } from "../sandbox/pool.js";
import { decodeTagged } from "../sandbox/tagged.js";
import type { ProbeExecutor } from "../sandbox/types.js";
import { parseProgram } from "./ast-modernizer.js";
import { analyze } from "./ast-scope.js";
import { toCallableBody } from "./perf-parity.js";
import { attackString, findRegexDosSites, type RegexDosSite } from "./redos-exorcist.js";

/** Per-probe watchdog of the proof's pools: far below the 3000 ms of the regular pools. */
export const REDOS_PROBE_TIMEOUT_MS = 400;
/** A side counts as fast when its in-sandbox time is below this. */
export const BENIGN_LIMIT_MS = 5;
export const ATTACK_LENGTH = 32;
export const SHORT_ATTACK_LENGTH = 12;
const BENIGN_RUNS = 3;

export interface RedosProof {
  /** The cliff was measured: parity on both safe inputs, the legacy side timed out on the attack, the resurrected side was fast. */
  readonly proven: boolean;
  readonly timeoutMs: number;
  /** The regex the attack targets, before and after, as written. */
  readonly legacyRegex: string;
  readonly fixedRegex: string;
  readonly benign: { readonly input: string; readonly legacyMs: number; readonly resurrectedMs: number; readonly parity: boolean; readonly fast: boolean };
  readonly shortAttack: { readonly length: number; readonly parity: boolean };
  readonly attack: {
    readonly length: number;
    readonly input: string;
    readonly legacyTimedOut: boolean;
    /** Wall time until the legacy side answered or was stopped. */
    readonly legacyMs: number;
    readonly resurrectedMs: number;
    readonly resurrectedFast: boolean;
    /** What the resurrected code answered (JSON text, clipped). */
    readonly resurrectedAnswer: string;
  };
  readonly summary: string;
}

const NEUTRAL: Readonly<Record<ParamKind, unknown>> = { integer: 1, number: 1, string: "a", boolean: true, json: null };

/** Runs the function body inside the sandbox and times only that call with the sandbox clock. */
const TIMED_PROBE = `(function (cfg) {
  var fn = new Function(cfg.params.join(","), cfg.body);
  var t0 = Date.now(), value, threw = null;
  try { value = fn.apply(undefined, cfg.args); } catch (e) { threw = String(e && e.message !== undefined ? e.message : e); }
  return { ms: Date.now() - t0, threw: threw, value: value };
})(lzRedos)`;

interface Timing {
  readonly ms: number;
  readonly timedOut: boolean;
  readonly value: unknown;
  readonly threw: string | null;
  /** The sandbox answered (no timeout, no sandbox failure). */
  readonly answered: boolean;
}

async function timed(executor: ProbeExecutor, params: readonly string[], body: string, args: readonly unknown[]): Promise<Timing> {
  const wall = performance.now();
  try {
    const res = await executor.run({ code: TIMED_PROBE, context: { lzRedos: { params, body, args } }, encoding: "tagged" });
    const out = decodeTagged(res.output);
    if (typeof out !== "object" || out === null) return { ms: Math.round(performance.now() - wall), timedOut: false, value: undefined, threw: "no result", answered: false };
    const rec = out as { ms?: unknown; value?: unknown; threw?: unknown };
    return { ms: typeof rec.ms === "number" ? rec.ms : 0, timedOut: false, value: rec.value, threw: typeof rec.threw === "string" ? rec.threw : null, answered: true };
  } catch (err: unknown) {
    const code = (err as { code?: unknown } | null)?.code;
    return { ms: Math.round(performance.now() - wall), timedOut: code === "TIMEOUT", value: undefined, threw: err instanceof Error ? err.message : String(err), answered: false };
  }
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};
const same = (a: Timing, b: Timing): boolean => a.answered && b.answered && a.threw === b.threw && areOutputsEquivalent(a.value, b.value);
const clip = (text: string, n = 120): string => (text.length > n ? `${text.slice(0, n - 3)}...` : text);

/** Sites of one program (no execution). */
function sitesOf(code: string): RegexDosSite[] {
  const parsed = parseProgram(code);
  return "error" in parsed ? [] : findRegexDosSites(analyze(parsed.ast));
}

export interface RedosProofInput {
  /** The legacy specimen as the orchestrator probes it (an expression program that ends in the call), as `request.legacyCode`. */
  readonly legacyCode: string;
  readonly modernCode: string;
  readonly schema: InputSchema;
  /** Test hook: use these executors (never closed here) instead of two pools of 400 ms. */
  readonly executors?: { readonly legacy: ProbeExecutor; readonly modern: ProbeExecutor };
  readonly shouldCancel?: () => boolean;
}

/**
 * Undefined when there is nothing to prove (the legacy code has no catastrophic regex that the rewrite removed), or when the sandbox could not be used.
 * Never throws for a sandbox failure.
 */
export async function runRedosProof(input: RedosProofInput): Promise<RedosProof | undefined> {
  const legacySites = sitesOf(input.legacyCode);
  const modernSites = sitesOf(input.modernCode);
  const target = legacySites.find((s) => s.fixedPattern !== undefined && s.hazards.some((h) => h.kind === "nested-quantifier")) ?? undefined;
  const hazard = target?.hazards.find((h) => h.kind === "nested-quantifier");
  if (target === undefined || hazard === undefined || target.fixedPattern === undefined || modernSites.length >= legacySites.length) return undefined;
  const params = Object.keys(input.schema);
  const legacyBody = toCallableBody(input.legacyCode);
  const modernBody = toCallableBody(input.modernCode);
  if (params.length === 0 || legacyBody === undefined || modernBody === undefined) return undefined;
  const argsFor = (text: string): unknown[] => params.map((p) => (input.schema[p] === "string" ? text : NEUTRAL[input.schema[p] ?? "string"]));
  const benignText = (hazard.witness.length > 0 ? hazard.witness : "a").repeat(8).slice(0, 8);
  const shortText = attackString(hazard, SHORT_ATTACK_LENGTH);
  const attackText = attackString(hazard, ATTACK_LENGTH);

  const owned = input.executors === undefined;
  const legacyRunner = input.executors?.legacy ?? new PooledProbeRunner({ probeTimeoutMs: REDOS_PROBE_TIMEOUT_MS });
  const modernRunner = input.executors?.modern ?? new PooledProbeRunner({ probeTimeoutMs: REDOS_PROBE_TIMEOUT_MS });
  try {
    // Warm both workers up first, so the first measurement never includes a process start.
    await Promise.all([legacyRunner.run({ code: "1" }), modernRunner.run({ code: "1" })]);
    if (input.shouldCancel?.() === true) return undefined;
    const benignLegacy: Timing[] = [];
    const benignModern: Timing[] = [];
    for (let i = 0; i < BENIGN_RUNS; i++) {
      benignLegacy.push(await timed(legacyRunner, params, legacyBody, argsFor(benignText)));
      benignModern.push(await timed(modernRunner, params, modernBody, argsFor(benignText)));
    }
    const benignL = benignLegacy[0] as Timing;
    const benignM = benignModern[0] as Timing;
    const benignParity = benignLegacy.every((t, i) => same(t, benignModern[i] as Timing));
    const legacyMs = median(benignLegacy.map((t) => t.ms));
    const modernMs = median(benignModern.map((t) => t.ms));
    const benignFast = benignL.answered && benignM.answered && legacyMs < BENIGN_LIMIT_MS && modernMs < BENIGN_LIMIT_MS;

    const shortL = await timed(legacyRunner, params, legacyBody, argsFor(shortText));
    const shortM = await timed(modernRunner, params, modernBody, argsFor(shortText));

    if (input.shouldCancel?.() === true) return undefined;
    const attackM = await timed(modernRunner, params, modernBody, argsFor(attackText));
    // The legacy probe is last: it is expected to run into the 400 ms limit, which stops its worker.
    const attackL = await timed(legacyRunner, params, legacyBody, argsFor(attackText));
    const resurrectedFast = attackM.answered && attackM.ms < BENIGN_LIMIT_MS;
    const proven = benignParity && benignFast && same(shortL, shortM) && attackL.timedOut && resurrectedFast;
    const fixedRegex = target.kind === "literal" ? `/${target.fixedPattern}/${target.flags}` : `RegExp(${JSON.stringify(target.fixedPattern)})`;
    const answer = clip(JSON.stringify(attackM.value) ?? "undefined");
    return {
      proven,
      timeoutMs: REDOS_PROBE_TIMEOUT_MS,
      legacyRegex: target.text,
      fixedRegex,
      benign: { input: benignText, legacyMs, resurrectedMs: modernMs, parity: benignParity, fast: benignFast },
      shortAttack: { length: shortText.length, parity: same(shortL, shortM) },
      attack: {
        length: attackText.length,
        input: attackText,
        legacyTimedOut: attackL.timedOut,
        legacyMs: attackL.ms,
        resurrectedMs: attackM.ms,
        resurrectedFast,
        resurrectedAnswer: answer,
      },
      summary: `${attackL.timedOut ? `legacy timed out after ${REDOS_PROBE_TIMEOUT_MS} ms` : `legacy answered in ${attackL.ms} ms (no cliff)`} on a ${attackText.length}-character input; resurrected ${attackM.ms} ms. Benign input: legacy ${legacyMs} ms, resurrected ${modernMs} ms, ${benignParity ? "identical result" : "RESULTS DIFFER"}.`,
    };
  } catch {
    return undefined;
  } finally {
    if (owned) {
      await Promise.allSettled([legacyRunner instanceof PooledProbeRunner ? legacyRunner.close() : Promise.resolve(), modernRunner instanceof PooledProbeRunner ? modernRunner.close() : Promise.resolve()]);
    }
  }
}
