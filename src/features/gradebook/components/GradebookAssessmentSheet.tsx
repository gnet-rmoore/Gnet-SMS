import React, { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LayoutGrid,
  Keyboard,
  Link2,
  Sparkles,
  Users,
  CheckCircle2,
  Search,
  Filter,
  Lock,
  AlertTriangle,
} from "lucide-react";
import { motion } from "motion/react";
import type { SyncStatus } from "../hooks/useGradebookAutosave";
import { MatrixScrollHint, SMS_SHADOW_SURFACE } from "../../../components/ui";
import { UserAvatar } from "../../../components/UserAvatar";
import {
  defaultMaxScoreForColumn,
  type AssessmentStructureColumn,
  type AssessmentStructureSource,
} from "../../../lib/assessmentStructure";
import { letterFromScore, type GradeLegendLike } from "../../../lib/gradeLegend";
import type { AssessmentGradeCell, AssessmentGradeRow } from "../api";
import { columnsForStudentRow } from "../lib/rowColumns";
import { isMissingGrade } from "../lib/missingGrades";
import { isStreamScopedGradebook } from "../lib/streamTabs";
import { computeRowRollup } from "../lib/rowRollup";
import { GradebookToolbar } from "./GradebookToolbar";
import { GradebookScoreInput } from "./GradebookScoreInput";
import {
  gradebookPanelClass,
  gradebookStickyColClass,
  gradebookStickyHeadClass,
} from "./gradebookUi";

export type GradebookAssessmentSheetProps = {
  title: string;
  subtitle?: string;
  assessmentLabel: string;
  periodLabel: string;
  columns: AssessmentStructureColumn[];
  rows: AssessmentGradeRow[];
  legends?: GradeLegendLike[];
  structureSource?: AssessmentStructureSource;
  /** True only when the assessment has its own structure override. */
  structureCustom?: boolean;
  /** When true the school has Arts/Science streams enabled. */
  streamEnforcement?: boolean;
  /** Column set per stream (from the assessment payload). */
  streamStructures?: Record<string, AssessmentStructureColumn[]>;
  onAssignMissing?: () => void;
  /** Stream tab from the URL (?stream=ARTS). */
  initialStream?: string | null;
  onStreamChange?: (stream: "ARTS" | "SCIENCE" | null) => void;
  /** The class's own stream (single-stream rooms). */
  classStream?: string | null;
  /** Effective subject scope for this class-subject pair. */
  subjectStreamScope?: string;
  subjectStreamScopeApplies?: boolean;
  subjectStreamException?: boolean;
  excludedStudents?: { count: number; byStream: Record<string, number> };
  /** Marks stored outside the subject's assigned structure (legacy data). */
  legacyStructureMarks?: { count: number; columnIds: string[] } | null;
  showLetterPreview?: boolean;
  onChangeGrade: (
    studentId: string,
    structureColumnId: string,
    grade: number | null
  ) => void;
  onToggleIncomplete?: (studentId: string, structureColumnId: string) => void;
  cellEditable?: (
    studentId: string,
    columnId: string,
    cell: AssessmentGradeCell | undefined
  ) => boolean;
  /** Human reason for a disabled cell (tooltip). */
  cellLockReason?: (
    studentId: string,
    columnId: string,
    cell: AssessmentGradeCell | undefined
  ) => string | null;
  /** Closed submission window (teachers only). */
  submissionWindowBlocked?: boolean;
  submissionWindowState?: string | null;
  grantBanner?: string | null;
  syncStatus: SyncStatus;
  lastSavedAt?: string | null;
  errorMessage?: string | null;
  onSyncNow: () => void;
  onSubmit: () => void;
  onBack?: () => void;
  submitting?: boolean;
};

function canEdit(cell: AssessmentGradeCell | undefined) {
  if (!cell) return true;
  if (cell.isLocked) return false;
  if (cell.status === "SUBMITTED" || cell.status === "ACCEPTED") return false;
  return true;
}

function letterTone(letter: string): string {
  if (letter.startsWith("A")) return "bg-emerald-50 text-emerald-700 border-emerald-100";
  if (letter.startsWith("B")) return "bg-indigo-50 text-indigo-700 border-indigo-100";
  if (letter.startsWith("C")) return "bg-amber-50 text-amber-800 border-amber-100";
  if (letter.startsWith("D")) return "bg-orange-50 text-orange-800 border-orange-100";
  if (letter === "F") return "bg-rose-50 text-rose-700 border-rose-100";
  return "bg-slate-100 text-slate-600 border-slate-200";
}

