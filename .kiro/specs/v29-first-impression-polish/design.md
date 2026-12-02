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

## UI Craft Polish design
- `public/index.html` only, plus tests, e2e, README and `docs/hero-banner.svg`. One CSS section, `#neuralEcgRail`, `#forensicFilterBar`, `#cmdPaletteBtn`, `#cmdPaletteModal` with its scrim, `#toastStack`, one `lz-v29-craft` script after `lz-v29`, and `cmdpalette: "cmdPaletteModal"` added to the drawer manager `ids`.
- Core logic is pure and sits in `/* lz-craft-core:start */ ... end` so tests run it in `node:vm`: `fuzzyScore`, `filterActions`, `stepIndex` (palette keyboard), `ecgReduce` (rail state) and `FILTERS`.
- ECG state: `{ phase: idle|running|alive|drift|failed, lit: 0..4, startedAt, checks, ms }`. Lit count equals the number of distinct agents seen on `lazarus:crew`, so the sweep is monotonic left to right even though the server's agent order differs from the rail order.
- Forensic groups: `security` (`#covChipRow`, `#redosRow`, `#purityDetail`, `#certCard`, `#bundlePanel`), `parity` (`#proofStrip`, `#mutCard`, `#probeCard`), `ai` (`#causalStrip`, `#shrinkWaterfall`, `#healingMatrix`, `#trapCard`), `time` (`#xrayBar`, `#legacyDiffBlock`). Each wrapped in a `display: contents` div so layout is unchanged; `.v29c-group[hidden] { display: none !important; }`.
- Toasts hook into existing buttons with capture-free `click` listeners that run after the original handlers (copy buttons, scorecard modal buttons, permalink, gate copy), so no existing handler is edited.
- Palette actions call `.click()` on existing controls: `#tourBtn`, `#arenaBtn`, `#sarifBtn`, `#dnaBtn`, `#downloadScorecardBtn`, `#targetSwitch [data-view="diff"]`, `[data-studio-tab]`, and for specimens either `#presetSelect` options or `#classicChips` chips.
- Header fit: the keycap button is `padding: 4px 8px` in the V29 UI Craft section, and the long tour label is not changed. The e2e asserts the header does not wrap and nothing passes the right edge.## Impact & Off-Script Polish design
- `public/index.html` only (no server change: `/api/scan` already returns `parsed` and `parseError` from acorn, which includes `(line:col)`), plus `docs/cli-demo.svg`, README, tests and e2e. One CSS section, one `lz-v29-impact` script after `lz-v29-craft`.
- Pure logic sits in `/* lz-impact-core:start */ ... end` so tests run it in `node:vm`: `classifyInput(text)` returns `empty | oversize | modern | code`, `modernSignals(text)`, `auditHints(text)`, `parseLocation(message)` and `checkFile(name, text)`.
- Run guard: a capture-phase `click` listener on `#runBtn` runs before the existing bubble listener. For a blocked input it calls `stopImmediatePropagation()` and shows the card. For code that needs the parser it stops the click, awaits `/api/scan`, then re-dispatches `runBtn.click()` with a one-shot bypass flag.
- Drop: `dragenter`/`dragover` on `#legacyIn` call `preventDefault()` only when `dataTransfer.types` contains `Files`. A depth counter handles child enter/leave. `FileReader` is replaced by `File.text()`.
- Toasts use `window.LazarusCraft.toast`. The overlay is `position: absolute` inside `#legacyIn` (`position: relative`), `pointer-events: none`, so it never moves layout.
- The load button sits in a new row above the textarea, inside `#legacyIn`, so the header and Tab 3 are untouched.

## Judge Power-Ups design
- `public/index.html` only, one `lz-v29-power` script after `lz-v29-impact`, pure logic in `/* lz-power-core:start */ ... end` (run in `node:vm` by the tests): `TRAPS`, `runTrap(id)`, `roi(files)`, `gateYaml(failOn)`, `highlightYaml`, `prReview(result, ctx)`, `KIRO_ITEMS`.
- Traps: each trap has a legacy function, a naive function and a guarded function plus the specimen source text. `runTrap` calls them and compares with `Object.is`. Tests evaluate the source text and check it matches the functions. The proto trap copies into a fresh object with `for...in`, never touches `Object.prototype`. The ReDoS trap uses 22 characters.
- ROI: `hours = round(files * 0.45)`, `bugs = round(files * 0.18)`, `runtime = 18 + round(files * 0.35)` seconds. Medium raises bugs by 35 percent. Labeled as an estimate in the UI.
- Gate YAML: the same lines as `renderCodeScanningWorkflow` with `failOn` set. Highlighting builds DOM spans (`textContent`), never `innerHTML` with untrusted text.
- Inspector: static table plus the real file paths. The tests read `.kiro/agents` and `.kiro/hooks` and compare name, trigger and matcher.
- Toasts use `window.LazarusCraft.toast`. No `fetch(` in the new script. The header, Tab 3 and `#modernOut` are untouched.

## V30 Grand Prize Triple-Play design
- `public/index.html` only (plus tests, e2e, README, hero banner). One CSS section before Red-Team Lab (no `header`, `url(` or `.hdr` text, which older tests forbid in that slice). One `lz-v30` script block placed after `lz-v29-power` and before `lz-stale`, which must stay the last script.
- Pure logic sits in `/* lz-v30-core:start */ ... end` as `lzMakeV30Core()` so tests run it in `node:vm`: `protoAttack()`, `redosPoint(n)`, `redosSeries()`, `precisionProbe()`, `topology(files, edges, entry)` (cycle members by transitive closure, waves, layout), `migrationPlan(topology, name)`, `buildCrewDeepLink(state)` and `rulesFromBlame(entries)`.
- Exploit Lab: legacy copy is `for (k in src) dst[k] = src[k]` into a fresh `{}`, so the `__proto__` key swaps only that object's prototype. The guarded copy skips `__proto__`, `constructor` and `prototype` and defines own properties. The inspector reads `Object.getPrototypeOf(target)` to count mutated prototype keys. The ReDoS chart builds its SVG nodes once and only rewrites attributes on input.
- Topology: the Tab 2 script exposes `window.LazarusGraphModel` (`files()`, `edges()`, `entry()`, `name()`) and fires `lazarus:graph-redraw` from `redraw()`. The V30 script only reads it. Layout is columns by wave, rows by index, reciprocal edges bow to opposite sides so a two-module cycle shows two arrows.
- Deep link: the script keeps `lastRun` from `lazarus:run-start` / `lazarus:result` and refreshes both hrefs on those events, on `presetSelect` change, and on `pointerenter`, `focus` and `click` of the links.
- Toasts use `window.LazarusCraft.toast`. No `fetch(`, no external URL other than the crew host constant, no `innerHTML` with untrusted text.
