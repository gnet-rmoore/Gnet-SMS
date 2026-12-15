import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatDate, formatRelative } from "../../../i18n/format";
import { STALE_TIME } from "../../../lib/queryClient";
import { gradeReviewApi } from "../api";
import type {
  GradeChangeRequest,
  GradeChangeRequestDetail,
  GradeChangeRequestsResponse,
} from "../types";

type Props = {
  schoolId: string;
  requireSecondGradeConfirm: boolean;
  focusRequestId?: string | null;
  showToast: (message: string, type?: "success" | "error") => void;
};

const STATUS_STYLES: Record<string, string> = {
  PENDING_SECOND: "border-amber-200 bg-amber-50 text-amber-700",
  APPLIED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  CANCELLED: "border-slate-200 bg-slate-100 text-slate-600",
  REJECTED_BY_SECOND: "border-rose-200 bg-rose-50 text-rose-700",
  STALE: "border-orange-200 bg-orange-50 text-orange-700",
  EXPIRED: "border-slate-200 bg-slate-100 text-slate-500",
};

function RequestStatusChip({ status }: { status: string }) {
  const key = String(status || "").toUpperCase();
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
        STATUS_STYLES[key] || STATUS_STYLES.PENDING_SECOND
      }`}
    >
      {key.replace(/_/g, " ")}
    </span>
  );
}

function RequestCard({
  request,
  focusRequestId,
  showToast,
  onChanged,
}: {
  request: GradeChangeRequest;
  focusRequestId?: string | null;
  showToast: Props["showToast"];
  onChanged: () => void;
}) {
  const { t } = useTranslation("pages");
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = React.useState(request.id === focusRequestId);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<"confirm" | "decline" | "cancel" | null>(null);

  const detailQuery = useQuery({
    queryKey: ["grade-change-request", request.id],
    queryFn: () =>
      gradeReviewApi.fetchChangeRequest(request.id) as Promise<GradeChangeRequestDetail>,
    enabled: expanded,
    staleTime: STALE_TIME.reviewQueue,
  });
  const detail = detailQuery.data;

  const act = async (action: "confirm" | "decline" | "cancel") => {
    setBusy(action);
    try {
      if (action === "confirm") await gradeReviewApi.confirmChangeRequest(request.id, note.trim() || undefined);
      else if (action === "decline") await gradeReviewApi.declineChangeRequest(request.id, note.trim() || undefined);
      else await gradeReviewApi.cancelChangeRequest(request.id);
      showToast(
        action === "confirm"
          ? t("gradeReview.approvals.confirmed", {
              defaultValue: "Applied - the teacher has been notified.",
            })
          : action === "decline"
            ? t("gradeReview.approvals.declined", { defaultValue: "Request declined." })
            : t("gradeReview.approvals.cancelled", { defaultValue: "Request cancelled." }),
        "success"
      );
      setNote("");
      await queryClient.invalidateQueries({ queryKey: ["grade-change-request"] });
      onChanged();
    } catch (err: any) {
      showToast(err?.message || "Failed to update the request", "error");
    } finally {
      setBusy(null);
    }
  };

  const pending = request.status === "PENDING_SECOND";
  const grouped = React.useMemo(() => {
    const map = new Map<string, NonNullable<GradeChangeRequestDetail["items"]>>();
    for (const item of detail?.items || []) {
      const key = [
        item.current?.teacher?.name ||
          t("gradeReview.approvals.unknownTeacher", { defaultValue: "Teacher" }),
        item.current?.subject.name ||
          t("gradeReview.approvals.unknownSubject", { defaultValue: "Subject" }),
      ].join(" · ");
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    }
    return [...map.entries()];
  }, [detail?.items, t]);

  return (
    <article
      className={`rounded-2xl border bg-white ${
        request.id === focusRequestId ? "border-indigo-300 ring-2 ring-indigo-100" : "border-slate-200"
      }`}
    >
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-extrabold text-indigo-700">
              {(request.requester?.name || "S").slice(0, 1).toUpperCase()}
            </span>
            <p className="text-sm font-extrabold text-slate-800">
              {request.requester?.name || "Staff"}
            </p>
            {request.requester?.role ? (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {request.requester.role.replace(/_/g, " ")}
              </span>
            ) : null}
            <RequestStatusChip status={request.status} />
          </div>
          <blockquote className="mt-2 border-l-2 border-slate-200 pl-3 text-sm italic text-slate-600">
            “{request.reason}”
          </blockquote>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-slate-400">
            <span>
              {t("gradeReview.approvals.recordCount", {
                defaultValue: "{{count}} record(s)",
                count: request.itemCount ?? request.items?.length ?? 0,
              })}
            </span>
            <span>·</span>
            <span>{formatDate(request.createdAt)}</span>
            {pending ? (
              <>
                <span>·</span>
                <span>
                  {t("gradeReview.approvals.expires", {
                    defaultValue: "expires {{when}}",
                    when: formatRelative(request.expiresAt),
                  })}
                </span>
              </>
            ) : null}
            <span>·</span>
            <span className="uppercase">
              {request.action === "RETURN"
                ? t("gradeReview.approvals.actionReturn", { defaultValue: "Return" })
                : t("gradeReview.approvals.actionReject", { defaultValue: "Un-approve" })}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expanded
              ? t("gradeReview.approvals.hide", { defaultValue: "Hide" })
              : t("gradeReview.approvals.details", { defaultValue: "Details" })}
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="space-y-4 border-t border-slate-100 bg-slate-50/50 p-4">
          {detailQuery.isLoading ? (
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("gradeReview.approvals.loading", { defaultValue: "Loading records…" })}
            </div>
          ) : detailQuery.isError ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-rose-600">
              <AlertCircle className="h-4 w-4" />
              {(detailQuery.error as Error)?.message || "Failed to load the request"}
            </p>
          ) : detail ? (
            <>
              {detail.changedCount > 0 ? (
                <p className="flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  {t("gradeReview.approvals.changed", {
                    defaultValue:
                      "{{count}} record(s) changed since this request was made - confirming will mark it stale.",
                    count: detail.changedCount,
                  })}
                </p>
              ) : null}

              <div className="space-y-3">
                {grouped.map(([subject, items]) => (
                  <div key={subject} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <p className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
                      {subject}
                    </p>
                    <ul className="divide-y divide-slate-100">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <span className="font-semibold text-slate-700">
                            {item.current?.student.name || "Student"}
                            {item.current?.schoolYear?.label ? (
                              <span className="ml-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                                {item.current.schoolYear.label}
                              </span>
                            ) : null}
                          </span>
                          <span className="flex items-center gap-2 font-mono text-slate-500">
                            <span>
                              {item.fromStatus} · {item.fromScore ?? "—"}
                            </span>
                            <span className="text-slate-300">→</span>
                            <span className={item.changed ? "font-bold text-orange-600" : "font-bold text-slate-700"}>
                              {item.current ? `${item.current.status} · ${item.current.score ?? "—"}` : "deleted"}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              {pending ? (
                <div className="space-y-3">
                  {detail.isRequester ? (
                    <p className="rounded-xl bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700">
                      {t("gradeReview.approvals.selfConfirm", {
                        defaultValue: "Another staff member must confirm this.",
                      })}
                    </p>
                  ) : detail.confirmError ? (
                    <p className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
                      {detail.confirmError.message}
                    </p>
                  ) : null}
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={1000}
                    placeholder={t("gradeReview.approvals.notePlaceholder", {
                      defaultValue: "Optional note for the audit trail…",
                    })}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!detail.canConfirm || busy !== null}
                      onClick={() => void act("confirm")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {busy === "confirm" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      {t("gradeReview.approvals.confirm", { defaultValue: "Confirm" })}
                    </button>
                    <button
                      type="button"
                      disabled={!detail.canDecline || busy !== null}
                      onClick={() => void act("decline")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {busy === "decline" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <X className="h-3.5 w-3.5" />
                      )}
                      {t("gradeReview.approvals.decline", { defaultValue: "Decline" })}
                    </button>
                    {detail.canCancel ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act("cancel")}
                        className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {t("gradeReview.approvals.cancel", { defaultValue: "Cancel request" })}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : request.confirmer ? (
                <p className="text-xs font-semibold text-slate-500">
                  {t("gradeReview.approvals.decidedBy", {
                    defaultValue: "Decided by {{name}} · {{when}}",
                    name: request.confirmer.name,
                    when: request.confirmedAt ? formatDate(request.confirmedAt) : "",
                  })}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function ApprovalsTab({
  schoolId,
  requireSecondGradeConfirm,
  focusRequestId,
  showToast,
}: Props) {
  const { t } = useTranslation("pages");
  const queryClient = useQueryClient();
  const [view, setView] = React.useState<"awaiting" | "history">("awaiting");
  const [listPage, setListPage] = React.useState(1);

  const listQuery = useQuery({
    queryKey: ["grade-change-requests", schoolId, view, listPage],
    queryFn: () =>
      gradeReviewApi.fetchChangeRequests(schoolId, {
        view,
        page: listPage,
        limit: 20,
      }) as Promise<GradeChangeRequestsResponse>,
    staleTime: STALE_TIME.reviewQueue,
  });

  const list = listQuery.data;
  const requests = list?.requests ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(["awaiting", "history"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setView(key);
                setListPage(1);
              }}
              className={`rounded-lg px-4 py-1.5 text-xs font-bold ${
                view === key ? "bg-indigo-600 text-white" : "text-slate-500 hover:text-slate-700"
              }`}
            >
              {key === "awaiting"
                ? t("gradeReview.approvals.awaiting", { defaultValue: "Awaiting confirmation" })
                : t("gradeReview.approvals.historyTab", { defaultValue: "History" })}
            </button>
          ))}
        </div>
        {list?.pendingCount ? (
          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700">
            {t("gradeReview.approvals.pendingCount", {
              defaultValue: "{{count}} awaiting a second staff",
              count: list.pendingCount,
            })}
          </span>
        ) : null}
      </div>

      {!requireSecondGradeConfirm ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4">
          <p className="flex items-start gap-2 text-sm font-semibold text-slate-600">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            {t("gradeReview.approvals.disabled", {
              defaultValue:
                "Second confirmation is disabled in Settings: returns apply immediately. Pending requests created earlier still need a decision.",
            })}
          </p>
        </div>
      ) : null}

      {listQuery.isError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
          {(listQuery.error as Error)?.message || "Failed to load requests"}
        </div>
      ) : listQuery.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="h-28 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
          <p className="text-sm font-semibold text-slate-500">
            {view === "awaiting"
              ? t("gradeReview.approvals.emptyAwaiting", {
                  defaultValue: "No return requests are waiting for a second staff member.",
                })
              : t("gradeReview.approvals.emptyHistory", {
                  defaultValue: "No decided requests yet.",
                })}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              focusRequestId={focusRequestId}
              showToast={showToast}
              onChanged={() => {
                void listQuery.refetch();
                void queryClient.invalidateQueries({ queryKey: ["grade-records"] });
              }}
            />
          ))}
        </div>
      )}

      {(list?.total ?? 0) > 20 ? (
        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-bold text-slate-500">
          <button
            type="button"
            disabled={listPage <= 1}
            onClick={() => setListPage((page) => Math.max(1, page - 1))}
            className="rounded-lg px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40"
          >
            {t("gradeReview.approvals.previous", { defaultValue: "Previous" })}
          </button>
          <span>
            {listPage} / {Math.max(1, Math.ceil((list?.total ?? 0) / 20))}
          </span>
          <button
            type="button"
            disabled={listPage * 20 >= (list?.total ?? 0)}
            onClick={() => setListPage((page) => page + 1)}
            className="rounded-lg px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40"
          >
            {t("gradeReview.approvals.next", { defaultValue: "Next" })}
          </button>
        </div>
      ) : null}
    </div>
  );
}
