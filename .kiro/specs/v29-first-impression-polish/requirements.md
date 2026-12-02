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
`v29-ui-craft.test.ts` covers C1 to C4. `scripts/e2e-smoke.mjs` adds live checks (Ctrl+K and button, palette action, filter and back to All, ECG `ALIVE · 0 Drift`, toast, no overflow at both viewports, three Tab 3 locks). `#badgeTests` and README carry the exact final counts. `tsc` 0 errors, `vitest run` green, `npm run test:e2e` 0 browser errors, temp files removed.## Impact & Off-Script Polish (branch v29-impact-polish; no new spec, still 40 specs, no new tab)
All new CSS lives in one `/* ---- V29 Impact Polish ---- */` section placed before `/* ---- Red-Team Lab`. All new script lives in one `lz-v29-impact` region after `lz-v29-craft`. Tab 3 CSS, markup and script stay byte-identical (three SHA-256 locks) and no new line mentions `redteam`. No new runtime dependency, no external font, image, script or CDN URL. The only external hrefs are `https://github.com/anjarkar25-max/lazarus-kiro-crew` and `https://lazarus-kiro-crew.onrender.com`. `#modernOut.textContent`, the default `.zip` count `Files in the bundle (8)`, the bundle-row order and the `lz-v20` no-`fetch(` rule are untouched. The header stays one row with no horizontal overflow at 1366x768 and 1920x1080.
### I1. Live Crew link
1. `#kiroCrewLaunch` (`Launch Live Crew Dashboard ↗`) has `href="https://lazarus-kiro-crew.onrender.com"`, `target="_blank"`, `rel="noopener noreferrer"`. The placeholder from C4 is replaced.
2. `#kiroCrewCard` keeps the GitHub repo link, `304 tests` and the combined total (lazarus Vitest count + 304).
3. `README.md` lists `https://lazarus-yf0a.onrender.com` and `https://lazarus-kiro-crew.onrender.com` near the top.
### I2. Drag-and-drop `.js` / `.cjs` / `.mjs`
1. `#legacyIn` wraps the Legacy JS `#legacyCode` textarea. It accepts native HTML5 drops. The pane label row has a compact `#legacyLoadBtn` (`Load .js`) that opens a hidden `#legacyFileInput` (`accept=".js,.cjs,.mjs,text/javascript"`).
2. `#legacyDropOverlay` (`Drop legacy .js / .cjs file to resurrect`, dark-glass violet) shows on `dragenter` / `dragover` for file drags and hides on `dragleave`, `drop` and `dragend`.
3. Accepted files: extension `.js`, `.cjs` or `.mjs`, at most 64,000 characters (the server `MAX_CODE_CHARS`, shown to users as 64 KB), no NUL byte. The text goes into `#legacyCode`, `#modName` gets the file name without extension, an `input` event fires (so paste detection and provenance update) and a `Loaded <filename>` toast shows.
4. Rejected files (wrong type, binary, oversized, unreadable) show a `#offscriptDiagCard` message and a toast. They never throw.
### I3. Off-script diagnostic shield
`#offscriptDiagCard` is `hidden` by default, sits above the Tab 1 output pane (`role="status"`, `aria-live="polite"`) and never shows a stack trace. A capture-phase listener on `#runBtn` checks the input before the existing run handler. Cases:
1. Empty or whitespace-only: calm card that offers pasting JS, dropping a `.js` file, or `Run 30-Sec Flagship Demo` (`#offscriptDemoBtn` clicks `#launchpadDemoBtn`).
2. Longer than 64,000 characters: polite size-limit card. No request is sent.
3. Modern TypeScript / ESM (`interface`, `: number`, `export const` and similar): informational card that the input already uses modern syntax, plus the audit checks that still apply (`LAZ011` `new Buffer()`, `LAZ012` `eval` / `new Function`, `LAZ008` `__proto__`). If `/api/scan` can parse it the run continues, otherwise the run is not sent.
4. JavaScript syntax error: `/api/scan` reports `parsed: false`. The card shows the exact parser message with `line N, column M`.
5. The card hides on the next valid run. A failed `/api/scan` request lets the run continue.
### I4. CLI terminal showcase
`docs/cli-demo.svg` is a 960x420 dark SVG with CSS keyframes only (reduced motion shows the final frame), no `<script>`, no external URL. It shows the three commands and results from the brief. `README.md` embeds it right below the Quick Start heading block.
### I5. Verification
`v29-impact-polish.test.ts` covers I1 to I4. `scripts/e2e-smoke.mjs` adds live checks: crew href, empty and syntax-error cards with zero browser errors and recovery on a valid run, and the three Tab 3 locks. `#badgeTests` and README carry the exact final counts. `tsc` 0 errors, `vitest run` green, `npm run test:e2e` 0 browser errors, temp files removed.

