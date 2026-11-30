# Design: V26 Design Craft and Visual Fixes
Everything ships in `public/index.html` (markup, one CSS section, one script block). The server and the engine do not change.

## 1. Placement and the Tab 3 lock
| Piece | Location | Why it cannot touch Tab 3 |
| --- | --- | --- |
| CSS | New `/* ---- V26: design craft and visual fixes ---- */` section directly after the V25 section and before `/* ---- Red-Team Lab` | The Red-Team CSS hash covers `/* ---- Red-Team Lab` up to the next `\n/* ----`. The new section ends before that header. |
| Markup | Sarif control row, crew bar, center-pane spec label, arena `<colgroup>`, `#covChipRow` | All sit outside the span `<div class="studio-pane" id="pane-redteam"` to `<div class="dna-scrim"`. |
| Script | A new `<script>` with `/* lz-v26:start */ ... /* lz-v26:end */` after `lz-v25`, before `lz-stale` | The Tab 3 script hash covers only the script containing `Red-Team the Sandbox: one-click containment proofs`. |
Cascade: several old rules (tour HUD, V23 and V24 blocks) appear later in the file than the V26 section. V26 selectors therefore get one extra level of specificity (`body .x`, or a doubled class) instead of relying on order.

## 2. Shield counts (R1)
`lzV25ShieldCounts(byRule)` is correct, but its caller passes `data.byRule`. The real payload is `AuditSarifResult`: `summary.byRule: RuleCount[]` and `findings: SarifFindingView[]`.
`lz-v26` adds a pure helper `lzV26RuleCounts(data)`: it returns `data.summary.byRule` if it is an array, else `data.byRule` if an array, else a `byRule` list built from `data.findings`
(`{ id: ruleId, level, count }` grouped). `lz-v26` re-wraps `window.LazarusDebt.render` once more and repaints the four cards from `lzV26RuleCounts`. The wrapper runs after the V25 wrapper, so its result wins.
The old `byRule` top-level test input keeps working through the fallback. Tone: `clear` at 0, `bad` when an `error` rule hits, otherwise `warn`. CSS gives `warn` an amber fill and `bad` a red fill with bold count text.

## 3. SARIF control row (R2)
`.sarif-controls` (the row holding `#sarifSource`, `Run SARIF Audit`, `Download .sarif`, `#gateCopyQuick`) becomes `display: flex; flex-wrap: wrap; align-items: center; gap: 8px`. `#gateCopyQuick` is `flex: 0 0 auto; width: auto`,
placed right after `#sarifDownload` (it already is in the DOM). `#gateCopyBtn` in `.gate-head` is `width: auto; flex: 0 0 auto`, so it is a compact header button.

## 4. Compact header and spec box (R3)
- `.crew-bar` becomes a one-row strip: `padding: 6px 24px 8px; gap: 8px`, cards `padding: 5px 10px`, the title and sub-text on one line (`.agent-card { display: flex; justify-content: space-between; align-items: center; gap: 8px }`). `.v25-pipeline-wrap` loses its bottom gap and the strip its top border so the two join.
- Markup: `<div class="spec-head"><label>Architect Generated Kiro Specification</label><button id="specToggle" aria-controls="specBox">Hide Spec</button></div><div class="spec-box" id="specBox" data-open="true"><pre id="specOut">...</pre></div>`.
- CSS: `#specBox { max-height: 135px; overflow: auto }` and `#specBox[data-open="false"] { display: none }`. The default is the open, scrollable 135 px box with the button reading `Hide Spec`. `Hide Spec` hides the box and the button reads `Show Spec`; `Show Spec` restores the 135 px box.
- The toggle carries no `aria-expanded`. The Drawer manager's Escape handler collapses the first `[aria-expanded="true"]` in the page, so such an attribute would make Escape click this button (the E2E run caught this). The label text states the action, and `aria-controls` points at `#specBox`.
- The `specOut` text node and all code that writes `specOut.textContent` are untouched.
- At 1366x768 the pre is 135 px instead of the previous unbounded height, which pulls `#targetSwitch` up into the viewport.

