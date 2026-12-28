import React from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { confirmAction } from "../../../lib/swal";
import {
  Award,
  Plus,
  Edit2,
  Trash2,
  Layout,
  ChevronUp,
  ChevronDown,
  Save,
  Copy,
  RotateCcw,
  Users,
  GitBranch,
} from "lucide-react";
import { settingsApi } from "../api";
import { DataTable, dataTableClass } from "../../../components/ui";
import { defaultMaxScoreForColumn } from "../../../lib/assessmentStructure";
import {
  bandTone,
  DEFAULT_GRADE_COLORS,
  normalizeGradeColor,
  passThresholdFromScales,
} from "../../../lib/gradeLegend";
import {
  GRADEBOOK_STREAMS,
  filterColumnsForAssessment,
  gradebookColumnFingerprint,
  independentColumnsForTrack,
  normalizeScopeKey,
  serializeGradebookDocument,
  sharedGradebookIdConflicts,
  type GradebookCategory,
  type GradebookDocument,
  type GradebookStream,
} from "../../../lib/gradebookConfig";

export type GradeScale = {
  id?: string;
  minScore: number;
  maxScore: number;
  gradeLetter: string;
  gpaPoints: number;
  remark: string;
};

export type GradeLegend = {
  id: string;
  name: string;
  category?: string;
  scales: GradeScale[];
  passColor?: string | null;
  failColor?: string | null;
};

export type StreamSummary = {
  ARTS: number;
  SCIENCE: number;
  UNASSIGNED: number;
  total: number;
  enforcement: boolean;
};

export type GradebookTrackKey = "DEFAULT" | GradebookStream;

export type GradingSettingsTabProps = {
  gradingSubTab: "SCALES" | "STRUCTURE";
  setGradingSubTab: (t: "SCALES" | "STRUCTURE") => void;
  legends: GradeLegend[];
  setEditingLegend: (l: GradeLegend | null) => void;
  setNewLegendName: (v: string) => void;
  setNewLegendCategory: (v: string) => void;
  setNewScales: (s: GradeScale[]) => void;
  newPassColor?: string;
  newFailColor?: string;
  setNewPassColor?: (v: string) => void;
  setNewFailColor?: (v: string) => void;
  setIsLegendModalOpen: (v: boolean) => void;
  openEditModal: (legend: GradeLegend) => void;
  handleDeleteLegend: (id: string) => void;
  gradebookDocument: GradebookDocument;
  setGradebookDocument: (doc: GradebookDocument) => void;
  streamEnforcement: boolean;
  setStreamEnforcement: (v: boolean) => void;
  /** Persisted value from the school record (for the unsaved-change hint). */
  savedStreamEnforcement?: boolean;
  streamSummary?: StreamSummary | null;
  streamSummaryLoading?: boolean;
  /** Refresh the settings query after clearing assessment overrides. */
  onRefresh?: () => void;
  /** Academic calendar periods/components (assessment scope chips). */
  calendar?: {
    periods?: Array<{
      id: string;
      label?: string;
      shortCode?: string;
      examComponents?: Array<{
        id: string;
        label?: string;
        shortCode?: string;
        componentType?: string;
        gradebookStructureCustom?: boolean;
      }>;
    }>;
  } | null;
  onAssignMissing?: () => void;
  schoolId?: string;
  setSchool: (s: any) => void;
  saving: boolean;
  setSaving: (v: boolean) => void;
  showToast: (message: string, type?: "success" | "error" | "info") => void;
};

const DEFAULT_SCALES: GradeScale[] = [
  { minScore: 90, maxScore: 100, gradeLetter: "A", gpaPoints: 4.0, remark: "Excellent" },
  { minScore: 80, maxScore: 89, gradeLetter: "B", gpaPoints: 3.0, remark: "Very Good" },
  { minScore: 70, maxScore: 79, gradeLetter: "C", gpaPoints: 2.0, remark: "Good" },
  { minScore: 60, maxScore: 69, gradeLetter: "D", gpaPoints: 1.0, remark: "Pass" },
  { minScore: 0, maxScore: 59, gradeLetter: "F", gpaPoints: 0.0, remark: "Fail" },
];

const STREAM_TONE: Record<GradebookStream, string> = {
  ARTS: "data-[active=true]:text-violet-700 data-[active=true]:border-violet-600 bg-violet-50 text-violet-700",
  SCIENCE: "data-[active=true]:text-teal-700 data-[active=true]:border-teal-600 bg-teal-50 text-teal-700",
};

function columnsWeightTotal(columns: GradebookCategory[]): number {
  return columns.reduce(
    (sum, col) => sum + (col.isActive !== false ? Number(col.weightPct || 0) : 0),
    0
  );
}

function columnsMaxPointsTotal(columns: GradebookCategory[]): number {
  return columns.reduce(
    (sum, col) =>
      sum +
      (col.isActive !== false
        ? typeof col.maxScore === "number"
          ? col.maxScore
          : defaultMaxScoreForColumn(col as any)
        : 0),
    0
  );
}

/** Shared column-ID conflicts with different meaning across tracks. */
function crossTrackConflicts(document: GradebookDocument): string[] {
  const byId = new Map<string, { track: string; fingerprint: string }[]>();
  const tracks: [string, GradebookCategory[]][] = [
    ["Default", document.default],
    ...GRADEBOOK_STREAMS.map(
      (stream) => [stream, document.tracks[stream] || []] as [string, GradebookCategory[]]
    ),
  ];
  for (const [track, columns] of tracks) {
    for (const col of columns) {
      const id = String(col.id || col.shortCode || col.code || "").trim();
      if (!id) continue;
      const list = byId.get(id) || [];
      list.push({ track, fingerprint: gradebookColumnFingerprint(col) });
      byId.set(id, list);
    }
  }
  const conflicts: string[] = [];
  for (const [id, entries] of byId) {
    const distinct = new Set(entries.map((entry) => entry.fingerprint));
    if (entries.length > 1 && distinct.size > 1) {
      conflicts.push(
        `COLUMN_ID_SEMANTICS_CONFLICT: ${id} is shared by ${[
          ...new Set(entries.map((e) => e.track)),
        ].join(", ")} with different meaning`
      );
    }
  }
  return conflicts;
}

