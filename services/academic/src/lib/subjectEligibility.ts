/**
 * Subject stream eligibility for one class-subject pair.
 *
 * The stored SubjectClassStreamScope assignment is the rule; the subject's
 * own default is only a label/seed. No assignment means ALL, so classes that
 * already use a subject never lose access.
 */
import prisma from "./prisma";
import { getSchoolStreamSettings } from "./identityClient";
import {
  isStreamAllowedByScope,
  resolveAssignedSubjectScope,
  type ResolvedSubjectScope,
} from "./subjectStreamScope";
import { studentStreamFor, type StreamStructureCache } from "./streamStructure";

function httpError(message: string, status: number, code: string) {
  return Object.assign(new Error(message), { status, code });
}

export type SubjectAssignment = {
  streamScope: string | null;
  allowAllStudents: boolean;
};

/** Stored assignment for a subject room (exact) or its class group (parent). */
export async function findAssignmentScope(input: {
  schoolId: string;
  subjectId: string;
  classroomId: string;
  classGroupId?: string | null;
  cache?: StreamStructureCache;
}): Promise<SubjectAssignment> {
  const cacheKey = `${input.subjectId}|${input.classroomId}`;
  const cached = input.cache?.subjectAssignments.get(cacheKey);
  if (cached) return cached;
  const ids = [...new Set([input.classroomId, input.classGroupId].filter(Boolean))] as string[];
  const rows = await prisma.subjectClassStreamScope.findMany({
    where: {
      schoolId: input.schoolId,
      subjectId: input.subjectId,
      OR: [
        { classroomId: { in: ids } },
        ...(input.classGroupId ? [{ classGroupId: input.classGroupId }] : []),
      ],
    },
    select: {
      classroomId: true,
      classGroupId: true,
      streamScope: true,
      allowAllStudents: true,
    },
  });
  const exact =
    rows.find((row) => row.classroomId === input.classroomId) ??
    (input.classGroupId
      ? rows.find((row) => row.classGroupId === input.classGroupId)
      : undefined);
  const parent = input.classGroupId
    ? rows.find((row) => row.classroomId === input.classGroupId)
    : undefined;
  const chosen = exact ?? parent ?? null;
  const value: SubjectAssignment = {
    streamScope: chosen?.streamScope ?? null,
    allowAllStudents: Boolean(chosen?.allowAllStudents),
  };
  input.cache?.subjectAssignments.set(cacheKey, value);
  return value;
}

/** Resolve the enforced scope for a classroom (stream, policy and assignment). */
export async function resolveClassroomSubjectScope(input: {
  schoolId: string;
  subjectId?: string | null;
  classroomId?: string | null;
  classGroupId?: string | null;
  classroomStream?: string | null;
  classroomPolicy?: string | null;
  cache?: StreamStructureCache;
}): Promise<ResolvedSubjectScope> {
  const settings =
    input.cache?.settings ?? (await getSchoolStreamSettings(input.schoolId));
  if (input.cache && !input.cache.settings) input.cache.settings = settings;

  const assignment =
    settings.enforcement && input.subjectId && input.classroomId
      ? await findAssignmentScope({
          schoolId: input.schoolId,
          subjectId: input.subjectId,
          classroomId: input.classroomId,
          classGroupId: input.classGroupId,
          cache: input.cache,
        })
      : null;

  return resolveAssignedSubjectScope({
    assignmentScope: assignment?.streamScope ?? null,
    allowAllStudents: assignment?.allowAllStudents ?? false,
    classroomStream: input.classroomStream,
    classroomPolicy: input.classroomPolicy,
    schoolEnforcement: settings.enforcement,
  });
}

/**
 * Throws when a student may not take the subject.
 * STREAM_UNASSIGNED_STUDENT keeps them visible for the "needs stream" queue;
 * SUBJECT_STREAM_MISMATCH is a real exclusion.
 */
export async function assertStudentEligibleForSubject(input: {
  schoolId: string;
  studentId: string;
  subjectId?: string | null;
  classroomId?: string | null;
  classGroupId?: string | null;
  classroomStream?: string | null;
  classroomPolicy?: string | null;
  cache?: StreamStructureCache;
}): Promise<ResolvedSubjectScope> {
  const resolved = await resolveClassroomSubjectScope(input);
  if (!resolved.applies || resolved.allowedStreams === "BOTH" || resolved.exception) {
    return resolved;
  }

  const stream = await studentStreamFor(input.studentId, input.cache);
  if (!stream) {
    throw httpError(
      "Assign a stream to this student before grading this subject.",
      409,
      "STREAM_UNASSIGNED_STUDENT"
    );
  }
  if (!isStreamAllowedByScope(resolved, stream)) {
    throw httpError(
      `This student's ${stream} stream is not eligible for this subject.`,
      403,
      "SUBJECT_STREAM_MISMATCH"
    );
  }
  return resolved;
}
