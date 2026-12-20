import React from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Loader2, Plus, Trash2, Clock, Users, Save, Ticket, Pencil } from "lucide-react";
import { DetailDrawerShell } from "../../../components/ui/DetailDrawerShell";
import { fieldInput, fieldLabel } from "../../academics-shared/FeatureModalShell";
import { FriendlyDateTimeField } from "../../academic-calendar/components/FriendlyDateTimeField";
import { useAuthStore } from "../../../store/authStore";
import { api } from "../../../services/api";
import { confirmAction } from "../../../lib/swal";
import { hasCapabilityOrRole } from "../../../lib/capabilities";
import { examsApi } from "../api";
import { usePageToast, PageToast } from "../../academics-shared/PageToast";

type Classroom = { id: string; name: string; grade?: string; subject?: string };

type StaffMember = { id: string; name?: string; email?: string; role?: string };

type Proctor = { userId: string; role: string; name?: string | null; email?: string | null };
type Venue = { id: string; name: string; capacity: number; isActive: boolean };
type AutoProposal = {
  classId: string;
  startAt: string;
  endAt: string;
  venueIds: string[];
  proctors: { userId: string; role: string }[];
};

const PROCTOR_ROLES = ["INVIGILATOR", "LEAD", "IT_SUPPORT"] as const;

type ScheduleRow = {
  id: string;
  examId: string;
  classId: string | null;
  room: string | null;
  session: string | null;
  invigilatorId: string | null;
  venues?: Array<{ id: string; venueId: string; name: string | null; capacity: number }>;
  startAt: string;
  endAt: string;
  note: string | null;
  synthetic?: boolean;
};

type Props = {
  examId: string;
  examTitle: string;
  examDuration?: number | null;
  examDeliveryMode?: string | null;
  onClose: () => void;
  onChanged?: () => void;
  onManageSeating?: (scheduleId: string) => void;
};

const emptyForm = () => ({
  classId: "",
  room: "",
  session: "",
  startAt: "",
  endAt: "",
  note: "",
});

function datetimeLocal(value?: string | null): string {
  if (!value) return "";
  if (value.includes("T")) return value.substring(0, 16);
  return value.substring(0, 10);
}

