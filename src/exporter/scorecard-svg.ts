import { escapeXml } from "./certificate.js";

/** Everything the executive scorecard shows. A `null` means "no source for this run" and renders as n/a, never as a made-up value. */
export interface ScorecardInput {
  readonly name: string;
  readonly parity: { readonly exact: boolean | null; readonly runs: number | null };
  readonly branches: { readonly hit: number; readonly total: number } | null;
  readonly strict: { readonly anyCount: number | null; readonly tscErrors: number | null };
  /** `purityProof.proven`. */
  readonly security: boolean | null;
  /** Median legacy time divided by median resurrected time; above 1 means faster. */
  readonly perfRatio: number | null;
  readonly gauntlet: { readonly passed: number; readonly total: number } | null;
  /** Rule labels kept in the resurrected code. */
  readonly applied: readonly string[];
  /** Rule labels the Exorcist rolled back. */
  readonly rolledBack: readonly string[];
  readonly signature: { readonly keyId: string; readonly signatureB64: string; readonly verified: boolean } | null;
}

export const SCORECARD_WIDTH = 1200;
export const SCORECARD_HEIGHT = 630;
const MAX_CHIPS = 8;
const CHIP_ROW_WIDTH = 1088;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}\u2026` : text);
const finite = (n: number | null): n is number => typeof n === "number" && Number.isFinite(n);
const text = (x: number, y: number, size: number, fill: string, body: string, extra = ""): string =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}"${extra}>${escapeXml(body)}</text>`;

interface Tile {
  readonly label: string;
  readonly value: string;
  readonly note: string;
  readonly tone: "ok" | "warn" | "idle";
}

const TONE: Record<Tile["tone"], string> = { ok: "#6ee7b7", warn: "#fde68a", idle: "#94a3b8" };

function tiles(input: ScorecardInput): readonly Tile[] {
  const { parity, branches, strict } = input;
  const parityTile: Tile =
    parity.exact === true
      ? { label: "Exact Object.is Parity", value: "100%", note: finite(parity.runs) ? `${parity.runs} fuzz runs, 0 divergences` : "0 divergences", tone: "ok" }
      : parity.exact === false
        ? { label: "Exact Object.is Parity", value: "JSON-level", note: "Object.is not claimed", tone: "warn" }
        : { label: "Exact Object.is Parity", value: "n/a", note: "no fuzz report", tone: "idle" };

  const branchTile: Tile =
    branches !== null && finite(branches.hit) && finite(branches.total) && branches.total > 0
      ? {
          label: "AST Branch Coverage",
          value: `${branches.hit}/${branches.total}`,
          note: `${Math.round((branches.hit / branches.total) * 100)}% of branches exercised`,
          tone: branches.hit === branches.total ? "ok" : "warn",
        }
      : { label: "AST Branch Coverage", value: "n/a", note: "no branch coverage", tone: "idle" };

  const anyKnown = finite(strict.anyCount);
  const errKnown = finite(strict.tscErrors);
  const strictTile: Tile = {
    label: `Strict TS \u00b7 ${anyKnown ? strict.anyCount : "n/a"} any \u00b7 tsc ${errKnown ? strict.tscErrors : "n/a"}`,
    value: !anyKnown || !errKnown ? "n/a" : strict.anyCount === 0 && strict.tscErrors === 0 ? "Clean" : `${strict.tscErrors} errors`,
    note: errKnown ? "tsc --strict on the resurrected code" : "not type-checked",
    tone: anyKnown && errKnown && strict.anyCount === 0 && strict.tscErrors === 0 ? "ok" : anyKnown && errKnown ? "warn" : "idle",
  };

  const sec = input.security === null ? "n/a" : input.security ? "Pure" : "Open";
  const perf = finite(input.perfRatio) ? `${input.perfRatio >= 10 ? Math.round(input.perfRatio) : input.perfRatio.toFixed(1)}x` : "n/a";
  const gauntlet = input.gauntlet !== null && finite(input.gauntlet.passed) && finite(input.gauntlet.total) ? `${input.gauntlet.passed}/${input.gauntlet.total}` : "n/a";
  const trio: Tile = {
    label: "Security / Perf / Gauntlet",
    value: `${sec} \u00b7 ${perf} \u00b7 ${gauntlet}`,
    note: "purity proof \u00b7 speed vs legacy \u00b7 edge cases",
    tone: input.security === false ? "warn" : input.security === true ? "ok" : "idle",
  };
  return [parityTile, branchTile, strictTile, trio];
}

function tileSvg(tile: Tile, x: number, y: number): string {
  const color = TONE[tile.tone];
  const size = tile.value.length > 14 ? 34 : 56;
  return [
    `<g class="tile" data-tone="${tile.tone}">`,
    `<rect x="${x}" y="${y}" width="532" height="128" rx="14" fill="#0b1220" stroke="${color}" stroke-opacity="0.55"/>`,
    `<rect x="${x}" y="${y + 14}" width="5" height="100" rx="2.5" fill="${color}"/>`,
    text(x + 28, y + 34, 15, "#94a3b8", tile.label.toUpperCase(), ' letter-spacing="1.2"'),
    text(x + 28, y + 88, size, color, tile.value, ' font-weight="700"'),
    text(x + 28, y + 114, 14, "#64748b", tile.note),
    "</g>",
  ].join("");
}

