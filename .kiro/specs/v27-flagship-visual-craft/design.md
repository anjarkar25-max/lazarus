# Design: V27 Flagship Visual Craft
## Placement
- CSS: one section `/* ---- V27: flagship visual craft (spec v27) ---- */` inserted directly before `/* ---- Red-Team Lab`. The Red-Team CSS hash region starts at
  that marker, so nothing moves inside it.
- Script: a new `<script>` block `/* lz-v27:start */ ... /* lz-v27:end */` after `lz-v26`. It must not contain the Tab 3 script marker text.
- Markup: all new elements sit outside the region between `<div class="studio-pane" id="pane-redteam"` and `<div class="dna-scrim"`.
- Server: new `src/exporter/project-archive.ts` (pure function plus the response interface), used by the `/api/verify-bundle` route.
## R1 Highlighter
`highlightCodeToHtml(code)` is a single left-to-right scan with a sticky regex per token class, in this order: block comment (`/* */`, JSDoc included), line comment,
template or quoted string, number (decimal, hex, binary, float, exponent, `n` suffix), identifier, punctuation. An identifier is a `keyword` when in the keyword set, a
`type` when in the built-in type set or when it starts with an uppercase letter, an `fn` when followed by `(` (after optional spaces), otherwise plain. A regex literal is
not recognized: a `/` is `punct`. This keeps the scanner deterministic and cannot lose characters because every branch consumes at least one character and appends
exactly the consumed slice (escaped for `& < >`). The invariant `textOf(highlight(s)) === s` is property-tested with fast-check on arbitrary strings.
Application: a `MutationObserver` on `#modernOut`, `#targetOut`, `#specOut` (childList and characterData). When the element holds a single plain text node that differs from
the last highlighted raw text (`data-lz-hl`), the script replaces the node with the spans via `innerHTML`, stores the raw text, and skips the mutation it just caused. A
placeholder (`// Modernized code will appear`) is not highlighted. Tab 2 diff rows: the `.d-text` cell is highlighted per line in `renderDiff`; the Tab 2 code previews are
reached by the same observer on their `<pre>` elements. `#specOut` uses `highlightSpecToHtml` (heading, `key:` and type words), same invariant.
Because `.textContent` of a span tree is the concatenation of its text, all readers still see the raw code. No gutter is added.
## R2 Blueprint
Static inline SVG, `viewBox="0 0 700 360"`, three columns (Input, Agents + Sandbox, Outputs) joined by `path.v27-flow` lines with `stroke-dasharray` and a
`v27Dash` keyframe. Nodes are `<g class="v27-node" tabindex="0">` with `<title>` and a CSS-driven tooltip `<text>` shown on `:hover` and `:focus`. The Specs and Hooks
counts are `<tspan id="v27ArchSpecs">`, updated from `#badgeSpecs` by `lz-v27`. It is added as a new `<h3>` plus SVG at the top of `.dna-body`.
## R3 Graph canvas
`drawGraph` appends, after `defs`, a `<pattern id="lzDotGrid">` (16 px, 1 px dots) and a full-size `<rect class="grid-bg">`. Each node gets a status `<circle class="dot">`.
Halos are CSS `filter: drop-shadow` on `.node.<state> rect`. `#graphLegend` is static HTML under `.graph-svg-wrap`.
## R4 SARIF band and delta strip
`.v25-viz` becomes `grid-template-columns: 108px minmax(0, 1fr)`, the gauge `108px`, shield cards compact (smaller icon and padding). The strip is a `div` after the
Tab 1 output panel header, filled on `lazarus:result` and hidden on `lazarus:run-start`.
Items: `ES5 CJS -> Strict TS` (static label, since Tab 1 input is legacy CJS and output is strict TS), `N any` counted by running the tokenizer over `modernCode` and
counting `type` tokens equal to `any` (comments and strings excluded), `hit/total branches` from `r.branchCoverage`, `purityProof.proven` as `Pure` or `Impure`, and
`Ed25519` when `r.certificate.signature` exists. A missing source shows `n/a`.
## R5 Project archive
```ts
export interface ProjectArchiveInfo {
  readonly kind: "project-archive";
  readonly entries: string[];
  readonly sourceFiles: string[];
  readonly hasMigrationPlan: boolean;
  readonly hasReport: boolean;
  readonly note: string;
}
export function detectProjectArchive(zip: Buffer, limits?: ReadZipLimits): ProjectArchiveInfo | null;
```
It returns `null` for an unreadable zip, any archive with `certificate.json`, and any archive missing the plan, the report or a `src/**/*.ts` file. The route calls it first;
`null` falls through to `verifyBundleZip`, so signed-bundle behavior is byte-for-byte unchanged. The client branches on `data.kind === "project-archive"`.
## Tests
- `src/exporter/__tests__/project-archive.test.ts`: detection, rejection cases (with certificate, missing files, garbage), real `graphBundleZip` output.
- `src/web/__tests__/studio-ui.test.ts` V27 block: tokenizer invariant (fast-check), token classes, observer wiring on the fake DOM, markup ids, CSS location,
  reduced-motion guards, Tab 3 locks, `lz-v20` has no `fetch(`.
- `src/web/__tests__/verify-bundle-and-sarif.test.ts`: route returns the project card payload and still fails a tampered signed zip.
- `scripts/e2e-smoke.mjs`: V27 steps.
