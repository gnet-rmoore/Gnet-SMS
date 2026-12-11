import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  CalendarClock,
  Copy,
  FileDown,
  Gauge,
  History,
  Loader2,
  Plus,
  Save,
  Settings2,
  UploadCloud,
  Wand2,
  Wrench,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { PageShell, PageHeader, Surface, Button, SelectField, TextField, MatrixScrollHint, SegmentedTabs } from "../../components/ui";
import { useAuthStore } from "../../store/authStore";
import { FeatureModalShell } from "../academics-shared/FeatureModalShell";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { confirmAction } from "../../lib/swal";
import { classScheduleApi } from "./api";
import { canEditClassSchedule } from "./access";
import {
  downloadClassSchedulePdf,
  downloadTeacherSchedulePdf,
  entriesToClassPdfCells,
  entriesToTeacherPdfCells,
} from "./lib/schedulePdf";
import {
  cellKey,
  DAY_LABELS,
  GRID_DAYS,
  type AutoScheduleProposalDto,
  type BellScheduleDto,
  type ClassroomOption,
  type DraftCell,
  type ScheduleAuditDto,
  type ScheduleHealthDto,
  type SchedulePeriodDto,
  type SlotAvailabilityDto,
  type TeacherSchedulingProfileDto,
  type TeacherSlotAvailabilityDto,
  type TimetableEntryDto,
  timetableRevision,
} from "./types";

type StaffRow = { id: string; name: string; role?: string };
type SubjectRow = { id: string; name: string };

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && Array.isArray((value as any).data)) {
    return (value as any).data as T[];
  }
  return [];
}

