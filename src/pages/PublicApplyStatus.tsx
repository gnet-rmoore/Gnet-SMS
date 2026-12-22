import React from "react";
import { useParams, useLocation, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Receipt, RefreshCw } from "lucide-react";
import { LanguageSelect } from "../i18n/LanguageSelect";
import { getStoredLocale, normalizeLocale } from "../i18n";
import { translateApiError } from "../i18n/apiErrors";
import type { AppLocale } from "../i18n/locales";
import { buildStatusUrl, loadReference, saveReference } from "../lib/publicApplyStatus";
import { readJsonBody } from "../lib/httpJson";
import { PublicApplyBackground } from "./PublicApplyBackground";
import { Button } from "../components/ui";
import { OnboardingStepper } from "../components/OnboardingStepper";
import { canonicalGradeName } from "../features/academics-shared/gradeSubjectLabels";

const inputClass =
  "w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white";
const labelClass = "text-xs font-bold uppercase tracking-wider text-slate-500";

const formatMoney = (n: number | null | undefined, locale?: string) =>
  new Intl.NumberFormat(locale || undefined, {
    style: "currency",
    currency: "USD",
  }).format(Number(n || 0));

const formatDateTime = (value: string | null | undefined, locale?: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(locale || undefined);
};

/** Mirrors the server's allowed upload types (services/lifecycle/src/lib/storage.ts). */
const ALLOWED_DOC_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"];

const FALLBACK_DOC_TYPES = [
  "BIRTH_CERTIFICATE",
  "REPORT_CARD",
  "PHOTO",
  "IMMUNIZATION_RECORD",
  "TRANSFER_CERTIFICATE",
  "OTHER",
];

