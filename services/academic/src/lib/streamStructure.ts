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
  /** key: `${subjectId}|${classroomId}` -> stored assignment scope (null = none) */
  subjectAssignments: Map<string, string | null>;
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
 * Throws STREAM_UNASSIGNED_STUDENT when enforcement is on and the student has
 * no stream - grade writes must never guess.
 */
export async function resolveStudentStructure(opts: {
  schoolId: string;
  studentId: string;
  examComponentId: string;
  cache?: StreamStructureCache;
}): Promise<{
  enforcement: boolean;
  stream: StudentStream | null;
  columns: AssessmentStructureColumn[];
}> {
  const settings = await settingsFor(opts.schoolId, opts.cache);
  const component = await prisma.examComponent.findFirst({
    where: { id: opts.examComponentId, schoolId: opts.schoolId },
    select: { gradebookStructure: true, gradebookStructureCustom: true },
  });
  if (!settings.enforcement) {
    const { columns } = resolveEffectiveAssessmentStructure({
      componentStructureRaw: component?.gradebookStructure,
      schoolGradebookConfigRaw: settings.gradebookConfig,
      structureCustom: component?.gradebookStructureCustom,
    });
    return { enforcement: false, stream: null, columns };
  }

  const stream = await studentStreamFor(opts.studentId, opts.cache);
  if (!stream) {
    throw Object.assign(
      new Error("Assign a stream to this student before grading."),
      { status: 409, code: "STREAM_UNASSIGNED_STUDENT" }
    );
  }

  const key = `${opts.examComponentId}:${stream}`;
  let columns = opts.cache?.structures.get(key);
  if (!columns) {
    columns = resolveEffectiveAssessmentStructure({
      componentStructureRaw: component?.gradebookStructure,
      schoolGradebookConfigRaw: settings.gradebookConfig,
      structureCustom: component?.gradebookStructureCustom,
      stream,
    }).columns;
    opts.cache?.structures.set(key, columns);
  }
  return { enforcement: true, stream, columns };
}

/**
 * Reject a structureColumnId that is not active in the student's stream
 * structure. No-op when streams are not enforced or no column is supplied.
 */
export async function assertColumnInStudentStream(opts: {
  schoolId: string;
  studentId: string;
  examComponentId: string;
  structureColumnId?: string | null;
  cache?: StreamStructureCache;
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
    throw Object.assign(
      new Error(
        `Column ${columnId} is not active in this student's ${resolved.stream} structure.`
      ),
      { status: 400, code: "COLUMN_NOT_IN_STREAM" }
    );
  }
}
