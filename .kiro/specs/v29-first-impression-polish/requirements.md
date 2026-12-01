# Requirements: V29 First-Impression Polish
The 40th flagship spec. Four focused first-impression and executive UI upgrades in `public/index.html`: a Delta Strip and output switcher that never clip, an
interactive Scorecard preview modal with SVG, PNG and Markdown badge export, a first-5-seconds "Judge Launchpad" empty state, and a clickable
`lazarus-kiro-crew` ecosystem card in the Kiro DNA drawer. No engine change, no new JSON-RPC method, no schema change to existing responses.
Constraints for every requirement:
- Zero new top-level tabs (3 stay).
- Zero edits to the Tab 3 Red-Team CSS, markup and script. Nothing is added or removed between `<div class="studio-pane" id="pane-redteam"` and the next
  `<div class="dna-scrim"`, not even a blank line. All new CSS lives under its own `/* ---- V29 ...` section placed before `/* ---- Red-Team Lab`, outside the
  Red-Team CSS block. The three SHA-256 assertions in `studio-ui.test.ts` stay byte-identical.
- Zero external asset URLs (no CDN, font or image URL). Every graphic is inline SVG or CSS. The only absolute URL added is the GitHub link of R4.
- Zero new runtime npm dependencies and zero API keys.
- `lz-v20` stays free of `fetch(`. The new `lz-v29` script makes no network call.
- `#modernOut.textContent` is never written by this spec.
- The default `.zip` bundle keeps `Files in the bundle (8)` and the bundle-row DOM order. `.out-actions` and the bundle action row are untouched.
- No existing DOM id is renamed or removed. Existing text assertions change only for the spec count (39 to 40), the tests badge, and the labels named in R1 and R2.
- Every animation is switched off under `prefers-reduced-motion: reduce`.
- All new TypeScript has no `any` and no `@ts-ignore`. This spec adds no inter-process payload.
## R1. Delta Strip and output switcher never clip
1. `#resurrectionDeltaStrip` uses `flex-wrap: wrap; gap: 6px 10px; align-items: center; overflow: visible;` with compact badge padding. `Ed25519 signed` and
   `#downloadScorecardBtn` stay fully inside the strip and the viewport at 1366x768 and 1920x1080.
2. The four output switcher labels become `Strict TS`, `JSDoc .mjs`, `CJS .cts`, `Visual Diff`. Buttons use `white-space: nowrap`. All four sit on one row at
   1366x768 and 1920x1080 (equal top within 2 px). The `data-target` and `data-view` attributes, roles and tab order are unchanged.
## R2. Scorecard preview modal
1. `#downloadScorecardBtn` keeps its id. Its label is `Scorecard` and its `aria-label` is `Preview Scorecard`.
2. Click opens `#scorecardModal` (`role="dialog"`, `aria-modal="true"`, dark glass), registered with `window.LazarusDrawers` so opening it closes any open drawer,
   and `Escape`, a scrim click and the Close button dismiss it and return focus to `#downloadScorecardBtn`.
3. The modal renders the live 1200x630 scorecard SVG from the existing client builder (`LazarusV28.scorecardSvg`), scaled to the modal width, and offers
   `Download SVG` (`lazarus-<name>-scorecard.svg`), `Download PNG (1200x630)` and `Copy Markdown Badge`.
4. PNG export uses `Image` plus `<canvas width="1200" height="630">` and `canvas.toBlob(..., "image/png")`. No library, no network call.
5. The Markdown badge is a shields-free snippet (plain text, no image URL) that states the specimen, parity runs, signature state and the Lazarus line. The copy
   button shows live feedback (`Copied` or `Copy failed`).
6. When the V29 script is absent the V28 direct SVG download still works, so the V28 builder and tests stay valid.
## R3. Judge Launchpad
1. `#judgeLaunchpad` sits in the Tab 1 output panel, before any run, and never writes `#modernOut`.
2. It shows three steps with inline micro-SVGs: `1. Pick Legacy JS / CVE / npm Classic`, `2. 4-Agent Kiro Crew + Object.is Fuzzer`, `3. Verified Strict TS + Ed25519 + SARIF`.
3. `#launchpadDemoBtn` (`▶ Run 30-Sec Flagship Demo`) clicks `#tourBtn`. A secondary button `Open Benchmark Arena (6/6)` clicks `#arenaBtn`.
4. `#judgeLaunchpad.hidden = true` on `lazarus:run-start` and stays hidden afterwards. No horizontal overflow at 1366x768 and 1920x1080.
## R4. Companion Kiro Crew card
1. `#kiroCrewCard` renders directly after `#kiroDnaArchSvg` in the Kiro DNA drawer.
2. It links to `https://github.com/anjarkar25-max/lazarus-kiro-crew` with `target="_blank" rel="noopener noreferrer"` and lists `237 tests`, `10 specimens`,
   `Fail-closed PreToolUse Hook (LAZ001-LAZ013)`, `Cross-Session Crew Memory`, `Signed Audit Ledger` and `2,120+ combined verified tests`.
