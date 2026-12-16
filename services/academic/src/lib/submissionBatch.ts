import prisma from "./prisma";

type SubmissionBatchClient = {
  gradeEntry: {
    findMany: (args: any) => Promise<Array<{ status: string }>>;
  };
  gradeSubmissionBatch: {
    deleteMany: (args: any) => Promise<unknown>;
    updateMany: (args: any) => Promise<unknown>;
  };
};

/**
 * Recompute a submission batch's denormalized status after its entries moved
 * (review, reopen, return, edit). Shared by every grade write path so a batch
 * can never be left lying about its contents.
 *
 * `client` defaults to the global Prisma client. Callers inside a
 * `$transaction` MUST pass the transaction client: the global client runs on
 * another connection, cannot see uncommitted entries and would wrongly treat
 * the batch as empty.
 */
export async function syncSubmissionBatchStatus(
  batchId: string | null | undefined,
  reviewerId?: string,
  client: SubmissionBatchClient = prisma as unknown as SubmissionBatchClient
) {
  if (!batchId) return;
  const entries = await client.gradeEntry.findMany({
    where: { submissionBatchId: batchId },
    select: { status: true },
  });
  if (!entries.length) {
    // Every entry moved to another batch (resubmission/reopen): the empty
    // batch would otherwise sit in the pending queue forever.
    await client.gradeSubmissionBatch.deleteMany({ where: { id: batchId } });
    return;
  }
  const statuses = entries.map((e) => e.status);
  let status = "MIXED";
  if (statuses.every((s) => s === "ACCEPTED")) status = "ACCEPTED";
  else if (statuses.every((s) => s === "REJECTED")) status = "REJECTED";
  else if (statuses.some((s) => s === "SUBMITTED")) status = "SUBMITTED";
  else status = "MIXED";

  await client.gradeSubmissionBatch.updateMany({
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
