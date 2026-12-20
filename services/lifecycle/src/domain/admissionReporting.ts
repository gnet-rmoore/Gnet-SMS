/** Pure helpers for admissions funnel / CSV (no Prisma). */

export const FUNNEL_STATUSES = [
  "PENDING",
  "UNDER_REVIEW",
  "WAITLISTED",
  "APPROVED",
  "FEE_PENDING",
  "DOCS_PENDING",
  "ENROLLED",
  "REJECTED",
  "WITHDRAWN",
] as const;

export type FunnelStatus = (typeof FUNNEL_STATUSES)[number];

export function countByStatus(applications: { status?: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const s of FUNNEL_STATUSES) counts[s] = 0;
  for (const app of applications) {
    const status = String(app.status || "PENDING");
    counts[status] = (counts[status] || 0) + 1;
  }
  return counts;
}

function csvEscape(value: unknown): string {
  let s = value == null ? "" : String(value);
  // Neutralize spreadsheet formulas (=, +, -, @, tab, CR) from applicant-controlled text.
  if (/^[=+\-@\t\r]/.test(s.trimStart())) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function applicationsToCsv(
  applications: Array<Record<string, any>>,
  columns: Array<{ key: string; header: string }> = [
    { key: "applicationNumber", header: "Application #" },
    { key: "studentName", header: "Student" },
    { key: "parentName", header: "Guardian" },
    { key: "parentEmail", header: "Guardian Email" },
    { key: "parentPhone", header: "Guardian Phone" },
    { key: "gradeLevelName", header: "Grade" },
    { key: "status", header: "Status" },
    { key: "source", header: "Source" },
    { key: "appliedAt", header: "Applied At" },
  ]
): string {
  const header = columns.map((c) => csvEscape(c.header)).join(",");
  const rows = applications.map((app) =>
    columns
      .map((c) => {
        let v = app[c.key];
        if (c.key === "appliedAt" && v) {
          try {
            v = new Date(v).toISOString();
          } catch {
            /* keep raw */
          }
        }
        if (c.key === "gradeLevelName" && !v && app.gradeLevel?.name) v = app.gradeLevel.name;
        return csvEscape(v);
      })
      .join(",")
  );
  return [header, ...rows].join("\n");
}

export type StageEventRow = {
  applicationId: string;
  toStage: string;
  createdAt: Date | string;
};

export type StageMetric = { samples: number; averageMs: number };
export type StageAgeMetric = { count: number; averageMs: number; oldestMs: number };

/**
 * Time spent per admission stage, from the stage-event trail (A-04/A-27).
 * `completed` averages finished segments; `current` covers applications still
 * sitting in a stage (average and oldest age).
 */
export function computeStageMetrics(
  events: StageEventRow[],
  now: Date = new Date()
): { completed: Record<string, StageMetric>; current: Record<string, StageAgeMetric> } {
  const byApplication = new Map<string, { stage: string; at: number }[]>();
  for (const event of events) {
    const at = new Date(event.createdAt).getTime();
    if (!Number.isFinite(at)) continue;
    const list = byApplication.get(event.applicationId) ?? [];
    list.push({ stage: String(event.toStage || "UNKNOWN"), at });
    byApplication.set(event.applicationId, list);
  }

  const completed = new Map<string, { total: number; samples: number }>();
  const current = new Map<string, { total: number; count: number; oldest: number }>();
  // A last event in a terminal stage is a finished journey, not an age.
  const terminal = new Set(["ENROLLED", "REJECTED", "WITHDRAWN"]);

  for (const list of byApplication.values()) {
    list.sort((a, b) => a.at - b.at);
    for (let i = 0; i < list.length; i += 1) {
      const stage = list[i].stage;
      const isLast = i === list.length - 1;
      const end = isLast ? now.getTime() : list[i + 1].at;
      const duration = Math.max(0, end - list[i].at);
      if (isLast) {
        if (terminal.has(stage)) continue;
        const age = current.get(stage) ?? { total: 0, count: 0, oldest: 0 };
        age.total += duration;
        age.count += 1;
        age.oldest = Math.max(age.oldest, duration);
        current.set(stage, age);
      } else {
        const bucket = completed.get(stage) ?? { total: 0, samples: 0 };
        bucket.total += duration;
        bucket.samples += 1;
        completed.set(stage, bucket);
      }
    }
  }

  return {
    completed: Object.fromEntries(
      [...completed].map(([stage, b]) => [
        stage,
        { samples: b.samples, averageMs: Math.round(b.total / b.samples) },
      ])
    ),
    current: Object.fromEntries(
      [...current].map(([stage, b]) => [
        stage,
        { count: b.count, averageMs: Math.round(b.total / b.count), oldestMs: b.oldest },
      ])
    ),
  };
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const MAX_RATE_BUCKETS = 10_000;

function pruneRateBuckets(now: number) {
  if (rateBuckets.size < MAX_RATE_BUCKETS) return;
  for (const [key, bucket] of rateBuckets) {
    if (now > bucket.resetAt) rateBuckets.delete(key);
  }
  // Still full: drop oldest entries so public traffic cannot grow memory without bound.
  while (rateBuckets.size >= MAX_RATE_BUCKETS) {
    const oldest = rateBuckets.keys().next().value;
    if (oldest === undefined) break;
    rateBuckets.delete(oldest);
  }
}

/**
 * Fixed-window in-memory limiter. Per process only: in a multi-replica
 * deployment the effective limit is `limit * replicas`, and it resets on
 * restart. Replace with a shared store (Redis/Postgres) when available.
 */
export function allowRequest(key: string, limit = 15, windowMs = 60_000): boolean {
  const now = Date.now();
  pruneRateBuckets(now);
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/** In-memory IP rate limit for public apply. Returns true if allowed. */
export function allowPublicApply(ip: string, limit = 15, windowMs = 60_000): boolean {
  return allowRequest(`apply:${ip || "unknown"}`, limit, windowMs);
}

/** Test helper */
export function _resetPublicApplyRateLimit() {
  rateBuckets.clear();
}