export function GradingSettingsTab({
  gradingSubTab,
  setGradingSubTab,
  legends,
  setEditingLegend,
  setNewLegendName,
  setNewLegendCategory,
  setNewScales,
  newPassColor,
  newFailColor,
  setNewPassColor,
  setNewFailColor,
  setIsLegendModalOpen,
  openEditModal,
  handleDeleteLegend,
  gradebookDocument,
  setGradebookDocument,
  streamEnforcement,
  setStreamEnforcement,
  savedStreamEnforcement = streamEnforcement,
  streamSummary,
  streamSummaryLoading,
  calendar,
  onRefresh,
  onAssignMissing,
  schoolId,
  setSchool,
  saving,
  setSaving,
  showToast,
}: GradingSettingsTabProps) {
  const { t } = useTranslation(["pages", "common"]);
  const g = (key: string, opts?: Record<string, unknown>) =>
    t(`settings.grading.${key}`, opts);

  const [activeTrack, setActiveTrack] = React.useState<GradebookTrackKey>("DEFAULT");
  /** GradeEntry counts per column id, fetched when a column is about to be removed. */
  const [columnUsage, setColumnUsage] = React.useState<Record<string, number>>({});

  React.useEffect(() => {
    if (!streamEnforcement && activeTrack !== "DEFAULT") setActiveTrack("DEFAULT");
  }, [streamEnforcement, activeTrack]);

  const trackColumns = React.useMemo<GradebookCategory[]>(() => {
    if (activeTrack === "DEFAULT") return gradebookDocument.default;
    return gradebookDocument.tracks[activeTrack] || [];
  }, [gradebookDocument, activeTrack]);

  const setTrackColumns = React.useCallback(
    (next: GradebookCategory[]) => {
      if (activeTrack === "DEFAULT") {
        setGradebookDocument({ ...gradebookDocument, default: next });
      } else {
        setGradebookDocument({
          ...gradebookDocument,
          tracks: { ...gradebookDocument.tracks, [activeTrack]: next },
        });
      }
    },
    [activeTrack, gradebookDocument, setGradebookDocument]
  );

  const totalWeight = columnsWeightTotal(trackColumns);
  const totalMaxPoints = columnsMaxPointsTotal(trackColumns);
  const weightIsValid = totalWeight <= 100.01;
  const maxPointsAreValid = totalMaxPoints <= 100;
  const conflicts = crossTrackConflicts(gradebookDocument);
  const forkableIds = sharedGradebookIdConflicts(gradebookDocument, activeTrack);

  /**
   * Assessment type chips from the Academic Calendar.
   * A chip stores the short code when present (MID, FIN), else the type, because
   * Mid-Term and Final often share componentType "EXAM".
   */
  const assessmentTypes = React.useMemo(() => {
    const map = new Map<string, { key: string; labels: Set<string> }>();
    for (const period of (calendar?.periods || []) as any[]) {
      for (const component of period.examComponents || []) {
        const key = normalizeScopeKey(component.shortCode || component.componentType);
        if (!key) continue;
        const label = String(
          component.label || component.shortCode || component.componentType || key
        ).trim();
        const row = map.get(key) || { key, labels: new Set<string>() };
        row.labels.add(label);
        map.set(key, row);
      }
    }
    return [...map.values()].map((row) => ({
      key: row.key,
      label: [...row.labels].join(" / "),
      ambiguous: row.labels.size > 1,
    }));
  }, [calendar]);
  const [previewAssessment, setPreviewAssessment] = React.useState("");

  const hasScopedColumns = trackColumns.some(
    (column) => (column.appliesTo || []).length > 0
  );
  /** Totals per assessment scope, so two 100% assessments do not read as 200%. */
  const scopeTotals = React.useMemo(() => {
    const active = trackColumns.filter((column) => column.isActive !== false);
    const keys = new Set<string>();
    for (const column of active) {
      for (const scope of column.appliesTo || []) {
        const key = normalizeScopeKey(scope);
        if (key && key !== "ALL") keys.add(key);
      }
    }
    return ["ALL", ...keys].map((bucket) => {
      const columns = active.filter((column) => {
        const scope = (column.appliesTo || []).map(normalizeScopeKey).filter(Boolean);
        if (!scope.length || scope.includes("ALL")) return true;
        return bucket === "ALL" ? false : scope.includes(bucket);
      });
      return {
        bucket,
        columns: columns.length,
        weight: columnsWeightTotal(columns),
        maxPoints: columnsMaxPointsTotal(columns),
      };
    });
  }, [trackColumns]);

  const toggleColumnScope = (index: number, key: string) => {
    const next = [...trackColumns];
    const scope = (next[index].appliesTo || [])
      .map(normalizeScopeKey)
      .filter(Boolean);
    const updated = scope.includes(key)
      ? scope.filter((item) => item !== key)
      : [...scope, key];
    next[index] = { ...next[index], appliesTo: updated.length ? updated : undefined };
    setTrackColumns(next);
  };

  /** Assessments that ignore the school structure with their own columns. */
  const assessmentOverrides = React.useMemo(() => {
    const rows: Array<{ id: string; label: string; periodLabel: string; code: string }> = [];
    const seen = new Set<string>();
    for (const period of (calendar?.periods || []) as any[]) {
      for (const component of period.examComponents || []) {
        if (!component.gradebookStructureCustom || seen.has(component.id)) continue;
        seen.add(component.id);
        rows.push({
          id: component.id,
          label: component.label || component.shortCode || component.id,
          periodLabel: period.label || "",
          code: component.shortCode || component.componentType || "",
        });
      }
    }
    return rows;
  }, [calendar]);

  const clearAssessmentOverrides = async (componentId?: string) => {
    if (!schoolId) return;
    const one = componentId
      ? assessmentOverrides.find((item) => item.id === componentId)
      : null;
    const ok = await confirmAction({
      title: one
        ? g("overrideClearOneTitle", { defaultValue: "Use the school structure here?" })
        : g("overrideClearAllTitle", { defaultValue: "Use the school structure everywhere?" }),
      text: one
        ? g("overrideClearOneText", {
            defaultValue:
              "{{label}} will stop using its custom columns. Saved grades are kept; nothing is deleted.",
            label: one.label,
          })
        : g("overrideClearAllText", {
            defaultValue:
              "Every assessment with custom columns will use the school Default/Arts/Science structure. Saved grades are kept; nothing is deleted.",
          }),
      confirmText: g("overrideClearConfirm", { defaultValue: "Use school structure" }),
    });
    if (!ok) return;
    try {
      const result = await settingsApi.syncGradebookStructureTemplate(
        schoolId,
        true,
        componentId ?? null
      );
      if ((result.skippedEmpty ?? 0) > 0) {
        showToast(
          g("overrideClearEmpty", {
            defaultValue:
              "The school structure has no columns for this stream yet. Add columns first.",
          }),
          "error"
        );
        return;
      }
      showToast(
        g("overrideCleared", {
          count: result.cleared ?? 0,
          defaultValue: "Done. {{count}} assessment(s) now use the school structure.",
        }),
        "success"
      );
      onRefresh?.();
    } catch (err: any) {
      showToast(
        err?.message ||
          g("overrideClearFailed", {
            defaultValue: "Could not update the assessment structures.",
          }),
        "error"
      );
    }
  };

  const copyFrom = (source: "DEFAULT" | GradebookStream) => {
    const sourceColumns =
      source === "DEFAULT" ? gradebookDocument.default : gradebookDocument.tracks[source] || [];
    if (!sourceColumns.length) {
      showToast(g("copyEmpty", { defaultValue: "That structure has no columns to copy." }), "info");
      return;
    }
    if (activeTrack === "DEFAULT") return;
    // Fresh IDs: a copy must never re-create the shared-id "fork" problem.
    setTrackColumns(
      independentColumnsForTrack({
        columns: sourceColumns,
        document: gradebookDocument,
        targetTrack: activeTrack,
      })
    );
  };

  const resetTrack = () => {
    const label =
      activeTrack === "DEFAULT" ? "Default" : activeTrack === "ARTS" ? "Arts" : "Science";
    const ok = window.confirm(
      g("resetTrackConfirm", {
        defaultValue:
          "Reset the {{track}} structure?\n\nExisting grade entries stay readable in history but stop contributing to totals.",
        track: label,
      })
    );
    if (!ok) return;
    if (activeTrack === "DEFAULT") {
      setGradebookDocument({ ...gradebookDocument, default: [] });
    } else {
      const tracks = { ...gradebookDocument.tracks };
      delete tracks[activeTrack];
      setGradebookDocument({ ...gradebookDocument, tracks });
    }
  };

  /**
   * Shared ids that mean something different in another track. Forking creates
   * a stream-specific id, saves the structure, then moves this stream's grades.
   */
  const forkSharedColumn = async (index: number) => {
    if (activeTrack === "DEFAULT" || !schoolId) return;
    const column = trackColumns[index];
    const fromColumnId = String(column?.id || "").trim();
    if (!fromColumnId) return;

    const usedIds = new Set<string>();
    for (const list of [
      gradebookDocument.default,
      ...GRADEBOOK_STREAMS.map((stream) => gradebookDocument.tracks[stream] || []),
    ]) {
      for (const item of list) {
        usedIds.add(String(item.id || item.shortCode || item.code || "").trim());
      }
    }
    const suffix = `-${activeTrack.toLowerCase()}`;
    let toColumnId = `${fromColumnId}${suffix}`;
    let n = 2;
    while (usedIds.has(toColumnId)) toColumnId = `${fromColumnId}${suffix}-${n++}`;

    let preview;
    try {
      preview = await settingsApi.previewColumnFork(schoolId, {
        fromColumnId,
        toColumnId,
        stream: activeTrack,
      });
    } catch (err: any) {
      showToast(err?.message || "Failed to preview the column fork", "error");
      return;
    }
    const ok = window.confirm(
      g("forkColumnConfirm", {
        defaultValue:
          "Fork \"{{column}}\" for {{stream}}?\n\n{{migratable}} grade entrie(s) will move to \"{{to}}\". {{conflicts}} entrie(s) will be skipped because the target already has a grade. {{untouched}} entrie(s) from the other stream or unassigned students stay untouched.\n\nThe structure is saved first.",
        column: fromColumnId,
        to: toColumnId,
        stream: activeTrack,
        migratable: preview.migratable,
        conflicts: preview.conflicts,
        untouched: preview.otherStream + preview.unassigned,
      })
    );
    if (!ok) return;

    const nextDocument: GradebookDocument = {
      ...gradebookDocument,
      tracks: {
        ...gradebookDocument.tracks,
        [activeTrack]: trackColumns.map((item, i) =>
          i === index ? { ...item, id: toColumnId } : item
        ),
      },
    };
    if (!validateStructures(nextDocument)) return;
    // Persist the new id before moving grades so they can never point at a
    // column that does not exist.
    try {
      const updatedSchool = await settingsApi.updateSchool(schoolId, {
        gradebookConfig: serializeGradebookDocument(nextDocument),
      });
      setSchool(updatedSchool);
      setGradebookDocument(nextDocument);
    } catch (err: any) {
      showToast(err?.message || "Failed to save the structure", "error");
      return;
    }
    try {
      const result = await settingsApi.forkColumn(schoolId, {
        fromColumnId,
        toColumnId,
        stream: activeTrack,
      });
      showToast(
        g("forkColumnDone", {
          defaultValue: "Moved {{count}} grade entrie(s) to {{column}}.",
          count: result?.migrated ?? 0,
          column: toColumnId,
        }),
        "success"
      );
    } catch (err: any) {
      showToast(
        g("forkColumnGradesFailed", {
          defaultValue:
            "Structure saved, but grade entries were not moved: {{error}}. Retry the fork before entering grades.",
          error: err?.message || "",
        }),
        "error"
      );
    }
  };

  const columnUsageCount = async (columnId: string): Promise<number> => {
    if (!schoolId || !columnId) return 0;
    if (columnUsage[columnId] !== undefined) return columnUsage[columnId];
    try {
      const result = await settingsApi.getStructureColumnUsage(schoolId, [columnId]);
      const count = Number(result?.usage?.[columnId] || 0);
      setColumnUsage((prev) => ({ ...prev, [columnId]: count }));
      return count;
    } catch {
      // The count is a warning only; never block removal on the API.
      return 0;
    }
  };

  const removeColumn = async (index: number) => {
    const column = trackColumns[index];
    const columnId = String(column?.id || column?.shortCode || column?.code || "");
    const count = await columnUsageCount(columnId);
    const ok = window.confirm(
      g("removeColumnConfirm", {
        defaultValue:
          "Remove this column?\n\n{{count}} grade entrie(s) reference it. They stay readable in history but stop contributing to totals.",
        count,
      })
    );
    if (!ok) return;
    setTrackColumns(trackColumns.filter((_, i) => i !== index));
  };

  const handleToggleStreams = (next: boolean) => {
    if (next && !streamEnforcement) {
      const unassigned = streamSummary?.UNASSIGNED ?? 0;
      const ok = window.confirm(
        g("enableStreamsConfirm", {
          defaultValue:
            "Enable Arts/Science streams?\n\n{{count}} student(s) have no stream yet. They stay in the gradebook's “Needs stream” tab until assigned.\n\nDefault stays as the fallback. Arts and Science start empty and are configured independently — nothing is copied from Default.",
          count: unassigned,
        })
      );
      if (!ok) return;
      setActiveTrack("DEFAULT");
    }
    setStreamEnforcement(next);
  };

  const validateStructures = (document: GradebookDocument): boolean => {
    for (const [track, columns] of [
      ["Default", document.default],
      ...GRADEBOOK_STREAMS.map(
        (stream) => [stream, document.tracks[stream] || []] as [string, GradebookCategory[]]
      ),
    ] as [string, GradebookCategory[]][]) {
      if (!columns.length) continue;
      const active = columns.filter((column) => column.isActive !== false);

      // Validate each assessment scope on its own: Mid-Term 100% and Final
      // 100% is valid even though the combined list is 200%.
      const scopeKeys = new Set<string>();
      for (const column of active) {
        for (const scope of column.appliesTo || []) {
          const key = normalizeScopeKey(scope);
          if (key && key !== "ALL") scopeKeys.add(key);
        }
      }
      for (const bucket of ["ALL", ...scopeKeys]) {
        const bucketColumns = active.filter((column) => {
          const scope = (column.appliesTo || [])
            .map(normalizeScopeKey)
            .filter(Boolean);
          if (!scope.length || scope.includes("ALL")) return true;
          return bucket === "ALL" ? false : scope.includes(bucket);
        });
        if (!bucketColumns.length) continue;
        const label = bucket === "ALL" ? track : `${track} · ${bucket}`;
        const weight = columnsWeightTotal(bucketColumns);
        const maxPoints = columnsMaxPointsTotal(bucketColumns);
        if (weight > 100.01) {
          showToast(
            g("toastWeightOff", {
              total: Math.round(weight * 100) / 100,
              defaultValue: `${label}: active weights total ${Math.round(weight * 100) / 100}%; they must not exceed 100%.`,
            }),
            "error"
          );
          return false;
        }
        if (maxPoints > 100) {
          showToast(
            g("toastMaxPointsOff", {
              total: maxPoints,
              max: 100,
              defaultValue: `${label}: active Max pts total ${maxPoints}; they must not exceed 100.`,
            }),
            "error"
          );
          return false;
        }
      }
    }
    return true;
  };

  const handleSaveStructure = async () => {
    if (!schoolId) return;
    if (!validateStructures(gradebookDocument)) return;

    const summary = [
      `Default: ${gradebookDocument.default.length} columns`,
      ...GRADEBOOK_STREAMS.filter((s) => (gradebookDocument.tracks[s] || []).length).map(
        (s) => `${s === "ARTS" ? "Arts" : "Science"}: ${gradebookDocument.tracks[s]?.length} columns`
      ),
    ].join(", ");
    const ok = window.confirm(
      g("saveStructureConfirm", {
        defaultValue: "Save these structures?\n\n{{summary}}",
        summary,
      })
    );
    if (!ok) return;

    setSaving(true);
    try {
      const payload = {
        gradebookConfig: serializeGradebookDocument(gradebookDocument),
        ...(updatedEnforcementChanged ? { streamEnforcement } : {}),
      };
      const save = async (confirmScopedOutColumns = false) =>
        settingsApi.updateSchool(schoolId, {
          ...payload,
          ...(confirmScopedOutColumns ? { confirmScopedOutColumns: true } : {}),
        });

      let updatedSchool;
      try {
        updatedSchool = await save();
      } catch (firstError: any) {
        if (firstError?.code !== "SCOPED_OUT_GRADES_EXIST") throw firstError;
        const detail = firstError?.response?.data?.details;
        const escapeHtml = (value: unknown) =>
          String(value ?? "").replace(/[&<>"']/g, (char) =>
            ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string
          );
        const items = Array.isArray(detail?.items) ? detail.items.slice(0, 8) : [];
        const lines = items
          .map(
            (item: any) =>
              `<li style="margin-bottom:4px">${escapeHtml(item.assessmentLabel || item.scope)} · ${escapeHtml(item.columnId)}: <strong>${Number(item.entries) || 0}</strong> grade(s), ${Number(item.students) || 0} student(s)${item.released ? `, <strong>${Number(item.released)} released</strong>` : ""}</li>`
          )
          .join("");
        const proceed = await confirmAction({
          title: g("scopeGuardTitle", {
            defaultValue: "Stored grades would be hidden",
          }),
          html: `<p>${escapeHtml(
            g("scopeGuardIntro", {
              defaultValue:
                "{{count}} stored grade(s) belong to assessments that would no longer show these columns.",
              count: detail?.total ?? 0,
            })
          )}</p>
          <ul style="text-align:left;margin:12px 0;padding-left:20px">${lines}</ul>
          <p>${escapeHtml(
            g("scopeGuardHint", {
              defaultValue:
                "Cancel and migrate them first with the assessment migration tool, or proceed and they stay archived under the old columns.",
            })
          )}</p>`,
          confirmText: g("scopeGuardConfirm", { defaultValue: "Proceed anyway" }),
          danger: true,
        });
        if (!proceed) return;
        updatedSchool = await save(true);
      }
      setSchool(updatedSchool);
      let syncResult: Awaited<
        ReturnType<typeof settingsApi.syncGradebookStructureTemplate>
      > | null = null;
      let syncError: any = null;
      try {
        syncResult = await settingsApi.syncGradebookStructureTemplate(schoolId);
      } catch (err) {
        syncError = err;
      }

      if (syncError?.code === "SYNC_DISABLED_WITH_STREAMS") {
        const reset = await confirmAction({
          title: g("clearOverridesTitle", {
            defaultValue: "Clear assessment structure overrides?",
          }),
          text: g("clearOverridesText", {
            defaultValue:
              "Arts/Science streams are enforced. Assessments with a custom structure will keep ignoring the school structure unless those overrides are cleared.",
          }),
          confirmText: g("clearOverridesConfirm", { defaultValue: "Clear overrides" }),
          danger: true,
        });
        if (reset) {
          const forced = await settingsApi.syncGradebookStructureTemplate(schoolId, true);
          showToast(
            g("toastOverridesCleared", {
              defaultValue: "Structures saved and {{count}} assessment override(s) cleared.",
              count: forced.cleared ?? 0,
            }),
            "success"
          );
        } else {
          showToast(
            g("toastStructureSavedStreams", {
              defaultValue:
                "Structures saved. Stream tracks apply; custom assessment structures were kept.",
            }),
            "success"
          );
        }
        return;
      }
      if (syncError) {
        console.warn("Gradebook structure sync to assessments failed:", syncError);
        showToast(
          g("toastStructureSyncFailed", {
            defaultValue:
              "Grading settings were saved, but existing assessments could not be updated. Retry the save or contact support.",
          }),
          "error"
        );
        return;
      }
      if ((syncResult?.skippedCustom ?? 0) > 0) {
        const reset = await confirmAction({
          title: g("clearOverridesTitle", {
            defaultValue: "Clear assessment structure overrides?",
          }),
          text: g("clearOverridesTextCount", {
            defaultValue:
              "{{count}} assessment(s) use a custom structure and will not show this change. Clear those overrides so they use the school structure?",
            count: syncResult?.skippedCustom ?? 0,
          }),
          confirmText: g("clearOverridesConfirm", { defaultValue: "Clear overrides" }),
          danger: true,
        });
        if (reset) {
          const forced = await settingsApi.syncGradebookStructureTemplate(schoolId, true);
          showToast(
            g("toastOverridesCleared", {
              defaultValue: "Structures saved and {{count}} assessment override(s) cleared.",
              count: forced.cleared ?? 0,
            }),
            "success"
          );
        } else {
          showToast(
            g("toastStructureSavedCustomKept", {
              defaultValue: "Structure saved. {{count}} assessment(s) keep their custom structure.",
              count: syncResult?.skippedCustom ?? 0,
            }),
            "info"
          );
        }
        return;
      }
      showToast(g("toastStructureSaved"));
    } catch (e: any) {
      console.error(e);
      showToast(e?.message || g("toastStructureFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const updatedEnforcementChanged = savedStreamEnforcement !== streamEnforcement;

  const trackTabs: { key: GradebookTrackKey; label: string }[] = [
    { key: "DEFAULT", label: g("trackDefault", { defaultValue: "Default" }) },
    { key: "ARTS", label: g("trackArts", { defaultValue: "Arts" }) },
    { key: "SCIENCE", label: g("trackScience", { defaultValue: "Science" }) },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-6"
    >
      <div>
        <h2 className="text-lg font-extrabold tracking-tight text-slate-900">{g("title")}</h2>
        <p className="text-sm text-slate-500 mt-1">{g("subtitle")}</p>
        <p className="text-xs text-slate-400 mt-2 max-w-2xl leading-relaxed">
          {g("structureTemplateHint", {
            defaultValue:
              "Structure here is the default for all assessments. Per-assessment overrides live in Academic Calendar → Step 3.",
          })}
        </p>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {[
          { id: "SCALES" as const, label: g("tabLegends") },
          { id: "STRUCTURE" as const, label: g("tabStructure") },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setGradingSubTab(tab.id)}
            className={`px-4 py-3 font-bold text-sm border-b-2 transition-colors ${
              gradingSubTab === tab.id
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-400 hover:text-slate-600"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {gradingSubTab === "SCALES" ? (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
                <Award className="w-4 h-4 text-indigo-600" />
                {g("legendsTitle")}
              </h3>
              <p className="text-sm text-slate-500 mt-1">{g("legendsHint")}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingLegend(null);
                setNewLegendName("");
                setNewLegendCategory("CLASS");
                setNewScales(DEFAULT_SCALES);
                setNewPassColor?.(DEFAULT_GRADE_COLORS.pass);
                setNewFailColor?.(DEFAULT_GRADE_COLORS.fail);
                setIsLegendModalOpen(true);
              }}
              className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-colors font-bold text-sm self-start"
            >
              <Plus className="w-4 h-4" />
              {g("addLegend")}
            </button>
          </div>

          {legends.length === 0 ? (
            <div className="rounded-[32px] border border-dashed border-slate-200 bg-white py-16 text-center px-6">
              <Award className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="font-extrabold tracking-tight text-slate-900">{g("noLegends")}</p>
              <p className="text-sm text-slate-500 mt-1">{g("noLegendsHint")}</p>
            </div>
          ) : (
            <div className="space-y-4">
              {legends.map((legend) => {
                const legendColors = {
                  pass: normalizeGradeColor(legend.passColor, DEFAULT_GRADE_COLORS.pass),
                  fail: normalizeGradeColor(legend.failColor, DEFAULT_GRADE_COLORS.fail),
                };
                const legendThreshold = passThresholdFromScales(legend.scales);
                return (
                  <div
                    key={legend.id}
                    className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]"
                  >
                    <div className="px-5 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <h4 className="font-extrabold tracking-tight text-slate-900 truncate">
                          {legend.name}
                        </h4>
                        <span className="px-2 py-0.5 rounded-lg text-xs font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 shrink-0">
                          {legend.category === "ASSIGNMENT"
                            ? g("categoryAssignments")
                            : legend.category === "QUIZ"
                              ? g("categoryQuizzes")
                              : g("categoryClassAvg")}
                        </span>
                        <span
                          className="flex items-center gap-1.5 shrink-0"
                          title={g("gradeColorsTitle", {
                            defaultValue: "Pass & fail colors",
                          })}
                        >
                          <i
                            role="img"
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: legendColors.pass }}
                            aria-label={g("passColor", { defaultValue: "Passing grade" })}
                          />
                          <i
                            role="img"
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: legendColors.fail }}
                            aria-label={g("failColor", { defaultValue: "Failing grade" })}
                          />
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(legend)}
                          className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteLegend(legend.id)}
                          className="p-2 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <div className="p-5">
                      <DataTable>
                        <table className={dataTableClass.table}>
                          <thead className={dataTableClass.thead}>
                            <tr>
                              <th className={dataTableClass.th}>{g("tableRange")}</th>
                              <th className={dataTableClass.th}>{g("tableGrade")}</th>
                              <th className={dataTableClass.th}>{g("tableGpa")}</th>
                              <th className={dataTableClass.th}>{g("tableRemark")}</th>
                            </tr>
                          </thead>
                          <tbody className={dataTableClass.tbody}>
                            {[...legend.scales]
                              .sort((a, b) => b.minScore - a.minScore)
                              .map((scale, idx) => {
                                const tone = bandTone(scale, legendThreshold);
                                const color = tone === "pass" ? legendColors.pass : legendColors.fail;
                                return (
                                  <tr key={idx}>
                                    <td className={`${dataTableClass.td} font-medium text-slate-800 font-mono text-xs`}>
                                      {scale.minScore}% – {scale.maxScore}%
                                    </td>
                                    <td className={dataTableClass.td}>
                                      <span
                                        className="px-2.5 py-1 rounded-lg font-bold text-xs border"
                                        style={{ color, borderColor: color }}
                                      >
                                        {scale.gradeLetter}
                                      </span>
                                    </td>
                                    <td className={`${dataTableClass.td} font-mono font-bold text-slate-600`}>
                                      {Number(scale.gpaPoints).toFixed(1)}
                                    </td>
                                    <td className={`${dataTableClass.td} text-slate-500`}>
                                      <span className="truncate block">{scale.remark}</span>
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </DataTable>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Arts & Science streams card */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
            <div className="px-5 py-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-extrabold tracking-tight text-slate-900">
                  {g("streamsTitle", { defaultValue: "Arts & Science streams" })}
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-xl">
                  {g("streamsHint", {
                    defaultValue:
                      "Default, Arts, and Science each keep their own structure. Arts students never appear in Science gradebooks or downloads, and a custom assessment structure overrides the stream structure.",
                  })}
                </p>
              </div>
              <label className="flex items-center gap-2 shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={streamEnforcement}
                  onChange={(e) => handleToggleStreams(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600 rounded"
                />
                <span className="text-xs font-bold text-slate-600">
                  {g("streamsEnable", { defaultValue: "Enable" })}
                </span>
              </label>
            </div>
            <div className="px-5 pb-5 space-y-3">
              {streamSummaryLoading ? (
                <p className="text-xs text-slate-400">{g("streamsLoading", { defaultValue: "Loading student counts…" })}</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className="px-2.5 py-1 rounded-lg bg-violet-50 text-violet-700">
                    Arts {streamSummary?.ARTS ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-teal-50 text-teal-700">
                    Science {streamSummary?.SCIENCE ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600">
                    Unassigned {streamSummary?.UNASSIGNED ?? 0}
                  </span>
                  {onAssignMissing && (streamSummary?.UNASSIGNED ?? 0) > 0 ? (
                    <button
                      type="button"
                      onClick={onAssignMissing}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-indigo-600 hover:bg-indigo-50 transition-colors"
                    >
                      <Users className="w-3.5 h-3.5" />
                      {g("streamsAssignMissing", { defaultValue: "Assign missing" })}
                    </button>
                  ) : null}
                </div>
              )}
              {streamEnforcement ? (
                <p className="text-xs text-amber-700 bg-amber-50 rounded-xl px-3 py-2">
                  {g("streamsSyncDisabled", {
                    defaultValue:
                      "Structure sync to existing assessments is disabled while streams are enforced. Custom assessment structures still win.",
                  })}
                </p>
              ) : null}
              {updatedEnforcementChanged ? (
                <p className="text-xs font-bold text-indigo-700 bg-indigo-50 rounded-xl px-3 py-2">
                  {g("streamsSaveHint", {
                    defaultValue:
                      "The stream setting changed. Use “Save structure” below to apply it.",
                  })}
                </p>
              ) : null}
            </div>
          </div>

          {assessmentOverrides.length ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-amber-900">
                    {g("overridesTitle", {
                      count: assessmentOverrides.length,
                      defaultValue:
                        "{{count}} assessment(s) use custom columns instead of the school structure",
                    })}
                  </p>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-amber-800">
                    {g("overridesHint", {
                      defaultValue:
                        "Their teachers will keep seeing the old columns. Switch them to the school structure when you are ready.",
                    })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void clearAssessmentOverrides()}
                  className="shrink-0 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-amber-700"
                >
                  {g("overridesUseAll", { defaultValue: "Use school structure for all" })}
                </button>
              </div>
              <details className="mt-3">
                <summary className="cursor-pointer text-xs font-bold text-amber-900">
                  {g("overridesReview", { defaultValue: "Review each assessment" })}
                </summary>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                  {assessmentOverrides.slice(0, 20).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-amber-100 bg-white px-3 py-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-bold text-slate-800">
                          {[item.periodLabel, item.label].filter(Boolean).join(" · ")}
                        </span>
                        {item.code ? (
                          <span className="text-[11px] font-medium text-slate-400">{item.code}</span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        onClick={() => void clearAssessmentOverrides(item.id)}
                        className="shrink-0 rounded-lg border border-amber-200 px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-50"
                      >
                        {g("overridesUseOne", { defaultValue: "Use school" })}
                      </button>
                    </li>
                  ))}
                </ul>
                {assessmentOverrides.length > 20 ? (
                  <p className="mt-2 text-xs font-medium text-amber-800">
                    {g("overridesMore", {
                      count: assessmentOverrides.length - 20,
                      defaultValue: "+{{count}} more — use the button above to switch them all.",
                    })}
                  </p>
                ) : null}
              </details>
            </div>
          ) : null}

          <div>
            <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
              <Layout className="w-4 h-4 text-indigo-600" />
              {g("structureTitle")}
            </h3>
            <p className="text-sm text-slate-500 mt-1">{g("structureHint")}</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)]">
            {streamEnforcement ? (
              <div className="px-5 pt-4 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
                {trackTabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    data-active={activeTrack === tab.key}
                    onClick={() => setActiveTrack(tab.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                      activeTrack === tab.key
                        ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                        : "border-transparent bg-slate-50 text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {tab.label}
                    {tab.key !== "DEFAULT" ? (
                      <span className="ml-1.5 opacity-70">
                        {(tab.key === "ARTS" ? streamSummary?.ARTS : streamSummary?.SCIENCE) ?? 0}
                      </span>
                    ) : null}
                  </button>
                ))}
                <span className="flex-1" />
                {activeTrack !== "DEFAULT" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => copyFrom("DEFAULT")}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 bg-slate-50 hover:bg-slate-100"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {g("copyFromDefault", { defaultValue: "Copy from Default" })}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyFrom(activeTrack === "ARTS" ? "SCIENCE" : "ARTS")}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 bg-slate-50 hover:bg-slate-100"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {g("copyFromOther", { defaultValue: "Copy from the other stream" })}
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={resetTrack}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {activeTrack === "DEFAULT"
                    ? g("clearColumns", { defaultValue: "Clear" })
                    : g("resetToDefault", { defaultValue: "Reset to Default" })}
                </button>
              </div>
            ) : null}

            <div className="px-5 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {g("columns")}
                {streamEnforcement ? (
                  <span className={`ml-2 px-2 py-0.5 rounded-md normal-case tracking-normal ${
                    activeTrack === "ARTS" ? STREAM_TONE.ARTS : activeTrack === "SCIENCE" ? STREAM_TONE.SCIENCE : "bg-slate-100 text-slate-600"
                  }`}>
                    {activeTrack === "DEFAULT" ? "Default" : activeTrack === "ARTS" ? "Arts" : "Science"}
                  </span>
                ) : null}
              </p>
              <button
                type="button"
                onClick={() => {
                  const id = `col_${Date.now()}`;
                  setTrackColumns([
                    ...trackColumns,
                    {
                      id,
                      name: g("newCategoryDefault"),
                      code: "NEW",
                      maxScore: 0,
                      weightPct: 0,
                      isActive: true,
                    },
                  ]);
                }}
                className="text-xs text-indigo-600 hover:text-indigo-700 font-bold flex items-center gap-1 px-3 py-1.5 bg-indigo-50 rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                {g("addColumn")}
              </button>
            </div>

            <div className="p-5">
              <DataTable>
                <table className={dataTableClass.table}>
                  <thead className={dataTableClass.thead}>
                    <tr>
                      <th className={`${dataTableClass.th} w-12 text-center`}>{g("order")}</th>
                      <th className={dataTableClass.th}>{g("name")}</th>
                      <th className={dataTableClass.th}>{g("code")}</th>
                      <th className={dataTableClass.th}>{g("maxPoints", { defaultValue: "Max pts" })}</th>
                      <th className={dataTableClass.th}>{g("weight")}</th>
                      <th className={`${dataTableClass.th} w-20 text-center`}>{g("active")}</th>
                      <th className={`${dataTableClass.th} min-w-[11rem]`}>
                        {g("appliesTo", { defaultValue: "Applies to" })}
                      </th>
                      <th className={`${dataTableClass.th} w-12`} />
                    </tr>
                  </thead>
                  <tbody className={dataTableClass.tbody}>
                    {trackColumns.map((col, idx) => (
                      <tr key={col.id || idx}>
                        <td className={`${dataTableClass.td} text-center`}>
                          <div className="flex flex-col items-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => {
                                const next = [...trackColumns];
                                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                setTrackColumns(next);
                              }}
                              className="p-0.5 hover:bg-slate-100 rounded text-slate-500 disabled:opacity-20"
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === trackColumns.length - 1}
                              onClick={() => {
                                const next = [...trackColumns];
                                [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                setTrackColumns(next);
                              }}
                              className="p-0.5 hover:bg-slate-100 rounded text-slate-500 disabled:opacity-20"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                        <td className={dataTableClass.td}>
                          <input
                            type="text"
                            value={col.name || col.label || ""}
                            onChange={(e) => {
                              const next = [...trackColumns];
                              next[idx] = { ...next[idx], name: e.target.value, label: e.target.value };
                              setTrackColumns(next);
                            }}
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none text-sm font-medium"
                          />
                        </td>
                        <td className={`${dataTableClass.td} w-28`}>
                          <input
                            type="text"
                            maxLength={4}
                            value={col.code || col.shortCode || ""}
                            onChange={(e) => {
                              const next = [...trackColumns];
                              next[idx] = {
                                ...next[idx],
                                code: e.target.value.toUpperCase(),
                                shortCode: e.target.value.toUpperCase(),
                              };
                              setTrackColumns(next);
                            }}
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none text-center uppercase font-bold text-indigo-600 text-sm"
                          />
                        </td>
                        <td className={`${dataTableClass.td} w-24`}>
                          <input
                            type="number"
                            min={0}
                            max={500}
                            value={col.maxScore ?? defaultMaxScoreForColumn(col as any)}
                            onChange={(e) => {
                              const next = [...trackColumns];
                              next[idx] = {
                                ...next[idx],
                                maxScore: e.target.value === "" ? 0 : Number(e.target.value),
                              };
                              setTrackColumns(next);
                            }}
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none text-center font-mono font-bold text-sm"
                          />
                        </td>
                        <td className={`${dataTableClass.td} w-28`}>
                          <div className="relative">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={col.weightPct}
                              onChange={(e) => {
                                const next = [...trackColumns];
                                next[idx] = { ...next[idx], weightPct: Number(e.target.value) };
                                setTrackColumns(next);
                              }}
                              className="w-full pl-3 pr-7 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none text-right font-mono font-bold text-sm"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">
                              %
                            </span>
                          </div>
                        </td>
                        <td className={`${dataTableClass.td} text-center`}>
                          <input
                            type="checkbox"
                            checked={col.isActive !== false}
                            onChange={(e) => {
                              const next = [...trackColumns];
                              next[idx] = { ...next[idx], isActive: e.target.checked };
                              setTrackColumns(next);
                            }}
                            className="w-4 h-4 text-indigo-600 accent-indigo-600 rounded"
                          />
                        </td>
                        <td className={dataTableClass.td}>
                          {(() => {
                            const scope = (col.appliesTo || [])
                              .map(normalizeScopeKey)
                              .filter(Boolean);
                            const allActive = scope.length === 0;
                            const chip = (active: boolean) =>
                              `inline-flex items-center justify-center rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition-all duration-150 ${
                                active
                                  ? "border-indigo-500 bg-indigo-600 text-white shadow-[0_1px_2px_rgba(79,70,229,0.2)]"
                                  : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-slate-900"
                              }`;
                            return (
                              <div className="min-w-[220px] rounded-2xl border border-slate-200/80 bg-gradient-to-br from-emerald-50/50 via-white to-sky-50/60 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-extrabold uppercase tracking-[0.06em] text-slate-600">
                                      {g("appliesTo", { defaultValue: "Applies to" })}
                                    </p>
                                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                                      {allActive
                                        ? g("appliesToAllHint", { defaultValue: "Used for all exam/assessment types." })
                                        : g("appliesToSomeHint", { defaultValue: "Only used for the selected type(s)." })}
                                    </p>
                                  </div>
                                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                                    allActive
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                      : "border-indigo-200 bg-indigo-50 text-indigo-700"
                                  }`}>
                                    {allActive ? g("allTypes", { defaultValue: "All" }) : `${scope.length} selected`}
                                  </span>
                                </div>
                                <div className="mt-2.5 flex flex-wrap gap-1.5">
                                  <button
                                    type="button"
                                    aria-pressed={allActive}
                                    onClick={() => {
                                      const next = [...trackColumns];
                                      next[idx] = { ...next[idx], appliesTo: undefined };
                                      setTrackColumns(next);
                                    }}
                                    className={chip(allActive)}
                                  >
                                    {g("allTypes", { defaultValue: "All types" })}
                                  </button>
                                  {assessmentTypes.map((type) => (
                                    <button
                                      key={type.key}
                                      type="button"
                                      aria-pressed={scope.includes(type.key)}
                                      title={
                                        type.ambiguous
                                          ? "Two assessments share this code; check the Academic Calendar labels."
                                          : undefined
                                      }
                                      onClick={() => toggleColumnScope(idx, type.key)}
                                      className={chip(scope.includes(type.key))}
                                    >
                                      {type.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td className={`${dataTableClass.td} text-center whitespace-nowrap`}>
                          {activeTrack !== "DEFAULT" &&
                            forkableIds.has(
                              String(col.id || col.shortCode || col.code || "")
                            ) && (
                              <button
                                type="button"
                                title={g("forkColumnHint", {
                                  defaultValue:
                                    "This id is shared with another stream with different settings. Fork it for this stream (moves this stream's grades).",
                                })}
                                onClick={() => void forkSharedColumn(idx)}
                                className="p-2 text-amber-500 hover:text-amber-700 hover:bg-amber-50 rounded-xl transition-colors"
                              >
                                <GitBranch className="w-4 h-4" />
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => void removeColumn(idx)}
                            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DataTable>

              <div className="mt-6 pt-5 border-t border-slate-100 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="text-slate-500 font-medium">{g("activeTotal")}</span>
                    {hasScopedColumns ? (
                      scopeTotals.map((item) => {
                        const valid = item.weight <= 100.01 && item.maxPoints <= 100;
                        const label =
                          item.bucket === "ALL"
                            ? g("scopeAllAssessments", { defaultValue: "All assessments" })
                            : assessmentTypes.find((type) => type.key === item.bucket)?.label ||
                              item.bucket;
                        return (
                          <span
                            key={item.bucket}
                            title={`${item.columns} active column(s)`}
                            className={`px-3 py-1 rounded-lg font-mono font-extrabold text-xs ${
                              valid
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-rose-50 text-rose-700"
                            }`}
                          >
                            {label}: {Math.round(item.weight * 100) / 100}% · {item.maxPoints} pts
                          </span>
                        );
                      })
                    ) : (
                      <>
                    <span
                      className={`px-3 py-1 rounded-lg font-mono font-extrabold text-sm ${
                        weightIsValid ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {Math.round(totalWeight * 100) / 100}% / 100% max
                    </span>
                    <span
                      className={`px-3 py-1 rounded-lg font-mono font-extrabold text-sm ${
                        maxPointsAreValid ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {g("activeMaxPoints", { defaultValue: "Max pts total" })}: {totalMaxPoints} / 100
                    </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveStructure()}
                    disabled={saving}
                    className="flex items-center gap-2 px-5 py-2.5 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-colors font-bold text-sm disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    {saving ? g("saving") : g("saveStructure")}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold uppercase tracking-wider text-slate-400">
                    {g("previewAs", { defaultValue: "Preview as" })}
                  </span>
                  <select
                    value={previewAssessment}
                    onChange={(event) => setPreviewAssessment(event.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700"
                  >
                    <option value="">
                      {g("previewAllAssessments", { defaultValue: "All assessments" })}
                    </option>
                    {assessmentTypes.map((type) => (
                      <option key={type.key} value={type.key}>
                        {type.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-slate-500">
                    {filterColumnsForAssessment(
                      trackColumns.filter((column) => column.isActive !== false),
                      previewAssessment
                        ? {
                            componentType: previewAssessment,
                            shortCode: previewAssessment,
                          }
                        : null
                    )
                      .map((column) => column.shortCode || column.code || column.label || column.name)
                      .join(" · ") || "—"}
                  </span>
                </div>
                {assessmentTypes.some((type) => type.ambiguous) ? (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    {g("scopeAmbiguousCodes", {
                      defaultValue:
                        "Two assessments share the same code in the Academic Calendar. Give them distinct short codes so columns can be scoped apart.",
                    })}
                  </p>
                ) : null}

                {conflicts.length > 0 ? (
                  <div className="rounded-xl bg-amber-50 px-3 py-2 space-y-1">
                    {conflicts.map((message) => (
                      <p key={message} className="text-xs font-medium text-amber-800">
                        {message}
                      </p>
                    ))}
                  </div>
                ) : null}
                {streamEnforcement &&
                activeTrack !== "DEFAULT" &&
                ((activeTrack === "ARTS" && (streamSummary?.ARTS ?? 0) === 0) ||
                  (activeTrack === "SCIENCE" && (streamSummary?.SCIENCE ?? 0) === 0)) ? (
                  <p className="text-xs font-medium text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
                    {g("streamHasNoStudents", {
                      defaultValue:
                        "This stream has no students yet. Assign students before using this structure.",
                    })}
                  </p>
                ) : null}
                {streamEnforcement && activeTrack !== "DEFAULT" && trackColumns.length === 0 ? (
                  <p className="text-xs font-medium text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
                    {g("streamTrackEmpty", {
                      defaultValue:
                        "This stream has no structure of its own yet. Until you add columns, its students use the Default structure as a safety net. Add one column and the stream becomes fully independent.",
                    })}
                  </p>
                ) : null}
                <p className="text-xs leading-relaxed text-slate-500">
                  {g("maxPointsHint", {
                    defaultValue:
                      "Enter Max pts and weights for each active assessment. Each total may be less than 100, but neither may exceed 100.",
                  })}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
