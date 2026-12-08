import React from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { CheckCircle2, XCircle, Ban, ShieldCheck } from "lucide-react";
import { LanguageSelect } from "../i18n/LanguageSelect";
import { getStoredLocale, normalizeLocale } from "../i18n";
import type { AppLocale } from "../i18n/locales";

type VerifyPayload = {
  valid: boolean;
  found?: boolean;
  revoked?: boolean;
  code?: string;
  school?: { name: string; logoUrl?: string | null } | null;
  studentName?: string;
  examTitle?: string | null;
  assessments?: Array<{
    id: string;
    label: string;
    shortCode?: string | null;
    periodLabel?: string | null;
  }>;
  issuedAt?: string;
};

type VerifyState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "result"; data: VerifyPayload };

function formatIssued(value?: string): string {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

export default function PublicGradeSheetVerifyPage() {
  const { code } = useParams<{ code: string }>();
  const { t, i18n } = useTranslation(["public", "common"]);
  const [state, setState] = React.useState<VerifyState>({ kind: "loading" });
  const [locale, setLocale] = React.useState<AppLocale>(
    () => normalizeLocale(i18n.language) || getStoredLocale() || "en"
  );

  React.useEffect(() => {
    if (!code) {
      setState({ kind: "error", message: t("public:gradesheet.missingCode") });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/public/gradesheets/verify/${encodeURIComponent(code)}`
        );
        if (!res.ok) throw new Error(t("public:gradesheet.failed"));
        const data = (await res.json()) as VerifyPayload;
        if (!cancelled) setState({ kind: "result", data });
      } catch (err: any) {
        if (!cancelled) {
          setState({
            kind: "error",
            message: err?.message || t("public:gradesheet.failed"),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, t]);

  const data = state.kind === "result" ? state.data : null;
  const notFound = Boolean(data) && !data!.found;
  const revoked = Boolean(data?.revoked);
  const invalid = Boolean(data) && !notFound && !revoked && !data!.valid;
  const Icon = !data || notFound || invalid ? XCircle : revoked ? Ban : CheckCircle2;
  const tone =
    !data || notFound || invalid
      ? "text-rose-700 bg-rose-50 border-rose-100"
      : revoked
        ? "text-amber-800 bg-amber-50 border-amber-100"
        : "text-emerald-700 bg-emerald-50 border-emerald-100";
  const label = !data
    ? ""
    : notFound || invalid
      ? t("public:gradesheet.invalid")
      : revoked
        ? t("public:gradesheet.revoked")
        : t("public:gradesheet.valid");
  const detail = !data
    ? ""
    : notFound || invalid
      ? t("public:gradesheet.invalidDetail")
      : revoked
        ? t("public:gradesheet.revokedDetail")
        : t("public:gradesheet.validDetail");

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center px-6 py-12">
      <div className="absolute top-6 end-6">
        <LanguageSelect
          id="public-gradesheet-lang"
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
            {t("public:gradesheet.eyebrow")}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            {t("public:gradesheet.authenticity")}
          </h1>
          <p className="text-sm text-slate-500">
            {t("public:gradesheet.subtitleDetail")}
          </p>
        </div>

        {state.kind === "loading" && (
          <p className="text-sm text-slate-500">{t("public:gradesheet.checking")}</p>
        )}

        {state.kind === "error" && (
          <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">
            {state.message}
          </div>
        )}

        {data && (
          <div className="space-y-4">
            <div
              className={`inline-flex items-center gap-2 rounded-2xl border px-3 py-2 text-sm font-bold ${tone}`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </div>
            <p className="text-sm text-slate-600">{detail}</p>

            {data.found && (
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 space-y-2 text-sm text-slate-600">
                {data.school?.name && (
                  <p className="flex items-center gap-2">
                    {data.school.logoUrl ? (
                      <img
                        src={data.school.logoUrl}
                        alt=""
                        className="w-6 h-6 rounded object-contain bg-white border border-slate-100"
                      />
                    ) : null}
                    <span className="font-medium text-slate-900">
                      {t("public:gradesheet.school")}:
                    </span>{" "}
                    {data.school.name}
                  </p>
                )}
                <p>
                  <span className="font-medium text-slate-900">
                    {t("public:gradesheet.student")}:
                  </span>{" "}
                  {data.studentName || "—"}
                </p>
                {data.examTitle && (
                  <p>
                    <span className="font-medium text-slate-900">
                      {t("public:gradesheet.exam")}:
                    </span>{" "}
                    {data.examTitle}
                  </p>
                )}
                {data.assessments?.length ? (
                  <div>
                    <span className="font-medium text-slate-900">
                      {t("public:gradesheet.assessment")}:
                    </span>
                    <ul className="mt-1 space-y-1">
                      {data.assessments.map((a) => (
                        <li key={a.id} className="flex items-center gap-2">
                          <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>
                            {[a.periodLabel, a.label].filter(Boolean).join(" · ") || a.label}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <p>
                  <span className="font-medium text-slate-900">
                    {t("public:gradesheet.issued")}:
                  </span>{" "}
                  {formatIssued(data.issuedAt)}
                </p>
              </div>
            )}
          </div>
        )}

        <Link to="/login" className="text-indigo-600 font-semibold text-sm inline-block">
          {t("public:gradesheet.staffLogin")}
        </Link>
      </motion.div>
    </div>
  );
}
