import React from "react";
import { Link } from "react-router-dom";
import { Users, GraduationCap, BookOpen, ClipboardList, Clock, Download, UserPlus, ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../components/ui";
import { StatusBadge } from "./StatusBadge";
import { FUNNEL_STATUSES } from "../lib/admissionReporting";
import type { PlacementLink } from "../types";

export type StageMetrics = {
  completed: Record<string, { samples: number; averageMs: number }>;
  current: Record<string, { count: number; averageMs: number; oldestMs: number }>;
};

function formatDuration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 90) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export type OverviewTabProps = {
  activeStudentsCount: number;
  approvedAppsCount: number;
  classroomsCount: number;
  funnelByStatus: Record<string, number>;
  stageMetrics?: StageMetrics | null;
  gradeLevels: any[];
  pendingAppsCount: number;
  recentApplications: any[];
  students: any[];
  totalApplicationsCount: number;
  totalStudentsCount: number;
  underReviewAppsCount: number;
  onExportCsv?: () => void;
  onOpenWaitlist?: () => void;
  onlineRegistrationSlot?: React.ReactNode;
  placementLink?: PlacementLink | null;
};

export function OverviewTab({
  activeStudentsCount,
  approvedAppsCount,
  classroomsCount,
  funnelByStatus,
  stageMetrics,
  gradeLevels,
  pendingAppsCount,
  recentApplications,
  students,
  totalApplicationsCount,
  totalStudentsCount,
  underReviewAppsCount,
  onExportCsv,
  onOpenWaitlist,
  onlineRegistrationSlot,
  placementLink,
}: OverviewTabProps) {
  const { t } = useTranslation(["pages", "common"]);
  const totalApps = totalApplicationsCount;
  const recentApps = recentApplications;
  const funnel = funnelByStatus;
  const waitlisted = funnel.WAITLISTED || 0;

  return (
    <div className="space-y-8">
      {onlineRegistrationSlot}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-3">
          <div className="w-10 h-10 bg-indigo-50 rounded-xl flex items-center justify-center text-indigo-600">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("admissions.overview.activeStudents")}</p>
            <p className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {activeStudentsCount}
              <span className="text-sm font-bold text-slate-400 ml-1">/ {totalStudentsCount}</span>
            </p>
          </div>
        </div>
        <div className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-3">
          <div className="w-10 h-10 bg-amber-50 rounded-xl flex items-center justify-center text-amber-600">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("admissions.overview.pendingReviews")}</p>
            <p className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {pendingAppsCount + underReviewAppsCount}
            </p>
          </div>
        </div>
        <div className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-3">
          <div className="w-10 h-10 bg-emerald-50 rounded-xl flex items-center justify-center text-emerald-600">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("admissions.overview.approvedApps")}</p>
            <p className="text-2xl font-extrabold text-slate-900 tracking-tight">{approvedAppsCount}</p>
          </div>
        </div>
        <div className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-3">
          <div className="w-10 h-10 bg-slate-100 rounded-xl flex items-center justify-center text-slate-600">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t("admissions.overview.classrooms")}</p>
            <p className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {classroomsCount}
              <span className="text-sm font-bold text-slate-400 ml-1">
                · {t("admissions.overview.gradesCount", { count: gradeLevels.length })}
              </span>
            </p>
          </div>
        </div>
      </div>

      {placementLink ? (
        <section className="relative overflow-hidden rounded-[32px] border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-white p-6 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] sm:p-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-indigo-200/40 blur-3xl"
          />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-200">
                <UserPlus className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-black uppercase tracking-[0.16em] text-indigo-600">
                  {t("enrollment.headerEyebrow")}
                </p>
                <h3 className="mt-1 text-lg font-extrabold tracking-tight text-slate-900">
                  {placementLink.label}
                </h3>
                <p className="mt-1 max-w-2xl text-sm font-medium leading-relaxed text-slate-600">
                  {placementLink.description}
                </p>
              </div>
            </div>
            <Link
              to={placementLink.href}
              className="group inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
            >
              {placementLink.label}
              <ArrowUpRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </section>
      ) : null}

      <div className="bg-white rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-xl font-extrabold tracking-tight text-slate-900">{t("admissions.overview.funnelTitle")}</h3>
            <p className="text-sm text-slate-500 mt-1">{t("admissions.overview.funnelSubtitle", { total: totalApps })}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onOpenWaitlist && (
              <Button
                type="button"
                variant="ghost"
                size="compact"
                onClick={onOpenWaitlist}
                className="bg-violet-50 text-violet-700 border border-violet-100 hover:bg-violet-100"
              >
                {t("admissions.overview.waitlist", { count: waitlisted })}
              </Button>
            )}
            {onExportCsv && (
              <Button
                type="button"
                variant="ghost"
                size="compact"
                onClick={onExportCsv}
                className="bg-slate-900 text-white hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                {t("admissions.overview.exportCsv")}
              </Button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {FUNNEL_STATUSES.map((status) => {
            const average = stageMetrics?.completed?.[status]?.averageMs;
            const oldest = stageMetrics?.current?.[status]?.oldestMs;
            return (
              <div key={status} className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                  {t(`admissions.status.${status}`, { defaultValue: status })}
                </p>
                <p className="text-xl font-extrabold text-slate-900 font-mono mt-1">{funnel[status] || 0}</p>
                {(average != null || oldest != null) && (
                  <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
                    {average != null
                      ? t("admissions.overview.stageAverage", { time: formatDuration(average) })
                      : ""}
                    {average != null && oldest != null ? " · " : ""}
                    {oldest != null
                      ? t("admissions.overview.stageOldest", { time: formatDuration(oldest) })
                      : ""}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="bg-white rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-extrabold text-slate-900 tracking-tight">{t("admissions.overview.recentApplications")}</h3>
          <span className="text-xs font-bold text-slate-500">{t("admissions.overview.totalCount", { count: totalApps })}</span>
        </div>
        <div className="divide-y divide-slate-50">
          {recentApps.length === 0 && (
            <div className="p-10 text-center text-slate-400 font-medium text-sm">
              {t("admissions.overview.noApplications")}
            </div>
          )}
          {recentApps.map((app) => (
            <div key={app.id} className="px-6 py-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-bold text-slate-900 text-sm truncate">{app.studentName || t("admissions.overview.unnamed")}</p>
                <p className="text-xs text-slate-500 font-medium truncate">{app.parentEmail || t("admissions.overview.noEmail")}</p>
              </div>
              <StatusBadge status={app.status} />
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-[32px] border border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] p-6">
        <div className="flex items-center gap-2 mb-2">
          <Clock className="w-4 h-4 text-slate-400" />
          <h3 className="font-extrabold text-slate-900 tracking-tight text-sm">{t("admissions.overview.enrollmentSnapshot")}</h3>
        </div>
        <p className="text-sm text-slate-500 font-medium">
          {t("admissions.overview.enrollmentSummary", {
            active: students.filter((s) => s.isActive).length,
            grades: gradeLevels.length,
            classrooms: classroomsCount,
          })}
        </p>
      </div>
    </div>
  );
}