function chipsSvg(input: ScorecardInput): string {
  const all = [
    ...input.applied.map((label) => ({ label, kept: true })),
    ...input.rolledBack.map((label) => ({ label, kept: false })),
  ];
  if (all.length === 0) return text(56, 536, 16, "#64748b", "No legacy idioms needed rewriting.");
  const out: string[] = [];
  let x = 56;
  let shown = 0;
  for (const chip of all) {
    const label = clip(chip.kept ? chip.label : `rolled back: ${chip.label}`, 40);
    const width = Math.round(label.length * 9 + 28);
    const reserve = shown < all.length - 1 ? 74 : 0;
    if (shown >= MAX_CHIPS || x + width + reserve > 56 + CHIP_ROW_WIDTH) break;
    const color = chip.kept ? "#6ee7b7" : "#fde68a";
    out.push(
      `<g class="chip" data-kind="${chip.kept ? "applied" : "rolled-back"}"><rect x="${x}" y="514" width="${width}" height="32" rx="16" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-opacity="0.6"/>`,
      text(x + 14, 535, 15, color, label, ' font-family="ui-monospace, Consolas, monospace"'),
      "</g>",
    );
    x += width + 10;
    shown += 1;
  }
  if (shown < all.length) {
    const more = `+${all.length - shown}`;
    out.push(`<g class="chip" data-kind="more"><rect x="${x}" y="514" width="64" height="32" rx="16" fill="#334155" fill-opacity="0.5"/>`, text(x + 14, 535, 15, "#cbd5e1", more), "</g>");
  }
  return out.join("");
}

function fingerprint(input: ScorecardInput): { readonly line: string; readonly status: string; readonly color: string } {
  const sig = input.signature;
  if (sig === null) return { line: "ed25519: no signature", status: "Unsigned", color: "#94a3b8" };
  const clean = sig.signatureB64.replace(/[^A-Za-z0-9+/]/g, "");
  const short = clean.length > 16 ? `${clean.slice(0, 8)}\u2026${clean.slice(-6)}` : clean || "n/a";
  return { line: `ed25519:${short} \u00b7 key ${clip(sig.keyId, 16)}`, status: sig.verified ? "Verified" : "Signed", color: sig.verified ? "#6ee7b7" : "#fde68a" };
}

/** Standalone 1200x630 dark-mode scorecard: no script, no external reference, deterministic. Every dynamic string is XML-escaped. */
export function renderScorecardSvg(input: ScorecardInput): string {
  const name = clip(input.name.trim() === "" ? "specimen" : input.name.trim(), 28);
  const [a, b, c, d] = tiles(input);
  const fp = fingerprint(input);
  const label = `Lazarus resurrection scorecard for ${name}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SCORECARD_WIDTH}" height="${SCORECARD_HEIGHT}" viewBox="0 0 ${SCORECARD_WIDTH} ${SCORECARD_HEIGHT}" role="img" aria-label="${escapeXml(label)}" font-family="system-ui, 'Segoe UI', Roboto, sans-serif">`,
    `<title>${escapeXml(label)}</title>`,
    `<defs><linearGradient id="scBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0a0f1c"/><stop offset="1" stop-color="#05070d"/></linearGradient>`,
    `<linearGradient id="scCrest" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset="1" stop-color="#10b981"/></linearGradient></defs>`,
    `<rect width="${SCORECARD_WIDTH}" height="${SCORECARD_HEIGHT}" fill="url(#scBg)"/>`,
    `<rect x="12" y="12" width="${SCORECARD_WIDTH - 24}" height="${SCORECARD_HEIGHT - 24}" rx="20" fill="none" stroke="#1e293b" stroke-width="2"/>`,
    `<g class="crest" transform="translate(52 40) scale(1.5)"><circle cx="24" cy="24" r="22" fill="#090d16" stroke="url(#scCrest)" stroke-width="1.5"/>`,
    `<path d="M24 21 L21 14 L24 7 L27 14 Z" fill="url(#scCrest)"/>`,
    `<path d="M24 22 C18 22 12 18 8 10 C14 12 18 13 22 15 M24 22 C30 22 36 18 40 10 C34 12 30 13 26 15" fill="none" stroke="url(#scCrest)" stroke-width="1.8" stroke-linecap="round"/>`,
    `<path d="M24 22 V38 M24 38 C21 41 19 43 16 44 M24 38 C27 41 29 43 32 44 M24 38 V44 M8 10 H5 M40 10 H43" fill="none" stroke="url(#scCrest)" stroke-width="1.5" stroke-linecap="round"/></g>`,
    text(136, 70, 20, "#c4b5fd", "LAZARUS", ' font-weight="700" letter-spacing="4"'),
    text(136, 96, 16, "#64748b", "Resurrection Scorecard"),
    text(56, 176, 46, "#f1f5f9", name, ' font-weight="700"'),
    `<g class="pill"><rect x="${Math.round(56 + name.length * 25 + 24)}" y="146" width="236" height="40" rx="20" fill="#8b5cf6" fill-opacity="0.16" stroke="#8b5cf6" stroke-opacity="0.7"/>`,
    text(Math.round(56 + name.length * 25 + 42), 172, 18, "#c4b5fd", "ES5 CJS \u2192 Strict TS", ' font-weight="600"'),
    "</g>",
    tileSvg(a ?? idleTile(), 56, 212),
    tileSvg(b ?? idleTile(), 612, 212),
    tileSvg(c ?? idleTile(), 56, 360),
    tileSvg(d ?? idleTile(), 612, 360),
    text(56, 503, 13, "#64748b", "RULES APPLIED AND ROLLED BACK", ' letter-spacing="1.4"'),
    chipsSvg(input),
    `<line x1="56" y1="574" x2="1144" y2="574" stroke="#1e293b"/>`,
    text(56, 604, 15, "#94a3b8", fp.line, ' font-family="ui-monospace, Consolas, monospace"'),
    text(1144, 604, 17, fp.color, fp.status, ' text-anchor="end" font-weight="700"'),
    "</svg>",
  ].join("\n");
}

function idleTile(): Tile {
  return { label: "n/a", value: "n/a", note: "", tone: "idle" };
}
