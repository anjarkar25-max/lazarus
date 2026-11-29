// ReDoS Exorcist (V24): catastrophic regex backtracking in legacy ES5, found without ever running the regex.
//
// Static side only (Acorn AST + a small regex parser, zero dependencies): every RegExp literal and every `new RegExp("...")` call with a
// string pattern is parsed into a tree, and two hazard shapes are looked for inside an unbounded quantifier (`+`, `*`, `{n,}`):
//   nested-quantifier:       `(a+)+$`, `([a-zA-Z0-9._-]+)+@`, `(\w+\s?)+$`: a loop inside the body can end on a character that the next turn of
//                            the outer loop can also start with, so n characters split in 2^(n-1) ways.
//   overlapping-alternation: `(a|a)+`, `(a|aa)*`, `(\w|\d)+`: two branches match the same text, so each character can be taken two ways.
// The `redos-regex-fix` Necromancer rule rewrites the provable shape `(X+)+` (X is one character atom) into the linear `(X+)`; every other
// hazard is reported (LAZ013) and kept as written. The Live Latency Cliff Proof that runs both versions lives in redos-proof.ts.
import type * as ESTree from "estree";
import { lineOf, walk, type Analysis } from "./ast-scope.js";

// ---------------------------------------------------------------------------
// Character sets: sorted, merged [lo, hi] ranges of UTF-16 code units
// ---------------------------------------------------------------------------
export type CharRange = readonly [number, number];
export type CharSet = readonly CharRange[];
const MAX_UNIT = 0xffff;
const ANY: CharSet = [[0, MAX_UNIT]];

