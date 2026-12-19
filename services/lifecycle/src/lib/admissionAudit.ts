import prisma from "./prisma";

export type AdmissionActor = {
  id?: string | null;
  role?: string | null;
  impersonatedBy?: string | null;
  impersonationScope?: string | null;
} | null | undefined;

/**
 * Forward-only admission audit trail. Best effort: audit I/O must never fail the
 * mutation, but a failure is logged loudly.
 */
export async function recordAdmissionEvent(input: {
  schoolId: string;
  applicationId: string;
  fromStage?: string | null;
  toStage: string;
  action: string;
  actor?: AdmissionActor;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await prisma.admissionStageEvent.create({
      data: {
        schoolId: input.schoolId,
        applicationId: input.applicationId,
        fromStage: input.fromStage ?? null,
        toStage: input.toStage,
        action: input.action,
        actorId: input.actor?.id ?? null,
        actorRole: input.actor?.role ?? null,
        metadataJson: (input.metadata ?? undefined) as any,
      },
    });
  } catch (err: any) {
    console.warn("[admission] audit event failed:", err?.message || err);
  }
}
