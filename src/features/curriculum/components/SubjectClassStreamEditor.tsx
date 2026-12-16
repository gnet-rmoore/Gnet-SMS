import React from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Info, Users } from "lucide-react";
import { fieldLabel } from "../../academics-shared/FeatureModalShell";
import {
  activeScopeForRows,
  exceptionRowsMissingReason,
  scopeMismatch,
  type ClassScopeRow,
} from "../lib/classStreamScopes";

const SCOPES = ["ALL", "ARTS", "SCIENCE"] as const;
type Scope = (typeof SCOPES)[number];

const REASON_MAX = 500;

function streamLabel(value: string | null | undefined): string {
  const key = String(value || "").trim().toUpperCase();
  if (key === "ARTS") return "Arts";
  if (key === "SCIENCE") return "Science";
  return key;
}

function rowTone(scope: string): string {
  if (scope === "ARTS") return "border-violet-100 bg-violet-50/40";
  if (scope === "SCIENCE") return "border-teal-100 bg-teal-50/40";
  return "border-slate-200 bg-white";
}

function scopeButtonTone(scope: Scope, active: boolean): string {
  if (!active) return "text-slate-500 hover:bg-white/70 hover:text-slate-700";
  if (scope === "ARTS") return "bg-violet-600 text-white shadow-sm";
  if (scope === "SCIENCE") return "bg-teal-600 text-white shadow-sm";
  return "bg-slate-700 text-white shadow-sm";
}

type Props = {
  rows: ClassScopeRow[];
  loading: boolean;
  error: string;
  /** True after a save attempt so empty reasons can be flagged inline. */
  attemptedSave: boolean;
  onSetRowScope: (roomId: string, scope: string) => void;
  onSetRowException: (roomId: string, enabled: boolean) => void;
  onSetRowExceptionReason: (roomId: string, reason: string) => void;
  onSetAllScopes: (scope: string) => void;
};

/**
 * Stream availability per class for one subject.
 *
 * Two independent rules are shown together:
 * - the roster rule (Arts/Science only, or everyone);
 * - the structure rule (an Arts/Science subject always keeps that structure,
 *   even when the all-students exception includes the other stream).
 */
