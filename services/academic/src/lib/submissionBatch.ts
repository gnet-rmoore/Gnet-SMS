import prisma from "./prisma";

/**
 * Recompute a submission batch's denormalized status after its entries moved
 * (review, reopen, return, edit). Shared by every grade write path so a batch
 * can never be left lying about its contents.
 */
export async function syncSubmissionBatchStatus(
  batchId: string | null | undefined,
  reviewerId?: string
) {
  if (!batchId) return;
  const entries = await prisma.gradeEntry.findMany({
    where: { submissionBatchId: batchId },
    select: { status: true },
  });
  if (!entries.length) {
    // Every entry moved to another batch (resubmission/reopen): the empty
    // batch would otherwise sit in the pending queue forever.
    await prisma.gradeSubmissionBatch.deleteMany({ where: { id: batchId } });
    return;
  }
  const statuses = entries.map((e) => e.status);
  let status = "MIXED";
  if (statuses.every((s) => s === "ACCEPTED")) status = "ACCEPTED";
  else if (statuses.every((s) => s === "REJECTED")) status = "REJECTED";
  else if (statuses.some((s) => s === "SUBMITTED")) status = "SUBMITTED";
  else status = "MIXED";

  await prisma.gradeSubmissionBatch.updateMany({
    where: { id: batchId },
    data: {
      status,
      ...(reviewerId && status !== "SUBMITTED"
        ? { reviewedBy: reviewerId, reviewedAt: new Date() }
        : {}),
      gradeCount: entries.length,
    },
  });
}
