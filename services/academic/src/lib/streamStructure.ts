/**
 * Per-student Arts/Science stream structure resolution for grade write paths.
 *
 * The stream is always read from Identity (server-authoritative) - never from
 * the request body. When enforcement is off every helper is a no-op so legacy
 * schools keep their exact behavior.
 */
import prisma from "./prisma";
import {
  getIdentityUser,
  getSchoolStreamSettings,
} from "./identityClient";
import {
  mergeStructureColumns,
  resolveEffectiveAssessmentStructure,
  type AssessmentStructureColumn,
} from "./assessmentStructure";

export type StudentStream = "ARTS" | "SCIENCE";

export function normalizeStream(value: unknown): StudentStream | null {
  const key = String(value ?? "").trim().toUpperCase();
  if (key === "ARTS" || key === "ART") return "ARTS";
  if (key === "SCIENCE" || key === "SCI" || key === "SCIENCES") return "SCIENCE";
  return null;
}

export type StreamStructureCache = {
  settings?: Awaited<ReturnType<typeof getSchoolStreamSettings>>;
  studentStreams: Map<string, StudentStream | null>;
  structures: Map<string, AssessmentStructureColumn[]>;
  /** key: `${subjectId}|${classroomId}` -> stored assignment (scope + exception) */
  subjectAssignments: Map<
    string,
    { streamScope: string | null; allowAllStudents: boolean }
  >;
};

export function createStreamStructureCache(): StreamStructureCache {
  return {
    studentStreams: new Map(),
    structures: new Map(),
    subjectAssignments: new Map(),
  };
}

/**
 * School settings change rarely; a short TTL keeps legacy grade writes from
 * paying an extra Identity round-trip on every cell.
 */
const SETTINGS_TTL_MS = 15_000;
const settingsCache = new Map<
  string,
  { value: Awaited<ReturnType<typeof getSchoolStreamSettings>>; expiresAt: number }
>();

async function settingsFor(
  schoolId: string,
  cache?: StreamStructureCache
) {
  if (cache?.settings) return cache.settings;
  const cached = settingsCache.get(schoolId);
  if (cached && cached.expiresAt > Date.now()) {
    if (cache) cache.settings = cached.value;
    return cached.value;
  }
  const settings = await getSchoolStreamSettings(schoolId);
  settingsCache.set(schoolId, { value: settings, expiresAt: Date.now() + SETTINGS_TTL_MS });
  if (cache) cache.settings = settings;
  return settings;
}

/** The student's stream, reusing a request cache when available. */
export async function studentStreamFor(
  studentId: string,
  cache?: StreamStructureCache
): Promise<StudentStream | null> {
  if (cache?.studentStreams.has(studentId)) {
    return cache.studentStreams.get(studentId) ?? null;
  }
  const user = await getIdentityUser(studentId);
  const stream = normalizeStream(user?.stream);
  cache?.studentStreams.set(studentId, stream);
  return stream;
}

/**
 * Resolve the assessment structure for a student's stream.
 * Throws STREAM_UNASSIGNED_STUDENT when enforcement is on, the subject is
 * stream-scoped, and the student has no stream - grade writes must never guess.
 * For an All-students subject a missing stream falls back to the default
 * structure, and a streamed student accepts both their track and the default.
 */
export async function resolveStudentStructure(opts: {
  schoolId: string;
  studentId: string;
  examComponentId: string;
  cache?: StreamStructureCache;
  /**
   * Whether the subject is restricted to one stream. When false (an
   * All-students subject) a missing student stream is not an error.
   */
  streamScoped?: boolean;
  /**
   * The subject's own structure track. Wins over the student's stream, so an
   * all-students exception keeps the assigned Arts/Science structure.
   */
  structureStream?: StudentStream | null;
}): Promise<{
  enforcement: boolean;
  stream: StudentStream | null;
  columns: AssessmentStructureColumn[];
}> {
  const settings = await settingsFor(opts.schoolId, opts.cache);
  const component = await prisma.examComponent.findFirst({
    where: { id: opts.examComponentId, schoolId: opts.schoolId },
    select: {
      id: true,
      componentType: true,
      shortCode: true,
      gradebookStructure: true,
      gradebookStructureCustom: true,
    },
  });
  const columnsFor = (stream: StudentStream | null, cacheKey: string) => {
    let columns = opts.cache?.structures.get(cacheKey);
    if (!columns) {
      columns = resolveEffectiveAssessmentStructure({
        componentStructureRaw: component?.gradebookStructure,
        schoolGradebookConfigRaw: settings.gradebookConfig,
        structureCustom: component?.gradebookStructureCustom,
        ...(stream ? { stream } : {}),
        componentId: component?.id ?? null,
        componentType: component?.componentType ?? null,
        componentShortCode: component?.shortCode ?? null,
      }).columns;
      opts.cache?.structures.set(cacheKey, columns);
    }
    return columns;
  };
  const defaultKey = `${opts.examComponentId}:__default__`;

  if (!settings.enforcement) {
    return { enforcement: false, stream: null, columns: columnsFor(null, defaultKey) };
  }

  const stream =
    opts.structureStream ?? (await studentStreamFor(opts.studentId, opts.cache));
  if (!stream) {
    if (opts.streamScoped === false) {
      return { enforcement: true, stream: null, columns: columnsFor(null, defaultKey) };
    }
    throw Object.assign(
      new Error("Assign a stream to this student before grading."),
      { status: 409, code: "STREAM_UNASSIGNED_STUDENT" }
    );
  }

  const track = columnsFor(stream, `${opts.examComponentId}:${stream}`);
  if (opts.streamScoped === false && !opts.structureStream) {
    // All-students subject: both the student's track and the default
    // structure are valid, so existing entries and default-template imports
    // are never rejected.
    return {
      enforcement: true,
      stream,
      columns: mergeStructureColumns([track, columnsFor(null, defaultKey)]),
    };
  }
  return { enforcement: true, stream, columns: track };
}

/**
 * Reject a structureColumnId that is not active in the structure that applies
 * to the student. No-op when streams are not enforced or no column is supplied.
 * For an All-students subject both the student's track and the default
 * structure are accepted.
 */
export async function assertColumnInStudentStream(opts: {
  schoolId: string;
  studentId: string;
  examComponentId: string;
  structureColumnId?: string | null;
  cache?: StreamStructureCache;
  /**
   * Whether the subject is restricted to one stream. When false (an
   * All-students subject) both the student's track and the default
   * structure are accepted, and a missing stream is not an error.
   * Defaults to true for backwards compatibility.
   */
  streamScoped?: boolean;
  /**
   * The subject's own structure track. Wins over the student's stream, so an
   * all-students exception validates against the assigned Arts/Science
   * structure instead of the visiting student's track.
   */
  structureStream?: StudentStream | null;
}): Promise<void> {
  if (!opts.structureColumnId) return;
  // Legacy schools: no extra DB/HTTP work on the hot grade-write path.
  const settings = await settingsFor(opts.schoolId, opts.cache);
  if (!settings.enforcement) return;
  const resolved = await resolveStudentStructure(opts);
  const columnId = String(opts.structureColumnId);
  const exists = resolved.columns.some(
    (column) => column.id === columnId && column.isActive !== false
  );
  if (!exists) {
    const scopeLabel = resolved.stream
      ? `${resolved.stream} structure`
      : "gradebook structure";
    const owner = opts.structureStream ? "this subject's" : "this student's";
    throw Object.assign(
      new Error(`Column ${columnId} is not active in ${owner} ${scopeLabel}.`),
      { status: 400, code: "COLUMN_NOT_IN_STREAM" }
    );
  }
}
