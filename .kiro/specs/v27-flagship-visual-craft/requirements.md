# Requirements: V27 Flagship Visual Craft
The 38th flagship spec. It adds IDE-grade syntax highlighting, an inline SVG architecture blueprint, a CAD-style Tab 2 graph canvas, an executive SARIF band with a
Tab 1 delta strip, and one real Verify Bundle UX fix. Work is in `public/index.html`, `src/web/server.ts`, one new exporter helper, and matching tests. No engine
change, no new JSON-RPC method, no schema change to existing responses.
Constraints for every requirement:
- Zero new top-level tabs (3 stay).
- Zero edits to the Tab 3 Red-Team CSS, markup and script. Nothing is added or removed between `<div class="studio-pane" id="pane-redteam"` and the next
  `<div class="dna-scrim"`, not even a blank line. All new CSS lives under its own `/* ---- V27 ...` section placed before `/* ---- Red-Team Lab`, outside the
  Red-Team CSS block. The three SHA-256 assertions in `studio-ui.test.ts` stay byte-identical.
- Zero external image, font or CDN URLs. Every graphic is inline SVG or CSS.
- Zero new runtime npm dependencies and zero API keys.
- `lz-v20` stays free of `fetch(`. The new `lz-v27` script makes no network call.
- No existing DOM id is renamed or removed. Existing text assertions change only for the spec count (37 to 38) and the tests badge.
- Every animation is switched off under `prefers-reduced-motion: reduce`.
- Any new inter-process payload is a typed JSON-RPC 2.0 message validated at runtime. This spec adds none: the one new response shape travels over the existing
  HTTP route `/api/verify-bundle` and is a typed TypeScript interface with no `any`.
## R1. Syntax highlighting with byte-identical `textContent`
1. `highlightCodeToHtml(code)` is a deterministic, dependency-free JS/TS/JSDoc tokenizer. It returns HTML in which every token of kind `keyword`, `type`, `string`,
   `number`, `comment`, `fn` or `punct` is wrapped in `<span class="tok-KIND">`. Everything else, including whitespace, is plain escaped text.
2. Invariant: for every input string `s`, the text content of `highlightCodeToHtml(s)` equals `s` exactly. The tokenizer never drops, adds, reorders or
   normalizes a character, including `\r`, tabs and a missing trailing newline.
3. `#modernOut.textContent` and `#targetOut.textContent` stay byte-identical to the raw code for every DOM reader, copy action, Ed25519 verifier and E2E test.
   Line numbers, if drawn, use CSS only and never put a character into either element.
4. Highlighting is applied again whenever other scripts replace the text, and never touches the placeholder text or an empty element.
5. Tab 2 diff rows (`.d-text`) and the Tab 2 code previews are highlighted the same way. `#specOut` gets subtle key and type line styling by the same rule: its
   `textContent` is unchanged too.
6. Colors are Tokyo-Night-inspired and meet WCAG AA contrast against the panel background.
## R2. Kiro DNA architecture blueprint
1. The Kiro DNA drawer gets an inline SVG `id="kiroDnaArchSvg"`, responsive (`viewBox`, `width: 100%`), with the flow: Legacy Input, the four agents
   (`Archaeologist`, `Architect`, `Necromancer`, `Exorcist`), the `lazarus-sandbox` MCP with 4 Agent Hooks and the dynamic Specs count, then Verified Outputs
   (`Strict TS / MJS / CTS`, `Ed25519`, `SARIF 2.1.0`, `Kiro Power`, `lazarus-kiro-crew`).
2. Animated signal dashes run along the flow lines and stop under `prefers-reduced-motion: reduce`.
3. Each node has a hover and focus tooltip. The existing `#dnaMap`, `#chimera` and every text the `kiro-dna` and `studio-ui` tests assert stay.
4. The Specs count in the blueprint follows the live `/api/kiro-dna` count (`#badgeSpecs`).
## R3. Tab 2 CAD dot-grid canvas
1. The `#graphSvg` canvas has a `<pattern>` dot grid on a dark engineering background, drawn by the existing `drawGraph`.
2. Nodes glow by state: `DEAD CJS` crimson, `PROBING` amber with a pulse, `RESURRECTED ESM` emerald. Each node carries a compact inline status dot.
3. A legend bar under the canvas (`#graphLegend`) shows `Dead CJS`, `Circular SCC`, `Resurrected ESM` and `Click node for diff`.
4. Existing node classes, `aria-*` attributes, click and keyboard behavior are unchanged.
## R4. Executive SARIF band and Resurrection Delta Strip
1. In the SARIF drawer the Radial Legacy Debt Gauge (about 108 px) sits beside the 2x2 Security Shield Matrix in one horizontal card. All four shield cards are
   fully visible together, with no clipping and no scroll, at `1366x768` and `1920x1080` after an audit. All ids stay.
2. `#resurrectionDeltaStrip` is a single-line strip, hidden until a Tab 1 run completes, then showing: `ES5 CJS -> Strict TS`, the count of `any` in the
   resurrected code, branches proven (`hit/total`), security and purity status, and an Ed25519 badge. Each item has an inline micro-SVG icon. A new run hides it.
3. The strip reads only data the run already returned. It never invents a number.
## R5. Multi-file project archives in Verify Bundle
1. `POST /api/verify-bundle` detects a Lazarus multi-file project archive: no `certificate.json`, `MIGRATION_PLAN.md` and `RESURRECTION_REPORT.html` present, and at
   least one `src/**/*.ts` file. It answers `{ kind: "project-archive", entries, sourceFiles, hasMigrationPlan, hasReport, bytes, note }` and no `valid` field.
2. Every other archive goes through `verifyBundleZip` exactly as before. An archive that contains `certificate.json` is never treated as a project archive, so a
   tampered signed bundle still fails with `TAMPER DETECTED`. A missing certificate on a non-project archive still fails.
3. The drawer renders a calm `MULTI-FILE PROJECT ARCHIVE` card (neutral color, no red) with the detected source files, whether the migration plan and the report are
   present, and a note that single-file Ed25519 signatures are verified on Tab 1 bundles.
4. `window.LazarusVerifyBundle.verifyFiles` and the `lz-bundle` classifier keep their signatures.
## R6. Sync, tests and verification
1. `#badgeSpecs` reads `38 Kiro Specs` through `spec-count.ts`. `#badgeTests` shows the exact passing Vitest count.
2. Unit tests cover R1 to R5. E2E checks cover the highlighter on a real run, the blueprint, SARIF layout at both viewports, the Tab 2 pattern and legend, the
   Verify Bundle project card and tamper path, and the Tab 3 locks plus zero overflow at `1366x768` and `1920x1080`.
3. `npx tsc --noEmit` reports 0 errors, `npx vitest run` passes with no leaked process, `npm run test:e2e` reports 0 browser errors, temp files are removed and
   every task in `tasks.md` is ticked.
