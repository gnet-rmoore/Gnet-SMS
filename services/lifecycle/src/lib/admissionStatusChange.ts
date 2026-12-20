import { recordAdmissionEvent, type AdmissionActor } from "./admissionAudit";
import { notifyAdmissionStatusChange } from "./admissionNotifications";

/**
 * One path for a real admission status change (A-27): durable stage event plus
 * parent/staff notification. Every mutation that flips `AdmissionApplication.status`
 * should go through here instead of calling the two pieces separately.
 */
export async function recordStatusChange(input: {
  application: {
    id: string;
    schoolId: string;
    status: string;
    studentName: string;
    applicationNumber?: string | null;
    parentEmail?: string | null;
    studentUserId?: string | null;
  };
  fromStatus: string;
  action: string;
  actor?: AdmissionActor;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const { application, fromStatus } = input;
  if (!application || fromStatus === application.status) return;

  // Fire-and-forget: a slow identity lookup must never delay the mutation.
  void notifyAdmissionStatusChange(application, fromStatus);
  await recordAdmissionEvent({
    schoolId: application.schoolId,
    applicationId: application.id,
    fromStage: fromStatus,
    toStage: application.status,
    action: input.action,
    actor: input.actor,
    metadata: input.metadata,
  });
}
