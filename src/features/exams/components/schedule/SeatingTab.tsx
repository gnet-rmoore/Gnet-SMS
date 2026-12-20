import { useTranslation } from "react-i18next";
import { SittingRows } from "./SittingRows";
import type { ScheduleRow } from "./types";

type Props = {
  rows: ScheduleRow[];
  loading: boolean;
  classLabel: (classId: string | null) => string;
  onManageSeating?: (scheduleId: string) => void;
  examDeliveryMode?: string | null;
};

export function SeatingTab({
  rows,
  loading,
  classLabel,
  onManageSeating,
  examDeliveryMode,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);

  if (!onManageSeating || examDeliveryMode === "ONLINE") {
    return (
      <p className="text-sm text-slate-500">
        {t("examDetails.seating.unavailable", {
          defaultValue:
            examDeliveryMode === "ONLINE"
              ? "Seating and admit cards are not used for online exams."
              : "Seating and admit cards are not available here.",
        })}
      </p>
    );
  }

  return (
    <SittingRows
      rows={rows}
      loading={loading}
      classLabel={classLabel}
      renderActions={(row) =>
        row.synthetic ? null : (
          <button
            type="button"
            onClick={() => onManageSeating(row.id)}
            disabled={!row.classId}
            title={
              !row.classId
                ? t("examDetails.seating.classRequiredHint", {
                    defaultValue:
                      "Select a class-specific sitting to manage seating and admit cards.",
                  })
                : undefined
            }
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label={t("examDetails.seating.manage", { defaultValue: "Seating & cards" })}
          >
            {t("examDetails.seating.manage", { defaultValue: "Seating & cards" })}
          </button>
        )
      }
    />
  );
}
