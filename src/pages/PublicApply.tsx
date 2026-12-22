import React from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { GraduationCap, ArrowRight, ArrowLeft, UserPlus, RefreshCw, Ban, FileQuestion, Info, Copy, AlertTriangle } from "lucide-react";
import {
  AdmissionFormWizard,
  buildAdmissionApiPayload,
  emptyAdmissionApplicationForm,
  isAdmissionFormEmpty,
  type AdmissionApplicationForm,
} from "../features/admission-form";
import { LanguageSelect } from "../i18n/LanguageSelect";
import { changeAppLocale, getStoredLocale, normalizeLocale } from "../i18n";
import { translateApiError } from "../i18n/apiErrors";
import type { AppLocale } from "../i18n/locales";
import { ErrorPageShell } from "../components/errors/ErrorPageShell";
import { PublicApplyBackground } from "./PublicApplyBackground";
import {
  PUBLIC_PORTAL_COLUMN,
  PUBLIC_PORTAL_FORM_CARD,
  PUBLIC_PORTAL_PAGE,
} from "../lib/publicPortalLayout";
import { TurnstileWidget } from "../components/TurnstileWidget";
import { captchaEnabledOnClient, turnstileSiteKey } from "../lib/captcha";
import { buildStatusUrl, saveReference } from "../lib/publicApplyStatus";
import { readJsonBody } from "../lib/httpJson";
import { unwrapItems } from "../lib/apiEnvelope";

type PublicClassroom = {
  id: string;
  name: string;
  gradeLevelName: string | null;
  seatsLeft: number | null;
};

const DRAFT_PREFIX = "sms:apply-draft";

function draftKey(slug: string | undefined, applicantType: string): string {
  return `${DRAFT_PREFIX}:${slug || ""}:${applicantType}`;
}

function loadDraft(
  slug: string | undefined,
  applicantType: string
): AdmissionApplicationForm | null {
  try {
    const raw = sessionStorage.getItem(draftKey(slug, applicantType));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return { ...emptyAdmissionApplicationForm(), ...(parsed as AdmissionApplicationForm) };
  } catch {
    return null;
  }
}

function saveDraft(
  slug: string | undefined,
  applicantType: string,
  form: AdmissionApplicationForm
): void {
  try {
    if (isAdmissionFormEmpty(form)) {
      sessionStorage.removeItem(draftKey(slug, applicantType));
      return;
    }
    sessionStorage.setItem(draftKey(slug, applicantType), JSON.stringify(form));
  } catch {
    /* quota / private mode */
  }
}

function clearDraft(slug: string | undefined, applicantType: string): void {
  try {
    sessionStorage.removeItem(draftKey(slug, applicantType));
  } catch {
    /* ignore */
  }
}

/**
 * Public student application portal (/apply/:slug).
 * Same applicant fields as Registrar Direct Admission.
 * Returning: verify student ID + DOB against an existing STUDENT.
 */
