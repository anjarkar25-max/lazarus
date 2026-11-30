// Recognizes the multi-file project archive that Tab 2 exports (POST /api/export-graph-zip), so Verify Bundle can describe it calmly instead of reporting a
// missing certificate.json as tampering. Signed single-file bundles are never matched here: any archive that contains certificate.json returns null.
import { readZip, type ReadZipLimits } from "./zip.js";
import { CERTIFICATE_JSON_FILE } from "./cert-crypto.js";
import { MIGRATION_PLAN_FILE } from "./migration-plan.js";
import { REPORT_FILE } from "./html-report.js";

/** What `/api/verify-bundle` answers for a Lazarus multi-file project archive. It deliberately has no `valid` field: nothing was signature-checked. */
export interface ProjectArchiveInfo {
  readonly kind: "project-archive";
  readonly entries: string[];
  readonly sourceFiles: string[];
  readonly hasMigrationPlan: boolean;
  readonly hasReport: boolean;
  readonly note: string;
}

/** Reading only lists names, so the entry-count cap is wider than the signed-bundle cap; the byte caps are the same. */
export const PROJECT_ARCHIVE_LIMITS: ReadZipLimits = { maxEntryBytes: 2 * 1024 * 1024, maxTotalBytes: 8 * 1024 * 1024, maxEntries: 256 };

const SOURCE_FILE = /^src\/.+\.(?:ts|mts|cts)$/;

export const PROJECT_ARCHIVE_NOTE =
  "This is a Tab 2 multi-file project archive. It carries no single-file Ed25519 certificate. Ed25519 signatures are verified on Tab 1 bundles (certificate.json + resurrected.ts).";

/** The project description when `zip` is a readable Lazarus multi-file project archive, otherwise `null` (the caller then runs the strict signed-bundle check). */
export function detectProjectArchive(zip: Buffer, limits: ReadZipLimits = PROJECT_ARCHIVE_LIMITS): ProjectArchiveInfo | null {
  let names: string[];
  try {
    names = readZip(zip, limits).map((e) => e.name);
  } catch {
    return null;
  }
  if (names.includes(CERTIFICATE_JSON_FILE)) return null;
  const hasMigrationPlan = names.includes(MIGRATION_PLAN_FILE);
  const hasReport = names.includes(REPORT_FILE);
  const sourceFiles = names.filter((n) => SOURCE_FILE.test(n)).sort();
  if (!hasMigrationPlan || !hasReport || sourceFiles.length === 0) return null;
  return { kind: "project-archive", entries: [...names].sort(), sourceFiles, hasMigrationPlan, hasReport, note: PROJECT_ARCHIVE_NOTE };
}
