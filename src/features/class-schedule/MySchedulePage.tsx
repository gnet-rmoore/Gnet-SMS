import React, { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { CalendarClock, ChevronLeft, ChevronRight, FileDown, Loader2 } from "lucide-react";
import { ChildSwitcher } from "../../components/ChildSwitcher";
import { useParentChild } from "../../context/ParentChildContext";
import { PageShell, PageHeader, Surface, Button, MatrixScrollHint, SegmentedTabs } from "../../components/ui";
import { useAuthStore } from "../../store/authStore";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { classScheduleApi } from "./api";
import {
  downloadClassSchedulePdf,
  downloadTeacherSchedulePdf,
  entriesToClassPdfCells,
  entriesToTeacherPdfCells,
} from "./lib/schedulePdf";
import { academicYearLabel } from "../academics-shared/calendar/selectors";
import {
  cellKey,
  DAY_LABELS,
  GRID_DAYS,
  type BellScheduleDto,
  type TimetableEntryDto,
} from "./types";

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  return [];
}

function ymd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

/** Monday–Sunday range for the current week + offset. */
function weekRange(offset: number): { from: string; to: string; label: string } {
  const now = new Date();
  const jsDay = now.getDay();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() + (jsDay === 0 ? -6 : 1 - jsDay) + offset * 7);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const fmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  return {
    from: ymd(monday),
    to: ymd(sunday),
    label: `${fmt.format(monday)} – ${fmt.format(sunday)}`,
  };
}