## Judge Power-Ups (recorded here, no Spec 41)
Three pure client-side upgrades in `public/index.html`, one CSS section `/* ---- V29 Judge Power-Ups ---- */` before `/* ---- Red-Team Lab`. No server change, no worker, no new tab, no dependency, no external URL, no edit to Tab 3, `#modernOut` or the `.zip` bundle rows.
### J1. LLM Trap Torture Bar and Copy GitHub PR Review (Tab 1)
1. `#llmTrapBar` (4 pill buttons) sits at the top of the Tab 1 `#judgeLaunchpad` area: `-0 Signed Zero`, `| 0 32-Bit Truncation`, `__proto__ Pollution`, `ReDoS Backtrack`.
2. A pill click opens or updates `#llmTrapResult` (dark glass): a Naive LLM Rewrite column (FAIL, exact output and the bug) beside a Lazarus Deterministic Proof column (PASS, exact guarded output, `Object.is` verdict or timing). Both columns are computed live in the page from real functions, not hard-coded text. `Load Specimen into Editor` (`#llmTrapLoad`) fills `#legacyCode` and `#schemaJson` and fires `input`.
3. The ReDoS trap is bounded: 22 `a` characters plus `!`, measured with `performance.now()`.
4. `#copyPrReviewBtn` (`Copy GitHub PR Review`) sits in the Tab 1 bundle action row. It copies Markdown with module name, `Object.is` parity run count, `tsc --strict` status, debt score (SARIF audit value when the audit ran, otherwise the certificate debt score), the legacy and resurrected SHA-256 and the Ed25519 signature digest. It shows a `#toastStack` toast. Before a run it toasts `Resurrect first` and copies nothing.
### J2. CI Gate and ROI Builder (SARIF drawer)
1. `#ciGateBuilder` inside `#sarifDrawer`: `#ciFileCount` range 25 to 500 (default 120), and a `--fail-on` toggle. The CLI (`lazarus audit --fail-on <high|medium>`) accepts only `high` and `medium`, so the toggle offers exactly those; `critical` would make the generated gate exit 2.
2. Deterministic readout, pure function of the two inputs: Manual Audit Hours Saved, Regression Bugs Prevented, CI Check Runtime.
3. `#ciGateYaml` shows the highlighted `.github/workflows/lazarus-gate.yml`, equal to the server's `renderGateWorkflow()` except for the `--fail-on` value. `#ciGateCopy` copies it and shows a toast.
### J3. Kiro Inspector (Kiro DNA drawer)
1. `#kiroInspector` in `#dnaDrawer` lists the 4 agents and 4 hooks as pills. A click fills `#kiroInspectorCard` with the real file path, trigger, matcher, action and blocking behavior, and the linked specs.
2. The data mirrors the real files: agents are `.kiro/agents/<name>.json`; hooks are `.kiro/hooks/<name>.json` (`sandbox-security-guard` is the Security Guard, `strict-typecheck-on-crew` the strict typecheck, `run-tests-on-save`, `kiro-dna-sync-check`). All four hooks trigger on `PostFileSave`. None is a `PreToolUse` hook and none uses `exit 2`, so the card says what each does (agent review, or a command whose non-zero exit marks the check failed). The tests read the real files and assert the card matches them.
### J4. Verification
`v29-judge-powerups.test.ts`, `scripts/e2e-smoke.mjs` clicks at 1366x768 and 1920x1080 with 0 errors and 0 overflow, `#badgeTests` and README synced, tsc, vitest, e2e, temp-file cleanup.

