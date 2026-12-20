import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearGradebookDraft,
  readGradebookDraft,
  writeGradebookDraft,
  type LocalGradeCell,
} from "../lib/gradebookLocalStore";

export type SyncStatus =
  | "idle"
  | "saving"
  | "saved_local"
  | "synced"
  | "offline"
  | "error";

type Scope = {
  schoolId: string;
  classId: string;
  subjectId: string;
  examId?: string | null;
  examComponentId?: string | null;
};

type UseGradebookAutosaveArgs = {
  scope: Scope | null;
  entries: LocalGradeCell[];
  enabled: boolean;
  /** Persist DRAFT to server; throw on failure */
  syncDraft: (entries: LocalGradeCell[]) => Promise<void>;
  debounceMs?: number;
};

export function useGradebookAutosave({
  scope,
  entries,
  enabled,
  syncDraft,
  debounceMs = 800,
}: UseGradebookAutosaveArgs) {
  const [status, setStatus] = useState<SyncStatus>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Students whose latest save failed; the panel blocks submit while set. */
  const [failedStudentIds, setFailedStudentIds] = useState<string[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const entriesRef = useRef(entries);
  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const retryRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; count: number }>({
    timer: null,
    count: 0,
  });
  /**
   * Serializes saves. flush() queues behind every earlier save instead of
   * returning early, so a caller that awaits it knows the server has the
   * latest entries (submit must never race a late DRAFT write).
   */
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const scopeKeyOf = (s: Scope | null) =>
    s
      ? [s.schoolId, s.examId ?? "", s.examComponentId ?? "", s.classId, s.subjectId].join("|")
      : "";
  const scopeKey = scopeKeyOf(scope);
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  entriesRef.current = entries;

  const persistLocal = useCallback(
    (list: LocalGradeCell[], pendingSync: boolean) => {
      if (!scope) return;
      const previous = readGradebookDraft(scope);
      const previousByStudent = new Map(
        (previous?.entries || []).map((entry) => [entry.studentId, entry])
      );
      const now = new Date().toISOString();
      // Stamp only cells whose value actually changed: unchanged cells keep
      // the time of their own edit, so a whole-draft rewrite cannot outrank a
      // newer server row for everyone (R-08).
      const entries = list.map((entry) => {
        const prev = previousByStudent.get(entry.studentId);
        const savedAt =
          prev && prev.grade === entry.grade && prev.savedAt ? prev.savedAt : now;
        return { ...entry, savedAt };
      });
      writeGradebookDraft({
        version: 1,
        schoolId: scope.schoolId,
        examId: scope.examId,
        examComponentId: scope.examComponentId,
        classId: scope.classId,
        subjectId: scope.subjectId,
        updatedAt: now,
        entries,
        pendingSync,
      });
      setLastSavedAt(now);
      setStatus(navigator.onLine ? "saved_local" : "offline");
    },
    [scope]
  );

  const runSave = useCallback(async () => {
    if (!scope || !enabled) return;
    if (!navigator.onLine) {
      persistLocal(entriesRef.current, true);
      setStatus("offline");
      return;
    }
    setStatus("saving");
    setErrorMessage(null);
    try {
      await syncDraft(entriesRef.current);
      // Full success: nothing is left to protect locally (R-08).
      clearGradebookDraft(scope);
      setFailedStudentIds([]);
      retryRef.current.count = 0;
      setLastSavedAt(new Date().toISOString());
      setStatus("synced");
    } catch (err: any) {
      const failed: Array<{ studentId: string; error?: string }> | null = Array.isArray(
        err?.failed
      )
        ? err.failed
        : null;
      if (failed?.length) {
        // Partial failure: saved rows are on the server; keep only the failed
        // ones dirty and retry with capped exponential backoff (R-09).
        const failedIds = new Set(failed.map((row) => row.studentId));
        persistLocal(
          entriesRef.current.filter((entry) => failedIds.has(entry.studentId)),
          true
        );
        setFailedStudentIds([...failedIds]);
        setStatus("error");
        setErrorMessage(
          `${failed.length} mark(s) did not save: ${failed[0]?.error || "retrying"}`
        );
        const count = retryRef.current.count + 1;
        retryRef.current.count = count;
        if (retryRef.current.timer) clearTimeout(retryRef.current.timer);
        const delay = Math.min(30_000, 1000 * 2 ** Math.min(count, 5));
        retryRef.current.timer = setTimeout(() => {
          retryRef.current.timer = null;
          void flushRef.current();
        }, delay);
        return;
      }
      persistLocal(entriesRef.current, true);
      setStatus(navigator.onLine ? "error" : "offline");
      setErrorMessage(err?.message || "Sync failed");
    }
  }, [scope, enabled, syncDraft, persistLocal]);

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!scope || !enabled) return Promise.resolve();
    // A queued save must never write the current sheet's entries into the
    // scope it was queued for after the user switched class/assessment.
    const queuedFor = scopeKeyRef.current;
    const runGuarded = async () => {
      if (scopeKeyRef.current !== queuedFor) return;
      await runSave();
    };
    const next = saveChainRef.current.then(runGuarded, runGuarded);
    saveChainRef.current = next.catch(() => {});
    return next;
  }, [scope, enabled, runSave]);
  flushRef.current = flush;

  // Switching scope: drop a debounced save that still belongs to the old one.
  // Its entries were already persisted locally and can sync in the background.
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (retryRef.current.timer) {
        clearTimeout(retryRef.current.timer);
        retryRef.current.timer = null;
      }
    };
  }, [scopeKey]);

  const scheduleSync = useCallback(() => {
    if (!enabled || !scope) return;
    persistLocal(entriesRef.current, true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void flush();
    }, debounceMs);
  }, [enabled, scope, persistLocal, flush, debounceMs]);

  /** Call after every cell edit. */
  const onEdit = useCallback(() => {
    scheduleSync();
  }, [scheduleSync]);

  useEffect(() => {
    const onOnline = () => {
      void flush();
    };
    const onOffline = () => setStatus("offline");
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [flush]);

  useEffect(() => {
    const flushBestEffort = () => {
      if (!scope || !enabled) return;
      persistLocal(entriesRef.current, true);
      if (navigator.onLine) void flush();
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") flushBestEffort();
    };
    window.addEventListener("beforeunload", flushBestEffort);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("beforeunload", flushBestEffort);
      document.removeEventListener("visibilitychange", onVis);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [scope, enabled, persistLocal, flush]);

  const clearLocal = useCallback(() => {
    if (!scope) return;
    clearGradebookDraft(scope);
  }, [scope]);

  return {
    status,
    lastSavedAt,
    errorMessage,
    failedStudentIds,
    onEdit,
    flush,
    clearLocal,
    readLocal: () => (scope ? readGradebookDraft(scope) : null),
  };
}