function WeekTable({
  bell,
  entries,
  viewerRole,
  t,
}: {
  bell: BellScheduleDto;
  entries: TimetableEntryDto[];
  viewerRole?: string;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const periods = bell.periods || [];
  const days = bell.daysOfWeek?.length ? bell.daysOfWeek : [...GRID_DAYS];
  const byCell = useMemo(() => {
    const map = new Map<string, TimetableEntryDto[]>();
    for (const entry of entries) {
      const key = cellKey(entry.dayOfWeek, entry.schedulePeriodId);
      const list = map.get(key) || [];
      list.push(entry);
      map.set(key, list);
    }
    return map;
  }, [entries]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
        <CalendarClock className="w-4 h-4 text-indigo-600" />
        {bell.name}
        {!bell.isActive && (
          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-bold uppercase text-slate-500">
            {t("classSchedule.inactiveBell", { defaultValue: "Inactive" })}
          </span>
        )}
      </div>
      {periods.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-slate-500 font-medium">
          {t("classSchedule.emptyNoBellSchedule")}
        </div>
      ) : (
        <div className="overflow-x-auto -mx-2 px-2">
          <MatrixScrollHint label={t("classSchedule.swipeHint")} />
          <table className="w-full min-w-[720px] border-collapse">
            <thead>
              <tr>
                <th className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 p-2 w-28">
                  {t("classSchedule.period")}
                </th>
                {days.map((day) => (
                  <th
                    key={day}
                    className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 p-2"
                  >
                    {DAY_LABELS[day]}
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
                    </td>
                    {!instructional ? (
                      <td
                        colSpan={days.length}
                        className="p-2 align-middle text-xs font-bold uppercase tracking-wider text-slate-400"
                      >
                        {period.periodType || "BREAK"}
                      </td>
                    ) : (
                      days.map((day) => {
                        const cells = byCell.get(cellKey(day, period.id)) || [];
                        return (
                          <td key={`${day}-${period.id}`} className="p-1.5 align-top">
                            <div
                              className={`min-h-[72px] rounded-2xl border p-3 ${
                                cells.length
                                  ? "border-indigo-100 bg-indigo-50/60"
                                  : "border-slate-100 bg-slate-50/40"
                              }`}
                            >
                              {cells.map((cell) => {
                                const classLabel = cell.classGroupName || cell.classroomName;
                                const primary =
                                  viewerRole === "TEACHER"
                                    ? classLabel
                                    : cell.subjectName || t("classSchedule.classFallback");
                                const secondary =
                                  viewerRole === "TEACHER"
                                    ? [cell.subjectName, cell.classroomName !== classLabel ? cell.classroomName : null]
                                        .filter(Boolean)
                                        .join(" · ")
                                    : [classLabel, cell.teacherName].filter(Boolean).join(" · ");
                                return (
                                  <div key={cell.id} className="mb-2 last:mb-0">
                                    <p className="text-sm font-bold text-slate-900 leading-snug">
                                      {primary}
                                    </p>
                                    {secondary ? (
                                      <p className="text-xs text-slate-500 mt-0.5">{secondary}</p>
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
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
    </div>
  );
}

/** Read-only weekly schedule for teachers, students, and parents. */
export function MySchedulePage() {
  const { t } = useTranslation(["pages", "common"]);
  const user = useAuthStore((s) => s.user);
  const school = useAuthStore((s) => s.school);
  const schoolId = school?.id || "";
  const schoolName = school?.name || "";
  const { toast, showToast } = usePageToast();
  const { children, studentId, selectChild } = useParentChild();

  const [loading, setLoading] = useState(true);
  const [bells, setBells] = useState<BellScheduleDto[]>([]);
  const [entries, setEntries] = useState<TimetableEntryDto[]>([]);
  const [academicYear, setAcademicYear] = useState("");
  const [weekOffset, setWeekOffset] = useState(0);
  const range = useMemo(() => weekRange(weekOffset), [weekOffset]);

  useEffect(() => {
    void (async () => {
      if (!schoolId) {
        setLoading(false);
        return;
      }
      if (user?.role === "PARENT" && !studentId) {
        setBells([]);
        setAcademicYear("");
        setEntries([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const bellList = asArray<BellScheduleDto>(
          await classScheduleApi.listBellSchedules(schoolId).catch(() => [])
        );
        const calendar = await classScheduleApi
          .fetchAcademicCalendar(schoolId)
          .catch(() => null);
        setAcademicYear(academicYearLabel(calendar as any));
        setBells(bellList);
        const params: Record<string, string> = {
          from: range.from,
          to: range.to,
        };
        if (user?.role === "TEACHER") params.teacherId = user.id;
        if (studentId) params.studentId = studentId;
        const rows = await classScheduleApi.listTimetable(schoolId, params);
        setEntries(Array.isArray(rows) ? rows : []);
      } catch (err: any) {
        showToast(err?.message || t("classSchedule.toast.loadMyFailed"), "error");
      } finally {
        setLoading(false);
      }
    })();
  }, [schoolId, user?.id, user?.role, studentId, showToast, range.from, range.to]);

  const [classFilter, setClassFilter] = useState("ALL");

  const classGroups = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; entries: TimetableEntryDto[] }
    >();
    for (const entry of entries) {
      const id = entry.classGroupId || entry.classGroupName || entry.classroomId;
      const name = entry.classGroupName || entry.classroomName || "Class";
      const group = map.get(id) || { id, name, entries: [] };
      group.entries.push(entry);
      map.set(id, group);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [entries]);

  const selectedClass = classGroups.find((group) => group.id === classFilter) || null;
  const visibleEntries = selectedClass ? selectedClass.entries : entries;

  const entriesByBell = useMemo(() => {
    const map = new Map<string, TimetableEntryDto[]>();
    for (const entry of visibleEntries) {
      const list = map.get(entry.bellScheduleId) || [];
      list.push(entry);
      map.set(entry.bellScheduleId, list);
    }
    return map;
  }, [visibleEntries]);

  const activeBell = useMemo(
    () => bells.find((b) => b.isActive) || bells[0] || null,
    [bells]
  );
  const bellsToShow = useMemo(() => {
    const withEntries = bells.filter((b) => entriesByBell.has(b.id));
    if (withEntries.length) return withEntries;
    return activeBell ? [activeBell] : [];
  }, [bells, entriesByBell, activeBell]);

  const pdfBell = bellsToShow[0] || activeBell;
  const pdfEntries = pdfBell ? entriesByBell.get(pdfBell.id) || [] : [];

  const downloadPdf = () => {
    if (!pdfBell || !pdfBell.periods?.length) {
      showToast(t("classSchedule.toast.pdfNoBell"), "info");
      return;
    }
    const common = {
      bellName: pdfBell.name,
      periods: pdfBell.periods,
      daysOfWeek: pdfBell.daysOfWeek,
      schoolName,
      address: school?.address,
      academicYear: academicYear || undefined,
      logoUrl: school?.logoUrl,
    };
    if (selectedClass) {
      void downloadClassSchedulePdf({
        ...common,
        title: selectedClass.name,
        cells: entriesToClassPdfCells(
          selectedClass.entries.filter((entry) => entry.bellScheduleId === pdfBell.id)
        ),
      });
      return;
    }
    if (user?.role === "TEACHER") {
      void downloadTeacherSchedulePdf({
        ...common,
        title: user.name || t("common:teacher"),
        cells: entriesToTeacherPdfCells(pdfEntries),
      });
      return;
    }
    void downloadClassSchedulePdf({
      ...common,
      title: t("classSchedule.myScheduleLabel"),
      cells: entriesToTeacherPdfCells(pdfEntries),
    });
  };

  if (loading) {
    return (
      <PageShell width="wide" className="py-16 flex items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        {t("classSchedule.loadingSchedule")}
      </PageShell>
    );
  }

  if (!schoolId) {
    return (
      <PageShell width="wide" className="py-16">
        <div className="rounded-[32px] border border-dashed border-slate-200 bg-white p-12 text-center">
          <p className="text-slate-500 text-sm font-medium">
            {t("classSchedule.schoolContextMissing")}
          </p>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell width="wide">
      <PageToast toast={toast} />
      <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
        <PageHeader
          title={t("classSchedule.myScheduleTitle")}
          subtitle={t("classSchedule.myScheduleSubtitle")}
          actions={
            <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
              {user?.role === "PARENT" && children.length > 0 && (
                <ChildSwitcher children={children} studentId={studentId || ""} onChange={selectChild} />
              )}
              <Button type="button" variant="secondary" size="compact" onClick={downloadPdf} disabled={visibleEntries.length === 0}>
                <FileDown className="w-4 h-4" />
                {t("classSchedule.downloadPdf")}
              </Button>
            </div>
          }
        />
      </motion.div>

      <Surface as="div" className="p-6 sm:p-8 space-y-5">
        {classGroups.length > 1 ? (
          <SegmentedTabs
            size="lg"
            ariaLabel={t("classSchedule.myScheduleTitle")}
            value={selectedClass ? classFilter : "ALL"}
            onChange={setClassFilter}
            options={[
              {
                value: "ALL",
                label: t("classSchedule.allClasses", { defaultValue: "All classes" }),
                count: entries.length,
              },
              ...classGroups.map((group) => ({
                value: group.id,
                label: group.name,
                count: group.entries.length,
              })),
            ]}
          />
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold text-slate-700">{range.label}</p>
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="secondary" size="compact" onClick={() => setWeekOffset((v) => v - 1)}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <Button type="button" variant="secondary" size="compact" onClick={() => setWeekOffset(0)} disabled={weekOffset === 0}>
              {t("common:today", { defaultValue: "Today" })}
            </Button>
            <Button type="button" variant="secondary" size="compact" onClick={() => setWeekOffset((v) => v + 1)}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {!bells.length || bellsToShow.every((b) => !b.periods?.length) ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center text-slate-500 font-medium">
            {t("classSchedule.emptyNoTimetable")}
          </div>
        ) : entries.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center text-slate-500 font-medium">
            {t("classSchedule.emptyNoClasses")}
          </div>
        ) : (
          bellsToShow.map((bell) => (
            <WeekTable
              key={bell.id}
              bell={bell}
              entries={entriesByBell.get(bell.id) || []}
              viewerRole={user?.role}
              t={t}
            />
          ))
        )}
      </Surface>
    </PageShell>
  );
}