3. It shows the install command `kirocrew app install https://github.com/anjarkar25-max/lazarus-kiro-crew.git --ref main` with a copy button.
## R5. 40-spec milestone and verification
1. `#badgeSpecs` reads `40 Kiro Specs` (counted by `spec-count.ts`) and `#badgeTests` the exact passing Vitest count.
2. `v29-first-impression.test.ts` and `studio-ui.test.ts` cover R1 to R4. `scripts/e2e-smoke.mjs` adds live checks that take the total past 500.
3. `npx tsc --noEmit` has 0 errors, `npx vitest run` passes with no leaked processes, `npm run test:e2e` has 0 browser errors, and `README.md` headline counts match.

## Final Showcase Polish (no new spec; still 40 specs)
- While a run is in progress and Visual Diff is selected, the panel shows "Resurrecting… split diff will appear automatically once verified" and renders the split diff when the result arrives.
- #kiroCrewCard shows "276 tests" and the exact combined total (lazarus Vitest count + 276).
- docs/hero-banner.svg is a 1200x400 dependency-free dark SVG with zero external URLs, embedded at the top of README.md together with a 30-Second Judge Verification Guide and any docs/assets/*.png scorecards.
- #badgeTests and README counts equal the exact final Vitest count.

## UI Craft Polish (branch v29-ui-craft-polish; no new spec, still 40 specs, no new tab)
All new CSS lives in one `/* ---- V29 UI Craft ---- */` section placed before `/* ---- Red-Team Lab`. All new script lives in one `lz-v29-craft` region. Tab 3 CSS, markup and script stay byte-identical (three SHA-256 locks). No new runtime dependency, no external font, image or URL (the one allowed link is the crew dashboard placeholder below), no `fetch(` in `lz-v20` or `lz-v29-craft`. `#modernOut.textContent`, the default `.zip` count `Files in the bundle (8)` and the bundle-row order are untouched.
### C1. Neural ECG rail
1. `#neuralEcgRail` sits above the Tab 1 verification deck proof area and shows Archaeologist, Architect, Exorcist, Necromancer joined by an inline SVG ECG trace with a CSS stroke animation that stops under `prefers-reduced-motion`.
2. On `lazarus:run-start` all stages go idle. Each distinct agent seen on `lazarus:crew` lights the next stage in rail order with the micro-label `AST Parsed`, `Object.is Fuzzing`, `CVEs Exorcised`, `Ed25519 Signed`.
3. `lazarus:result` with `success` settles into an emerald pill `ALIVE · 0 Drift` plus elapsed ms and the fuzz check count. A result without success shows a crimson pill. `lazarus:run-end` without a result shows an amber pill.
### C2. Command palette
1. Header button `#cmdPaletteBtn` (keycap `⌘K`) fits the single-row header at 1366x768 and 1920x1080.
2. `Ctrl+K` or `Cmd+K` calls `preventDefault` and opens `#cmdPaletteModal`, also while a text field has focus (the combination has no text-entry meaning). Pressing it again closes the palette.
3. The modal registers as `cmdpalette` with `LazarusDrawers`, so `Escape`, the scrim, the Close button and opening another drawer dismiss it. Focus returns to the previously focused element.
4. `#cmdPaletteInput` fuzzy-filters (subsequence match, ranked) over groups Specimens (`legacyFrankensteinEngine`, `legacyRedosValidator`, `legacyBufferPacket`, `legacyUnsafeMerge`, `stringHash32`, `left-pad`), Drawers & Modals (Run Flagship Tour, Open Benchmark Arena (6/6), Open SARIF Audit, Open Kiro DNA, Preview Scorecard (PNG/SVG), Toggle Visual Diff) and Tabs (Resurrect, Dependency Graph, Red-Team Sandbox). `ArrowUp`, `ArrowDown` and `Enter` navigate and run. Every action goes through existing controls (`click()` on the existing buttons and chips), never new logic.
### C3. Forensic Deck filter
1. `#forensicFilterBar` holds five pills: `All Proofs` (default), `Security & CVEs`, `Parity & Fuzz`, `AI vs Lazarus`, `Time-Travel`, with `data-filter` `all|security|parity|ai|time`.
2. Existing proof elements are wrapped in `display: contents` groups (`.v29c-group`, `data-fgroup`). A filter sets `hidden` on non-matching groups only, so the existing code that toggles `hidden` on inner elements keeps working and no proof ID changes.
3. `lazarus:run-start` resets the filter to `all`.
### C4. Toasts and crew card
1. `#toastStack` is bottom-left, `aria-live="polite"`, `pointer-events: none`, with dark-glass emerald or violet toasts that dismiss themselves after about 2.2 s. Triggers: copy code, Scorecard SVG and PNG downloads, Markdown badge, `#proof=` permalink, `lazarus-gate.yml`, and any palette action.
2. `#kiroCrewCard` lists `304 tests` and the exact combined total (lazarus Vitest count + 304), and a `Launch Live Crew Dashboard ↗` link to `<PASTE_CREW_RENDER_URL>` with `target="_blank" rel="noopener noreferrer"`. The placeholder must be replaced with the deployed URL before release.
### C5. Verification
`v29-ui-craft.test.ts` covers C1 to C4. `scripts/e2e-smoke.mjs` adds live checks (Ctrl+K and button, palette action, filter and back to All, ECG `ALIVE · 0 Drift`, toast, no overflow at both viewports, three Tab 3 locks). `#badgeTests` and README carry the exact final counts. `tsc` 0 errors, `vitest run` green, `npm run test:e2e` 0 browser errors, temp files removed.