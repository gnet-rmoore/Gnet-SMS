import React from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Clock, MapPin, Ticket, Users } from "lucide-react";
import { DetailDrawerShell } from "../../../components/ui/DetailDrawerShell";
import { useAuthStore } from "../../../store/authStore";
import { api } from "../../../services/api";
import { confirmAction } from "../../../lib/swal";
import { hasCapabilityOrRole } from "../../../lib/capabilities";
import { examsApi } from "../api";
import { usePageToast, PageToast } from "../../academics-shared/PageToast";
import { DetailsTab } from "./schedule/DetailsTab";
import { VenuesTab } from "./schedule/VenuesTab";
import { ProctorsTab } from "./schedule/ProctorsTab";
import { AutoTab } from "./schedule/AutoTab";
import { SeatingTab } from "./schedule/SeatingTab";
import {
  emptyForm,
  type AutoProposal,
  type Classroom,
  type ConflictPreview,
  type Proctor,
  type ScheduleRow,
  type ScheduleTab,
  type StaffMember,
  type Venue,
} from "./schedule/types";

type Props = {
  examId: string;
  examTitle: string;
  examDuration?: number | null;
  examDeliveryMode?: string | null;
  onClose: () => void;
  onChanged?: () => void;
  onManageSeating?: (scheduleId: string) => void;
};

const TABS: Array<{ id: ScheduleTab; icon: typeof CalendarDays; label: string }> = [
  { id: "details", icon: CalendarDays, label: "Details" },
  { id: "venues", icon: MapPin, label: "Venues" },
  { id: "proctors", icon: Users, label: "Proctors" },
  { id: "auto", icon: Clock, label: "Auto-schedule" },
  { id: "seating", icon: Ticket, label: "Seating & cards" },
];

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
  const [activeTab, setActiveTab] = React.useState<ScheduleTab>("details");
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
  const [expandedScheduleId, setExpandedScheduleId] = React.useState<string | null>(null);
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
  const [conflictPreview, setConflictPreview] = React.useState<ConflictPreview>(null);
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
    setActiveTab("details");
    setEditingScheduleId(row.id);
    setForm({
      classId: row.classId || "",
      room: row.room || "",
      session: row.session || "",
      startAt: row.startAt.substring(0, 16),
      endAt: row.endAt.substring(0, 16),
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
      const proctorRows = await examsApi.listScheduleProctors(row.id);
      setProctorDraft(
        (Array.isArray(proctorRows) ? proctorRows : []).map((p) => ({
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
        <div role="tablist" aria-label={t("exams.schedule.title")} className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                  selected
                    ? "bg-indigo-600 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                <Icon className="h-4 w-4" />
                {t(`exams.schedule.tabs.${tab.id}`, { defaultValue: tab.label })}
              </button>
            );
          })}
        </div>

        {activeTab === "details" && (
          <DetailsTab
            rows={rows}
            loading={loading}
            classLabel={classLabel}
            editingScheduleId={editingScheduleId}
            beginEdit={beginEdit}
            cancelEdit={cancelEdit}
            handleDelete={handleDelete}
            form={form}
            setForm={setForm}
            classrooms={classrooms}
            timezone={school?.timezone}
            conflictLoading={conflictLoading}
            conflictPreview={conflictPreview}
            canOverrideConflicts={canOverrideConflicts}
            overrideReason={overrideReason}
            setOverrideReason={setOverrideReason}
            saving={saving}
            handleAdd={handleAdd}
            submitSitting={submitSitting}
          />
        )}

        {activeTab === "venues" && (
          <VenuesTab
            venues={venues}
            selectedVenueIds={selectedVenueIds}
            toggleVenue={toggleVenue}
            canManageVenues={canManageVenues}
            venueName={venueName}
            setVenueName={setVenueName}
            venueCapacity={venueCapacity}
            setVenueCapacity={setVenueCapacity}
            venueSaving={venueSaving}
            createVenue={createVenue}
          />
        )}

        {activeTab === "proctors" && (
          <ProctorsTab
            rows={rows}
            loading={loading}
            classLabel={classLabel}
            expandedScheduleId={expandedScheduleId}
            toggleProctors={toggleProctors}
            proctorLoading={proctorLoading}
            proctorOptions={proctorOptions}
            proctorDraft={proctorDraft}
            toggleProctor={toggleProctor}
            setProctorRole={setProctorRole}
            proctorSaving={proctorSaving}
            saveProctors={saveProctors}
          />
        )}

        {activeTab === "auto" && (
          <AutoTab
            classId={form.classId}
            autoRangeStart={autoRangeStart}
            setAutoRangeStart={setAutoRangeStart}
            autoRangeEnd={autoRangeEnd}
            setAutoRangeEnd={setAutoRangeEnd}
            autoDuration={autoDuration}
            setAutoDuration={setAutoDuration}
            autoProposals={autoProposals}
            selectedAutoProposals={selectedAutoProposals}
            setSelectedAutoProposals={setSelectedAutoProposals}
            autoSkipped={autoSkipped}
            autoLoading={autoLoading}
            findAutoSlots={findAutoSlots}
            toggleAutoProposal={toggleAutoProposal}
            applyAutoSlots={applyAutoSlots}
          />
        )}

        {activeTab === "seating" && (
          <SeatingTab
            rows={rows}
            loading={loading}
            classLabel={classLabel}
            onManageSeating={onManageSeating}
            examDeliveryMode={examDeliveryMode}
          />
        )}
      </div>
    </DetailDrawerShell>
  );
}
