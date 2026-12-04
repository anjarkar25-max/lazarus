<p align="center"><img src="docs/hero-banner.svg" alt="Lazarus: Autonomous Legacy Resurrection Engine. 45 Kiro Specs, 2,422 combined verified tests, LAZ001-LAZ013, offline Ed25519, tsc --strict 0 errors" width="100%"></p>

# Lazarus — Autonomous Legacy & Dead-Dependency Resurrection Engine

**Live now:** [https://lazarus-yf0a.onrender.com](https://lazarus-yf0a.onrender.com) (Lazarus Studio) · [https://lazarus-kiro-crew.onrender.com](https://lazarus-kiro-crew.onrender.com) (Kiro Crew dashboard)

> **Kiroween Hackathon 2026 (Frankenstein Category)** | **Live Studio:** [lazarus-yf0a.onrender.com](https://lazarus-yf0a.onrender.com) | **Companion Kiro Crew App:** [lazarus-kiro-crew](https://github.com/anjarkar25-max/lazarus-kiro-crew) | **MIT License**
>
> **2,037 verified tests** (2,000+ Lazarus tests; `2,422` combined with `lazarus-kiro-crew`'s 385 tests) · **804-Check Live Headless Browser E2E Suite (`0` errors)** · **45 `.kiro/specs/` suites** · **Installable Kiro Power (`power-lazarus/`)** · **4 `.kiro/hooks/`** · **4-Agent Kiro Crew** · **Custom `lazarus-sandbox` MCP Server** · **Multi-Target Output (`.ts` / `.mjs` / `.cts`)** · **Live AST Branch-Coverage Proof** · **Offline WebCrypto Ed25519** · **SARIF 2.1.0 (`LAZ001`–`LAZ013`)** · **`tsc --strict: 0 errors`**

Lazarus ingests unmaintained legacy ES5/CommonJS JavaScript—single files, **catastrophic Regex ReDoS CVEs (`LAZ013`)**, **Node.js `new Buffer()` CVEs & `eval()` hazards (`LAZ011`–`LAZ012`)**, **prototype-pollution & undeclared global leaks (`LAZ008`–`LAZ009`)**, **ES5 prototype inheritance / `arguments` / `.apply()`**, **Node.js error-first `(err, res)` callbacks**, **Promise `.then().catch()` chains**, **multi-file & circular `require()` dependency graphs** (drag-and-drop upload or live **GitHub Folder URL**), zero-config pastes, **Famous npm Graveyard Classics** (`left-pad`, `is-number`, `ms`, `decamelize`, `pad-left`), or local directories via **CLI**—and autonomously resurrects them into strict ES2022/TypeScript (or zero-build Typed JSDoc `.mjs` / CJS-compat `.cts`) backed by **mathematical, structural, and cryptographic proof**:

1. **Exact `Object.is` Differential Fuzzing, Live AST Branch Coverage & Reproducible Seeds** (`fast-check` with deterministic seed replay, Acorn branch-coverage instrumentation + gutter heatmap, live shrinking waterfall, clickable **Rule-Blame Diff X-Ray**, and a **12-Case Adversarial Edge Gauntlet** comparing Legacy vs. Naive AI vs. Lazarus)
2. **Purity, Prototype-Pollution, `new Buffer()` & ReDoS CVE Exorcism** (undeclared global leak repair `global-leak-fix`, `proto-pollution-guard` verified live against `{"__proto__":{"polluted":true}}`, `buffer-ctor-fix` lifting `new Buffer()` to `Buffer.alloc()` / `Buffer.from()`, `eval()`/`new Function()` detection `LAZ012`, and `redos-regex-fix` eliminating nested-quantifier ReDoS with a bounded **Live Latency Cliff Proof**)
3. **Type Alchemist V2 & Multi-Target Output Switcher** (JSDoc `@param`/`@returns` + `typeof`/`Array.isArray` strict TypeScript inference with `0 any` & `tsc --strict: 0 errors`, plus above-the-fold live switching between **Strict TS `.ts`**, zero-build **Typed JSDoc ES2022 `.mjs`** verified by `tsc --checkJs` + Acorn AST equivalence, and **CJS-Compat `.cts`**)
4. **Zero-Trust Offline WebCrypto Ed25519, `#proof=` Permalinks & Live Benchmark Arena** (client-side `crypto.subtle` verification covering `proofSeed` & `branchCoverage`, live `Simulate 1-Byte Tamper`, Drop-a-`.zip` Verifier, stateless `#proof=` replay links, and one-click abortable 6-class Live Benchmark Arena with live progress & JSON/CSV export)
5. **Visual Pipeline Studio, Migration Wave Planner & Production CI Gate** (custom vector Brand Crest, animated 4-Agent Pipeline SVG, SARIF Radial Legacy Debt Gauge + live-bound 4-Card Security Shield Matrix, 5-step Flagship Tour with progress rail, animated Tab 2 Stitch Graph + SCC-aware rollout waves + `MIGRATION_PLAN.md`, `--fail-on <high|medium>` CLI exit gate, and one-click copyable `lazarus-gate.yml` GitHub Actions SARIF workflow)

## 60-Second Judge Verification Guide
Every item below is a file or command in this repository.
| # | Check | Where |
| :-- | :--- | :--- |
| 1 | **Specs** (45 Kiro Specs: requirements, design, tasks) | [`.kiro/specs/`](.kiro/specs/) |
| 2 | **Agents** (Archaeologist, Architect, Necromancer, Exorcist) | [`.kiro/agents/`](.kiro/agents/) |
| 3 | **Hooks** (typecheck, tests on save, sandbox guard, DNA sync) | [`.kiro/hooks/`](.kiro/hooks/) |
| 4 | **Steering** (architecture, sandbox security, UI) | [`.kiro/steering/`](.kiro/steering/) |
| 5 | **MCP server** `lazarus-sandbox` | [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json) |
| 6 | **Kiro Power** (import `power/` in Kiro) | [`power/plugin.json`](power/plugin.json), [`power/POWER.md`](power/POWER.md) |
| 7 | **CLI**: `npm install && npm run resurrect -- ./examples/legacy-quantize.cjs` | [`src/cli/resurrect.ts`](src/cli/resurrect.ts) |

The CLI prints the detected legacy patterns, the Attempt 1 -> Attempt 2 self-healing status, the `Object.is` parity count and the `tsc --strict` result. Add `--out <file.ts>` to save the TypeScript or `--json` for machine output. Then run `npm test` and `npx tsc --noEmit`, or open the [Live Studio](https://lazarus-yf0a.onrender.com) and click **Judge Launchpad: Run Demo**.

### 4 Stitched Organs (Frankenstein Architecture)
```mermaid
flowchart LR
    L["Legacy ES5 / CommonJS"] --> A["Organ 1: Archaeologist<br/>Acorn AST scan + sandbox probes"]
    A --> B["Organ 2: Architect<br/>Kiro SPEC + public API contract"]
    B --> N["Organ 3: Necromancer<br/>AST modernizer + type inference"]
    N --> E["Organ 4: Exorcist<br/>Object.is differential fuzzer"]
    E -- "counterexample: rollback rule (Attempt 2)" --> N
    E -- "parity proven" --> P["tsc --strict + Ed25519 certificate + PR bundle"]
```
## System Architecture

```mermaid
flowchart TD
    A["Legacy ES5 / CommonJS / Callbacks / Promises / Global Leaks / Proto-Pollution / new Buffer() / ReDoS / Cycles<br/>Frankenstein Boss, ReDoS Validator, Buffer Packet, Famous npm Classics, Multi-File Upload, GitHub Folder, CLI, Kiro Power, or Kiro Crew"] --> B["Archaeologist Agent<br/>Acorn AST Scanner + Tarjan/DFS Cycles + Leak/ReDoS/CVE Detector + Idle-Managed Virtual-FS Sandbox MCP"]
    B --> C["Architect Agent<br/>Formal Kiro SPEC, Graph Topology, Migration Waves, Public API Contract & Invariants"]
    C --> D["Necromancer Agent + Type Alchemist V2<br/>Acorn + Astring AST Modernizer + JSDoc/typeof Strict Type Inference<br/>(Inheritance -> Class, arguments/.apply -> Rest/Spread, Leak/Proto/Buffer/ReDoS Fixes, async/await, Circular CJS -> ESM Live Bindings)"]
    D --> E["Exorcist Agent<br/>Seeded Exact Object.is fast-check Fuzzer + AST Branch-Coverage Heatmap + 12-Case Edge Gauntlet + ReDoS Latency Cliff + Purity Auditor"]
    E -- "Counterexample Found<br/>Rule Blame X-Ray + Speculative Rollback" --> D
    E -- "100% Exact Parity, Branches & Security Proven" --> F["Mutation Auditor + Naive AI Trap + Perf Parity + Public API Contract Guard + Multi-Target tsc --strict / --checkJs<br/>Time-Travel Stepper + Benchmark Arena + Offline WebCrypto Ed25519 + Zero Compiler Errors"]
    F --> G["PR Preview + Offline RESURRECTION_REPORT.html + MIGRATION_PLAN.md + #proof= Permalink + SARIF 2.1.0 (LAZ001-LAZ013) + lazarus-gate.yml + .zip Archive<br/>Typed .ts / .mjs / .cts, tsconfig.json, git-apply Patch, Seeded Vitest Suite & SVG Shield"]
```

## Quick Start

```bash
npm install
npm test                                                                                   # 2,037 verified unit & integration tests
npm run test:e2e                                                                           # 742-check live headless browser E2E suite (0 errors)
npm start                                                                                  # Build worker & launch Lazarus Studio on http://localhost:3000
npm run mcp                                                                                # Start stdio MCP server (lazarus-sandbox)
npm run audit -- ./examples/legacy-circular-ledger                                         # Scan a legacy repo for bitwise, callback, prototype, leak, ReDoS & CVE risks
npm run audit -- ./examples/legacy-circular-ledger --sarif --out out.sarif --fail-on high  # Export GitHub Code Scanning SARIF 2.1.0 & fail CI on high risks
npm run verify -- ./out/resurrection-bundle.zip                                            # Verify an Ed25519 signed Resurrection Certificate bundle
npm run benchmark                                                                          # Run live parity & tsc --strict benchmark across all presets
npm run resurrect -- ./examples/legacy-quantize.cjs --out ./out/q.ts --json               # Resurrect one file: patterns, healing, Object.is parity, tsc --strict
npm run resurrect -- ./examples/legacy-circular-ledger --out ./out-project                 # Resurrect a circular multi-file CJS graph via CLI
```

<p align="center"><img src="docs/cli-demo.svg" alt="Animated terminal: lazarus audit blocks CI on LAZ009, LAZ011 and LAZ013 (exit 1), lazarus resurrect --verify proves Object.is parity with 0 drift, Ed25519 signing and tsc --strict 0 errors, lazarus verify reports the bundle cryptographically verified and tamper-free" width="100%"></p>
## Install Across the Kiro Ecosystem

- **Kiro Power (`power-lazarus/`):** In **Kiro IDE** → **Powers** → **Add Custom Power** → import `power-lazarus/` (or GitHub URL `https://github.com/anjarkar25-max/lazarus/tree/main/power-lazarus`). Mentioning `legacy`, `commonjs`, `es5`, `resurrect`, or `mutation-audit` loads Lazarus's skills (`--sarif` audits + resurrection) and `lazarus-sandbox` MCP server on demand.
- **Companion Kiro Crew App (`anjarkar25-max/lazarus-kiro-crew`):** Install via `kirocrew app install https://github.com/anjarkar25-max/lazarus-kiro-crew.git --ref main` for 3 autonomous Crew agents, 2 skills, a weekday legacy audit cron, `Cmd+K` commands, an executable **fail-closed `PreToolUse` guardrail hook** (`hooks/pretooluse-lazarus-gate.mjs` returning `exit 0` / `exit 2`), **inspectable & editable Cross-Session Crew Memory**, and an `@kirocrew/app-sdk` Mission Control dashboard with 10 built-in specimens, 3-agent timeline, Policy Gate, hash-chained Signed Audit Ledger, live `Test PreToolUse Hook`, Branch Coverage + Type Alchemist badges, Ed25519 1-byte tamper check, and inline SARIF 2.1.0 audit (**385 passing tests** + local `npm run preview` harness).

## Real-World Legacy Parity Benchmark

| Specimen | Legacy Pattern | Subtle Edge Case Caught / Verified | Verified Outcome |
| :--- | :--- | :--- | :--- |
| `legacyFrankensteinEngine` | All-in-one boss (`\| 0` + `LAZ008` + `LAZ009` + JSDoc/`typeof`) | Bitwise rollback + global leak + `__proto__` exploit + `20/20` branches | `100%` Branches + `0 any` + `12/12` Gauntlet |
| `legacyRedosValidator` | Nested-quantifier ReDoS regex (`/([a-z0-9]+)+$/i`) + `var` | Exponential backtracking cliff (`LAZ013`) proved safely in-sandbox | Linear-time regex + `<5ms` + `tsc --strict` |
| `legacyBufferPacket` | Deprecated `new Buffer(...)` DEP0005 + bitwise header checksum | Uninitialized memory CVE (`LAZ011`) + byte-for-byte parity | `Buffer.alloc`/`Buffer.from` + `tsc --strict` |
| `legacy-int-halve` | `var half = (n / 2) \| 0` | Naive refactor fails on `-0` (`Object.is(-0, +0)`) & negative odds (`-3`) | Self-healed + Time-Travel + `tsc --strict` |
| `stringHash32` | ES5 hash loop with `\| 0` | 32-bit signed overflow (`338917386` vs Naive `7.22e+59`) | `12/12` Gauntlet + Shrink Trace + Mutant Autopsy |
| `legacyLeakyMutator` | Undeclared global leak + input mutation | Naive refactor hoists the leak into a shared `let` (valid code, the global side effect is gone) | `global-leak-fix` + Purity Parity (`LAZ008`) |
| `legacyUnsafeMerge` | ES5 `for..in` object copy loop | Vulnerable to `{"__proto__":{"polluted":true}}` | `proto-pollution-guard` + Exploit Blocked (`LAZ009`) |
| `legacySubclassMeter` | `Object.create` inheritance + `arguments`/`.apply()` | Prototype chain, `super()`, rest/spread lifting | ES2022 `class extends` + `tsc --strict` |
| `legacyReadConfigCb` | Node `(input, cb)` error-first callback | Both resolve values (`Object.is`) and error-path rejections | Lifted to `async/await` + `tsc --strict` |
| `legacyPromiseChain` | Legacy `.then().catch()` chain | Resolved values & error recovery parity | Lifted to `async/await` + `try/catch` |
| `legacy-circular-ledger` | 3-file circular `require()` cycle (`tax.cjs ↔ discount.cjs`) | Mutual cycles + Migration Waves + Graph Node Inspector + Public API Contract | `0 Breaking Changes` + `MIGRATION_PLAN.md` |
| `left-pad` / `is-number` / `ms` / `decamelize` / `pad-left` | Famous npm Graveyard Classics (offline-resilient + CDN) | Coercion, regex, numeric & padding edge cases | 1-click resurrection + Signed Certificate |

## Lazarus Studio V29 (40-Spec) Highlights

- **V29 first-impression polish (spec 40):** a non-clipping Delta Strip and a one-row output switcher, a Scorecard preview modal with SVG, PNG (1200x630) and Markdown badge export, a first-5-seconds Judge Launchpad with a one-click flagship demo, and a clickable `lazarus-kiro-crew` card in the Kiro DNA drawer.

- **Visual Surgery split diff:** a `Visual Diff` option in the Tab 1 output switcher shows the legacy JS beside the resurrected TS with `LAZ008`/`LAZ009`/`LAZ011`/`LAZ013` and rollback badges. `#modernOut` is never altered.
- **Resurrection Scorecard SVG:** `src/exporter/scorecard-svg.ts` renders a 1200x630 dark-mode card, downloaded with the `Scorecard SVG` button.
- **Arena reliability:** 120 s per-specimen timeout, 250 ms cool-down, one retry on transient errors, immediate abort on Stop. `GET /` is served with `Cache-Control: no-cache, no-store, must-revalidate`.

## Lazarus Studio V29 (40-Spec Finale) Highlights

- **Executive Visual Studio & Above-the-Fold Workbench (`public/index.html`):** Bespoke SVG Brand Crest, unified 4-Agent Pipeline SVG + compact crew telemetry, collapsible `#specBox` keeping the Multi-Target Output Switcher (`TS` / `MJS` / `CTS`) and Resurrected TypeScript immediately visible above the fold, bottom-right non-overlapping Flagship Tour dock with 5-step progress rail, animated Tab 2 Stitch Graph edges, and fixed-column Benchmark Arena with single-cell live progress verified at `1366×768` and `1920×1080`.
- **Live-Bound SARIF Security Shield Matrix & Radial Debt Gauge (`LAZ001`–`LAZ013`):** Animated SVG Radial Legacy Debt Gauge paired with a 4-card Security Shield Matrix (`Memory & Buffer`, `Prototype & Leaks`, `ReDoS & Eval`, `Bitwise & Types`) that lights up with live finding counts, plus top-row inline `Copy lazarus-gate.yml` CI workflow export.
- **Catastrophic Regex ReDoS CVE Exorcist & Rule-Blame Diff X-Ray (`src/crew/redos-exorcist.ts`, `LAZ013`):** Detects nested-quantifier ReDoS vulnerabilities, proves the exponential latency cliff safely inside a bounded sandbox, rewrites to linear time, and makes every AST rule chip interactive so clicking highlights exact affected or rolled-back lines.
- **UI Craft (no new tab):** a Neural ECG rail (#neuralEcgRail) lights Archaeologist, Architect, Exorcist and Necromancer live and settles into ALIVE · 0 Drift; a Ctrl+K / ⌘K command palette (#cmdPaletteModal) jumps to specimens, drawers and tabs; a Forensic Deck filter (#forensicFilterBar) narrows the Tab 1 proofs; dark-glass toasts confirm copies and downloads. The Kiro DNA crew card lists 385 Crew tests and 2,422 combined verified tests.
- **Impact Polish (no new tab):** drag-and-drop any `.js` / `.cjs` / `.mjs` file onto the Legacy editor (or **Load .js**, 64 KB limit), an inline **Off-Script Diagnostic Shield** (`#offscriptDiagCard`) that turns empty input, syntax errors (with line and column), already-modern TypeScript / ESM and oversized pastes into calm guidance instead of a failed run, the live Kiro Crew dashboard link, and the animated `docs/cli-demo.svg` terminal.
- **Judge Power-Ups (no new tab, pure client side):** a one-click **LLM Trap Torture Bar** (`#llmTrapBar`: `-0` signed zero, `| 0` 32-bit truncation, `__proto__` pollution, `^(a+)+$` ReDoS) puts a naive rewrite (FAIL) beside the Lazarus proof (PASS) and loads the specimen into the editor; **Copy GitHub PR Review** (`#copyPrReviewBtn`) copies a Markdown audit with the `Object.is` parity count, `tsc --strict` status, debt score and SHA-256 / Ed25519 digests; the SARIF drawer gets a **CI Gate & ROI Builder** (`#ciGateBuilder`: 25 to 500 files, `--fail-on high|medium`, live `lazarus-gate.yml` preview and copy); the Kiro DNA drawer gets a **`.kiro/` Agent & Hook Inspector** (`#kiroInspector`) for the 4 agents and 4 hooks. Recorded in the `v29-first-impression-polish` spec (still 40 specs).
- **V30 Grand Prize Triple-Play (no new tab, pure client side):** a **Live Exploit Lab** (`#exploitLabCard`, top of the Tab 1 Verification Deck) lets you pull the trigger in the browser: inject `{ "__proto__": { "isAdmin": true } }` into a legacy `for..in` copy (`COMPROMISED`) and the guarded copy (`IMMUNE`, `LAZ009`), drag `#redosSlider` (10 to 28 characters) over a pure-SVG `O(2^n)` versus `O(n)` latency chart (`#redosCurveSvg`, `LAZ013`, closed-form so it never blocks the tab), and run the `-0` / `3000000000 | 0` probe where naive drift fails and `Object.is` passes. Tab 2 gets a **Cycle Topology Map** (`#cycleTopologyCard`, `#cycleTopologySvg`): a Before (pulsing CJS cycle arrows such as `tax.cjs` and `discount.cjs`) and After (ESM live bindings) toggle, a three-step **Migration Wave Order** strip, and `#downloadMigrationPlanBtn` for a client-side `MIGRATION_PLAN.md`. `#openSpecimenCrewBtn` and the Kiro DNA launch link carry `buildCrewDeepLink()`: `https://lazarus-kiro-crew.onrender.com/?specimen=<name>&parity=<pct>&rules=<LAZxxx,...>&source=lazarus-studio`.
- **Kiro DNA Ecosystem Map, Installable Kiro Power & 4 v1 Hooks (`GET /api/kiro-dna`, `scripts/e2e-smoke.mjs`):** Visually maps all **40 `.kiro/specs/`**, 4 Crew personas, 4 hooks, 3 steering docs, `lazarus-sandbox` MCP, `power-lazarus/`, and `lazarus-kiro-crew` live from disk, verified by **621 automated headless browser E2E checks (`0` browser errors)**.


