# Design: V29 First-Impression Polish
## Files
| File | Change |
| --- | --- |
| `public/index.html` | One `/* ---- V29 ...` CSS section before `/* ---- Red-Team Lab`; switcher labels; `#judgeLaunchpad`; `#scorecardModal` and its scrim; `#kiroCrewCard`; one `lz-v29` script; a small hook in `lz-v28`; badges. |
| `src/web/__tests__/v29-first-impression.test.ts`, `studio-ui.test.ts`, `v23-ui.test.ts`, `v28-visual-surgery.test.ts` | New and updated tests. |
| `scripts/e2e-smoke.mjs`, `README.md` | E2E checks, headline counts. |
## R1. Layout
`.v27-delta` changes to `flex-wrap: wrap; gap: 6px 10px; overflow: visible; white-space: normal` and `.it` items get `padding: 0`. The scorecard button keeps `margin-left: auto`
and `flex: none`, so it drops to its own row rather than clip. `.target-switch button` gets `white-space: nowrap`, a smaller horizontal padding and a smaller `::before`
tag. The `ACTIVE` pill stays. Labels shorten as in the requirements. The rules go in the V29 section, loaded after the earlier `.target-switch` and `.v27-delta` rules, so
they win at equal specificity.
## R2. Modal
Markup: `#scorecardScrim` (`.dna-scrim`) and `#scorecardModal` (`.v29-modal`), siblings of the other drawers, outside the Red-Team region (placed after `#dnaDrawer`).
`lz-v29` exposes `window.LazarusV29 = { openScorecard(svg, input), closeScorecard, markdownBadge(input), svgToPngBlob }`.
- The `lz-v28` button handler builds `input` and `svg` as before and calls `LazarusV29.openScorecard` when present, else downloads the SVG as in V28.
- The preview is `svg` parsed with `DOMParser` as `image/svg+xml`, imported and appended into `#scorecardPreview`, and sized with CSS (`width: 100%; height: auto`, the `viewBox` carries the scale).
- PNG: `new Image()` with `src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)`, drawn on a `canvas` of 1200x630, then `canvas.toBlob(cb, "image/png")`. A data URL
  keeps the canvas untainted.
- Markdown badge: `> **Lazarus Resurrection** ...` lines of text only.
- Focus and dismissal: registered as `scorecard` with `LazarusDrawers`, so `Escape` and the Tab trap work. `ids` in the manager gets `scorecard: "scorecardModal"` for the focus trap.
## R3. Launchpad
`<div id="judgeLaunchpad">` is the first child of the output `.panel-body`, so `#modernOut` is untouched. The page already dispatches `lazarus:run-start`; `lz-v29` sets `hidden = true`.
Step icons are inline SVG with `aria-hidden`.
## R4. Crew card
Static markup under `#kiroDnaArchSvg` plus a copy button wired in `lz-v29`. The card is inside `.dna-body`, so it is covered by the drawer's focus trap and scroll.
## R5. Counts
`#badgeTests` is edited to the Vitest total. `#badgeSpecs` is overwritten from `/api/kiro-dna` at runtime; the static value is `40`.

## Final Showcase Polish
- lz-v28: a `running` flag is set on `lazarus:run-start` and cleared on `lazarus:result` / `lazarus:run-end`; `buildDiff` shows the running message while it is set. The existing result listener re-renders the diff.
- Static edits only: #kiroCrewCard list items, #badgeTests, README, docs/hero-banner.svg. Tab 3 and #modernOut are untouched.
