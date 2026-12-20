import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../components/ui";
import { registrarApi } from "../../../api";

type EntranceSubject = { id: string; name: string };
type EntrancePaper = {
  id: string;
  subjectName: string;
  status: string;
  delivery: string;
  attempt: number;
  obtainedMarks?: number | string | null;
  maxMarks?: number | string | null;
};

export function EntranceStage({
  selectedApp,
  entranceResult,
  setEntranceResult,
  entranceNotes,
  setEntranceNotes,
  admissionDecision,
  setAdmissionDecision,
  blockedBy = [],
  submitting,
  handleReviewEntrance,
  handleIssueEntrancePaper,
  handleRecordEntranceResult,
  handleDecideEntrance,
  handleVoidEntrancePaper,
}: {
  selectedApp?: any;
  entranceResult: string;
  setEntranceResult: (v: string) => void;
  entranceNotes: string;
  setEntranceNotes: (v: string) => void;
  admissionDecision: string;
  setAdmissionDecision: (v: string) => void;
  blockedBy?: string[];
  submitting?: boolean;
  handleReviewEntrance?: (approved: boolean, reason?: string) => Promise<void>;
  handleIssueEntrancePaper?: (
    subjectId: string,
    delivery?: "PAPER" | "CBT",
    durationMinutes?: number
  ) => Promise<void>;
  handleRecordEntranceResult?: (input: {
    subjectId: string;
    marksObtained: number;
    maxMarks: number;
  }) => Promise<void>;
  handleDecideEntrance?: (admitted: boolean, reason?: string) => Promise<void>;
  handleVoidEntrancePaper?: (paperId: string) => Promise<void>;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const feeId = selectedApp?.feePaymentId;
  const schoolId = selectedApp?.schoolId;
  const applicationId = selectedApp?.id;
  const [subjects, setSubjects] = React.useState<EntranceSubject[]>([]);
  const [papers, setPapers] = React.useState<EntrancePaper[]>([]);
  const [subjectId, setSubjectId] = React.useState("");
  const [marks, setMarks] = React.useState("");
  const [maxMarks, setMaxMarks] = React.useState("");
  const [declineReason, setDeclineReason] = React.useState("");
  const [showDecline, setShowDecline] = React.useState(false);
  const [reloadToken, setReloadToken] = React.useState(0);

  React.useEffect(() => {
    if (!schoolId) return;
    registrarApi
      .listEntranceSubjects(schoolId)
      .then((data: any) => setSubjects(Array.isArray(data?.items) ? data.items : []))
      .catch(() => setSubjects([]));
  }, [schoolId]);

  React.useEffect(() => {
    if (!applicationId) return;
    registrarApi
      .listEntrancePapers(applicationId)
      .then((data: any) => setPapers(Array.isArray(data?.items) ? data.items : []))
      .catch(() => setPapers([]));
  }, [applicationId, selectedApp?.entranceApprovalStatus, selectedApp?.status, reloadToken]);

  const approval = String(selectedApp?.entranceApprovalStatus || "NONE");
  const selectedSubject = subjects.find((subject) => subject.id === subjectId) || null;

  return (
    <div className="space-y-4">
      {blockedBy.length > 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-xs font-black uppercase tracking-wider text-amber-700">{t("admissions.review.stage.waitingOn")}</p>
          <p className="mt-1 text-sm text-amber-900">{blockedBy.map((b) => t(`admissions.review.blocker.${b}`, { defaultValue: t("admissions.review.blocker.fallback") })).join(", ")}</p>
        </div>
      ) : null}

      {selectedApp?.entranceSlotId ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
          <p className="text-xs font-black uppercase tracking-wider text-indigo-600">
            {t("admissions.review.entranceApproval", { defaultValue: "Scheduled entrance" })}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-700">
            <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-black uppercase tracking-wide text-slate-600">
              {approval}
            </span>
            {selectedApp?.entranceScheduledAt ? (
              <span>{new Date(selectedApp.entranceScheduledAt).toLocaleString()}</span>
            ) : null}
            <span>· {selectedApp?.entranceDeliveryMode || "CBT"}</span>
            {selectedApp?.entranceLocation ? <span>· {selectedApp.entranceLocation}</span> : null}
          </div>
          {selectedApp?.entranceDeclineReason ? (
            <p className="text-xs font-medium text-rose-600">{selectedApp.entranceDeclineReason}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={submitting || approval === "APPROVED"}
              onClick={() => void handleReviewEntrance?.(true)}
            >
              {t("admissions.review.approveEntrance", { defaultValue: "Approve appointment" })}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={submitting}
              onClick={() => setShowDecline((value) => !value)}
            >
              {t("admissions.review.declineEntrance", { defaultValue: "Decline" })}
            </Button>
          </div>
          {showDecline ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                placeholder={t("admissions.review.declineReason", { defaultValue: "Reason (required)" })}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <Button
                type="button"
                variant="danger"
                disabled={submitting || !declineReason.trim()}
                onClick={() => void handleReviewEntrance?.(false, declineReason.trim())}
              >
                {t("admissions.review.confirmDecline", { defaultValue: "Confirm decline" })}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
        <p className="text-xs font-black uppercase tracking-wider text-indigo-600">
          {t("admissions.review.entrancePapers", { defaultValue: "Entrance papers & scores" })}
        </p>
        {papers.length === 0 ? (
          <p className="text-sm text-slate-500">
            {t("admissions.review.noEntrancePapers", { defaultValue: "No papers issued yet." })}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {papers.map((paper) => (
              <li key={paper.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="font-semibold text-slate-800">
                  {paper.subjectName} · {paper.delivery} · #{paper.attempt}
                </span>
                <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                  {paper.status}
                  {paper.maxMarks != null
                    ? ` · ${paper.obtainedMarks ?? "-"}/${paper.maxMarks}`
                    : ""}
                  {["ISSUED", "IN_PROGRESS"].includes(paper.status) && handleVoidEntrancePaper ? (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={async () => {
                        await handleVoidEntrancePaper(paper.id);
                        setReloadToken((value) => value + 1);
                      }}
                      className="rounded-lg border border-rose-100 bg-rose-50 px-2 py-1 text-[11px] font-bold normal-case text-rose-700"
                    >
                      {t("admissions.review.voidPaper", { defaultValue: "Void" })}
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
        {subjects.length === 0 ? (
          <p className="text-xs font-medium text-slate-500">
            {t("admissions.review.createSubjectsFirst", {
              defaultValue: "Create entrance subjects in admission settings first.",
            })}
          </p>
        ) : (
          <div className="space-y-2">
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold"
            >
              <option value="">{t("admissions.review.chooseSubject", { defaultValue: "Choose subject" })}</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={!selectedSubject || submitting}
                onClick={async () => {
                  if (!selectedSubject) return;
                  await handleIssueEntrancePaper?.(selectedSubject.id, "CBT");
                  setReloadToken((value) => value + 1);
                }}
              >
                {t("admissions.review.issueCbt", { defaultValue: "Issue CBT paper" })}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={!selectedSubject || submitting}
                onClick={async () => {
                  if (!selectedSubject) return;
                  await handleIssueEntrancePaper?.(selectedSubject.id, "PAPER");
                  setReloadToken((value) => value + 1);
                }}
              >
                {t("admissions.review.issuePaper", { defaultValue: "Issue paper-based" })}
              </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_110px_110px_auto]">
              <input
                value={marks}
                onChange={(e) => setMarks(e.target.value)}
                inputMode="decimal"
                placeholder={t("admissions.review.marksObtained", { defaultValue: "Marks" })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                value={maxMarks}
                onChange={(e) => setMaxMarks(e.target.value)}
                inputMode="decimal"
                placeholder={t("admissions.review.maxMarks", { defaultValue: "Out of" })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <Button
                type="button"
                disabled={!selectedSubject || submitting || marks === "" || maxMarks === ""}
                onClick={() =>
                  selectedSubject &&
                  void handleRecordEntranceResult?.({
                    subjectId: selectedSubject.id,
                    marksObtained: Number(marks),
                    maxMarks: Number(maxMarks),
                  })
                }
              >
                {t("admissions.review.recordMarks", { defaultValue: "Record marks" })}
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
        <p className="text-xs font-black uppercase tracking-wider text-indigo-600">
          {t("admissions.review.entranceDecision", { defaultValue: "Final entrance decision" })}
        </p>
        <p className="text-sm text-slate-600">
          {t("admissions.review.entranceTotals", { defaultValue: "Recorded total" })}:{" "}
          <span className="font-mono font-bold text-slate-900">
            {selectedApp?.entranceObtainedMarks ?? "-"} / {selectedApp?.entranceTotalMarks ?? "-"}
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={submitting} onClick={() => void handleDecideEntrance?.(true)}>
            {t("admissions.review.markPassed", { defaultValue: "Mark passed" })}
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={submitting}
            onClick={() => void handleDecideEntrance?.(false)}
          >
            {t("admissions.review.markNotPassed", { defaultValue: "Mark not passed" })}
          </Button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
        <p className="text-xs font-black uppercase tracking-wider text-indigo-600">{t("admissions.review.entranceCompletionTitle")}</p>
        <p className="text-sm text-slate-600">{t("admissions.review.stage.entrance.description", { defaultValue: "Schedule the entrance exam, then record the result before approval." })}</p>
        <label className="block space-y-1">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-600">{t("admissions.review.stage.enrolled.entranceTitle")}</span>
          <select value={entranceResult} onChange={(e) => setEntranceResult(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
            <option value="SAT">SAT</option>
            <option value="EXEMPT">EXEMPT</option>
            <option value="PASSED">PASSED</option>
            <option value="NOT_PASSED">NOT PASSED</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-600">{t("admissions.review.entranceNotes")}</span>
          <input type="text" value={entranceNotes} onChange={(e) => setEntranceNotes(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
            {t("admissions.review.admissionDecision", { defaultValue: "Admission decision" })}
          </span>
          <select
            value={admissionDecision}
            onChange={(e) => setAdmissionDecision(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <option value="">{t("admissions.review.chooseDecision", { defaultValue: "Choose…" })}</option>
            <option value="ADMITTED">{t("admissions.review.admitted", { defaultValue: "Admitted" })}</option>
            <option value="NOT_ADMITTED">{t("admissions.review.notAdmitted", { defaultValue: "Not admitted" })}</option>
          </select>
        </label>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
        <p className="text-xs font-black uppercase tracking-wider text-slate-600">{t("admissions.review.stage.entrance.feeTitle", { defaultValue: "Entrance fee" })}</p>
        <p className="mt-1 text-sm text-slate-600">{t("admissions.review.stage.entrance.feeHint", { defaultValue: "Finance configures entrance fees. Matching fees are applied automatically when enabled." })}</p>
        <p className="mt-2 text-xs font-semibold text-slate-700">{t("admissions.review.feePaymentId")}: <span className="font-mono">{feeId || t("admissions.review.none")}</span></p>
      </div>
    </div>
  );
}
