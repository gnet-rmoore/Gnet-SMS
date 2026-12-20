import React from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Clock, Loader2 } from "lucide-react";
import { datetimeLocal, type ScheduleRow } from "./types";

type Props = {
  rows: ScheduleRow[];
  loading: boolean;
  classLabel: (classId: string | null) => string;
  renderActions?: (row: ScheduleRow) => React.ReactNode;
  renderExpanded?: (row: ScheduleRow) => React.ReactNode;
  emptyHint?: string;
};

/** The shared sitting card list used by the Details, Proctors and Seating tabs. */
export function SittingRows({
  rows,
  loading,
  classLabel,
  renderActions,
  renderExpanded,
  emptyHint,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-slate-500 py-6 justify-center">
        <Loader2 className="w-4 h-4 animate-spin" /> {t("common:loading")}
      </div>
    );
  }
  if (!rows.length) {
    return <p className="text-sm text-slate-500">{emptyHint || t("exams.schedule.empty")}</p>;
  }

  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <React.Fragment key={row.id}>
          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <CalendarDays className="w-4 h-4 text-indigo-500" />
                {classLabel(row.classId)}
              </p>
              <p className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {datetimeLocal(row.startAt)} → {datetimeLocal(row.endAt)}
              </p>
              {(row.room || row.session) && (
                <p className="text-xs text-slate-500">
                  {[row.room, row.session].filter(Boolean).join(" · ")}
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
            {renderActions ? (
              <div className="flex items-center gap-1 shrink-0">{renderActions(row)}</div>
            ) : null}
          </div>
          {renderExpanded?.(row)}
        </React.Fragment>
      ))}
    </div>
  );
}
