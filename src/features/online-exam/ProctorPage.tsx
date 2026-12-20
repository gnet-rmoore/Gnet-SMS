import React, { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { motion } from "motion/react";
import {
  AlertTriangle,
  Clock,
  FileText,
  UserCheck,
  UserX,
  Wifi,
  WifiOff,
  Loader2,
  RefreshCw,
  Eye,
  AlertCircle,
  Upload,
  Flag,
  Bell,
  Timer,
  Ban,
  ShieldAlert,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { onlineExamApi } from "./api";
import { useExamSocket, type ExamSocketEvent } from "./useExamSocket";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { useTranslation } from "react-i18next";
import { api } from "../../services/api";
import { confirmAction, promptAction } from "../../lib/swal";

type ConnectionState = "CONNECTED" | "DISCONNECTED";

type LiveAttempt = {
  id: string;
  studentId: string;
  studentName: string;
  studentEmail?: string;
  startedAt: string;
  endsAt: string;
  violationCount: number;
  warningCount?: number;
  flagNote?: string | null;
  answeredCount: number;
  totalQuestions: number;
  lastSeenAt: string | null;
  secondsSinceSeen: number | null;
  connectionState: ConnectionState;
  elapsedMs: number;
  remainingMs: number;
  status?: string;
  autoSubmitted?: boolean;
  flagged?: boolean;
  integrityFlagged?: boolean;
  integrityNote?: string | null;
  concurrentSessionCount?: number;
  startedIp?: string | null;
  rapidGuessCount?: number;
  rapidGuessFlagged?: boolean;
};

type FeedItem = { id: string; at: number; text: string; tone: "info" | "warn" | "danger" };

type FilterKey = "all" | "atRisk" | "violated" | "unsubmitted";

const MAX_FEED = 40;

export default function OnlineExamProctorPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { examId } = useParams();
  const { school, user } = useAuthStore();
  const { toast, showToast } = usePageToast();

  const [loading, setLoading] = useState(true);
  const [exam, setExam] = useState<{ id: string; title: string; duration: number; endDate: string | null } | null>(null);
  const [attempts, setAttempts] = useState<LiveAttempt[]>([]);
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [pushingToGradebook, setPushingToGradebook] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const pushFeed = (text: string, tone: FeedItem["tone"]) => {
    setFeed((prev) => [{ id: `${Date.now()}-${Math.random()}`, at: Date.now(), text, tone }, ...prev].slice(0, MAX_FEED));
  };

  const handlePushToGradebook = async () => {
    if (!examId) return;
    setPushingToGradebook(true);
    try {
      // The server pages the push so a large cohort cannot hit the gateway
      // timeout; keep following nextCursor.
      let cursor: string | undefined;
      let pushed = 0;
      let skipped = 0;
      let failedCount = 0;
      for (let round = 0; round < 50; round += 1) {
        const result = await onlineExamApi.pushToGradebook(examId, {
          pushAll: true,
          cursor,
        });
        pushed += result?.pushed ?? 0;
        skipped += result?.skipped ?? 0;
        failedCount += result?.failed ?? 0;
        cursor = result?.nextCursor ?? undefined;
        if (!cursor) break;
      }
      showToast(
        t("onlineExams.proctor.pushToGradebookSummary", { pushed, skipped, failed: failedCount }),
        failedCount > 0 ? "error" : skipped > 0 ? "info" : "success"
      );
    } catch (err: any) {
      showToast(t("onlineExams.proctor.pushToGradebookFailed", { error: err?.message }), "error");
    } finally {
      setPushingToGradebook(false);
    }
  };

  const refetchLive = async () => {
    if (!examId) return;
    const data = await onlineExamApi.getLiveAttempts(examId);
    setAttempts(data as LiveAttempt[]);
  };

  useEffect(() => {
    if (!examId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [examData, liveAttempts] = await Promise.all([
          api.get(`/api/exams/${examId}`),
          onlineExamApi.getLiveAttempts(examId),
        ]);
        if (cancelled) return;

        const userRole = user?.role;
        const isAdmin = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"].includes(userRole || "");
        if (!isAdmin && userRole === "TEACHER" && examData.subjectId) {
          const myClassrooms = await api.get(`/api/schools/${school?.id}/classrooms?teacherId=${user.id}`);
          const teachesSubject = Array.isArray(myClassrooms) && myClassrooms.some((c: any) => c.subjectId === examData.subjectId);
          if (!teachesSubject) {
            showToast(t("onlineExams.proctor.accessDenied"), "error");
            setLoading(false);
            return;
          }
        }

        setExam(examData);
        setAttempts(liveAttempts as LiveAttempt[]);
      } catch (err: any) {
        if (cancelled) return;
        showToast(t("onlineExams.proctor.loadFailed", { message: err?.message }), "error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, user?.role, user?.id, school?.id]);

  // --- "Recently closed" panel: reopen requests for auto-submitted attempts ---
  const [closedAttempts, setClosedAttempts] = React.useState<any[]>([]);
  const [resetRequests, setResetRequests] = React.useState<any[]>([]);

  const loadClosed = React.useCallback(async () => {
    if (!examId) return;
    try {
      const [attemptRows, resets] = await Promise.all([
        onlineExamApi.listExamAttempts(examId),
        onlineExamApi.listAttemptResets(examId),
      ]);
      setClosedAttempts(
        (Array.isArray(attemptRows) ? attemptRows : []).filter(
          (a: any) =>
            a.status === "AUTO_SUBMITTED" &&
            String(a.submitReason || "").toUpperCase().startsWith("MAX_VIOLATIONS")
        )
      );
      setResetRequests(Array.isArray(resets) ? resets : []);
    } catch {
      /* the panel is best-effort */
    }
  }, [examId]);

  React.useEffect(() => {
    void loadClosed();
  }, [loadClosed]);

  const requestReset = async (closedAttemptId: string) => {
    const reason = await promptAction({
      title: t("onlineExams.proctor.resetRequestTitle", { defaultValue: "Reopen this attempt?" }),
      input: "text",
      validationMessage: t("onlineExams.proctor.resetReasonRequired", {
        defaultValue: "Give a short reason (at least 10 characters).",
      }),
      confirmText: t("onlineExams.proctor.resetRequestAction", { defaultValue: "Request reopen" }),
    });
    if (reason === null) return;
    if (String(reason).trim().length < 10) {
      showToast(
        t("onlineExams.proctor.resetReasonRequired", {
          defaultValue: "Give a short reason (at least 10 characters).",
        }),
        "error"
      );
      return;
    }
    const penaltyRaw = await promptAction({
      title: t("onlineExams.proctor.resetPenaltyTitle", {
        defaultValue: "Points to deduct (0 = none)",
      }),
      input: "number",
      defaultValue: "0",
    });
    if (penaltyRaw === null) return;
    try {
      await onlineExamApi.requestAttemptReset(closedAttemptId, {
        reason: String(reason),
        penaltyPoints: Math.max(0, Number(penaltyRaw) || 0),
      });
      showToast(
        t("onlineExams.proctor.resetRequested", {
          defaultValue: "Request sent - waiting for a second proctor",
        }),
        "success"
      );
      await loadClosed();
    } catch (err: any) {
      showToast(
        `${t("onlineExams.proctor.resetRequestFailed", {
          defaultValue: "Could not request a reopen",
        })}: ${err?.message || ""}`,
        "error"
      );
    }
  };

  const decideReset = async (requestId: string, approve: boolean) => {
    const ok = await confirmAction({
      title: approve
        ? t("onlineExams.proctor.resetApproveTitle", { defaultValue: "Approve this reopen?" })
        : t("onlineExams.proctor.resetRejectTitle", { defaultValue: "Reject this reopen?" }),
      text: approve
        ? t("onlineExams.proctor.resetApproveText", {
            defaultValue: "The attempt resumes and the penalty is applied to the final score.",
          })
        : t("onlineExams.proctor.resetRejectText", { defaultValue: "The attempt stays closed." }),
      confirmText: approve
        ? t("onlineExams.proctor.resetApprove", { defaultValue: "Approve & reopen" })
        : t("onlineExams.proctor.resetReject", { defaultValue: "Reject" }),
      danger: !approve,
    });
    if (!ok) return;
    try {
      await onlineExamApi.decideAttemptReset(requestId, { approve });
      showToast(
        approve
          ? t("onlineExams.proctor.resetApproved", { defaultValue: "Attempt reopened" })
          : t("onlineExams.proctor.resetRejected", { defaultValue: "Request rejected" }),
        "success"
      );
      await loadClosed();
    } catch (err: any) {
      showToast(
        `${t("onlineExams.proctor.resetDecisionFailed", {
          defaultValue: "Could not save the decision",
        })}: ${err?.message || ""}`,
        "error"
      );
    }
  };

  const cancelReset = async (requestId: string) => {
    const ok = await confirmAction({
      title: t("onlineExams.proctor.resetCancelTitle", {
        defaultValue: "Cancel your reopen request?",
      }),
      text: t("onlineExams.proctor.resetCancelText", {
        defaultValue: "The attempt stays closed. You can request again later.",
      }),
      confirmText: t("onlineExams.proctor.resetCancel", { defaultValue: "Cancel request" }),
      danger: true,
    });
    if (!ok) return;
    try {
      await onlineExamApi.cancelAttemptReset(requestId);
      showToast(
        t("onlineExams.proctor.resetCancelled", { defaultValue: "Request cancelled" }),
        "success"
      );
      await loadClosed();
    } catch (err: any) {
      showToast(
        `${t("onlineExams.proctor.resetCancelFailed", {
          defaultValue: "Could not cancel the request",
        })}: ${err?.message || ""}`,
        "error"
      );
    }
  };

  const applyEvent = (event: ExamSocketEvent) => {
    const p = event.payload || {};
    const attemptId = (p as any).attemptId as string | undefined;
    const update = (patch: Partial<LiveAttempt>) =>
      setAttempts((prev) => prev.map((a) => (a.id === attemptId ? { ...a, ...patch } : a)));

    switch (event.type) {
      case "attempt.started":
        pushFeed(t("onlineExams.proctor.events.started"), "info");
        refetchLive().catch(() => {});
        break;
      case "attempt.answered":
        update({ answeredCount: (p as any).answeredCount });
        pushFeed(t("onlineExams.proctor.events.answered", { count: (p as any).answeredCount }), "info");
        break;
      case "attempt.violation":
        update({ violationCount: (p as any).violationCount });
        pushFeed(t("onlineExams.proctor.events.violation", { count: (p as any).violationCount }), "danger");
        break;
      case "attempt.submitted":
        update({ status: "SUBMITTED", autoSubmitted: (p as any).autoSubmitted });
        pushFeed(t("onlineExams.proctor.events.submitted"), "info");
        break;
      case "attempt.final":
        update({ status: "SUBMITTED" });
        pushFeed(t("onlineExams.proctor.events.final"), "info");
        break;
      case "attempt.disconnected":
        update({ connectionState: "DISCONNECTED" });
        pushFeed(t("onlineExams.proctor.events.disconnected"), "warn");
        break;
      case "attempt.reconnected":
        update({ connectionState: "CONNECTED" });
        pushFeed(t("onlineExams.proctor.events.reconnected"), "info");
        break;
      case "attempt.warning":
        update({ warningCount: (p as any).warningCount });
        pushFeed(t("onlineExams.proctor.events.warning"), "warn");
        break;
      case "attempt.flagged":
        update({ flagged: (p as any).flagged });
        pushFeed(t("onlineExams.proctor.events.flagged"), "warn");
        break;
      case "attempt.extended":
        update({ endsAt: (p as any).endsAt, remainingMs: new Date((p as any).endsAt).getTime() - Date.now() });
        pushFeed(t("onlineExams.proctor.events.extended", { minutes: (p as any).extraMinutes }), "info");
        break;
      case "attempt.force_submitted":
        update({ status: "AUTO_SUBMITTED" });
        pushFeed(t("onlineExams.proctor.events.forceSubmitted"), "danger");
        break;
      default:
        break;
    }
  };

  useExamSocket(
    {
      examId,
      onStatus: (status) => {
        setConnected(status === "connected");
        setReconnecting(status === "reconnecting");
      },
    },
    applyEvent
  );

  // Periodic live refresh keeps clocks/connection state honest between events.
  useEffect(() => {
    if (!examId) return;
    const id = setInterval(() => {
      refetchLive().catch(() => {});
    }, 30000);
    return () => clearInterval(id);
  }, [examId]);

  const handleRefresh = () => {
    refetchLive().catch(() => {});
  };

  const withBusy = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  const handleWarn = async (a: LiveAttempt) => {
    const message = await promptAction({
      title: t("onlineExams.proctor.warnPrompt"),
      defaultValue: t("onlineExams.proctor.warnDefault"),
      confirmText: t("onlineExams.proctor.warnAction", { defaultValue: "Send warning" }),
      validationMessage: t("onlineExams.proctor.warnRequired", {
        defaultValue: "Write a short message for the student.",
      }),
    });
    if (message === null) return;
    await withBusy(a.id, async () => {
      try {
        await onlineExamApi.warnStudent(a.id, message || t("onlineExams.proctor.warnDefault"));
        showToast(t("onlineExams.proctor.warnSuccess"), "success");
      } catch (err: any) {
        showToast(t("onlineExams.proctor.warnFailed", { error: err?.message }), "error");
      }
    });
  };

  const handleFlag = (a: LiveAttempt) => {
    withBusy(a.id, async () => {
      try {
        await onlineExamApi.flagAttempt(a.id, !a.flagged);
        setAttempts((prev) => prev.map((x) => (x.id === a.id ? { ...x, flagged: !a.flagged } : x)));
      } catch (err: any) {
        showToast(t("onlineExams.proctor.flagFailed", { error: err?.message }), "error");
      }
    });
  };

  const handleForceSubmit = async (a: LiveAttempt) => {
    const ok = await confirmAction({
      title: t("onlineExams.proctor.forceSubmitConfirm"),
      text: t("onlineExams.proctor.forceSubmitText", {
        defaultValue: "The student's answers are submitted now and cannot be edited.",
      }),
      confirmText: t("onlineExams.proctor.forceSubmit", { defaultValue: "Force submit" }),
      danger: true,
    });
    if (!ok) return;
    await withBusy(a.id, async () => {
      try {
        await onlineExamApi.forceSubmitAttempt(a.id);
        setAttempts((prev) => prev.map((x) => (x.id === a.id ? { ...x, status: "AUTO_SUBMITTED" } : x)));
        showToast(t("onlineExams.proctor.forceSubmitSuccess"), "success");
      } catch (err: any) {
        showToast(t("onlineExams.proctor.forceSubmitFailed", { error: err?.message }), "error");
      }
    });
  };

  const handleExtend = async (a: LiveAttempt) => {
    const raw = await promptAction({
      title: t("onlineExams.proctor.extendPrompt"),
      input: "number",
      defaultValue: "10",
      validationMessage: t("onlineExams.proctor.extendInvalid", {
        defaultValue: "Enter a number of minutes between 1 and 180.",
      }),
    });
    if (raw === null) return;
    const minutes = Math.trunc(Number(raw));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 180) {
      showToast(
        t("onlineExams.proctor.extendInvalid", {
          defaultValue: "Enter a number of minutes between 1 and 180.",
        }),
        "error"
      );
      return;
    }
    await withBusy(a.id, async () => {
      try {
        const res = await onlineExamApi.extendAttemptTime(a.id, minutes);
        const endsAt = res?.endsAt ?? a.endsAt;
        setAttempts((prev) => prev.map((x) => (x.id === a.id ? { ...x, endsAt, remainingMs: new Date(endsAt).getTime() - Date.now() } : x)));
        showToast(t("onlineExams.proctor.extendSuccess", { minutes }), "success");
      } catch (err: any) {
        showToast(t("onlineExams.proctor.extendFailed", { error: err?.message }), "error");
      }
    });
  };

  const getTimeRemaining = (endsAt: string) => {
    const diff = new Date(endsAt).getTime() - Date.now();
    if (diff <= 0) return { text: t("onlineExams.proctor.expired"), expired: true };
    const mins = Math.floor(diff / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    return { text: `${mins}:${secs.toString().padStart(2, "0")}`, expired: false };
  };

  const isDone = (a: LiveAttempt) => !!a.status && a.status !== "IN_PROGRESS";

  const filtered = useMemo(() => {
    return attempts.filter((a) => {
      if (filter === "atRisk") return !isDone(a) && (a.connectionState === "DISCONNECTED" || a.violationCount > 0);
      if (filter === "violated") return a.violationCount > 0 || a.flagged;
      if (filter === "unsubmitted") return !isDone(a);
      return true;
    });
  }, [attempts, filter]);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-8 py-16 flex items-center justify-center text-slate-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin" /> {t("onlineExams.loadingOnline")}
      </div>
    );
  }

  if (!exam) {
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-8 py-16 text-center">
        <AlertCircle className="w-12 h-12 mx-auto text-slate-400 mb-4" />
        <p className="text-slate-500">{t("onlineExams.proctor.notFound")}</p>
      </div>
    );
  }

  const filterTabs: { key: FilterKey; label: string }[] = [
    { key: "all", label: t("onlineExams.proctor.filters.all") },
    { key: "atRisk", label: t("onlineExams.proctor.filters.atRisk") },
    { key: "violated", label: t("onlineExams.proctor.filters.violated") },
    { key: "unsubmitted", label: t("onlineExams.proctor.filters.unsubmitted") },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-8 w-full min-w-0 px-6 sm:px-8">
      <PageToast toast={toast} />
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div>
          <Link
            to={`/${school?.slug}/exams/${examId}`}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-indigo-600 mb-2"
          >
            <span>←</span> {t("onlineExams.backToExam")}
          </Link>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-dashboard">
            {t("onlineExams.proctor.title")}
          </h1>
          <p className="text-slate-500 font-medium">{exam.title}</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold ${
            connected ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
          }`}>
            {connected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {connected ? t("onlineExams.proctor.live") : reconnecting ? t("onlineExams.proctor.reconnecting") : t("onlineExams.proctor.disconnected")}
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-4 h-4" /> {t("onlineExams.proctor.refresh")}
          </button>
          <button
            type="button"
            onClick={handlePushToGradebook}
            disabled={pushingToGradebook}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 font-bold"
          >
            {pushingToGradebook ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {t("onlineExams.proctor.pushToGradebook")}
          </button>
        </div>
      </motion.div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                  filter === tab.key
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="rounded-[32px] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 text-left font-bold text-slate-600 uppercase tracking-wider">{t("onlineExams.proctor.student")}</th>
                    <th className="px-4 py-3 text-left font-bold text-slate-600 uppercase tracking-wider">{t("onlineExams.proctor.timeLeft")}</th>
                    <th className="px-4 py-3 text-left font-bold text-slate-600 uppercase tracking-wider">{t("onlineExams.proctor.progress")}</th>
                    <th className="px-4 py-3 text-left font-bold text-slate-600 uppercase tracking-wider">{t("onlineExams.proctor.violations")}</th>
                    <th className="px-4 py-3 text-left font-bold text-slate-600 uppercase tracking-wider">{t("onlineExams.proctor.status")}</th>
                    <th className="px-4 py-3 text-left font-bold text-slate-600 uppercase tracking-wider">{t("onlineExams.proctor.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                        {t("onlineExams.proctor.noActiveAttempts")}
                      </td>
                    </tr>
                  )}
                  {filtered.map((a) => {
                    const { text: timeLeft, expired } = getTimeRemaining(a.endsAt);
                    const done = isDone(a);
                    const isAutoSubmitted = a.autoSubmitted || a.status === "AUTO_SUBMITTED";
                    const pct = a.totalQuestions > 0 ? Math.min(100, (a.answeredCount / a.totalQuestions) * 100) : 0;
                    const busy = busyId === a.id;
                    return (
                      <tr key={a.id} className={done ? "bg-emerald-50" : expired ? "bg-red-50" : ""}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900 flex items-center gap-2">
                            {a.studentName}
                            {a.flagged && <Flag className="w-3 h-3 text-amber-500" />}
                            {a.integrityFlagged && (
                              <span
                                title={a.integrityNote || undefined}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700"
                              >
                                <ShieldAlert className="w-3 h-3" />
                                {t("onlineExams.proctor.integrityFlag", { defaultValue: "Integrity" })}
                                {a.concurrentSessionCount ? ` · ${a.concurrentSessionCount}` : ""}
                              </span>
                            )}
                            {a.rapidGuessFlagged && (
                              <span
                                title={t("onlineExams.proctor.rapidGuessHint", {
                                  defaultValue: "Several answers were changed very quickly. Review, do not punish automatically.",
                                })}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800"
                              >
                                <Flag className="w-3 h-3" />
                                {t("onlineExams.proctor.rapidGuess", { defaultValue: "Rapid" })}
                                {a.rapidGuessCount ? ` · ${a.rapidGuessCount}` : ""}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">{a.studentEmail || a.studentId}</div>
                          {a.integrityNote && (
                            <div className="text-xs text-rose-600 mt-0.5">{a.integrityNote}</div>
                          )}
                          <div className="text-xs text-slate-400 mt-0.5 inline-flex items-center gap-1">
                            {a.connectionState === "CONNECTED" ? (
                              <><Wifi className="w-3 h-3 text-emerald-500" /> {t("onlineExams.proctor.connected")}</>
                            ) : (
                              <><WifiOff className="w-3 h-3 text-red-500" /> {t("onlineExams.proctor.offline")}
                                {a.secondsSinceSeen != null ? ` · ${t("onlineExams.proctor.lastSeen")} ${t("onlineExams.proctor.secondsAgo", { count: a.secondsSinceSeen })}` : ""}
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-mono ${expired ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-700"}`}>
                            <Clock className="w-3 h-3" /> {timeLeft}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="w-28 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div className="h-full bg-indigo-600 transition-all duration-300" style={{ width: `${pct}%` }} />
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            {a.answeredCount}{a.totalQuestions ? ` / ${a.totalQuestions}` : ""} {t("onlineExams.proctor.answered")}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold ${a.violationCount > 0 ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-700"}`}>
                              <AlertTriangle className="w-3 h-3" /> {a.violationCount}
                            </span>
                            {a.warningCount ? (
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700">
                                <Bell className="w-3 h-3" /> {a.warningCount}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {done ? (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                              <UserCheck className="w-3 h-3" /> {isAutoSubmitted ? t("onlineExams.proctor.autoSubmitted") : t("onlineExams.proctor.submitted")}
                            </span>
                          ) : expired ? (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold bg-red-100 text-red-700">
                              <UserX className="w-3 h-3" /> {t("onlineExams.proctor.expired")}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold bg-indigo-100 text-indigo-700">
                              <Wifi className="w-3 h-3" /> {t("onlineExams.proctor.inProgress")}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {!done && (
                              <>
                                <button
                                  type="button"
                                  title={t("onlineExams.proctor.warn")}
                                  disabled={busy}
                                  onClick={() => void handleWarn(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <Bell className="w-3 h-3" /> {t("onlineExams.proctor.warn")}
                                </button>
                                <button
                                  type="button"
                                  title={t("onlineExams.proctor.extend")}
                                  disabled={busy}
                                  onClick={() => void handleExtend(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <Timer className="w-3 h-3" /> {t("onlineExams.proctor.extend")}
                                </button>
                                <button
                                  type="button"
                                  title={t("onlineExams.proctor.forceSubmit")}
                                  disabled={busy}
                                  onClick={() => void handleForceSubmit(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                                >
                                  <Ban className="w-3 h-3" /> {t("onlineExams.proctor.forceSubmit")}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              title={a.flagged ? t("onlineExams.proctor.unflag") : t("onlineExams.proctor.flag")}
                              disabled={busy}
                              onClick={() => handleFlag(a)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium disabled:opacity-50 ${
                                a.flagged ? "border-amber-300 bg-amber-50 text-amber-700" : "border-slate-200 text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <Flag className="w-3 h-3" />
                            </button>
                            <Link
                              to={`/${school?.slug}/online-exams/${examId}/proctor/${a.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Eye className="w-3 h-3" /> {t("onlineExams.proctor.view")}
                            </Link>
                            <Link
                              to={`/${school?.slug}/online-exams/${examId}/proctor/${a.id}/script`}
                              title={t("onlineExams.proctor.answerScript")}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <FileText className="w-3 h-3" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="lg:col-span-3 rounded-[32px] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-bold text-slate-600 uppercase tracking-wider text-xs flex items-center justify-between gap-2">
            <span>
              {t("onlineExams.proctor.recentlyClosed", {
                defaultValue: "Recently closed · reopen requests",
              })}
            </span>
            <button
              type="button"
              onClick={() => void loadClosed()}
              className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 normal-case tracking-normal"
            >
              {t("common:refresh", { defaultValue: "Refresh" })}
            </button>
          </div>
          <div className="divide-y divide-slate-100 max-h-[320px] overflow-y-auto">
            {resetRequests
              .filter((r: any) => r.status === "PENDING")
              .map((r: any) => (
                <div
                  key={r.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm bg-indigo-50/40"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-800">
                      {t("onlineExams.proctor.resetPending", { defaultValue: "Reopen requested" })} ·{" "}
                      {r.penaltyPoints}{" "}
                      {t("onlineExams.proctor.points", { defaultValue: "point(s)" })}
                    </p>
                    <p className="text-xs text-slate-500 truncate">{r.reason}</p>
                  </div>
                  <div className="flex gap-1.5">
                    {r.requestedBy === user?.id ? (
                      <button
                        type="button"
                        onClick={() => void cancelReset(r.id)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        {t("onlineExams.proctor.resetCancel", { defaultValue: "Cancel request" })}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void decideReset(r.id, true)}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                        >
                          {t("onlineExams.proctor.resetApprove", {
                            defaultValue: "Approve & reopen",
                          })}
                        </button>
                        <button
                          type="button"
                          onClick={() => void decideReset(r.id, false)}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          {t("onlineExams.proctor.resetReject", { defaultValue: "Reject" })}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            {closedAttempts.map((a: any) => {
              const hasPending = resetRequests.some(
                (r: any) => r.attemptId === a.id && r.status === "PENDING"
              );
              return (
                <div
                  key={a.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-800">{a.studentId}</p>
                    <p className="text-xs text-slate-500">
                      {a.submitReason} · {a.violationCount}{" "}
                      {t("onlineExams.proctor.violations", { defaultValue: "violations" })}
                    </p>
                  </div>
                  {!hasPending && (
                    <button
                      type="button"
                      onClick={() => void requestReset(a.id)}
                      className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
                    >
                      {t("onlineExams.proctor.resetRequestAction", {
                        defaultValue: "Request reopen",
                      })}
                    </button>
                  )}
                </div>
              );
            })}
            {closedAttempts.length === 0 &&
              !resetRequests.some((r: any) => r.status === "PENDING") && (
                <div className="px-4 py-8 text-center text-sm text-slate-400">
                  {t("onlineExams.proctor.noClosed", {
                    defaultValue: "Nothing closed or pending.",
                  })}
                </div>
              )}
          </div>
        </div>

        <div className="lg:col-span-1">
          <div className="rounded-[32px] border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-bold text-slate-600 uppercase tracking-wider text-xs">
              {t("onlineExams.proctor.liveFeed")}
            </div>
            <div className="max-h-[600px] overflow-y-auto divide-y divide-slate-100">
              {feed.length === 0 && (
                <div className="px-4 py-8 text-center text-sm text-slate-400">{t("onlineExams.proctor.noEvents")}</div>
              )}
              {feed.map((item) => (
                <div key={item.id} className="px-4 py-2.5 text-sm flex items-start gap-2">
                  <span
                    className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                      item.tone === "danger" ? "bg-red-500" : item.tone === "warn" ? "bg-amber-500" : "bg-slate-300"
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-slate-700">{item.text}</div>
                    <div className="text-xs text-slate-400">{new Date(item.at).toLocaleTimeString()}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
