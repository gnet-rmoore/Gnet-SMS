import { buildCertificateVerifyPayload, buildCertificateVerifyUrl } from "./verify";

export async function generateCertificateQrDataUrl(input: {
  certificateId: string;
  schoolName: string;
  studentName: string;
  title: string;
  issueDate: string;
  academicYear?: string | null;
}): Promise<{ verifyUrl: string; qrCodeDataUrl: string } | null> {
  const certificateId = String(input.certificateId || "").trim();
  if (!certificateId) return null;
  const payload = buildCertificateVerifyPayload({
    certificateId,
    schoolName: input.schoolName,
    studentName: input.studentName,
    title: input.title,
    issueDate: input.issueDate,
    academicYear: input.academicYear,
  });
  const verifyUrl = buildCertificateVerifyUrl(payload);
  const QRCode = (await import("qrcode")).default;
  const qrCodeDataUrl = await QRCode.toDataURL(verifyUrl, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 180,
    color: { dark: "#111827", light: "#ffffff" },
  });
  return { verifyUrl, qrCodeDataUrl };
}
