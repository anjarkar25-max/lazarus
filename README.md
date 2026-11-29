# Lazarus — Autonomous Legacy & Dead-Dependency Resurrection Engine

> **Kiroween Hackathon 2026 (Frankenstein Category)** | **Live Studio:** [lazarus-yf0a.onrender.com](https://lazarus-yf0a.onrender.com) | **Companion Kiro Crew App:** [lazarus-kiro-crew](https://github.com/anjarkar25-max/lazarus-kiro-crew) | **MIT License**
>
> **1,738 verified tests** (`1,961` combined with `lazarus-kiro-crew`'s 223 tests) · **362-Check Live Headless Browser E2E Suite (`0` errors)** · **34 `.kiro/specs/` suites** · **Installable Kiro Power (`power-lazarus/`)** · **4 `.kiro/hooks/`** · **4-Agent Kiro Crew** · **Custom `lazarus-sandbox` MCP Server** · **Multi-Target Output (`.ts` / `.mjs` / `.cts`)** · **Live AST Branch-Coverage Proof** · **Offline WebCrypto Ed25519** · **SARIF 2.1.0 (`LAZ001`–`LAZ012`)** · **`tsc --strict: 0 errors`**

Lazarus ingests unmaintained legacy ES5/CommonJS JavaScript—single files, **Node.js `new Buffer()` CVEs & `eval()` hazards**, **prototype-pollution & undeclared global leaks**, **ES5 prototype inheritance / `arguments` / `.apply()`**, **Node.js error-first `(err, res)` callbacks**, **Promise `.then().catch()` chains**, **multi-file & circular `require()` dependency graphs** (drag-and-drop upload or live **GitHub Folder URL**), zero-config pastes, **Famous npm Graveyard Classics** (`left-pad`, `is-number`, `ms`, `decamelize`, `pad-left`), or local directories via **CLI**—and autonomously resurrects them into strict ES2022/TypeScript (or zero-build Typed JSDoc `.mjs` / CJS-compat `.cts`) backed by **mathematical, structural, and cryptographic proof**:

1. **Exact `Object.is` Differential Fuzzing, Live AST Branch Coverage & Reproducible Seeds** (`fast-check` with deterministic seed replay, Acorn branch-coverage instrumentation + gutter heatmap, live shrinking waterfall, and a **12-Case Adversarial Edge Gauntlet** comparing Legacy vs. Naive AI vs. Lazarus)
2. **Purity, Prototype-Pollution & `new Buffer()` CVE Exorcism** (undeclared global leak repair `global-leak-fix`, `proto-pollution-guard` verified live against `{"__proto__":{"polluted":true}}`, `buffer-ctor-fix` lifting `new Buffer()` to `Buffer.alloc()` / `Buffer.from()`, and `eval()`/`new Function()` detection `LAZ012`)
3. **Type Alchemist V2 & Multi-Target Output Switcher** (JSDoc `@param`/`@returns` + `typeof`/`Array.isArray` strict TypeScript inference with `0 any` & `tsc --strict: 0 errors`, plus live switching between **Strict TS `.ts`**, zero-build **Typed JSDoc ES2022 `.mjs`** verified by `tsc --checkJs` + Acorn AST equivalence, and **CJS-Compat `.cts`**)
4. **Zero-Trust Offline WebCrypto Ed25519, `#proof=` Permalinks & Live Benchmark Arena** (client-side `crypto.subtle` verification covering `proofSeed` & `branchCoverage`, live `Simulate 1-Byte Tamper`, Drop-a-`.zip` Verifier, stateless `#proof=` replay links, and one-click abortable 6-class Live Benchmark Arena with JSON/CSV export)
5. **Migration Wave Planner, 5-Step Flagship Tour & Production CI Gate** (SCC-aware Tab 2 rollout waves + `MIGRATION_PLAN.md`, interactive multi-stage Time-Travel rollback stepper, Legacy Debt Score `0–100`, `--fail-on <high|medium>` CLI exit gate, copyable `lazarus-gate.yml` GitHub Actions SARIF workflow, and verified SVG shield)

## System Architecture

```mermaid
flowchart TD
    A["Legacy ES5 / CommonJS / Callbacks / Promises / Global Leaks / Proto-Pollution / new Buffer() / Cycles<br/>Frankenstein Boss, Buffer Packet, Famous npm Classics, Multi-File Upload, GitHub Folder, CLI, Kiro Power, or Kiro Crew"] --> B["Archaeologist Agent<br/>Acorn AST Scanner + Tarjan/DFS Cycles + Leak/CVE Detector + Idle-Managed Virtual-FS Sandbox MCP"]
    B --> C["Architect Agent<br/>Formal Kiro SPEC, Graph Topology, Migration Waves, Public API Contract & Invariants"]
    C --> D["Necromancer Agent + Type Alchemist V2<br/>Acorn + Astring AST Modernizer + JSDoc/typeof Strict Type Inference<br/>(Inheritance -> Class, arguments/.apply -> Rest/Spread, Leak/Proto/Buffer Fixes, async/await, Circular CJS -> ESM Live Bindings)"]
    D --> E["Exorcist Agent<br/>Seeded Exact Object.is fast-check Fuzzer + AST Branch-Coverage Heatmap + 12-Case Edge Gauntlet + Purity Auditor"]
    E -- "Counterexample Found<br/>Rule Blame + Speculative Rollback" --> D
    E -- "100% Exact Parity, Branches & Security Proven" --> F["Mutation Auditor + Naive AI Trap + Perf Parity + Public API Contract Guard + Multi-Target tsc --strict / --checkJs<br/>Time-Travel Stepper + Benchmark Arena + Offline WebCrypto Ed25519 + Zero Compiler Errors"]
    F --> G["PR Preview + Offline RESURRECTION_REPORT.html + MIGRATION_PLAN.md + #proof= Permalink + SARIF 2.1.0 (LAZ001-LAZ012) + lazarus-gate.yml + .zip Archive<br/>Typed .ts / .mjs / .cts, tsconfig.json, git-apply Patch, Seeded Vitest Suite & SVG Shield"]
```

## Quick Start

```bash
npm install
npm test                                                                                   # 1,738 verified unit & integration tests
npm run test:e2e                                                                           # 362-check live headless browser E2E suite (0 errors)
npm start                                                                                  # Build worker & launch Lazarus Studio on http://localhost:3000
npm run mcp                                                                                # Start stdio MCP server (lazarus-sandbox)
npm run audit -- ./examples/legacy-circular-ledger                                         # Scan a legacy repo for bitwise, callback, prototype, leak & CVE risks
npm run audit -- ./examples/legacy-circular-ledger --sarif --out out.sarif --fail-on high  # Export GitHub Code Scanning SARIF 2.1.0 & fail CI on high risks
npm run verify -- ./out/resurrection-bundle.zip                                            # Verify an Ed25519 signed Resurrection Certificate bundle
npm run benchmark                                                                          # Run live parity & tsc --strict benchmark across all presets
npm run resurrect -- ./examples/legacy-quantize.cjs --out ./out                            # Resurrect a single file via CLI
npm run resurrect -- ./examples/legacy-circular-ledger --out ./out-project                 # Resurrect a circular multi-file CJS graph via CLI
```

## Install Across the Kiro Ecosystem

- **Kiro Power (`power-lazarus/`):** In **Kiro IDE** → **Powers** → **Add Custom Power** → import `power-lazarus/` (or GitHub URL `https://github.com/anjarkar25-max/lazarus/tree/main/power-lazarus`). Mentioning `legacy`, `commonjs`, `es5`, `resurrect`, or `mutation-audit` loads Lazarus's skills (`--sarif` audits + resurrection) and `lazarus-sandbox` MCP server on demand.
- **Companion Kiro Crew App (`anjarkar25-max/lazarus-kiro-crew`):** Install via `kirocrew app install https://github.com/anjarkar25-max/lazarus-kiro-crew.git --ref main` for 3 autonomous Crew agents, 2 skills, a weekday legacy audit cron, `Cmd+K` commands, an executable **fail-closed `PreToolUse` guardrail hook** (`hooks/pretooluse-lazarus-gate.mjs` returning `exit 0` / `exit 2` for `LAZ008`/`LAZ009`/`LAZ011`/`LAZ012`), **inspectable & editable Cross-Session Crew Memory**, and an `@kirocrew/app-sdk` Mission Control dashboard with 9 built-in specimens, 3-agent timeline, Policy Gate, hash-chained Signed Audit Ledger, live `Test PreToolUse Hook`, Branch Coverage + Type Alchemist badges, Ed25519 1-byte tamper check, and inline SARIF 2.1.0 audit (**223 passing tests** + local `npm run preview` harness).

## Real-World Legacy Parity Benchmark

| Specimen | Legacy Pattern | Subtle Edge Case Caught / Verified | Verified Outcome |
| :--- | :--- | :--- | :--- |
| `legacyFrankensteinEngine` | All-in-one boss (`\| 0` + `LAZ008` + `LAZ009` + JSDoc/`typeof`) | Bitwise rollback + global leak + `__proto__` exploit + `20/20` branches | `100%` Branches + `0 any` + `12/12` Gauntlet |
| `legacyBufferPacket` | Deprecated `new Buffer(...)` DEP0005 + bitwise header checksum | Uninitialized memory CVE (`LAZ011`) + byte-for-byte parity | `Buffer.alloc`/`Buffer.from` + `tsc --strict` |
| `legacy-int-halve` | `var half = (n / 2) \| 0` | Naive refactor fails on `-0` (`Object.is(-0, +0)`) & negative odds (`-3`) | Self-healed + Time-Travel + `tsc --strict` |
| `stringHash32` | ES5 hash loop with `\| 0` | 32-bit signed overflow (`338917376` vs Naive `7.22e+59`) | `12/12` Gauntlet + Shrink Trace + Mutant Autopsy |
| `legacyLeakyMutator` | Undeclared global leak + input mutation | Naive strict-mode refactor throws `ReferenceError` | `global-leak-fix` + Purity Parity (`LAZ008`) |
| `legacyUnsafeMerge` | ES5 `for..in` object copy loop | Vulnerable to `{"__proto__":{"polluted":true}}` | `proto-pollution-guard` + Exploit Blocked (`LAZ009`) |
| `legacySubclassMeter` | `Object.create` inheritance + `arguments`/`.apply()` | Prototype chain, `super()`, rest/spread lifting | ES2022 `class extends` + `tsc --strict` |
| `legacyReadConfigCb` | Node `(input, cb)` error-first callback | Both resolve values (`Object.is`) and error-path rejections | Lifted to `async/await` + `tsc --strict` |
| `legacyPromiseChain` | Legacy `.then().catch()` chain | Resolved values & error recovery parity | Lifted to `async/await` + `try/catch` |
| `legacy-circular-ledger` | 3-file circular `require()` cycle (`tax.cjs ↔ discount.cjs`) | Mutual cycles + Migration Waves + Graph Node Inspector + Public API Contract | `0 Breaking Changes` + `MIGRATION_PLAN.md` |
| `left-pad` / `is-number` / `ms` / `decamelize` / `pad-left` | Famous npm Graveyard Classics (offline-resilient + CDN) | Coercion, regex, numeric & padding edge cases | 1-click resurrection + Signed Certificate |

## Lazarus Studio V23 (34-Spec Finale) Highlights

- **Multi-Target Output Switcher (`src/crew/ts-emit.ts`, `POST /api/emit-target`):** Switch live between **Strict TS `.ts`**, zero-build **Typed JSDoc ES2022 `.mjs`** (verified via `tsc --checkJs` + Acorn AST equivalence), and **CJS-Compat `.cts`**—removing adoption friction for legacy Node repos without a TS build step.
- **Production CI Gate (`--fail-on <high|medium>`, `lazarus-gate.yml`):** Enforce SARIF 2.1.0 security checks (`LAZ001`–`LAZ012`) directly in GitHub Actions with one-click copyable workflow YAML inside the SARIF / CI Gate drawer.
- **5-Step Flagship Tour & 1366px Product Polish:** One-click guided run through `legacyFrankensteinEngine` → Time-Travel Rollback → `100%` Branch Coverage → `12/12` Edge Gauntlet → Offline WebCrypto Ed25519, paired with clean single-row laptop navigation, idle-reclaimed sandbox worker pools, disconnect cancellation, and prebuilt JS workers for rock-solid cloud hosting.
- **Tab 2 Migration Wave Planner, Node `new Buffer()` CVE Exorcist & Live Benchmark Arena:** Safe wave-by-wave PR plans (`MIGRATION_PLAN.md`), `LAZ011`–`LAZ012` CVE/eval detection, and an abortable 6-class live benchmark suite with CSV/JSON export.
- **Kiro DNA Ecosystem Map, Installable Kiro Power & 4 v1 Hooks (`GET /api/kiro-dna`, `scripts/e2e-smoke.mjs`):** Visually maps all **34 `.kiro/specs/`**, 4 Crew personas, 4 hooks, 3 steering docs, `lazarus-sandbox` MCP, `power-lazarus/`, and `lazarus-kiro-crew` live from disk, verified by 362 automated headless browser E2E checks.

