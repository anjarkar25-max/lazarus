import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (...p: string[]): string => fs.readFileSync(nodePath.join(root, ...p), "utf8").replace(/\r\n/g, "\n");
describe("final showcase polish", () => {
  const svg = read("docs", "hero-banner.svg");
  it("hero banner is a 1200x400 svg", () => {
    expect(svg.trimStart().startsWith("<svg")).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg).toMatch(/width="1200" height="400"/);
    for (const t of ["40 Kiro Specs", "Combined Verified Tests", "LAZ001", "LAZ013", "Offline Ed25519", "tsc --strict: 0 errors"]) expect(svg).toContain(t);
  });
  it("hero banner has no external URLs, scripts or images", () => {
    const urls = svg.match(/https?:\/\/[^"'\s)<]+/g) ?? [];
    expect(urls.filter((u) => u !== "http://www.w3.org/2000/svg")).toEqual([]);
    expect(svg).not.toMatch(/<script|<image|<foreignObject|@import|url\(\s*["']?https?:/);
  });
  it("crew card shows 276 tests and the exact combined total", () => {
    const html = read("public", "index.html");
    const card = html.slice(html.indexOf('<section id="kiroCrewCard"'), html.indexOf("</section>", html.indexOf('<section id="kiroCrewCard"')));
    const badge = /id="badgeTests">(\d+) Verified Tests</.exec(html);
    expect(card).toContain("<li>276 tests</li>");
    expect(badge).not.toBeNull();
    const combined = (Number(badge?.[1]) + 276).toLocaleString("en-US");
    expect(card).toContain(`<li>${combined}+ combined verified tests</li>`);
    expect(svg).toContain(`${combined}+ Combined Verified Tests`);
  });
  it("README embeds the banner and the judge guide", () => {
    const readme = read("README.md");
    expect(readme.startsWith('<p align="center"><img src="docs/hero-banner.svg"')).toBe(true);
    expect(readme).toContain("## 30-Second Judge Verification Guide");
  });
});