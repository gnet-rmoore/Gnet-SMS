import { useTranslation } from "react-i18next";
import { Loader2, Save, Users } from "lucide-react";
import { fieldInput } from "../../../academics-shared/FeatureModalShell";
import { SittingRows } from "./SittingRows";
import { PROCTOR_ROLES, type Proctor, type ScheduleRow, type StaffMember } from "./types";

type Props = {
  rows: ScheduleRow[];
  loading: boolean;
  classLabel: (classId: string | null) => string;
  expandedScheduleId: string | null;
  toggleProctors: (row: ScheduleRow) => void;
  proctorLoading: boolean;
  proctorOptions: StaffMember[];
  proctorDraft: Proctor[];
  toggleProctor: (userId: string) => void;
  setProctorRole: (userId: string, role: string) => void;
  proctorSaving: boolean;
  saveProctors: (row: ScheduleRow) => void;
};

export function ProctorsTab({
  rows,
  loading,
  classLabel,
  expandedScheduleId,
  toggleProctors,
  proctorLoading,
  proctorOptions,
  proctorDraft,
  toggleProctor,
  setProctorRole,
  proctorSaving,
  saveProctors,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);

  return (
    <SittingRows
      rows={rows}
      loading={loading}
      classLabel={classLabel}
      emptyHint={t("exams.schedule.empty")}
      renderActions={(row) =>
        row.synthetic ? null : (
          <button
            type="button"
            onClick={() => toggleProctors(row)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors ${
              expandedScheduleId === row.id
                ? "bg-indigo-600 text-white"
                : "text-indigo-600 hover:bg-indigo-50"
            }`}
          >
            <Users className="w-4 h-4" />
            {t("exams.schedule.proctors.manage")}
          </button>
        )
      }
      renderExpanded={(row) =>
        expandedScheduleId === row.id ? (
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
                  const selected = proctorDraft.find((p) => p.userId === member.id);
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
                          onChange={(e) => setProctorRole(member.id, e.target.value)}
                          className={`${fieldInput} text-xs py-1.5`}
                        >
                          {PROCTOR_ROLES.map((role) => (
                            <option key={role} value={role}>
                              {t(`exams.schedule.proctors.role_${role.toLowerCase()}`)}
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
                {t("exams.schedule.proctors.selected", { count: proctorDraft.length })}
              </span>
              <button
                type="button"
                onClick={() => saveProctors(row)}
                disabled={proctorSaving || proctorLoading}
                className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-xl transition-colors disabled:opacity-50"
              >
                {proctorSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {t("exams.schedule.proctors.save")}
              </button>
            </div>
          </div>
        ) : null
      }
    />
  );
}
