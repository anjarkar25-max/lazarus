// The number of Kiro specs, read from .kiro/specs so a new spec never breaks the 20+ places that assert the header badge.
import * as fs from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export const SPEC_COUNT: number = fs.readdirSync(nodePath.join(root, ".kiro", "specs"), { withFileTypes: true }).filter((d) => d.isDirectory()).length;
/** The exact header badge markup of public/index.html. */
export const SPEC_BADGE = `<span class="proof-badge" id="badgeSpecs">${SPEC_COUNT} Kiro Specs</span>`;
