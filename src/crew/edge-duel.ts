// V32 Interactive Edge-Case Duel: three famous historical JS relics, each as Original ES5, a realistic Naive LLM Rewrite and Lazarus TypeScript.
// All three run only inside the pooled sandbox worker (fresh node:vm context per run). The user's input travels as JSON context data and is parsed
// inside the sandbox; it is never evaluated on the host.
import { z } from "zod";
import { areOutputsEquivalent } from "../fuzzer/differential.js";
import type { PooledProbeRunner } from "../sandbox/pool.js";
import { SandboxError } from "../sandbox/errors.js";
import { decodeTagged, describeValue } from "../sandbox/tagged.js";

export const DUEL_RELIC_IDS = ["left-pad", "crc32-bitwise", "deep-merge-es5"] as const;
export type DuelRelicId = (typeof DUEL_RELIC_IDS)[number];
export const DUEL_INPUT_MAX_CHARS = 2000;

export interface DuelRelic {
  readonly id: DuelRelicId;
  readonly title: string;
  readonly year: string;
  readonly summary: string;
  /** How the typed input is used, shown next to the verdict. */
  readonly callHint: string;
  readonly defaultInput: string;
  /** Original ES5 CommonJS. */
  readonly original: string;
  /** Realistic LLM rewrite with the subtle bug LLMs really introduce. */
  readonly naive: string;
  readonly naiveBug: string;
  /** Lazarus Verified strict TypeScript (what the user reads). */
  readonly lazarusTs: string;
  /** Behaviourally identical CommonJS twin of `lazarusTs`, which is what the sandbox runs. A test keeps the two in sync. */
  readonly lazarusJs: string;
  /** Statements run inside the sandbox after the export is loaded into `fn` and the input into `v`; they return the outcome value. */
  readonly invoke: string;
}

const LEFT_PAD_ORIGINAL = `// left-pad (2016): the npm package whose removal broke the internet.
module.exports = leftPad;
function leftPad(str, len, ch) {
  str = str + '';
  len = len - str.length;
  if (len <= 0) return str;
  if (!ch && ch !== 0) ch = ' ';
  ch = ch + '';
  var pad = '';
  while (true) {
    if (len & 1) pad += ch;
    len >>= 1;
    if (len) ch += ch;
    else break;
  }
  return pad + str;
}
`;
const LEFT_PAD_NAIVE = `// Naive LLM rewrite: "just use String.prototype.padStart".
module.exports = function leftPad(str, len, ch) {
  return String(str).padStart(len, ch || ' ');
};
`;
const LEFT_PAD_TS = `// Lazarus Verified TypeScript (strict): same coercions as the ES5 original, down to -0 and 0.
export function leftPad(str: string, len: number, ch?: string | number): string {
  const text = str + "";
  let count = len - text.length;
  if (count <= 0) return text;
  let fill: string | number | undefined = ch;
  if (!fill && fill !== 0) fill = " ";
  let unit = fill + "";
  let pad = "";
  for (;;) {
    if (count & 1) pad += unit;
    count >>= 1;
    if (count) unit += unit;
    else break;
  }
  return pad + text;
}
`;
const LEFT_PAD_JS = `module.exports = leftPad;
function leftPad(str, len, ch) {
  const text = str + "";
  let count = len - text.length;
  if (count <= 0) return text;
  let fill = ch;
  if (!fill && fill !== 0) fill = " ";
  let unit = fill + "";
  let pad = "";
  for (;;) {
    if (count & 1) pad += unit;
    count >>= 1;
    if (count) unit += unit;
    else break;
  }
  return pad + text;
}
`;

