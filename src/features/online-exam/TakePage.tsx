import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Send, Loader2, RotateCcw, Play, School, Pencil, ShieldCheck, Maximize, AlertTriangle, Flag, Check, CircleCheck, Clock3, Award, ChevronDown, ListChecks, ScrollText, BookOpen, Users } from "lucide-react";
import { onlineExamApi, questionBankApi, type KioskConfig, type ProctorLevel } from "./api";
import { api } from "../../services/api";
import { retakeReasonLabel } from "./retakeReason";
import { dedupeQuestions, orderPreviewQuestions, previewShuffleSeed } from "./previewQuestionOrder";
import { formatPaperTitle } from "../exam-paper/paperTitle";
import {
  ExamRulesBlock,
  IntroFacts,
  QuestionProgress,
  QuestionNavigator,
  QuestionNavigatorSheet,
  SubmitSummarySheet,
  ForwardNavButton,
  SaveIndicator,
  SystemCheck,
  TimeProgress,
  TimerPill,
  ViolationShield,
  WordCountBadge,
  firstUnansweredIndex,
  isQuestionAnswered,
  type KioskAnswerMap,
  type SaveState,
} from "./KioskUI";
import { SketchPad } from "./SketchPad";
import { RichContent } from "./RichContent";
import { ExamChoiceList } from "./ExamChoiceList";
import { RichTextContent } from "../../components/RichTextContent";
import { SchoolLogo } from "../report-cards/components/pages/BifoldChrome";
import { alertError, confirmAction } from "../../lib/swal";
import { useAuthStore } from "../../store/authStore";
import { useTranslation } from "react-i18next";
import {
  requestExamTabStream,
  isExamStreamFailure,
  stopMediaStream,
  attachStreamToVideo,
  examTabShareSupported,
  isStreamLive,
} from "./screenShare";

type AnswerMap = KioskAnswerMap;

/**
 * Attempt session binding (EP-09). The server rotates the session on
 * start/resume; the kiosk keeps it per attempt and sends it on writes so a
 * second device is detected instead of silently sharing the attempt.
 */
const attemptSessionKey = (attemptId: string) => `exam-attempt-session:${attemptId}`;
const readAttemptSession = (attemptId: string | null): string | null => {
  if (!attemptId) return null;
  try {
    return sessionStorage.getItem(attemptSessionKey(attemptId));
  } catch {
    return null;
  }
};
const storeAttemptSession = (attemptId: string, sessionId?: string | null) => {
  if (!attemptId || !sessionId) return;
  try {
    sessionStorage.setItem(attemptSessionKey(attemptId), sessionId);
  } catch {
    /* storage can be disabled in private mode; the server stays authoritative */
  }
};

const DEFAULT_KIOSK: KioskConfig = {
  requireFullscreen: true,
  requireScreenShare: false,
  maxViolations: 3,
  warnAt: 1,
  blockedEvents: ["EXIT_FULLSCREEN", "TAB_BLUR", "VISIBILITY_HIDDEN", "COPY_ATTEMPT"],
  allowReconnect: true,
};

type IntroFactsState = {
  duration: number | null;
  count: number;
  points: number;
  start: string | null;
  end: string | null;
};

const EMPTY_INTRO_FACTS: IntroFactsState = {
  duration: null,
  count: 0,
  points: 0,
  start: null,
  end: null,
};

function sumPoints(list: any[]) {
  return list.reduce((acc, q) => acc + (Number(q?.points) || 0), 0);
}

