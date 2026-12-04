# Design: V33 PR Proof Shield
## Modules
- `src/web/pr-proof-shield.ts` (backend helper, pure): `encodePermalink`, `decodePermalink` (returns a discriminated result, never throws), `buildPrMarkdown`, `badgeUrl`, `fingerprintOf`. Types are explicit; the decoded value is validated with zod (`CertificatePayloadSchema` reused from `src/exporter/cert-crypto.ts`).
- `public/index.html`: a browser twin of the pure functions between `/* lz-v33-core:start */` and `/* lz-v33-core:end */` (the same pattern as the scorecard SVG twin), and a wiring script `/* lz-v33:start */`. A test evaluates the core block and compares it with the TS helper.
## UI
- `#prShieldCard` sits in `#scorecardModal` after the action row. Buttons `#prShieldMdBtn`, `#prShieldLinkBtn`, a read-only preview `#prShieldPreview`, status `#prShieldStatus`.
- The card is filled from the `lazarus:result` event (`certificate.signature`, parity, branch coverage, typecheck) and is hidden when the run is unsigned.
## Attestation and verification
- Token: base64url(UTF-8 JSON). Limit 8192 chars. Fields validated: `v`, `payload` (same keys, hex, length rules as `lzPayloadOk`), `signatureB64` (base64, at most 200 chars), `publicKeyPem` (PEM, at most 600 chars).
- `window.LazarusWebCrypto.verifyAttestation(subtle, sig)` is added next to `offlineVerify`: it reuses the same PEM, key, canonical-payload and Ed25519 steps without the code digest.
- Hydration runs on DOMContentLoaded: parse `location.search`, open the Verify drawer through `LazarusDrawers.opening("verify")`, render the verdict into `#verifyResult` with `textContent`.
## Errors
- Every failure path returns `{ ok: false, reason }`; hydration prints the reason and stops. WebCrypto without Ed25519 reports that clearly.
