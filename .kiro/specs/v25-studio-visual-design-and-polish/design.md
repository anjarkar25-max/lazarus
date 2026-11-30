# Design: V25 Studio Visual Design and Polish

Everything ships in `public/index.html` (static markup, one CSS section, one script block). The server and the engine do not change.

## 1. Placement and the Tab 3 lock

| Piece | Location | Why it cannot touch Tab 3 |
| --- | --- | --- |
| CSS | New `/* ---- V25: Studio visual design and polish ---- */` section inserted right before `/* ---- Red-Team Lab` (after the V22 arena rules) | The Red-Team CSS hash covers `/* ---- Red-Team Lab` up to the next `\n/* ----`. The new section ends before that header and adds nothing inside it. |
| Markup | Header `.brand`, above `.crew-bar`, `#tourHud`, `#debtCard`, `#targetSwitch` buttons, the arena `<table>` | All sit outside the span `<div class="studio-pane" id="pane-redteam"` to `<div class="dna-scrim"`. |
| Script | A new `<script>` with `/* lz-v25:start */ ... /* lz-v25:end */`, placed after the `lz-v24` script and before the final `lz-stale` script | The Tab 3 script hash covers only the script containing `Red-Team the Sandbox: one-click containment proofs`. |

The arena CSS rules of V22 stay as they are. The V25 section overrides them (same specificity, later in the file), so older assertions on those rules keep passing.

## 2. Arena table (R1)

```
.arena-table { table-layout: fixed; width: 100%; }
.arena-table th, .arena-table td { overflow-wrap: anywhere; word-break: normal; min-width: 0; }
```

`<colgroup>` is the first child of `<table id="arenaTable">`: `23% 15% 11% 29% 10% 12%`. The drawer is `min(680px..760px)` wide with 18 px padding, so the Specimen column is
at least about 145 px at both viewports. `.arena-badge` keeps `white-space: nowrap`, so the narrow Branches and tsc columns hold a short pill only.

## 3. Brand crest (R2.1)

A 40x40 `viewBox` SVG: a symmetric phoenix drawn with `path` strokes (a body, two wing arcs, a tail), three circuit traces ending in filled circles (AST nodes), and a violet
to emerald `linearGradient` defined inside the same SVG. Glow is `filter: drop-shadow(0 0 6px rgba(139,92,246,.55))` in CSS, with a slow `v25Glow` pulse (off under reduced motion).
No `<image>`, no `href` to a URL (internal `url(#id)` references only).

## 4. Pipeline graphic (R2.2-R2.5)

`<svg id="v25Pipeline" viewBox="0 0 640 74">` with four `<g class="v25-node" id="v25Node-<agent>" data-state="idle" role="button" tabindex="0">` (ring `circle`, glyph, label) and
three `<line class="v25-flow">` connectors. State is a `data-state` attribute, and CSS colors the ring: idle `#334155`, active amber (matches `.agent-card.active`), healed violet, verified emerald.

State derivation (`lzV25StageState(cardClass, healed)`, pure):

```
"agent-card active"  -> "active"
"agent-card done"    -> agent === "necromancer" && healed ? "healed" : "verified"
anything else        -> "idle"
```

`healed` is `#healingMatrix` not hidden. The script observes the four `#card-*` elements and `#healingMatrix` with one `MutationObserver` (`attributes: ["class","hidden"]`), guarded by
`typeof MutationObserver === "function"` so the fake DOM and old engines are safe. The existing run code keeps writing `className` and nothing in it changes.
A connector gets `data-flow="on"` when the stage before it is `active`, `healed` or `verified`; CSS animates `stroke-dashoffset` only then.

Tooltip: click or Enter/Space on a node writes `STAGE_INFO[agent] + " - " + state` into `#v25PipeTip` (`role="status"`) and toggles its `hidden`. `aria-describedby` points at it.

## 5. Radial gauge and shield matrix (R3)