const CRC_TABLE_ES5 = `var TABLE = [];
(function () {
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    TABLE[n] = c >>> 0;
  }
})();
`;
const CRC_ORIGINAL = `// crc32 (bitwise): 32-bit unsigned checksum built on | 0 and >>> 0.
${CRC_TABLE_ES5}module.exports = crc32;
function crc32(str) {
  var crc = 0 ^ (-1);
  for (var i = 0; i < str.length; i++) crc = (crc >>> 8) ^ TABLE[(crc ^ str.charCodeAt(i)) & 0xFF];
  return (crc ^ (-1)) >>> 0;
}
`;
const CRC_NAIVE = `// Naive LLM rewrite: ">>> 8 is just a divide by 256", and "the result is a number, so no >>> 0".
${CRC_TABLE_ES5}module.exports = function crc32(str) {
  var crc = 0xFFFFFFFF;
  for (var i = 0; i < str.length; i++) crc = Math.floor(crc / 256) ^ TABLE[(crc ^ str.charCodeAt(i)) & 0xFF];
  return crc ^ 0xFFFFFFFF;
};
`;
const CRC_TS = `// Lazarus Verified TypeScript (strict): unsigned arithmetic kept with >>> 0 exactly where the ES5 original had it.
const TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();
export function crc32(input: string): number {
  let crc = 0 ^ -1;
  for (let i = 0; i < input.length; i++) crc = (crc >>> 8) ^ (TABLE[(crc ^ input.charCodeAt(i)) & 0xff] as number);
  return (crc ^ -1) >>> 0;
}
`;
const CRC_JS = `const TABLE = (() => {
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();
module.exports = crc32;
function crc32(input) {
  let crc = 0 ^ -1;
  for (let i = 0; i < input.length; i++) crc = (crc >>> 8) ^ TABLE[(crc ^ input.charCodeAt(i)) & 0xff];
  return (crc ^ -1) >>> 0;
}
`;

const MERGE_ORIGINAL = `// deep-merge (ES5): unprotected recursive for..in copy. A "__proto__" key walks into Object.prototype.
module.exports = deepMerge;
function deepMerge(target, source) {
  for (var key in source) {
    if (typeof source[key] === 'object' && source[key] !== null) {
      if (typeof target[key] !== 'object' || target[key] === null) target[key] = {};
      deepMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}
`;
const MERGE_NAIVE = `// Naive LLM rewrite: modern syntax, same hole, and the null guard is lost.
module.exports = function deepMerge(target, source) {
  for (const key of Object.keys(source)) {
    if (typeof source[key] === 'object') {
      if (typeof target[key] !== 'object') target[key] = {};
      deepMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
};
`;
const MERGE_TS = `// Lazarus Verified TypeScript (strict): same merge result, with prototype-reaching keys refused.
const BLOCKED: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
type Bag = Record<string, unknown>;
export function deepMerge(target: Bag, source: unknown): Bag {
  if (typeof source !== "object" || source === null) return target;
  const from = source as Bag;
  for (const key in from) {
    if (BLOCKED.has(key)) continue;
    const value = from[key];
    if (typeof value === "object" && value !== null) {
      const current = Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined;
      target[key] = deepMerge(typeof current === "object" && current !== null ? (current as Bag) : {}, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}
`;
const MERGE_JS = `const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
module.exports = deepMerge;
function deepMerge(target, source) {
  if (typeof source !== "object" || source === null) return target;
  const from = source;
  for (const key in from) {
    if (BLOCKED.has(key)) continue;
    const value = from[key];
    if (typeof value === "object" && value !== null) {
      const current = Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined;
      target[key] = deepMerge(typeof current === "object" && current !== null ? current : {}, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}
`;

