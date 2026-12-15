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
  buildClassScopeRows,
  exceptionRowsMissingReason,
  scopeAssignmentsToSave,
  type ClassScopeRow,
} from "../lib/classStreamScopes";
import { SubjectClassStreamEditor } from "./SubjectClassStreamEditor";

export type EditSubjectModalProps = {
  subject: any | null;
  handleUpdateSubject: (id: string, data: any) => Promise<boolean>;
  setShowEditSubjectModal: (v: boolean) => void;
  submitting?: boolean;
};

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
  const [attemptedSave, setAttemptedSave] = useState(false);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAttemptedSave(true);
    const missingReason = exceptionRowsMissingReason(classScopes);
    if (missingReason.length) {
      setScopeError(
        t("curriculum.subjectModal.streamExceptionMissingReasonSummary", {
          defaultValue:
            "Add a reason for every all-students exception before saving.",
        })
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
      <form id="edit-subject-form" onSubmit={handleSubmit} className="p-5 sm:p-8 space-y-5">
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

        <SubjectClassStreamEditor
          rows={classScopes}
          loading={scopesLoading}
          error={scopeError}
          attemptedSave={attemptedSave}
          onSetRowScope={setRowScope}
          onSetRowException={setRowException}
          onSetRowExceptionReason={setRowExceptionReason}
          onSetAllScopes={setAllScopes}
        />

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
      <div className="px-5 sm:px-8 pb-8 flex gap-3">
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
