import React from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, Download, Loader2, RotateCw, ShieldAlert, Ticket, Users } from "lucide-react";
import { DetailDrawerShell } from "../../../components/ui/DetailDrawerShell";
import { PageToast, usePageToast } from "../../academics-shared/PageToast";
import { api } from "../../../services/api";
import { confirmAction } from "../../../lib/swal";
import { downloadPdf } from "../../../lib/pdf-download";
import { generateAdmitCardPdf, type IssuedAdmitCard } from "./admitCardPdf";

type Props = {
  scheduleId: string;
  examTitle: string;
  schoolName?: string;
  onClose: () => void;
};

type SeatRow = {
  id?: string;
  studentId: string;
  studentName: string;
  seatNumber: string | null;
  venueName: string | null;
  status: string | null;
  eligible?: boolean;
  outstanding?: number;
  reasonCodes?: string[];
  checkedInAt?: string | null;
};

type SeatingPreview = {
  scheduleId: string;
  examId: string;
  examTitle: string;
  sittingStartAt: string;
  sittingEndAt: string;
  checkedAt: string;
  policyVersion: string;
  eligibleCount: number;
  ineligibleCount: number;
  newSeatCount: number;
  unallocatedEligibleCount: number;
  seats: SeatRow[];
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(value);
}

export function ExamSeatingModal({ scheduleId, examTitle, schoolName, onClose }: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const { toast, showToast } = usePageToast();
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [preview, setPreview] = React.useState<SeatingPreview | null>(null);
  const [seats, setSeats] = React.useState<SeatRow[]>([]);
  const [issuedCards, setIssuedCards] = React.useState<IssuedAdmitCard[]>([]);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [revokeReason, setRevokeReason] = React.useState("");
  const [checkInCode, setCheckInCode] = React.useState("");
  const [checkInResult, setCheckInResult] = React.useState<string | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  // Newest check-ins first, capped: the drawer shows the last few arrivals.
  const recentCheckIns = React.useMemo(
    () =>
      seats
        .filter((seat) => seat.checkedInAt)
        .sort(
          (a, b) =>
            new Date(b.checkedInAt!).getTime() - new Date(a.checkedInAt!).getTime()
        )
        .slice(0, 8),
    [seats]
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const current = await api.get(`/api/exam-schedules/${scheduleId}/seats`);
      setSeats(Array.isArray(current) ? current : []);
      const result = await api.post(`/api/exam-schedules/${scheduleId}/seats/preview`, {});
      setPreview(result as SeatingPreview);
      setSeats(Array.isArray(result?.seats) ? result.seats : []);
    } catch (error: any) {
      const message = error?.message || t("examDetails.seating.loadFailed", { defaultValue: "Unable to load seating and clearance details." });
      setLoadError(message);
      showToast(message, "error");
    } finally {
      setLoading(false);
    }
  }, [scheduleId, showToast, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const generateSeats = async () => {
    const confirmed = await confirmAction({
      title: t("examDetails.seating.confirmGenerateTitle", { defaultValue: "Generate seat numbers?" }),
      text: t("examDetails.seating.confirmGenerateText", { defaultValue: "Eligible students will be assigned stable seats across the selected venue capacities. Existing seats will be preserved." }),
      confirmText: t("examDetails.generateSeats", { defaultValue: "Generate seats" }),
      icon: "question",
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      const result = await api.post(`/api/exam-schedules/${scheduleId}/seats/generate`, {});
      setPreview(result as SeatingPreview);
      setSeats(Array.isArray(result?.seats) ? result.seats : []);
      showToast(t("exams.toast.seatsGenerated", { defaultValue: "Seat numbers generated." }), "success");
    } catch (error: any) {
      showToast(error?.message || t("exams.toast.seatGenerationFailed", { defaultValue: "Unable to generate seat numbers." }), "error");
    } finally {
      setSaving(false);
    }
  };

  const printCards = async (cards: IssuedAdmitCard[]) => {
    if (!preview || !cards.length) return;
    const blob = await generateAdmitCardPdf(cards, {
      schoolName: schoolName || "",
      examTitle: preview.examTitle || examTitle,
      startsAt: preview.sittingStartAt,
      endsAt: preview.sittingEndAt,
    });
    await downloadPdf({
      filename: `${(preview.examTitle || examTitle).replace(/[^a-z0-9_-]+/gi, "-")}-admit-cards.pdf`,
      source: { kind: "blob", blob },
    });
  };

  const issueCards = async () => {
    if (!seats.some((seat) => seat.seatNumber && seat.eligible)) {
      showToast(t("examDetails.seating.noEligibleSeats", { defaultValue: "Generate eligible seats before issuing cards." }), "error");
      return;
    }
    const confirmed = await confirmAction({
      title: t("examDetails.seating.confirmIssueTitle", { defaultValue: "Issue admit cards?" }),
      text: t("examDetails.seating.confirmIssueText", { defaultValue: "Finance clearance will be checked again. Only currently eligible students will receive a card." }),
      confirmText: t("examDetails.seating.issueCards", { defaultValue: "Issue cards" }),
      icon: "question",
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      const result = await api.post(`/api/exam-schedules/${scheduleId}/admit-cards/issue`, {});
      const cards = Array.isArray(result?.issuedCards) ? result.issuedCards as IssuedAdmitCard[] : [];
      setIssuedCards(cards);
      const current = await api.post(`/api/exam-schedules/${scheduleId}/seats/preview`, {});
      setPreview(current as SeatingPreview);
      setSeats(Array.isArray(current?.seats) ? current.seats : []);
      showToast(
        t("examDetails.seating.issued", {
          defaultValue: "Issued {{issued}} cards. {{blocked}} students remain blocked by clearance.",
          issued: result?.issuedCount || 0,
          blocked: result?.blocked?.length || 0,
        }),
        result?.blocked?.length ? "error" : "success"
      );
      if (cards.length) await printCards(cards);
    } catch (error: any) {
      showToast(error?.message || t("exams.toast.admitCardFailed", { defaultValue: "Unable to issue or print admit cards." }), "error");
    } finally {
      setSaving(false);
    }
  };

  const revokeCards = async () => {
    if (!selectedIds.length || revokeReason.trim().length < 3) {
      showToast(t("examDetails.seating.revokeRequired", { defaultValue: "Select at least one card and provide a reason." }), "error");
      return;
    }
    const confirmed = await confirmAction({
      title: t("examDetails.seating.confirmRevokeTitle", { defaultValue: "Revoke selected cards?" }),
      text: t("examDetails.seating.confirmRevokeText", { defaultValue: "Revoked cards remain in the audit history and cannot be used for check-in." }),
      confirmText: t("examDetails.seating.revoke", { defaultValue: "Revoke cards" }),
      icon: "warning",
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      const result = (await api.post(`/api/exam-schedules/${scheduleId}/admit-cards/revoke`, {
        allocationIds: selectedIds,
        reason: revokeReason.trim(),
      })) as { skippedCheckedIn?: number } | undefined;
      setSelectedIds([]);
      setRevokeReason("");
      setIssuedCards([]);
      await load();
      if (result?.skippedCheckedIn) {
        showToast(
          t("examDetails.seating.revokedCheckedInKept", {
            defaultValue:
              "{{count}} checked-in card(s) were kept. Revoke them explicitly from the sitting if needed.",
            count: result.skippedCheckedIn,
          }),
          "info"
        );
      } else {
        showToast(t("examDetails.seating.revoked", { defaultValue: "Selected cards revoked." }), "success");
      }
    } catch (error: any) {
      showToast(error?.message || t("examDetails.seating.revokeFailed", { defaultValue: "Unable to revoke cards." }), "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((previous) =>
      previous.includes(id) ? previous.filter((current) => current !== id) : [...previous, id]
    );
  };

  const checkIn = async () => {
    const code = checkInCode.trim();
    if (!code) return;
    setSaving(true);
    setCheckInResult(null);
    try {
      const result = await api.post(
        `/api/exam-admit-cards/${encodeURIComponent(code)}/check-in`,
        {}
      );
      setCheckInResult(
        result?.alreadyCheckedIn
          ? t("examDetails.seating.alreadyCheckedIn", { defaultValue: "This student was already checked in." })
          : t("examDetails.seating.checkInSuccess", { defaultValue: "Student checked in. Financial clearance passed." })
      );
      setCheckInCode("");
      await load();
    } catch (error: any) {
      setCheckInResult(error?.message || t("examDetails.seating.checkInFailed", { defaultValue: "Check-in was blocked. Recheck the card and financial clearance." }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DetailDrawerShell
      open
      title={t("examDetails.seating.title", { defaultValue: "Seating & admit cards" })}
      subtitle={examTitle}
      eyebrow={t("examDetails.seating.eyebrow", { defaultValue: "Offline exam operations" })}
      onClose={onClose}
      layerClass="z-[120]"
      bodyClassName="p-0"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {issuedCards.length > 0 ? (
            <button
              type="button"
              onClick={() => void printCards(issuedCards)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              {t("examDetails.seating.downloadCards", { defaultValue: "Download cards" })}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
          >
            {t("common:close")}
          </button>
        </div>
      }
    >
      <PageToast toast={toast} />
      <div className="space-y-5 p-5 sm:p-7">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-sm font-semibold text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> {t("common:loading")}
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 space-y-3">
            <p className="font-bold">{t("examDetails.seating.unavailableTitle", { defaultValue: "Seating is not available for this sitting" })}</p>
            <p>{loadError}</p>
            <p className="text-xs text-amber-800">{t("examDetails.seating.classRequiredHint", { defaultValue: "Select a class-specific sitting to manage seating and admit cards." })}</p>
          </div>
        ) : (
          <>
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-start gap-3">
                <Ticket className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {t("examDetails.seating.checkInTitle", { defaultValue: "Student check-in" })}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {t("examDetails.seating.checkInHint", { defaultValue: "Scan the QR code or enter its card code. Current Finance clearance is verified before check-in." })}
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={checkInCode}
                      onChange={(event) => setCheckInCode(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void checkIn();
                        }
                      }}
                      maxLength={128}
                      autoComplete="off"
                      placeholder={t("examDetails.seating.cardCode", { defaultValue: "Admit-card code" })}
                      aria-label={t("examDetails.seating.cardCode", { defaultValue: "Admit-card code" })}
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => void checkIn()}
                      disabled={saving || !checkInCode.trim()}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      {t("examDetails.seating.checkIn", { defaultValue: "Check in" })}
                    </button>
                  </div>
                  {checkInResult ? (
                    <p className="mt-2 text-xs font-semibold text-slate-700" role="status">{checkInResult}</p>
                  ) : null}
                </div>
              </div>
            </section>

            {recentCheckIns.length > 0 && (
              <section className="rounded-2xl border border-slate-200 bg-white p-4">
                <h3 className="text-sm font-extrabold text-slate-900">
                  {t("examDetails.seating.recentCheckIns", { defaultValue: "Recent check-ins" })}
                </h3>
                <ul className="mt-2 divide-y divide-slate-100 text-sm">
                  {recentCheckIns.map((seat, index) => (
                    <li
                      key={seat.id || `${seat.studentId}-${index}`}
                      className="flex items-center justify-between gap-2 py-1.5"
                    >
                      <span className="min-w-0 truncate font-medium text-slate-700">
                        {seat.studentName}
                        {seat.seatNumber ? (
                          <span className="ml-2 text-xs text-slate-400">Seat {seat.seatNumber}</span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-xs text-slate-400">
                        {new Date(seat.checkedInAt!).toLocaleTimeString()}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  {t("examDetails.seating.eligible", { defaultValue: "Eligible" })}
                </p>
                <p className="mt-1 text-2xl font-extrabold text-emerald-700">{preview?.eligibleCount ?? 0}</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  {t("examDetails.seating.blocked", { defaultValue: "Clearance blocked" })}
                </p>
                <p className="mt-1 text-2xl font-extrabold text-rose-700">{preview?.ineligibleCount ?? 0}</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  {t("examDetails.seating.newSeats", { defaultValue: "New seats to assign" })}
                </p>
                <p className="mt-1 text-2xl font-extrabold text-indigo-700">{preview?.newSeatCount ?? 0}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-indigo-700" />
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {t("examDetails.seating.clearancePolicy", { defaultValue: "Clearance is evaluated per sitting" })}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    {t("examDetails.seating.clearanceHint", { defaultValue: "Only exam-clearance fees due by this sitting can block admission. Clearance is rechecked at issuance and check-in." })}
                  </p>
                  {preview?.checkedAt ? (
                    <p className="mt-1 text-[11px] font-medium text-slate-500">
                      {t("examDetails.seating.checkedAt", { defaultValue: "Checked {{time}}", time: new Date(preview.checkedAt).toLocaleString() })}
                    </p>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void load()}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl border border-white bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RotateCw className="h-3.5 w-3.5" />
                {t("examDetails.seating.refresh", { defaultValue: "Refresh clearance" })}
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void generateSeats()}
                disabled={saving || !preview?.newSeatCount}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
                {t("examDetails.generateSeats", { defaultValue: "Generate seats" })}
              </button>
              <button
                type="button"
                onClick={() => void issueCards()}
                disabled={saving || !seats.some((seat) => seat.seatNumber && seat.eligible)}
                className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ticket className="h-4 w-4" />}
                {t("examDetails.seating.issueCards", { defaultValue: "Issue & print admit cards" })}
              </button>
              {preview?.unallocatedEligibleCount ? (
                <span className="inline-flex items-center gap-1 self-center text-xs font-semibold text-amber-700">
                  <ShieldAlert className="h-4 w-4" />
                  {t("examDetails.seating.capacityShortfall", {
                    defaultValue: "{{count}} eligible students exceed available venue capacity",
                    count: preview.unallocatedEligibleCount,
                  })}
                </span>
              ) : null}
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-4 py-3">
                <h3 className="text-sm font-extrabold text-slate-900">
                  {t("examDetails.seating.roster", { defaultValue: "Student seating roster" })}
                </h3>
              </div>
              <div className="max-h-[42vh] overflow-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">{t("examDetails.student", { defaultValue: "Student" })}</th>
                      <th className="px-4 py-3">{t("examDetails.seatNumber", { defaultValue: "Seat" })}</th>
                      <th className="px-4 py-3">{t("examDetails.room", { defaultValue: "Venue" })}</th>
                      <th className="px-4 py-3">{t("common:status", { defaultValue: "Status" })}</th>
                      <th className="px-4 py-3">{t("examDetails.seating.clearance", { defaultValue: "Clearance" })}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {seats.map((seat) => (
                      <tr key={seat.studentId} className={seat.eligible === false ? "bg-rose-50/30" : ""}>
                        <td className="px-4 py-3 font-semibold text-slate-800">{seat.studentName}</td>
                        <td className="px-4 py-3 font-mono font-bold text-slate-800">{seat.seatNumber || "—"}</td>
                        <td className="px-4 py-3 text-slate-600">{seat.venueName || "—"}</td>
                        <td className="px-4 py-3">
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700">
                            {seat.checkedInAt
                              ? t("examDetails.seating.checkedIn", { defaultValue: "Checked in" })
                              : seat.status || t("examDetails.seating.unassigned", { defaultValue: "Unassigned" })}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {seat.eligible ? (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                              <CheckCircle2 className="h-4 w-4" />
                              {t("examDetails.seating.cleared", { defaultValue: "Cleared" })}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-rose-700" title={(seat.reasonCodes || []).join(", ")}>
                              {seat.outstanding ? formatCurrency(seat.outstanding) : (seat.reasonCodes || []).join(", ") || t("examDetails.seating.notEligible", { defaultValue: "Not eligible" })}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!seats.length ? (
                      <tr><td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                        {t("examDetails.seating.empty", { defaultValue: "No eligible students or seats are available for this sitting." })}
                      </td></tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>

            {seats.some((seat) => seat.status === "ISSUED" && seat.id) ? (
              <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {t("examDetails.seating.revoke", { defaultValue: "Revoke admit cards" })}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {t("examDetails.seating.revokeHint", { defaultValue: "Select issued cards to invalidate; the action is recorded in the admission audit." })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {seats.filter((seat) => seat.status === "ISSUED" && seat.id).map((seat) => (
                    <label key={seat.id} className="inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(seat.id!)}
                        onChange={() => toggleSelected(seat.id!)}
                        className="h-4 w-4 rounded border-slate-300 text-rose-600"
                      />
                      {seat.studentName}
                    </label>
                  ))}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={revokeReason}
                    onChange={(event) => setRevokeReason(event.target.value)}
                    maxLength={500}
                    placeholder={t("examDetails.seating.revokeReason", { defaultValue: "Reason for revocation" })}
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void revokeCards()}
                    disabled={saving || !selectedIds.length || revokeReason.trim().length < 3}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
                    {t("examDetails.seating.revoke", { defaultValue: "Revoke selected" })}
                  </button>
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </DetailDrawerShell>
  );
}