export const DUEL_RELICS: readonly DuelRelic[] = [
  {
    id: "left-pad",
    title: "left-pad",
    year: "2016 npm classic",
    summary: "String padding with ES5 coercion rules for the fill character and length.",
    callHint: 'leftPad("ab", 5, input). A JSON array input is used as the full argument list.',
    defaultInput: "0",
    original: LEFT_PAD_ORIGINAL,
    naive: LEFT_PAD_NAIVE,
    naiveBug: "`ch || ' '` turns the fill 0 / -0 into a space, and padStart cuts a multi-character fill that the original repeats whole.",
    lazarusTs: LEFT_PAD_TS,
    lazarusJs: LEFT_PAD_JS,
    invoke: 'return Array.isArray(v) ? fn.apply(null, v) : fn("ab", 5, v);',
  },
  {
    id: "crc32-bitwise",
    title: "crc32-bitwise",
    year: "Legacy bitwise checksum",
    summary: "32-bit CRC built on | 0 and >>> 0, returning an unsigned integer.",
    callHint: "crc32(String(input)): the typed text is checksummed (numbers and JSON become their text form).",
    defaultInput: "123456789",
    original: CRC_ORIGINAL,
    naive: CRC_NAIVE,
    naiveBug: "`Math.floor(crc / 256)` is not `>>> 8` once the value is negative, and the missing final `>>> 0` returns signed results.",
    lazarusTs: CRC_TS,
    lazarusJs: CRC_JS,
    invoke: 'return fn(typeof v === "string" ? v : (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)));',
  },
  {
    id: "deep-merge-es5",
    title: "deep-merge-es5",
    year: "Legacy object merger",
    summary: "Unprotected recursive copy, open to __proto__ prototype pollution.",
    callHint: 'deepMerge({ a: { b: 1 }, keep: true }, input). The result is the merged target, and Object.prototype is checked afterwards.',
    defaultInput: '{"__proto__":{"polluted":true}}',
    original: MERGE_ORIGINAL,
    naive: MERGE_NAIVE,
    naiveBug: "Keeps the `__proto__` hole in modern syntax, and drops `!== null`, so `{\"a\":null}` throws.",
    lazarusTs: MERGE_TS,
    lazarusJs: MERGE_JS,
    invoke: "var out = fn({ a: { b: 1 }, keep: true }, v); return JSON.stringify(out);",
  },
];

export const DuelBodySchema = z.object({ relic: z.enum(DUEL_RELIC_IDS), input: z.string().max(DUEL_INPUT_MAX_CHARS) }).strict();
export type DuelBody = z.infer<typeof DuelBodySchema>;

export function getRelic(id: DuelRelicId): DuelRelic {
  const relic = DUEL_RELICS.find((r) => r.id === id);
  if (relic === undefined) throw new Error(`Unknown relic ${id}`);
  return relic;
}

/** The one script a side runs. `source` is trusted constant relic code; the user's text only arrives as the `duelInput` context value. */
export function buildDuelProgram(relic: DuelRelic, source: string): string {
  return `(function () {
  var names = Object.getOwnPropertyNames(Object.prototype);
  var snap = Object.create(null);
  names.forEach(function (n) { var d = Object.getOwnPropertyDescriptor(Object.prototype, n); snap[n] = { v: d.value, g: d.get, s: d.set }; });
  function changed() {
    var now = Object.getOwnPropertyNames(Object.prototype);
    var out = now.filter(function (n) { return names.indexOf(n) < 0; });
    names.forEach(function (n) {
      var d = Object.getOwnPropertyDescriptor(Object.prototype, n);
      var s = snap[n];
      if (!d || d.value !== s.v || d.get !== s.g || d.set !== s.s) out.push(n);
    });
    return out;
  }
  function parseInput(raw) {
    var t = String(raw).trim();
    if (t === "NaN") return NaN;
    if (t === "-0") return -0;
    if (t === "Infinity") return Infinity;
    if (t === "-Infinity") return -Infinity;
    if (t === "undefined") return undefined;
    try { return JSON.parse(t); } catch (e) { return t; }
  }
  var module = { exports: {} };
  var exports = module.exports;
  try {
    ${source.replace(/\n/g, "\n    ")}
    var fn = module.exports;
    var v = parseInput(duelInput);
    var value = (function () { ${relic.invoke} })();
    return { ok: true, value: value, polluted: changed() };
  } catch (e) {
    return { ok: false, error: String(e && e.name) + ": " + String(e && e.message), polluted: changed() };
  }
})()`;
}

export type DuelVerdict = "GROUND TRUTH" | "EXACT PARITY" | "DIVERGED" | "POLLUTED";

