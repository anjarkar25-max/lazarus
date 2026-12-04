# Requirements: V33 Shareable Proof Permalink and GitHub PR Shield
The 43rd spec. A `#prShieldCard` inside the Executive Scorecard modal turns a signed resurrection into a ready-to-paste GitHub PR block and a
shareable permalink. Opening the permalink lands on the Verify Bundle drawer (the Zero-Trust Offline Verifier) with the Ed25519 verdict already shown.
Constraints:
- Zero new top-level tabs. No existing DOM id, selector or test assertion is removed. `README.md` and `docs/hero-banner.svg` are left for the final pass.
- No new npm dependency, no `eval` or `new Function` in page script, no `any`, no `@ts-ignore`. Page text goes in through `textContent` only.
- The permalink carries data only. It is validated at runtime (size, shape, field rules) before anything is shown or verified.
- Spec count and header badge go from 42 to 43.
## R1. PR Verification Block
- Available after a successful, signed resurrection. Contains a Shields-style badge image `![Lazarus Verified: 100% Object.is Parity](https://img.shields.io/badge/...)`,
  a summary table (Parity Score, Strict TS Errors, Branches Covered, Ed25519 key fingerprint, Signature hash prefix) and the permalink.
- Every value comes from the run. A value that was not measured is shown as `n/a`, never invented. The 100/100 wording is only used for an exact Object.is parity run.
## R2. Permalink
- `https://lazarus-yf0a.onrender.com/?verify=<base64url>` where the payload is UTF-8 JSON `{ v: 1, payload, signatureB64, publicKeyPem }` (the signed attestation).
- Decoding enforces a 8192 character limit, the base64url alphabet, JSON parse, `v === 1`, the exact certificate payload rules and size bounds on the signature and key.
## R3. Buttons
- `Copy GitHub PR Markdown` and `Copy Verification Permalink`. Each shows `Copied!` for 1.6 s, `Copy failed` when the clipboard is unavailable.
## R4. Hydration on load
- With `?verify=` present the page decodes it, opens the Verify drawer, and shows the live WebCrypto Ed25519 verdict. A malformed or oversized value shows an error in the drawer and never throws.
- The attestation holds hashes, not code, so the check covers the signature over the signed payload; the verdict states that the code digest is the signed claim.
## R5. Verification
- `src/web/__tests__/v33-pr-proof-shield.test.ts`: Markdown, base64url round trip, malformed links, UI wiring, parity of the page twin with the TS helper. `npx vitest --run` and `npx tsc --noEmit` pass.