export function ClassSchedulePage() {
  const { t } = useTranslation(["pages", "common"]);
  const school = useAuthStore((s) => s.school);
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const schoolId = school?.id || "";
  const schoolName = school?.name || "";
  const canEdit = canEditClassSchedule(user?.role, capabilities);
  const { toast, showToast } = usePageToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [bell, setBell] = useState<BellScheduleDto | null>(null);
  const [entries, setEntries] = useState<TimetableEntryDto[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOption[]>([]);
  const [teachers, setTeachers] = useState<StaffRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [classroomId, setClassroomId] = useState("");
  const [viewMode, setViewMode] = useState<"CLASS" | "TEACHER">("CLASS");
  const [classGroupId, setClassGroupId] = useState("");
  const [classLoading, setClassLoading] = useState(false);
  const [lensTeacherId, setLensTeacherId] = useState("");
  const [lensEntries, setLensEntries] = useState<TimetableEntryDto[]>([]);
  const [lensLoading, setLensLoading] = useState(false);
  const [draft, setDraft] = useState<Record<string, DraftCell>>({});
  const [dirty, setDirty] = useState(false);
  const [cellModal, setCellModal] = useState<{ day: number; periodId: string } | null>(null);
  const [bellModal, setBellModal] = useState(false);
  const [copyModal, setCopyModal] = useState(false);
  const [copyTargetId, setCopyTargetId] = useState("");
  const [periodDraft, setPeriodDraft] = useState<
    Array<{
      periodNumber: number;
      label: string;
      shortCode: string;
      startTime: string;
      endTime: string;
      periodType: string;
    }>
  >([]);
  const [bellDaysDraft, setBellDaysDraft] = useState<number[]>([1, 2, 3, 4, 5]);
  const [cellForm, setCellForm] = useState({
    teacherId: "",
    subjectId: "",
  });
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [effectiveTo, setEffectiveTo] = useState("");
  const [yearBounds, setYearBounds] = useState<{ start: string; end: string } | null>(null);
  const [slotInfo, setSlotInfo] = useState<SlotAvailabilityDto | null>(null);
  const [loadingSlot, setLoadingSlot] = useState(false);
  const [slotError, setSlotError] = useState("");
  const [health, setHealth] = useState<ScheduleHealthDto | null>(null);
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [autoFilling, setAutoFilling] = useState(false);
  const [conflictModal, setConflictModal] = useState<{
    findings: Array<{
      code: string;
      severity: string;
      overrideable: boolean;
      overridden?: boolean;
      message: string;
      key: string;
      entryIds?: string[];
    }>;
    selected: Set<string>;
    reasons: Record<string, string>;
  } | null>(null);
  const [autoModalOpen, setAutoModalOpen] = useState(false);
  const [autoMode, setAutoMode] = useState<"fill" | "repair">("fill");
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoProposal, setAutoProposal] = useState<AutoScheduleProposalDto | null>(null);
  const [autoSelected, setAutoSelected] = useState<Set<number>>(new Set());
  const [autoError, setAutoError] = useState("");
  const [limitsModal, setLimitsModal] = useState(false);
  const [profiles, setProfiles] = useState<TeacherSchedulingProfileDto[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [profilesSaving, setProfilesSaving] = useState(false);
  const [auditModal, setAuditModal] = useState(false);
  const [auditRows, setAuditRows] = useState<ScheduleAuditDto[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const slotReqRef = useRef(0);
  const lensReqRef = useRef(0);
  const classReqRef = useRef(0);

  const selectedClassroom = useMemo(
    () => classrooms.find((c) => c.id === classroomId) || null,
    [classrooms, classroomId]
  );

  const classGroups = useMemo(
    () => classrooms.filter((c) => !c.subjectId),
    [classrooms]
  );
  const selectedClassGroup = useMemo(
    () => classrooms.find((c) => c.id === classGroupId) || null,
    [classrooms, classGroupId]
  );
  const classPickerOptions = classGroups.length ? classGroups : classrooms;
  const classRooms = useMemo(
    () =>
      classrooms.filter(
        (c) => c.id === classGroupId || c.parentClassroomId === classGroupId
      ),
    [classrooms, classGroupId]
  );

  const loadClassGrid = useCallback(
    async (bellId: string, classId: string) => {
      const reqId = ++classReqRef.current;
      if (!schoolId || !bellId || !classId) {
        setEntries([]);
        setDraft({});
        setClassLoading(false);
        return;
      }
      setClassLoading(true);
      try {
        const rows = await classScheduleApi.listTimetable(schoolId, {
          bellScheduleId: bellId,
          classGroupId: classId,
        });
        if (classReqRef.current !== reqId) return;
        setEntries(rows);
        setDraft(entriesToDraft(rows));
        applyEffectiveFromEntries(rows, setEffectiveFrom, setEffectiveTo);
        setDirty(false);
      } catch (err: any) {
        if (classReqRef.current === reqId) {
          setEntries([]);
          setDraft({});
          showToast(err?.message || "Failed to load timetable", "error");
        }
      } finally {
        if (classReqRef.current === reqId) setClassLoading(false);
      }
    },
    [schoolId, showToast]
  );

  const loadHealth = useCallback(
    async (bellId: string) => {
      if (!schoolId || !bellId) return;
      try {
        setHealth(await classScheduleApi.getScheduleHealth(schoolId, { bellScheduleId: bellId }));
      } catch {
        setHealth(null);
      }
    },
    [schoolId]
  );

  const openLimits = async () => {
    if (!schoolId) return;
    setLimitsModal(true);
    setProfilesLoading(true);
    try {
      setProfiles(await classScheduleApi.listSchedulingProfiles(schoolId));
    } catch (err: any) {
      showToast(err?.message || "Failed to load teacher limits", "error");
    } finally {
      setProfilesLoading(false);
    }
  };

  const openAudit = async () => {
    if (!schoolId) return;
    setAuditModal(true);
    setAuditLoading(true);
    try {
      setAuditRows(await classScheduleApi.listScheduleAudit(schoolId));
    } catch (err: any) {
      showToast(err?.message || "Failed to load schedule history", "error");
      setAuditRows([]);
    } finally {
      setAuditLoading(false);
    }
  };

  const saveLimits = async () => {
    if (!schoolId) return;
    setProfilesSaving(true);
    try {
      await Promise.all(
        profiles.map((profile) =>
          classScheduleApi.saveSchedulingProfile(schoolId, profile.teacherId, profile)
        )
      );
      showToast("Teacher limits saved", "success");
      setLimitsModal(false);
      if (bell) void loadHealth(bell.id);
    } catch (err: any) {
      showToast(err?.message || "Failed to save teacher limits", "error");
    } finally {
      setProfilesSaving(false);
    }
  };

  useEffect(() => {
    void (async () => {
      if (!schoolId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [bellRow, roomsRaw, staffRaw, subjectsRaw, calendarRaw] = await Promise.all([
          classScheduleApi.ensureBellSchedule(schoolId),
          classScheduleApi.fetchClassrooms(schoolId),
          classScheduleApi.fetchTeachers(schoolId),
          classScheduleApi.fetchSubjects(schoolId),
          classScheduleApi.fetchAcademicCalendar(schoolId).catch(() => null),
        ]);
        setBell(bellRow);
        setYearBounds(extractYearBounds(calendarRaw));
        if (bellRow) void loadHealth(bellRow.id);
        const rooms = asArray<ClassroomOption>(roomsRaw);
        setClassrooms(rooms);
        setTeachers(asArray<StaffRow>(staffRaw).filter((s) => !s.role || s.role === "TEACHER"));
        setSubjects(asArray<SubjectRow>(subjectsRaw));
        const firstId = rooms[0]?.id || "";
        const firstRoom = rooms.find((room) => room.id === firstId);
        const initialClassId =
          firstRoom?.parentClassroomId ||
          firstId ||
          rooms.find((room) => !room.subjectId)?.id ||
          "";
        setClassGroupId(initialClassId);
        setClassroomId(initialClassId || firstId);
        if (initialClassId && bellRow) {
          await loadClassGrid(bellRow.id, initialClassId);
        }
        setDirty(false);
      } catch (err: any) {
        showToast(err?.message || t("classSchedule.toast.loadSchedulesFailed"), "error");
      } finally {
        setLoading(false);
      }
    })();
  }, [schoolId, showToast, loadHealth, loadClassGrid]);

  const loadTeacherLens = async (teacherId: string) => {
    const reqId = ++lensReqRef.current;
    setLensTeacherId(teacherId);
    if (!teacherId || !schoolId || !bell) {
      setLensEntries([]);
      setLensLoading(false);
      return;
    }
    setLensLoading(true);
    try {
      const rows = await classScheduleApi.listTimetable(schoolId, {
        bellScheduleId: bell.id,
        teacherId,
      });
      if (lensReqRef.current === reqId) setLensEntries(rows);
    } catch (err: any) {
      if (lensReqRef.current === reqId) {
        showToast(err?.message || "Failed to load the teacher view", "error");
        setLensEntries([]);
      }
    } finally {
      if (lensReqRef.current === reqId) setLensLoading(false);
    }
  };

  const confirmDiscardDirty = async (): Promise<boolean> => {
    if (!dirty) return true;
    return confirmAction({
      title: t("classSchedule.confirm.discardTitle", {
        defaultValue: "Discard unsaved changes?",
      }),
      text: t("classSchedule.confirm.discardText", {
        defaultValue:
          "Switching classes will discard your unsaved timetable edits.",
      }),
      confirmText: t("common:discard", { defaultValue: "Discard" }),
      danger: true,
    });
  };

  const onClassChange = async (id: string) => {
    if (id === classGroupId) return;
    const ok = await confirmDiscardDirty();
    if (!ok) return;
    setClassGroupId(id);
    setClassroomId(id);
    if (bell) await loadClassGrid(bell.id, id);
  };

  const openCell = (day: number, periodId: string) => {
    if (!canEdit || !bell || !schoolId) return;
    const key = cellKey(day, periodId);
    const existing = draft[key];
    const defaultTeacher =
      existing?.teacherId ||
      selectedClassGroup?.ownerTeacherId ||
      selectedClassGroup?.ownerTeacher?.id ||
      "";
    const defaultSubject =
      existing?.subjectId ||
      classRooms.find((room) => room.subjectId)?.subjectId ||
      selectedClassGroup?.subjectId ||
      "";
    const focusRoomId =
      classRooms.find((room) => room.subjectId === defaultSubject)?.id ||
      classGroupId ||
      classroomId;
    setCellForm({ teacherId: defaultTeacher, subjectId: defaultSubject || "" });
    setCellModal({ day, periodId });
    setSlotInfo(null);
    setSlotError("");
    setLoadingSlot(true);
    const reqId = ++slotReqRef.current;
    void (async () => {
      try {
        const info = await classScheduleApi.getSlotAvailability(schoolId, {
          bellScheduleId: bell.id,
          dayOfWeek: day,
          schedulePeriodId: periodId,
          classroomId: focusRoomId || undefined,
          subjectId: defaultSubject || undefined,
        });
        if (slotReqRef.current === reqId) setSlotInfo(info);
      } catch (err: any) {
        if (slotReqRef.current === reqId) {
          setSlotInfo(null);
          setSlotError(err?.message || t("classSchedule.availabilityFailed", {
            defaultValue: "Could not load teacher availability.",
          }));
        }
      } finally {
        if (slotReqRef.current === reqId) setLoadingSlot(false);
      }
    })();
  };

  const pickBestTeacher = () => {
    if (!slotInfo) return;
    const best = slotInfo.teachers.find((x) => x.status === "AVAILABLE");
    if (!best) return;
    const preferredSubject =
      cellForm.subjectId ||
      slotInfo.classroom?.subjectId ||
      slotInfo.subjectsForClass[0]?.id ||
      "";
    setCellForm({ teacherId: best.teacherId, subjectId: preferredSubject });
  };

  const applyCell = () => {
    if (!cellModal || !classGroupId) return;
    const teacherId = cellForm.teacherId;
    const staffMatch = teachers.find((t) => t.id === teacherId);
    const slotMatch = slotInfo?.teachers.find((a) => a.teacherId === teacherId);
    if (!teacherId || (!staffMatch && !slotMatch)) {
      showToast(t("classSchedule.toast.selectTeacher"), "error");
      return;
    }
    const teacherName = staffMatch?.name || slotMatch?.teacherName || "";
    const subject = subjects.find((s) => s.id === cellForm.subjectId);
    const subjectId = subject?.id || null;
    const hasSubjectRooms = classRooms.some((room) => room.subjectId);
    let targetRoom = subjectId
      ? classRooms.find((room) => room.subjectId === subjectId)
      : classRooms.find((room) => room.id === classGroupId);
    if (!targetRoom && subjectId && hasSubjectRooms) {
      showToast(
        t("classSchedule.toast.noSubjectRoom", {
          defaultValue:
            "This subject has no room in this class yet. Assign it to the class first.",
        }),
        "error"
      );
      return;
    }
    targetRoom = targetRoom || classRooms.find((room) => room.id === classGroupId) || classRooms[0];
    if (!targetRoom) return;
    const key = cellKey(cellModal.day, cellModal.periodId);
    setDraft((prev) => ({
      ...prev,
      [key]: {
        classroomId: targetRoom.id,
        teacherId,
        teacherName,
        subjectId,
        subjectName: subject?.name || null,
        dayOfWeek: cellModal.day,
        schedulePeriodId: cellModal.periodId,
      },
    }));
    setDirty(true);
    setCellModal(null);
  };

  const clearCell = () => {
    if (!cellModal) return;
    const key = cellKey(cellModal.day, cellModal.periodId);
    setDraft((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setDirty(true);
    setCellModal(null);
  };

  const exportFindingsCsv = () => {
    const findings = health?.findings || [];
    if (!findings.length) {
      showToast("No schedule findings to export.", "info");
      return;
    }
    const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = [
      "severity,code,overridden,message",
      ...findings.map((finding) =>
        [
          finding.severity,
          finding.code,
          finding.overridden ? "yes" : "no",
          escape(finding.message),
        ].join(",")
      ),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `schedule-findings-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const publishGrid = async () => {
    if (!bell || !schoolId || !classGroupId) return;
    const ok = await confirmAction({
      title: "Publish this timetable?",
      text: "Draft entries become visible to teachers, students and parents.",
      confirmText: "Publish",
    });
    if (!ok) return;
    try {
      const roomIds = classRooms.length ? classRooms.map((room) => room.id) : [classroomId];
      let updated = 0;
      for (const roomId of roomIds) {
        const result = await classScheduleApi.publishTimetable(schoolId, {
          bellScheduleId: bell.id,
          classroomId: roomId,
        });
        updated += result.updated;
      }
      showToast(`${updated} entries published`, "success");
      await loadClassGrid(bell.id, classGroupId);
    } catch (err: any) {
      showToast(err?.message || "Failed to publish timetable", "error");
    }
  };

  const saveGrid = async (
    overrides?: Array<{ code: string; findingKey: string; reason: string }>
  ) => {
    if (!canEdit || !bell || !classGroupId || !schoolId) return;
    if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
      showToast(
        t("classSchedule.toast.effectiveRangeInvalid", {
          defaultValue: "Effective start date must be on or before the end date.",
        }),
        "error"
      );
      return;
    }
    if (yearBounds) {
      const outside =
        (effectiveFrom && (effectiveFrom < yearBounds.start || effectiveFrom > yearBounds.end)) ||
        (effectiveTo && (effectiveTo < yearBounds.start || effectiveTo > yearBounds.end));
      if (outside) {
        showToast(
          `Effective dates are outside the academic year window (${yearBounds.start} → ${yearBounds.end}). Saving anyway.`,
          "info"
        );
      }
    }
    setSaving(true);
    try {
      const payloadEntries = Object.values(draft).map((d) => ({
        classroomId: d.classroomId,
        teacherId: d.teacherId,
        subjectId: d.subjectId,
        dayOfWeek: d.dayOfWeek,
        schedulePeriodId: d.schedulePeriodId,
      }));
      const saved = await classScheduleApi.putTimetable(schoolId, {
        bellScheduleId: bell.id,
        classGroupId,
        effectiveFrom: effectiveFrom || undefined,
        effectiveTo: effectiveTo || undefined,
        entries: payloadEntries,
        gridRevision: timetableRevision(entries),
        ...(overrides?.length ? { overrides } : {}),
      });
      setEntries(saved);
      setDraft(entriesToDraft(saved));
      applyEffectiveFromEntries(saved, setEffectiveFrom, setEffectiveTo);
      setDirty(false);
      showToast(t("classSchedule.toast.timetableSaved"), "success");
      void loadHealth(bell.id);
    } catch (err: any) {
      if (err?.code === "STALE_SCHEDULE") {
        showToast(err?.message || "This timetable changed elsewhere. Reloading…", "error");
        if (bell) await loadClassGrid(bell.id, classGroupId);
      } else {
        const data = err?.response?.data;
        const conflicts = data?.findings ?? data?.conflicts ?? err?.conflicts;
        if (Array.isArray(conflicts) && conflicts.length) {
          setConflictModal({
            findings: conflicts,
            selected: new Set(
              conflicts.filter((finding: any) => finding.overrideable).map((finding: any) => finding.key)
            ),
            reasons: {},
          });
        } else {
          showToast(err?.message || t("classSchedule.toast.saveTimetableFailed"), "error");
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const runAutoFill = async () => {
    if (!canEdit || !bell || !classGroupId || !schoolId) return;
    setAutoMode("fill");
    setAutoModalOpen(true);
    setAutoLoading(true);
    setAutoError("");
    setAutoProposal(null);
    setAutoSelected(new Set());
    setAutoFilling(true);
    try {
      const proposal = await classScheduleApi.autoSchedule(schoolId, {
        bellScheduleId: bell.id,
        classroomIds: classRooms.length ? classRooms.map((room) => room.id) : [classroomId],
        effectiveFrom: effectiveFrom || undefined,
        effectiveTo: effectiveTo || undefined,
        lockedEntries: Object.values(draft).map((cell) => ({
          classroomId: cell.classroomId,
          teacherId: cell.teacherId,
          dayOfWeek: cell.dayOfWeek,
          schedulePeriodId: cell.schedulePeriodId,
        })),
        seed: 1,
      });
      setAutoProposal(proposal);
      setAutoSelected(new Set(proposal.assignments.map((_, index) => index)));
    } catch (err: any) {
      setAutoError(err?.message || "Failed to build schedule suggestions");
    } finally {
      setAutoLoading(false);
      setAutoFilling(false);
    }
  };

  const runRepair = async () => {
    if (!canEdit || !bell || !classGroupId || !schoolId) return;
    setAutoMode("repair");
    setAutoModalOpen(true);
    setAutoLoading(true);
    setAutoError("");
    setAutoProposal(null);
    setAutoSelected(new Set());
    try {
      const roomIds = classRooms.length ? classRooms.map((room) => room.id) : [classroomId];
      const proposals: AutoScheduleProposalDto[] = [];
      for (const roomId of roomIds) {
        proposals.push(
          await classScheduleApi.repairSchedule(schoolId, {
            bellScheduleId: bell.id,
            classroomId: roomId,
            effectiveFrom: effectiveFrom || undefined,
            effectiveTo: effectiveTo || undefined,
            seed: 1,
          })
        );
      }
      if (!proposals.length) throw new Error("Failed to repair the schedule");
      // Merge per-room proposals. Repair ids are `repair-N`, so shift them by
      // the number of damaged entries already collected to keep the mapping.
      const merged: AutoScheduleProposalDto = {
        ...proposals[0],
        solved: proposals.every((proposal) => proposal.solved),
        assignments: [],
        unplaced: [],
        damagedEntryIds: [],
        metrics: {
          placed: 0,
          demanded: 0,
          teacherLoad: {},
          maxStreak: 0,
          minRestMinutes: null,
        },
      };
      for (const proposal of proposals) {
        const offset = (merged.damagedEntryIds || []).length;
        for (const assignment of proposal.assignments) {
          const match = /^repair-(\d+)$/.exec(assignment.requirementId);
          merged.assignments.push(
            match
              ? { ...assignment, requirementId: `repair-${Number(match[1]) + offset}` }
              : assignment
          );
        }
        merged.damagedEntryIds!.push(...(proposal.damagedEntryIds || []));
        merged.unplaced.push(...proposal.unplaced);
        merged.metrics.placed += proposal.metrics.placed;
        merged.metrics.demanded += proposal.metrics.demanded;
        merged.metrics.maxStreak = Math.max(
          merged.metrics.maxStreak,
          proposal.metrics.maxStreak
        );
        const rest = proposal.metrics.minRestMinutes;
        merged.metrics.minRestMinutes =
          rest == null
            ? merged.metrics.minRestMinutes
            : merged.metrics.minRestMinutes == null
              ? rest
              : Math.min(merged.metrics.minRestMinutes, rest);
        for (const [teacherId, load] of Object.entries(proposal.metrics.teacherLoad || {})) {
          merged.metrics.teacherLoad[teacherId] =
            (merged.metrics.teacherLoad[teacherId] || 0) + load;
        }
      }
      setAutoProposal(merged);
      setAutoSelected(new Set(merged.assignments.map((_, index) => index)));
    } catch (err: any) {
      setAutoError(err?.message || "Failed to repair the schedule");
    } finally {
      setAutoLoading(false);
    }
  };

  const toggleAutoSuggestion = (index: number) => {
    setAutoSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const applyAutoFill = () => {
    if (!autoProposal) return;
    // The draft is the whole class's grid; keep proposals for its rooms only.
    const allowedRoomIds = new Set(
      classRooms.length ? classRooms.map((room) => room.id) : [classroomId]
    );
    const chosen = autoProposal.assignments.filter(
      (suggestion, index) =>
        autoSelected.has(index) && allowedRoomIds.has(suggestion.classroomId)
    );
    if (!chosen.length) return;
    setDraft((prev) => {
      const next = { ...prev };
      // Repair assignments are keyed `repair-N`, matching damagedEntryIds[N].
      // Only drop a conflicting original when its replacement is selected;
      // unplaced or deselected repairs must leave the original untouched.
      if (autoMode === "repair" && autoProposal.damagedEntryIds?.length) {
        const damagedByIndex = autoProposal.damagedEntryIds;
        const entryById = new Map(entries.map((entry) => [entry.id, entry]));
        autoProposal.assignments.forEach((suggestion, index) => {
          if (!autoSelected.has(index)) return;
          const match = /^repair-(\d+)$/.exec(suggestion.requirementId);
          if (!match) return;
          const damagedId = damagedByIndex[Number(match[1])];
          const damagedEntry = damagedId ? entryById.get(damagedId) : null;
          if (damagedEntry) {
            delete next[cellKey(damagedEntry.dayOfWeek, damagedEntry.schedulePeriodId)];
          }
        });
      }
      for (const suggestion of chosen) {
        const slots = [
          suggestion.schedulePeriodId,
          ...(suggestion.secondPeriodId ? [suggestion.secondPeriodId] : []),
        ];
        for (const periodId of slots) {
          const key = cellKey(suggestion.dayOfWeek, periodId);
          if (next[key]) continue;
          next[key] = {
            classroomId: suggestion.classroomId,
            teacherId: suggestion.teacherId,
            teacherName: suggestion.teacherName || "",
            subjectId: suggestion.subjectId,
            subjectName: suggestion.subjectName || null,
            dayOfWeek: suggestion.dayOfWeek,
            schedulePeriodId: periodId,
          };
        }
      }
      return next;
    });
    setDirty(true);
    setAutoModalOpen(false);
    showToast(`Applied ${chosen.length} suggested lesson(s). Review, then Save.`, "success");
  };

  const downloadPdf = () => {
    if (!bell) return;
    const academicYear = yearBounds
      ? (() => {
          const startYear = new Date(`${yearBounds.start}T12:00:00`).getFullYear();
          const endYear = new Date(`${yearBounds.end}T12:00:00`).getFullYear();
          return startYear === endYear ? String(startYear) : `${startYear}-${endYear}`;
        })()
      : undefined;
    const common = {
      bellName: bell.name,
      periods: bell.periods || [],
      daysOfWeek: bell.daysOfWeek,
      schoolName,
      address: school?.address,
      academicYear,
      logoUrl: school?.logoUrl,
    };
    if (viewMode === "TEACHER") {
      if (!lensTeacherId) return;
      void downloadTeacherSchedulePdf({
        ...common,
        title:
          teachers.find((teacher) => teacher.id === lensTeacherId)?.name ||
          t("common:teacher"),
        cells: entriesToTeacherPdfCells(lensEntries),
      });
      return;
    }
    if (!classGroupId) return;
    void downloadClassSchedulePdf({
      ...common,
      title: selectedClassGroup?.name || selectedClassroom?.name || t("classSchedule.classroom"),
      cells: entriesToClassPdfCells(
        entries.filter((entry) => entry.bellScheduleId === bell.id)
      ),
      effectiveFrom,
      effectiveTo,
    });
  };

  const openBellEditor = () => {
    if (!canEdit || !bell) return;
    setPeriodDraft(
      bell.periods.map((p) => ({
        periodNumber: p.periodNumber,
        label: p.label,
        shortCode: p.shortCode,
        startTime: p.startTime,
        endTime: p.endTime,
        periodType: p.periodType || "LESSON",
      }))
    );
    setBellDaysDraft(bell.daysOfWeek?.length ? bell.daysOfWeek : [1, 2, 3, 4, 5]);
    setBellModal(true);
  };

  const saveBellPeriods = async () => {
    if (!canEdit || !bell) return;
    if (!bellDaysDraft.length) {
      showToast("Choose at least one teaching day.", "error");
      return;
    }
    for (let i = 0; i < periodDraft.length; i++) {
      const period = periodDraft[i];
      if (!period.startTime || !period.endTime || period.startTime >= period.endTime) {
        showToast(`${period.label || `Period ${i + 1}`}: start time must be before end time.`, "error");
        return;
      }
      for (let j = i + 1; j < periodDraft.length; j++) {
        const other = periodDraft[j];
        if (
          timeOverlap(period.startTime, period.endTime, other.startTime, other.endTime)
        ) {
          showToast(
            `${period.label || `Period ${i + 1}`} overlaps ${other.label || `Period ${j + 1}`}.`,
            "error"
          );
          return;
        }
      }
    }
    const payload = periodDraft.map((p, i) => ({ ...p, orderIndex: i }));
    setSaving(true);
    try {
      let updated: BellScheduleDto;
      try {
        updated = await classScheduleApi.replacePeriods(bell.id, payload, {
          daysOfWeek: bellDaysDraft,
        });
      } catch (err: any) {
        if (err?.code !== "PERIODS_IN_USE") throw err;
        const ok = await confirmAction({
          title: t("classSchedule.confirm.replacePeriodsTitle", {
            defaultValue: "Replace bell periods?",
          }),
          text: t("classSchedule.confirm.replacePeriodsText", {
            count: Number(err?.response?.data?.entries) || 0,
            defaultValue:
              "This will remove existing scheduled lessons tied to the current periods. Continue?",
          }),
          confirmText: t("common:continue", { defaultValue: "Continue" }),
          danger: true,
        });
        if (!ok) return;
        updated = await classScheduleApi.replacePeriods(bell.id, payload, {
          force: true,
          daysOfWeek: bellDaysDraft,
        });
      }
      setBell(updated);
      setDraft({});
      setEntries([]);
      setDirty(false);
      setBellModal(false);
      showToast(t("classSchedule.toast.bellUpdated"), "success");
      if (classGroupId) await loadClassGrid(updated.id, classGroupId);
      void loadHealth(updated.id);
    } catch (err: any) {
      showToast(err?.message || t("classSchedule.toast.bellFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const copyFromCurrent = async () => {
    if (!canEdit || !bell || !copyTargetId || !schoolId || !classGroupId) return;
    setSaving(true);
    try {
      const targetRooms = classrooms.filter(
        (room) => room.id === copyTargetId || room.parentClassroomId === copyTargetId
      );
      let copied = 0;
      let skipped = 0;
      for (const source of classRooms) {
        const target = source.subjectId
          ? targetRooms.find((room) => room.subjectId === source.subjectId)
          : targetRooms.find((room) => !room.subjectId) || targetRooms[0];
        if (!target || target.id === source.id) {
          skipped += 1;
          continue;
        }
        await classScheduleApi.copyClassroom(schoolId, {
          bellScheduleId: bell.id,
          fromClassroomId: source.id,
          toClassroomId: target.id,
        });
        copied += 1;
      }
      setCopyModal(false);
      if (skipped) {
        showToast(
          `${copied} room(s) copied · ${skipped} skipped (no matching subject room).`,
          copied ? "success" : "info"
        );
      } else {
        showToast(t("classSchedule.toast.copiedClassroom"), "success");
      }
    } catch (err: any) {
      showToast(err?.message || t("classSchedule.toast.copyFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <PageShell width="wide" className="py-16 flex items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        Loading class schedules…
      </PageShell>
    );
  }

  if (!schoolId) {
    return (
      <PageShell width="wide" className="py-16">
        <div className="rounded-[32px] border border-dashed border-slate-200 bg-white p-12 text-center">
          <p className="text-slate-500 text-sm font-medium">
            School context is missing. Sign out and sign in again, then reopen Class Schedules.
          </p>
        </div>
      </PageShell>
    );
  }

  const periods: SchedulePeriodDto[] = bell?.periods || [];
  const gridDays =
    bell?.daysOfWeek && bell.daysOfWeek.length ? bell.daysOfWeek : [...GRID_DAYS];

  return (
    <PageShell width="wide" className="print:max-w-none">
      <PageToast toast={toast} />
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="print:hidden"
      >
        <PageHeader
          title={t("classSchedule.title")}
          subtitle={canEdit ? t("classSchedule.subtitle") : t("classSchedule.subtitleViewOnly")}
          actions={
            <>
              {canEdit && viewMode === "CLASS" ? (
                <>
                  <Button type="button" variant="secondary" size="compact" onClick={openBellEditor}>
                    <Settings2 className="w-4 h-4" />
                    Bell periods
                  </Button>
                  <Button type="button" variant="secondary" size="compact" onClick={() => void openLimits()}>
                    <Gauge className="w-4 h-4" />
                    Teacher limits
                  </Button>
                  <Button type="button" variant="secondary" size="compact" onClick={() => void openAudit()}>
                    <History className="w-4 h-4" />
                    History
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={() => {
                      setCopyTargetId("");
                      setCopyModal(true);
                    }}
                    disabled={!classroomId || Object.keys(draft).length === 0}
                  >
                    <Copy className="w-4 h-4" />
                    Copy to…
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={() => void runAutoFill()}
                    disabled={!classGroupId || autoFilling}
                  >
                    {autoFilling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
                    Auto-fill
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={() => void runRepair()}
                    disabled={!classGroupId || autoFilling}
                  >
                    <Wrench className="w-4 h-4" />
                    Repair
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={downloadPdf}
                disabled={
                  viewMode === "TEACHER"
                    ? !lensTeacherId || lensLoading || (bell?.periods || []).length === 0
                    : !classGroupId || classLoading || (bell?.periods || []).length === 0
                }
              >
                <FileDown className="w-4 h-4" />
                PDF
              </Button>
              {canEdit && viewMode === "CLASS" ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={() => void publishGrid()}
                    disabled={!classGroupId || dirty}
                    title={dirty ? "Save or discard your changes before publishing" : undefined}
                  >
                    <UploadCloud className="w-4 h-4" />
                    Publish
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="compact"
                    onClick={() => void saveGrid()}
                    disabled={(!dirty && !effectiveRangeDirty(entries, effectiveFrom, effectiveTo)) || saving || !classGroupId}
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Save
                  </Button>
                </>
              ) : null}
            </>
          }
        />
      </motion.div>

      {!canEdit ? (
        <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-sm text-slate-600 font-medium print:hidden">
          {t("classSchedule.viewOnlyBanner")}
        </div>
      ) : null}

      <Surface as="div" className="p-6 sm:p-8 space-y-6">
        <SegmentedTabs
          size="lg"
          ariaLabel={t("classSchedule.title")}
          value={viewMode}
          onChange={(mode) => {
            setViewMode(mode);
            if (mode === "TEACHER" && !lensTeacherId && teachers[0]) {
              void loadTeacherLens(teachers[0].id);
            }
          }}
          options={[
            { value: "CLASS", label: t("classSchedule.byClass", { defaultValue: "By class" }) },
            { value: "TEACHER", label: t("classSchedule.byTeacher", { defaultValue: "By teacher" }) },
          ]}
        />
        <div className="flex flex-col sm:flex-row gap-4 sm:items-end print:hidden">
          {viewMode === "CLASS" ? (
            <>
              <SelectField
                label={t("classSchedule.classGroup", { defaultValue: "Class" })}
                density="compact"
                containerClassName="flex-1 min-w-0"
                value={classGroupId}
                onChange={(e) => void onClassChange(e.target.value)}
              >
                {classPickerOptions.length === 0 && <option value="">No classes yet</option>}
                {classPickerOptions.map((classGroup) => (
                  <option key={classGroup.id} value={classGroup.id}>
                    {classGroup.name}
                  </option>
                ))}
              </SelectField>
              <TextField
                label={t("classSchedule.effectiveFrom")}
                type="date"
                density="compact"
                className="font-mono"
                value={effectiveFrom}
                disabled={!canEdit}
                onChange={(e) => {
                  if (!canEdit) return;
                  setEffectiveFrom(e.target.value);
                  setDirty(true);
                }}
              />
              <TextField
                label={t("classSchedule.effectiveTo")}
                type="date"
                density="compact"
                className="font-mono"
                value={effectiveTo}
                disabled={!canEdit}
                onChange={(e) => {
                  if (!canEdit) return;
                  setEffectiveTo(e.target.value);
                  setDirty(true);
                }}
              />
            </>
          ) : (
            <SelectField
              label={t("classSchedule.teacherView", { defaultValue: "Teacher" })}
              density="compact"
              containerClassName="flex-1 min-w-0"
              value={lensTeacherId}
              onChange={(e) => void loadTeacherLens(e.target.value)}
            >
              <option value="">{t("classSchedule.selectTeacher")}</option>
              {teachers.map((teacher) => (
                <option key={teacher.id} value={teacher.id}>
                  {teacher.name}
                </option>
              ))}
            </SelectField>
          )}
          <div className="text-sm text-slate-500 font-medium flex items-center gap-2 pb-1">
            <CalendarClock className="w-4 h-4 text-indigo-600" />
            {bell?.name || t("classSchedule.modals.bellSchedule")}
            {dirty && <span className="text-amber-600 font-bold">· {t("classSchedule.modals.unsaved")}</span>}
          </div>
        </div>
        {viewMode === "CLASS" && classGroupId && (
          <p className="flex items-center gap-2 text-xs font-bold text-slate-500 print:hidden">
            {classLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {t("classSchedule.loadingClassTimetable", {
                  defaultValue: "Loading class timetable…",
                })}
              </>
            ) : (
              t("classSchedule.classTimetableSummary", {
                defaultValue: "Class timetable · {{lessons}} lessons across {{rooms}} rooms",
                lessons: entries.length,
                rooms: Math.max(classRooms.length, 1),
              })
            )}
          </p>
        )}
        {viewMode === "CLASS" && yearBounds && (
          <p className="text-xs text-slate-500 font-medium print:hidden">
            Academic year window:{" "}
            <span className="font-mono">
              {yearBounds.start} → {yearBounds.end}
            </span>
            . Leave effective dates empty for an open-ended timetable.
          </p>
        )}

        {viewMode === "CLASS" && canEdit && classRooms.length > 0 && health && (() => {
          const occs = classRooms.flatMap((room) => {
            const occ = health.classroomOccupancy.find((o) => o.classroomId === room.id);
            return occ ? [occ] : [];
          });
          if (!occs.length) return null;
          const lessons = occs.reduce((sum, occ) => sum + occ.lessons, 0);
          const totalSlots = occs.reduce((sum, occ) => sum + occ.totalSlots, 0);
          const fillRate = totalSlots ? Math.round((lessons / totalSlots) * 100) : 0;
          return (
            <p className="text-xs text-slate-500 font-medium print:hidden">
              Class occupancy this week:{" "}
              <span className="font-mono">
                {lessons}/{totalSlots}
              </span>{" "}
              slots ({fillRate}%).{" "}
              {fillRate < 100
                ? "Use Auto-fill to suggest lessons for the open periods."
                : "Every period is occupied."}
            </p>
          );
        })()}

        {viewMode === "CLASS" && (
          <>
        <div className="hidden print:block mb-4">
          <h2 className="text-xl font-extrabold tracking-tight">
            {selectedClassGroup?.name || selectedClassroom?.name || t("classSchedule.classroom")} — {t("classSchedule.modals.weeklyTimetable")}
          </h2>
          <p className="text-sm text-slate-600">{bell?.name}</p>
        </div>

        {classrooms.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center text-slate-500 font-medium">
            {canEdit
              ? "Create classrooms first, then build their weekly schedule here."
              : t("classSchedule.emptyNoTimetable")}
          </div>
        ) : periods.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center text-slate-500 font-medium">
            {canEdit ? "Define bell periods to start the grid." : t("classSchedule.emptyNoBell")}
          </div>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <MatrixScrollHint label={t("classSchedule.swipeHint")} />
            <table className="w-full min-w-[720px] border-collapse">
              <thead>
                <tr>
                  <th className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 p-2 w-28">
                    Period
                  </th>
                  {gridDays.map((d) => (
                    <th
                      key={d}
                      className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 p-2"
                    >
                      {DAY_LABELS[d]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {periods.map((period) => {
                  const instructional = period.isInstructional !== false;
                  return (
                  <tr
                    key={period.id}
                    className={`border-t border-slate-100 ${instructional ? "" : "bg-slate-50/70"}`}
                  >
                    <td className="p-2 align-top">
                      <div className="text-sm font-extrabold tracking-tight text-slate-900">
                        {period.shortCode}
                      </div>
                      <div className="text-xs font-mono text-slate-500">
                        {period.startTime}–{period.endTime}
                      </div>
                      {!instructional && (
                        <span className="mt-1 inline-flex rounded-md bg-slate-200/70 px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide text-slate-600">
                          {period.periodType || "BREAK"}
                        </span>
                      )}
                    </td>
                    {!instructional ? (
                      <td
                        colSpan={gridDays.length}
                        className="p-2 align-middle text-xs font-bold uppercase tracking-wider text-slate-400"
                      >
                        {period.periodType || "BREAK"} · no lessons
                      </td>
                    ) : (
                    gridDays.map((day) => {
                      const key = cellKey(day, period.id);
                      const cell = draft[key];
                      const cellClass = `w-full min-h-[72px] text-left rounded-2xl border p-3 transition-colors print:cursor-default ${
                        cell
                          ? "border-indigo-100 bg-indigo-50/60"
                          : "border-dashed border-slate-200 bg-slate-50/50"
                      } ${canEdit ? (cell ? "hover:bg-indigo-50" : "hover:border-indigo-200 hover:bg-white") : "cursor-default"}`;
                      const cellBody = cell ? (
                        <>
                          <p className="text-sm font-bold text-slate-900 leading-snug">
                            {cell.subjectName || t("classSchedule.modals.class")}
                          </p>
                          <p className="text-xs text-slate-500 mt-1">{cell.teacherName}</p>
                        </>
                      ) : canEdit ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 print:hidden">
                          <Plus className="w-3.5 h-3.5" />
                          Assign
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-slate-400">—</span>
                      );
                      return (
                        <td key={key} className="p-1.5 align-top">
                          {canEdit ? (
                            <button
                              type="button"
                              onClick={() => openCell(day, period.id)}
                              className={cellClass}
                            >
                              {cellBody}
                            </button>
                          ) : (
                            <div className={cellClass}>{cellBody}</div>
                          )}
                        </td>
                      );
                    })
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {entries.length === 0 && !dirty && classrooms.length > 0 && periods.length > 0 && (
          <p className="text-sm text-slate-500 font-medium">
            {canEdit
              ? "No timetable cells yet for this class. Click a cell to assign a teacher."
              : t("classSchedule.emptyNoEntries")}
          </p>
        )}

        {canEdit &&
          health &&
          ((health.findings?.length || 0) > 0 || health.warnings.length > 0) && (
            <div className="rounded-2xl border border-amber-100 bg-amber-50/60 p-4 print:hidden">
              <div className="flex items-center gap-2 text-sm font-bold text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                Schedule check ·{" "}
                {health.findings?.length || health.warnings.length} issue
                {(health.findings?.length || health.warnings.length) === 1 ? "" : "s"}
                {health.summary && health.summary.block > 0
                  ? ` · ${health.summary.block} blocking`
                  : ""}
                <span className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAllFindings((value) => !value)}
                    className="rounded-lg px-2 py-0.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                  >
                    {showAllFindings ? "Show less" : "Show all"}
                  </button>
                  <button
                    type="button"
                    onClick={exportFindingsCsv}
                    className="rounded-lg px-2 py-0.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                  >
                    CSV
                  </button>
                </span>
              </div>
              <ul className="mt-2 space-y-1 text-sm text-amber-900/90 font-medium">
                {(health.findings?.length
                  ? health.findings
                  : health.warnings.map((w) => ({
                      key: `${w.teacherId}-${w.code}-${w.dayOfWeek}`,
                      message: w.message,
                      overridden: false,
                    }))
                )
                  .slice(0, showAllFindings ? undefined : 12)
                  .map((finding: any, i: number) => (
                    <li key={`${finding.key}-${i}`} className="flex gap-2">
                      <span aria-hidden>•</span>
                      <span>
                        {finding.overridden ? "Overridden · " : ""}
                        {finding.message}
                      </span>
                    </li>
                  ))}
                {!showAllFindings &&
                  (health.findings?.length || health.warnings.length) > 12 && (
                    <li className="text-amber-800/80">
                      …and {(health.findings?.length || health.warnings.length) - 12} more
                    </li>
                  )}
              </ul>
            </div>
          )}

        {canEdit &&
          health &&
          (health.findings?.length || 0) === 0 &&
          health.warnings.length === 0 &&
          classrooms.length > 0 &&
          periods.length > 0 && (
            <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 px-4 py-3 text-sm font-medium text-emerald-800 print:hidden">
              Schedule check · no conflicts, back-to-back or overload warnings.
            </div>
          )}
          </>
        )}
      </Surface>

      {viewMode === "TEACHER" && lensTeacherId && (
        <Surface as="div" className="p-6 sm:p-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                {t("classSchedule.teacherView", { defaultValue: "Teacher view" })}
              </p>
              <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
                {teachers.find((teacher) => teacher.id === lensTeacherId)?.name}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-slate-500">
                {lensEntries.length} {t("classSchedule.lessonsThisWeek", { defaultValue: "lessons this week" })}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={downloadPdf}
                disabled={lensLoading || (bell?.periods || []).length === 0}
              >
                <FileDown className="w-4 h-4" />
                PDF
              </Button>
            </div>
          </div>
          {lensLoading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : (
            <>
              {(() => {
                const conflictIds = new Set<string>();
                for (let i = 0; i < lensEntries.length; i++) {
                  for (let j = i + 1; j < lensEntries.length; j++) {
                    const a = lensEntries[i];
                    const b = lensEntries[j];
                    if (a.dayOfWeek !== b.dayOfWeek) continue;
                    if (
                      a.startTime &&
                      a.endTime &&
                      b.startTime &&
                      b.endTime &&
                      timeOverlap(a.startTime, a.endTime, b.startTime, b.endTime)
                    ) {
                      conflictIds.add(a.id);
                      conflictIds.add(b.id);
                    }
                  }
                }
                return (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] border-collapse">
                      <thead>
                        <tr>
                          <th className="w-28 p-2 text-left text-xs font-bold uppercase tracking-wider text-slate-500">
                            {t("classSchedule.period")}
                          </th>
                          {gridDays.map((day) => (
                            <th
                              key={day}
                              className="p-2 text-left text-xs font-bold uppercase tracking-wider text-slate-500"
                            >
                              {DAY_LABELS[day]}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {periods.map((period) => (
                          <tr key={period.id} className="border-t border-slate-100">
                            <td className="p-2 align-top">
                              <div className="text-sm font-extrabold text-slate-900">
                                {period.shortCode}
                              </div>
                              <div className="text-xs font-mono text-slate-500">
                                {period.startTime}–{period.endTime}
                              </div>
                            </td>
                            {gridDays.map((day) => {
                              const cellEntries = lensEntries.filter(
                                (entry) =>
                                  entry.dayOfWeek === day && entry.schedulePeriodId === period.id
                              );
                              const hasConflict = cellEntries.some((entry) =>
                                conflictIds.has(entry.id)
                              );
                              return (
                                <td key={`${day}-${period.id}`} className="p-1.5 align-top">
                                  <div
                                    className={`min-h-[56px] rounded-xl border p-2 ${
                                      hasConflict
                                        ? "border-rose-200 bg-rose-50"
                                        : cellEntries.length
                                          ? "border-indigo-100 bg-indigo-50/60"
                                          : "border-slate-100 bg-slate-50/40"
                                    }`}
                                  >
                                    {cellEntries.map((entry) => (
                                      <div key={entry.id} className="mb-1 last:mb-0">
                                        <p className="text-xs font-bold leading-snug text-slate-900">
                                          {entry.subjectName || entry.classroomName}
                                        </p>
                                        <p className="text-xs text-slate-500">
                                          {entry.classroomName}
                                        </p>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
              {lensEntries.length > 0 && (
                <p className="text-xs font-medium text-slate-500">
                  Overlapping lessons are highlighted in red. Open the class grid to resolve them.
                </p>
              )}
            </>
          )}
        </Surface>
      )}

      {cellModal && (
        <FeatureModalShell
          title={t("classSchedule.modals.assignClass")}
          subtitle={`${DAY_LABELS[cellModal.day]} · ${
            periods.find((p) => p.id === cellModal.periodId)?.label || t("classSchedule.period")
          }`}
          eyebrow={t("classSchedule.modals.timetable")}
          onClose={() => setCellModal(null)}
          footer={
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={clearCell}
                  className="text-rose-600 hover:bg-rose-50"
                >
                  Clear
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={pickBestTeacher}
                  disabled={loadingSlot || !slotInfo || !slotInfo.teachers.some((x) => x.status === "AVAILABLE")}
                >
                  <Wand2 className="w-4 h-4" />
                  Suggest best
                </Button>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="button" variant="secondary" onClick={() => setCellModal(null)} className="w-full sm:w-auto">
                  Cancel
                </Button>
                <Button type="button" variant="primary" onClick={applyCell} className="w-full sm:w-auto">
                  Apply
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-5 sm:space-y-6 p-1 sm:p-2">
            {loadingSlot && (
              <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Checking teacher availability…
              </div>
            )}
            {slotError ? (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                {slotError}
              </p>
            ) : null}
            {!loadingSlot && !slotError && !teachers.length ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                {t("classSchedule.noTeachers", { defaultValue: "No teachers are available for this school." })}
              </p>
            ) : null}

            {slotInfo?.freePeriodIds && slotInfo.freePeriodIds.length > 0 && (
              <div className="rounded-2xl border border-indigo-100 bg-indigo-50/50 px-3 py-2">
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">
                  {DAY_LABELS[cellModal.day]} free periods for this class
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {slotInfo.freePeriodIds.map((pid) => {
                    const p = periods.find((x) => x.id === pid);
                    return (
                      <span
                        key={pid}
                        className="rounded-lg bg-white px-2 py-0.5 text-xs font-mono font-bold text-indigo-700 border border-indigo-100"
                        title={p ? `${p.startTime}–${p.endTime}` : undefined}
                      >
                        {p?.shortCode || p?.label || pid}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Teacher
              </label>
              <select
                value={cellForm.teacherId}
                onChange={(e) => setCellForm((f) => ({ ...f, teacherId: e.target.value }))}
                disabled={loadingSlot}
                className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm disabled:bg-slate-50"
              >
                <option value="">Select teacher</option>
                {(slotInfo?.teachers?.length
                  ? slotInfo.teachers
                  : teachers.map((t) => fallbackAvailability(t.id, t.name))
                ).map((a) => (
                  <option key={a.teacherId} value={a.teacherId}>
                    {teacherOptionLabel(a)}
                  </option>
                ))}
              </select>
              {selectedTeacherAvailability(slotInfo, cellForm.teacherId)?.status === "BUSY" && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-700">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {busyTeacherMessage(selectedTeacherAvailability(slotInfo, cellForm.teacherId))}
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Subject
              </label>
              <select
                value={cellForm.subjectId}
                onChange={(e) => setCellForm((f) => ({ ...f, subjectId: e.target.value }))}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm"
              >
                <option value="">Optional</option>
                {(slotInfo?.subjectsForClass?.length ? slotInfo.subjectsForClass : subjects).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {slotInfo?.subjectsForClass && slotInfo.subjectsForClass.length > 0 && (
                <p className="mt-1.5 text-xs font-medium text-slate-500">
                  Suggested for this class subject / grade.
                </p>
              )}
            </div>
          </div>
        </FeatureModalShell>
      )}

      {bellModal && (
        <FeatureModalShell
          title={t("classSchedule.modals.bellPeriods")}
          subtitle={t("classSchedule.modals.bellSubtitle")}
          eyebrow={t("classSchedule.modals.bellSchedule")}
          wide
          onClose={() => setBellModal(false)}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setPeriodDraft((rows) => {
                    const nextNumber =
                      rows.reduce(
                        (max, row) => Math.max(max, Number(row.periodNumber) || 0),
                        0
                      ) + 1;
                    return [
                      ...rows,
                      {
                        periodNumber: nextNumber,
                        label: `Period ${nextNumber}`,
                        shortCode: `P${nextNumber}`,
                        startTime: "08:00",
                        endTime: "08:45",
                        periodType: "LESSON",
                      },
                    ];
                  })
                }
              >
                Add period
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setBellModal(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void saveBellPeriods()}
                  disabled={saving || periodDraft.length === 0}
                >
                  Save periods
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-3 max-h-[50vh] overflow-y-auto">
            <div className="rounded-2xl border border-slate-100 p-3">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Teaching days
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                  const on = bellDaysDraft.includes(day);
                  return (
                    <label
                      key={day}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                        on
                          ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 text-slate-500"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() =>
                          setBellDaysDraft((prev) =>
                            on
                              ? prev.filter((d) => d !== day)
                              : [...prev, day].sort((a, b) => a - b)
                          )
                        }
                        className="h-3.5 w-3.5"
                      />
                      {DAY_LABELS[day]}
                    </label>
                  );
                })}
              </div>
            </div>
            {periodDraft.map((p, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-100 p-3 sm:grid-cols-7"
              >
                <input
                  value={p.label}
                  onChange={(e) =>
                    setPeriodDraft((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r))
                    )
                  }
                  className="sm:col-span-2 rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  placeholder={t("classSchedule.modals.label")}
                  aria-label={t("classSchedule.modals.label")}
                />
                <input
                  value={p.shortCode}
                  onChange={(e) =>
                    setPeriodDraft((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, shortCode: e.target.value } : r))
                    )
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono"
                  placeholder="P1"
                  aria-label="Short code"
                />
                <input
                  type="time"
                  value={p.startTime}
                  onChange={(e) =>
                    setPeriodDraft((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, startTime: e.target.value } : r))
                    )
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono"
                  aria-label="Start time"
                />
                <input
                  type="time"
                  value={p.endTime}
                  onChange={(e) =>
                    setPeriodDraft((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, endTime: e.target.value } : r))
                    )
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono"
                  aria-label="End time"
                />
                <select
                  value={p.periodType}
                  onChange={(e) =>
                    setPeriodDraft((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, periodType: e.target.value } : r))
                    )
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  title="Period type"
                  aria-label="Period type"
                >
                  <option value="LESSON">Lesson</option>
                  <option value="BREAK">Break</option>
                  <option value="LUNCH">Lunch</option>
                  <option value="ASSEMBLY">Assembly</option>
                  <option value="EXAM">Exam</option>
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  size="compact"
                  onClick={() => setPeriodDraft((rows) => rows.filter((_, i) => i !== idx))}
                  className="text-rose-600 hover:bg-rose-50"
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </FeatureModalShell>
      )}

      {conflictModal && (() => {
        const mustFix = conflictModal.findings.filter((finding) => !finding.overrideable);
        const shortReasons = conflictModal.findings.filter(
          (finding) =>
            finding.overrideable &&
            conflictModal.selected.has(finding.key) &&
            (conflictModal.reasons[finding.key] || "").trim().length < 10
        );
        const unselected = conflictModal.findings.filter(
          (finding) => finding.overrideable && !conflictModal.selected.has(finding.key)
        );
        const canOverride =
          mustFix.length === 0 && shortReasons.length === 0 && unselected.length === 0;
        return (
          <FeatureModalShell
            title="Schedule conflicts"
            subtitle="Fix them, or override deliberately with a reason."
            eyebrow="Scheduling"
            wide
            onClose={() => setConflictModal(null)}
            footer={
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" onClick={() => setConflictModal(null)}>
                  Go back
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={!canOverride}
                  onClick={() => {
                    const overrides = conflictModal.findings
                      .filter(
                        (finding) =>
                          finding.overrideable && conflictModal.selected.has(finding.key)
                      )
                      .map((finding) => ({
                        code: finding.code,
                        findingKey: finding.key,
                        reason: (conflictModal.reasons[finding.key] || "").trim(),
                      }));
                    setConflictModal(null);
                    void saveGrid(overrides);
                  }}
                >
                  Save with overrides
                </Button>
              </div>
            }
          >
            <div className="space-y-3">
              {conflictModal.findings.map((finding) => (
                <div
                  key={finding.key}
                  className={`rounded-2xl border p-3 ${
                    finding.overrideable
                      ? "border-amber-100 bg-amber-50/50"
                      : "border-rose-200 bg-rose-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        {finding.code}
                      </p>
                      <p className="mt-1 text-sm font-medium text-slate-800">
                        {finding.message}
                      </p>
                    </div>
                    {finding.overrideable ? (
                      <label className="inline-flex shrink-0 items-center gap-1.5 text-xs font-bold text-slate-600">
                        <input
                          type="checkbox"
                          checked={conflictModal.selected.has(finding.key)}
                          onChange={() =>
                            setConflictModal((prev) => {
                              if (!prev) return prev;
                              const next = new Set(prev.selected);
                              if (next.has(finding.key)) next.delete(finding.key);
                              else next.add(finding.key);
                              return { ...prev, selected: next };
                            })
                          }
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        Override
                      </label>
                    ) : (
                      <span className="shrink-0 text-xs font-bold uppercase text-rose-700">
                        Must fix
                      </span>
                    )}
                  </div>
                  {finding.overrideable && conflictModal.selected.has(finding.key) && (
                    <input
                      value={conflictModal.reasons[finding.key] || ""}
                      onChange={(e) =>
                        setConflictModal((prev) =>
                          prev
                            ? {
                                ...prev,
                                reasons: { ...prev.reasons, [finding.key]: e.target.value },
                              }
                            : prev
                        )
                      }
                      placeholder="Reason (required, min 10 characters)"
                      className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  )}
                </div>
              ))}
            </div>
          </FeatureModalShell>
        );
      })()}

      {auditModal && (
        <FeatureModalShell
          title="Schedule history"
          subtitle="Recent timetable, bell-period and override changes."
          eyebrow="Scheduling"
          wide
          onClose={() => setAuditModal(false)}
          footer={
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={() => setAuditModal(false)}>
                Close
              </Button>
            </div>
          }
        >
          {auditLoading ? (
            <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading history…
            </div>
          ) : auditRows.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No schedule changes recorded yet.</p>
          ) : (
            <div className="max-h-[50vh] divide-y divide-slate-50 overflow-y-auto rounded-2xl border border-slate-100">
              {auditRows.map((row) => (
                <div key={row.id} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide text-slate-600">
                      {row.action}
                    </span>
                    <span className="text-xs font-bold text-slate-700">{row.entityType}</span>
                    <span className="text-xs text-slate-400">
                      {new Date(row.createdAt).toLocaleString()}
                    </span>
                  </div>
                  {row.entityId && (
                    <p className="mt-1 truncate font-mono text-xs text-slate-500">{row.entityId}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </FeatureModalShell>
      )}

      {autoModalOpen && (
        <FeatureModalShell
          title={autoMode === "repair" ? "Repair preview" : "Auto-fill preview"}
          subtitle={
            autoMode === "repair"
              ? "Conflicting lessons are moved to free slots. Nothing is saved until you click Save."
              : "Suggestions respect teacher, class and rest rules. Nothing is saved until you click Save."
          }
          eyebrow="Scheduling"
          wide
          onClose={() => setAutoModalOpen(false)}
          footer={
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setAutoModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={applyAutoFill}
                disabled={autoLoading || !autoProposal || autoSelected.size === 0}
              >
                Apply {autoSelected.size} to draft
              </Button>
            </div>
          }
        >
          {autoLoading ? (
            <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Building suggestions…
            </div>
          ) : autoError ? (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              {autoError}
            </p>
          ) : autoProposal ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ["Placed", `${autoProposal.metrics.placed}/${autoProposal.metrics.demanded}`],
                    [
                      "Unplaced",
                      String(
                        autoProposal.unplaced.reduce((sum, item) => sum + item.remaining, 0)
                      ),
                    ],
                    ["Max streak", String(autoProposal.metrics.maxStreak)],
                    [
                      "Min rest",
                      autoProposal.metrics.minRestMinutes == null
                        ? "—"
                        : `${autoProposal.metrics.minRestMinutes} min`,
                    ],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">{label}</p>
                    <p className="mt-1 font-mono text-lg font-extrabold text-slate-900">{value}</p>
                  </div>
                ))}
              </div>
              {autoProposal.derivedRequirements && (
                <p className="rounded-xl bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-800">
                  No weekly demand was configured, so it was derived from the class subjects and
                  free slots. Review the rows before applying.
                </p>
              )}
              {autoProposal.stoppedBy !== "COMPLETE" && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  Search stopped early ({autoProposal.stoppedBy}); the proposal may be partial.
                </p>
              )}
              <div className="max-h-[42vh] divide-y divide-slate-50 overflow-y-auto rounded-2xl border border-slate-100">
                {autoProposal.assignments.length === 0 ? (
                  <p className="p-4 text-sm text-slate-500">No lessons could be placed.</p>
                ) : (
                  autoProposal.assignments.map((assignment, index) => (
                    <label
                      key={`${assignment.requirementId}-${index}`}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={autoSelected.has(index)}
                        onChange={() => toggleAutoSuggestion(index)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                      />
                      <span className="w-10 text-xs font-bold uppercase text-slate-500">
                        {DAY_LABELS[assignment.dayOfWeek]}
                      </span>
                      <span className="w-12 font-mono text-xs font-bold text-slate-700">
                        {assignment.periodLabel || assignment.schedulePeriodId}
                        {assignment.secondPeriodId ? "+" : ""}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900">
                        {assignment.subjectName || "Class"}
                      </span>
                      <span className="max-w-[10rem] truncate text-xs font-medium text-slate-500">
                        {assignment.teacherName}
                      </span>
                    </label>
                  ))
                )}
              </div>
              {autoProposal.unplaced.length > 0 && (
                <div className="rounded-xl border border-amber-100 bg-amber-50 p-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                    Could not place
                  </p>
                  {autoProposal.unplaced.map((item, index) => (
                    <p key={index} className="mt-1 text-xs font-medium text-amber-900">
                      {item.remaining} lesson(s) · {item.reason}
                      {item.subjectId ? ` · ${item.subjectId}` : ""}
                    </p>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </FeatureModalShell>
      )}

      {limitsModal && (
        <FeatureModalShell
          title="Teacher limits"
          subtitle="Rest and workload rules used by conflicts, health checks and Auto-fill."
          eyebrow="Scheduling"
          wide
          onClose={() => setLimitsModal(false)}
          footer={
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setLimitsModal(false)}>
                Cancel
              </Button>
              <Button type="button" variant="primary" onClick={() => void saveLimits()} disabled={profilesSaving}>
                {profilesSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save limits
              </Button>
            </div>
          }
        >
          {profilesLoading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading teachers…
            </div>
          ) : (
            <div className="max-h-[50vh] space-y-2 overflow-y-auto">
              {profiles.map((profile, index) => (
                <div
                  key={profile.teacherId}
                  className="grid grid-cols-1 items-end gap-2 rounded-2xl border border-slate-100 p-3 sm:grid-cols-6"
                >
                  <p className="truncate text-sm font-bold text-slate-900 sm:col-span-2">
                    {profile.teacherName}
                  </p>
                  {(
                    [
                      ["maxLessonsPerDay", "Max/day"],
                      ["maxLessonsPerWeek", "Max/week"],
                      ["maxConsecutive", "Max streak"],
                      ["minRestMinutes", "Min rest (min)"],
                    ] as const
                  ).map(([field, label]) => (
                    <label key={field} className="text-xs font-bold text-slate-500">
                      {label}
                      <input
                        type="number"
                        min={0}
                        value={profile[field]}
                        onChange={(e) =>
                          setProfiles((prev) =>
                            prev.map((row, i) =>
                              i === index ? { ...row, [field]: Number(e.target.value) } : row
                            )
                          )
                        }
                        className="mt-1 w-full rounded-xl border border-slate-200 px-2 py-1.5 font-mono text-sm"
                      />
                    </label>
                  ))}
                </div>
              ))}
            </div>
          )}
        </FeatureModalShell>
      )}

      {copyModal && (
        <FeatureModalShell
          title={t("classSchedule.modals.copySchedule")}
          subtitle={t("classSchedule.modals.copySubtitle", {
            name: selectedClassroom?.name || t("classSchedule.classroom"),
          })}
          eyebrow={t("classSchedule.modals.timetable")}
          onClose={() => setCopyModal(false)}
          footer={
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCopyModal(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => void copyFromCurrent()}
                disabled={!copyTargetId || saving}
              >
                Copy
              </Button>
            </div>
          }
        >
          <select
            value={copyTargetId}
            onChange={(e) => setCopyTargetId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm"
          >
            <option value="">Select target class</option>
            {classPickerOptions
              .filter((c) => c.id !== classGroupId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </FeatureModalShell>
      )}
    </PageShell>
  );
}

function fallbackAvailability(id: string, name: string): TeacherSlotAvailabilityDto {
  return {
    teacherId: id,
    teacherName: name,
    status: "AVAILABLE",
    busyWith: null,
    lessonsThatDay: 0,
    longestStreak: 0,
    gapBeforeMin: null,
    gapAfterMin: null,
    restBefore: false,
    restAfter: false,
    subjectFit: "NONE",
    subjectMismatch: false,
    ownsThisClassroom: false,
    score: 0,
  };
}

function teacherOptionLabel(a: TeacherSlotAvailabilityDto): string {
  const bits: string[] = [];
  if (a.status === "BUSY") {
    const where = a.busyWith
      ? `${a.busyWith.classroomName}${a.busyWith.subjectName ? ` · ${a.busyWith.subjectName}` : ""}`
      : "teaching";
    bits.push(`Busy (${where})`);
  } else {
    bits.push("Free");
  }
  if (a.lessonsThatDay > 0) {
    bits.push(`${a.lessonsThatDay} lesson${a.lessonsThatDay === 1 ? "" : "s"} today`);
  }
  if (a.subjectFit === "OWN_CLASS") bits.push("class teacher");
  else if (a.subjectFit === "TEACHES_SUBJECT") bits.push("teaches this subject");
  else if (a.subjectMismatch) bits.push("no subject match");
  if (a.status === "AVAILABLE" && (a.restBefore || a.restAfter)) {
    const gaps = [
      a.restBefore ? a.gapBeforeMin : null,
      a.restAfter ? a.gapAfterMin : null,
    ].filter((n): n is number => n != null);
    if (gaps.length) bits.push(`rest ${gaps.join("/")} min`);
  }
  return `${a.status === "AVAILABLE" ? "✓" : "✕"} ${a.teacherName} — ${bits.join(" · ")}`;
}

function selectedTeacherAvailability(
  info: SlotAvailabilityDto | null,
  teacherId: string
): TeacherSlotAvailabilityDto | null {
  if (!info || !teacherId) return null;
  return info.teachers.find((x) => x.teacherId === teacherId) || null;
}

function busyTeacherMessage(a: TeacherSlotAvailabilityDto | null): string {
  if (!a) return "";
  if (a.busyWith) {
    return `Already teaching ${a.busyWith.classroomName}${
      a.busyWith.subjectName ? ` (${a.busyWith.subjectName})` : ""
    } ${a.busyWith.startTime}–${a.busyWith.endTime}. Pick another teacher or period.`;
  }
  return "Already booked in this period. Pick another teacher or period.";
}

function entriesToDraft(rows: TimetableEntryDto[]): Record<string, DraftCell> {
  const out: Record<string, DraftCell> = {};
  for (const e of rows) {
    out[cellKey(e.dayOfWeek, e.schedulePeriodId)] = {
      classroomId: e.classroomId,
      teacherId: e.teacherId,
      teacherName: e.teacherName,
      subjectId: e.subjectId,
      subjectName: e.subjectName,
      dayOfWeek: e.dayOfWeek,
      schedulePeriodId: e.schedulePeriodId,
    };
  }
  return out;
}

function applyEffectiveFromEntries(
  rows: TimetableEntryDto[],
  setFrom: (v: string) => void,
  setTo: (v: string) => void
) {
  if (!rows.length) {
    setFrom("");
    setTo("");
    return;
  }
  setFrom(rows[0].effectiveFrom || "");
  setTo(rows[0].effectiveTo || "");
}

function effectiveRangeDirty(
  rows: TimetableEntryDto[],
  from: string,
  to: string
): boolean {
  if (!rows.length) return Boolean(from || to);
  return (rows[0].effectiveFrom || "") !== from || (rows[0].effectiveTo || "") !== to;
}

function timeOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const toMinutes = (hm: string) => {
    const [h, m] = String(hm || "").split(":").map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  };
  const as = toMinutes(aStart);
  const ae = toMinutes(aEnd);
  const bs = toMinutes(bStart);
  const be = toMinutes(bEnd);
  if (as == null || ae == null || bs == null || be == null) return false;
  return as < be && bs < ae;
}

function extractYearBounds(calendarRaw: unknown): { start: string; end: string } | null {
  const cal = calendarRaw as any;
  const periods = cal?.periods || cal?.academicPeriods || [];
  if (!Array.isArray(periods) || periods.length === 0) return null;
  const starts = periods
    .map((p: any) => String(p.startDate || "").slice(0, 10))
    .filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const ends = periods
    .map((p: any) => String(p.endDate || "").slice(0, 10))
    .filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (!starts.length || !ends.length) return null;
  return { start: starts[0], end: ends[ends.length - 1] };
}
