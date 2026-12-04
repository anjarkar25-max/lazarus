# Requirements: Judge Landing and Resilience

## Introduction
A first-time judge opens the Studio against a cold Render free-tier instance. The UI must stay calm while the sandbox wakes, and the product must be understandable in 3 seconds.

## Requirements

### R1: Health endpoint
**User Story:** As an operator, I want a zero-DB liveness probe so warmup pings are cheap.
1. WHEN `GET /health` is requested THEN the server SHALL return `200` with JSON `{ status: "ok", uptime, engine: "lazarus" }` (`uptime` in seconds) and `Access-Control-Allow-Origin: *`.
2. The route SHALL NOT touch the sandbox, filesystem or database. The legacy `service` field SHALL remain.

### R2: Resilient fetch
**User Story:** As a judge, I want cold starts to look like a short wait, not a failure.
1. All frontend `/api/*` calls (Resurrection, Flagship Tour, Benchmark Arena, Stitch Graph, Red-Team Sandbox, exports) SHALL go through `resilientFetch()`.
2. WHEN an attempt fails with a network error, HTTP 502/503/504, or a 45 s timeout THEN it SHALL retry up to 3 times with delays of 3 s, 6 s, 10 s.
3. WHEN the first byte takes longer than 3.5 s, or a retry starts, THEN a dark-glass banner SHALL read `Waking up isolated execution sandbox on Render... (Attempt X/3)` with an animated cyan pulse bar.
4. The raw error SHALL only surface after all retries fail. A caller-initiated abort SHALL NOT be retried.
5. WHEN the app mounts THEN a silent `GET /health` ping SHALL fire without blocking or showing errors.

### R3: 3-Step Operating Flow ribbon
1. A collapsible ribbon above the workspace SHALL show `1. Pick or Paste Legacy JS` ? `2. Prove & Self-Heal (Object.is)` ? `3. Ship PR / Handoff to Kiro Crew`.
2. The active step SHALL follow the user: editing/selecting code ? 1, running resurrection ? 2, exporting or opening the Kiro Crew handoff ? 3.
3. Existing tabs, buttons, element IDs and E2E selectors SHALL remain unchanged and follow `ui-aesthetics.md`.

### R4: Verification
Vitest tests SHALL cover 503?200 recovery, timeout retry, exhaustion, and `GET /health`. The full suite and `tsc --noEmit` SHALL pass.