function normalize(ranges: readonly CharRange[]): CharSet {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [];
  for (const [lo, hi] of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}
const union = (...sets: CharSet[]): CharSet => normalize(sets.flat());
function intersect(a: CharSet, b: CharSet): CharSet {
  const out: CharRange[] = [];
  for (const [alo, ahi] of a) {
    for (const [blo, bhi] of b) {
      const lo = Math.max(alo, blo);
      const hi = Math.min(ahi, bhi);
      if (lo <= hi) out.push([lo, hi]);
    }
  }
  return normalize(out);
}
function complement(a: CharSet): CharSet {
  const out: CharRange[] = [];
  let next = 0;
  for (const [lo, hi] of normalize(a)) {
    if (lo > next) out.push([next, lo - 1]);
    next = hi + 1;
  }
  if (next <= MAX_UNIT) out.push([next, MAX_UNIT]);
  return out;
}
const isEmpty = (a: CharSet): boolean => a.length === 0;
const has = (a: CharSet, code: number): boolean => a.some(([lo, hi]) => code >= lo && code <= hi);
/** `i` flag: every ASCII letter of the set also stands for its other case. */
function foldCase(a: CharSet): CharSet {
  const extra: CharRange[] = [];
  for (const [lo, hi] of a) {
    for (let c = Math.max(lo, 65); c <= Math.min(hi, 90); c++) extra.push([c + 32, c + 32]);
    for (let c = Math.max(lo, 97); c <= Math.min(hi, 122); c++) extra.push([c - 32, c - 32]);
  }
  return union(a, extra);
}
const single = (code: number): CharSet => [[code, code]];
const DIGIT: CharSet = [[48, 57]];
const WORD: CharSet = [[48, 57], [65, 90], [95, 95], [97, 122]];
const SPACE: CharSet = normalize([[9, 13], [32, 32], [160, 160], [0x1680, 0x1680], [0x2000, 0x200a], [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000], [0xfeff, 0xfeff]]);
const LINE_TERMINATORS: CharSet = [[10, 10], [13, 13], [0x2028, 0x2029]];

// ---------------------------------------------------------------------------
// Regex parser
// ---------------------------------------------------------------------------
interface Span {
  readonly start: number;
  readonly end: number;
}
export type RNode =
  | (Span & { readonly kind: "alt"; readonly alts: RNode[] })
  | (Span & { readonly kind: "seq"; readonly items: RNode[] })
  | (Span & { readonly kind: "group"; readonly capturing: boolean; readonly body: RNode })
  | (Span & { readonly kind: "look"; readonly body: RNode })
  | (Span & { readonly kind: "atom"; readonly set: CharSet })
  | (Span & { readonly kind: "backref" })
  | (Span & { readonly kind: "assert" })
  | (Span & { readonly kind: "quant"; readonly body: RNode; readonly min: number; readonly max: number; readonly lazy: boolean; readonly qStart: number; readonly qEnd: number });

class Unsupported extends Error {}

class Parser {
  private pos = 0;
  constructor(
    private readonly src: string,
    private readonly ignoreCase: boolean,
    private readonly dotAll: boolean,
    private readonly unicode: boolean
  ) {}

  parse(): RNode {
    const node = this.disjunction();
    if (this.pos < this.src.length) throw new Unsupported(`unexpected "${this.src[this.pos] ?? ""}"`);
    return node;
  }

  private peek(): string | undefined {
    return this.src[this.pos];
  }
  private eat(text: string): boolean {
    if (this.src.startsWith(text, this.pos)) {
      this.pos += text.length;
      return true;
    }
    return false;
  }

  private disjunction(): RNode {
    const start = this.pos;
    const alts: RNode[] = [this.alternative()];
    while (this.eat("|")) alts.push(this.alternative());
    return alts.length === 1 ? (alts[0] as RNode) : { kind: "alt", alts, start, end: this.pos };
  }

  private alternative(): RNode {
    const start = this.pos;
    const items: RNode[] = [];
    for (;;) {
      const c = this.peek();
      if (c === undefined || c === "|" || c === ")") break;
      items.push(this.term());
    }
    return { kind: "seq", items, start, end: this.pos };
  }

  private term(): RNode {
    const start = this.pos;
    const atom = this.atom();
    return this.quantifier(atom, start);
  }

  private quantifier(body: RNode, start: number): RNode {
    const c = this.peek();
    let min: number;
    let max: number;
    const qStart = this.pos;
    if (c === "*") {
      min = 0;
      max = Infinity;
      this.pos++;
    } else if (c === "+") {
      min = 1;
      max = Infinity;
      this.pos++;
    } else if (c === "?") {
      min = 0;
      max = 1;
      this.pos++;
    } else if (c === "{") {
      const m = /^\{(\d+)(?:(,)(\d*))?\}/.exec(this.src.slice(this.pos));
      if (m === null) return body;
      min = Number(m[1]);
      max = m[2] === undefined ? min : m[3] === "" || m[3] === undefined ? Infinity : Number(m[3]);
      this.pos += m[0].length;
    } else {
      return body;
    }
    if (body.kind === "assert") throw new Unsupported("quantified assertion");
    const lazy = this.eat("?");
    return { kind: "quant", body, min, max, lazy, start, end: this.pos, qStart, qEnd: this.pos };
  }

  private atom(): RNode {
    const start = this.pos;
    const c = this.src[this.pos];
    if (c === undefined) throw new Unsupported("unexpected end");
    if (c === "^" || c === "$") {
      this.pos++;
      return { kind: "assert", start, end: this.pos };
    }
    if (c === "(") return this.group();
    if (c === ".") {
      this.pos++;
      return { kind: "atom", set: this.dotAll ? ANY : complement(LINE_TERMINATORS), start, end: this.pos };
    }
    if (c === "[") return this.charClass();
    if (c === "\\") return this.escape();
    if (c === "*" || c === "+" || c === "?") throw new Unsupported("nothing to repeat");
    if (c === "{" && /^\{\d+(?:,\d*)?\}/.test(this.src.slice(this.pos))) throw new Unsupported("nothing to repeat");
    this.pos++;
    return { kind: "atom", set: this.literal(c.charCodeAt(0)), start, end: this.pos };
  }

  private literal(code: number): CharSet {
    return this.ignoreCase ? foldCase(single(code)) : single(code);
  }

  private group(): RNode {
    const start = this.pos;
    this.pos++; // (
    let capturing = true;
    let look = false;
    if (this.eat("?:")) capturing = false;
    else if (this.eat("?=") || this.eat("?!") || this.eat("?<=") || this.eat("?<!")) look = true;
    else if (this.src.startsWith("?<", this.pos)) {
      const close = this.src.indexOf(">", this.pos);
      if (close < 0) throw new Unsupported("unterminated group name");
      this.pos = close + 1;
    } else if (this.peek() === "?") throw new Unsupported("group modifier");
    const body = this.disjunction();
    if (!this.eat(")")) throw new Unsupported("unterminated group");
    return look ? { kind: "look", body, start, end: this.pos } : { kind: "group", capturing, body, start, end: this.pos };
  }

  /** The set of one escape after the backslash (also used inside a class, where `\b` is a backspace and `\B` and digits are literal). */
  private escapeSet(inClass: boolean): CharSet | "backref" | "assert" {
    const c = this.src[this.pos];
    if (c === undefined) throw new Unsupported("dangling backslash");
    this.pos++;
    const fold = (s: CharSet): CharSet => (this.ignoreCase ? foldCase(s) : s);
    switch (c) {
      case "d":
        return DIGIT;
      case "D":
        return complement(DIGIT);
      case "w":
        return fold(WORD);
      case "W":
        return complement(fold(WORD));
      case "s":
        return SPACE;
      case "S":
        return complement(SPACE);
      case "t":
        return single(9);
      case "n":
        return single(10);
      case "v":
        return single(11);
      case "f":
        return single(12);
      case "r":
        return single(13);
      case "0":
        return single(0);
      case "b":
        return inClass ? single(8) : "assert";
      case "B":
        if (inClass) return fold(single(66));
        return "assert";
      case "c": {
        const letter = this.src[this.pos];
        if (letter !== undefined && /[A-Za-z]/.test(letter)) {
          this.pos++;
          return single(letter.charCodeAt(0) % 32);
        }
        return single(92);
      }
      case "x": {
        const m = /^[0-9a-fA-F]{2}/.exec(this.src.slice(this.pos));
        if (m === null) return fold(single(120));
        this.pos += 2;
        return fold(single(parseInt(m[0], 16)));
      }
      case "u": {
        const braces = this.unicode ? /^\{([0-9a-fA-F]+)\}/.exec(this.src.slice(this.pos)) : null;
        if (braces !== null) {
          this.pos += braces[0].length;
          const code = parseInt(braces[1] ?? "0", 16);
          return fold(code > MAX_UNIT ? ANY : single(code));
        }
        const m = /^[0-9a-fA-F]{4}/.exec(this.src.slice(this.pos));
        if (m === null) return fold(single(117));
        this.pos += 4;
        return fold(single(parseInt(m[0], 16)));
      }
      case "p":
      case "P": {
        if (this.unicode && this.src[this.pos] === "{") {
          const close = this.src.indexOf("}", this.pos);
          if (close < 0) throw new Unsupported("unterminated property escape");
          this.pos = close + 1;
          return ANY; // conservative: a property class may overlap anything
        }
        return fold(single(c.charCodeAt(0)));
      }
      case "k":
        if (!inClass && this.src[this.pos] === "<") {
          const close = this.src.indexOf(">", this.pos);
          if (close < 0) throw new Unsupported("unterminated group reference");
          this.pos = close + 1;
          return "backref";
        }
        return fold(single(107));
      default:
        if (c >= "1" && c <= "9") {
          if (inClass) return single(c.charCodeAt(0));
          while (/[0-9]/.test(this.src[this.pos] ?? "")) this.pos++;
          return "backref";
        }
        return fold(single(c.charCodeAt(0)));
    }
  }

  private escape(): RNode {
    const start = this.pos;
    this.pos++; // backslash
    const r = this.escapeSet(false);
    if (r === "backref") return { kind: "backref", start, end: this.pos };
    if (r === "assert") return { kind: "assert", start, end: this.pos };
    return { kind: "atom", set: r, start, end: this.pos };
  }

  private charClass(): RNode {
    const start = this.pos;
    this.pos++; // [
    const negated = this.eat("^");
    const parts: CharSet[] = [];
    const classAtom = (): { set: CharSet; code: number | undefined } => {
      const c = this.src[this.pos];
      if (c === undefined) throw new Unsupported("unterminated class");
      if (c === "\\") {
        this.pos++;
        const r = this.escapeSet(true);
        if (r === "backref" || r === "assert") throw new Unsupported("bad class escape");
        const only = r.length === 1 && r[0] !== undefined && r[0][0] === r[0][1] ? r[0][0] : undefined;
        return { set: r, code: only };
      }
      this.pos++;
      const code = c.charCodeAt(0);
      return { set: this.literal(code), code };
    };
    for (;;) {
      const c = this.peek();
      if (c === undefined) throw new Unsupported("unterminated class");
      if (c === "]") {
        this.pos++;
        break;
      }
      const left = classAtom();
      if (this.peek() === "-" && this.src[this.pos + 1] !== undefined && this.src[this.pos + 1] !== "]") {
        const save = this.pos;
        this.pos++;
        const right = classAtom();
        if (left.code !== undefined && right.code !== undefined) {
          if (right.code < left.code) throw new Unsupported("reversed range");
          parts.push(this.ignoreCase ? foldCase([[left.code, right.code]]) : [[left.code, right.code]]);
          continue;
        }
        this.pos = save; // `\d-x`: the dash is a literal
      }
      parts.push(left.set);
    }
    const set = union(...parts);
    return { kind: "atom", set: negated ? complement(set) : set, start, end: this.pos };
  }
}

export interface ParsedRegex {
  readonly root: RNode;
  readonly pattern: string;
  readonly flags: string;
}
/** Parses a regex source. Returns undefined for syntax this parser does not read (the `v` flag, group modifiers, malformed patterns). */
export function parseRegex(pattern: string, flags = ""): ParsedRegex | undefined {
  if (flags.includes("v") || pattern.length > 2000) return undefined;
  try {
    const root = new Parser(pattern, flags.includes("i"), flags.includes("s"), flags.includes("u")).parse();
    return { root, pattern, flags };
  } catch (e) {
    if (e instanceof Unsupported) return undefined;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Hazard analysis
// ---------------------------------------------------------------------------
export type RedosHazardKind = "nested-quantifier" | "overlapping-alternation";
export interface RedosHazard {
  readonly kind: RedosHazardKind;
  /** The outer unbounded quantified expression as written, for example `([a-z0-9]+)+`. */
  readonly text: string;
  /** Offsets of that expression in the pattern. */
  readonly start: number;
  readonly end: number;
  /** One sentence for the audit report. */
  readonly reason: string;
  /** Text that the loop can take in two ways (repeated, it builds the attack string). */
  readonly witness: string;
  /** A character the loop rejects (appended last, so the match fails after all the splitting). */
  readonly breaker: string;
}

/** Characters that can start a non-empty match of `n`. */
function firstSet(n: RNode): CharSet {
  switch (n.kind) {
    case "atom":
      return n.set;
    case "alt":
      return union(...n.alts.map(firstSet));
    case "seq": {
      const out: CharSet[] = [];
      for (const item of n.items) {
        out.push(firstSet(item));
        if (!nullable(item)) break;
      }
      return union(...out);
    }
    case "group":
      return firstSet(n.body);
    case "quant":
      return n.max === 0 ? [] : firstSet(n.body);
    default:
      return [];
  }
}
function nullable(n: RNode): boolean {
  switch (n.kind) {
    case "atom":
      return false;
    case "alt":
      return n.alts.some(nullable);
    case "seq":
      return n.items.every(nullable);
    case "group":
      return nullable(n.body);
    case "quant":
      return n.min === 0 || nullable(n.body);
    default:
      return true; // assertions, lookarounds and back references consume nothing we track
  }
}
/** Every character a node can consume (lookarounds consume nothing). */
function charsOf(n: RNode): CharSet {
  switch (n.kind) {
    case "atom":
      return n.set;
    case "alt":
      return union(...n.alts.map(charsOf));
    case "seq":
      return union(...n.items.map(charsOf));
    case "group":
    case "quant":
      return charsOf(n.body);
    default:
      return [];
  }
}

interface LoopHit {
  readonly loop: RNode;
  readonly overlap: CharSet;
}
/** Unbounded loops strictly inside `n` whose characters can also start whatever follows them (`after`: the characters that may come next). */
function ambiguousLoops(n: RNode, after: CharSet, out: LoopHit[]): void {
  switch (n.kind) {
    case "seq": {
      let next = after;
      for (let i = n.items.length - 1; i >= 0; i--) {
        const item = n.items[i] as RNode;
        ambiguousLoops(item, next, out);
        next = nullable(item) ? union(firstSet(item), next) : firstSet(item);
      }
      return;
    }
    case "alt":
      for (const branch of n.alts) ambiguousLoops(branch, after, out);
      return;
    case "group":
      ambiguousLoops(n.body, after, out);
      return;
    case "quant": {
      const loopChars = charsOf(n.body);
      if (n.max === Infinity) {
        const overlap = intersect(loopChars, after);
        if (!isEmpty(overlap)) out.push({ loop: n, overlap });
      }
      // Another turn of this loop may follow the body when it can repeat.
      ambiguousLoops(n.body, n.max > 1 ? union(after, firstSet(n.body)) : after, out);
      return;
    }
    default:
      return;
  }
}

const PREFERRED = ["a", "A", "0", "1", "_", "-", ".", " ", "x", "z"].map((c) => c.charCodeAt(0));
/** A printable character of the set, preferring easy ones. */
function pick(set: CharSet): string | undefined {
  for (const code of PREFERRED) if (has(set, code)) return String.fromCharCode(code);
  for (let code = 97; code <= 122; code++) if (has(set, code)) return String.fromCharCode(code);
  for (const [lo, hi] of set) {
    const from = Math.max(lo, 0x21);
    if (from <= Math.min(hi, 0x7e)) return String.fromCharCode(from);
  }
  const first = set[0];
  return first === undefined ? undefined : String.fromCharCode(first[0]);
}
const BREAKERS = ["!", "~", "@", "#", "%", "&", ";", "\n", "\u0001"].map((c) => c.charCodeAt(0));
function breakerFor(set: CharSet): string {
  for (const code of BREAKERS) if (!has(set, code)) return String.fromCharCode(code);
  return "\u0001";
}

interface AltPair {
  readonly word: string;
}
/** Fixed-length branches of single-character atoms: two different parses of one word? Returns a word that has two (breadth-first, bounded). */
function ambiguousBranches(alt: RNode & { kind: "alt" }): AltPair | undefined {
  const branches: CharSet[][] = [];
  for (const b of alt.alts) {
    const items = b.kind === "seq" ? b.items : [b];
    if (items.length === 0 || !items.every((i) => i.kind === "atom")) {
      branches.push([]);
      continue;
    }
    branches.push(items.map((i) => (i as RNode & { kind: "atom" }).set));
  }
  const wordOf = (sets: CharSet[]): string => sets.map((s) => pick(s) ?? "a").join("");
  for (let i = 0; i < branches.length; i++) {
    for (let j = i + 1; j < branches.length; j++) {
      const a = branches[i] as CharSet[];
      const b = branches[j] as CharSet[];
      if (a.length === 0 || b.length === 0) continue;
      // `pending`: the characters the leading parse has taken that the other parse still has to match, as the sets of one branch suffix.
      const common = Math.min(a.length, b.length);
      const merged: CharSet[] = [];
      let dead = false;
      for (let k = 0; k < common; k++) {
        const x = intersect(a[k] as CharSet, b[k] as CharSet);
        if (isEmpty(x)) {
          dead = true;
          break;
        }
        merged.push(x);
      }
      if (dead) continue;
      if (a.length === b.length) return { word: wordOf(merged) };
      const longer = a.length > b.length ? i : j;
      const queue: Array<{ branch: number; offset: number; word: string }> = [{ branch: longer, offset: common, word: wordOf(merged) }];
      const seen = new Set<string>();
      while (queue.length > 0 && seen.size < 200) {
        const state = queue.shift() as { branch: number; offset: number; word: string };
        const key = `${state.branch}:${state.offset}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const pending = (branches[state.branch] as CharSet[]).slice(state.offset);
        for (let k = 0; k < branches.length; k++) {
          const other = branches[k] as CharSet[];
          if (other.length === 0) continue;
          const n = Math.min(other.length, pending.length);
          const parts: CharSet[] = [];
          let ok = true;
          for (let p = 0; p < n; p++) {
            const x = intersect(other[p] as CharSet, pending[p] as CharSet);
            if (isEmpty(x)) {
              ok = false;
              break;
            }
            parts.push(x);
          }
          if (!ok) continue;
          const word = state.word + wordOf(parts);
          if (other.length === pending.length) return { word };
          if (other.length < pending.length) queue.push({ branch: state.branch, offset: state.offset + n, word });
          else queue.push({ branch: k, offset: n, word });
        }
      }
    }
  }
  return undefined;
}

function altsIn(n: RNode, out: Array<RNode & { kind: "alt" }>): void {
  switch (n.kind) {
    case "alt":
      out.push(n);
      for (const b of n.alts) altsIn(b, out);
      return;
    case "seq":
      for (const i of n.items) altsIn(i, out);
      return;
    case "group":
    case "quant":
      altsIn(n.body, out);
      return;
    default:
      return;
  }
}

function quantifiedNodes(n: RNode, out: Array<RNode & { kind: "quant" }>): void {
  switch (n.kind) {
    case "quant":
      out.push(n);
      quantifiedNodes(n.body, out);
      return;
    case "alt":
      for (const b of n.alts) quantifiedNodes(b, out);
      return;
    case "seq":
      for (const i of n.items) quantifiedNodes(i, out);
      return;
    case "group":
      quantifiedNodes(n.body, out);
      return;
    default:
      return;
  }
}

/** Hazards of one parsed regex, in pattern order. */
export function findHazards(parsed: ParsedRegex): RedosHazard[] {
  const hazards: RedosHazard[] = [];
  const quants: Array<RNode & { kind: "quant" }> = [];
  quantifiedNodes(parsed.root, quants);
  for (const q of quants) {
    if (q.max !== Infinity) continue;
    const text = parsed.pattern.slice(q.start, q.end);
    const loops: LoopHit[] = [];
    ambiguousLoops(q.body, firstSet(q.body), loops);
    const hit = loops[0];
    if (hit !== undefined) {
      hazards.push({
        kind: "nested-quantifier",
        text,
        start: q.start,
        end: q.end,
        reason: `\`${text}\` nests an unbounded loop in an unbounded loop whose characters can start the next turn: n characters split in 2^n ways, so a failing input takes exponential time`,
        witness: pick(hit.overlap) ?? "a",
        breaker: breakerFor(charsOf(q.body)),
      });
      continue;
    }
    const alts: Array<RNode & { kind: "alt" }> = [];
    altsIn(q.body, alts);
    for (const alt of alts) {
      const pair = ambiguousBranches(alt);
      if (pair !== undefined) {
        hazards.push({
          kind: "overlapping-alternation",
          text,
          start: q.start,
          end: q.end,
          reason: `\`${text}\` repeats alternatives that can match the same text, so each repetition can be taken two ways and a failing input takes exponential time`,
          witness: pair.word,
          breaker: breakerFor(charsOf(q.body)),
        });
        break;
      }
    }
  }
  return hazards.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------
// The linear rewrite (`redos-regex-fix`)
// ---------------------------------------------------------------------------
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}
function hasBackref(n: RNode): boolean {
  switch (n.kind) {
    case "backref":
      return true;
    case "alt":
      return n.alts.some(hasBackref);
    case "seq":
      return n.items.some(hasBackref);
    case "group":
    case "look":
    case "quant":
      return hasBackref(n.body);
    default:
      return false;
  }
}
/** `(X+)+`, `(X*)+`, `(X+)*`, `(X*)*` with one character atom X and greedy quantifiers: the edit that makes it linear, or why not. */
function rewriteOf(parsed: ParsedRegex, hazard: RedosHazard): Edit | string {
  const quants: Array<RNode & { kind: "quant" }> = [];
  quantifiedNodes(parsed.root, quants);
  const outer = quants.find((q) => q.start === hazard.start && q.end === hazard.end);
  if (outer === undefined || hazard.kind !== "nested-quantifier") return "only a nested loop over one character is rewritten";
  if (hasBackref(parsed.root)) return "the pattern has a back reference, so dropping an iteration could change a capture it reads";
  const outerText = parsed.pattern.slice(outer.qStart, outer.qEnd);
  if (outerText !== "+" && outerText !== "*") return "the outer quantifier is not a plain greedy + or *";
  const group = outer.body;
  if (group.kind !== "group") return "the loop body is not a group";
  const inner = group.body.kind === "seq" && group.body.items.length === 1 ? (group.body.items[0] as RNode) : group.body;
  if (inner.kind !== "quant" || inner.body.kind !== "atom") return "the group does not hold exactly one quantified character";
  const innerText = parsed.pattern.slice(inner.qStart, inner.qEnd);
  if (innerText !== "+" && innerText !== "*") return "the inner quantifier is not a plain greedy + or *";
  return { start: outer.qStart, end: outer.qEnd, text: outerText === "+" ? "" : "?" };
}

export interface RegexAnalysis {
  readonly hazards: RedosHazard[];
  /** The linear-time pattern when at least one hazard was rewritten. */
  readonly fixedPattern?: string;
  /** Hazards left after the rewrite (reported and kept). */
  readonly kept: Array<{ readonly hazard: RedosHazard; readonly because: string }>;
}
/** Hazards and the rewrite of one pattern. undefined when the pattern is not readable. */
export function analyzeRegex(pattern: string, flags = ""): RegexAnalysis | undefined {
  const parsed = parseRegex(pattern, flags);
  if (parsed === undefined) return undefined;
  const hazards = findHazards(parsed);
  const edits: Edit[] = [];
  const kept: Array<{ hazard: RedosHazard; because: string }> = [];
  for (const h of hazards) {
    const r = rewriteOf(parsed, h);
    if (typeof r === "string") kept.push({ hazard: h, because: r });
    else if (!edits.some((e) => e.start < r.end && r.start < e.end)) edits.push(r);
  }
  let fixedPattern: string | undefined;
  if (edits.length > 0) {
    fixedPattern = pattern;
    for (const e of [...edits].sort((a, b) => b.start - a.start)) fixedPattern = fixedPattern.slice(0, e.start) + e.text + fixedPattern.slice(e.end);
    const again = parseRegex(fixedPattern, flags);
    if (again === undefined) fixedPattern = undefined;
    else for (const h of findHazards(again)) kept.push({ hazard: h, because: "it remains after the rewrite" });
  }
  return { hazards, ...(fixedPattern !== undefined ? { fixedPattern } : {}), kept };
}

// ---------------------------------------------------------------------------
// Sites in a program
// ---------------------------------------------------------------------------
export interface RegexDosSite {
  readonly kind: "literal" | "constructor";
  /** The RegExp literal, or the `new RegExp(...)` / `RegExp(...)` expression. */
  readonly node: ESTree.Node;
  /** The literal that holds the pattern text: the regex literal itself, or the string argument. */
  readonly patternNode: ESTree.Literal | ESTree.TemplateLiteral;
  readonly line: number;
  readonly pattern: string;
  readonly flags: string;
  /** The regex as written, clipped. */
  readonly text: string;
  readonly hazards: RedosHazard[];
  /** Set when the Necromancer can rewrite it: the pattern after `redos-regex-fix`. */
  readonly fixedPattern?: string;
  readonly keptBecause?: string;
  /** Hazards that stay after the rewrite (or all of them, when nothing is rewritten) and why. */
  readonly kept: Array<{ readonly hazard: RedosHazard; readonly because: string }>;
}
const clip = (text: string): string => (text.length > 80 ? `${text.slice(0, 77)}...` : text);
function stringOf(node: ESTree.Node | undefined): { value: string; node: ESTree.Literal | ESTree.TemplateLiteral } | undefined {
  if (node === undefined) return undefined;
  if (node.type === "Literal" && typeof node.value === "string") return { value: node.value, node };
  if (node.type === "TemplateLiteral" && node.expressions.length === 0 && node.quasis.length === 1) {
    const cooked = node.quasis[0]?.value.cooked;
    return typeof cooked === "string" ? { value: cooked, node } : undefined;
  }
  return undefined;
}

/** Every RegExp literal and `RegExp("...")` call with a catastrophic-backtracking hazard, in source order. Nothing is executed. */
export function findRegexDosSites(a: Analysis): RegexDosSite[] {
  const sites: RegexDosSite[] = [];
  const consider = (kind: RegexDosSite["kind"], node: ESTree.Node, patternNode: ESTree.Literal | ESTree.TemplateLiteral, pattern: string, flags: string): void => {
    const analysis = analyzeRegex(pattern, flags);
    if (analysis === undefined || analysis.hazards.length === 0) return;
    const rewritable = analysis.fixedPattern !== undefined && patternNode.type === "Literal";
    sites.push({
      kind,
      node,
      patternNode,
      line: lineOf(node),
      pattern,
      flags,
      text: clip(kind === "literal" ? `/${pattern}/${flags}` : `RegExp(${JSON.stringify(pattern)}${flags === "" ? "" : `, ${JSON.stringify(flags)}`})`),
      hazards: analysis.hazards,
      kept: analysis.kept,
      ...(rewritable && analysis.fixedPattern !== undefined ? { fixedPattern: analysis.fixedPattern } : {}),
      ...(!rewritable
        ? { keptBecause: analysis.kept[0]?.because ?? (analysis.fixedPattern !== undefined ? "the pattern is a template literal, which is not rewritten" : "no provably equivalent linear form") }
        : {}),
    });
  };
  walk(a.program, (n) => {
    if (n.type === "Literal" && "regex" in n && n.regex !== undefined) {
      consider("literal", n, n, n.regex.pattern, n.regex.flags);
    } else if ((n.type === "NewExpression" || n.type === "CallExpression") && n.callee.type === "Identifier" && n.callee.name === "RegExp" && a.refByNode.get(n.callee)?.binding === null) {
      const first = stringOf(n.arguments[0] as ESTree.Node | undefined);
      if (first === undefined) return;
      const second = n.arguments[1];
      const flags = second === undefined ? "" : stringOf(second)?.value;
      if (flags === undefined) return;
      consider("constructor", n, first.node, first.value, flags);
    }
  });
  return sites.sort((x, y) => x.line - y.line);
}

/** Attack string for a hazard: the witness repeated up to `length - 1` characters, then the breaker (default 32 characters in all). */
export function attackString(hazard: RedosHazard, length = 32): string {
  const room = Math.max(1, length - hazard.breaker.length);
  const unit = hazard.witness === "" ? "a" : hazard.witness;
  return unit.repeat(Math.ceil(room / unit.length)).slice(0, room) + hazard.breaker;
}
