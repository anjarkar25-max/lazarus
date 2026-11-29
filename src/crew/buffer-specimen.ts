// The legacyBufferPacket specimen (V22): an ES5 binary packet encoder and checksum helper from the Node.js 0.10 era.
//   - `new Buffer(text, "utf8")` (data) and `new Buffer(n)` (size, uninitialized memory in real Node.js): DEP0005, repaired by `buffer-ctor-fix`
//     into `Buffer.from(...)` and `Buffer.alloc(...)`, reported by the `LAZ011` audit rule.
//   - bitwise operations: a rolling 32-bit checksum with `| 0`, `<<`, `>>`, `>>>` and `& 0xff`.
import type { ParamKind } from "../fuzzer/types.js";

export const BUFFER_PACKET_NAME = "legacyBufferPacket";

export const BUFFER_PACKET_CODE = [
  "// ES5 binary packet encoder (Node.js 0.10 era): [type][length hi][length lo][payload...][checksum]",
  "/**",
  " * Encodes one message as a hex packet followed by its 32-bit checksum.",
  " * @param {number} type message type (only the low byte is sent)",
  " * @param {string} text payload, sent as UTF-8",
  " * @param {number} seed checksum seed",
  " * @returns {string} the packet as hex, a colon and the unsigned 32-bit checksum",
  " */",
  "function legacyBufferPacket(type, text, seed) {",
  "  var payload = new Buffer(text, \"utf8\");",
  "  var packet = new Buffer(payload.length + 4);",
  "  var sum = seed | 0;",
  "  packet[0] = type & 0xff;",
  "  packet[1] = (payload.length >> 8) & 0xff;",
  "  packet[2] = payload.length & 0xff;",
  "  for (var i = 0; i < payload.length; i++) {",
  "    packet[3 + i] = payload[i];",
  "    sum = ((sum << 5) - sum + payload[i]) | 0;",
  "  }",
  "  packet[packet.length - 1] = (sum + text.length) & 0xff;",
  "  return packet.toString(\"hex\") + \":\" + (sum >>> 0);",
  "}",
  "",
  "module.exports = legacyBufferPacket;",
].join("\n");

export const BUFFER_PACKET_SCHEMA: Readonly<Record<string, ParamKind>> = { type: "integer", text: "string", seed: "integer" };

/** The Tab 1 selector label (public/index.html ships exactly this text). */
export const BUFFER_PACKET_LABEL = "Preset 17: Buffer CVE Exorcist (new Buffer() DEP0005 -> Buffer.alloc / Buffer.from + 32-bit checksum, LAZ011)";
