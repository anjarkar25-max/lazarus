// The legacyRedosValidator specimen (V24): an ES5 token and tag validator from a CMS plugin.
//   - `/^([a-z0-9]+)+$/i`: a nested quantifier, the textbook catastrophic backtracking regex. On a failing token of about 30 characters it
//     needs billions of steps (ReDoS, CWE-1333, `LAZ013`). `redos-regex-fix` rewrites it to the linear `/^([a-z0-9]+)$/i`.
//   - `var` hoisting (`i`, `tag`), `String.prototype.trim` and a 32-character length guard (the VARCHAR(32) of the old database column).
//     The guard also keeps a fuzz run bounded: fast-check strings are at most 64 characters, so the legacy regex never sees more than 32.
import type { ParamKind } from "../fuzzer/types.js";
export const REDOS_VALIDATOR_NAME = "legacyRedosValidator";
export const REDOS_VALIDATOR_CODE = [
  "// ES5 token and tag validator (CMS plugin era): slug tokens and comma-separated tags, checked with the house regex",
  "/**",
  " * Checks a token and a comma-separated tag list against the house slug format.",
  " * @param {string} token slug such as \"release2024\" (letters and digits, at most 32 characters)",
  " * @param {string} tags comma-separated tags such as \"alpha, beta\"",
  " * @returns {string} \"valid\" or \"invalid\" for the token, the number of valid tags, and those tags lower-cased and joined by a pipe",
  " */",
  "function legacyRedosValidator(token, tags) {",
  "  var TOKEN_RE = /^([a-z0-9]+)+$/i;",
  "  var label = \"invalid\";",
  "  var kept = [];",
  "  var parts = String(tags).split(\",\");",
  "  for (var i = 0; i < parts.length; i++) {",
  "    var tag = parts[i].trim();",
  "    if (tag.length > 0 && tag.length <= 32 && TOKEN_RE.test(tag)) {",
  "      kept.push(tag.toLowerCase());",
  "    }",
  "  }",
  "  if (token.length <= 32 && TOKEN_RE.test(token)) {",
  "    label = \"valid\";",
  "  }",
  "  return label + \":\" + kept.length + \":\" + kept.join(\"|\");",
  "}",
  "",
  "module.exports = legacyRedosValidator;",
].join("\n");
export const REDOS_VALIDATOR_SCHEMA: Readonly<Record<string, ParamKind>> = { token: "string", tags: "string" };
/** The Tab 1 selector label (public/index.html ships exactly this text). */
export const REDOS_VALIDATOR_LABEL = "Preset 18: ReDoS CVE Exorcist (nested-quantifier regex -> redos-regex-fix + Live Latency Cliff Proof, LAZ013)";
