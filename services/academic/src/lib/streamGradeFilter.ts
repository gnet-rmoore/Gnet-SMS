/**
 * Stream eligibility for documents (Grade Sheet / Report Card).
 *
 * A subject assigned to Arts never appears on a Science learner's document
 * (and vice versa). The class-subject exception (allowAllStudents) keeps it,
 * stream enforcement off keeps everything, and a learner without a stream
 * keeps everything - a missing stream must never hide marks.
 */
import { getClassroomById } from "./classroomClient";
import { getSchoolStreamSettings } from "./identityClient";
import { resolveClassroomSubjectScope } from "./subjectEligibility";
import { keepsSubjectForStream } from "./subjectStreamScope";
import { createStreamStructureCache, type StreamStructureCache } from "./streamStructure";

export type StreamFilterableGrade = {
  subjectId: string;
  classId: string;
};

export async function filterGradesForStudentStream<
  T extends StreamFilterableGrade,
>(input: {
  schoolId: string;
  studentStream?: string | null;
  entries: T[];
  cache?: StreamStructureCache;
}): Promise<T[]> {
  if (!input.entries.length) return input.entries;
  const cache = input.cache ?? createStreamStructureCache();
  const settings =
    cache.settings ??
    (cache.settings = await getSchoolStreamSettings(input.schoolId));
  // Streams off: every subject stays for everyone, exactly as before.
  if (!settings.enforcement) return input.entries;
  const rooms = new Map<
    string,
    Awaited<ReturnType<typeof getClassroomById>> | null
  >();
  const decisions = new Map<string, boolean>();
  const kept: T[] = [];
  for (const entry of input.entries) {
    const key = `${entry.subjectId}|${entry.classId}`;
    let allowed = decisions.get(key);
    if (allowed === undefined) {
      let room = rooms.get(entry.classId);
      if (room === undefined) {
        room = await getClassroomById(entry.classId).catch(() => null);
        rooms.set(entry.classId, room);
      }
      const scope = await resolveClassroomSubjectScope({
        schoolId: input.schoolId,
        subjectId: entry.subjectId,
        classroomId: entry.classId,
        classGroupId: room?.parentClassroomId ?? null,
        classroomStream: room?.stream ?? null,
        classroomPolicy: (room as any)?.streamPolicy ?? null,
        cache,
      });
      allowed = keepsSubjectForStream(scope, input.studentStream);
      decisions.set(key, allowed);
    }
    if (allowed) kept.push(entry);
  }
  return kept;
}