export default function TakeOnlineExamPage() {
  const { t } = useTranslation(["pages", "common"]);
  const { examId, attemptId: routeAttemptId } = useParams();
  const navigate = useNavigate();
  const { school, user } = useAuthStore();
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [attemptId, setAttemptId] = React.useState<string | null>(routeAttemptId || null);
  const [examTitle, setExamTitle] = React.useState("");
  const [instructions, setInstructions] = React.useState<string | null>(null);
  const [questions, setQuestions] = React.useState<any[]>([]);
  const [answers, setAnswers] = React.useState<AnswerMap>({});
  const [currentIndex, setCurrentIndex] = React.useState(0);
  const [maxReachedIndex, setMaxReachedIndex] = React.useState(0);
  const [endsAtMs, setEndsAtMs] = React.useState<number>(0);
  const [clockOffset, setClockOffset] = React.useState(0);
  const [remainingMs, setRemainingMs] = React.useState(0);
  const [violationCount, setViolationCount] = React.useState(0);
  const [maxViolations, setMaxViolations] = React.useState(3);
  const [started, setStarted] = React.useState(false);
  const [consentChecked, setConsentChecked] = React.useState(false);
  const [screenShareConsented, setScreenShareConsented] = React.useState(false);
  const [kioskConfig, setKioskConfig] = React.useState<KioskConfig>(DEFAULT_KIOSK);
  const [warning, setWarning] = React.useState<string | null>(null);
  const [warnLevel, setWarnLevel] = React.useState<"info" | "danger">("info");
  const [retakeEligibility, setRetakeEligibility] = React.useState<{ eligible: boolean; reason: string; nextAttemptNumber?: number; isFirstAttempt?: boolean } | null>(null);
  const [proctorLevel, setProctorLevel] = React.useState<ProctorLevel>("MONITOR");
  const [screenCaptureEnabled, setScreenCaptureEnabled] = React.useState(false);
  const [frameIntervalMs, setFrameIntervalMs] = React.useState(15000);
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = React.useState<number | null>(null);
  const [offline, setOffline] = React.useState(false);
  const [reviewOpen, setReviewOpen] = React.useState(false);
  const [sketchOpen, setSketchOpen] = React.useState(false);
  /** Mobile question-palette sheet. */
  const [navOpen, setNavOpen] = React.useState(false);
  /** Locally flagged questions for review before submit (not persisted). */
  const [flagged, setFlagged] = React.useState<Record<string, boolean>>({});
  /** Stable anchor used to scroll the active question below the sticky header. */
  const questionAnchorRef = React.useRef<HTMLDivElement | null>(null);
  /** Answers edited but not yet accepted by the server (U-07). */
  const [unsavedCount, setUnsavedCount] = React.useState(0);
  const [totalMs, setTotalMs] = React.useState(0);
  const [introFacts, setIntroFacts] = React.useState<IntroFactsState>(EMPTY_INTRO_FACTS);
  /** Subject/class display names resolved for the consent header. */
  const [scopeNames, setScopeNames] = React.useState<{ subjectName: string | null; className: string | null }>({
    subjectName: null,
    className: null,
  });
  const heartbeatFailsRef = React.useRef(0);
  const reportingRef = React.useRef(false);
  const endingRef = React.useRef(false);
  const hydratedRef = React.useRef(false);
  const answersRef = React.useRef(answers);
  answersRef.current = answers;
  const screenStreamRef = React.useRef<MediaStream | null>(null);
  const captureVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const [screenSharing, setScreenSharing] = React.useState(false);
  const screenShareSupported = examTabShareSupported();

  const stopScreenShare = React.useCallback(() => {
    stopMediaStream(screenStreamRef.current);
    screenStreamRef.current = null;
    if (captureVideoRef.current) {
      try { captureVideoRef.current.srcObject = null; } catch {}
      captureVideoRef.current = null;
    }
    setScreenSharing(false);
  }, []);

  React.useEffect(() => () => stopScreenShare(), [stopScreenShare]);

  const capturesScreen = proctorLevel === "SCREEN_VIEW";
  const needsScreenConsent = kioskConfig.requireScreenShare || capturesScreen;

  const goResults = React.useCallback(
    (id: string) => {
      navigate(`/${school?.slug}/online-exams/${examId}/results/${id}`, { replace: true });
    },
    [navigate, school?.slug, examId]
  );

  const enterFullscreen = React.useCallback(async () => {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      /* browser may block; still allow exam with violations */
    }
  }, []);

  const reportViolation = React.useCallback(
    async (type: string, detail?: string) => {
      if (!attemptId || reportingRef.current) return;
      reportingRef.current = true;
      try {
        const res = await onlineExamApi.reportViolation(
          attemptId,
          type,
          detail,
          readAttemptSession(attemptId)
        );
        setViolationCount(res.attempt?.violationCount ?? 0);
        if (res.attempt?.maxViolations != null) setMaxViolations(res.attempt.maxViolations);
        if (res.attempt?.autoSubmitted) {
          endingRef.current = true;
          setWarnLevel("danger");
          setWarning(t("onlineExams.take.maxViolationsReached"));
          stopScreenShare();
          try { if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined); } catch {}
          goResults(attemptId);
          return;
        }
        setWarnLevel(res.attempt?.warn ? "danger" : "info");
        setWarning(
          t("onlineExams.take.violationWarning", {
            count: res.attempt?.countedViolations ?? res.attempt?.violationCount,
            max: res.attempt?.maxViolations || maxViolations,
          })
        );
        if (kioskConfig.requireFullscreen) {
          await enterFullscreen();
        }
      } catch {
        /* ignore transient */
      } finally {
        reportingRef.current = false;
      }
    },
    [attemptId, enterFullscreen, goResults, maxViolations, t, kioskConfig.requireFullscreen, stopScreenShare]
  );

  const dirtyRef = React.useRef<Set<string>>(new Set());
  /** 429 backoff: dirty answers stay queued until Retry-After elapses (N-05). */
  const retryAfterRef = React.useRef(0);
  const flushAnswers = React.useCallback(async (): Promise<{ ok: boolean }> => {
    if (!attemptId) return { ok: true };
    if (Date.now() < retryAfterRef.current) return { ok: false };
    const useDeltas = (import.meta.env.VITE_EXAM_SEND_DELTAS_ENABLED as string | undefined) !== "false";
    let payload: any[] = [];
    // Snapshot the dirty ids: only these may be cleared after a successful save.
    // Answers marked dirty while the request is in flight stay queued.
    const sentIds = useDeltas ? Array.from(dirtyRef.current) : [];
    if (useDeltas) {
      payload = sentIds.map((questionId) => {
        const v = answersRef.current[questionId] || {};
        return {
          questionId,
          selectedChoiceId: v.selectedChoiceId ?? null,
          textAnswer: v.textAnswer ?? null,
        };
      });
    } else {
      payload = Object.entries(answersRef.current).map(([questionId, v]) => ({
        questionId,
        selectedChoiceId: v.selectedChoiceId ?? null,
        textAnswer: v.textAnswer ?? null,
      }));
    }
    if (!payload.length) return { ok: true };
    setSaveState("saving");
    try {
      const res = await onlineExamApi.saveAnswers(
        attemptId,
        payload,
        readAttemptSession(attemptId)
      );
      for (const id of sentIds) dirtyRef.current.delete(id);
      setUnsavedCount(dirtyRef.current.size);
      setSaveState("saved");
      setLastSavedAt(Date.now());
      setOffline(false);
      heartbeatFailsRef.current = 0;
      if (res.serverNow && res.endsAt) {
        const server = new Date(res.serverNow).getTime();
        setClockOffset(server - Date.now());
        setEndsAtMs(new Date(res.endsAt).getTime());
      }
      return { ok: true };
    } catch (err: any) {
      if (err?.code === "TIME_EXPIRED" || err?.message?.includes("expired")) {
        goResults(attemptId);
      } else if (err?.status === 429) {
        // Honor Retry-After; keep dirty answers for the next flush.
        const seconds = Math.max(1, Number(err?.response?.data?.retryAfter) || 30);
        retryAfterRef.current = Date.now() + seconds * 1000;
        setSaveState("error");
      } else {
        setSaveState("error");
      }
      setUnsavedCount(dirtyRef.current.size);
      return { ok: false };
    }
  }, [attemptId, goResults]);

  const hydrateAttempt = React.useCallback(
    (data: any) => {
      setAttemptId(data.attempt.id);
      storeAttemptSession(data.attempt.id, data.attempt.sessionId);
      setExamTitle(data.exam?.title || t("onlineExams.take.examFallback"));
      setInstructions(data.exam?.instructions || null);
      // Per-student question order (same full set, different numbering per
      // student). The seed is stable for student+exam, so refresh/resume keeps
      // the same order; answers are keyed by question id and scoring is
      // unaffected. A server-side shuffle (when enabled) is simply composed.
      const rawQs = Array.isArray(data.questions) ? data.questions : [];
      const qs = orderPreviewQuestions(
        dedupeQuestions(rawQs),
        previewShuffleSeed(useAuthStore.getState().user?.id, examId)
      );
      setQuestions(qs);
      setViolationCount(data.attempt?.violationCount || 0);
      setMaxViolations(data.attempt?.maxViolations ?? data.exam?.maxViolations ?? 3);
      if (data.exam?.kiosk) {
        setKioskConfig({ ...DEFAULT_KIOSK, ...data.exam.kiosk });
      }
      if (data.exam?.proctorLevel) {
        setProctorLevel(data.exam.proctorLevel);
      }
      const serverNow = data.attempt?.serverNow
        ? new Date(data.attempt.serverNow).getTime()
        : Date.now();
      setClockOffset(serverNow - Date.now());
      const endsMs = new Date(data.attempt.endsAt).getTime();
      setEndsAtMs(endsMs);
      // The progress bar's denominator is the whole sitting, not the time left:
      // resuming must not restart the bar at 0% (U-06).
      const startedMs = data.attempt?.startedAt
        ? new Date(data.attempt.startedAt).getTime()
        : serverNow;
      setTotalMs(Math.max(1, endsMs - startedMs));
      setIntroFacts((prev) => ({
        duration: data.exam?.duration ?? prev.duration,
        count: qs.length,
        points: sumPoints(qs),
        start: prev.start,
        end: prev.end,
      }));
      const map: AnswerMap = {};
      for (const a of data.answers || []) {
        map[a.questionId] = {
          selectedChoiceId: a.selectedChoiceId,
          textAnswer: a.textAnswer,
        };
      }
      // Recover answers that were typed but not yet saved (bad network / crash / refresh).
      try {
        const raw = localStorage.getItem(`online-exam-draft:${data.attempt.id}`);
        if (raw) {
          const draft = JSON.parse(raw) as AnswerMap;
          for (const [questionId, value] of Object.entries(draft || {})) {
            if (!value) continue;
            map[questionId] = { ...map[questionId], ...value };
            dirtyRef.current.add(questionId);
          }
        }
      } catch {
        /* ignore corrupt draft */
      }
      setAnswers(map);
      hydratedRef.current = true;
      const startIdx = firstUnansweredIndex(qs, map);
      setCurrentIndex(startIdx);
      setMaxReachedIndex(startIdx);
    },
    [t]
  );

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!examId) return;
      setLoading(true);
      try {
        if (routeAttemptId) {
          const data = await onlineExamApi.getAttempt(routeAttemptId);
          if (cancelled) return;
          if (data.attempt?.status && data.attempt.status !== "IN_PROGRESS") {
            goResults(data.attempt.id);
            return;
          }
          hydrateAttempt(data);
        } else {
          const meta = await onlineExamApi.getStudentIntro(examId);
          if (cancelled) return;
          setExamTitle(meta?.exam?.title || t("onlineExams.take.examFallback"));
          setInstructions(meta?.exam?.instructions || null);
          setMaxViolations(meta?.exam?.maxViolations ?? 3);
          setIntroFacts({
            duration: meta?.exam?.duration ?? null,
            count: meta?.questionCount ?? 0,
            points: meta?.totalPoints ?? 0,
            start: meta?.exam?.startDate ?? null,
            end: meta?.exam?.endDate ?? null,
          });
          if (meta?.exam?.kioskConfig) {
            setKioskConfig({ ...DEFAULT_KIOSK, ...meta.exam.kioskConfig });
          }
          if (meta?.exam?.proctorLevel) {
            setProctorLevel(meta.exam.proctorLevel);
          }
          // Offer to resume an attempt that is still running on the server.
          try {
            const active = await onlineExamApi.resumeAttempt(examId);
            if (!cancelled && active?.inProgress && active?.attempt) {
              hydrateAttempt(active);
            }
          } catch {
            /* no active attempt */
          }
        }
      } catch (err: any) {
        await alertError(t("onlineExams.take.startFailed"), err?.message);
        navigate(`/${school?.slug}/online-exams`);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, routeAttemptId, goResults, navigate, school?.slug, hydrateAttempt, t]);

  // Resolve the subject/class display names for the consent header. The exam
  // record only carries ids; the same classroom/subject catalogs used by the
  // formatted paper preview provide the human-readable names.
  React.useEffect(() => {
    if (!examId || !school?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const [detail, roomsRes, subjects] = await Promise.allSettled([
          api.get(`/api/exams/${examId}`),
          api.get(`/api/schools/${school.id}/classrooms`),
          questionBankApi.fetchSubjects(school.id),
        ]);
        if (cancelled) return;
        const examDetail: any = detail.status === "fulfilled" ? detail.value : null;
        const rooms: any[] =
          roomsRes.status === "fulfilled" && Array.isArray(roomsRes.value) ? roomsRes.value : [];
        const subjectList: any[] =
          subjects.status === "fulfilled" && Array.isArray(subjects.value) ? subjects.value : [];
        const classId = examDetail?.classId || null;
        const subjectId = examDetail?.subjectId || null;
        const room = rooms.find((r) => r.id === classId) || null;
        const parentRoom = room?.parentClassroomId
          ? rooms.find((r) => r.id === room.parentClassroomId) || null
          : null;
        setScopeNames({
          className: parentRoom?.name || room?.name || examDetail?.className || null,
          subjectName: subjectList.find((s) => s.id === subjectId)?.name || examDetail?.subjectName || null,
        });
      } catch {
        /* names are optional on the consent screen */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, school?.id]);

  // Check retake eligibility when not in an active attempt
  React.useEffect(() => {
    if (!examId || routeAttemptId) return;
    let cancelled = false;
    (async () => {
      try {
        const eligibility = await onlineExamApi.getRetakeEligibility(examId);
        if (!cancelled) setRetakeEligibility(eligibility);
      } catch {
        // ignore
      }
    })();
    return () => { cancelled = true; };
  }, [examId, routeAttemptId]);

  React.useEffect(() => {
    if (!started || !endsAtMs) return;
    const tick = () => {
      const now = Date.now() + clockOffset;
      const left = endsAtMs - now;
      setRemainingMs(left);
      if (left <= 0 && attemptId && !endingRef.current) {
        endingRef.current = true;
        // Persist the last answers before leaving; the results page finalizes
        // the expired attempt server-side.
        void (async () => {
          try {
            await flushAnswers();
          } catch {
            /* best effort */
          }
          goResults(attemptId);
        })();
      }
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [started, endsAtMs, clockOffset, attemptId, goResults, flushAnswers]);

  React.useEffect(() => {
    if (!started || !attemptId) return;
    const id = window.setInterval(() => {
      void flushAnswers();
    }, 15000);
    return () => window.clearInterval(id);
  }, [started, attemptId, flushAnswers]);

  // Debounced save shortly after the student touches an answer.
  React.useEffect(() => {
    if (!started || !attemptId) return;
    if (dirtyRef.current.size === 0) return;
    const id = window.setTimeout(() => void flushAnswers(), 1200);
    return () => window.clearTimeout(id);
  }, [answers, started, attemptId, flushAnswers]);

  // Local backup so unsynced answers survive a refresh/crash on a bad network.
  React.useEffect(() => {
    if (!attemptId || !hydratedRef.current) return;
    try {
      localStorage.setItem(`online-exam-draft:${attemptId}`, JSON.stringify(answers));
    } catch {
      /* storage unavailable */
    }
    setUnsavedCount(dirtyRef.current.size);
  }, [answers, attemptId]);

  // Retry unsynced answers as soon as the connection returns (U-07).
  React.useEffect(() => {
    const onOnline = () => {
      if (dirtyRef.current.size > 0) void flushAnswers();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [flushAnswers]);

  // Heartbeat so proctors can show live connection state.
  React.useEffect(() => {
    if (!started || !attemptId) return;
    let cancelled = false;
    const beat = async () => {
      try {
        const res = await onlineExamApi.heartbeat(attemptId, readAttemptSession(attemptId));
        if (cancelled) return;
        heartbeatFailsRef.current = 0;
        setOffline(false);
        if (res?.endsAt) {
          // A proctor may extend (or shorten) the attempt; reflect it in the
          // running timer without waiting for a reload.
          const serverEnd = new Date(res.endsAt).getTime();
          if (Number.isFinite(serverEnd)) {
            setEndsAtMs((current) => (serverEnd !== current ? serverEnd : current));
          }
        }
        if (res?.expired) {
          goResults(attemptId);
        }
      } catch {
        /* transient — flag offline after two consecutive failures */
        heartbeatFailsRef.current += 1;
        if (heartbeatFailsRef.current >= 2) setOffline(true);
      }
    };
    void beat();
    const id = window.setInterval(beat, 20000);
    const onVis = () => {
      if (document.visibilityState === "visible") void beat();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [started, attemptId, goResults]);

  // Best-effort flush when the tab is hidden or closed. `fetch(..., keepalive)`
  // is used instead of sendBeacon because the request needs the auth header.
  React.useEffect(() => {
    if (!started || !attemptId) return;
    const flushOnHide = () => {
      if (dirtyRef.current.size === 0) return;
      const token = useAuthStore.getState().accessToken;
      const answers = Array.from(dirtyRef.current).map((questionId) => {
        const v = answersRef.current[questionId] || {};
        return {
          questionId,
          selectedChoiceId: v.selectedChoiceId ?? null,
          textAnswer: v.textAnswer ?? null,
        };
      });
      if (!answers.length) return;
      try {
        void fetch(`/api/exam-attempts/${attemptId}/answers`, {
          method: "PATCH",
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ answers }),
        });
      } catch {
        /* best effort */
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushOnHide();
    };
    window.addEventListener("pagehide", flushOnHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flushOnHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [started, attemptId]);

  // Resolve server-driven screen-capture policy once the attempt is running.
  React.useEffect(() => {
    if (!started || !attemptId) return;
    let cancelled = false;
    (async () => {
      try {
        const cfg = await onlineExamApi.getScreenConfig(attemptId);
        if (cancelled) return;
        setProctorLevel(cfg.proctorLevel);
        setScreenCaptureEnabled(cfg.enabled);
        if (cfg.intervalMs) setFrameIntervalMs(cfg.intervalMs);
      } catch {
        /* capture stays disabled */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [started, attemptId]);

  // Periodically capture downscaled JPEG snapshots and upload them for proctors.
  React.useEffect(() => {
    if (!started || !attemptId || !screenCaptureEnabled) return;
    let cancelled = false;
    let timer: number | undefined;

    const grab = async () => {
      const video = captureVideoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      try {
        const vw = video.videoWidth || 1280;
        const vh = video.videoHeight || 720;
        const targetW = 720;
        const scale = Math.min(1, targetW / vw);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.6)
        );
        if (!blob || cancelled) return;
        const upload = await onlineExamApi.createScreenFrameUpload(attemptId, "image/jpeg");
        if (!upload.enabled || cancelled) return;
        const put = await fetch(upload.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": upload.contentType },
          body: blob,
        });
        if (!put.ok || cancelled) return;
        await onlineExamApi.markScreenFrameUploaded(attemptId, upload.frameId, blob.size);
      } catch {
        /* transient capture/upload failure */
      }
    };

    void grab();
    timer = window.setInterval(() => void grab(), Math.max(5000, frameIntervalMs));
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [started, attemptId, screenCaptureEnabled, frameIntervalMs]);

  React.useEffect(() => {
    if (!started) return;

    const onFs = () => {
      if (!document.fullscreenElement) {
        void reportViolation("EXIT_FULLSCREEN");
      }
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        void reportViolation("VISIBILITY_HIDDEN");
      }
    };
    const onBlur = () => {
      void reportViolation("TAB_BLUR");
    };
    const onContext = (e: MouseEvent) => {
      e.preventDefault();
      void reportViolation("CONTEXT_MENU");
    };
    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      void reportViolation("COPY_ATTEMPT");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void enterFullscreen();
      }
      if ((e.ctrlKey || e.metaKey) && ["c", "v", "x", "p", "s"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        void reportViolation("COPY_ATTEMPT", e.key);
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    document.addEventListener("fullscreenchange", onFs);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [started, reportViolation, enterFullscreen]);

  const finalizeAndExit = React.useCallback(async (id: string) => {
    if (endingRef.current) return;
    endingRef.current = true;
    try {
      await flushAnswers();
    } catch {}
    stopScreenShare();
    try {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    } catch {}
    try {
      // End the attempt (grades saved answers) instead of leaving it open:
      // navigating to results with an IN_PROGRESS attempt just 409s.
      await onlineExamApi.submit(id, readAttemptSession(id));
      try {
        localStorage.removeItem(`online-exam-draft:${id}`);
      } catch {
        /* ignore */
      }
      goResults(id);
    } catch {
      // If the attempt is already finalized the results page would work, but
      // we cannot tell here; the exam list lets the student resume safely.
      navigate(`/${school?.slug}/online-exams`, { replace: true });
    }
  }, [flushAnswers, stopScreenShare, goResults, navigate, school?.slug]);

  const enforceScreenShareRequirement = React.useCallback(async (source: "start" | "runtime") => {
    if (!needsScreenConsent) return true;
    if (!screenShareSupported) {
      if (source === "start") {
        await alertError(t("onlineExams.take.startFailed"), t("onlineExams.take.screenShareUnavailable", "Screen sharing is unavailable in this browser."));
      } else if (attemptId) {
        setWarnLevel("danger");
        setWarning(t("onlineExams.take.screenShareRequired"));
        void reportViolation("SCREEN_SHARE_STOPPED", "screen-share-unavailable");
        await finalizeAndExit(attemptId);
      }
      return false;
    }
    const res = await requestExamTabStream();
    if (isExamStreamFailure(res)) {
      if (source === "start") {
        await alertError(
          t("onlineExams.take.startFailed"),
          res.reason === "invalid-surface"
            ? (res.message || t("onlineExams.take.screenShareRequired"))
            : (res.message || t("onlineExams.take.screenShareRequired"))
        );
      } else if (attemptId) {
        setWarnLevel("danger");
        setWarning(res.message || t("onlineExams.take.screenShareRequired"));
        void reportViolation("SCREEN_SHARE_STOPPED", res.reason);
        await finalizeAndExit(attemptId);
      }
      return false;
    }
    screenStreamRef.current = res.stream;
    captureVideoRef.current = attachStreamToVideo(res.stream, captureVideoRef.current);
    setScreenSharing(true);
    const track = res.stream.getVideoTracks()[0];
    if (track) {
      track.onended = () => {
        setScreenSharing(false);
        screenStreamRef.current = null;
        captureVideoRef.current = null;
        if (!endingRef.current) {
          setWarnLevel("danger");
          setWarning(t("onlineExams.take.screenShareRequired"));
          void reportViolation("SCREEN_SHARE_STOPPED", "track-ended");
          if (attemptId) void finalizeAndExit(attemptId);
        }
      };
    }
    return true;
  }, [needsScreenConsent, screenShareSupported, attemptId, reportViolation, finalizeAndExit, t]);

  const beginKiosk = async () => {
    if (needsScreenConsent) {
      const ok = await enforceScreenShareRequirement("start");
      if (!ok) return;
    }
    await enterFullscreen();
    setStarted(true);
  };

  const beginExam = async () => {
    if (!examId || !consentChecked || submitting) return;
    if (needsScreenConsent && !screenShareConsented) return;
    if (needsScreenConsent && !screenShareSupported) {
      await alertError(t("onlineExams.take.startFailed"), t("onlineExams.take.screenShareUnavailable", "Screen sharing is unavailable in this browser."));
      return;
    }
    setSubmitting(true);
    try {
      const data = await onlineExamApi.startAttempt(examId, true, screenShareConsented);
      if (data.attempt?.status && data.attempt.status !== "IN_PROGRESS") {
        goResults(data.attempt.id);
        return;
      }
      hydrateAttempt(data);
      await beginKiosk();
    } catch (err: any) {
      await alertError(t("onlineExams.take.startFailed"), err?.message);
    } finally {
      setSubmitting(false);
    }
  };

  /** Runs from the review sheet — the sheet itself is the confirm step. */
  const handleSubmit = async () => {
    if (!attemptId) return;
    setReviewOpen(false);
    setSubmitting(true);
    try {
      const flushed = await flushAnswers();
      if (!flushed.ok) {
        await alertError(
          t("onlineExams.take.submitFailed"),
          t("onlineExams.take.saveFailed")
        );
        return;
      }
      await onlineExamApi.submit(attemptId, readAttemptSession(attemptId));
      try {
        localStorage.removeItem(`online-exam-draft:${attemptId}`);
      } catch {
        /* ignore */
      }
      endingRef.current = true;
      stopScreenShare();
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => undefined);
      }
      goResults(attemptId);
    } catch (err: any) {
      await alertError(t("onlineExams.take.submitFailed"), err?.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Enforce continuous screen sharing when required
  React.useEffect(() => {
    if (!started || !needsScreenConsent || !attemptId) return;
    const check = () => {
      if (endingRef.current) return;
      if (!isStreamLive(screenStreamRef.current)) {
        setScreenSharing(false);
        setWarnLevel("danger");
        setWarning(t("onlineExams.take.screenShareRequired"));
        void reportViolation("SCREEN_SHARE_STOPPED", "stream-not-live");
        void finalizeAndExit(attemptId);
      }
    };
    const id = window.setInterval(check, 4000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [started, needsScreenConsent, attemptId, reportViolation, finalizeAndExit, t]);

  const currentQuestion = questions[currentIndex];
  const currentAnswer = currentQuestion ? answers[currentQuestion.id] || {} : {};
  const currentAnswered = currentQuestion
    ? isQuestionAnswered(currentQuestion, currentAnswer)
    : false;
  const isLastQuestion = questions.length === 0 || currentIndex >= questions.length - 1;

  // Free navigation: students may move forward without answering. Unanswered
  // questions stay visible in the navigator and the pre-submit summary.
  const goNextQuestion = () => {
    setCurrentIndex((i) => {
      const next = Math.min(i + 1, questions.length - 1);
      setMaxReachedIndex((m) => Math.max(m, next));
      return next;
    });
  };

  const goPreviousQuestion = () => setCurrentIndex((i) => Math.max(0, i - 1));

  /** Free navigation via the question palette (answers are keyed by id). */
  const jumpToQuestion = (index: number) => {
    const next = Math.max(0, Math.min(index, questions.length - 1));
    setCurrentIndex(next);
    setMaxReachedIndex((m) => Math.max(m, next));
    setNavOpen(false);
  };

  const toggleFlag = (questionId: string) =>
    setFlagged((prev) => ({ ...prev, [questionId]: !prev[questionId] }));

  // Keep the active question just below the sticky header when navigating,
  // including palette jumps. The anchor is stable (not the keyed card).
  React.useEffect(() => {
    if (!started) return;
    const el = questionAnchorRef.current;
    if (!el) return;
    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = window.setTimeout(() => {
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }, 70);
    return () => window.clearTimeout(id);
  }, [currentIndex, started]);

  /** Leave a question unanswered, but only after an explicit confirmation. */
  const skipQuestion = async () => {
    const ok = await confirmAction({
      title: t("onlineExams.take.skipConfirmTitle", { defaultValue: "Skip this question?" }),
      text: t("onlineExams.take.skipConfirmText", {
        defaultValue:
          "You can come back to it before submitting. It counts as unanswered in the summary.",
      }),
      confirmText: t("onlineExams.take.skipQuestion", { defaultValue: "Skip" }),
    });
    if (!ok) return;
    setCurrentIndex((i) => {
      const next = Math.min(i + 1, questions.length - 1);
      setMaxReachedIndex((m) => Math.max(m, next));
      return next;
    });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center gap-2">
        <Loader2 className="w-5 h-5 animate-spin" /> {t("onlineExams.take.preparing")}
      </div>
    );
  }

  if (!started) {
    const beginDisabled =
      !consentChecked ||
      submitting ||
      (needsScreenConsent && (!screenShareConsented || !screenShareSupported));
    const consentTitle = formatPaperTitle(examTitle, scopeNames.subjectName);
    const introChips = [
      {
        icon: ListChecks,
        value: String(introFacts.count || 0),
        label: t("onlineExams.take.factsQuestions", { defaultValue: "Questions" }),
      },
      {
        icon: Clock3,
        value: introFacts.duration ? `${introFacts.duration}m` : "—",
        label: t("onlineExams.take.factsDuration", { defaultValue: "Duration" }),
      },
      {
        icon: Award,
        value: String(introFacts.points || 0),
        label: t("onlineExams.take.factsPoints", { defaultValue: "Points" }),
      },
    ];
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-start sm:items-center justify-center px-4 py-6 sm:px-6 sm:py-10 overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="w-full max-w-md rounded-[28px] border border-slate-800 bg-slate-900/95 p-5 shadow-[0_40px_90px_-40px_rgba(2,6,23,0.9)] sm:p-7 space-y-5"
        >
          {/* Identity: school, formatted exam title, subject & class */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-3">
              <div className="shrink-0 rounded-2xl overflow-hidden bg-white p-1.5 border border-slate-800">
                <SchoolLogo url={school?.logoUrl} size="md" />
              </div>
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-indigo-300">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{school?.name || t("onlineExams.take.secureIntro")}</span>
                </p>
                <h1 className="mt-0.5 text-lg sm:text-xl font-extrabold leading-snug tracking-tight font-dashboard line-clamp-2">
                  {consentTitle}
                </h1>
              </div>
            </div>
            {(scopeNames.subjectName || scopeNames.className) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {scopeNames.subjectName && (
                  <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-indigo-400/25 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-black text-indigo-200">
                    <BookOpen className="h-3 w-3 shrink-0" />
                    <span className="truncate">{scopeNames.subjectName}</span>
                  </span>
                )}
                {scopeNames.className && (
                  <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-sky-400/25 bg-sky-500/15 px-2.5 py-1 text-[11px] font-black text-sky-200">
                    <Users className="h-3 w-3 shrink-0" />
                    <span className="truncate">{scopeNames.className}</span>
                  </span>
                )}
              </div>
            )}
          </div>

          {user?.name && (
            <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-slate-800 bg-slate-950/60 py-1.5 pl-2.5 pr-3.5 text-[13px] text-slate-300">
              <School className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                {t("onlineExams.take.candidateLabel", { defaultValue: "Candidate" })}
              </span>
              <span className="truncate font-bold text-slate-100">{user.name}</span>
            </p>
          )}

          {/* Essential facts only */}
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            {introChips.map((chip) => (
              <div
                key={chip.label}
                className="rounded-2xl border border-slate-800 bg-slate-950/60 px-2 py-2.5 text-center"
              >
                <chip.icon className="mx-auto h-4 w-4 text-indigo-300" />
                <p className="mt-1 font-dashboard text-base font-black leading-none text-white">
                  {chip.value}
                </p>
                <p className="mt-1 truncate text-[9.5px] font-black uppercase tracking-wider text-slate-500">
                  {chip.label}
                </p>
              </div>
            ))}
          </div>

          {/* Consent — the only reading required up front */}
          {!attemptId ? (
            <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/40 p-3.5">
              <label className="flex cursor-pointer items-start gap-3 text-[13px] leading-relaxed text-slate-300">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-500"
                />
                <span>{t("onlineExams.take.consentLabel")}</span>
              </label>
              {needsScreenConsent && (
                <>
                  <label className="flex cursor-pointer items-start gap-3 text-[13px] leading-relaxed text-slate-300">
                    <input
                      type="checkbox"
                      checked={screenShareConsented}
                      onChange={(e) => setScreenShareConsented(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-500"
                    />
                    <span>{t("onlineExams.take.screenShareConsentLabel")}</span>
                  </label>
                  {!screenShareSupported && (
                    <p className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] font-bold text-rose-300">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      {t("onlineExams.take.screenShareUnavailable", {
                        defaultValue:
                          "Screen sharing is not available in this browser. Use a current version of Chrome or Edge, or contact the invigilator.",
                      })}
                    </p>
                  )}
                </>
              )}
            </div>
          ) : (
            <p className="flex items-start gap-2 rounded-2xl border border-indigo-500/25 bg-indigo-500/10 px-3.5 py-3 text-[13px] font-semibold leading-relaxed text-indigo-200">
              <Play className="mt-0.5 h-4 w-4 shrink-0" />
              {t("onlineExams.take.resumeHint", {
                defaultValue:
                  "Your answers are saved on this device and the exam clock is running. Enter fullscreen to resume where you left off.",
              })}
            </p>
          )}

          {/* Primary actions */}
          {retakeEligibility?.eligible && !attemptId && (
            <button
              type="button"
              onClick={beginExam}
              disabled={beginDisabled}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-600 py-3.5 text-sm font-black text-white shadow-[0_18px_36px_-16px_rgba(217,119,6,0.9)] transition-all hover:bg-amber-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {retakeEligibility.isFirstAttempt ? (
                <>
                  <Play className="h-4 w-4" />
                  {t("onlineExams.take.agreeAndBegin")}
                </>
              ) : (
                <>
                  <RotateCcw className="h-4 w-4" />
                  {t("onlineExams.take.retakeExam", { attempt: retakeEligibility.nextAttemptNumber })}
                </>
              )}
            </button>
          )}
          {!retakeEligibility?.eligible && !attemptId && (() => {
            const label = retakeReasonLabel(retakeEligibility?.reason);
            return label ? (
              <p className="rounded-2xl border border-amber-200/30 bg-amber-500/10 px-4 py-3 text-[13px] font-bold text-amber-300">
                {t(label.key, { defaultValue: label.fallback })}
              </p>
            ) : null;
          })()}
          {retakeEligibility == null && !attemptId && (
            <button
              type="button"
              onClick={beginExam}
              disabled={beginDisabled}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1d4ed8] py-3.5 text-sm font-black text-white shadow-[0_18px_40px_-16px_rgba(29,78,216,0.95)] transition-all hover:bg-[#1e40af] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("onlineExams.take.agreeAndBegin")}
            </button>
          )}
          {attemptId && (
            <button
              type="button"
              onClick={beginKiosk}
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1d4ed8] py-3.5 text-sm font-black text-white shadow-[0_18px_40px_-16px_rgba(29,78,216,0.95)] transition-all hover:bg-[#1e40af] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("onlineExams.take.enterFullscreen")}
            </button>
          )}

          {/* Everything else stays one tap away, not in the student's face. */}
          <details className="group rounded-2xl border border-slate-800 bg-slate-950/40">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-[11px] font-black uppercase tracking-[0.14em] text-slate-400 transition-colors hover:text-slate-200 [&::-webkit-details-marker]:hidden">
              <span className="inline-flex items-center gap-2">
                <ScrollText className="h-4 w-4" />
                {instructions
                  ? t("onlineExams.take.detailsWithInstructions", {
                      defaultValue: "Instructions, rules & system check",
                    })
                  : t("onlineExams.take.rulesTitle")}
              </span>
              <ChevronDown className="h-4 w-4 transition-transform duration-200 group-open:rotate-180" />
            </summary>
            <div className="space-y-4 border-t border-slate-800 px-4 py-4">
              {instructions && (
                <div className="text-[13px] leading-relaxed text-slate-300">
                  <RichTextContent value={instructions} className="rich-instructions-dark" />
                </div>
              )}
              <IntroFacts
                duration={introFacts.duration}
                questionCount={introFacts.count}
                totalPoints={introFacts.points}
                maxViolations={maxViolations}
                proctorLevel={proctorLevel}
                windowStart={introFacts.start}
                windowEnd={introFacts.end}
              />
              <SystemCheck
                screenShareRequired={needsScreenConsent}
                screenShareReady={screenSharing}
                screenShareSupported={screenShareSupported}
              />
              <ExamRulesBlock
                requireFullscreen={kioskConfig.requireFullscreen}
                needsScreenConsent={needsScreenConsent}
                maxViolations={maxViolations}
              />
            </div>
          </details>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="exam-runner min-h-screen select-none bg-[#eef2f8]">
      <div className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1 shadow-[0_6px_16px_-10px_rgb(15,23,42,0.5)]">
              <SchoolLogo url={school?.logoUrl} size="sm" />
            </div>
            <div className="min-w-0">
              <p className="hidden truncate text-[10px] font-black uppercase tracking-[0.16em] text-[#0b1f3b] sm:block">{school?.name}</p>
              <p className="truncate text-sm font-black tracking-tight text-slate-900 sm:text-base">{examTitle}</p>
              <div className="mt-0.5"><ViolationShield count={violationCount} max={maxViolations} /></div>
            </div>
          </div>
          {/* Compact bar: on phones the save pill hides, submit is icon-only and
              fullscreen stays reachable; the timer is always visible (U-13). */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <div className="hidden sm:block">
              <SaveIndicator state={saveState} savedAt={lastSavedAt} offline={offline} />
            </div>
            {unsavedCount > 0 && (
              <span
                title={t("onlineExams.take.unsavedHint", {
                  defaultValue:
                    "Answers not yet accepted by the server. They are kept on this device and retried automatically.",
                })}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                {unsavedCount}
              </span>
            )}
            <TimerPill remainingMs={remainingMs} />
            <button
              type="button"
              onClick={() => void enterFullscreen()}
              title={t("onlineExams.take.enterFullscreen")}
              aria-label={t("onlineExams.take.enterFullscreen")}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-all hover:border-slate-300 hover:bg-slate-50 hover:text-[#1e3a5f] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0b1f3b]/50 active:scale-95"
            >
              <Maximize className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => setReviewOpen(true)}
              disabled={submitting}
              aria-label={t("common:submit")}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0b1f3b] px-3 text-sm font-black text-white shadow-[0_14px_26px_-12px_rgba(22,51,95,0.9)] transition-all hover:bg-[#1e3a5f] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0b1f3b] focus-visible:ring-offset-2 active:scale-[0.97] disabled:opacity-60 sm:px-5"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span className="hidden sm:inline">{t("common:submit")}</span>
            </button>
          </div>
        </div>
        {warning && (
          <div className={`${warnLevel === "danger" ? "bg-rose-600" : "bg-amber-500"} text-white text-center text-sm font-medium py-2`}>
            {warning}
          </div>
        )}
        {needsScreenConsent && screenSharing && (
          <div className="bg-[#0b1f3b] text-emerald-300 text-center text-xs font-semibold py-1.5 inline-flex w-full items-center justify-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5" /> {t("onlineExams.take.screenSharingActive")}
          </div>
        )}
        <TimeProgress remainingMs={remainingMs} totalMs={totalMs} />
      </div>

      <div className="mx-auto w-full max-w-7xl px-3 py-5 sm:px-6 sm:py-8">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-7 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4 sm:space-y-5">
            <QuestionProgress
              questions={questions}
              answers={answers}
              currentIndex={currentIndex}
              maxReachedIndex={maxReachedIndex}
              onOpenNavigator={() => setNavOpen(true)}
              freeNavigation
            />

            <div ref={questionAnchorRef} className="scroll-mt-36">
            <AnimatePresence mode="wait">
              {currentQuestion && (
                <motion.section
                  key={currentQuestion.id}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="relative overflow-hidden rounded-[26px] border border-slate-200/90 bg-white shadow-[0_1px_2px_rgb(15,23,42,0.05),0_30px_64px_-34px_rgb(15,23,42,0.5)]"
                >
                  <div className="h-1.5 w-full bg-[#0b1f3b]" />
                  <div className="p-5 sm:p-8">
                    <div className="flex items-start gap-3.5 sm:gap-4">
                      <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0b1f3b] text-base font-black text-white shadow-[0_14px_24px_-10px_rgba(11,31,59,0.95)] sm:h-12 sm:w-12 sm:text-lg">
                        {currentIndex + 1}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-full bg-[#e8eef7] px-2.5 py-1 text-[10.5px] font-black uppercase tracking-[0.1em] text-[#1e3a5f] ring-1 ring-inset ring-[#c8d6ea]">
                            {questionTypeLabel(currentQuestion.type, t)}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-slate-900 px-2.5 py-1 text-[10.5px] font-black uppercase tracking-[0.08em] text-white">
                            {t("onlineExams.take.pointsShort", { count: currentQuestion.points })}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleFlag(currentQuestion.id)}
                            aria-pressed={Boolean(flagged[currentQuestion.id])}
                            title={t("onlineExams.take.flagForReview", { defaultValue: "Flag this question for review" })}
                            className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-black transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 active:scale-95 ${
                              flagged[currentQuestion.id]
                                ? "bg-amber-400 text-amber-950 shadow-[0_10px_18px_-8px_rgba(245,158,11,0.95)] hover:bg-amber-300"
                                : "border border-slate-200 bg-white text-slate-500 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700"
                            }`}
                          >
                            <Flag
                              className="h-3.5 w-3.5"
                              fill={flagged[currentQuestion.id] ? "currentColor" : "none"}
                            />
                            <span className="hidden sm:inline">
                              {flagged[currentQuestion.id]
                                ? t("onlineExams.take.flagged", { defaultValue: "Flagged" })
                                : t("onlineExams.take.flag", { defaultValue: "Flag" })}
                            </span>
                          </button>
                        </div>
                        <div className="mt-2.5 text-[16px] font-semibold leading-[1.75] text-slate-900 sm:text-[17px]">
                          <RichContent content={currentQuestion.prompt} />
                        </div>
                      </div>
                    </div>

                    <div className="mt-6 sm:mt-7">
                  {(currentQuestion.type === "MULTIPLE_CHOICE" || currentQuestion.type === "TRUE_FALSE") && (
                    <ExamChoiceList
                      question={currentQuestion}
                      selectedChoiceId={currentAnswer.selectedChoiceId}
                      ariaLabel={questionTypeLabel(currentQuestion.type, t)}
                      onSelect={(choiceId) => {
                        setAnswers((prev) => ({ ...prev, [currentQuestion.id]: { selectedChoiceId: choiceId } }));
                        try { dirtyRef.current.add(currentQuestion.id); } catch {}
                      }}
                    />
                  )}

                  {currentQuestion.type === "FILL_BLANK" && (
                    <div className="space-y-2">
                      <label
                        htmlFor={`fill-${currentQuestion.id}`}
                        className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500"
                      >
                        {t("onlineExams.take.answerLabel", { defaultValue: "Your answer" })}
                      </label>
                      <input
                        id={`fill-${currentQuestion.id}`}
                        value={currentAnswer.textAnswer || ""}
                        onChange={(e) => {
                          setAnswers((prev) => ({ ...prev, [currentQuestion.id]: { textAnswer: e.target.value } }));
                          try { dirtyRef.current.add(currentQuestion.id); } catch {}
                        }}
                        className="w-full max-w-xl rounded-2xl border-2 border-slate-200 bg-slate-50/70 px-4 py-3 text-[15.5px] font-semibold text-slate-900 transition-all placeholder:font-normal placeholder:text-slate-400 hover:border-slate-300 focus:border-[#0b1f3b] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0b1f3b]/15"
                        placeholder={t("onlineExams.take.typeAnswerPlaceholder", { defaultValue: "Type your answer here…" })}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </div>
                  )}

                  {currentQuestion.type === "ESSAY" && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <label
                          htmlFor={`essay-${currentQuestion.id}`}
                          className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500"
                        >
                          {t("onlineExams.take.responseLabel", { defaultValue: "Your response" })}
                        </label>
                        <WordCountBadge text={currentAnswer.textAnswer} />
                      </div>
                      <textarea
                        id={`essay-${currentQuestion.id}`}
                        value={currentAnswer.textAnswer || ""}
                        onChange={(e) => {
                          setAnswers((prev) => ({ ...prev, [currentQuestion.id]: { textAnswer: e.target.value } }));
                          try { dirtyRef.current.add(currentQuestion.id); } catch {}
                        }}
                        rows={Math.min(16, Math.max(7, (Number(currentQuestion.points) || 1) * 2))}
                        className="w-full rounded-2xl border-2 border-slate-200 bg-slate-50/70 px-4 py-3.5 text-[15px] leading-7 text-slate-900 transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-[#0b1f3b] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0b1f3b]/15"
                        placeholder={t("onlineExams.take.writeAnswer", { defaultValue: "Write your answer here…" })}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                        <button
                          type="button"
                          onClick={() => setSketchOpen(true)}
                          title={t("onlineExams.take.roughWorkHint")}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 transition-all hover:border-slate-300 hover:bg-slate-50 hover:text-[#1e3a5f] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0b1f3b]/50 active:scale-95"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          {t("onlineExams.take.roughWork")}
                        </button>
                        <p className="inline-flex min-w-0 items-start gap-1.5 text-[11px] font-semibold leading-snug text-amber-700">
                          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
                          {t("onlineExams.take.roughWorkNotSubmitted", {
                            defaultValue:
                              "Rough work stays on this device and is not submitted with your answer.",
                          })}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </motion.section>
          )}
        </AnimatePresence>
            </div>

            <div className="space-y-3 pt-0.5">
              <div className="flex min-h-[22px] flex-wrap items-center justify-between gap-2 px-1">
                <p
                  className={`inline-flex items-center gap-1.5 text-[13px] font-black ${
                    currentAnswered ? "text-emerald-700" : "text-slate-500"
                  }`}
                >
                  {currentAnswered ? (
                    <CircleCheck className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden />
                  )}
                  {currentAnswered
                    ? t("onlineExams.take.answerRecorded", {
                        defaultValue: "Answer saved — use Next or the question grid to move.",
                      })
                    : t("onlineExams.take.answerOptional", {
                        defaultValue: "Not answered yet — you can move on and return to it later.",
                      })}
                </p>
                <p className="hidden text-[11px] font-black uppercase tracking-[0.14em] text-slate-400 sm:block">
                  {t("onlineExams.take.questionProgress", {
                    current: currentIndex + 1,
                    total: questions.length,
                  })}
                </p>
              </div>
              <ForwardNavButton
                isLast={isLastQuestion}
                canAdvance={currentAnswered}
                onNext={goNextQuestion}
                onFinish={() => setReviewOpen(true)}
                submitting={submitting}
                onBack={goPreviousQuestion}
                canGoBack={currentIndex > 0}
                onSkip={() => void skipQuestion()}
                canSkip={!currentAnswered}
                freeNavigation
              />
            </div>
          </div>

          <aside className="hidden lg:block">
            <div className="sticky top-28">
              <QuestionNavigator
                questions={questions}
                answers={answers}
                currentIndex={currentIndex}
                flagged={flagged}
                onJump={jumpToQuestion}
                onReview={() => setReviewOpen(true)}
              />
            </div>
          </aside>
        </div>
      </div>

      <SubmitSummarySheet
        open={reviewOpen}
        questions={questions}
        answers={answers}
        currentIndex={currentIndex}
        flagged={flagged}
        onJump={(i) => {
          setReviewOpen(false);
          jumpToQuestion(i);
        }}
        onClose={() => setReviewOpen(false)}
        onSubmit={() => void handleSubmit()}
        submitting={submitting}
      />

      <QuestionNavigatorSheet
        open={navOpen}
        onClose={() => setNavOpen(false)}
        questions={questions}
        answers={answers}
        currentIndex={currentIndex}
        flagged={flagged}
        onJump={jumpToQuestion}
        onReview={() => setReviewOpen(true)}
      />

      <SketchPad
        open={sketchOpen}
        onClose={() => setSketchOpen(false)}
        onInsert={() => setSketchOpen(false)}
        labels={{
          title: t("onlineExams.take.roughWork"),
          hint: t("onlineExams.take.roughWorkHint"),
          insert: t("onlineExams.take.roughWorkDone"),
          clear: t("onlineExams.author.math.sketch.clear"),
          undo: t("onlineExams.author.math.sketch.undo"),
          pen: t("onlineExams.author.math.sketch.pen"),
          eraser: t("onlineExams.author.math.sketch.eraser"),
          line: t("onlineExams.author.math.sketch.line"),
          arrow: t("onlineExams.author.math.sketch.arrow"),
          rect: t("onlineExams.author.math.sketch.rect"),
          ellipse: t("onlineExams.author.math.sketch.ellipse"),
        }}
      />
    </div>
  );
}

function questionTypeLabel(type: string, t: any) {
  if (type === "MULTIPLE_CHOICE") return t("onlineExams.types.multipleChoice", "Multiple choice");
  if (type === "TRUE_FALSE") return t("onlineExams.types.trueFalse", "True/False");
  if (type === "FILL_BLANK") return t("onlineExams.types.fillBlank", "Fill in the blank");
  if (type === "ESSAY") return t("onlineExams.types.essay", "Essay");
  return String(type || "");
}
