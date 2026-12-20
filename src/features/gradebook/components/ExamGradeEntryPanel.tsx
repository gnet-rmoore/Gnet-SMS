import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { gradebookApi } from "../api";
import { GradebookSheet, type GradebookRow } from "./GradebookSheet";
import { useGradebookAutosave } from "../hooks/useGradebookAutosave";
import {
  mergeLocalOverServer,
  type LocalGradeCell,
} from "../lib/gradebookLocalStore";
import { confirmAction } from "../../../lib/swal";

/** Shared exam grade entry used by Gradebook hub and Exam Details. */
export function ExamGradeEntryPanel({
  schoolId,
  examId,
  examTitle,
  examComponentId,
  classId,
  className,
  subjectId,
  subjectName,
  onBack,
  showToast,
}: {
  schoolId: string;
  examId: string;
  examTitle: string;
  examComponentId?: string | null;
  classId: string;
  className?: string;
  subjectId: string;
  subjectName?: string;
  onBack?: () => void;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const [rows, setRows] = useState<GradebookRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** Activity column these exam marks belong to (G-04 SPA half). */
  const [structureColumnId, setStructureColumnId] = useState<string | null>(null);
  /** Server updatedAt per student, kept for the local-draft merge (R-08). */
  const serverUpdatedAtRef = React.useRef(new Map<string, string | null>());
  /** Merge the local draft once per scope, not on every rows refresh (R-10). */
  const mergedScopeRef = React.useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const grades = await gradebookApi.fetchExamGrades(examId, classId);
      const server = (Array.isArray(grades) ? grades : []).map((g: any) => ({
        studentId: g.studentId,
        student: g.student || { name: t("gradebook.studentFallback"), email: "" },
        grade: g.grade as number | null,
        status: g.status || "DRAFT",
        isLocked: Boolean(g.isLocked),
        feedback: g.feedback,
        updatedAt: g.updatedAt,
      }));
      serverUpdatedAtRef.current = new Map(
        server.map((r) => [r.studentId, r.updatedAt ?? null])
      );
      // Resolve the activity column so saves never create parallel null-column
      // rows. The server validates the id and caps the score at its max.
      if (examComponentId) {
        try {
          const structure = await gradebookApi.fetchAssessmentGrades(schoolId, {
            classId,
            examComponentId,
            subjectId,
          });
          const columns: any[] = structure?.assessment?.gradebookStructure || [];
          const examColumn =
            columns.find((column) =>
              String(column.componentType || "").toUpperCase().includes("EXAM")
            ) ||
            columns[columns.length - 1] ||
            null;
          setStructureColumnId(examColumn?.id ?? null);
        } catch {
          setStructureColumnId(null);
        }
      } else {
        setStructureColumnId(null);
      }
      setRows(
        server.map((r) => ({
          studentId: r.studentId,
          student: r.student,
          grade: r.grade,
          status: r.status,
          isLocked: r.isLocked,
          feedback: r.feedback,
        }))
      );
    } catch (err: any) {
      showToast(err?.message || t("gradebook.toast.loadFailed"), "error");
    } finally {
      setLoading(false);
    }
  }, [examId, classId, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const scope = {
    schoolId,
    examId,
    classId,
    subjectId,
    examComponentId: examComponentId || null,
  };

  const syncDraft = useCallback(
    async (entries: LocalGradeCell[]) => {
      const result = await gradebookApi.bulkExamGrades(examId, {
        classId,
        subjectId,
        status: "DRAFT",
        examComponentId: examComponentId || null,
        structureColumnId,
        entries,
      });
      const failed = Array.isArray((result as any)?.failed) ? (result as any).failed : [];
      if (failed.length) {
        // Never report a clean save when rows failed: the hook keeps them
        // dirty, retries with backoff and blocks submit (R-09).
        throw Object.assign(new Error(`${failed.length} mark(s) did not save`), {
          failed,
        });
      }
    },
    [examId, classId, subjectId, examComponentId, structureColumnId]
  );

  const autosave = useGradebookAutosave({
    scope,
    entries: rows.map((r) => ({ studentId: r.studentId, grade: r.grade })),
    enabled: !loading && rows.length > 0,
    syncDraft,
  });

  useEffect(() => {
    if (loading || !rows.length) return;
    // One merge per scope: `rows` changes on every keystroke, and re-merging
    // would resurrect stale local values over fresh server ones (R-10).
    const scopeId = `${classId}:${examId}:${examComponentId || ""}:${subjectId}`;
    if (mergedScopeRef.current === scopeId) return;
    mergedScopeRef.current = scopeId;

    const local = autosave.readLocal();
    if (!local) return;
    const merged = mergeLocalOverServer(
      rows.map((r) => ({
        studentId: r.studentId,
        grade: r.grade,
        updatedAt: serverUpdatedAtRef.current.get(r.studentId) ?? null,
      })),
      local
    );
    if (merged.conflicts.length) {
      showToast(
        t("gradebook.toast.localDraftStale", {
          defaultValue:
            "Some unsaved local edits were older than the server and were discarded.",
        }),
        "info"
      );
    }
    if (!merged.usedLocal) return;
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        grade: merged.entries.has(r.studentId)
          ? merged.entries.get(r.studentId)!
          : r.grade,
      }))
    );
  }, [
    loading,
    rows,
    classId,
    examId,
    examComponentId,
    subjectId,
    autosave,
    showToast,
    t,
  ]);

  const onChangeGrade = (studentId: string, grade: number | null) => {
    setRows((prev) =>
      prev.map((r) => (r.studentId === studentId ? { ...r, grade } : r))
    );
    autosave.onEdit();
  };

  const onSubmit = async () => {
    if (autosave.failedStudentIds.length) {
      showToast(
        t("gradebook.toast.unsavedFailures", {
          defaultValue:
            "Some marks have not saved yet. Wait for the retry or sync now before submitting.",
        }),
        "error"
      );
      return;
    }
    const empty = rows.filter(
      (r) =>
        !r.isLocked &&
        r.status !== "SUBMITTED" &&
        r.status !== "ACCEPTED" &&
        (r.grade === null || r.grade === undefined)
    );
    const ok = await confirmAction({
      title: empty.length
        ? t("gradebook.confirm.emptyScoresTitle")
        : t("gradebook.confirm.submitTitle"),
      text: empty.length
        ? t("gradebook.confirm.emptyScoresText", { count: empty.length })
        : t("gradebook.confirm.submitText"),
      confirmText: empty.length ? t("gradebook.confirm.emptyScoresConfirm") : t("common:submit"),
    });
    if (!ok) return;
    setSubmitting(true);
    try {
      await autosave.flush();
      const editable = rows.filter(
        (r) =>
          !r.isLocked && r.status !== "SUBMITTED" && r.status !== "ACCEPTED"
      );
      const result = await gradebookApi.bulkExamGrades(examId, {
        classId,
        subjectId,
        status: "SUBMITTED",
        examComponentId: examComponentId || null,
        structureColumnId,
        entries: editable.map((r) => ({
          studentId: r.studentId,
          grade: r.grade,
        })),
      });
      const failed = Array.isArray(result?.failed) ? result.failed : [];
      if (failed.length) {
        showToast(
          `${failed.length} mark(s) were not submitted: ${failed[0]?.error || ""}`,
          "error"
        );
      } else {
        autosave.clearLocal();
        showToast(t("gradebook.toast.submitted"), "success");
      }
      await load();
    } catch (err: any) {
      showToast(err?.message || t("gradebook.toast.submitFailed"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="h-64 rounded-[32px] bg-slate-100 animate-pulse" />;
  }

  return (
    <GradebookSheet
      title={examTitle}
      subtitle={`${className || t("gradebook.classFallback")}${subjectName ? ` · ${subjectName}` : ""}`}
      rows={rows}
      onChangeGrade={onChangeGrade}
      syncStatus={autosave.status}
      lastSavedAt={autosave.lastSavedAt}
      errorMessage={autosave.errorMessage}
      onSyncNow={() => void autosave.flush()}
      onSubmit={() => void onSubmit()}
      onBack={onBack}
      submitting={submitting}
      errorStudentIds={autosave.failedStudentIds}
    />
  );
}
