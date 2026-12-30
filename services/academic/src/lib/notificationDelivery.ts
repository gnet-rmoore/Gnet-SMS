/**
 * A-30 / F-06: bounded, tracked family/staff notification delivery.
 *
 * Every fan-out is capped per batch, records PENDING/SENT/FAILED in
 * `NotificationDeliveryLog`, deduplicates by unique key, and can retry failed
 * deliveries a bounded number of times.
 */
import prisma from "./prisma";
import { notifyInAppManyStrict, type NotifyInAppInput } from "./notifyInApp";

export type TrackedNotification = NotifyInAppInput & {
  entityType: string;
  entityId: string;
};

export const NOTIFICATION_BATCH_SIZE = 100;
export const MAX_NOTIFICATION_ATTEMPTS = 5;

export async function notifyTracked(
  inputs: TrackedNotification[],
  batchSize = NOTIFICATION_BATCH_SIZE
): Promise<{ sent: number; failed: number; skipped: number }> {
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  const unique = new Map<string, TrackedNotification>();
  for (const input of inputs) {
    const key = [
      input.schoolId,
      input.userId,
      input.eventKey,
      input.entityType,
      input.entityId,
    ].join("|");
    if (!unique.has(key)) unique.set(key, input);
  }
  const rows = [...unique.values()];
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const pending: TrackedNotification[] = [];
    for (const input of chunk) {
      const keyFilter = {
        schoolId: input.schoolId,
        userId: input.userId,
        eventKey: input.eventKey,
        entityType: input.entityType,
        entityId: input.entityId,
      };
      try {
        // Never re-send a notification that was already delivered.
        const existing = await (prisma as any).notificationDeliveryLog.findUnique({
          where: { schoolId_userId_eventKey_entityType_entityId: keyFilter },
          select: { status: true },
        });
        if (existing?.status === "SENT") {
          skipped += 1;
          continue;
        }
        await (prisma as any).notificationDeliveryLog.upsert({
          where: { schoolId_userId_eventKey_entityType_entityId: keyFilter },
          create: { ...keyFilter, status: "PENDING", attempts: 1, payload: JSON.stringify(input) },
          update: {
            status: "PENDING",
            attempts: { increment: 1 },
            lastError: null,
            payload: JSON.stringify(input),
          },
        });
        pending.push(input);
      } catch {
        // Logging must never prevent the notification itself.
        pending.push(input);
      }
    }
    if (!pending.length) continue;
    // Delivery keys can vary within one chunk (e.g. per-student admit-card
    // entityId), so group status updates by the full key tuple instead of
    // assuming every row matches pending[0].
    // Each delivery log has a unique (schoolId, userId, eventKey, entityType,
    // entityId) key, so update status by the exact key set of this chunk.
    const statusWhere = {
      OR: pending.map((input) => ({
        schoolId: input.schoolId,
        userId: input.userId,
        eventKey: input.eventKey,
        entityType: input.entityType,
        entityId: input.entityId,
      })),
      status: "PENDING",
    };
    try {
      await notifyInAppManyStrict(pending);
      sent += pending.length;
      await (prisma as any).notificationDeliveryLog
        .updateMany({
          where: statusWhere,
          data: { status: "SENT", lastError: null },
        })
        .catch(() => undefined);
    } catch (err: any) {
      const message = String(err?.message || err).slice(0, 1000);
      failed += pending.length;
      await (prisma as any).notificationDeliveryLog
        .updateMany({
          where: statusWhere,
          data: { status: "FAILED", lastError: message },
        })
        .catch(() => undefined);
      console.warn("[academic notifyTracked] failed:", message);
    }
  }
  return { sent, failed, skipped };
}

/** F-06: bounded retry of failed deliveries; prunes old delivered logs. */
export async function retryFailedNotifications(limit = 200) {
  const rows = await (prisma as any).notificationDeliveryLog.findMany({
    where: { status: "FAILED", attempts: { lt: MAX_NOTIFICATION_ATTEMPTS }, payload: { not: null } },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  let retried = 0;
  for (const row of rows) {
    try {
      const input = JSON.parse(row.payload) as TrackedNotification;
      const result = await notifyTracked([input], 1);
      if (result.sent > 0) retried += 1;
    } catch {
      /* leave for the next sweep */
    }
  }
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const pruned = await (prisma as any).notificationDeliveryLog.deleteMany({
    where: { status: "SENT", createdAt: { lt: cutoff } },
  });
  return { retried, pruned: pruned.count };
}
