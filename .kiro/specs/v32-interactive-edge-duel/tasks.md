# Tasks: V32 Interactive Edge-Case Duel
- [x] 1. Spec: requirements, design and tasks for `v32-interactive-edge-duel` (the 42nd spec).
- [x] 2. `src/crew/edge-duel.ts`: three relics (original, naive, Lazarus TS and JS twin), schema, sandbox program builder, `runDuel`.
- [x] 3. `POST /api/duel` in `src/web/server.ts` with a dedicated lazily created pool.
- [x] 4. `public/index.html`: V32 CSS section, `#edgeDuelCard` (selector, chips, custom input, 3-column verdict), `lz-v32` script, badge 42.
- [x] 5. Tests: `v32-interactive-duel.test.ts`; update pinned spec-count assertions to 42.
- [x] 6. Verify: `npx vitest --run` and `npx tsc --noEmit`.