## 5. Arena table (R4)
- `<colgroup>`: `27% 16% 10% 26% 11% 10%`.
- CSS: `.arena-table td.spec { font-size: 12px; overflow-wrap: normal; word-break: keep-all }` plus `hyphens: none`. At the narrowest drawer width the 27% column is wide enough for the 24-character name in 12px monospace (about 7.2px per char, 173px). The drawer is `min(680px..760px)` minus 18px padding twice, so 27% is at least about 175px. If it ever overflows, `overflow-wrap: anywhere` from V25 still prevents horizontal scroll.
- `.arena-table td .arena-badge { white-space: nowrap }` overrides the V25 `white-space: normal` (max-width 100%, ellipsis as a safety net). The Security column keeps wrapping text. Cell side padding is 4px and the narrow columns use 9.5px pills.
- The Parity pill (`Object.is · 100 runs`) cannot fit 16% of a 724 px table at a readable size. `parityBadge` renders `Object.is` and puts ` · 100 runs` in a hidden `.arena-sub` span plus the `title`. `textContent` is unchanged, so exports and assertions that read the text still see the full string.
- `paintRow(..., "running")` writes the `running` pill into column 1 only and a `<span class="arena-dash">&mdash;</span>` into columns 2 to 5. The V24 timer already paints `tr.children[1]`. This is a one-block change inside the V22 script and does not alter the row states or ids.

## 6. Verification Deck row and tour dock (R5)
- `#covChipRow` keeps its exact markup (an existing test asserts it). `.deck-wide` becomes `display: flex; flex-wrap: wrap` with children at `flex: 1 1 100%`, except `.cov-chip-row` and `.redos-row` (`flex: 0 1 auto`), so the Branches Proven and ReDoS chips sit on one row. `.out-actions > *` get `min-height: 28px`, one control height, and the row wraps with an 8px gap.
- Tour: `body .tour-hud { right: 20px; bottom: 18px; left: auto; transform: none; max-width: 440px; width: min(440px, calc(100vw - 40px)) }` and `body .tour-hud.docked { right: 20px; bottom: 18px }`. The `body.tour-docked { padding-bottom: 64px }` rule keeps the pill from covering page-end controls.

## 7. Polish and graph flow (R6)
- Active tab: `.studio-tab[aria-selected="true"]` gets a violet/emerald glow (`box-shadow: 0 2px 14px -2px ...` and an inset underline).
- Surfaces: `.panel, .verify-deck, .debt-card, .agent-card, .matrix { box-shadow: inset 0 1px 0 rgba(148,163,184,.10) }` (1px specular hairline).
- Scrollbars: `* { scrollbar-width: thin; scrollbar-color: #334155 #0b1120 }` and `::-webkit-scrollbar` rules. CSS only.
- Graph: `#graphSvg .edge.stitched, #graphSvg .edge.cycle` get `stroke-dasharray` and `animation: v26EdgeFlow 1.6s linear infinite` that moves `stroke-dashoffset`. Emerald for stitched, amber for cycles. Markers (`lzArrow`, `lzArrowOk`, `lzArrowCycle`) already exist and are not changed. Reduced motion turns the animation off.

## 8. Script and tests
`lz-v26` is a small IIFE: `lzV26RuleCounts`, the render re-wrap, and the `#specToggle` handler. It exports `window.LazarusV26 = { helpers, renderShields }`. It has no network call.
Tests (`studio-ui.test.ts`, `describe("V26 ...")`): markup and CSS placement; `lzV26RuleCounts` on the real `runAuditSarif` result for `FRANKENSTEIN_CODE` (shape check, then the rig shows non-`clear` cards for `proto` and `bitwise` with the exact counts); the spec toggle; Arena running cell layout; the V25 width test updated to `[27, 16, 10, 26, 11, 10]`; Tab 3 SHA-256 locks; `lz-v20` and `lz-v26` free of `fetch(`.
E2E: audit Frankenstein code in the real drawer, read the four cards; run the Arena and count one `.arena-badge.live` per running row and no multi-line pills; `#specBox` height <= 136px and `#targetSwitch` inside the viewport at both sizes; the tour HUD rect against `#probeBtn` and the gauntlet button; Tab 3 locks by the unit suite.
