// The Frankenstein Boss Fight specimen (V21): one clean ES5 pricing and ledger function that triggers every single-file Lazarus pillar at once.
//   - `| 0` 32-bit truncation: the speculative `bitor0-trunc` rewrite breaks it on overflow, so the Exorcist forces a real rollback.
//   - an undeclared global accumulator (LAZ008), repaired by `global-leak-fix`.
//   - an unguarded `for..in` metadata copy (LAZ009), repaired by `proto-pollution-guard`.
//   - `var` hoisting (the loop counter `i` is read after its loop), JSDoc tags and `typeof` guards for the Type Alchemist V2.
import type { ParamKind } from "../fuzzer/types.js";

export const FRANKENSTEIN_NAME = "legacyFrankensteinEngine";

export const FRANKENSTEIN_CODE = [
  "// ES5 pricing ledger: hoisted vars, 32-bit truncation, a leaked accumulator, an unguarded metadata copy",
  "/**",
  " * Prices one ledger line and folds a metadata record into the receipt.",
  " * @param {number} qty units sold (negative for a refund)",
  " * @param {number} rate unit price in cents",
  " * @param {string|number} tag customer tag or discount code",
  " * @param {Object} meta extra metadata copied onto the receipt",
  " * @returns {number} the receipt total in cents, truncated to 32 bits",
  " */",
  "function legacyFrankensteinEngine(qty, rate, tag, meta) {",
  "  ledgerTotal = 0;",
  "  var bonus = 0;",
  '  if (typeof tag === "string") {',
  "    try {",
  "      bonus = JSON.parse(tag) | 0;",
  "    } catch (e) {",
  "      bonus = tag.length;",
  "    }",
  '  } else if (typeof tag === "number") {',
  "    bonus = tag > 0 ? 3 : 4;",
  "  } else {",
  "    bonus = 5;",
  "  }",
  "  var copy = {};",
  "  var keys = 0;",
  '  if (typeof meta === "object" && meta !== null) {',
  "    for (var key in meta) {",
  "      copy[key] = meta[key];",
  "      keys = keys + 1;",
  "    }",
  "  }",
  "  var step = 0;",
  "  for (var i = 0; i < 3; i++) {",
  "    step = (qty * rate + bonus * (i + keys)) | 0;",
  "    ledgerTotal = (ledgerTotal + step) | 0;",
  "  }",
  "  var tier;",
  "  switch (step % 3) {",
  "    case 0:",
  "      tier = 1;",
  "      break;",
  "    case 1:",
  "      tier = 2;",
  "      break;",
  "    default:",
  "      tier = 3;",
  "  }",
  "  var total = (ledgerTotal * tier + keys + i) | 0;",
  "  return qty < 0 ? 0 - total : total;",
  "}",
  "",
  "module.exports = legacyFrankensteinEngine;",
].join("\n");

export const FRANKENSTEIN_SCHEMA: Readonly<Record<string, ParamKind>> = { qty: "integer", rate: "integer", tag: "json", meta: "json" };

export const FRANKENSTEIN_LABEL = "Preset 16: Frankenstein Boss Fight (hoisting + 32-bit rollback + LAZ008 + LAZ009 + JSDoc/typeof -> every pillar at once)";