export function SubjectClassStreamEditor({
  rows,
  loading,
  error,
  attemptedSave,
  onSetRowScope,
  onSetRowException,
  onSetRowExceptionReason,
  onSetAllScopes,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const activeScope = activeScopeForRows(rows);
  const exceptionRows = rows.filter(
    (row) => row.allowAllStudents && String(row.scope || "").toUpperCase() !== "ALL"
  );
  const missingReason = new Set(
    (attemptedSave ? exceptionRowsMissingReason(rows) : []).map((row) => row.roomId)
  );

  const scopeLabel = (scope: Scope) =>
    scope === "ALL"
      ? t("curriculum.subjectModal.streamAll", { defaultValue: "All students" })
      : scope === "ARTS"
        ? t("curriculum.subjectModal.streamArts", { defaultValue: "Arts" })
        : t("curriculum.subjectModal.streamScience", { defaultValue: "Science" });

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <label className={fieldLabel}>
            {t("curriculum.subjectModal.streamByClass", {
              defaultValue: "Stream availability by class",
            })}
          </label>
          <p className="mt-0.5 text-xs font-medium text-slate-500">
            {rows.length
              ? t("curriculum.subjectModal.streamClassSummary", {
                  defaultValue: "{{count}} class(es) · {{exceptions}} all-student exception(s)",
                  count: rows.length,
                  exceptions: exceptionRows.length,
                })
              : t("curriculum.subjectModal.streamNoClassSummary", {
                  defaultValue: "No classes use this subject yet",
                })}
          </p>
        </div>
        {rows.length > 0 ? (
          <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:items-end">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {t("curriculum.subjectModal.streamBulkHint", {
                defaultValue: "Apply to all classes",
              })}
            </span>
            <div
              role="group"
              aria-label={t("curriculum.subjectModal.streamBulkLabel", {
                defaultValue: "Apply one scope to every class",
              })}
              className="flex w-full gap-1 rounded-xl bg-slate-100 p-1 sm:w-auto"
            >
              {SCOPES.map((scope) => {
                const active = activeScope === scope;
                return (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => onSetAllScopes(scope)}
                    aria-pressed={active}
                    className={`flex-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors sm:flex-none ${scopeButtonTone(
                      scope,
                      active
                    )}`}
                  >
                    {scopeLabel(scope)}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2.5 text-[11px] leading-relaxed text-indigo-900">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <p>
          {t("curriculum.subjectModal.streamRulesHint", {
            defaultValue:
              "Arts/Science uses that stream's gradebook structure. \"Include all students\" keeps the structure but puts every student in the class (Arts, Science, or unassigned) in this subject.",
          })}
        </p>
      </div>

      {loading ? (
        <div className="space-y-2" aria-busy>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="h-16 animate-pulse rounded-2xl border border-slate-100 bg-slate-50"
            />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 text-xs font-medium text-slate-500">
          {t("curriculum.subjectModal.streamNoClasses", {
            defaultValue:
              "This subject is not assigned to any class yet. Use Quick Assign Subjects to assign it.",
          })}
        </p>
      ) : (
        <div className="max-h-[min(30rem,55vh)] space-y-2.5 overflow-y-auto pe-0.5">
          {rows.map((row) => {
            const rawScope = String(row.scope || "ALL").toUpperCase();
            const scope: Scope =
              rawScope === "ARTS" || rawScope === "SCIENCE" ? rawScope : "ALL";
            const mismatch = scopeMismatch(row);
            const missing = missingReason.has(row.roomId);
            const reason = String(row.exceptionReason || "");
            return (
              <div
                key={row.roomId}
                className={`rounded-2xl border p-3 transition-colors sm:p-4 ${rowTone(scope)}`}
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p
                        className="truncate text-sm font-bold text-slate-900"
                        title={row.label}
                      >
                        {row.label}
                      </p>
                      {row.allowAllStudents ? (
                        <span className="shrink-0 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                          {t("curriculum.subjectModal.streamExceptionBadge", {
                            defaultValue: "Exception",
                          })}
                        </span>
                      ) : null}
                      {!row.stored ? (
                        <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                          {t("curriculum.subjectModal.streamDefaultBadge", {
                            defaultValue: "Default",
                          })}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold">
                      <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-slate-600 ring-1 ring-slate-200">
                        {row.classStream
                          ? `${t("pages:students.stream", { defaultValue: "Stream" })}: ${streamLabel(row.classStream)}`
                          : t("curriculum.subjectModal.noSingleClassStream", {
                              defaultValue: "Mixed or no class stream",
                            })}
                      </span>
                      {mismatch ? (
                        <span className="inline-flex items-center gap-1 text-rose-600">
                          <AlertTriangle className="h-3 w-3" aria-hidden />
                          {t("curriculum.subjectModal.streamMismatch", {
                            defaultValue: "Conflicts with the class stream",
                          })}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div
                    role="group"
                    aria-label={`${row.label}: ${t("curriculum.subjectModal.streamScopeLabel", {
                      defaultValue: "Subject scope",
                    })}`}
                    className="grid w-full shrink-0 grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 lg:w-64"
                  >
                    {SCOPES.map((option) => {
                      const active = scope === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          onClick={() => onSetRowScope(row.roomId, option)}
                          aria-pressed={active}
                          className={`rounded-lg px-2 py-1.5 text-[11px] font-bold transition-colors ${scopeButtonTone(
                            option,
                            active
                          )}`}
                        >
                          {scopeLabel(option)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {scope !== "ALL" ? (
                  <div className="mt-3 rounded-xl border border-amber-200/70 bg-amber-50/60 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-xs font-extrabold text-amber-900">
                          <Users className="h-3.5 w-3.5" aria-hidden />
                          {t("curriculum.subjectModal.streamException", {
                            defaultValue: "Include all students (exception)",
                          })}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800/90">
                          {t("curriculum.subjectModal.streamExceptionHint", {
                            defaultValue:
                              "Keeps the {{scope}} gradebook structure. Every student in this class appears in this subject.",
                            scope: scopeLabel(scope),
                          })}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(row.allowAllStudents)}
                        aria-label={t("curriculum.subjectModal.streamException", {
                          defaultValue: "Include all students (exception)",
                        })}
                        onClick={() =>
                          onSetRowException(row.roomId, !row.allowAllStudents)
                        }
                        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${
                          row.allowAllStudents ? "bg-amber-500" : "bg-slate-300"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                            row.allowAllStudents ? "left-4.5" : "left-0.5"
                          }`}
                        />
                      </button>
                    </div>

                    {row.allowAllStudents ? (
                      <div className="mt-2.5 space-y-1">
                        <label
                          htmlFor={`${row.roomId}-exception-reason`}
                          className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-900"
                        >
                          <span>
                            {t("curriculum.subjectModal.streamExceptionReasonLabel", {
                              defaultValue: "Reason",
                            })}{" "}
                            <span className="text-rose-500">*</span>
                          </span>
                          <span
                            className={
                              reason.length >= REASON_MAX - 20
                                ? "font-semibold text-rose-600"
                                : "font-semibold text-amber-700/70"
                            }
                          >
                            {reason.length}/{REASON_MAX}
                          </span>
                        </label>
                        <textarea
                          id={`${row.roomId}-exception-reason`}
                          rows={2}
                          value={reason}
                          maxLength={REASON_MAX}
                          aria-invalid={missing}
                          aria-describedby={
                            missing ? `${row.roomId}-exception-reason-error` : undefined
                          }
                          onChange={(event) =>
                            onSetRowExceptionReason(row.roomId, event.target.value)
                          }
                          placeholder={t(
                            "curriculum.subjectModal.streamExceptionReason",
                            { defaultValue: "Reason (required)" }
                          )}
                          className={`w-full resize-none rounded-lg border bg-white/90 px-2.5 py-2 text-[11px] font-medium text-slate-700 outline-none transition focus:ring-2 ${
                            missing
                              ? "border-rose-300 focus:ring-rose-300"
                              : "border-amber-200 focus:ring-amber-400"
                          }`}
                        />
                        {missing ? (
                          <p
                            id={`${row.roomId}-exception-reason-error`}
                            className="text-[11px] font-semibold text-rose-600"
                          >
                            {t("curriculum.subjectModal.streamExceptionReasonRequired", {
                              defaultValue: "Add a reason for this exception.",
                            })}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
        >
          {error}
        </p>
      ) : null}
    </section>
  );
}
