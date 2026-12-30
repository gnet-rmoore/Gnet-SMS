/**
 * F-06: bounded retention for the append-only exam audit tables introduced by
 * A-05, A-22 and A-23. Invoked by the hourly sweep in `server.ts`.
 */
import prisma from "./prisma";

export const EXAM_AUDIT_RETENTION_DAYS = Number(process.env.EXAM_AUDIT_RETENTION_DAYS) || 365;

export async function purgeExpiredExamAudits(days = EXAM_AUDIT_RETENTION_DAYS) {
  if (!Number.isFinite(days) || days <= 0) return { purged: 0 };
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const where = { createdAt: { lt: cutoff } };
  const [actions, marks, proctors] = await Promise.all([
    (prisma as any).examAttemptActionAudit.deleteMany({ where }),
    (prisma as any).examAnswerMarkAudit.deleteMany({ where }),
    (prisma as any).examProctorAudit.deleteMany({ where }),
  ]);
  return {
    purged: actions.count + marks.count + proctors.count,
  };
}
