import { parseApplicationNotes } from "../domain/admissionPolicy";
import { removeStudentSeat } from "./classroomClient";
import { lookupSchoolUserByEmail } from "./identityClient";

type EnrollmentApp = {
  id: string;
  schoolId: string;
  studentUserId?: string | null;
  matchedStudentUserId?: string | null;
  notes?: string | null;
  enrollmentClassroomId?: string | null;
  /** null/undefined = unknown. */
  enrollmentSeatClaimed?: boolean | null;
  /** Membership snapshot taken before the claim; null = unknown. */
  enrollmentSeatWasMember?: boolean | null;
};

async function placeholderStudentId(app: EnrollmentApp): Promise<string | null> {
  try {
    const placeholder = await lookupSchoolUserByEmail(
      app.schoolId,
      `student_${app.id}@placeholder.local`
    );
    return placeholder?.id || null;
  } catch {
    return null;
  }
}

/**
 * Release a seat that an incomplete enrollment may hold. Idempotent: the
 * classroom service treats an absent membership as success.
 *
 * A returning student may already be a member of the room; removing that seat
 * would break their placement. Release rules:
 *  - the claim result says we added it (`enrollmentSeatClaimed === true`) → release;
 *  - the claim result is unknown but the pre-claim snapshot says the student
 *    was not a member → release (any membership now is ours);
 *  - we know the student was already a member → never release;
 *  - nothing is known (legacy row / snapshot failed) → release only the
 *    deterministic placeholder account this enrollment creates.
 */
export async function releaseEnrollmentSeat(app: EnrollmentApp): Promise<number> {
  const classroomId = String(app.enrollmentClassroomId || "").trim();
  if (!classroomId) return 0;
  if (app.enrollmentSeatClaimed === false) return 0;
  if (app.enrollmentSeatClaimed !== true && app.enrollmentSeatWasMember === true) return 0;

  const placeholderId = await placeholderStudentId(app);
  const ids = new Set<string>();
  const notes = parseApplicationNotes(app.notes);
  for (const candidate of [
    app.studentUserId,
    app.matchedStudentUserId,
    notes.existingStudentUserId,
    placeholderId,
  ]) {
    if (candidate) ids.add(String(candidate));
  }

  const mayReleaseAll =
    app.enrollmentSeatClaimed === true || app.enrollmentSeatWasMember === false;
  const targets = mayReleaseAll ? [...ids] : placeholderId ? [placeholderId] : [];

  let released = 0;
  for (const userId of targets) {
    try {
      await removeStudentSeat(classroomId, userId);
      released += 1;
    } catch (err: any) {
      console.warn("[lifecycle] enrollment seat release failed:", err?.message || err);
    }
  }
  return released;
}