function StructureSourceBadge({
  source,
  custom,
  t,
}: {
  source?: AssessmentStructureSource;
  custom?: boolean;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  if (!source) return null;
  const isCustom = source === "assessment" && custom !== false;
  const isFallback = source === "assessment" && custom === false;
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg ${
        isCustom
          ? "bg-indigo-100 text-indigo-800"
          : isFallback
            ? "bg-amber-100 text-amber-800"
            : "bg-white/10 text-white border border-white/20"
      }`}
    >
      {isCustom ? <Sparkles className="w-3 h-3" /> : <Link2 className="w-3 h-3" />}
      {isCustom
        ? t("gradebook.structureCustom", { defaultValue: "Custom structure" })
        : isFallback
          ? t("gradebook.structureFallback", { defaultValue: "Assessment columns" })
          : t("gradebook.structureSchool", { defaultValue: "School template" })}
    </span>
  );
}

export function GradebookAssessmentSheet({
  title,
  subtitle,
  assessmentLabel,
  periodLabel,
  columns,
  rows,
  legends,
  structureSource,
  structureCustom,
  streamEnforcement,
  streamStructures,
  onAssignMissing,
  initialStream,
  onStreamChange,
  classStream,
  subjectStreamScope,
  subjectStreamScopeApplies,
  subjectStreamException,
  excludedStudents,
  legacyStructureMarks,
  showLetterPreview = true,
  onChangeGrade,
  onToggleIncomplete,
  cellEditable,
  cellLockReason,
  submissionWindowBlocked,
  submissionWindowState,
  grantBanner,
  syncStatus,
  lastSavedAt,
  errorMessage,
  onSyncNow,
  onSubmit,
  onBack,
  submitting,
}: GradebookAssessmentSheetProps) {
  const { t } = useTranslation(["pages", "common"]);
  const inputRefs = useRef<
    Record<
      string,
      { card?: HTMLInputElement | null; table?: HTMLInputElement | null }
    >
  >({});
  const [activeColumnId, setActiveColumnId] = useState(columns[0]?.id || "");
  const [studentQuery, setStudentQuery] = useState("");
  const [showMissingOnly, setShowMissingOnly] = useState(false);

  // --- Arts/Science stream tabs (only for an Arts- or Science-scoped subject) ---
  // A school can enforce streams while a subject is open to everyone; that
  // subject keeps a single table instead of being split into empty tabs.
  const streamScoped = isStreamScopedGradebook({
    streamEnforcement,
    subjectStreamScope,
    subjectStreamScopeApplies,
    subjectStreamException,
  });
  type StreamTab = "ARTS" | "SCIENCE";
  const normalizeTab = (value?: string | null): StreamTab | null => {
    const key = String(value ?? "").trim().toUpperCase();
    return key === "ARTS" || key === "SCIENCE" ? key : null;
  };
  const [streamTabChoice, setStreamTabChoice] = useState<StreamTab | null>(
    normalizeTab(initialStream)
  );

  const streamCounts = useMemo(() => {
    const counts = { ARTS: 0, SCIENCE: 0, NEEDS: 0 };
    for (const row of rows) {
      if (row.needsStream) counts.NEEDS++;
      else if (row.stream === "ARTS") counts.ARTS++;
      else if (row.stream === "SCIENCE") counts.SCIENCE++;
    }
    return counts;
  }, [rows]);

  const defaultStreamTab: StreamTab =
    normalizeTab(classStream) ||
    (streamCounts.ARTS > 0 && streamCounts.SCIENCE === 0
      ? "ARTS"
      : streamCounts.SCIENCE > 0 && streamCounts.ARTS === 0
        ? "SCIENCE"
        : "ARTS");
  const activeStreamTab: StreamTab = streamTabChoice ?? defaultStreamTab;

  const streamRows = useMemo(() => {
    if (!streamScoped) return rows;
    return rows.filter((row) => !row.needsStream && row.stream === activeStreamTab);
  }, [rows, streamScoped, activeStreamTab]);

  const tabColumns = useMemo(() => {
    if (!streamScoped) return columns;
    const track = streamStructures?.[activeStreamTab];
    if (track?.length) return track;
    // Empty stream: do not borrow the other stream's columns (or its weights).
    return streamRows.length ? columns : [];
  }, [columns, streamScoped, activeStreamTab, streamStructures, streamRows]);

  const activeColumns = useMemo(
    () => tabColumns.filter((c) => c.isActive !== false),
    [tabColumns]
  );

  /**
   * Students whose own structure columns do not appear in the merged header:
   * every cell would render as "–". Surface it instead of looking uneditable.
   */
  const unmatchedStructureRows = useMemo(() => {
    const headerIds = new Set(activeColumns.map((column) => column.id));
    return streamRows.filter(
      (row) =>
        Array.isArray(row.structureColumnIds) &&
        row.structureColumnIds.length > 0 &&
        !row.structureColumnIds.some((id) => headerIds.has(id))
    );
  }, [streamRows, activeColumns]);

  /** Active columns that apply to one student (its stream structure). */
  const columnsForRow = React.useCallback(
    (row: AssessmentGradeRow) =>
      columnsForStudentRow(
        row,
        activeColumns,
        streamEnforcement ? streamStructures : undefined,
        Boolean(streamEnforcement)
      ),
    [streamEnforcement, streamStructures, activeColumns]
  );

  const weightTotal = useMemo(() => {
    // An All-students subject shows the union of every stream structure in
    // the header. Show the weight of one representative student so it never
    // reads as 200% (same rule the old All tab used).
    const cols =
      streamEnforcement && !streamScoped && rows[0]
        ? columnsForRow(rows[0])
        : activeColumns;
    return cols.reduce((s, c) => s + Number(c.weightPct || 0), 0);
  }, [activeColumns, streamEnforcement, streamScoped, rows, columnsForRow]);

  const rowTotals = useMemo(() => {
    return rows.map((row) => {
      const blocked = Boolean(streamScoped && row.needsStream);
      const rollup = computeRowRollup(row.cells, columnsForRow(row), blocked);
      const letter =
        rollup.total != null ? letterFromScore(rollup.total, legends, "CLASS") : "—";
      return { studentId: row.studentId, ...rollup, letter };
    });
  }, [rows, columnsForRow, streamScoped, legends]);

  const totalsMap = useMemo(
    () => new Map(rowTotals.map((r) => [r.studentId, r])),
    [rowTotals]
  );

  const filledCount = useMemo(() => {
    let n = 0;
    for (const row of streamRows) {
      for (const col of columnsForRow(row)) {
        const g = row.cells[col.id]?.grade;
        if (g !== null && g !== undefined) n++;
      }
    }
    return n;
  }, [streamRows, columnsForRow]);

  const totalCells = useMemo(
    () => streamRows.reduce((sum, row) => sum + columnsForRow(row).length, 0),
    [streamRows, columnsForRow]
  );
  const progressPct = totalCells > 0 ? Math.round((filledCount / totalCells) * 100) : 0;

  const columnFillCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const col of activeColumns) {
      let n = 0;
      for (const row of streamRows) {
        if (!columnsForRow(row).some((c) => c.id === col.id)) continue;
        const g = row.cells[col.id]?.grade;
        if (g !== null && g !== undefined) n++;
      }
      counts.set(col.id, n);
    }
    return counts;
  }, [streamRows, activeColumns, columnsForRow]);

  const visibleRows = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    return streamRows.filter((row) => {
      if (q && !row.student.name.toLowerCase().includes(q)) return false;
      if (!showMissingOnly) return true;
      return columnsForRow(row).some((col) =>
        isMissingGrade(row.cells[col.id]?.grade)
      );
    });
  }, [streamRows, studentQuery, showMissingOnly, columnsForRow]);

  /** Missing cells in the current tab, for the filter button badge. */
  const missingGradeCount = useMemo(
    () =>
      streamRows.reduce(
        (sum, row) =>
          sum +
          columnsForRow(row).filter((col) => isMissingGrade(row.cells[col.id]?.grade))
            .length,
        0
      ),
    [streamRows, columnsForRow]
  );

  const focusCell = (studentId: string, columnId: string) => {
    const refs = inputRefs.current[`${studentId}:${columnId}`];
    const input = [refs?.card, refs?.table].find(
      (candidate) => candidate && candidate.getClientRects().length > 0
    );
    input?.focus();
    input?.select();
  };

  const moveInGrid = (
    studentId: string,
    columnId: string,
    direction: "up" | "down" | "left" | "right"
  ) => {
    const rowIndex = visibleRows.findIndex((row) => row.studentId === studentId);
    if (rowIndex < 0) return;
    const columnIndex = columnsForRow(visibleRows[rowIndex]).findIndex(
      (column) => column.id === columnId
    );
    if (columnIndex < 0) return;

    const cellIsEditable = (r: number, c: number) => {
      const row = visibleRows[r];
      if (!row) return false;
      const columns = columnsForRow(row);
      const column = columns[c];
      if (!column) return false;
      const cell = row.cells[column.id];
      return cellEditable
        ? cellEditable(row.studentId, column.id, cell)
        : canEdit(cell);
    };

    if (direction === "up" || direction === "down") {
      const step = direction === "up" ? -1 : 1;
      for (let r = rowIndex + step; r >= 0 && r < visibleRows.length; r += step) {
        const columns = columnsForRow(visibleRows[r]);
        // Keep the same logical column when the row has it, else clamp.
        const c = Math.min(columnIndex, columns.length - 1);
        if (c >= 0 && cellIsEditable(r, c)) {
          focusCell(visibleRows[r].studentId, columns[c].id);
          return;
        }
      }
      return;
    }

    // Horizontal movement flows across row boundaries (never wraps inside
    // the same row, which could loop forever on a row with no editable cell).
    const step = direction === "left" ? -1 : 1;
    let r = rowIndex;
    let c = columnIndex + step;
    for (let guard = 0; guard < 10000; guard += 1) {
      if (r < 0 || r >= visibleRows.length) return;
      const columns = columnsForRow(visibleRows[r]);
      if (c < 0) {
        r -= 1;
        c = r >= 0 ? columnsForRow(visibleRows[r]).length - 1 : -1;
        continue;
      }
      if (c >= columns.length) {
        r += 1;
        c = 0;
        continue;
      }
      if (cellIsEditable(r, c)) {
        focusCell(visibleRows[r].studentId, columns[c].id);
        return;
      }
      c += step;
    }
  };

  const renderScoreCell = (
    row: AssessmentGradeRow,
    col: AssessmentStructureColumn,
    layout: "table" | "card"
  ) => {
    const appliesToRow =
      !streamEnforcement ||
      !row.structureColumnIds?.length ||
      row.structureColumnIds.includes(col.id);
    if (!appliesToRow) {
      return layout === "table" ? (
        <td
          key={col.id}
          className="p-2 sm:p-2.5 text-center border-r border-slate-100/80 text-slate-300"
          title={t("gradebook.notInStream", {
            defaultValue: "This column is not part of the student's stream",
          })}
        >
          –
        </td>
      ) : (
        <div
          key={col.id}
          title={t("gradebook.notInStream", {
            defaultValue: "This column is not part of the student's stream",
          })}
          className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-3 text-center text-xs font-bold text-slate-300"
        >
          –
        </div>
      );
    }
    const cell = row.cells[col.id] || {
      grade: null,
      status: "DRAFT",
      isLocked: false,
      isIncomplete: false,
      incompleteNote: null,
      entryId: null,
    };
    // In a mixed-stream table the header column comes from the merged list;
    // use this student's own copy so max/weight match their stream.
    const rowColumn =
      (streamEnforcement && row.stream
        ? columnsForRow(row).find((c) => c.id === col.id)
        : undefined) ?? col;
    const editable =
      !(streamScoped && row.needsStream)
        ? cellEditable
          ? cellEditable(row.studentId, col.id, cell)
          : canEdit(cell)
        : false;
    const isActive = col.id === activeColumnId;
    const locked = !editable;
    const lockReason = locked
      ? cellLockReason?.(row.studentId, col.id, cell) || null
      : null;
    const maxScore = defaultMaxScoreForColumn(rowColumn);
    // When the missing filter is on, point at every empty/zero cell.
    const missingHighlight = showMissingOnly && isMissingGrade(cell.grade);

    if (layout === "card") {
      return (
        <div
          key={col.id}
          title={lockReason || undefined}
          className={`rounded-2xl border p-3 space-y-2 transition-colors ${
            isActive
              ? "border-indigo-300 bg-indigo-50/50 ring-1 ring-indigo-200"
              : "border-slate-200 bg-white"
          } ${locked ? "opacity-75" : ""} ${
            missingHighlight ? "!border-amber-300 !bg-amber-50/70" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-mono font-extrabold uppercase text-slate-900">
                {col.shortCode || col.code}
              </p>
              <p className="text-xs text-slate-500 truncate">{col.label || col.name}</p>
            </div>
            <span className="text-xs font-bold text-slate-400 shrink-0">
              /{maxScore} · {rowColumn.weightPct}%
            </span>
          </div>
          <GradebookScoreInput
            value={cell.grade}
            maxScore={maxScore}
            disabled={!editable || maxScore <= 0}
            active={isActive}
            compact
            ariaLabel={`${row.student.name} ${col.label || col.shortCode}`}
            onFocus={() => setActiveColumnId(col.id)}
            onChange={(v) => onChangeGrade(row.studentId, col.id, v)}
            onMoveDown={() => moveInGrid(row.studentId, col.id, "down")}
            onMoveUp={() => moveInGrid(row.studentId, col.id, "up")}
            onMoveLeft={() => moveInGrid(row.studentId, col.id, "left")}
            onMoveRight={() => moveInGrid(row.studentId, col.id, "right")}
            inputRef={(el) => {
              const key = `${row.studentId}:${col.id}`;
              inputRefs.current[key] = { ...inputRefs.current[key], [layout]: el };
            }}
          />
          {onToggleIncomplete && (
            <button
              type="button"
              disabled={!editable && !cell.isIncomplete}
              onClick={() => onToggleIncomplete(row.studentId, col.id)}
              className={`w-full min-h-[36px] text-xs font-bold uppercase tracking-wide rounded-xl ${
                cell.isIncomplete
                  ? "bg-amber-100 text-amber-800"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              {cell.isIncomplete
                ? t("gradebook.markedIncomplete", { defaultValue: "Incomplete" })
                : t("gradebook.markIncomplete", { defaultValue: "Mark incomplete" })}
            </button>
          )}
        </div>
      );
    }

    return (
      <td
        key={col.id}
        title={lockReason || undefined}
        className={`p-2 sm:p-2.5 text-center border-r border-slate-100/80 transition-colors ${
          isActive ? "bg-indigo-50/40" : ""
        } ${locked ? "bg-slate-50/50" : ""} ${
          missingHighlight ? "!bg-amber-50" : ""
        }`}
      >
        <div className="inline-flex flex-col items-center gap-1.5">
          <GradebookScoreInput
            value={cell.grade}
            maxScore={maxScore}
            disabled={!editable || maxScore <= 0}
            active={isActive}
            compact
            ariaLabel={`${row.student.name} ${col.label || col.shortCode}`}
            onFocus={() => setActiveColumnId(col.id)}
            onChange={(v) => onChangeGrade(row.studentId, col.id, v)}
            onMoveDown={() => moveInGrid(row.studentId, col.id, "down")}
            onMoveUp={() => moveInGrid(row.studentId, col.id, "up")}
            onMoveLeft={() => moveInGrid(row.studentId, col.id, "left")}
            onMoveRight={() => moveInGrid(row.studentId, col.id, "right")}
            inputRef={(el) => {
              const key = `${row.studentId}:${col.id}`;
              inputRefs.current[key] = { ...inputRefs.current[key], table: el };
            }}
          />
          {onToggleIncomplete && (
            <button
              type="button"
              title={t("gradebook.toggleIncomplete", { defaultValue: "Mark incomplete" })}
              disabled={!editable && !cell.isIncomplete}
              onClick={() => onToggleIncomplete(row.studentId, col.id)}
              className={`min-h-[28px] px-2 text-xs font-bold uppercase tracking-wide rounded-lg ${
                cell.isIncomplete
                  ? "bg-amber-100 text-amber-800"
                  : "bg-slate-100 text-slate-400"
              }`}
            >
              I
            </button>
          )}
        </div>
      </td>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5 pb-28 md:pb-0"
    >
      <GradebookToolbar
        title={title}
        subtitle={subtitle}
        grantBanner={grantBanner}
        syncStatus={syncStatus}
        lastSavedAt={lastSavedAt}
        errorMessage={errorMessage}
        onSyncNow={onSyncNow}
        onSubmit={onSubmit}
        onBack={onBack}
        submitting={submitting}
        submitLabel={t("gradebook.submitAssessment", { defaultValue: "Submit assessment" })}
      />

      {streamEnforcement && rows.length > 0 ? (
        <div className="space-y-2">
          {streamScoped ? (
            <div className="flex flex-wrap items-center gap-2">
              {(["ARTS", "SCIENCE"] as const).map((key) => {
                const selected = activeStreamTab === key;
                const count = key === "ARTS" ? streamCounts.ARTS : streamCounts.SCIENCE;
                const tone =
                  key === "ARTS"
                    ? selected
                      ? "bg-violet-600 text-white border-violet-600"
                      : "bg-violet-50 text-violet-700 border-violet-100 hover:border-violet-300"
                    : selected
                      ? "bg-teal-600 text-white border-teal-600"
                      : "bg-teal-50 text-teal-700 border-teal-100 hover:border-teal-300";
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setStreamTabChoice(key);
                      setActiveColumnId("");
                      onStreamChange?.(key);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-colors ${tone}`}
                  >
                    {key === "ARTS" ? "Arts" : "Science"}
                    <span className="ml-1.5 font-mono opacity-80">{count}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-bold">
              {t("gradebook.subjectScope", { defaultValue: "Subject" })}:{" "}
              {!subjectStreamScopeApplies
                ? t("gradebook.subjectScopeAll", { defaultValue: "All students" })
                : subjectStreamException
                  ? t("gradebook.subjectScopeException", {
                      scope: subjectStreamScope === "SCIENCE" ? "Science" : "Arts",
                      defaultValue: "{{scope}} · All students (exception)",
                    })
                  : subjectStreamScope === "ARTS"
                    ? t("gradebook.subjectScopeArts", { defaultValue: "Arts only" })
                    : subjectStreamScope === "SCIENCE"
                      ? t("gradebook.subjectScopeScience", { defaultValue: "Science only" })
                      : t("gradebook.subjectScopeAll", { defaultValue: "All students" })}
            </span>
            {streamScoped && excludedStudents?.count ? (
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 font-bold">
                {t("gradebook.excludedByStream", {
                  count: excludedStudents.count,
                  defaultValue: "{{count}} student(s) excluded by stream",
                })}
              </span>
            ) : null}
            {legacyStructureMarks?.count ? (
              <span
                className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 font-bold"
                title={(legacyStructureMarks.columnIds || []).join(", ")}
              >
                {t("gradebook.legacyStructureMarks", {
                  count: legacyStructureMarks.count,
                  defaultValue:
                    "{{count}} stored mark(s) outside this subject's stream structure - review them in Grade Records",
                })}
              </span>
            ) : null}
          </div>
          {streamScoped && streamCounts.NEEDS > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="text-xs font-medium text-amber-800">
                {t("gradebook.needsStreamHint", {
                  count: streamCounts.NEEDS,
                  defaultValue:
                    "{{count}} student(s) have no stream yet and are not shown in either table. Assign a stream to start grading them.",
                })}
              </p>
              {onAssignMissing ? (
                <button
                  type="button"
                  onClick={onAssignMissing}
                  className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-white border border-amber-200 text-amber-800 hover:bg-amber-100 transition-colors"
                >
                  {t("gradebook.assignMissingStream", { defaultValue: "Assign missing stream" })}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {submissionWindowBlocked ? (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            The submission window is{" "}
            {String(submissionWindowState || "").toLowerCase() || "closed"}. Only
            reopened or granted marks can be edited right now.
          </p>
        </div>
      ) : null}

      {unmatchedStructureRows.length ? (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            {unmatchedStructureRows.length} student
            {unmatchedStructureRows.length === 1 ? "" : "s"} have grade columns that
            are not part of this assessment&apos;s structure (
            {unmatchedStructureRows
              .slice(0, 3)
              .map((row) => row.student.name)
              .join(", ")}
            {unmatchedStructureRows.length > 3 ? "…" : ""}). Their cells cannot be
            edited until the structure is migrated.
          </p>
        </div>
      ) : null}

      {/* Executive context band */}
      <div
        className={`rounded-[32px] overflow-hidden border border-slate-800 ${SMS_SHADOW_SURFACE}`}
      >
        <div className="bg-gradient-to-br from-slate-950 to-slate-900 px-5 sm:px-8 py-5 sm:py-6">
          <div className="flex flex-col lg:flex-row lg:items-center gap-4 lg:gap-6">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="w-11 h-11 rounded-2xl bg-white/10 text-indigo-300 flex items-center justify-center shrink-0">
                <LayoutGrid className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  {periodLabel}
                </p>
                <h3 className="text-lg sm:text-xl font-extrabold tracking-tight text-white mt-0.5 break-words">
                  {assessmentLabel}
                </h3>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <StructureSourceBadge source={structureSource} custom={structureCustom} t={t} />
                  <span className="text-xs font-medium text-slate-400">
                    {activeColumns.length}{" "}
                    {t("gradebook.activityColumnsShort", { defaultValue: "columns" })}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 lg:gap-4">
              <div className="rounded-2xl bg-white/5 border border-white/10 px-4 py-3 min-w-[7rem]">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <Users className="w-3 h-3" />
                  {t("common:students", { defaultValue: "Students" })}
                </p>
                <p className="text-2xl font-extrabold font-mono text-white mt-1">{rows.length}</p>
              </div>
              <div className="rounded-2xl bg-white/5 border border-white/10 px-4 py-3 min-w-[7rem]">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  {t("gradebook.progress", { defaultValue: "Progress" })}
                </p>
                <p className="text-2xl font-extrabold font-mono text-white mt-1">{progressPct}%</p>
              </div>
              <div className="rounded-2xl bg-white/5 border border-white/10 px-4 py-3 min-w-[7rem]">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  {t("gradebook.weights", { defaultValue: "Weights" })}
                </p>
                <p
                  className={`text-2xl font-extrabold font-mono mt-1 ${
                    Math.abs(weightTotal - 100) < 0.01 ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  {weightTotal}%
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-indigo-500 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Column quick-nav (mobile + desktop) */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 border-t border-slate-200 flex gap-2 overflow-x-auto overscroll-x-contain">
          {activeColumns.map((col) => {
            const filled = columnFillCounts.get(col.id) || 0;
            return (
            <button
              key={col.id}
              type="button"
              onClick={() => {
                setActiveColumnId(col.id);
                const first = rows.find((r) => {
                  const cell = r.cells[col.id];
                  return cellEditable
                    ? cellEditable(r.studentId, col.id, cell)
                    : canEdit(cell);
                });
                if (first) {
                  focusCell(first.studentId, col.id);
                }
              }}
              className={`shrink-0 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
                activeColumnId === col.id
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:border-indigo-200"
              }`}
            >
              <span className="font-mono">{col.shortCode || col.code}</span>
              <span className="ml-1.5 opacity-70">{col.weightPct}%</span>
              <span className="ml-1.5 font-mono opacity-80">
                {filled}/{rows.length}
              </span>
            </button>
            );
          })}
        </div>
      </div>

      {/* Student search / filter */}
      <div className="flex flex-col sm:flex-row gap-3">
        <label className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          <input
            type="search"
            value={studentQuery}
            onChange={(e) => setStudentQuery(e.target.value)}
            placeholder={t("gradebook.searchStudents", { defaultValue: "Search students…" })}
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm font-medium text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </label>
        <button
          type="button"
          onClick={() => setShowMissingOnly((v) => !v)}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-bold border transition-colors ${
            showMissingOnly
              ? "bg-amber-50 text-amber-800 border-amber-200"
              : "bg-white text-slate-600 border-slate-200 hover:border-indigo-200"
          }`}
        >
          <Filter className="w-4 h-4" />
          {t("gradebook.missingScoresOnly", { defaultValue: "Missing scores" })}
          {missingGradeCount > 0 ? (
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] ${
                showMissingOnly
                  ? "bg-amber-200/70 text-amber-900"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {missingGradeCount}
            </span>
          ) : null}
        </button>
      </div>

      {streamEnforcement ? (
        <p className="px-1 text-[11px] font-medium text-slate-400">
          “–” means the column is not part of that student&apos;s structure · a grey
          input is locked for review or outside the submission window.
        </p>
      ) : null}

      {streamScoped && streamRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center">
          <p className="text-sm font-bold text-slate-700">
            {t("gradebook.noStreamStudents", {
              stream: activeStreamTab === "ARTS" ? "Arts" : "Science",
              defaultValue: "No {{stream}} students in this class.",
            })}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {t("gradebook.noStreamStudentsHint", {
              defaultValue:
                "Students from the other stream appear in their own tab; unassigned students appear in the banner above.",
            })}
          </p>
        </div>
      ) : null}

      {/* Mobile: student cards */}
      <div className={`md:hidden space-y-3 ${gradebookPanelClass} p-4`}>
        {visibleRows.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">
            {studentQuery || showMissingOnly
              ? t("gradebook.noMatchingStudents", { defaultValue: "No students match your filter." })
              : t("gradebook.noStudents")}
          </p>
        ) : (
          visibleRows.map((row, rowIdx) => {
            const rollup = totalsMap.get(row.studentId);
            return (
              <article
                key={row.studentId}
                className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-sm"
              >
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono text-slate-400 w-5">{rowIdx + 1}</span>
                  <UserAvatar
                    userId={row.studentId || row.student.id}
                    name={row.student.name}
                    photoUrl={row.student.photoUrl}
                    size="sm"
                    rounded="2xl"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-extrabold text-slate-900 truncate">{row.student.name}</p>
                  </div>
                  <div
                    className="text-right shrink-0"
                    title={t("gradebook.totalHint", {
                      defaultValue: "Points earned / possible · weighted % (* = partial)",
                    })}
                  >
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      {t("gradebook.total", { defaultValue: "Total" })}
                    </p>
                    <p className="font-mono font-extrabold text-slate-900 leading-tight">
                      {rollup && rollup.possible > 0
                        ? `${rollup.earned}/${rollup.possible}`
                        : "—"}
                      {rollup?.total != null && (
                        <span className="block text-xs font-bold text-slate-500">
                          {t("common:weightedShort", { defaultValue: "Wtd" })}{" "}
                          {rollup.total.toFixed(1)}%
                          {rollup.entered < rollup.columnCount ? "*" : ""}
                        </span>
                      )}
                    </p>
                    {showLetterPreview && rollup?.total != null && (
                      <span
                        className={`inline-flex mt-1 px-2 py-0.5 rounded-lg text-xs font-extrabold border ${letterTone(
                          rollup.letter
                        )}`}
                      >
                        {rollup.letter}
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 xs:grid-cols-2 gap-2">
                  {columnsForRow(row).map((col) => renderScoreCell(row, col, "card"))}
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Desktop: spreadsheet */}
      <div className={`hidden md:block ${gradebookPanelClass}`}>
        <div className="px-4 pt-3 sm:px-6">
          <MatrixScrollHint />
        </div>
        <div className="overflow-x-auto max-h-[min(68vh,720px)] overflow-y-auto overscroll-x-contain">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead className="sticky top-0 z-30 bg-slate-50">
              <tr className="bg-slate-50 border-b border-slate-200">
                <th
                  className={`${gradebookStickyHeadClass} top-0 z-30 p-3 sm:p-4 text-xs font-extrabold text-slate-900 min-w-[12rem]`}
                >
                  {t("common:student")}
                </th>
                {activeColumns.map((col) => {
                  const maxScore = defaultMaxScoreForColumn(col);
                  return (
                  <th
                    key={col.id}
                    className={`sticky top-0 z-20 p-3 text-center min-w-[6rem] border-r border-slate-100 cursor-pointer transition-colors ${
                      activeColumnId === col.id
                        ? "bg-indigo-100 text-indigo-900"
                        : "text-slate-900 bg-slate-50 hover:bg-slate-100"
                    }`}
                    onClick={() => setActiveColumnId(col.id)}
                  >
                    <div className="text-xs font-mono font-extrabold uppercase tracking-wide">
                      {col.shortCode || col.code}
                    </div>
                    <div className="text-xs font-medium text-slate-500 mt-0.5 truncate max-w-[6rem] mx-auto">
                      {col.label || col.name}
                    </div>
                    <div className="text-xs font-bold text-indigo-600 mt-0.5">
                      /{maxScore} · {col.weightPct}%
                    </div>
                  </th>
                  );
                })}
                <th className="sticky top-0 right-0 z-30 bg-slate-50 p-3 text-xs font-extrabold text-center text-slate-900 min-w-[4.5rem] border-l border-slate-200 shadow-[-4px_0_12px_-4px_rgb(15,23,42,0.06)]">
                  {t("gradebook.total", { defaultValue: "Total" })}
                </th>
                {showLetterPreview && (
                  <th className="sticky top-0 z-20 p-3 text-xs font-extrabold text-center text-slate-900 min-w-[4rem] bg-slate-50">
                    {t("gradebook.letter", { defaultValue: "Letter" })}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, rowIdx) => {
                const rollup = totalsMap.get(row.studentId);
                return (
                  <tr
                    key={row.studentId}
                    className={`border-b border-slate-100 hover:bg-indigo-50/20 transition-colors ${
                      rowIdx % 2 === 1 ? "bg-slate-50/40" : "bg-white"
                    }`}
                  >
                    <td className={`${gradebookStickyColClass} p-2.5 sm:p-3`}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xs font-mono text-slate-400 w-5 shrink-0">
                          {rowIdx + 1}
                        </span>
                        <UserAvatar
                          userId={row.studentId || row.student.id}
                          name={row.student.name}
                          photoUrl={row.student.photoUrl}
                          size="sm"
                          rounded="2xl"
                        />
                        <div className="font-bold text-sm text-slate-900 truncate">
                          {row.student.name}
                        </div>
                      </div>
                    </td>
                    {activeColumns.map((col) => renderScoreCell(row, col, "table"))}
                    <td
                      className="sticky right-0 z-[1] bg-white p-2.5 text-center font-mono text-sm font-extrabold text-slate-900 border-l border-slate-200 shadow-[-4px_0_12px_-4px_rgb(15,23,42,0.06)]"
                      title={t("gradebook.totalHint", {
                        defaultValue: "Points earned / possible · weighted % (* = partial)",
                      })}
                    >
                      {rollup && rollup.possible > 0
                        ? `${rollup.earned}/${rollup.possible}`
                        : "—"}
                      {rollup?.total != null && (
                        <div className="text-xs font-bold text-slate-500">
                          {t("common:weightedShort", { defaultValue: "Wtd" })}{" "}
                          {rollup.total.toFixed(1)}%
                          {rollup.entered < rollup.columnCount ? "*" : ""}
                        </div>
                      )}
                    </td>
                    {showLetterPreview && (
                      <td className="p-2.5 text-center bg-white">
                        {rollup?.total != null ? (
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-lg text-xs font-extrabold border ${letterTone(
                              rollup.letter
                            )}`}
                          >
                            {rollup.letter}
                          </span>
                        ) : (
                          <span className="text-slate-300 font-mono">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 sm:px-6 py-3 border-t border-slate-100 bg-slate-50/90 text-xs sm:text-sm text-slate-500">
          <p className="font-medium">
            {t("gradebook.cellsEntered", {
              filled: filledCount,
              total: totalCells,
              defaultValue: "{{filled}} of {{total}} scores entered",
            })}
          </p>
          <p className="inline-flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 shrink-0" />
            {t("gradebook.assessmentFooterShort", {
              defaultValue: "Enter ↓ moves to next student in column",
            })}
          </p>
        </div>
      </div>
    </motion.div>
  );
}
