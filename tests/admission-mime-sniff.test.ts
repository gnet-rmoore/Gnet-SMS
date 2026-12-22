/**
 * Admission uploads must be validated by their bytes, not the client's
 * declared MIME type. Run: npx tsx tests/admission-mime-sniff.test.ts
 */
import { sniffDocumentMime } from "../services/lifecycle/src/lib/storage.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=== admission-mime-sniff ===");

assert(sniffDocumentMime(Buffer.from("%PDF-1.7\n")) === "application/pdf", "PDF signature");
assert(
  sniffDocumentMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])) === "image/jpeg",
  "JPEG signature"
);
assert(
  sniffDocumentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ===
    "image/png",
  "PNG signature"
);
assert(sniffDocumentMime(Buffer.from("GIF89a...")) === "image/gif", "GIF signature");
assert(
  sniffDocumentMime(Buffer.from("RIFF0000WEBP....")) === "image/webp",
  "WebP signature"
);
assert(sniffDocumentMime(Buffer.from("<html><script>")) === null, "HTML is not a document");
assert(sniffDocumentMime(Buffer.from("MZ\u0000executable")) === null, "executables are rejected");
assert(sniffDocumentMime(Buffer.alloc(0)) === null, "empty content is rejected");

if (failed) {
  console.error(`${failed} mime sniff assertion(s) failed`);
  process.exit(1);
}
console.log("All mime sniff tests passed");
