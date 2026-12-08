import React from "react";
import {
  CertificateView,
  getCertificateTemplateDef,
  resolveCertificateTemplateKey,
  sampleCertificateData,
} from "../../certificates";
import { generateCertificateQrDataUrl } from "../../certificates/qr";
import type { TemplatePreviewOptions } from "./TemplatePreviewRenderer";

export function CertificateTemplatePreview({
  templateId,
  schoolName,
  address,
  opts,
}: {
  templateId: string;
  schoolName: string;
  address?: string | null;
  opts?: TemplatePreviewOptions;
}) {
  const key = resolveCertificateTemplateKey(templateId);
  const def = getCertificateTemplateDef(key);
  const [qr, setQr] = React.useState<{ verifyUrl: string; qrCodeDataUrl: string } | null>(null);
  const base = React.useMemo(
    () =>
      sampleCertificateData(schoolName || "School", {
        ...opts?.certificateDefaults,
        address: address || null,
        logoUrl: opts?.logoUrl ?? null,
      }),
    [schoolName, address, opts?.certificateDefaults, opts?.logoUrl]
  );

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!base.certificateId) {
        setQr(null);
        return;
      }
      try {
        const out = await generateCertificateQrDataUrl({
          certificateId: base.certificateId,
          schoolName: base.school.name,
          studentName: base.studentName,
          title: base.title,
          issueDate: base.issueDate,
          academicYear: base.academicYear,
        });
        if (!cancelled) setQr(out);
      } catch {
        if (!cancelled) setQr(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base.certificateId, base.school.name, base.studentName, base.title, base.issueDate, base.academicYear]);

  return (
    <div className="bg-slate-300/70 p-4 rounded-2xl inline-flex flex-col items-center min-w-min mx-auto">
      <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3 self-start">
        A4 landscape • 297 × 210 mm • {def.name}
      </div>
      <CertificateView
        templateId={key}
        data={{
          ...base,
          verifyUrl: qr?.verifyUrl ?? base.verifyUrl ?? null,
          qrCodeDataUrl: qr?.qrCodeDataUrl ?? base.qrCodeDataUrl ?? null,
        }}
        compact
      />
    </div>
  );
}
