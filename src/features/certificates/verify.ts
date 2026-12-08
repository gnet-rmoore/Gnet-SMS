export type CertificateVerifyPayload = {
  v: 1;
  id: string;
  school: string;
  student: string;
  title: string;
  date: string;
  year?: string;
};

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function buildCertificateVerifyPayload(input: {
  certificateId: string;
  schoolName: string;
  studentName: string;
  title: string;
  issueDate: string;
  academicYear?: string | null;
}): CertificateVerifyPayload {
  return {
    v: 1,
    id: String(input.certificateId || "").trim(),
    school: String(input.schoolName || "").trim(),
    student: String(input.studentName || "").trim(),
    title: String(input.title || "").trim(),
    date: String(input.issueDate || "").trim(),
    year: String(input.academicYear || "").trim() || undefined,
  };
}

export function encodeCertificateVerifyPayload(payload: CertificateVerifyPayload): string {
  return base64UrlEncode(JSON.stringify(payload));
}

export function decodeCertificateVerifyPayload(value: string): CertificateVerifyPayload | null {
  if (typeof value !== "string" || !value || value.length > 8192) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(value));
    if (!parsed || parsed.v !== 1 || typeof parsed.id !== "string") return null;
    return {
      v: 1,
      id: String(parsed.id || ""),
      school: String(parsed.school || ""),
      student: String(parsed.student || ""),
      title: String(parsed.title || ""),
      date: String(parsed.date || ""),
      year: parsed.year ? String(parsed.year) : undefined,
    };
  } catch {
    return null;
  }
}

export function buildCertificateVerifyUrl(payload: CertificateVerifyPayload, origin?: string): string {
  const base = (origin || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/+$/, "");
  const code = encodeURIComponent(payload.id || "certificate");
  const d = encodeCertificateVerifyPayload(payload);
  return `${base}/verify/certificate/${code}?d=${encodeURIComponent(d)}`;
}