export interface DuelSide {
  readonly ok: boolean;
  /** Human-readable outcome; keeps -0, NaN and undefined distinguishable. */
  readonly display: string;
  readonly error?: string;
  /** Object.prototype members added or changed by the run. */
  readonly pollutedKeys: readonly string[];
  readonly verdict: DuelVerdict;
  /** Outcome equals the Original under Object.is semantics and the prototype is intact. */
  readonly objectIs: boolean;
  readonly durationMs: number;
}

export interface DuelResponse {
  readonly relic: DuelRelicId;
  readonly input: string;
  readonly call: string;
  readonly original: DuelSide;
  readonly naive: DuelSide;
  readonly lazarus: DuelSide;
  readonly naiveVerdict: DuelVerdict;
  readonly lazarusVerdict: DuelVerdict;
  readonly lazarusExactParity: boolean;
}

const SandboxOutcomeSchema = z.object({
  ok: z.boolean(),
  value: z.unknown().optional(),
  error: z.string().optional(),
  polluted: z.array(z.string()),
});
interface RawSide {
  readonly ok: boolean;
  readonly value: unknown;
  readonly error: string | undefined;
  readonly polluted: readonly string[];
  readonly durationMs: number;
}

async function runSide(pool: PooledProbeRunner, relic: DuelRelic, source: string, input: string): Promise<RawSide> {
  const started = Date.now();
  try {
    const result = await pool.run({ code: buildDuelProgram(relic, source), context: { duelInput: input }, encoding: "tagged" });
    const parsed = SandboxOutcomeSchema.safeParse(decodeTagged(result.output));
    if (!parsed.success) return { ok: false, value: undefined, error: "SandboxError: malformed duel outcome", polluted: [], durationMs: result.durationMs };
    return { ok: parsed.data.ok, value: parsed.data.value, error: parsed.data.error, polluted: parsed.data.polluted, durationMs: result.durationMs };
  } catch (err: unknown) {
    const code = err instanceof SandboxError ? err.code : "INTERNAL_ERROR";
    return { ok: false, value: undefined, error: `${code}: ${err instanceof Error ? err.message : String(err)}`, polluted: [], durationMs: Date.now() - started };
  }
}

function sameOutcome(a: RawSide, b: RawSide): boolean {
  if (a.ok !== b.ok) return false;
  return a.ok ? areOutputsEquivalent(a.value, b.value) : a.error === b.error;
}

function toSide(raw: RawSide, verdict: DuelVerdict, objectIs: boolean): DuelSide {
  return {
    ok: raw.ok,
    display: raw.ok ? describeValue(raw.value) : `threw ${raw.error ?? "an error"}`,
    ...(raw.error !== undefined ? { error: raw.error } : {}),
    pollutedKeys: raw.polluted,
    verdict,
    objectIs,
    durationMs: raw.durationMs,
  };
}

/** Runs the three implementations one after another in the given sandbox pool (each in its own fresh vm context). */
export async function runDuel(pool: PooledProbeRunner, body: DuelBody): Promise<DuelResponse> {
  const relic = getRelic(body.relic);
  const original = await runSide(pool, relic, relic.original, body.input);
  const naive = await runSide(pool, relic, relic.naive, body.input);
  const lazarus = await runSide(pool, relic, relic.lazarusJs, body.input);
  const judge = (side: RawSide): { verdict: DuelVerdict; exact: boolean } => {
    const exact = sameOutcome(original, side) && side.polluted.length === 0;
    return { verdict: side.polluted.length > 0 ? "POLLUTED" : exact ? "EXACT PARITY" : "DIVERGED", exact };
  };
  const n = judge(naive);
  const l = judge(lazarus);
  return {
    relic: relic.id,
    input: body.input,
    call: relic.callHint,
    original: toSide(original, "GROUND TRUTH", true),
    naive: toSide(naive, n.verdict, n.exact),
    lazarus: toSide(lazarus, l.verdict, l.exact),
    naiveVerdict: n.verdict,
    lazarusVerdict: l.verdict,
    lazarusExactParity: l.exact,
  };
}
