/**
 * A-15: storage-key path injection via docType.
 * Run: npx tsx tests/admission-storage-key.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { safeStorageSegment } from "../services/lifecycle/src/lib/storage.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" ADMISSION STORAGE KEY TESTS");
console.log("=========================================\n");

check(safeStorageSegment("BIRTH_CERTIFICATE") === "BIRTH_CERTIFICATE", "a normal doc type is kept");
check(safeStorageSegment("../../etc/passwd") === "etc_passwd", "traversal segments are neutralized");
check(safeStorageSegment("1234ABCD-uuid") === "1234ABCD-uuid", "ids keep their case (prefix checks depend on it)");
check(!safeStorageSegment("a/b\\c.d").includes("/"), "separators never survive");
check(!safeStorageSegment("a/b\\c.d").includes("\\"), "backslashes never survive");
check(safeStorageSegment("") === "OTHER", "empty falls back");
check(safeStorageSegment("..", "OTHER") === "OTHER", "dot-only falls back");
check(safeStorageSegment("x".repeat(200)).length === 48, "segments are bounded");

const storage = read("services/lifecycle/src/lib/storage.ts");
check(
  storage.includes("safeDocType") &&
    storage.includes("safeApplication") &&
    storage.includes("startsWith(`admissions/${safeSchool}/`)"),
  "the key is built from sanitized segments and asserts its prefix"
);

// A-14: the scan always runs and the URL must be the canonical one.
const service = read("services/lifecycle/src/services/admissionService.ts");
const addDocument = service.slice(
  service.indexOf("async addDocument"),
  service.indexOf("async createDocumentUpload")
);
check(
  addDocument.includes("await runVirusScan(storageKey || fileUrl)") &&
    !addDocument.includes('data.scanStatus === "PENDING_SCAN"'),
  "every document is scanned, the client cannot skip it"
);
check(
  addDocument.includes("fileUrl !== admissionFileUrl(storageKey)"),
  "the file URL must be the canonical URL for the stored object"
);
check(
  addDocument.includes('const status = "UPLOADED"'),
  "the document status is server-set"
);

if (failed) {
  console.error(`\n${failed} admission storage assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll admission storage key tests passed.");