export function ExamScheduleModal({
  examId,
  examTitle,
  examDuration,
  examDeliveryMode,
  onClose,
  onChanged,
  onManageSeating,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const { school, user, capabilities } = useAuthStore();
  const canManageVenues = hasCapabilityOrRole(
    capabilities,
    "action.exam_venues.manage",
    ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"],
    user?.role
  );
  const { toast, showToast } = usePageToast();
  const [rows, setRows] = React.useState<ScheduleRow[]>([]);
  const [classrooms, setClassrooms] = React.useState<Classroom[]>([]);
  const [staff, setStaff] = React.useState<StaffMember[]>([]);
  const teacherStaff = React.useMemo(
    () => staff.filter((member) => String(member.role || "").toUpperCase() === "TEACHER"),
    [staff]
  );
  const [proctorDraft, setProctorDraft] = React.useState<Proctor[]>([]);
  // Offer teachers plus anyone already assigned (VPI, IT support, ...) so
  // saving the editor can never silently drop an existing proctor.
  const proctorOptions = React.useMemo(() => {
    const byId = new Map<string, StaffMember>();
    for (const member of teacherStaff) byId.set(member.id, member);
    for (const p of proctorDraft) {
      if (!byId.has(p.userId)) {
        byId.set(p.userId, {
          id: p.userId,
          name: p.name || p.email || p.userId,
          role: "ASSIGNED",
        });
      }
    }
    return [...byId.values()].sort((a, b) =>
      String(a.name || a.email || a.id).localeCompare(String(b.name || b.email || b.id))
    );
  }, [teacherStaff, proctorDraft]);
  const [venues, setVenues] = React.useState<Venue[]>([]);
  const [selectedVenueIds, setSelectedVenueIds] = React.useState<string[]>([]);
  const [venueName, setVenueName] = React.useState("");
  const [venueCapacity, setVenueCapacity] = React.useState("30");
  const [venueSaving, setVenueSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState(emptyForm());
  const [expandedScheduleId, setExpandedScheduleId] = React.useState<string | null>(
    null
  );
  const [proctorLoading, setProctorLoading] = React.useState(false);
  const [proctorSaving, setProctorSaving] = React.useState(false);
  const [autoRangeStart, setAutoRangeStart] = React.useState("");
  const [autoRangeEnd, setAutoRangeEnd] = React.useState("");
  const [autoDuration, setAutoDuration] = React.useState(
    examDuration && examDuration >= 1 && examDuration <= 600 ? String(examDuration) : ""
  );
  const [autoProposals, setAutoProposals] = React.useState<AutoProposal[]>([]);
  const [selectedAutoProposals, setSelectedAutoProposals] = React.useState<number[]>([]);
  const [autoSkipped, setAutoSkipped] = React.useState<Array<{ classId: string; reason: string }>>([]);
  const [autoLoading, setAutoLoading] = React.useState(false);
  const [conflictPreview, setConflictPreview] = React.useState<{ ok: boolean; conflicts: any[]; totalCapacity?: number; rosterSize?: number } | null>(null);
  const [conflictLoading, setConflictLoading] = React.useState(false);
  const previewTokenRef = React.useRef(0);
  const [editingScheduleId, setEditingScheduleId] = React.useState<string | null>(null);
  const [overrideReason, setOverrideReason] = React.useState("");
  const canOverrideConflicts = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "SUPER_ADMIN"].includes(
    user?.role || ""
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await examsApi.listSchedules(examId);
      setRows(Array.isArray(data) ? data : []);
    } catch (err: any) {
      showToast(err?.message || t("exams.schedule.loadFailed"), "error");
    } finally {
      setLoading(false);
    }
  }, [examId, showToast, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (!school?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const [cls, venueRows] = await Promise.all([
          api.get(`/api/schools/${school.id}/classrooms`),
          examsApi.listExamVenues(school.id),
        ]);
        let staffRows: StaffMember[] = [];
        try {
          const result = await api.get(`/api/schools/${school.id}/staff`);
          staffRows = Array.isArray(result) ? result : [];
        } catch (error: any) {
          if (!cancelled) {
            showToast(error?.message || t("exams.schedule.proctors.loadFailed"), "error");
          }
        }
        if (cancelled) return;
        setClassrooms(Array.isArray(cls) ? cls : []);
        setStaff(Array.isArray(staffRows) ? staffRows : []);
        setVenues(Array.isArray(venueRows) ? venueRows.filter((v) => v.isActive) : []);
      } catch (err: any) {
        if (!cancelled) {
          showToast(err?.message || t("exams.schedule.loadFailed"), "error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [school?.id, showToast, t]);

  const classLabel = (classId: string | null) => {
    if (!classId) return t("exams.schedule.classAll");
    const c = classrooms.find((x) => x.id === classId);
    if (!c) return classId;
    return `${c.name}${c.grade ? ` (${c.grade})` : ""}${c.subject ? ` — ${c.subject}` : ""}`;
  };

  React.useEffect(() => {
    if (!form.startAt || !form.endAt) {
      setConflictPreview(null);
      return;
    }
    if (new Date(form.endAt) <= new Date(form.startAt)) {
      setConflictPreview({ ok: false, conflicts: [{ reasons: ["INVALID_WINDOW"] }] });
      return;
    }
    const handle = window.setTimeout(async () => {
      const token = ++previewTokenRef.current;
      setConflictLoading(true);
      try {
        const result = await examsApi.previewScheduleConflicts(examId, {
          classId: form.classId || null,
          room: form.room.trim() || null,
          session: form.session.trim() || null,
          venueIds: selectedVenueIds,
          startAt: form.startAt,
          endAt: form.endAt,
          ...(editingScheduleId ? { ignoreScheduleId: editingScheduleId } : {}),
        });
        // Discard a stale response from an older set of inputs.
        if (previewTokenRef.current !== token) return;
        setConflictPreview(result as any);
      } catch (err: any) {
        if (previewTokenRef.current !== token) return;
        setConflictPreview({
          ok: false,
          conflicts: err?.conflicts || [{ reasons: ["PREVIEW_FAILED"], message: err?.message }],
        });
      } finally {
        if (previewTokenRef.current === token) setConflictLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(handle);
  }, [examId, form.classId, form.room, form.session, form.startAt, form.endAt, selectedVenueIds, editingScheduleId]);

  // Auto-fill proposals belong to the exact inputs that produced them.
  React.useEffect(() => {
    setAutoProposals([]);
    setSelectedAutoProposals([]);
    setAutoSkipped([]);
  }, [form.classId, autoRangeStart, autoRangeEnd, autoDuration, selectedVenueIds]);

  const submitSitting = async (overrideReasonText?: string) => {
    if (!form.startAt || !form.endAt) {
      showToast(t("exams.schedule.setWindow"), "error");
      return;
    }
    if (new Date(form.endAt) <= new Date(form.startAt)) {
      showToast(t("exams.schedule.windowInvalid"), "error");
      return;
    }
    const overrideCodes = [
      ...new Set(
        (conflictPreview?.conflicts || []).flatMap((conflict: any) =>
          Array.isArray(conflict.reasons) ? conflict.reasons : []
        )
      ),
    ] as string[];
    if (conflictPreview && !conflictPreview.ok && !overrideReasonText) {
      showToast(t("exams.schedule.conflictBlocked", { defaultValue: "Resolve schedule conflicts before saving." }), "error");
      return;
    }
    if (overrideReasonText && overrideReasonText.trim().length < 10) {
      showToast(
        t("exams.schedule.overrideReasonShort", {
          defaultValue: "Enter a reason of at least 10 characters to override.",
        }),
        "error"
      );
      return;
    }
    setSaving(true);
    try {
      const payload = {
        classId: form.classId || null,
        room: form.room.trim() || null,
        session: form.session.trim() || null,
        venueIds: selectedVenueIds,
        startAt: form.startAt,
        endAt: form.endAt,
        note: form.note.trim() || null,
        ...(overrideReasonText
          ? {
              overrides: overrideCodes.map((code) => ({
                code,
                reason: overrideReasonText.trim(),
              })),
            }
          : {}),
      };
      if (editingScheduleId) {
        await examsApi.updateSchedule(editingScheduleId, payload);
        showToast(
          t("exams.schedule.updated", { defaultValue: "Sitting updated." }),
          "success"
        );
      } else {
        await examsApi.createSchedule(examId, payload);
        showToast(t("exams.schedule.created"), "success");
      }
      setEditingScheduleId(null);
      setForm(emptyForm());
      setSelectedVenueIds([]);
      setConflictPreview(null);
      setOverrideReason("");
      await load();
      onChanged?.();
    } catch (err: any) {
      if (err?.conflicts) setConflictPreview({ ok: false, conflicts: err.conflicts });
      showToast(err?.message || t("exams.schedule.createFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    void submitSitting();
  };

  const beginEdit = (row: ScheduleRow) => {
    setEditingScheduleId(row.id);
    setForm({
      classId: row.classId || "",
      room: row.room || "",
      session: row.session || "",
      startAt: datetimeLocal(row.startAt),
      endAt: datetimeLocal(row.endAt),
      note: row.note || "",
    });
    setSelectedVenueIds((row.venues || []).map((venue) => venue.venueId));
    setConflictPreview(null);
    setOverrideReason("");
  };

  const cancelEdit = () => {
    setEditingScheduleId(null);
    setForm(emptyForm());
    setSelectedVenueIds([]);
    setConflictPreview(null);
    setOverrideReason("");
  };

  const toggleProctors = async (row: ScheduleRow) => {
    if (expandedScheduleId === row.id) {
      setExpandedScheduleId(null);
      return;
    }
    setExpandedScheduleId(row.id);
    setProctorDraft([]);
    setProctorLoading(true);
    try {
      const rows = await examsApi.listScheduleProctors(row.id);
      setProctorDraft(
        (Array.isArray(rows) ? rows : []).map((p) => ({
          userId: p.userId,
          role: p.role,
          name: p.name,
          email: p.email,
        }))
      );
    } catch (err: any) {
      showToast(err?.message || t("exams.schedule.proctors.loadFailed"), "error");
    } finally {
      setProctorLoading(false);
    }
  };

  const toggleProctor = (userId: string) => {
    setProctorDraft((prev) =>
      prev.some((p) => p.userId === userId)
        ? prev.filter((p) => p.userId !== userId)
        : [...prev, { userId, role: "INVIGILATOR" }]
    );
  };

  const setProctorRole = (userId: string, role: string) => {
    setProctorDraft((prev) =>
      prev.map((p) => (p.userId === userId ? { ...p, role } : p))
    );
  };

  const toggleVenue = (venueId: string, selected: boolean) => {
    setSelectedVenueIds((prev) =>
      selected ? [...new Set([...prev, venueId])] : prev.filter((id) => id !== venueId)
    );
    setAutoProposals([]);
  };



  const createVenue = async () => {
    if (!school?.id) return;
    const capacity = Number(venueCapacity);
    if (!venueName.trim() || !Number.isInteger(capacity) || capacity < 1) {
      showToast(t("exams.schedule.venue.invalid", { defaultValue: "Enter a venue name and a valid capacity." }), "error");
      return;
    }
    setVenueSaving(true);
    try {
      const created = await examsApi.createExamVenue(school.id, {
        name: venueName.trim(),
        capacity,
      });
      setVenues((prev) => [...prev, created as Venue].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedVenueIds((prev) => [...new Set([...prev, (created as Venue).id])]);
      setVenueName("");
      showToast(t("exams.schedule.venue.created", { defaultValue: "Exam venue added." }), "success");
    } catch (err: any) {
      showToast(err?.message || t("exams.schedule.venue.createFailed", { defaultValue: "Unable to add venue." }), "error");
    } finally {
      setVenueSaving(false);
    }
  };

  const findAutoSlots = async () => {
    if (!form.classId || !autoRangeStart || !autoRangeEnd || !autoDuration) {
      showToast(t("exams.schedule.auto.required", { defaultValue: "Choose a class, date range, and duration first." }), "error");
      return;
    }
    setAutoLoading(true);
    setAutoProposals([]);
    setSelectedAutoProposals([]);
    setAutoSkipped([]);
    try {
      const result = await examsApi.proposeAutoSchedule(examId, {
        classId: form.classId,
        rangeStart: new Date(autoRangeStart).toISOString(),
        rangeEnd: new Date(autoRangeEnd).toISOString(),
        durationMinutes: Number(autoDuration),
        venueIds: selectedVenueIds,
      });
      const proposals = Array.isArray(result?.proposals) ? result.proposals : [];
      setAutoProposals(proposals);
      setSelectedAutoProposals(proposals.length ? [0] : []);
      setAutoSkipped(Array.isArray(result?.skipped) ? result.skipped : []);
      if (!proposals.length) {
        showToast(t("exams.schedule.auto.none", { defaultValue: "No conflict-free slots were found in this range." }), "error");
      }
    } catch (err: any) {
      showToast(err?.message || t("exams.schedule.auto.failed", { defaultValue: "Unable to find available slots." }), "error");
    } finally {
      setAutoLoading(false);
    }
  };

  const toggleAutoProposal = (index: number, checked: boolean) => {
    setSelectedAutoProposals((current) => {
      if (checked) return current.includes(index) ? current : [...current, index].sort((a, b) => a - b);
      return current.filter((value) => value !== index);
    });
  };

  const applyAutoSlots = async () => {
    if (!autoProposals.length) return;
    const indexes = selectedAutoProposals.length ? selectedAutoProposals : [0];
    const payload = indexes.map((index) => autoProposals[index]).filter(Boolean);
    if (!payload.length) return;
    setAutoLoading(true);
    try {
      await examsApi.applyAutoSchedule(examId, payload);
      setAutoProposals([]);
      setSelectedAutoProposals([]);
      setAutoSkipped([]);
      showToast(t("exams.schedule.auto.applied", { defaultValue: "The selected schedule was added." }), "success");
      await load();
      onChanged?.();
    } catch (err: any) {
      if (err?.code === "AUTO_SCHEDULE_CONFLICT" && Array.isArray(err?.conflicts) && err.conflicts.length) {
        setConflictPreview({ ok: false, conflicts: err.conflicts });
      }
      showToast(err?.message || t("exams.schedule.auto.applyFailed", { defaultValue: "The schedule changed and could not be applied. Find fresh slots and retry." }), "error");
    } finally {
      setAutoLoading(false);
    }
  };

  const saveProctors = async (row: ScheduleRow) => {
    setProctorSaving(true);
    try {
      // Preview the proctor set against the sitting before writing it.
      const preview = await examsApi.previewScheduleConflicts(examId, {
        classId: row.classId,
        room: row.room,
        session: row.session,
        venueIds: (row.venues || []).map((venue) => venue.venueId),
        startAt: row.startAt,
        endAt: row.endAt,
        ignoreScheduleId: row.id,
        proctors: proctorDraft.map((p) => ({ userId: p.userId, role: p.role })),
      });
      if (preview && !preview.ok) {
        setConflictPreview(preview as any);
        showToast(
          t("exams.schedule.proctors.conflict", {
            defaultValue: "Some proctors are unavailable or double-booked. Resolve the conflicts before saving.",
          }),
          "error"
        );
        return;
      }
      await examsApi.setScheduleProctors(
        row.id,
        proctorDraft.map((p) => ({ userId: p.userId, role: p.role }))
      );
      setConflictPreview(null);
      showToast(t("exams.schedule.proctors.saved"), "success");
      setExpandedScheduleId(null);
    } catch (err: any) {
      showToast(err?.message || t("exams.schedule.proctors.saveFailed"), "error");
    } finally {
      setProctorSaving(false);
    }
  };

  const handleDelete = async (row: ScheduleRow) => {
    const ok = await confirmAction({
      title: t("exams.schedule.confirmDeleteTitle"),
      text: t("exams.schedule.confirmDeleteText"),
      confirmText: t("common:delete"),
      icon: "warning",
    });
    if (!ok) return;
    try {
      await examsApi.deleteSchedule(row.id);
      if (editingScheduleId === row.id) cancelEdit();
      showToast(t("exams.schedule.deleted"), "success");
      await load();
      onChanged?.();
    } catch (err: any) {
      showToast(err?.message || t("exams.schedule.deleteFailed"), "error");
    }
  };

  return (
    <DetailDrawerShell
      open
      title={t("exams.schedule.title")}
      subtitle={examTitle}
      eyebrow={t("exams.schedule.eyebrow")}
      onClose={onClose}
      bodyClassName="p-0"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-3 border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 transition-colors"
          >
            {t("common:close")}
          </button>
        </div>
      }
    >
      <PageToast toast={toast} />
      <div className="p-6 sm:p-8 space-y-6">
        <div className="space-y-3">
          {loading ? (
            <div className="flex items-center gap-2 text-slate-500 py-6 justify-center">
              <Loader2 className="w-4 h-4 animate-spin" /> {t("common:loading")}
            </div>
          ) : rows.length === 0 ? (
            <p className="text-sm text-slate-500">{t("exams.schedule.empty")}</p>
          ) : (
            rows.map((row) => (
              <React.Fragment key={row.id}>
                <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <CalendarDays className="w-4 h-4 text-indigo-500" />
                      {classLabel(row.classId)}
                    </p>
                    <p className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {datetimeLocal(row.startAt)} �+' {datetimeLocal(row.endAt)}
                    </p>
                    {(row.room || row.session) && (
                      <p className="text-xs text-slate-500">
                        {[row.room, row.session].filter(Boolean).join(" A� ")}
                      </p>
                    )}
                    {row.venues?.length ? (
                      <p className="text-xs font-semibold text-indigo-700">
                        {row.venues.map((venue) => `${venue.name} (${venue.capacity})`).join(", ")}
                      </p>
                    ) : null}
                    {row.note && <p className="text-xs text-slate-500">{row.note}</p>}
                    {row.synthetic && (
                      <p className="text-xs text-amber-600 font-semibold">
                        {t("exams.schedule.syntheticNote")}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!row.synthetic && (
                      <button
                        type="button"
                        onClick={() => void toggleProctors(row)}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors ${
                          expandedScheduleId === row.id
                            ? "bg-indigo-600 text-white"
                            : "text-indigo-600 hover:bg-indigo-50"
                        }`}
                      >
                        <Users className="w-4 h-4" />
                        {t("exams.schedule.proctors.manage")}
                      </button>
                    )}
                    {!row.synthetic && onManageSeating && examDeliveryMode !== "ONLINE" ? (
                      <button
                        type="button"
                        onClick={() => onManageSeating(row.id)}
                        disabled={!row.classId}
                        title={!row.classId ? t("examDetails.seating.classRequiredHint", { defaultValue: "Select a class-specific sitting to manage seating and admit cards." }) : undefined}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                        aria-label={t("examDetails.seating.manage", { defaultValue: "Seating & cards" })}
                      >
                        {t("examDetails.seating.manage", { defaultValue: "Seating & cards" })}
                      </button>
                    ) : null}
                    {!row.synthetic && (
                      <button
                        type="button"
                        onClick={() => beginEdit(row)}
                        className={`p-2 rounded-xl transition-colors ${
                          editingScheduleId === row.id
                            ? "bg-indigo-600 text-white"
                            : "text-indigo-500 hover:bg-indigo-50"
                        }`}
                        aria-label={t("exams.schedule.edit", { defaultValue: "Edit sitting" })}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                    {!row.synthetic && (
                      <button
                        type="button"
                        onClick={() => handleDelete(row)}
                        className="p-2 rounded-xl text-rose-500 hover:bg-rose-50 transition-colors"
                        aria-label={t("exams.schedule.delete")}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {expandedScheduleId === row.id && (
                  <div className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {t("exams.schedule.proctors.title")}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {t("exams.schedule.proctors.hint")}
                      </p>
                    </div>
                    {proctorLoading ? (
                      <div className="flex items-center gap-2 text-slate-500 py-4 justify-center text-sm">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t("common:loading")}
                      </div>
                    ) : proctorOptions.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        {t("exams.schedule.proctors.noTeachers", {
                          defaultValue: "No teachers available for this school.",
                        })}
                      </p>
                    ) : (
                      <div className="grid sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                        {proctorOptions.map((member) => {
                          const selected = proctorDraft.find(
                            (p) => p.userId === member.id
                          );
                          return (
                            <div
                              key={member.id}
                              className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2"
                            >
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(selected)}
                                  onChange={() => toggleProctor(member.id)}
                                  className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                                />
                                <span className="text-sm font-semibold text-slate-800 truncate">
                                  {member.name || member.email || member.id}
                                </span>
                              </label>
                              {selected && (
                                <select
                                  value={selected.role}
                                  onChange={(e) =>
                                    setProctorRole(member.id, e.target.value)
                                  }
                                  className={`${fieldInput} text-xs py-1.5`}
                                >
                                  {PROCTOR_ROLES.map((role) => (
                                    <option key={role} value={role}>
                                      {t(
                                        `exams.schedule.proctors.role_${role.toLowerCase()}`
                                      )}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-xs font-semibold text-slate-500">
                        {t("exams.schedule.proctors.selected", {
                          count: proctorDraft.length,
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() => void saveProctors(row)}
                        disabled={proctorSaving || proctorLoading}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-xl transition-colors disabled:opacity-50"
                      >
                        {proctorSaving ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Save className="w-4 h-4" />
                        )}
                        {t("exams.schedule.proctors.save")}
                      </button>
                    </div>
                  </div>
                )}
              </React.Fragment>
            ))
          )}
        </div>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              {t("exams.schedule.venues.title", { defaultValue: "Exam venues" })}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {t("exams.schedule.venues.hint", { defaultValue: "Choose one or more rooms. Capacity is checked against the class roster." })}
            </p>
          </div>
          {venues.length ? (
            <div className="grid sm:grid-cols-2 gap-2">
              {venues.map((venue) => (
                <label
                  key={venue.id}
                  className={`flex items-center justify-between gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                    selectedVenueIds.includes(venue.id)
                      ? "border-indigo-300 bg-indigo-50"
                      : "border-slate-200 bg-slate-50 hover:bg-white"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedVenueIds.includes(venue.id)}
                      onChange={(event) => toggleVenue(venue.id, event.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    <span className="truncate text-sm font-bold text-slate-800">{venue.name}</span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-slate-500">
                    {t("exams.schedule.venues.capacity", { defaultValue: "Capacity {{count}}", count: venue.capacity })}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              {t("exams.schedule.venues.empty", {
                defaultValue: canManageVenues
                  ? "No active venues yet. Add one below."
                  : "No active venues are configured. Contact a school administrator.",
              })}
            </p>
          )}
          {canManageVenues ? (
            <div className="grid sm:grid-cols-[1fr_130px_auto] gap-2 border-t border-slate-100 pt-4">
              <input
                value={venueName}
                onChange={(event) => setVenueName(event.target.value)}
                placeholder={t("exams.schedule.venues.name", { defaultValue: "Venue name" })}
                aria-label={t("exams.schedule.venues.name", { defaultValue: "Venue name" })}
                className={fieldInput}
              />
              <input
                type="number"
                min="1"
                max="10000"
                value={venueCapacity}
                onChange={(event) => setVenueCapacity(event.target.value)}
                aria-label={t("exams.schedule.venues.capacity", { defaultValue: "Capacity" })}
                className={fieldInput}
              />
              <button
                type="button"
                onClick={() => void createVenue()}
                disabled={venueSaving}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {venueSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                {t("exams.schedule.venues.add", { defaultValue: "Add venue" })}
              </button>
            </div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4 sm:p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl border border-indigo-100 bg-white text-indigo-600">
              <CalendarDays className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                {t("exams.schedule.auto.title", { defaultValue: "Find an available exam slot" })}
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                {t("exams.schedule.auto.hint", { defaultValue: "Review conflict-free suggestions, then apply one. No schedule is saved until you confirm." })}
              </p>
            </div>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <FriendlyDateTimeField
              id="auto-range-start"
              label={t("exams.schedule.auto.rangeStart", { defaultValue: "Available from" })}
              value={autoRangeStart}
              onChange={setAutoRangeStart}
            />
            <FriendlyDateTimeField
              id="auto-range-end"
              label={t("exams.schedule.auto.rangeEnd", { defaultValue: "Available until" })}
              value={autoRangeEnd}
              min={autoRangeStart || undefined}
              onChange={setAutoRangeEnd}
            />
            <div>
              <label htmlFor="auto-duration" className={fieldLabel}>
                {t("exams.schedule.auto.duration", { defaultValue: "Duration (minutes)" })}
              </label>
              <input
                id="auto-duration"
                type="number"
                min="1"
                max="600"
                value={autoDuration}
                onChange={(event) => {
                  setAutoDuration(event.target.value);
                  setAutoProposals([]);
                }}
                className={`mt-2 ${fieldInput}`}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void findAutoSlots()}
              disabled={autoLoading || !form.classId}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {autoLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
              {t("exams.schedule.auto.find", { defaultValue: "Find available times" })}
            </button>
            {autoProposals.length > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedAutoProposals(autoProposals.map((_, index) => index))}
                  disabled={autoLoading}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {t("exams.schedule.auto.selectAll", { defaultValue: "Select all" })}
                </button>
                <button
                  type="button"
                  onClick={() => void applyAutoSlots()}
                  disabled={autoLoading || selectedAutoProposals.length === 0}
                  className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {t("exams.schedule.auto.applySelected", { defaultValue: "Apply selected ({{count}})", count: selectedAutoProposals.length || 0 })}
                </button>
              </>
            ) : null}
          </div>
          {autoProposals.length ? (
            <div className="grid gap-2">
              {autoProposals.map((proposal, index) => (
                <label
                  key={`${proposal.startAt}-${index}`}
                  className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer ${
                    selectedAutoProposals.includes(index) ? "border-indigo-400 bg-white" : "border-slate-200 bg-white/70"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={selectedAutoProposals.includes(index)}
                    onChange={(event) => toggleAutoProposal(index, event.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-sm font-bold text-slate-800">
                    {new Date(proposal.startAt).toLocaleString()} – {new Date(proposal.endAt).toLocaleTimeString()}
                  </span>
                </label>
              ))}
            </div>
          ) : null}
          {autoSkipped.length ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <p className="font-bold">{t("exams.schedule.auto.skipped", { defaultValue: "Some classes could not be scheduled" })}</p>
              <ul className="mt-1 space-y-1">
                {autoSkipped.map((item, index) => (
                  <li key={`${item.classId}-${index}`}>{item.classId}: {item.reason}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        <form onSubmit={handleAdd} className="space-y-4 border-t border-slate-100 pt-6">
          {editingScheduleId ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2">
              <span className="text-xs font-extrabold text-indigo-800">
                {t("exams.schedule.editing", { defaultValue: "Editing this sitting" })}
              </span>
              <button
                type="button"
                onClick={cancelEdit}
                className="text-xs font-bold text-indigo-700 underline underline-offset-2"
              >
                {t("common:cancel")}
              </button>
            </div>
          ) : null}
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="sched-class" className={fieldLabel}>
                {t("exams.schedule.class")}
              </label>
              <select
                id="sched-class"
                value={form.classId}
                onChange={(e) => {
                  setForm({ ...form, classId: e.target.value });
                  setAutoProposals([]);
                }}
                className={`mt-2 ${fieldInput}`}
              >
                <option value="">{t("exams.schedule.classAll")}</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.grade ? `(${c.grade})` : ""} {c.subject ? `— ${c.subject}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sched-room" className={fieldLabel}>
                {t("exams.schedule.room")}
              </label>
              <input
                id="sched-room"
                value={form.room}
                onChange={(e) => setForm({ ...form, room: e.target.value })}
                placeholder={t("exams.schedule.roomPlaceholder")}
                className={`mt-2 ${fieldInput}`}
              />
            </div>
            <div>
              <label htmlFor="sched-session" className={fieldLabel}>
                {t("exams.schedule.session")}
              </label>
              <input
                id="sched-session"
                value={form.session}
                onChange={(e) => setForm({ ...form, session: e.target.value })}
                placeholder={t("exams.schedule.sessionPlaceholder")}
                className={`mt-2 ${fieldInput}`}
              />
            </div>
            {school?.timezone && (
              <p className="sm:col-span-2 text-xs font-medium text-slate-500">
                {t("exams.schedule.timezoneHint", {
                  defaultValue:
                    "Sitting times are entered and interpreted in the school's timezone ({{timezone}}).",
                  timezone: school.timezone,
                })}
              </p>
            )}
            <FriendlyDateTimeField
              id="sched-start"
              label={t("exams.schedule.startAt")}
              value={form.startAt}
              onChange={(v) => setForm((prev) => ({ ...prev, startAt: v }))}
            />
            <FriendlyDateTimeField
              id="sched-end"
              label={t("exams.schedule.endAt")}
              value={form.endAt}
              min={form.startAt || undefined}
              onChange={(v) => setForm((prev) => ({ ...prev, endAt: v }))}
            />
            <div className="sm:col-span-2">
              <label htmlFor="sched-note" className={fieldLabel}>
                {t("exams.schedule.note")}
              </label>
              <input
                id="sched-note"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                className={`mt-2 ${fieldInput}`}
              />
            </div>
          </div>
          <div className="space-y-3">
            {conflictLoading ? (
              <p className="text-xs font-semibold text-slate-500">
                {t("exams.schedule.conflicts.checking", { defaultValue: "Checking conflicts..." })}
              </p>
            ) : conflictPreview ? (
              (() => {
                const hasAny = Array.isArray(conflictPreview.conflicts) && conflictPreview.conflicts.length > 0;
                const tone = !conflictPreview.ok
                  ? "border-rose-200 bg-rose-50 text-rose-800"
                  : hasAny
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800";
                return (
                  <div className={`rounded-xl border p-3 text-xs ${tone}`}>
                    <p className="font-bold">
                      {!conflictPreview.ok
                        ? t("exams.schedule.conflicts.found", { defaultValue: "Conflicts detected. Save is blocked until resolved or overridden." })
                        : hasAny
                          ? t("exams.schedule.conflicts.warningsOnly", { defaultValue: "Warnings only — you can still save." })
                          : t("exams.schedule.conflicts.none", { defaultValue: "No conflicts detected for this sitting." })}
                    </p>
                    {hasAny ? (
                      <ul className="mt-2 space-y-1">
                        {conflictPreview.conflicts.slice(0, 8).map((conflict: any, index: number) => (
                          <li key={`${conflict.id || "conflict"}-${index}`}>
                            {conflict.message
                              ? `${conflict.reasons?.join(", ")} — ${conflict.message}`
                              : (conflict.reasons || []).join(", ")}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })()
            ) : null}
            {conflictPreview &&
            !conflictPreview.ok &&
            canOverrideConflicts &&
            !(conflictPreview.conflicts || []).some((conflict: any) =>
              (conflict.reasons || []).includes("CAPACITY_EXCEEDED")
            ) ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                <p className="text-xs font-bold text-amber-900">
                  {t("exams.schedule.overrideHint", {
                    defaultValue:
                      "You may override these conflicts with a reason. The override is recorded on this sitting.",
                  })}
                </p>
                <textarea
                  value={overrideReason}
                  onChange={(event) => setOverrideReason(event.target.value)}
                  placeholder={t("exams.schedule.overrideReason", {
                    defaultValue: "Why is this sitting acceptable? (required, min 10 characters)",
                  })}
                  className={`${fieldInput} min-h-16`}
                />
                <button
                  type="button"
                  disabled={saving || overrideReason.trim().length < 10}
                  onClick={() => void submitSitting(overrideReason)}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {t("exams.schedule.overrideSave", { defaultValue: "Override and save" })}
                </button>
              </div>
            ) : null}
            <button
              type="submit"
              disabled={saving || conflictLoading || Boolean(conflictPreview && !conflictPreview.ok)}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-colors disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : editingScheduleId ? (
                <Save className="w-4 h-4" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              {saving
                ? t("exams.schedule.saving")
                : editingScheduleId
                  ? t("common:save")
                  : t("exams.schedule.add")}
            </button>
          </div>
        </form>
      </div>
    </DetailDrawerShell>
  );
}
