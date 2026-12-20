import prisma from "./prisma";
import {
  withAdmissionIdempotency,
  type IdempotencyStore,
} from "../domain/admissionIdempotency";

export * from "../domain/admissionIdempotency";

/** Prisma-backed store for admission mutation idempotency (A-04). */
export const prismaIdempotencyStore: IdempotencyStore = {
  find: (applicationId, action, idempotencyKey) =>
    prisma.admissionMutationIdempotency.findUnique({
      where: {
        applicationId_action_idempotencyKey: { applicationId, action, idempotencyKey },
      },
    }) as any,
  create: (input) => prisma.admissionMutationIdempotency.create({ data: input }) as any,
  complete: async (id, resultJson) => {
    await prisma.admissionMutationIdempotency.update({
      where: { id },
      data: { resultJson: resultJson as any },
    });
  },
  release: async (id) => {
    await prisma.admissionMutationIdempotency.delete({ where: { id } }).catch(() => undefined);
  },
  prune: async (applicationId, olderThan) => {
    await prisma.admissionMutationIdempotency
      .deleteMany({ where: { applicationId, createdAt: { lt: olderThan } } })
      .catch(() => undefined);
  },
};

/** Run a mutation through the Prisma-backed idempotency store. */
export function withPersistedIdempotency<T>(input: {
  schoolId: string;
  applicationId: string;
  action: string;
  key?: string | null;
  execute: () => Promise<T>;
}): Promise<T> {
  return withAdmissionIdempotency({ ...input, store: prismaIdempotencyStore });
}
