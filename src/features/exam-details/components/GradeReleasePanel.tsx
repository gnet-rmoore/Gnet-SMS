import React from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, RotateCcw } from "lucide-react";
import { FeatureModalShell } from "../../academics-shared/FeatureModalShell";
import { Button } from "../../../components/ui";

type ReadinessStudent = {
  studentId: string;
  name?: string;
  accepted: number;
  pending: number;
  rejected: number;
  drafts: number;
  missing?: number;
};

type Readiness = {
  counts: Record<string, number>;
  blockers: Array<{ code: string; count: number; message: string }>;
  canRelease: boolean;
  students: ReadinessStudent[];
  teachers: Array<{ teacherId: string; name?: string; submitted: number; pending: number }>;
  rosterSize?: number | null;
  missingStudents?: number;
  expectedCells?: number | null;
  missingCells?: number;
};

type ReleaseRow = {
  id: string;
  scopeType: string;
  scopeId: string;
  status: string;
  reason?: string | null;
  releasedAt: string;
  revokedAt?: string | null;
  revokeReason?: string | null;
  excludedStudentIds?: string[];
};

type AuditRow = {
  id: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  reason?: string | null;
  createdAt: string;
};

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-1 font-mono text-lg font-extrabold text-slate-900">{value}</p>
    </div>
  );
}

