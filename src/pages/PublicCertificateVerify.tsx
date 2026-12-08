import React from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import { LanguageSelect } from "../i18n/LanguageSelect";
import { getStoredLocale, normalizeLocale } from "../i18n";
import type { AppLocale } from "../i18n/locales";
import { decodeCertificateVerifyPayload } from "../features/certificates/verify";

export default function PublicCertificateVerifyPage() {
  const { code } = useParams<{ code: string }>();
  const location = useLocation();
  const { t, i18n } = useTranslation(["public", "common"]);
  const [locale, setLocale] = React.useState<AppLocale>(
    () => normalizeLocale(i18n.language) || getStoredLocale() || "en"
  );

  const payload = React.useMemo(() => {
    const params = new URLSearchParams(location.search);
    const d = params.get("d");
    return d ? decodeCertificateVerifyPayload(d) : null;
  }, [location.search]);

  const codeValue = String(code || "").trim();
  const matches = Boolean(payload && (!codeValue || codeValue === payload.id || codeValue === "certificate"));

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center px-6 py-12">
      <div className="absolute top-6 end-6">
        <LanguageSelect
          id="public-certificate-lang"
          value={locale}
          onChange={setLocale}
          applyImmediately
          hint={null}
          className="w-44 shrink-0"
        />
      </div>
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="max-w-lg w-full rounded-[32px] border border-slate-200 bg-white p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-6"
      >
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Certificate verification
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Certificate authenticity
          </h1>
          <p className="text-sm text-slate-500">
            This page verifies certificate details embedded in the QR code.
          </p>
        </div>

        {payload ? (
          <div className="space-y-4">
            <div
              className={`inline-flex items-center gap-2 rounded-2xl border px-3 py-2 text-sm font-bold ${
                matches
                  ? "text-emerald-700 bg-emerald-50 border-emerald-100"
                  : "text-rose-700 bg-rose-50 border-rose-100"
              }`}
            >
              {matches ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
              {matches ? "Verification details found" : "Verification details do not match"}
            </div>
            <p className="text-sm text-slate-600">
              {matches
                ? "The QR code contains a valid certificate record payload. Confirm the details below match the printed certificate."
                : "The QR payload could not be matched to this certificate code."}
            </p>
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 space-y-2 text-sm text-slate-600">
              <p><span className="font-medium text-slate-900">Certificate No.:</span> <span className="font-mono">{payload.id || "—"}</span></p>
              <p><span className="font-medium text-slate-900">Student:</span> {payload.student || "—"}</p>
              <p><span className="font-medium text-slate-900">School:</span> {payload.school || "—"}</p>
              <p><span className="font-medium text-slate-900">Title:</span> {payload.title || "—"}</p>
              <p><span className="font-medium text-slate-900">Issue date:</span> {payload.date || "—"}</p>
              {payload.year ? <p><span className="font-medium text-slate-900">Academic year:</span> {payload.year}</p> : null}
            </div>
            <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-xs text-amber-800 flex gap-2">
              <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
              <span>This is a QR payload check (no central certificate registry lookup is configured). For official confirmation, contact the issuing school.</span>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-2xl border border-rose-100 bg-rose-50 px-3 py-2 text-sm font-bold text-rose-700">
              <XCircle className="w-4 h-4" />
              Invalid or missing verification data
            </div>
            <p className="text-sm text-slate-600">
              This verification link is missing its certificate payload. Scan the QR
              code printed on the certificate, or ask the issuing school for a valid
              certificate QR code.
            </p>
          </div>
        )}

        <Link to="/login" className="text-indigo-600 font-semibold text-sm inline-block">
          {t("public:receipt.staffLogin")}
        </Link>
      </motion.div>
    </div>
  );
}
