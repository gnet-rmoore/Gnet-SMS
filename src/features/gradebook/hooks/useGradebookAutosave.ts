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
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const entriesRef = useRef(entries);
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
      writeGradebookDraft({
        version: 1,
        schoolId: scope.schoolId,
        examId: scope.examId,
        examComponentId: scope.examComponentId,
        classId: scope.classId,
        subjectId: scope.subjectId,
        updatedAt: new Date().toISOString(),
        entries: list,
        pendingSync,
      });
      setLastSavedAt(new Date().toISOString());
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
      writeGradebookDraft({
        version: 1,
        schoolId: scope.schoolId,
        examId: scope.examId,
        examComponentId: scope.examComponentId,
        classId: scope.classId,
        subjectId: scope.subjectId,
        updatedAt: new Date().toISOString(),
        entries: entriesRef.current,
        pendingSync: false,
      });
      setLastSavedAt(new Date().toISOString());
      setStatus("synced");
    } catch (err: any) {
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

  // Switching scope: drop a debounced save that still belongs to the old one.
  // Its entries were already persisted locally and can sync in the background.
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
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
    onEdit,
    flush,
    clearLocal,
    readLocal: () => (scope ? readGradebookDraft(scope) : null),
  };
}
