import * as fs from "node:fs";
import * as nodePath from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DUEL_RELICS, DuelBodySchema, buildDuelProgram, getRelic, runDuel, type DuelRelicId, type DuelResponse } from "../../crew/edge-duel.js";
import { PooledProbeRunner } from "../../sandbox/pool.js";
import { createWebServer } from "../server.js";
import { SPEC_BADGE, SPEC_COUNT } from "./spec-count.js";

// V32 Interactive Edge-Case Duel: relics, hostile inputs, POST /api/duel and sandbox isolation.
const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const html = fs.readFileSync(nodePath.join(root, "public", "index.html"), "utf8").replace(/\r\n/g, "\n");
const PROTO = '{"__proto__":{"polluted":true}}';

const server = createWebServer();
let baseUrl = "";
const pool = new PooledProbeRunner({});
beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve();
    });
  });
});
afterAll(async () => {
  await pool.close();
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});
const duel = async (relic: DuelRelicId, input: string): Promise<DuelResponse> => {
  const res = await fetch(`${baseUrl}/api/duel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ relic, input }) });
  expect(res.status).toBe(200);
  return (await res.json()) as DuelResponse;
};

describe("relics", () => {
  it("ships three relics, each with original ES5, naive rewrite and Lazarus TypeScript", () => {
    expect(DUEL_RELICS.map((r) => r.id)).toEqual(["left-pad", "crc32-bitwise", "deep-merge-es5"]);
    for (const r of DUEL_RELICS) {
      expect(r.original).toContain("module.exports");
      expect(r.original).not.toMatch(/\b(let|const|=>)\b/);
      expect(r.naive).toContain("module.exports");
      expect(r.lazarusTs).toMatch(/export function \w+\(.*:\s*\w/);
      expect(r.naiveBug.length).toBeGreaterThan(20);
    }
  });
  it("keeps every Lazarus JS twin identical in behaviour to its TypeScript source", async () => {
    for (const r of DUEL_RELICS) {
      const stripped = stripTypeScriptTypes(r.lazarusTs).replace(/^export function /m, "function ");
      const name = /function (\w+)/.exec(stripped)?.[1] ?? "";
      const fromTs = { ...r, lazarusJs: `${stripped}\nmodule.exports = ${name};\n` };
      for (const input of ["-0", "NaN", "-1", "2147483648", PROTO, "0", "123456789", '{"a":null}', "hello"]) {
        const a = await runDuel(pool, { relic: r.id, input });
        const viaTs = buildDuelProgram(fromTs, fromTs.lazarusJs);
        const b = await pool.run({ code: viaTs, context: { duelInput: input }, encoding: "tagged" });
        const twin = await pool.run({ code: buildDuelProgram(r, r.lazarusJs), context: { duelInput: input }, encoding: "tagged" });
        expect(b.output, `${r.id} ${input}`).toEqual(twin.output);
        expect(a.lazarus.pollutedKeys).toEqual([]);
      }
    }
  });
});

describe("hostile inputs through the sandbox", () => {
  it("left-pad: -0 fill is '0' in the original and Lazarus, a space in the naive rewrite", async () => {
    const r = await duel("left-pad", "-0");
    expect(r.original.display).toBe('"000ab"');
    expect(r.lazarus.display).toBe(r.original.display);
    expect(r.lazarus.verdict).toBe("EXACT PARITY");
    expect(r.lazarus.objectIs).toBe(true);
    expect(r.naive.display).toBe('"   ab"');
    expect(r.naive.verdict).toBe("DIVERGED");
    expect(r.lazarusExactParity).toBe(true);
  });
  it("left-pad: -1 and NaN lengths and a 2147483648 fill keep the original's behaviour in Lazarus only", async () => {
    const neg = await duel("left-pad", '["x",-1,"0"]');
    expect(neg.original.display).toBe('"x"');
    expect(neg.lazarus.verdict).toBe("EXACT PARITY");
    const nan = await duel("left-pad", '["x",NaN,"0"]');
    expect(nan.lazarus.display).toBe(nan.original.display);
    const big = await duel("left-pad", "2147483648");
    expect(big.original.display).toBe('"214748364821474836482147483648ab"');
    expect(big.lazarus.verdict).toBe("EXACT PARITY");
    expect(big.naive.verdict).toBe("DIVERGED");
  });
  it("left-pad: an absurd length throws the same RangeError in all three, inside the sandbox", async () => {
    const r = await duel("left-pad", '["a",2147483648,"0"]');
    expect(r.original.ok).toBe(false);
    expect(r.original.display).toContain("RangeError");
    expect(r.lazarus.verdict).toBe("EXACT PARITY");
  });
  it("crc32: the original returns the unsigned checksum, the naive rewrite goes signed, Lazarus matches", async () => {
    const r = await duel("crc32-bitwise", "123456789");
    expect(r.original.display).toBe("3421780262");
    expect(r.lazarus.display).toBe("3421780262");
    expect(r.lazarus.verdict).toBe("EXACT PARITY");
    expect(r.naive.verdict).toBe("DIVERGED");
    expect(r.naive.display).toBe("-877322293");
    for (const input of ["-0", "-1", "2147483648", "NaN"]) {
      const h = await duel("crc32-bitwise", input);
      expect(h.lazarus.verdict, input).toBe("EXACT PARITY");
      if (input !== "-1") expect(h.naive.verdict, input).toBe("DIVERGED");
    }
  });
  it("deep-merge: __proto__ pollutes the original and the naive rewrite, never Lazarus", async () => {
    const r = await duel("deep-merge-es5", PROTO);
    expect(r.original.pollutedKeys).toContain("polluted");
    expect(r.naive.verdict).toBe("POLLUTED");
    expect(r.naive.pollutedKeys).toContain("polluted");
    expect(r.lazarus.pollutedKeys).toEqual([]);
    expect(r.lazarus.verdict).toBe("EXACT PARITY");
    expect(r.lazarus.display).toBe(r.original.display);
    expect(r.lazarusExactParity).toBe(true);
    for (const key of ["constructor", "prototype"]) {
      const c = await duel("deep-merge-es5", `{"${key}":{"polluted":true}}`);
      expect(c.lazarus.pollutedKeys, key).toEqual([]);
    }
  });
  it("deep-merge: a null value makes the naive rewrite throw while Lazarus matches the original", async () => {
    const r = await duel("deep-merge-es5", '{"a":null}');
    expect(r.naive.ok).toBe(false);
    expect(r.naive.verdict).toBe("DIVERGED");
    expect(r.lazarus.verdict).toBe("EXACT PARITY");
  });
});

describe("isolation", () => {
  it("never pollutes the host process or the next run, and unparseable text stays a plain string", async () => {
    await duel("deep-merge-es5", PROTO);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    const after = await duel("deep-merge-es5", '{"x":1}');
    expect(after.original.pollutedKeys).toEqual([]);
    expect(after.naive.pollutedKeys).toEqual([]);
    const text = await duel("crc32-bitwise", "process.exit(1); require('fs')");
    expect(text.original.ok).toBe(true);
    expect(text.lazarus.verdict).toBe("EXACT PARITY");
  });
  it("gives relic code no host access", async () => {
    const probe = await pool.run({ code: 'typeof require + "|" + typeof process.exit + "|" + typeof fetch', context: {}, encoding: "tagged" });
    expect(String(probe.output)).not.toContain("function|function");
    const relic = getRelic("left-pad");
    const out = await pool.run({ code: buildDuelProgram(relic, "module.exports = function () { return typeof globalThis.__lzFiles + typeof process.binding; };"), context: { duelInput: "0" }, encoding: "tagged" });
    expect(JSON.stringify(out.output)).not.toContain("function");
  });
  it("stops a runaway relic at the sandbox time limit and the pool stays usable", async () => {
    const relic = getRelic("left-pad");
    await expect(pool.run({ code: buildDuelProgram(relic, "module.exports = function () { for (;;) {} };"), context: { duelInput: "0" }, encoding: "tagged" })).rejects.toThrow();
    const r = await runDuel(pool, { relic: "left-pad", input: "0" });
    expect(r.lazarus.verdict).toBe("EXACT PARITY");
  }, 15_000);
});

describe("POST /api/duel and the page", () => {
  it("validates the body", async () => {
    const post = (body: string) => fetch(`${baseUrl}/api/duel`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    expect((await post("not json")).status).toBe(400);
    expect((await post(JSON.stringify({ relic: "nope", input: "1" }))).status).toBe(400);
    expect((await post(JSON.stringify({ relic: "left-pad", input: "x".repeat(2001) }))).status).toBe(400);
    expect((await post(JSON.stringify({ relic: "left-pad", input: "1", extra: true }))).status).toBe(400);
    expect(DuelBodySchema.safeParse({ relic: "crc32-bitwise", input: "" }).success).toBe(true);
  });
  it("serves relic code for the card without the sandbox twin", async () => {
    const body = (await (await fetch(`${baseUrl}/api/duel-relics`)).json()) as { relics: Array<Record<string, unknown>> };
    expect(body.relics).toHaveLength(3);
    for (const r of body.relics) {
      expect(Object.keys(r)).toEqual(expect.arrayContaining(["id", "original", "naive", "lazarusTs", "defaultInput"]));
      expect(r["lazarusJs"]).toBeUndefined();
    }
  });
  it("adds the duel card inside Tab 1 without a new tab, and the badge counts the new spec", () => {
    expect(SPEC_COUNT).toBe(44);
    expect(html).toContain(SPEC_BADGE);
    expect(fs.existsSync(nodePath.join(root, ".kiro", "specs", "v32-interactive-edge-duel", "tasks.md"))).toBe(true);
    expect(html.match(/data-studio-tab="/g)).toHaveLength(3);
    const card = html.indexOf('id="edgeDuelCard"');
    expect(card).toBeGreaterThan(html.indexOf('id="pane-single"'));
    expect(card).toBeLessThan(html.indexOf('id="pane-graph"'));
    for (const id of ["duelRelics", "duelChips", "duelInput", "duelRunBtn", "duelOriginal", "duelNaive", "duelLazarus"]) expect((html.match(new RegExp(`id="${id}"`, "g")) ?? []).length, id).toBe(1);
    expect(html).toContain("Run 3-Way Duel");
    for (const chip of ["-0", "NaN", "-1", "2147483648", "__proto__"]) expect(html).toContain(chip);
    const script = html.slice(html.indexOf("/* lz-v32:start */"), html.indexOf("/* lz-v32:end */"));
    expect(script).not.toMatch(/eval\(|new Function|innerHTML|https?:\/\//);
    expect(html.indexOf("/* lz-v32:end */")).toBeLessThan(html.indexOf("/* lz-stale:start */"));
  });
});