export function GradeReleasePanel({
  examId,
  schoolId,
  accessToken,
  onClose,
  onChanged,
}: {
  examId: string;
  schoolId: string;
  accessToken?: string | null;
  onClose: () => void;
  onChanged?: (exam: any) => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const [readiness, setReadiness] = React.useState<Readiness | null>(null);
  const [releases, setReleases] = React.useState<ReleaseRow[]>([]);
  const [audit, setAudit] = React.useState<AuditRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [excluded, setExcluded] = React.useState<Set<string>>(new Set());
  const [revokeReasons, setRevokeReasons] = React.useState<Record<string, string>>({});

  const headers = React.useMemo(
    () => ({ Authorization: `Bearer ${accessToken || ""}` }),
    [accessToken]
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [readinessRes, auditRes] = await Promise.all([
        fetch(`/api/exams/${examId}/release-readiness`, { headers }),
        fetch(`/api/schools/${schoolId}/grades/release-audit?examId=${examId}`, { headers }),
      ]);
      if (!readinessRes.ok) {
        const data = await readinessRes.json().catch(() => ({}));
        throw new Error(data.error || "Failed to load release readiness");
      }
      setReadiness(await readinessRes.json());
      if (auditRes.ok) {
        const data = await auditRes.json();
        setReleases(Array.isArray(data.releases) ? data.releases : []);
        setAudit(Array.isArray(data.audit) ? data.audit : []);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load release data");
    } finally {
      setLoading(false);
    }
  }, [examId, schoolId, headers]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const refreshExam = async () => {
    try {
      const res = await fetch(`/api/exams/${examId}`, { headers });
      if (res.ok) onChanged?.(await res.json());
    } catch {
      /* the panel data is still refreshed below */
    }
  };

  const submitRelease = async (force: boolean) => {
    if (force && reason.trim().length < 10) {
      setError(
        t("examDetails.release.reasonRequired", {
          defaultValue: "A reason (10+ characters) is required to force a release.",
        })
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/exams/${examId}/release`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          force,
          reason: reason.trim() || undefined,
          // Exclusions are not a force-only feature: the API applies them to
          // every release, so the panel sends them whenever some are ticked.
          excludeStudentIds: excluded.size ? [...excluded] : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ||
            t("examDetails.release.releaseFailed", { defaultValue: "Failed to release grades" })
        );
      }
      setReason("");
      setExcluded(new Set());
      await Promise.all([load(), refreshExam()]);
    } catch (err: any) {
      setError(
        err?.message ||
          t("examDetails.release.releaseFailed", { defaultValue: "Failed to release grades" })
      );
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (releaseId: string) => {
    const revokeReason = (revokeReasons[releaseId] || "").trim();
    if (!revokeReason) {
      setError(
        t("examDetails.release.revokeReasonRequired", {
          defaultValue: "Give a short reason to revoke a release.",
        })
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/exams/${examId}/release/revoke`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ releaseId, reason: revokeReason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ||
            t("examDetails.release.revokeFailed", { defaultValue: "Failed to revoke release" })
        );
      }
      setRevokeReasons((prev) => ({ ...prev, [releaseId]: "" }));
      await Promise.all([load(), refreshExam()]);
    } catch (err: any) {
      setError(
        err?.message ||
          t("examDetails.release.revokeFailed", { defaultValue: "Failed to revoke release" })
      );
    } finally {
      setBusy(false);
    }
  };

  const activeReleases = releases.filter((release) => release.status === "RELEASED");
  const hasActiveExamRelease = activeReleases.some((release) => release.scopeType === "EXAM");

  return (
    <FeatureModalShell
      title={t("examDetails.release.title", { defaultValue: "Grade release" })}
      subtitle={t("examDetails.release.subtitle", {
        defaultValue: "Review readiness, release to families, or revoke a release.",
      })}
      eyebrow={t("examDetails.release.eyebrow", { defaultValue: "Exams" })}
      wide
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("common:close", { defaultValue: "Close" })}
          </Button>
        </div>
      }
    >
      {loading ? (
        <p className="py-10 text-center text-sm text-slate-500">
          {t("examDetails.release.loading", { defaultValue: "Loading release readiness…" })}
        </p>
      ) : (
        <div className="space-y-5">
          {error && (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              {error}
            </p>
          )}

          {readiness && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label={t("examDetails.release.approved", { defaultValue: "Approved" })} value={readiness.counts.ACCEPTED ?? 0} />
                <Stat label={t("examDetails.release.awaitingReview", { defaultValue: "Awaiting review" })} value={readiness.counts.SUBMITTED ?? 0} />
                <Stat label={t("examDetails.release.drafts", { defaultValue: "Drafts" })} value={readiness.counts.DRAFT ?? 0} />
                <Stat label={t("examDetails.release.returned", { defaultValue: "Returned" })} value={readiness.counts.REJECTED ?? 0} />
                <Stat label={t("examDetails.release.roster", { defaultValue: "Roster" })} value={readiness.rosterSize ?? "?"} />
                <Stat label={t("examDetails.release.studentsMissing", { defaultValue: "Students missing" })} value={readiness.missingStudents ?? 0} />
                <Stat label={t("examDetails.release.expectedCells", { defaultValue: "Expected cells" })} value={readiness.expectedCells ?? "?"} />
                <Stat label={t("examDetails.release.missingCells", { defaultValue: "Missing cells" })} value={readiness.missingCells ?? 0} />
              </div>
              {(readiness.rosterSize == null || readiness.expectedCells == null) && (
                <p className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  {t("examDetails.release.unknownExplanation", {
                    defaultValue:
                      "“?” means the roster or the assessment structure could not be resolved for this scope. Check the exam's class roster and the Gradebook Structure in school settings, then reload this panel.",
                  })}
                </p>
              )}

              <section>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t("examDetails.release.blockers", { defaultValue: "Blockers" })}
                </h3>
                {readiness.blockers.length === 0 ? (
                  <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />{" "}
                    {t("examDetails.release.allApproved", { defaultValue: "All grades are approved." })}
                  </p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {readiness.blockers.map((blocker) => (
                      <li
                        key={blocker.code}
                        className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        {blocker.message}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {t("examDetails.release.students", {
                      defaultValue: "Students ({{count}})",
                      count: readiness.students.length,
                    })}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {t("examDetails.release.excludeHint", {
                      defaultValue: "Tick a student to exclude them from the release.",
                    })}
                  </p>
                </div>
                <div className="mt-1 max-h-64 overflow-y-auto rounded-2xl border border-slate-100">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="p-2">{t("examDetails.release.exclude", { defaultValue: "Exclude" })}</th>
                        <th className="p-2">{t("common:student", { defaultValue: "Student" })}</th>
                        <th className="p-2 text-center">{t("examDetails.release.approved", { defaultValue: "Approved" })}</th>
                        <th className="p-2 text-center">{t("examDetails.release.pending", { defaultValue: "Pending" })}</th>
                        <th className="p-2 text-center">{t("examDetails.release.returned", { defaultValue: "Returned" })}</th>
                        <th className="p-2 text-center">{t("examDetails.release.drafts", { defaultValue: "Drafts" })}</th>
                        <th className="p-2 text-center">{t("examDetails.release.missing", { defaultValue: "Missing" })}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {readiness.students.map((student) => (
                        <tr key={student.studentId}>
                          <td className="p-2">
                            <input
                              type="checkbox"
                              checked={excluded.has(student.studentId)}
                              onChange={() =>
                                setExcluded((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(student.studentId)) next.delete(student.studentId);
                                  else next.add(student.studentId);
                                  return next;
                                })
                              }
                              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                            />
                          </td>
                          <td className="p-2 font-bold text-slate-900">
                            {student.name || `${student.studentId.slice(0, 8)}…`}
                          </td>
                          <td className="p-2 text-center font-mono">{student.accepted}</td>
                          <td className="p-2 text-center font-mono">{student.pending}</td>
                          <td className="p-2 text-center font-mono">{student.rejected}</td>
                          <td className="p-2 text-center font-mono">{student.drafts}</td>
                          <td className="p-2 text-center font-mono">{student.missing ?? "?"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-2 rounded-2xl border border-slate-200 p-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t("examDetails.release.releaseOverride", { defaultValue: "Release / override" })}
                </h3>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder={t("examDetails.release.reasonPlaceholder", {
                    defaultValue: "Reason (required to force a release)",
                  })}
                  rows={2}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => void submitRelease(false)}
                    disabled={busy || !readiness.canRelease || hasActiveExamRelease}
                  >
                    {t("examDetails.release.releaseGrades", { defaultValue: "Release grades" })}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void submitRelease(true)}
                    // Force is a deliberate override: it stays available even
                    // when readiness passes, as long as a reason is given.
                    disabled={busy || hasActiveExamRelease}
                  >
                    {t("examDetails.release.forceRelease", { defaultValue: "Force release…" })}
                  </Button>
                </div>
                {hasActiveExamRelease && (
                  <p className="text-xs font-medium text-emerald-700">
                    {t("examDetails.release.alreadyReleased", {
                      defaultValue:
                        "This exam is already released. Revoke the active release below before releasing again.",
                    })}
                  </p>
                )}
                <p className="text-xs text-slate-500">
                  {t("examDetails.release.forceExplanation", {
                    defaultValue:
                      "Force release only shows approved grades (give a reason). Excluded students never see the release.",
                  })}
                </p>
              </section>
            </>
          )}

          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {t("examDetails.release.activeReleases", { defaultValue: "Active releases" })}
            </h3>
            {activeReleases.length === 0 ? (
              <p className="mt-1 text-sm text-slate-500">
                {t("examDetails.release.none", { defaultValue: "None." })}
              </p>
            ) : (
              <div className="mt-1 space-y-2">
                {activeReleases.map((release) => (
                  <div
                    key={release.id}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-100 px-3 py-2 text-sm"
                  >
                    <span className="font-bold text-slate-900">{release.scopeType}</span>
                    <span className="font-mono text-xs text-slate-500">
                      {release.scopeId.slice(0, 8)}…
                    </span>
                    <span className="text-xs text-slate-400">
                      {new Date(release.releasedAt).toLocaleString()}
                      {release.reason ? ` · ${release.reason}` : ""}
                    </span>
                    <span className="ml-auto flex items-center gap-1.5">
                      <input
                        value={revokeReasons[release.id] || ""}
                        onChange={(event) =>
                          setRevokeReasons((prev) => ({
                            ...prev,
                            [release.id]: event.target.value,
                          }))
                        }
                        placeholder={t("examDetails.release.revokeReason", {
                          defaultValue: "Revoke reason",
                        })}
                        className="w-40 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="compact"
                        onClick={() => void revoke(release.id)}
                        disabled={busy}
                        className="text-rose-600 hover:bg-rose-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />{" "}
                        {t("examDetails.release.revoke", { defaultValue: "Revoke" })}
                      </Button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {t("examDetails.release.history", { defaultValue: "History" })}
            </h3>
            {audit.length === 0 ? (
              <p className="mt-1 text-sm text-slate-500">
                {t("examDetails.release.noActivity", { defaultValue: "No release activity yet." })}
              </p>
            ) : (
              <ul className="mt-1 space-y-1 text-xs text-slate-500">
                {audit.slice(0, 20).map((row) => (
                  <li key={row.id}>
                    {new Date(row.createdAt).toLocaleString()} ·{" "}
                    <span className="font-bold text-slate-700">{row.action}</span> · {row.entityType}
                    {row.reason ? ` · ${row.reason}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </FeatureModalShell>
  );
}
