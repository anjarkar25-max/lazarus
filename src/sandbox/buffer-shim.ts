// A minimal, bounded `Buffer` for the sandbox probe only (V22).
//
// Legacy Node.js code calls `new Buffer(...)` (DEP0005) and its resurrection calls `Buffer.alloc` / `Buffer.from`. The vm context has no
// `Buffer`, so the probe would fail with a ReferenceError before parity could be judged. This is ES5 source text that BOOTSTRAP evaluates INSIDE
// the context: it is built from the context's own `Uint8Array`, captures no host object, and never reaches the host `Buffer`, `process` or `fs`.
//
// Supported: `new Buffer(size | string | array)`, `Buffer(...)`, `Buffer.alloc(size)`, `Buffer.from(string[, enc] | array | Uint8Array)`,
// `.length`, byte indexing, `.toString("utf8" | "hex")`. One buffer holds at most BUFFER_SHIM_MAX_BYTES bytes (RangeError above that).
// Every buffer is zero-filled (real `new Buffer(size)` is not, which is the CVE; parity is judged against the same shim on both sides).
export const BUFFER_SHIM_MAX_BYTES = 65536;

export const BUFFER_SHIM_SOURCE = `(function () {
  "use strict";
  var g = globalThis;
  var MAX = ${BUFFER_SHIM_MAX_BYTES};
  var U8 = g.Uint8Array;
  var proto = Object.create(U8.prototype);
  var REPLACEMENT = String.fromCharCode(0xFFFD);
  function make(n) {
    if (typeof n !== "number" || !(n >= 0) || n !== n) throw new RangeError("The value of \\"size\\" is out of range.");
    n = Math.floor(n);
    if (n > MAX) throw new RangeError("The sandbox Buffer holds at most " + MAX + " bytes");
    var b = new U8(n);
    Object.setPrototypeOf(b, proto);
    return b;
  }
  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var d = str.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00); i++; }
      }
      if (c >= 0xD800 && c <= 0xDFFF) c = 0xFFFD;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      if (out.length > MAX) throw new RangeError("The sandbox Buffer holds at most " + MAX + " bytes");
    }
    return out;
  }
  function hexNibble(code) {
    if (code >= 48 && code <= 57) return code - 48;
    if (code >= 97 && code <= 102) return code - 87;
    if (code >= 65 && code <= 70) return code - 55;
    return -1;
  }
  function hexBytes(str) {
    var out = [];
    for (var i = 0; i + 1 < str.length; i += 2) {
      var hi = hexNibble(str.charCodeAt(i));
      var lo = hexNibble(str.charCodeAt(i + 1));
      if (hi < 0 || lo < 0) break;
      out.push(hi * 16 + lo);
      if (out.length > MAX) throw new RangeError("The sandbox Buffer holds at most " + MAX + " bytes");
    }
    return out;
  }
  function fill(bytes) {
    var b = make(bytes.length);
    for (var i = 0; i < bytes.length; i++) b[i] = bytes[i];
    return b;
  }
  function encodingOf(enc) {
    if (enc === undefined || enc === null) return "utf8";
    var e = String(enc).toLowerCase();
    if (e === "utf8" || e === "utf-8") return "utf8";
    if (e === "hex") return "hex";
    throw new TypeError("Unknown encoding: " + enc);
  }
  function from(value, enc) {
    if (typeof value === "string") {
      return fill(encodingOf(enc) === "hex" ? hexBytes(value) : utf8Bytes(value));
    }
    if (value !== null && typeof value === "object" && typeof value.length === "number") {
      var n = value.length;
      if (!(n >= 0) || n > MAX) throw new RangeError("The sandbox Buffer holds at most " + MAX + " bytes");
      var b = make(n);
      for (var i = 0; i < n; i++) b[i] = value[i] & 255;
      return b;
    }
    throw new TypeError("The first argument must be of type string or an instance of Array or Uint8Array");
  }
  function Buffer(arg, enc) {
    if (typeof arg === "number") return make(arg);
    return from(arg, enc);
  }
  Buffer.alloc = function (size) {
    if (typeof size !== "number") throw new TypeError("The \\"size\\" argument must be of type number");
    return make(size);
  };
  Buffer.from = from;
  Object.defineProperty(proto, "toString", {
    value: function toString(enc) {
      var e = encodingOf(enc);
      var out = "";
      var i;
      if (e === "hex") {
        for (i = 0; i < this.length; i++) out += (this[i] < 16 ? "0" : "") + this[i].toString(16);
        return out;
      }
      i = 0;
      while (i < this.length) {
        var c = this[i];
        var need = c < 0x80 ? 0 : c >= 0xC2 && c <= 0xDF ? 1 : c >= 0xE0 && c <= 0xEF ? 2 : c >= 0xF0 && c <= 0xF4 ? 3 : -1;
        var cp = need === 0 ? c : need === 1 ? c & 31 : need === 2 ? c & 15 : c & 7;
        var ok = need >= 0 && i + need < this.length + (need === 0 ? 1 : 0);
        for (var k = 1; ok && k <= need; k++) {
          var cont = this[i + k];
          if (cont === undefined || (cont & 192) !== 128) ok = false;
          else cp = (cp << 6) | (cont & 63);
        }
        if (ok && ((need === 2 && cp < 0x800) || (need === 3 && (cp < 0x10000 || cp > 0x10FFFF)) || (cp >= 0xD800 && cp <= 0xDFFF))) ok = false;
        if (!ok) { out += REPLACEMENT; i++; continue; }
        out += cp > 0xFFFF ? String.fromCharCode(0xD800 + ((cp - 0x10000) >> 10), 0xDC00 + ((cp - 0x10000) & 1023)) : String.fromCharCode(cp);
        i += need + 1;
      }
      return out;
    },
    writable: false, configurable: false, enumerable: false
  });
  Object.defineProperty(proto, "constructor", { value: Buffer, writable: false, configurable: false, enumerable: false });
  Buffer.prototype = proto;
  Object.freeze(proto);
  Object.defineProperty(g, "Buffer", { value: Buffer, writable: true, configurable: true, enumerable: false });
})();`;