function humanizeDocType(value: string): string {
  return String(value || "")
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function docStatusClasses(status: string): string {
  const value = String(status || "").toUpperCase();
  if (value === "APPROVED") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (value === "REJECTED") return "border-rose-200 bg-rose-50 text-rose-700";
  return "border-amber-200 bg-amber-50 text-amber-700";
}

type StatusFee = {
  id: string;
  status: string | null;
  amount: number | null;
  amountPaid: number | null;
  balance: number | null;
  paid: boolean;
};

type StatusReceipt = {
  verifyCode: string;
  receiptNumber?: string | null;
  amount?: number | null;
};

type EntranceBooking = {
  slotId: string;
  startAt: string;
  endAt: string;
  location: string;
};

type EntranceAvailability = {
  from: string | null;
  to: string | null;
  weekdays: number[];
  note: string | null;
};

type StatusDocument = { docType: string; status: string };

type StatusPayload = {
  id: string;
  applicationNumber?: string | null;
  status: string;
  studentName: string;
  gradeLevelName?: string | null;
  appliedAt?: string;
  feePaymentId?: string | null;
  checkoutToken?: string | null;
  fee?: StatusFee | null;
  receipt?: StatusReceipt | null;
  entranceStatus?: string | null;
  entranceAvailability?: EntranceAvailability | null;
  entranceBooking?: EntranceBooking | null;
  documents?: StatusDocument[];
  documentEligibility?: { eligible: boolean; reason?: string } | null;
};

async function fetchStatusByReference(schoolId: string, number: string): Promise<StatusPayload> {
  const params = new URLSearchParams({ schoolId, number: number.trim() });
  const res = await fetch(`/api/public/applications/lookup?${params.toString()}`);
  const json = await readJsonBody(res);
  if (!res.ok) {
    throw new Error(translateApiError(json) || json.error || "Not found");
  }
  return json;
}

/** Full view for the token delivered in the applicant's status link. */
async function fetchStatusById(id: string, token: string): Promise<StatusPayload> {
  // Header, not query: the token must not land in access logs.
  const res = await fetch(`/api/public/applications/${encodeURIComponent(id)}/status`, {
    headers: { "x-status-token": token },
  });
  const json = await readJsonBody(res);
  if (!res.ok) {
    throw new Error(translateApiError(json) || json.error || "Not found");
  }
  return json;
}

export default function PublicApplyStatusPage() {
  const { slug = "" } = useParams();
  // Delivered in the URL fragment so the bearer token is never sent to the
  // server (or written to access logs) on page load.
  const statusToken =
    new URLSearchParams(useLocation().hash.replace(/^#/, "")).get("token") || "";
  const { t, i18n } = useTranslation(["public", "pages", "common"]);

  const [school, setSchool] = React.useState<{
    id: string;
    name: string;
    requiredDocTypes: string[];
  } | null>(null);
  const [schoolError, setSchoolError] = React.useState("");
  const [data, setData] = React.useState<StatusPayload | null>(null);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [reference, setReference] = React.useState("");

  const [locale, setLocale] = React.useState<AppLocale>(
    () => normalizeLocale(undefined) || getStoredLocale() || "en"
  );

  const [paying, setPaying] = React.useState(false);
  const [payError, setPayError] = React.useState("");

  const [docType, setDocType] = React.useState("");
  const [docFile, setDocFile] = React.useState<File | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState("");

  React.useEffect(() => {
    if (!slug) return;
    (async () => {
      try {
        setSchoolError("");
        setSchool(null);
        const res = await fetch(`/api/public/schools/${slug}`);
        const json = await readJsonBody(res);
        if (!res.ok || !json?.id) {
          setSchoolError(json?.error || t("public:apply.schoolNotFound"));
          return;
        }
        setSchool({
          id: json.id,
          name: json.name,
          requiredDocTypes: Array.isArray(json?.admissionPolicy?.requiredDocTypes)
            ? json.admissionPolicy.requiredDocTypes.map((value: unknown) => String(value))
            : [],
        });
      } catch {
        setSchoolError(t("public:apply.schoolNotFound"));
      }
    })();
  }, [slug, t]);

  React.useEffect(() => {
    const saved = loadReference(slug);
    if (saved) setReference(saved);
  }, [slug]);

  const loadStatus = React.useCallback(
    async (value: string) => {
      const trimmed = value.trim();
      if (!school?.id) {
        setError(t("public:apply.schoolNotFound"));
        return;
      }
      if (!trimmed) {
        setError(t("public:applyStatus.referenceRequired", "Enter your application reference number."));
        return;
      }
      setLoading(true);
      setError("");
      try {
        let json = await fetchStatusByReference(school.id, trimmed);
        // A status token from the emailed link unlocks the full record
        // (guardian contacts, receipt, ...). Without it the lookup stays minimal.
        if (statusToken && json?.id) {
          try {
            json = { ...json, ...(await fetchStatusById(json.id, statusToken)) };
          } catch {
            /* keep the limited reference view */
          }
        }
        setData(json);
        setReference(trimmed);
        saveReference(slug, trimmed);
      } catch (err: any) {
        setData(null);
        setError(translateApiError(err) || err.message || t("public:applyStatus.notFound"));
      } finally {
        setLoading(false);
      }
    },
    [school?.id, slug, statusToken, t]
  );

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    void loadStatus(reference);
  };

  const handlePayFee = async () => {
    if (!data?.fee?.id) return;
    setPaying(true);
    setPayError("");
    try {
      const returnUrl = slug ? `${window.location.origin}${buildStatusUrl(slug)}` : window.location.href;
      const res = await fetch(
        `/api/public/fees/${encodeURIComponent(data.fee.id)}/checkout`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            applicationId: data.id,
            token: data.checkoutToken || "",
            successUrl: returnUrl,
            cancelUrl: returnUrl,
          }),
        }
      );
      const json = await readJsonBody(res);
      if (!res.ok || !json?.url) {
        throw new Error(
          translateApiError(json) ||
            json?.error ||
            t("public:applyStatus.payFeeFailed")
        );
      }
      window.location.href = json.url;
    } catch (err: any) {
      setPayError(
        translateApiError(err) || err.message || t("public:applyStatus.payFeeFailed")
      );
      setPaying(false);
    }
  };

  const uploadDocument = async () => {
    if (!data?.id || !docFile || !docType || !statusToken) return;
    const ext = docFile.name.split(".").pop()?.toLowerCase() || "";
    const extMime: Record<string, string> = {
      pdf: "application/pdf",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      gif: "image/gif",
    };
    // Some browsers report an empty or generic type for valid files.
    const mimeType = ALLOWED_DOC_MIME.includes(docFile.type) ? docFile.type : extMime[ext] || "";
    if (!ALLOWED_DOC_MIME.includes(mimeType)) {
      setUploadError(
        t("public:applyStatus.uploadTypeError", "Choose a PDF or an image file (JPEG, PNG, WebP, GIF).")
      );
      return;
    }
    setUploading(true);
    setUploadError("");
    try {
      const presignRes = await fetch(
        `/api/public/applications/${encodeURIComponent(data.id)}/documents/presign`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: statusToken,
            docType,
            fileName: docFile.name,
            mimeType,
          }),
        }
      );
      const presign = await readJsonBody(presignRes);
      if (!presignRes.ok || !presign?.uploadId) {
        throw new Error(presign?.error || t("public:applyStatus.uploadStartFailed", "Could not start the upload."));
      }
      if (Number(presign.maxSizeBytes) && docFile.size > Number(presign.maxSizeBytes)) {
        throw new Error(t("public:applyStatus.uploadTooLarge", "This file is too large."));
      }
      if (presign.uploadUrl) {
        const put = await fetch(String(presign.uploadUrl), {
          method: "PUT",
          headers: { "Content-Type": mimeType },
          body: docFile,
        });
        if (!put.ok) {
          throw new Error(t("public:applyStatus.uploadTransferFailed", "The file could not be uploaded."));
        }
      }
      const confirmRes = await fetch(
        `/api/public/applications/${encodeURIComponent(data.id)}/documents/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: statusToken,
            uploadId: presign.uploadId,
            fileUrl: presign.fileUrl,
            docType,
            fileName: docFile.name,
            mimeType,
          }),
        }
      );
      const confirmed = await readJsonBody(confirmRes);
      if (!confirmRes.ok) {
        throw new Error(confirmed?.error || t("public:applyStatus.uploadSaveFailed", "The document could not be saved."));
      }
      setDocFile(null);
      setDocType("");
      const input = document.getElementById("admission-doc-file") as HTMLInputElement | null;
      if (input) input.value = "";
      await loadStatus(reference);
    } catch (err: any) {
      setUploadError(err?.message || t("public:applyStatus.uploadFailed", "Upload failed."));
    } finally {
      setUploading(false);
    }
  };

  const statusLabel = (status: string) =>
    t(`pages:admissions.status.${status}`, { defaultValue: status.replace(/_/g, " ") });

  return (
    <div className="relative min-h-screen overflow-hidden">
      <PublicApplyBackground className="pointer-events-none absolute inset-0" />
      <div className="relative z-10 flex min-h-screen items-center justify-center px-6 py-16">
        <div className="absolute top-6 end-6 z-20">
          <LanguageSelect
            id="public-apply-status-lang"
            value={locale}
            onChange={setLocale}
            applyImmediately
            hint={null}
            className="w-44 shrink-0"
          />
        </div>

        <div className="max-w-md w-full rounded-[32px] border border-white/20 bg-white p-8 shadow-[0_24px_64px_rgba(2,6,23,0.45)] space-y-6">
        <div className="space-y-2">
          <Link
            to={`/apply/${slug}`}
            className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-indigo-600"
          >
            <ArrowLeft className="h-4 w-4" />
            {t("public:applyStatus.backToApply")}
          </Link>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            {t("public:applyStatus.title")}
          </h1>
          <p className="text-sm text-slate-500">
            {data
              ? t("public:applyStatus.subtitleView")
              : t("public:applyStatus.subtitleLookup", "Enter the reference number from your confirmation email.")}
          </p>
          {school?.name ? (
            <p className="text-xs font-semibold text-slate-400">{school.name}</p>
          ) : null}
        </div>

        {schoolError ? (
          <p
            role="alert"
            className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
          >
            {schoolError}
          </p>
        ) : null}

        {!data ? (
          <form onSubmit={handleLookup} className="space-y-4">
            <div className="space-y-2">
              <label className={labelClass} htmlFor="apply-ref">
                {t("public:applyStatus.reference", "Application reference number")}
              </label>
              <input
                id="apply-ref"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="APP-XXXX-XXXXXX"
                autoComplete="off"
                className={`${inputClass} font-mono`}
              />
            </div>
            <p className="text-xs text-slate-500">
              {t(
                "public:applyStatus.referenceCheckHint",
                "Use the reference number from your application confirmation email."
              )}
            </p>
            <Button type="submit" className="w-full" disabled={loading || !school?.id}>
              {loading ? t("public:applyStatus.loading") : t("public:applyStatus.lookup")}
            </Button>
          </form>
        ) : null}

        {error ? <p className="text-rose-600 text-sm font-medium">{error}</p> : null}

        {data ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <OnboardingStepper status={data.status} />
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 space-y-2 text-sm text-slate-600">
              <p>
                <span className="font-medium text-slate-900">{t("public:applyStatus.number")}:</span>{" "}
                <span className="font-mono">{data.applicationNumber || data.id}</span>
              </p>
              <p>
                <span className="font-medium text-slate-900">{t("public:applyStatus.student")}:</span>{" "}
                {data.studentName}
              </p>
              {data.gradeLevelName ? (
                <p>
                  <span className="font-medium text-slate-900">{t("public:applyStatus.grade")}:</span>{" "}
                  {canonicalGradeName(data.gradeLevelName)}
                </p>
              ) : null}
              <p>
                <span className="font-medium text-slate-900">{t("public:applyStatus.status")}:</span>{" "}
                <span className="inline-flex rounded-lg bg-white border border-slate-200 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-slate-800">
                  {statusLabel(data.status)}
                </span>
              </p>
              {data.appliedAt ? (
                <p className="text-xs text-slate-500">
                  {t("public:applyStatus.submitted", {
                    date: new Date(data.appliedAt).toLocaleDateString(i18n.language),
                  })}
                </p>
              ) : null}
            </div>

            {data.entranceStatus || data.entranceBooking ? (
              <div className="rounded-2xl border border-sky-100 bg-sky-50/60 p-4 space-y-2">
                <p className="text-sm font-bold text-slate-800">
                  {t("public:applyStatus.entranceTitle", "Entrance")}
                </p>
                <p className="text-sm text-slate-600">
                  <span className="font-medium text-slate-900">
                    {t("public:applyStatus.entranceStatusLabel", "Status")}:
                  </span>{" "}
                  <span className="inline-flex rounded-lg bg-white border border-slate-200 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-slate-800">
                    {statusLabel(data.entranceStatus || "NOT_SCHEDULED")}
                  </span>
                </p>
                {data.entranceAvailability?.note ? (
                  <p className="text-xs leading-relaxed text-slate-600">
                    {t("public:applyStatus.entranceAvailabilityNote", "School note: {{note}}", {
                      note: data.entranceAvailability.note,
                    })}
                  </p>
                ) : null}
                {data.entranceBooking ? (
                  <div className="space-y-1 text-sm text-slate-600">
                    <p>
                      <span className="font-medium text-slate-900">
                        {t("public:applyStatus.entranceDate", "Date & time")}:
                      </span>{" "}
                      {formatDateTime(data.entranceBooking.startAt, i18n.language)}
                      {data.entranceBooking.endAt ? ` – ${formatDateTime(data.entranceBooking.endAt, i18n.language)}` : ""}
                    </p>
                    {data.entranceBooking.location ? (
                      <p>
                        <span className="font-medium text-slate-900">
                          {t("public:applyStatus.entranceLocation", "Location")}:
                        </span>{" "}
                        {data.entranceBooking.location}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {data.fee ? (
              <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-slate-800">
                    {t("public:applyStatus.feeTitle")}
                  </p>
                  <span className="text-sm font-mono font-bold text-slate-900">
                    {formatMoney(data.fee.balance ?? data.fee.amount, i18n.language)}
                  </span>
                </div>
                {data.fee.paid ? (
                  <p className="text-sm font-medium text-emerald-700">
                    {t("public:applyStatus.feePaid")}
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-slate-500">
                      {t("public:applyStatus.feeBalance", {
                        amount: formatMoney(data.fee.balance ?? data.fee.amount, i18n.language),
                      })}
                    </p>
                    <p className="text-xs text-slate-500">{t("public:applyStatus.feeDueHint")}</p>
                    {payError ? (
                      <p className="text-xs font-medium text-rose-600">{payError}</p>
                    ) : null}
                    <Button
                      type="button"
                      className="w-full"
                      disabled={paying}
                      onClick={() => void handlePayFee()}
                    >
                      {paying
                        ? t("public:applyStatus.payFeeProcessing")
                        : t("public:applyStatus.payFee")}
                    </Button>
                  </>
                )}
              </div>
            ) : null}

            {data.receipt?.verifyCode ? (
              <Link
                to={`/verify/receipt/${encodeURIComponent(data.receipt.verifyCode)}`}
                className="flex items-center justify-center gap-2 rounded-2xl border border-emerald-100 bg-emerald-50/60 p-3 text-sm font-bold text-emerald-700 hover:bg-emerald-50"
              >
                <Receipt className="w-4 h-4" />
                {t("public:applyStatus.viewReceipt")}
              </Link>
            ) : null}

            {statusToken && data.documentEligibility?.eligible ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div>
                  <p className="text-sm font-bold text-slate-800">
                    {t("public:applyStatus.documentsTitle", "Documents")}
                  </p>
                  <p className="text-xs text-slate-500">
                    {t(
                      "public:applyStatus.documentsHint",
                      "Upload the documents the school requested. PDF or image, up to 10 MB."
                    )}
                  </p>
                </div>
                {data.documents?.length ? (
                  <ul className="divide-y divide-slate-100">
                    {data.documents.map((doc, index) => (
                      <li
                        key={`${doc.docType}-${index}`}
                        className="flex items-center justify-between gap-2 py-2 text-sm"
                      >
                        <span className="font-medium text-slate-700">
                          {humanizeDocType(doc.docType)}
                        </span>
                        <span
                          className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${docStatusClasses(
                            doc.status
                          )}`}
                        >
                          {doc.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">
                    {t("public:applyStatus.noDocuments", "No documents uploaded yet.")}
                  </p>
                )}
                <div className="space-y-2">
                  <label className="block">
                    <span className={labelClass}>
                      {t("public:applyStatus.documentType", "Document type")}
                    </span>
                    <select
                      value={docType}
                      onChange={(e) => setDocType(e.target.value)}
                      className={`${inputClass} mt-1`}
                    >
                      <option value="">
                        {t("public:applyStatus.chooseDocumentType", "Choose a document type")}
                      </option>
                      {(school?.requiredDocTypes.length
                        ? school.requiredDocTypes
                        : FALLBACK_DOC_TYPES
                      ).map((type) => (
                        <option key={type} value={type}>
                          {humanizeDocType(type)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className={labelClass}>
                      {t("public:applyStatus.documentFile", "File")}
                    </span>
                    <input
                      id="admission-doc-file"
                      type="file"
                      accept={ALLOWED_DOC_MIME.join(",")}
                      onChange={(e) => {
                        setDocFile(e.target.files?.[0] ?? null);
                        setUploadError("");
                      }}
                      className={`${inputClass} mt-1 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-bold file:text-indigo-700`}
                    />
                  </label>
                  {uploadError ? (
                    <p role="alert" className="text-xs font-medium text-rose-600">
                      {uploadError}
                    </p>
                  ) : null}
                  <Button
                    type="button"
                    className="w-full"
                    disabled={uploading || !docFile || !docType}
                    onClick={() => void uploadDocument()}
                  >
                    {uploading
                      ? t("public:applyStatus.uploading", "Uploading…")
                      : t("public:applyStatus.uploadDocument", "Upload document")}
                  </Button>
                </div>
              </div>
            ) : null}

            {statusToken && data.documentEligibility && !data.documentEligibility.eligible ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-medium text-slate-600">
                {t(
                  "public:applyStatus.documentsLocked",
                  "Document upload opens once the school approves your application and completes the entrance step."
                )}
              </p>
            ) : null}

            <p className="text-xs text-slate-500 leading-relaxed">{t("public:applyStatus.statusHint")}</p>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="compact"
                disabled={loading}
                onClick={() => void loadStatus(reference)}
              >
                <RefreshCw className="w-4 h-4" />
                {t("public:applyStatus.refresh")}
              </Button>
            </div>

            <button
              type="button"
              onClick={() => {
                setData(null);
                setError("");
              }}
              className="text-sm font-bold text-indigo-600 hover:text-indigo-700"
            >
              {t("public:applyStatus.lookupAnother")}
            </button>
          </div>
        ) : null}

        <div className="border-t border-slate-100 pt-4">
          <Link to="/login" className="text-slate-500 font-semibold text-sm hover:text-slate-700">
            {t("public:applyStatus.staffLogin")}
          </Link>
        </div>
      </div>
      </div>
    </div>
  );
}