export default function PublicApplyPage() {
  const { slug } = useParams();
  const { t, i18n } = useTranslation(["public", "common", "errors"]);
  const [school, setSchool] = React.useState<any>(null);
  const [error, setError] = React.useState("");
  const [gate, setGate] = React.useState<"not_found" | "disabled" | "unavailable" | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  // A ref guard closes the double-click window before React re-renders the
  // disabled button; without it a fast double submit creates two applications.
  const submittingRef = React.useRef(false);
  const [result, setResult] = React.useState<any>(null);
  const [verificationRecipient, setVerificationRecipient] = React.useState("");
  const [verificationCode, setVerificationCode] = React.useState("");
  const [verificationError, setVerificationError] = React.useState("");
  const [verified, setVerified] = React.useState(false);
  const [detailsPending, setDetailsPending] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [resending, setResending] = React.useState(false);
  const [resendMessage, setResendMessage] = React.useState("");
  const [copyStatus, setCopyStatus] = React.useState("idle"); // "idle" | "copied" | "failed"
  const [grades, setGrades] = React.useState<any[]>([]);
  const [gradesLoading, setGradesLoading] = React.useState(false);
  const [gradesError, setGradesError] = React.useState("");
  const [classrooms, setClassrooms] = React.useState<PublicClassroom[]>([]);
  const [applicantType, setApplicantType] = React.useState<"NEW" | "RETURNING">("NEW");
  const [form, setForm] = React.useState<AdmissionApplicationForm>(
    () => loadDraft(slug, "NEW") ?? emptyAdmissionApplicationForm()
  );
  const [website, setWebsite] = React.useState("");
  const [captchaToken, setCaptchaToken] = React.useState("");
  const [captchaNonce, setCaptchaNonce] = React.useState(0);
  const captchaRequired = captchaEnabledOnClient();
  const [locale, setLocale] = React.useState<AppLocale>(
    () => normalizeLocale(i18n.language) || getStoredLocale() || "en"
  );

  React.useEffect(() => {
    (async () => {
      setLoading(true);
      setError("");
      setGate(null);
      try {
        const res = await fetch(`/api/public/schools/${slug}`);
        const data = await readJsonBody(res);
        if (!res.ok) {
          // A gateway/API outage is not "this school does not exist".
          setGate(res.status >= 500 ? "unavailable" : "not_found");
          throw new Error(translateApiError(data) || data.error || t("public:apply.schoolNotFound"));
        }
        if (!data.admissionPolicy?.publicApplyEnabled) {
          setGate("disabled");
          throw new Error(t("public:apply.applyDisabled"));
        }
        setSchool(data);
        if (data.defaultLocale) {
          // Locale is cosmetic: a missing catalog must not leave the form with
          // an error that only becomes visible on the review step.
          try {
            const next = await changeAppLocale(data.defaultLocale);
            setLocale(next);
          } catch {
            /* keep the current locale */
          }
        }
        if (data.admissionPolicy?.returningApplyEnabled === false) {
          setApplicantType("NEW");
        }
        await loadGrades();
      } catch (err: any) {
        // No gate yet means the request itself failed (network / bad body):
        // that is an availability problem, not a missing school.
        setGate((prev) => prev ?? "unavailable");
        setError(translateApiError(err) || err.message);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per slug; do not re-apply school locale on language switch
  }, [slug]);

  const loadGrades = React.useCallback(async () => {
    if (!slug) return;
    setGradesLoading(true);
    setGradesError("");
    try {
      const response = await fetch(`/api/public/schools/${slug}/grade-levels`);
      const data = await readJsonBody(response);
      if (!response.ok) throw new Error(data?.error || "Could not load grades");
      setGrades(unwrapItems(data));
    } catch (err: any) {
      setGrades([]);
      setGradesError(err?.message || "Could not load grades");
    } finally {
      setGradesLoading(false);
    }
  }, [slug]);

  const returningEnabled = school?.admissionPolicy?.returningApplyEnabled !== false;

  // Keep a per-applicant-type draft so a refresh or accidental navigation does
  // not wipe a long 4-step form. Cleared once the application is submitted.
  React.useEffect(() => {
    if (result) return;
    saveDraft(slug, applicantType, form);
  }, [form, slug, applicantType, result]);

  React.useEffect(() => {
    if (result || isAdmissionFormEmpty(form)) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [form, result]);

  const previousGradeId = React.useRef(form.gradeLevelId);

  React.useEffect(() => {
    if (previousGradeId.current === form.gradeLevelId) return;
    previousGradeId.current = form.gradeLevelId;
    setForm((prev) => (prev.classroomId ? { ...prev, classroomId: "" } : prev));
  }, [form.gradeLevelId]);

  React.useEffect(() => {
    setClassrooms([]);
    if (!slug || !form.gradeLevelId) return;
    let active = true;
    (async () => {
      try {
        const params = new URLSearchParams({ gradeLevelId: form.gradeLevelId });
        const response = await fetch(`/api/public/schools/${slug}/classrooms?${params.toString()}`);
        if (!response.ok) return;
        const data = await readJsonBody(response);
        if (active) setClassrooms(unwrapItems<PublicClassroom>(data));
      } catch {
        if (active) setClassrooms([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [slug, form.gradeLevelId]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("copied");
    } catch {
      try {
        const el = document.createElement("textarea");
        el.value = text;
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
        setCopyStatus("copied");
      } catch {
        setCopyStatus("failed");
      }
    }
    setTimeout(() => setCopyStatus("idle"), 2000);
  };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!school) return;
    if (submittingRef.current) return;
    // A returning applicant's grade is resolved server-side; only a new
    // applicant must have a valid grade from the public list.
    const gradeMustBeValid = applicantType === "NEW";
    if (
      gradeMustBeValid &&
      (gradesLoading || gradesError || !grades.some((grade) => grade.id === form.gradeLevelId))
    ) {
      setError(
        gradesError ||
          t("public:apply.selectGrade", "Select a valid grade before submitting.")
      );
      return;
    }
    if (captchaRequired && !captchaToken) {
      setError(t("public:apply.captchaRequired", "Complete the CAPTCHA check"));
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      if (applicantType === "RETURNING") {
        if (!form.studentIdNumber.trim()) throw new Error(t("public:apply.studentIdNumberRequired"));
        if (!form.dob) throw new Error(t("public:apply.dobRequired"));
      }
      const gradeLevelName =
        grades.find((g) => g.id === form.gradeLevelId)?.name || form.gradeLevelId || null;
      const payload = {
        ...buildAdmissionApiPayload({
          form,
          applicantType,
          gradeLevelName,
          sourceNote: "Public online registration",
        }),
        schoolId: school.id,
        website,
        captchaToken: captchaToken || undefined,
      };
      const res = await fetch("/api/public/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJsonBody(res);
      if (!res.ok) {
        throw new Error(translateApiError(data) || data.error || t("public:apply.failed"));
      }
      if (slug && data?.applicationNumber) saveReference(slug, data.applicationNumber);
      clearDraft(slug, applicantType);
      const firstEmail = Array.isArray(data?.parentEmails)
        ? String(data.parentEmails[0]?.email || "")
        : "";
      setVerificationRecipient(firstEmail);
      setVerificationCode("");
      setVerificationError("");
      setVerified(false);
      setDetailsPending(false);
      setResendMessage("");
      setResult(data);
    } catch (err: any) {
      setError(translateApiError(err) || err.message);
      // Turnstile tokens are single-use: after a failed submit the next attempt
      // would be rejected as a duplicate, so remount the widget for a fresh one.
      if (captchaRequired) {
        setCaptchaToken("");
        setCaptchaNonce((n) => n + 1);
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const resendVerificationCode = async () => {
    if (!result?.id || !verificationRecipient.trim()) {
      setVerificationError(
        t("public:apply.verificationEmailRequired", "Enter the email address that received the code.")
      );
      return;
    }
    setResending(true);
    setVerificationError("");
    setResendMessage("");
    try {
      const response = await fetch(
        `/api/public/applications/${encodeURIComponent(String(result.id))}/email-verification/send`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient: verificationRecipient.trim(),
            schoolId: result.schoolId || school?.id,
            website,
          }),
        }
      );
      const data = await readJsonBody(response);
      if (!response.ok) {
        if (data?.retryAfterSeconds) {
          setResendMessage(
            t(
              "public:apply.verificationResendWait",
              "Please wait {{seconds}} seconds before requesting another code.",
              { seconds: data.retryAfterSeconds }
            )
          );
        }
        throw new Error(translateApiError(data) || data.error || t("public:apply.verificationResendFailed"));
      }
      setResendMessage(
        t("public:apply.verificationCodeSent", "A new verification code has been sent.")
      );
    } catch (err: any) {
      setVerificationError(translateApiError(err) || err.message);
    } finally {
      setResending(false);
    }
  };

  const confirmVerificationCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!result?.id || !verificationRecipient.trim() || verificationCode.trim().length !== 6) {
      setVerificationError(
        t("public:apply.verificationInvalidForm", "Enter the email and the 6-digit code.")
      );
      return;
    }
    setVerifying(true);
    setVerificationError("");
    try {
      const response = await fetch(
        `/api/public/applications/${encodeURIComponent(String(result.id))}/email-verification/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient: verificationRecipient.trim(),
            code: verificationCode.trim(),
            schoolId: result.schoolId || school?.id,
          }),
        }
      );
      const data = await readJsonBody(response);
      if (!response.ok) {
        throw new Error(translateApiError(data) || data.error || t("public:apply.verificationFailed"));
      }
      setDetailsPending(Boolean(data?.detailsPending));
      setVerified(true);
      setResendMessage("");
    } catch (err: any) {
      setVerificationError(translateApiError(err) || err.message);
    } finally {
      setVerifying(false);
    }
  };

  const langSelect = (
    <LanguageSelect
      id="public-apply-lang"
      value={locale}
      onChange={setLocale}
      applyImmediately
      hint={null}
      variant="glass"
      compactOptions
      className="w-44 shrink-0"
    />
  );

  const backHomeLink = (
    <Link
      to="/"
      aria-label={t("public:apply.backToHome")}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/15"
    >
      <ArrowLeft className="h-5 w-5 rtl:rotate-180" />
    </Link>
  );

  if (loading) {
    return (
      <div className="relative min-h-screen overflow-hidden">
        <PublicApplyBackground className="pointer-events-none absolute inset-0" imageSrc={school?.backgroundImageUrl} />
        <div className="relative z-10 flex min-h-screen items-center justify-center text-sm font-semibold text-white drop-shadow-sm">
          <div className="absolute top-6 start-6 z-20">{backHomeLink}</div>
          <div className="absolute top-6 end-6 z-20">{langSelect}</div>
          {t("public:apply.loading")}
        </div>
      </div>
    );
  }

  if (error && !school) {
    if (gate === "disabled") {
      return (
        <ErrorPageShell
          langId="public-apply-disabled-lang"
          tone="rose"
          icon={Ban}
          code="403"
          eyebrow={t("public:errorPages.forbidden.eyebrow")}
          title={t("public:apply.applyDisabled")}
          body={t("public:errorPages.forbidden.generic.body")}
          hints={[{ icon: Info, text: t("public:errorPages.forbidden.hintAsk") }]}
          secondary={{ to: "/", label: t("public:errorPages.goHome") }}
          primary={{ to: "/login", label: t("public:errorPages.signIn") }}
          footerNote={t("public:errorPages.footerNote")}
        />
      );
    }
    if (gate === "unavailable") {
      return (
        <ErrorPageShell
          langId="public-apply-unavailable-lang"
          tone="amber"
          icon={AlertTriangle}
          code="503"
          eyebrow={t("public:errorPages.503.eyebrow")}
          title={t("public:errorPages.503.title")}
          body={t("public:errorPages.503.body")}
          hints={[{ icon: Info, text: t("public:errorPages.503.hint") }]}
          primary={{
            label: t("public:errorPages.tryAgain"),
            onClick: () => window.location.reload(),
          }}
          secondary={{ to: "/", label: t("public:errorPages.goHome") }}
          footerNote={t("public:errorPages.footerNote")}
        />
      );
    }
    return (
      <ErrorPageShell
        langId="public-apply-missing-lang"
        tone="slate"
        icon={FileQuestion}
        code="404"
        eyebrow={t("public:errorPages.notFound.eyebrow")}
        title={t("public:apply.schoolNotFound")}
        body={t("public:errorPages.notFound.body")}
        secondary={{ to: "/", label: t("public:errorPages.goHome") }}
        primary={{ to: "/login", label: t("public:errorPages.signIn") }}
        footerNote={t("public:errorPages.footerNote")}
      />
    );
  }

  const publicInput =
    "w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white";

  if (result) {
    const kind =
      result.applicantType === "RETURNING"
        ? t("public:apply.kindReturning")
        : t("public:apply.kindNew");
    const parentEmailOptions = Array.isArray(result.parentEmails)
      ? result.parentEmails
          .map((entry: any) => String(entry?.email || "").trim())
          .filter(Boolean)
      : [];
    const verificationRequired = result.parentEmailVerificationRequired !== false;
    const schedulingUrl =
      typeof result.schedulingUrl === "string" ? result.schedulingUrl : "";
    return (
      <div className="relative min-h-screen overflow-hidden">
        <PublicApplyBackground className="pointer-events-none absolute inset-0" imageSrc={school?.backgroundImageUrl} />
        <div className="relative z-10 flex min-h-screen items-center justify-center px-6 py-16">
          <div className="absolute top-6 end-6 z-20">{langSelect}</div>
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="max-w-lg w-full rounded-[32px] border border-white/20 bg-white p-8 shadow-[0_24px_64px_rgba(2,6,23,0.45)] space-y-5"
          >
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              {t("public:apply.successTitle")}
            </h1>
            <p className="text-slate-500 font-medium">
              {t("public:apply.successDetail", { school: school.name, kind })}
            </p>
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {t("public:apply.reference")}
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
                <p className="font-mono text-sm font-bold text-slate-900">{result.applicationNumber || "—"}</p>
                {result.applicationNumber ? (
                  <button
                    type="button"
                    onClick={() => void copyText(result.applicationNumber)}
                    aria-live="polite"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copyStatus === "copied"
                      ? t("public:apply.copied", "Copied")
                      : copyStatus === "failed"
                        ? t("public:apply.copyFailed", "Copy failed")
                        : t("public:apply.copyReference")}
                  </button>
                ) : null}
              </div>
            </div>

            {!verificationRequired ? (
              <div className="space-y-4" aria-live="polite">
                <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm font-medium text-amber-900">
                  {t(
                    "public:apply.verificationDisabled",
                    "Email confirmation is turned off for this school (testing mode). Continue below."
                  )}
                </div>
                <div className="space-y-1 rounded-2xl border border-slate-100 bg-slate-50 p-4 text-sm text-slate-600">
                  <p>
                    <span className="font-bold text-slate-900">{t("public:apply.statusStudent", "Student")}:</span>{" "}
                    {result.studentName || "—"}
                  </p>
                  <p>
                    <span className="font-bold text-slate-900">{t("public:apply.statusGrade", "Grade")}:</span>{" "}
                    {result.gradeLevelName || "—"}
                  </p>
                </div>
                {schedulingUrl ? (
                  <a
                    href={schedulingUrl}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-bold text-white hover:bg-indigo-700"
                  >
                    {t("public:apply.scheduleNow", "Schedule my entrance")}
                    <ArrowRight className="h-4 w-4" />
                  </a>
                ) : null}
                <Link
                  to={buildStatusUrl(slug || "")}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-6 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  {t("public:apply.checkAdmissionStatus", "Check my admission status")}
                </Link>
              </div>
            ) : verified ? (
              <div className="space-y-4" aria-live="polite">
                <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
                  {detailsPending
                    ? t(
                        "public:apply.emailVerifiedPending",
                        "Your email is verified. The details email could not be sent yet - open your status page to see the application and scheduling information.",
                        { email: verificationRecipient }
                      )
                    : t(
                        "public:apply.emailVerified",
                        "Your email is verified. Application details and the scheduling link have been sent to {{email}}.",
                        { email: verificationRecipient }
                      )}
                </div>
                <Link
                  to={buildStatusUrl(slug || "")}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-bold text-white hover:bg-indigo-700"
                >
                  {t("public:apply.checkAdmissionStatus", "Check my admission status")}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                {result.entranceAvailability?.note ? (
                  <p className="text-xs leading-relaxed text-slate-600">
                    {t("public:applyStatus.entranceAvailabilityNote", "School note: {{note}}", {
                      note: result.entranceAvailability.note,
                    })}
                  </p>
                ) : null}
              </div>
            ) : (
              <form onSubmit={confirmVerificationCode} className="space-y-4">
                <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm font-medium text-amber-900">
                  {t(
                    "public:apply.verifyEmailIntro",
                    "We sent a 6-digit verification code to each parent email address. Enter the code for the address below. Application details and scheduling are sent only after verification."
                  )}
                </div>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {t("public:apply.verificationEmail", "Parent email")}
                  </span>
                  {parentEmailOptions.length ? (
                    <select
                      value={verificationRecipient}
                      onChange={(e) => setVerificationRecipient(e.target.value)}
                      className={`${publicInput} mt-1`}
                      required
                    >
                      {parentEmailOptions.map((email: string) => (
                        <option key={email} value={email}>
                          {email}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="email"
                      value={verificationRecipient}
                      onChange={(e) => setVerificationRecipient(e.target.value)}
                      className={`${publicInput} mt-1`}
                      autoComplete="email"
                      required
                    />
                  )}
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {t("public:apply.verificationCode", "6-digit code")}
                  </span>
                  <input
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className={`${publicInput} mt-1 font-mono tracking-[0.35em]`}
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    autoComplete="one-time-code"
                    placeholder="000000"
                    required
                  />
                </label>
                {verificationError ? (
                  <p className="text-sm font-semibold text-rose-600" role="alert">
                    {verificationError}
                  </p>
                ) : null}
                {resendMessage ? (
                  <p className="text-sm font-medium text-slate-600" role="status">
                    {resendMessage}
                  </p>
                ) : null}
                <button
                  type="submit"
                  disabled={verifying}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-400"
                >
                  {verifying
                    ? t("common:actions.working", "Working…")
                    : t("public:apply.verifyEmail", "Verify email")}
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void resendVerificationCode()}
                  disabled={resending}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-600 hover:text-indigo-700 disabled:text-slate-400"
                >
                  <RefreshCw className="h-4 w-4" />
                  {resending
                    ? t("common:actions.working", "Working…")
                    : t("public:apply.resendVerificationCode", "Resend verification code")}
                </button>
              </form>
            )}
          </motion.div>
        </div>
      </div>
    );
  }

  const selectedClassroom = classrooms.find((item) => item.id === form.classroomId) || null;

  return (
    <div className="relative min-h-screen overflow-hidden">
      <PublicApplyBackground className="pointer-events-none absolute inset-0" imageSrc={school?.backgroundImageUrl} />
      <div className={PUBLIC_PORTAL_PAGE}>
        <div className={`${PUBLIC_PORTAL_COLUMN} space-y-4 sm:space-y-6`}>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              {backHomeLink}
              {school?.logoUrl ? (
                <img
                  src={school.logoUrl}
                  alt=""
                  className="w-12 h-12 rounded-2xl object-cover shadow-[0_1px_2px_rgb(15,23,42,0.12)]"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center shadow-[0_1px_2px_rgb(15,23,42,0.12)]">
                  <GraduationCap className="w-6 h-6 text-white" />
                </div>
              )}
              <div>
                <p className="text-sm font-semibold text-white/85">{school?.name}</p>
                <h1 className="text-3xl font-extrabold tracking-tight text-white drop-shadow-sm">
                  {t("public:apply.pageTitle")}
                </h1>
              </div>
            </div>
            <div className="shrink-0 self-start">{langSelect}</div>
          </div>

          {returningEnabled ? (
            <div className="inline-flex rounded-2xl border border-white/20 bg-white/10 p-1 backdrop-blur-md">
              <button
                type="button"
                onClick={() => {
                  setApplicantType("NEW");
                  setForm(loadDraft(slug, "NEW") ?? emptyAdmissionApplicationForm());
                  setError("");
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
                  applicantType === "NEW"
                    ? "bg-indigo-600 text-white shadow-[0_1px_2px_rgb(15,23,42,0.12)]"
                    : "text-white/85 hover:bg-white/10 hover:text-white"
                }`}
                aria-pressed={applicantType === "NEW"}
              >
                <UserPlus className="w-4 h-4" />
                {t("public:apply.newApplicant")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setApplicantType("RETURNING");
                  setForm(loadDraft(slug, "RETURNING") ?? emptyAdmissionApplicationForm());
                  setError("");
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
                  applicantType === "RETURNING"
                    ? "bg-indigo-600 text-white shadow-[0_1px_2px_rgb(15,23,42,0.12)]"
                    : "text-white/85 hover:bg-white/10 hover:text-white"
                }`}
                aria-pressed={applicantType === "RETURNING"}
              >
                <RefreshCw className="w-4 h-4" />
                {t("public:apply.returningApplicant")}
              </button>
            </div>
          ) : null}

          <p className="text-sm font-medium text-white/90 drop-shadow-sm">
            {applicantType === "RETURNING"
              ? t("public:apply.subtitleReturning")
              : t("public:apply.subtitleNew")}
          </p>

          <p className="text-sm text-white/80">
            <Link
              to={`/apply/${slug}/status`}
              className="font-bold text-white underline-offset-2 hover:underline"
            >
              {t("public:apply.checkStatusPage")}
            </Link>
          </p>

          <AdmissionFormWizard
            key={applicantType}
            form={form}
            onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
            gradeLevels={grades}
            gradeLoadState={gradesLoading ? "loading" : gradesError ? "error" : grades.length === 0 ? "empty" : "ready"}
            onRetryGrades={() => void loadGrades()}
            gradesStateLabels={{
              loading: t("public:apply.loadingGrades", "Loading grades..."),
              error: t("public:apply.gradesLoadFailed", "Could not load grades — retry"),
              empty: t("public:apply.noGrades", "No grades available for this school"),
              retry: t("common:retry", "Retry"),
            }}
            mode={applicantType === "RETURNING" ? "public-returning" : "public-new"}
            applicantType={applicantType === "RETURNING" ? "returning" : "new"}
            streamEnforcement={Boolean(school?.streamEnforcement)}
            inputClassName={publicInput}
            labelClassName="text-sm font-medium text-slate-700"
            sectionTitleClassName="text-xs font-black uppercase tracking-widest text-slate-500"
            onSubmit={submit}
            submitting={submitting}
            submitLabel={
              submitting
                ? t("public:apply.submitting")
                : applicantType === "RETURNING"
                  ? t("public:apply.submitReturning")
                  : t("public:apply.submit")
            }
            className={`${PUBLIC_PORTAL_FORM_CARD} space-y-8`}
            hiddenSlot={
              <label
                className="absolute -left-[9999px] opacity-0 h-0 w-0 overflow-hidden"
                aria-hidden="true"
              >
                Website
                <input
                  tabIndex={-1}
                  autoComplete="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-form-type="other"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </label>
            }
            firstStepExtra={
              classrooms.length > 0 ? (
                <div className="space-y-1">
                  <label className="text-sm font-medium text-slate-700" htmlFor="preferred-classroom">
                    {t("public:apply.preferredClass", "Preferred class (optional)")}
                  </label>
                  <select
                    id="preferred-classroom"
                    className={publicInput}
                    value={form.classroomId}
                    disabled={submitting}
                    onChange={(e) => setForm((prev) => ({ ...prev, classroomId: e.target.value }))}
                  >
                    <option value="">
                      {t("public:apply.noPreferredClass", "No preference — assign a class later")}
                    </option>
                    {classrooms.map((item) => (
                      <option key={item.id} value={item.id} disabled={item.seatsLeft === 0}>
                        {item.name}
                        {item.seatsLeft !== null
                          ? ` — ${t("public:apply.seatsLeft", "{{count}} seats left", { count: item.seatsLeft })}`
                          : ""}
                      </option>
                    ))}
                  </select>
                  {selectedClassroom ? (
                    <p
                      className={
                        selectedClassroom.seatsLeft === 0
                          ? "text-xs font-medium text-rose-600"
                          : "text-xs font-medium text-slate-500"
                      }
                    >
                      {selectedClassroom.seatsLeft === 0
                        ? t("public:apply.classFull", "Class is full")
                        : selectedClassroom.seatsLeft !== null
                          ? t("public:apply.seatsLeft", "{{count}} seats left", { count: selectedClassroom.seatsLeft })
                          : null}
                    </p>
                  ) : null}
                  <p className="text-xs text-slate-500">
                    {t("public:apply.classSeatHint", "A seat is confirmed only after enrollment.")}
                  </p>
                </div>
              ) : null
            }
            finalStepExtra={
              <>
                {captchaRequired ? (
                  <TurnstileWidget
                    key={captchaNonce}
                    siteKey={turnstileSiteKey()}
                    onToken={setCaptchaToken}
                    onExpire={() => setCaptchaToken("")}
                    className="flex justify-center"
                  />
                ) : null}
                <p className="text-center text-xs leading-relaxed text-slate-500">
                  {t(
                    "public:apply.consentNotice",
                    "By submitting, you confirm the information is accurate and agree that the school may use it to process this application."
                  )}
                </p>
              </>
            }
            error={error ? error : null}
          />
        </div>
      </div>
    </div>
  );
}