## V30 Grand Prize Triple-Play (recorded here, no Spec 41)
Three pure client-side showcase upgrades in `public/index.html` on branch `v30-grand-prize-triple`. `#badgeSpecs` stays `40 Kiro Specs`. No new worker, route, buffer, tab, dependency, font, image, script or CDN URL. No edit to Tab 3, `#modernOut` or the `.zip` bundle rows (`Files in the bundle (8)`). `lz-v20` stays free of `fetch(`. One CSS section `/* ---- V30 Grand Prize Triple-Play ---- */` before `/* ---- Red-Team Lab`. The header stays on one row with no horizontal overflow at 1366x768 and 1920x1080.
### K1. Live Exploit Lab (Tab 1, `#exploitLabCard`)
1. A collapsible dark-glass card opens the Tab 1 Verification Deck (full width, below the LLM Trap Torture Bar), with three attack buttons (a button group, not `role="tab"`, so the Studio keeps exactly 3 tabs). It cannot sit in the middle column: the V26 rule keeps the Multi-Target Switcher above the fold at 1366x768. Its toggle carries no `aria-expanded`, because the drawer manager's Escape collapses the first `aria-expanded="true"` control it finds.
2. Attack 1, Prototype Pollution Injector: `#exploitInjectBtn` injects `JSON.parse('{"__proto__":{"isAdmin":true}}')` into a legacy `for..in` copy and into a guarded copy. Both run on fresh isolated objects and never touch `Object.prototype`. Legacy shows `COMPROMISED · isAdmin: true` (crimson). The guarded copy blocks `__proto__` and shows `IMMUNE · 0 Prototype Keys Mutated` (emerald). The rule is `LAZ009` (`proto-pollution-guard`), which is the id the repo uses; `LAZ008` is the global-leak rule.
3. Attack 2, ReDoS Latency Cliff (`LAZ013`): `#redosSlider` (10 to 28, default 22) drives `#redosCurveSvg`, a pure SVG with a crimson `O(2^n)` curve (`0.000045 * 2^n` ms, 12,079 ms at n = 28) and an emerald `O(n)` line (`0.006 * n` ms, under 0.2 ms). Values come from a closed-form model. The only code executed is a linear scan of at most 28 characters, so dragging never blocks the page. Updates are coalesced with `requestAnimationFrame`.
4. Attack 3, Financial and 32-Bit Precision Probe: `#precisionProbeBtn` runs `-0` and `3000000000 | 0` through three live functions. Naive LLM Drift shows `FAIL: +0 / 3000000000`. Lazarus `Object.is` Proof shows `PASS: -0 / -1294967296`.
### K2. Cycle Topology Map and Migration Waves (Tab 2, `#cycleTopologyCard`)
1. `#cycleTopologyCard` with `#cycleTopologySvg` sits inside `#pane-graph` and is drawn from the real current project (`lzRequireEdges`), redrawn on every project or editor change.
2. A two-button toggle switches `Before: CJS Circular Cycle` (pulsing crimson arrows on cyclic modules such as `tax.cjs <-> discount.cjs`) and `After: Resurrected ESM Live Bindings` (emerald, no pulse). An acyclic project (the default `legacy-invoice-engine`) shows its plain CJS graph with a note and a `Load cycle demo` button that selects `legacy-circular-ledger`.
3. `#cycleWaveStrip` shows Wave 1 Leaf Pure Modules, Wave 2 Cycle Breaker Interfaces, Wave 3 Entry Facade with the real module names, colour-coded, synced to the project.
4. `#downloadMigrationPlanBtn` builds `MIGRATION_PLAN.md` client-side (waves, cycle fixes, verification checklist), downloads it and shows a `#toastStack` toast.
### K3. Cross-App Deep-Link Bridge
1. `buildCrewDeepLink()` returns `https://lazarus-kiro-crew.onrender.com/?specimen=<name>&parity=<pct>&rules=<csv>&source=lazarus-studio`, from the last run (module name, `100` or `0` parity, flagged `LAZxxx` rules from `ruleBlame`), falling back to the selected preset and `parity=pending` before any run. Values are percent-encoded and the name is limited to `[A-Za-z0-9._-]`.
2. `#kiroCrewLaunch` (Kiro DNA card) and the new `#openSpecimenCrewBtn` (Tab 1 bundle action row, after `Copy GitHub PR Review`, `target="_blank" rel="noopener noreferrer"`) both get this href. The static markup keeps the bare host, so the page works without script.
### K4. Verification
`v30-grand-prize.test.ts`, `scripts/e2e-smoke.mjs` V30 steps at both viewports with 0 browser errors and 0 overflow, `#badgeTests`, `docs/hero-banner.svg` and `README.md` synced, `tsc` 0 errors, `vitest run` green, `npm run test:e2e` 0 browser errors, temp files removed.
