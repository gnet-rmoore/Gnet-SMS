import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FeatureModalShell,
  fieldInput,
  fieldLabel,
} from "../../academics-shared/FeatureModalShell";
import { useAuthStore } from "../../../store/authStore";
import { api } from "../../../services/api";
import {
  activeScopeForRows,
  buildClassScopeRows,
  exceptionRowsMissingReason,
  scopeAssignmentsToSave,
  scopeMismatch,
  type ClassScopeRow,
} from "../lib/classStreamScopes";

export type EditSubjectModalProps = {
  subject: any | null;
  handleUpdateSubject: (id: string, data: any) => Promise<boolean>;
  setShowEditSubjectModal: (v: boolean) => void;
  submitting?: boolean;
};

const SCOPES = ["ALL", "ARTS", "SCIENCE"] as const;

export function EditSubjectModal({
  subject,
  handleUpdateSubject,
  setShowEditSubjectModal,
  submitting,
}: EditSubjectModalProps) {
  const { t } = useTranslation(["pages", "common"]);
  const school = useAuthStore((state) => state.school);
  const [formData, setFormData] = useState({
    name: "",
    code: "",
    description: "",
    streamScope: "ALL",
  });
  const [saving, setSaving] = useState(false);
  const [classScopes, setClassScopes] = useState<ClassScopeRow[]>([]);
  const [scopesLoading, setScopesLoading] = useState(false);
  const [scopeError, setScopeError] = useState("");

  useEffect(() => {
    if (subject) {
      setFormData({
        name: subject.name || "",
        code: subject.code || "",
        description: subject.description || "",
        streamScope: subject.streamScope || "ALL",
      });
    }
  }, [subject]);

  // Load every class currently using this subject + its stored stream scope.
  useEffect(() => {
    if (!subject?.id || !school?.id) return;
    let cancelled = false;
    (async () => {
      setScopesLoading(true);
      setScopeError("");
      try {
        const [roomsRaw, assignmentsRaw] = await Promise.all([
          api.get(`/api/schools/${school.id}/classrooms`),
          api.get(`/api/schools/${school.id}/subject-class-scopes?subjectId=${subject.id}`),
        ]);
        const rooms: any[] = Array.isArray(roomsRaw) ? roomsRaw : [];
        const assignments: any[] = Array.isArray(assignmentsRaw) ? assignmentsRaw : [];
        const rows = buildClassScopeRows({ subjectId: subject.id, rooms, assignments });
        if (!cancelled) setClassScopes(rows);
      } catch (err: any) {
        if (!cancelled) {
          setClassScopes([]);
          setScopeError(err?.message || "Unable to load class stream settings.");
        }
      } finally {
        if (!cancelled) setScopesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [subject?.id, school?.id]);

  if (!subject) return null;

  const setRowScope = (roomId: string, scope: string) =>
    setClassScopes((prev) =>
      prev.map((row) =>
        row.roomId === roomId
          ? {
              ...row,
              scope,
              // An exception only exists for Arts/Science scopes.
              ...(scope === "ALL"
                ? { allowAllStudents: false, exceptionReason: "" }
                : {}),
            }
          : row
      )
    );

  const setRowException = (roomId: string, enabled: boolean) =>
    setClassScopes((prev) =>
      prev.map((row) =>
        row.roomId === roomId
          ? {
              ...row,
              allowAllStudents: enabled,
              ...(enabled ? {} : { exceptionReason: "" }),
            }
          : row
      )
    );

  const setRowExceptionReason = (roomId: string, reason: string) =>
    setClassScopes((prev) =>
      prev.map((row) => (row.roomId === roomId ? { ...row, exceptionReason: reason } : row))
    );

  const setAllScopes = (scope: string) =>
    setClassScopes((prev) =>
      prev.map((row) => ({
        ...row,
        scope,
        ...(scope === "ALL" ? { allowAllStudents: false, exceptionReason: "" } : {}),
      }))
    );

  // The bulk buttons behave like tabs: only highlighted when every class
  // shares that scope (a mixed selection has no single active tab).
  const activeScope = activeScopeForRows(classScopes);

  const scopeLabel = (scope: string) =>
    scope === "ALL"
      ? t("curriculum.subjectModal.streamAll", { defaultValue: "All students" })
      : scope === "ARTS"
        ? t("curriculum.subjectModal.streamArts", { defaultValue: "Arts only" })
        : t("curriculum.subjectModal.streamScience", { defaultValue: "Science only" });

  const scopeTabClass = (scope: string, active: boolean) => {
    if (!active) {
      return "bg-slate-100 text-slate-600 hover:bg-slate-200 border border-transparent";
    }
    if (scope === "ARTS") return "bg-violet-600 text-white border border-violet-600 shadow-xs";
    if (scope === "SCIENCE") return "bg-teal-600 text-white border border-teal-600 shadow-xs";
    return "bg-slate-700 text-white border border-slate-700 shadow-xs";
  };

  const scopeRowClass = (scope: string) =>
    scope === "ARTS" ? "bg-violet-50/60" : scope === "SCIENCE" ? "bg-teal-50/60" : "";

  const scopeSelectClass = (scope: string) =>
    scope === "ARTS"
      ? "border-violet-200 text-violet-700"
      : scope === "SCIENCE"
        ? "border-teal-200 text-teal-700"
        : "border-slate-200 text-slate-700";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const missingReason = exceptionRowsMissingReason(classScopes);
    if (missingReason.length) {
      setScopeError(
        "Add a reason for every all-students exception before saving."
      );
      return;
    }
    const payload: any = {
      name: formData.name.trim(),
      code: formData.code.trim().toUpperCase(),
      description: formData.description,
      streamScope: formData.streamScope,
    };
    setSaving(true);
    setScopeError("");
    try {
      const saved = await handleUpdateSubject(subject.id, payload);
      if (!saved) return;

      const assignments = scopeAssignmentsToSave(subject.id, classScopes);
      if (assignments.length && school?.id) {
        try {
          await api.put(`/api/schools/${school.id}/subject-class-scopes`, {
            assignments,
          });
        } catch (err: any) {
          // The subject itself was saved; report the stream failure clearly.
          setScopeError(
            err?.message ||
              "Class stream settings could not be saved. Reopen the subject and retry."
          );
          return;
        }
      }
      setShowEditSubjectModal(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FeatureModalShell
      eyebrow={t("curriculum.eyebrow")}
      title={t("curriculum.subjectModal.editTitle")}
      subtitle={t("curriculum.subjectModal.editSubtitle")}
      onClose={() => setShowEditSubjectModal(false)}
    >
      <form id="edit-subject-form" onSubmit={handleSubmit} className="p-8 space-y-5">
        <div className="space-y-1.5">
          <label className={fieldLabel}>
            {t("curriculum.subjectModal.subjectName")}{" "}
            <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className={fieldInput}
            required
          />
        </div>

        <div className="space-y-1.5">
          <label className={fieldLabel}>
            {t("curriculum.subjectModal.subjectCode")}{" "}
            <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={formData.code}
            onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
            className={fieldInput}
            required
          />
          <p className="text-xs text-slate-500 font-medium">{t("curriculum.subjectModal.codeHint")}</p>
        </div>

        <div className="space-y-1.5">
          <label className={fieldLabel}>
            {t("curriculum.subjectModal.availableTo", { defaultValue: "Default availability" })}
          </label>
          <select
            value={formData.streamScope}
            onChange={(e) => setFormData({ ...formData, streamScope: e.target.value })}
            className={fieldInput}
          >
            <option value="ALL">
              {t("curriculum.subjectModal.streamAll", { defaultValue: "All students" })}
            </option>
            <option value="ARTS">
              {t("curriculum.subjectModal.streamArts", { defaultValue: "Arts only" })}
            </option>
            <option value="SCIENCE">
              {t("curriculum.subjectModal.streamScience", { defaultValue: "Science only" })}
            </option>
          </select>
          <p className="text-xs text-slate-500 font-medium">
            {t("curriculum.subjectModal.streamDefaultHint", {
              defaultValue:
                "This only labels the subject and pre-fills Quick Assign. It never removes the subject from a class.",
            })}
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className={fieldLabel}>
              {t("curriculum.subjectModal.streamByClass", {
                defaultValue: "Stream availability by class",
              })}
            </label>
            {classScopes.length > 0 ? (
              <div className="flex gap-1 text-[11px] font-bold">
                {SCOPES.map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setAllScopes(scope)}
                    aria-pressed={activeScope === scope}
                    className={`px-2.5 py-1 rounded-lg transition-colors ${scopeTabClass(
                      scope,
                      activeScope === scope
                    )}`}
                  >
                    {scopeLabel(scope)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {scopesLoading ? (
            <p className="text-xs text-slate-500">{t("common:loading")}</p>
          ) : classScopes.length === 0 ? (
            <p className="text-xs text-slate-500 font-medium">
              {t("curriculum.subjectModal.streamNoClasses", {
                defaultValue:
                  "This subject is not assigned to any class yet. Use Quick Assign Subjects to assign it.",
              })}
            </p>
          ) : (
            <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {classScopes.map((row) => {
                const mismatch = scopeMismatch(row);
                return (
                  <div
                    key={row.roomId}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 transition-colors ${scopeRowClass(row.scope)}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <p className="text-sm font-bold text-slate-800 truncate">{row.label}</p>
                        {row.allowAllStudents ? (
                          <span className="shrink-0 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                            {t("curriculum.subjectModal.streamExceptionBadge", {
                              defaultValue: "Exception",
                            })}
                          </span>
                        ) : null}
                      </div>
                      <p className={`text-[11px] ${mismatch ? "text-rose-600 font-semibold" : "text-slate-500"}`}>
                        {row.classStream
                          ? `${t("pages:students.stream", { defaultValue: "Stream" })}: ${row.classStream}`
                          : t("curriculum.subjectModal.noSingleClassStream", {
                              defaultValue: "No single class stream (mixed or streams off)",
                            })}
                        {!row.stored ? " · default" : ""}
                        {mismatch ? " · conflicts with the class stream" : ""}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-end">
                      <select
                        value={row.scope}
                        onChange={(e) => setRowScope(row.roomId, e.target.value)}
                        className={`sm:w-40 px-3 py-2 rounded-xl border bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-indigo-500 ${scopeSelectClass(row.scope)}`}
                      >
                        <option value="ALL">
                          {t("curriculum.subjectModal.streamAll", { defaultValue: "All students" })}
                        </option>
                        <option value="ARTS">Arts</option>
                        <option value="SCIENCE">Science</option>
                      </select>
                      {row.scope !== "ALL" ? (
                        <div className="flex flex-col gap-1 sm:w-56">
                          <label className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-600">
                            <input
                              type="checkbox"
                              checked={Boolean(row.allowAllStudents)}
                              onChange={(e) => setRowException(row.roomId, e.target.checked)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                            />
                            {t("curriculum.subjectModal.streamException", {
                              defaultValue: "Include all students (exception)",
                            })}
                          </label>
                          {row.allowAllStudents ? (
                            <input
                              value={row.exceptionReason || ""}
                              maxLength={500}
                              onChange={(e) =>
                                setRowExceptionReason(row.roomId, e.target.value)
                              }
                              placeholder={t("curriculum.subjectModal.streamExceptionReason", {
                                defaultValue: "Reason (required)",
                              })}
                              className="w-full rounded-lg border border-amber-200 bg-amber-50/60 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {scopeError ? (
            <p className="text-xs font-semibold text-rose-600">{scopeError}</p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label className={fieldLabel}>{t("common:description")}</label>
          <textarea
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            placeholder={t("curriculum.subjectModal.descriptionPlaceholder")}
            className={`${fieldInput} resize-none h-28 font-medium`}
          />
        </div>
      </form>
      <div className="px-8 pb-8 flex gap-3">
        <button
          type="button"
          onClick={() => setShowEditSubjectModal(false)}
          className="flex-1 px-5 py-3 border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 text-sm"
        >
          {t("common:cancel")}
        </button>
        <button
          type="submit"
          form="edit-subject-form"
          disabled={submitting || saving}
          className="flex-1 px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm disabled:opacity-50"
        >
          {submitting || saving ? t("common:saving") : t("common:save")}
        </button>
      </div>
    </FeatureModalShell>
  );
}