Gauge: `<svg id="v25Gauge" viewBox="0 0 120 120">` holds two circles (r 44, `pathLength="100"`, rotated 135 degrees so the open gap sits at the bottom). The track has `stroke-dasharray="75 100"` (270 of 360 degrees). The value circle has `stroke-dasharray="<v> 100"` with `v = round(clamp(score, 0, 100) * 0.75, 2)`, which `lzV25GaugeOffset(score)` returns. A CSS `transition: stroke-dasharray .9s ease` animates it from 0. Centre text ids: `#v25GaugeScore`, `#v25GaugeGrade`.

Shield matrix: `lzV25ShieldCounts(byRule)` returns `{ memory, proto, redos, bitwise }`:

| Card | Rules |
| --- | --- |
| Memory & Buffer | LAZ011 |
| Prototype & Leaks | LAZ003, LAZ008, LAZ009 |
| ReDoS & Eval | LAZ012, LAZ013 |
| Bitwise & Types | LAZ001, LAZ010 |

Rules outside the four pillars (LAZ002, LAZ004-LAZ007) stay visible in the existing chips and the Debt bars. Counts come from `byRule[].count`; a missing or non-finite count is 0.
A card sets `data-tone` to `clear` (0), `warn` or `bad` (at least one finding from a rule whose SARIF level is `error`).

Render hook: `const base = window.LazarusDebt.render; window.LazarusDebt.render = (data) => { base(data); lzV25RenderDebt(data); }`. The SARIF script looks the function up at call time, so it
uses the wrapper. If `window.LazarusDebt` is absent the wrapper is not installed.

## 6. Surface polish and target badges (R4)

CSS only. Layered surfaces: `.panel`, `.agent-card`, `.debt-card` get a 1 px inner highlight (`box-shadow: inset 0 1px 0 rgba(148,163,184,.06)`) over `#111827` on `#090d16`. Deck and
matrix spacing uses `gap` and `align-items: center` on the existing flex containers.

Target badges are CSS pseudo-elements on `.target-switch button[data-target=...]::before` (content `"TS"`, `"MJS"`, `"CTS"`), so the button's `textContent` stays exactly
`Strict TS`, `Typed JSDoc .mjs`, `CJS-Compat .cts`, which the V23 script and its tests read. The active pill is `button[aria-checked="true"]::after` (a small emerald dot-pill).
Pseudo-element content is not exposed as text by `textContent`, so no assertion on labels changes.

## 7. Tour rail (R5)

`<svg id="v25TourRail" viewBox="0 0 260 28">` with five `<g class="v25-rail-node" data-state="upcoming">` (circle + number) and four lines. `lzV25RailStates(step)` returns five states
(`completed` for `i < step`, `active` for `i == step`, else `upcoming`; step <= 0 gives all `upcoming`; step is clamped to 0-5). `say()` in the tour script gets one line:
`if (window.LazarusV25) window.LazarusV25.tourRail(step);`. A pure SVG rail, no layout change when the HUD docks (the docked rule hides every child except the pill).

## 8. Testing

- `studio-ui.test.ts`, a `describe("V25 ...")` block: markup and CSS assertions on `html`, behavior of `lz-v25` through `runInlineScript` and the fake DOM (state mapping, gauge dasharray, shield counts,
  rail states, tooltip toggle), the Tab 3 hashes, no tab added, unique ids, and `lz-v20` free of `fetch(`.
- `scripts/e2e-smoke.mjs`: computed style `table-layout`, `getBoundingClientRect` of the first Specimen header at `1920x1080`, crest and pipeline presence, gauge and four shields after a SARIF run, five rail nodes.
- Existing assertions that count things this spec adds: `SPEC_COUNT` is read from disk, so only the literal `#badgeSpecs` and `#badgeTests` change.

## 9. Risks

- A test that counts `<script>` blocks or `<svg` elements would fail: found by running the whole suite once, fixed in the test, not by hiding markup.
- Pseudo-element badges depend on CSS attribute selectors; the extension text is not accessible content, and the radio labels already name the target in full.
