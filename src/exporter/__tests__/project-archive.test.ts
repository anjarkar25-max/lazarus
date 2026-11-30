import { describe, expect, it } from "vitest";
import { CERTIFICATE_JSON_FILE } from "../cert-crypto.js";
import { detectProjectArchive, PROJECT_ARCHIVE_NOTE } from "../project-archive.js";
import { createZip, type ZipEntry } from "../zip.js";

const entry = (name: string, data = "x"): ZipEntry => ({ name, data });
const PROJECT: ZipEntry[] = [entry("MIGRATION_PLAN.md", "# plan"), entry("RESURRECTION_REPORT.html", "<html></html>"), entry("src/a.ts"), entry("src/lib/b.ts"), entry("legacy/a.js"), entry("SPEC.md")];

describe("detectProjectArchive (V27 multi-file project archives)", () => {
  it("recognizes a Tab 2 project archive and lists its source files", () => {
    const info = detectProjectArchive(createZip(PROJECT));
    expect(info).not.toBeNull();
    expect(info?.kind).toBe("project-archive");
    expect(info?.sourceFiles).toEqual(["src/a.ts", "src/lib/b.ts"]);
    expect(info?.hasMigrationPlan).toBe(true);
    expect(info?.hasReport).toBe(true);
    expect(info?.entries).toContain("legacy/a.js");
    expect(info?.note).toBe(PROJECT_ARCHIVE_NOTE);
    expect(info?.note).toContain("Tab 1");
  });

  it("never matches an archive that carries certificate.json, even with every project file present", () => {
    expect(detectProjectArchive(createZip([...PROJECT, entry(CERTIFICATE_JSON_FILE, "{}")]))).toBeNull();
  });

  it("does not match a single-file bundle or an archive missing the plan, the report or the sources", () => {
    expect(detectProjectArchive(createZip([entry("resurrected.ts"), entry("README.md")]))).toBeNull();
    expect(detectProjectArchive(createZip(PROJECT.filter((e) => e.name !== "MIGRATION_PLAN.md")))).toBeNull();
    expect(detectProjectArchive(createZip(PROJECT.filter((e) => e.name !== "RESURRECTION_REPORT.html")))).toBeNull();
    expect(detectProjectArchive(createZip(PROJECT.filter((e) => !e.name.startsWith("src/"))))).toBeNull();
    expect(detectProjectArchive(createZip([entry("MIGRATION_PLAN.md"), entry("RESURRECTION_REPORT.html"), entry("src/readme.txt")]))).toBeNull();
  });

  it("returns null for bytes that are not a zip archive", () => {
    expect(detectProjectArchive(Buffer.from("not a zip"))).toBeNull();
    expect(detectProjectArchive(Buffer.alloc(0))).toBeNull();
  });
});
