# Lazarus — Autonomous Legacy & Dead-Dependency Resurrection Engine

> **Kiroween Hackathon 2026 (Frankenstein Category)** | **Live Studio:** [lazarus-yf0a.onrender.com](https://lazarus-yf0a.onrender.com) | **Companion Kiro Crew App:** [lazarus-kiro-crew](https://github.com/anjarkar25-max/lazarus-kiro-crew) | **MIT License**
>
> **1,600 verified tests** (`1,768` combined with `lazarus-kiro-crew`'s 168 tests) · **Live Headless Browser E2E Suite (`0` errors)** · **32 `.kiro/specs/` suites** · **Installable Kiro Power (`power-lazarus/`)** · **4 `.kiro/hooks/`** · **4-Agent Kiro Crew** · **Custom `lazarus-sandbox` MCP Server** · **Live AST Branch-Coverage Proof** · **Offline WebCrypto Ed25519** · **SARIF 2.1.0 (`LAZ001`–`LAZ010`)** · **`tsc --strict: 0 errors`**

Lazarus ingests unmaintained legacy ES5/CommonJS JavaScript—single files, **prototype-pollution & undeclared global leaks**, **ES5 prototype inheritance / `arguments` / `.apply()`**, **Node.js error-first `(err, res)` callbacks**, **Promise `.then().catch()` chains**, **multi-file & circular `require()` dependency graphs** (drag-and-drop upload or live **GitHub Folder URL**), zero-config pastes, **Famous npm Graveyard Classics** (`left-pad`, `is-number`, `ms`, `decamelize`, `pad-left`), or local directories via **CLI**—and autonomously resurrects them into strict ES2022/TypeScript backed by **mathematical, structural, and cryptographic proof**:

1. **Exact `Object.is` Differential Fuzzing, Live AST Branch Coverage & Reproducible Seeds** (`fast-check` with deterministic seed replay, Acorn branch-coverage instrumentation + gutter heatmap, live shrinking waterfall, and a **12-Case Adversarial Edge Gauntlet** comparing Legacy vs. Naive AI vs. Lazarus)
2. **Purity, Prototype-Pollution & Side-Effect Parity** (undeclared global leak repair `global-leak-fix`, `proto-pollution-guard` verified live against `{"__proto__":{"polluted":true}}`, and deep input-mutation parity)
3. **Type Alchemist V2 & Interactive Mutant Autopsy** (JSDoc `@param`/`@returns` + `typeof`/`Array.isArray` strict TypeScript inference with `0 any` & `tsc --strict: 0 errors`, plus clickable AST fault diffs & Rule Blame X-Ray)
4. **Zero-Trust Offline WebCrypto Ed25519 & Shareable Proof Permalinks** (client-side `crypto.subtle` verification covering `proofSeed` & `branchCoverage`, live `Simulate 1-Byte Tamper`, Drop-a-`.zip` Verifier, and stateless `#proof=` replay links)
5. **Runtime Performance Parity, Time-Travel Stepper & CI Governance** (isolated sandbox micro-benchmarking, interactive multi-stage compiler rollback stepper, Legacy Debt Score `0–100`, live GitHub CI Gate simulator, and copyable SVG shield)

## System Architecture

```mermaid
flowchart TD
    A["Legacy ES5 / CommonJS / Callbacks / Promises / Global Leaks / Proto-Pollution / Cycles<br/>Frankenstein Boss Specimen, Famous npm Classics, Multi-File Upload, GitHub Folder, CLI, Kiro Power, or Kiro Crew"] --> B["Archaeologist Agent<br/>Acorn AST Scanner + Tarjan/DFS Cycles + Leak & Pollution Detector + Pooled Virtual-FS Sandbox MCP"]
    B --> C["Architect Agent<br/>Formal Kiro SPEC, Graph Topology, Public API Contract & Invariants"]
    C --> D["Necromancer Agent + Type Alchemist V2<br/>Acorn + Astring AST Modernizer + JSDoc/typeof Strict Type Inference<br/>(Inheritance -> Class, arguments/.apply -> Rest/Spread, Leak & Proto-Pollution Guards, async/await, Circular CJS -> ESM Live Bindings)"]
    D --> E["Exorcist Agent<br/>Seeded Exact Object.is fast-check Fuzzer + AST Branch-Coverage Heatmap + 12-Case Edge Gauntlet + Purity Auditor"]
    E -- "Counterexample Found<br/>Rule Blame + Speculative Rollback" --> D
    E -- "100% Exact Parity, Branches & Security Proven" --> F["Mutation Auditor + Naive AI Trap + Perf Parity + Public API Contract Guard + tsc --strict<br/>Time-Travel Stepper + Offline WebCrypto Ed25519 + Zero Compiler Errors"]
    F --> G["PR Preview + Offline RESURRECTION_REPORT.html + #proof= Permalink + Debt Score & CI Gate + SARIF 2.1.0 + .zip PR Archive<br/>Typed .ts, tsconfig.json, git-apply Patch, Seeded Vitest Suite, SVG Shield & GitHub Actions CI"]
```

## Quick Start

```bash
npm install
npm test                                                                   # 1,600 verified unit & integration tests
npm run test:e2e                                                           # Live headless browser E2E suite (0 errors)
npm start                                                                  # Launch Lazarus Studio on http://localhost:3000
npm run mcp                                                                # Start stdio MCP server (lazarus-sandbox)
npm run audit -- ./examples/legacy-circular-ledger                         # Scan a legacy repo for bitwise, callback, prototype, leak & security risks
npm run audit -- ./examples/legacy-circular-ledger --sarif --out out.sarif # Export GitHub Code Scanning SARIF 2.1.0 report (LAZ001-LAZ010)
npm run verify -- ./out/resurrection-bundle.zip                            # Verify an Ed25519 signed Resurrection Certificate bundle
npm run benchmark                                                          # Run live parity & tsc --strict benchmark across all presets
npm run resurrect -- ./examples/legacy-quantize.cjs --out ./out            # Resurrect a single file via CLI
npm run resurrect -- ./examples/legacy-circular-ledger --out ./out-project # Resurrect a circular multi-file CJS graph via CLI
```

## Install Across the Kiro Ecosystem

- **Kiro Power (`power-lazarus/`):** In **Kiro IDE** → **Powers** → **Add Custom Power** → import `power-lazarus/` (or GitHub URL `https://github.com/anjarkar25-max/lazarus/tree/main/power-lazarus`). Mentioning `legacy`, `commonjs`, `es5`, `resurrect`, or `mutation-audit` loads Lazarus's skills (`--sarif` audits + resurrection) and `lazarus-sandbox` MCP server on demand.
- **Companion Kiro Crew App (`anjarkar25-max/lazarus-kiro-crew`):** Install via `kirocrew app install https://github.com/anjarkar25-max/lazarus-kiro-crew.git --ref main` for 3 autonomous Crew agents, 2 skills, a weekday legacy audit cron, `Cmd+K` commands, an executable **fail-closed `PreToolUse` guardrail hook** (`hooks/pretooluse-lazarus-gate.mjs` returning `exit 0` / `exit 2`), and an `@kirocrew/app-sdk` Mission Control dashboard with a 3-agent handoff timeline, **Crew Guardrail Policies**, a **hash-chained Signed Verification Audit Ledger**, live `Test PreToolUse Hook`, Naive AI trap, Purity + Perf Parity, Ed25519 1-byte tamper check, and inline SARIF 2.1.0 audit (**168 passing tests** + local `npm run preview` harness).

## Real-World Legacy Parity Benchmark

| Specimen | Legacy Pattern | Subtle Edge Case Caught / Verified | Verified Outcome |
| :--- | :--- | :--- | :--- |
| `legacyFrankensteinEngine` | All-in-one boss specimen (`\| 0` + `LAZ008` + `LAZ009` + JSDoc/`typeof`) | Bitwise rollback + global leak + `__proto__` exploit + `20/20` branches | `100%` Branches + `0 any` + `12/12` Gauntlet |
| `legacy-int-halve` | `var half = (n / 2) \| 0` | Naive refactor fails on `-0` (`Object.is(-0, +0)`) & negative odds (`-3`) | Self-healed + Time-Travel + `tsc --strict` |
| `stringHash32` | ES5 hash loop with `\| 0` | 32-bit signed overflow (`338917376` vs Naive `7.22e+59`) | `12/12` Gauntlet + Shrink Trace + Mutant Autopsy |
| `legacyLeakyMutator` | Undeclared global leak + input mutation | Naive strict-mode refactor throws `ReferenceError` | `global-leak-fix` + Purity Parity (`LAZ008`) |
| `legacyUnsafeMerge` | ES5 `for..in` object copy loop | Vulnerable to `{"__proto__":{"polluted":true}}` | `proto-pollution-guard` + Exploit Blocked (`LAZ009`) |
| `legacySubclassMeter` | `Object.create` inheritance + `arguments`/`.apply()` | Prototype chain, `super()`, rest/spread lifting | ES2022 `class extends` + `tsc --strict` |
| `legacyReadConfigCb` | Node `(input, cb)` error-first callback | Both resolve values (`Object.is`) and error-path rejections | Lifted to `async/await` + `tsc --strict` |
| `legacyPromiseChain` | Legacy `.then().catch()` chain | Resolved values & error recovery parity | Lifted to `async/await` + `try/catch` |
| `legacy-circular-ledger` | 3-file circular `require()` cycle (`tax.cjs ↔ discount.cjs`) | Mutual cycles + clickable Graph Node Inspector + Public API Contract | `0 Breaking Changes` + ESM Live Bindings |
| `left-pad` / `is-number` / `ms` / `decamelize` / `pad-left` | Famous npm Graveyard Classics (offline-resilient + CDN) | Coercion, regex, numeric & padding edge cases | 1-click resurrection + Signed Certificate |

## Lazarus Studio V21 (32-Spec Finale) Highlights

- **Live AST Branch-Coverage Proof & Gutter Heatmap (`src/crew/branch-coverage.ts`):** Instruments conditional branches via Acorn inside the sandbox during `fast-check` fuzzing, surfaces exact `Branches Proven` metrics + gutter hit markers, and cryptographically signs coverage into the Ed25519 certificate and `RESURRECTION_REPORT.html`.
- **Frankenstein Boss Fight Specimen (`src/crew/frankenstein-specimen.ts`):** One-click showcase combining `var` hoisting, `| 0` rollback, undeclared global leak (`LAZ008`), `__proto__` pollution (`LAZ009`), and JSDoc/`typeof` guards—proving `20/20` branches (`100%`), `0 any`, `12/12` Edge Gauntlet, and `tsc --strict: 0 errors` simultaneously.
- **Type Alchemist V2 (`src/crew/ts-emit.ts`):** Mines ES5 JSDoc `@param`/`@returns` tags and `typeof` / `Array.isArray` runtime narrowing guards to emit strict TypeScript union types (`0 any`) verified by `tsc --strict`.
- **Compiler Time-Travel Stepper, `#proof=` Permalinks & CI Governance (`src/crew/debt-score.ts`):** Scrub through real AST transformation and rollback stages, copy stateless `#proof=` judge replay links, inspect Legacy Debt Score (`0–100`) + simulated GitHub CI Gate logs, and copy inline `Lazarus Verified` SVG shields.
- **12-Case Adversarial Edge Gauntlet, Famous npm Classics & Tab 2 Graph Node Inspector (`src/crew/edge-gauntlet.ts`, `src/crew/graveyard-classics.ts`, `src/crew/api-contract.ts`):** Test 12 JS edge traps against Naive AI in one click, resurrect iconic npm utilities offline-resiliently, and click any Tab 2 SVG graph node to inspect its diff and `Public API Contract: 0 Breaking Changes`.
- **Kiro DNA Ecosystem Map, Installable Kiro Power & 4 v1 Hooks (`GET /api/kiro-dna`, `scripts/e2e-smoke.mjs`):** Visually maps all **32 `.kiro/specs/`**, 4 Crew personas, 4 hooks, 3 steering docs, `lazarus-sandbox` MCP, `power-lazarus/`, and `lazarus-kiro-crew` live from disk, verified by automated headless browser E2E checks.

