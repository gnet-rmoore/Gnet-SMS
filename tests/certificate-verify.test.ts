import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  base64UrlDecode,
  buildCertificateVerifyPayload,
  buildCertificateVerifyUrl,
  decodeCertificateVerifyPayload,
  encodeCertificateVerifyPayload,
  type CertificateVerifyPayload,
} from "../src/features/certificates/verify";
import { generateCertificateQrDataUrl } from "../src/features/certificates/qr";

const sample = buildCertificateVerifyPayload({
  certificateId: "  CERT-2026-001  ",
  schoolName: "  Beacon Academy ",
  studentName: "Ada K. Johnson",
  title: "Certificate of Completion",
  issueDate: "June 12, 2026",
  academicYear: "2025 — 2026",
});

assert.equal(sample.id, "CERT-2026-001", "certificate id is trimmed");
assert.equal(sample.school, "Beacon Academy", "school name is trimmed");
assert.equal(sample.v, 1, "payload carries a version");
assert.equal(sample.year, "2025 — 2026", "academic year is carried");
assert(
  buildCertificateVerifyPayload({
    certificateId: "C-1",
    schoolName: "S",
    studentName: "N",
    title: "T",
    issueDate: "D",
    academicYear: null,
  }).year === undefined,
  "empty academic year is omitted"
);

const encoded = encodeCertificateVerifyPayload(sample);
assert.match(encoded, /^[A-Za-z0-9_-]+$/, "payload uses base64url without padding");
assert.deepEqual(decodeCertificateVerifyPayload(encoded), sample, "payload round-trips");

const unicode = buildCertificateVerifyPayload({
  certificateId: "CERT-Ü-01",
  schoolName: "École Sainte-Marie",
  studentName: "José Ñúñez",
  title: "Certificat d’excellence",
  issueDate: "12 juin 2026",
});
assert.deepEqual(
  decodeCertificateVerifyPayload(encodeCertificateVerifyPayload(unicode)),
  unicode,
  "non-ASCII certificate details round-trip"
);

assert.equal(decodeCertificateVerifyPayload("not-base64-json"), null, "garbage decodes to null");
assert.equal(decodeCertificateVerifyPayload(""), null, "empty value decodes to null");
assert.equal(
  decodeCertificateVerifyPayload(Buffer.from(JSON.stringify({ v: 2, id: "x" })).toString("base64url")),
  null,
  "unsupported payload version is rejected"
);
assert.equal(
  decodeCertificateVerifyPayload(Buffer.from(JSON.stringify({ v: 1 })).toString("base64url")),
  null,
  "payload without certificate id is rejected"
);
assert.equal(base64UrlDecode(encoded), JSON.stringify(sample), "base64url decode restores the JSON");

const url = buildCertificateVerifyUrl(sample, "https://app.beacon.example//");
assert.ok(
  url.startsWith("https://app.beacon.example/verify/certificate/CERT-2026-001?d="),
  "verify URL points at the public certificate route"
);
const parsed = new URL(url);
assert.equal(parsed.pathname, "/verify/certificate/CERT-2026-001");
assert.deepEqual(
  decodeCertificateVerifyPayload(parsed.searchParams.get("d") || ""),
  sample,
  "verify URL carries the decodable payload"
);

const slashId = buildCertificateVerifyUrl({ ...sample, id: "CERT/001" }, "https://app.beacon.example");
assert.ok(
  slashId.includes("/verify/certificate/CERT%2F001?"),
  "certificate id is URL-encoded in the path"
);

const templateFiles = [
  "HeritageCert",
  "MeridianCert",
  "NoirCert",
  "AtlasCert",
  "SovereignCert",
  "RegentCert",
  "DecoCert",
  "ImperialCert",
].map((name) => `src/features/certificates/components/${name}.tsx`);
for (const file of templateFiles) {
  const source = readFileSync(file, "utf8");
  assert.ok(source.includes("qrCodeDataUrl={data.qrCodeDataUrl}"), `${file} renders the QR code`);
  assert.ok(source.includes("<Verify url={data.verifyUrl}"), `${file} prints the verify URL`);
}
const primitives = readFileSync("src/features/certificates/components/CertificatePrimitives.tsx", "utf8");
assert.ok(
  primitives.includes('alt="Verification QR code"') && primitives.includes("export function QrSlot"),
  "QR slot renders an accessible QR image"
);
assert.ok(
  primitives.includes("url.split(\"?\")[0]"),
  "verify line prints the readable address, not the QR payload"
);
const assembler = readFileSync("src/features/certificates/assembleCertificate.ts", "utf8");
assert.ok(
  assembler.includes("qrCodeDataUrl") && assembler.includes("verifyUrl"),
  "assembled certificate data carries QR and verify fields"
);
const sampleData = readFileSync("src/features/certificates/sampleData.ts", "utf8");
assert.ok(
  sampleData.includes("verifyUrl: opts?.verifyUrl") && sampleData.includes("qrCodeDataUrl: opts?.qrCodeDataUrl"),
  "sample certificate data accepts a QR and verify URL"
);
const verifyPage = readFileSync("src/pages/PublicCertificateVerify.tsx", "utf8");
assert.ok(
  verifyPage.includes("decodeCertificateVerifyPayload"),
  "public verify page decodes the certificate payload"
);

const blankId = await generateCertificateQrDataUrl({
  certificateId: "   ",
  schoolName: "Beacon Academy",
  studentName: "Ada",
  title: "Certificate",
  issueDate: "June 12, 2026",
});
assert.equal(blankId, null, "QR generation requires a certificate id");

const typed: CertificateVerifyPayload = sample;
assert.equal(typed.v, 1);

console.log("All certificate verification tests passed.");
