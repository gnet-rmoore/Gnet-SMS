/**
 * Explicit grade release / revoke workflow.
 *
 * A GradeScopeRelease row is the source of truth for family visibility; the
 * Exam.isGradesReleased flag is only a denormalized mirror for old callers.
 */
import prisma from "../lib/prisma";
import { getClassroomMembers } from "../lib/classroomClient";
import {
  getIdentityUsersByIds,
  getSchoolStreamSettings,
  getStudentParentIds,
} from "../lib/identityClient";
import { notifyInAppMany } from "../lib/notifyInApp";
import { notifyTracked } from "../lib/notificationDelivery";
import { isGradeVisibleToFamily } from "../lib/gradeVisibility";
import { resolveEffectiveAssessmentStructure } from "../lib/assessmentStructure";
import { resolveReleaseScopes } from "../lib/gradeReleaseScopes";
import { normalizeStream } from "../lib/streamStructure";
import { invalidateGradeReviewReports } from "./gradeReviewReportService";

export type ReleaseUser = {
  id: string;
  schoolId: string;
  role: string;
  capabilities?: string[] | null;
};

type ReleaseInput = {
  scopeType?: "EXAM" | "COMPONENT" | "PERIOD";
  scopeId?: string;
  classId?: string | null;
  subjectId?: string | null;
  force?: boolean;
  excludeStudentIds?: string[];
  reason?: string;
  /** For EXAM scope, also release the linked ExamComponent (default true). */
  includeComponent?: boolean;
};

const ADMIN_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"]);

function httpError(message: string, status: number, code?: string) {
  const err: any = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

/** Prisma Json columns cannot store Date instances; keep audit payloads plain. */
function jsonSafe(value: unknown): any {
  return value == null ? null : JSON.parse(JSON.stringify(value));
}

function assertCanRelease(user: ReleaseUser) {
  if (user.capabilities?.includes("action.grades.release")) return;
  if (!ADMIN_ROLES.has(user.role)) {
    throw httpError("Only school leadership can release grades", 403);
  }
}

function normalizeScopeType(value: unknown): "EXAM" | "COMPONENT" | "PERIOD" {
  const type = String(value || "EXAM").toUpperCase();
  return type === "COMPONENT" || type === "PERIOD" ? type : "EXAM";
}

const scopeKey = (scopeType: string, scopeId: string) => `grade-release:${scopeType}:${scopeId}`;

async function lockScopes(tx: any, scopes: Array<{ scopeType: string; scopeId: string }>) {
  const keys = [...new Set(scopes.map((scope) => scopeKey(scope.scopeType, scope.scopeId)))].sort();
  for (const key of keys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
}

async function componentIdsForScope(
  tx: any,
  schoolId: string,
  exam: any,
  scopeType: string,
  scopeId: string
): Promise<string[]> {
  if (scopeType === "EXAM") return exam.examComponentId ? [exam.examComponentId] : [];
  if (scopeType === "COMPONENT") return [scopeId];
  if (scopeType === "PERIOD") {
    const rows = await tx.examComponent.findMany({
      where: { schoolId, periodId: scopeId },
      select: { id: true },
    });
    return rows.map((row: { id: string }) => row.id);
  }
  return [];
}

/**
 * Every scope whose release keeps an exam's grades visible: the exam row, its
 * component and the component's period. Used to revoke the full set and to
 * decide when the Exam mirror may be cleared (G-06).
 */
async function examMirrorScopes(
  tx: any,
  exam: { id: string; examComponentId?: string | null }
): Promise<{
  scopes: Array<{ scopeType: string; scopeId: string }>;
  periodId: string | null;
}> {
  const scopes: Array<{ scopeType: string; scopeId: string }> = [
    { scopeType: "EXAM", scopeId: exam.id },
  ];
  let periodId: string | null = null;
  if (exam.examComponentId) {
    scopes.push({ scopeType: "COMPONENT", scopeId: exam.examComponentId });
    const component = await tx.examComponent.findUnique({
      where: { id: exam.examComponentId },
      select: { periodId: true },
    });
    periodId = component?.periodId ?? null;
    if (periodId) scopes.push({ scopeType: "PERIOD", scopeId: periodId });
  }
  return { scopes, periodId };
}

export type ReleaseReadiness = {
  examId: string;
  scopeType: string;
  scopeId: string;
  componentIds: string[];
  counts: Record<string, number>;
  blockers: Array<{ code: string; count: number; message: string }>;
  canRelease: boolean;
  students: Array<{
    studentId: string;
    name?: string;
    accepted: number;
    pending: number;
    rejected: number;
    drafts: number;
    /** Missing structure cells, when the scope allows computing them. */
    missing?: number;
  }>;
  teachers: Array<{ teacherId: string; name?: string; submitted: number; pending: number }>;
  /** Roster size when the scope has a class, null when it could not be checked. */
  rosterSize?: number | null;
  /** Students on the roster with no grade rows at all. */
  missingStudents?: number;
  /** Expected grade cells (roster × active structure columns), when computable. */
  expectedCells?: number | null;
  /** Cells with no entry for their student/column. */
  missingCells?: number;
};

async function computeReadiness(
  tx: any,
  schoolId: string,
  examId: string,
  scopeType: string,
  scopeId: string,
  filters: {
    classId?: string | null;
    subjectId?: string | null;
    includeComponent?: boolean;
  } = {}
): Promise<ReleaseReadiness> {
  const exam = await tx.exam.findFirst({ where: { id: examId, schoolId } });
  if (!exam) throw httpError("Exam not found", 404);
  // Readiness evaluates exactly the scopes a release of this request writes.
  const scopes = resolveReleaseScopes(exam, scopeType, scopeId, {
    includeComponent: filters.includeComponent,
  });
  const companionComponentId =
    scopes.find((scope) => scope.scopeType === "COMPONENT")?.scopeId ?? null;
  const componentIds = await componentIdsForScope(
    tx,
    schoolId,
    exam,
    scopeType,
    scopeId
  );
  if (companionComponentId && !componentIds.includes(companionComponentId)) {
    componentIds.push(companionComponentId);
  }

  const or: any[] = [];
  if (scopeType === "EXAM") {
    or.push({ examId });
    // Component-only marks count when the companion release is part of this
    // request (the default); otherwise they are neither released nor blocking.
    if (companionComponentId && componentIds.length) {
      or.push({ examId: null, examComponentId: { in: componentIds } });
    }
  } else if (componentIds.length) {
    or.push({ examComponentId: { in: componentIds } });
  }
  const entries: any[] = or.length
    ? await tx.gradeEntry.findMany({
        where: {
          schoolId,
          ...(filters.classId ? { classId: filters.classId } : {}),
          ...(filters.subjectId ? { subjectId: filters.subjectId } : {}),
          OR: or,
        },
        select: {
          id: true,
          studentId: true,
          status: true,
          enteredBy: true,
          examComponentId: true,
          examId: true,
          structureColumnId: true,
        },
      })
    : [];

  const counts: Record<string, number> = {
    DRAFT: 0,
    SUBMITTED: 0,
    ACCEPTED: 0,
    REJECTED: 0,
    RELEASED: 0,
    OTHER: 0,
  };
  const studentMap = new Map<string, ReleaseReadiness["students"][number]>();
  const teacherMap = new Map<string, ReleaseReadiness["teachers"][number]>();
  for (const entry of entries) {
    const status = String(entry.status || "").toUpperCase();
    if (status in counts) counts[status] += 1;
    else counts.OTHER += 1;

    const student = studentMap.get(entry.studentId) || {
      studentId: entry.studentId,
      accepted: 0,
      pending: 0,
      rejected: 0,
      drafts: 0,
    };
    if (status === "ACCEPTED" || status === "RELEASED") student.accepted += 1;
    else if (status === "SUBMITTED") student.pending += 1;
    else if (status === "REJECTED") student.rejected += 1;
    else student.drafts += 1;
    studentMap.set(entry.studentId, student);

    if (entry.enteredBy) {
      const teacher = teacherMap.get(entry.enteredBy) || {
        teacherId: entry.enteredBy,
        submitted: 0,
        pending: 0,
      };
      if (status === "SUBMITTED") teacher.submitted += 1;
      else if (status === "DRAFT") teacher.pending += 1;
      teacherMap.set(entry.enteredBy, teacher);
    }
  }

  const blockers: ReleaseReadiness["blockers"] = [];
  if (!entries.length) {
    blockers.push({ code: "NO_GRADES", count: 0, message: "There are no grades in this scope" });
  }
  if (counts.SUBMITTED) {
    blockers.push({
      code: "UNREVIEWED",
      count: counts.SUBMITTED,
      message: `${counts.SUBMITTED} submitted grade(s) still need review`,
    });
  }
  if (counts.DRAFT) {
    blockers.push({
      code: "UNSUBMITTED",
      count: counts.DRAFT,
      message: `${counts.DRAFT} draft grade(s) were never submitted`,
    });
  }
  if (counts.REJECTED) {
    blockers.push({
      code: "REJECTED",
      count: counts.REJECTED,
      message: `${counts.REJECTED} grade(s) were returned and not resubmitted`,
    });
  }

  // Roster completeness: flag students who have no grade rows at all. (Partial
  // rows per structure column are not detected without the full structure.)
  let rosterSize: number | null = null;
  let rosterMemberIds: string[] = [];
  const rosterClassId = filters.classId || exam.classId;
  if (rosterClassId) {
    try {
      const members = await getClassroomMembers(rosterClassId, "STUDENT");
      rosterSize = members.length;
      rosterMemberIds = members.map((member) => member.userId);
      for (const member of members) {
        if (!studentMap.has(member.userId)) {
          studentMap.set(member.userId, {
            studentId: member.userId,
            accepted: 0,
            pending: 0,
            rejected: 0,
            drafts: 0,
          });
        }
      }
    } catch {
      rosterSize = null;
    }
  }
  const missingStudents =
    rosterSize == null
      ? 0
      : [...studentMap.values()].filter(
          (student) =>
            student.accepted + student.pending + student.rejected + student.drafts === 0
        ).length;
  if (missingStudents > 0) {
    blockers.push({
      code: "MISSING_STUDENTS",
      count: missingStudents,
      message: `${missingStudents} student(s) on the roster have no grades yet`,
    });
  }

  // Structure completeness: roster × active columns for this student's stream.
  // Period scopes are skipped (they span several components with structures).
  let expectedCells: number | null = null;
  let missingCells = 0;
  const structureComponentId =
    scopeType === "COMPONENT" ? scopeId : scopeType === "EXAM" ? exam.examComponentId : null;
  if (rosterMemberIds.length && structureComponentId) {
    try {
      const [users, streamSettings, component] = await Promise.all([
        getIdentityUsersByIds(rosterMemberIds),
        getSchoolStreamSettings(schoolId),
        tx.examComponent.findUnique({
          where: { id: structureComponentId },
          select: { gradebookStructure: true, gradebookStructureCustom: true },
        }),
      ]);
      const columnCache = new Map<string, string[]>();
      const columnsFor = (stream: string | null): string[] => {
        const key = stream || "__default__";
        let columns = columnCache.get(key);
        if (!columns) {
          columns = resolveEffectiveAssessmentStructure({
            componentStructureRaw: component?.gradebookStructure ?? null,
            schoolGradebookConfigRaw: streamSettings.gradebookConfig,
            structureCustom: component?.gradebookStructureCustom === true,
            stream: streamSettings.enforcement ? stream : null,
            componentId: component?.id ?? null,
            componentType: component?.componentType ?? null,
            componentShortCode: component?.shortCode ?? null,
          })
            .columns.filter((column) => column.isActive !== false)
            .map((column) => column.id);
          columnCache.set(key, columns);
        }
        return columns;
      };
      const enteredByStudent = new Map<string, Set<string>>();
      for (const entry of entries) {
        const set = enteredByStudent.get(entry.studentId) || new Set<string>();
        // Legacy rows have no column: count them as covering one cell.
        set.add(entry.structureColumnId || "__legacy__");
        enteredByStudent.set(entry.studentId, set);
      }
      expectedCells = 0;
      for (const memberId of rosterMemberIds) {
        const stream = normalizeStream(users.get(memberId)?.stream);
        const columns = columnsFor(stream);
        expectedCells += columns.length;
        const got = enteredByStudent.get(memberId) || new Set<string>();
        const covered = new Set([...got].filter((id) => id !== "__legacy__"));
        let missing = columns.filter((id) => !covered.has(id)).length;
        if (got.has("__legacy__") && missing > 0) missing -= 1;
        missingCells += missing;
        const student = studentMap.get(memberId);
        if (student) student.missing = missing;
      }
      if (missingCells > 0) {
        blockers.push({
          code: "MISSING_CELLS",
          count: missingCells,
          message: `${missingCells} of ${expectedCells} grade cell(s) are missing`,
        });
      }
    } catch {
      expectedCells = null;
      missingCells = 0;
    }
  }

  // Human-readable names for the release panel (best effort).
  const peopleIds = [...new Set([...studentMap.keys(), ...teacherMap.keys()])];
  if (peopleIds.length) {
    try {
      const users = await getIdentityUsersByIds(peopleIds);
      for (const [id, person] of studentMap) person.name = users.get(id)?.name || "";
      for (const [id, person] of teacherMap) person.name = users.get(id)?.name || "";
    } catch {
      /* names are cosmetic */
    }
  }

  return {
    examId,
    scopeType,
    scopeId,
    componentIds,
    rosterSize,
    missingStudents,
    expectedCells,
    missingCells,
    counts,
    blockers,
    canRelease: entries.length > 0 && blockers.length === 0,
    students: [...studentMap.values()].sort((a, b) => a.studentId.localeCompare(b.studentId)),
    teachers: [...teacherMap.values()].sort((a, b) => a.teacherId.localeCompare(b.teacherId)),
  };
}

/**
 * A-25: family notifications use the exact same persisted release rows and
 * `isGradeVisibleToFamily` resolver as the grades API, then record delivery
 * status in bounded batches (A-30 / F-06).
 */
async function notifyFamilies(
  exam: any,
  componentIds: string[],
  excludedStudentIds: string[],
  filters: { classId?: string | null; subjectId?: string | null } = {},
  releaseId?: string
) {
  const or: any[] = [{ examId: exam.id }];
  if (componentIds.length) {
    or.push({ examId: null, examComponentId: { in: componentIds } });
  }
  const entries = await prisma.gradeEntry.findMany({
    where: {
      schoolId: exam.schoolId,
      status: { in: ["ACCEPTED", "RELEASED"] },
      ...(filters.classId ? { classId: filters.classId } : {}),
      ...(filters.subjectId ? { subjectId: filters.subjectId } : {}),
      OR: or,
    },
    select: {
      studentId: true,
      classId: true,
      subjectId: true,
      examComponentId: true,
      status: true,
    },
  });
  const excluded = new Set(excludedStudentIds);
  const studentIds = [
    ...new Set(entries.map((entry) => entry.studentId).filter(Boolean)),
  ].filter((id) => !excluded.has(id));
  if (!studentIds.length) return;

  const [releases, components] = await Promise.all([
    gradeReleaseService.releasesForStudents(studentIds, exam.schoolId),
    prisma.examComponent.findMany({
      where: { id: { in: entries.map((row) => row.examComponentId).filter(Boolean) as string[] } },
      select: { id: true, periodId: true },
    }),
  ]);
  const periodByComponent = new Map(components.map((row) => [row.id, row.periodId]));
  const visibleStudents = new Set(
    entries
      .filter((entry) => !excluded.has(entry.studentId))
      .filter((entry) =>
        isGradeVisibleToFamily(
          {
            studentId: entry.studentId,
            schoolId: exam.schoolId,
            classId: entry.classId ?? exam.classId,
            subjectId: entry.subjectId ?? exam.subjectId,
            examId: exam.id,
            examComponentId: entry.examComponentId,
            periodId: entry.examComponentId
              ? periodByComponent.get(entry.examComponentId) ?? null
              : null,
            status: entry.status,
          },
          releases
        )
      )
      .map((entry) => entry.studentId)
  );
  const payloads: any[] = [];
  for (const studentId of visibleStudents) {
    const recipients = new Set<string>([studentId]);
    const parentIds = await getStudentParentIds(studentId).catch(() => [] as string[]);
    for (const parentId of parentIds) recipients.add(parentId);
    for (const userId of recipients) {
      payloads.push({
        schoolId: exam.schoolId,
        userId,
        eventKey: "GRADE_RELEASED",
        title: "Grades released",
        body: `Results for ${exam.title || "an exam"} are now available.`,
        href: `/grades/${studentId}`,
        meta: { examId: exam.id, studentId },
        entityType: "GRADE_SCOPE_RELEASE",
        entityId: releaseId || exam.id,
      });
    }
  }
  if (payloads.length) {
    const delivery = await notifyTracked(payloads);
    if (delivery.failed > 0) {
      console.warn(`[academic] GRADE_RELEASED delivery failed for ${delivery.failed} recipient(s)`);
    }
  }
}

export const gradeReleaseService = {
  /** Active releases for one student (for the visibility resolver). */
  async releasesForStudent(studentId: string, schoolId?: string) {
    return (prisma as any).gradeScopeRelease.findMany({
      where: {
        ...(schoolId ? { schoolId } : {}),
        status: "RELEASED",
        OR: [{ studentId: null }, { studentId }],
      },
    });
  },

  /** One query (per 500 ids) for a roster page: global + per-student releases. */
  async releasesForStudents(studentIds: string[], schoolId?: string) {
    const ids = [...new Set(studentIds.filter(Boolean))];
    if (!ids.length) return [];
    const rows: any[] = [];
    for (let index = 0; index < ids.length; index += 500) {
      const chunk = ids.slice(index, index + 500);
      rows.push(
        ...(await (prisma as any).gradeScopeRelease.findMany({
          where: {
            ...(schoolId ? { schoolId } : {}),
            status: "RELEASED",
            OR: [{ studentId: null }, { studentId: { in: chunk } }],
          },
        }))
      );
    }
    // Global releases come back once per chunk; keep one row per release id.
    return [...new Map(rows.map((row) => [row.id, row])).values()];
  },

  async listReleases(schoolId: string, opts?: { examId?: string; limit?: number }) {
    const limit = Math.min(200, Math.max(1, Number(opts?.limit) || 50));
    const where: any = { schoolId };
    if (opts?.examId) {
      const exam = await prisma.exam.findFirst({
        where: { id: opts.examId, schoolId },
        select: { examComponentId: true },
      });
      where.OR = [
        { scopeType: "EXAM", scopeId: opts.examId },
        ...(exam?.examComponentId
          ? [{ scopeType: "COMPONENT", scopeId: exam.examComponentId }]
          : []),
      ];
    }
    return (prisma as any).gradeScopeRelease.findMany({
      where,
      orderBy: { releasedAt: "desc" },
      take: limit,
    });
  },

  async listAudit(schoolId: string, opts?: { limit?: number }) {
    const limit = Math.min(200, Math.max(1, Number(opts?.limit) || 50));
    return (prisma as any).gradeAudit.findMany({
      where: { schoolId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  },

  async readiness(
    user: ReleaseUser,
    examId: string,
    opts?: {
      scopeType?: string;
      scopeId?: string;
      classId?: string | null;
      subjectId?: string | null;
      /** Same default as release: EXAM scope includes its component unless false. */
      includeComponent?: boolean;
    }
  ) {
    assertCanRelease(user);
    const scopeType = normalizeScopeType(opts?.scopeType);
    const scopeId = String(opts?.scopeId || (scopeType === "EXAM" ? examId : ""));
    if (!scopeId) throw httpError("scopeId is required", 400);
    return computeReadiness(prisma as any, user.schoolId, examId, scopeType, scopeId, {
      classId: opts?.classId,
      subjectId: opts?.subjectId,
      includeComponent: opts?.includeComponent,
    });
  },

  async release(user: ReleaseUser, examId: string, input: ReleaseInput) {
    assertCanRelease(user);
    const scopeType = normalizeScopeType(input.scopeType);
    const scopeId = String(input.scopeId || (scopeType === "EXAM" ? examId : ""));
    if (!scopeId) throw httpError("scopeId is required", 400);
    const force = Boolean(input.force);
    const reason = String(input.reason || "").trim();
    if (force && reason.length < 10) {
      throw httpError("A reason (10+ characters) is required to force a release", 400);
    }
    const excludedStudentIds = [...new Set(input.excludeStudentIds || [])];

    const result = await prisma.$transaction(async (tx) => {
      const exam = await tx.exam.findFirst({ where: { id: examId, schoolId: user.schoolId } });
      if (!exam) throw httpError("Exam not found", 404);
      if (scopeType === "EXAM" && exam.endDate && new Date(exam.endDate) > new Date() && !force) {
        throw httpError(
          "The exam has not ended yet. Release after the sitting, or force with a reason.",
          409,
          "EXAM_NOT_ENDED"
        );
      }
      // Releasing an exam releases its assessment component too (narrowed to
      // the exam audience), otherwise the component-column grades teachers
      // actually entered would stay hidden. Readiness below evaluates the same
      // scopes, so what is checked is exactly what is written.
      // Pass includeComponent: false to release only the exam-linked rows.
      const scopes = resolveReleaseScopes(exam, scopeType, scopeId, {
        includeComponent: input.includeComponent,
      });
      await lockScopes(tx, scopes);

      const readiness = await computeReadiness(tx, user.schoolId, examId, scopeType, scopeId, {
        classId: input.classId,
        subjectId: input.subjectId,
        includeComponent: input.includeComponent,
      });
      if (!readiness.canRelease && !force) {
        throw Object.assign(
          httpError("Some grades are not approved yet", 409, "NOT_READY_TO_RELEASE"),
          { readiness }
        );
      }

      const created: any[] = [];
      for (const scope of scopes) {
        // The companion component release is narrowed to this exam's audience.
        const isCompanion = scopeType === "EXAM" && scope.scopeType === "COMPONENT";
        const scopeClassId = isCompanion
          ? input.classId ?? exam.classId ?? null
          : input.classId || null;
        const scopeSubjectId = isCompanion
          ? input.subjectId ?? exam.subjectId ?? null
          : input.subjectId || null;
        await (tx as any).gradeScopeRelease.updateMany({
          where: {
            schoolId: user.schoolId,
            scopeType: scope.scopeType,
            scopeId: scope.scopeId,
            status: "RELEASED",
            classId: scopeClassId,
            subjectId: scopeSubjectId,
            studentId: null,
          },
          data: {
            status: "REVOKED",
            revokedAt: new Date(),
            revokedById: user.id,
            revokeReason: "Superseded by a new release",
          },
        });
        created.push(
          await (tx as any).gradeScopeRelease.create({
            data: {
              schoolId: user.schoolId,
              scopeType: scope.scopeType,
              scopeId: scope.scopeId,
              classId: scopeClassId,
              subjectId: scopeSubjectId,
              excludedStudentIds,
              reason: reason || null,
              releasedById: user.id,
              // Compact snapshot: the full student list would bloat every row.
              snapshot: {
                counts: readiness.counts,
                blockers: readiness.blockers,
                canRelease: readiness.canRelease,
                rosterSize: readiness.rosterSize ?? null,
                missingStudents: readiness.missingStudents ?? 0,
                componentIds: readiness.componentIds,
              },
            },
          })
        );
      }
      let releasedExam = exam;
      if (scopeType === "EXAM") {
        releasedExam = await (tx as any).exam.update({
          where: { id: examId },
          data: { isGradesReleased: true, releasedAt: new Date(), releasedById: user.id },
        });
      }
      await (tx as any).gradeAudit.create({
        data: {
          schoolId: user.schoolId,
          actorId: user.id,
          action: "RELEASE",
          entityType: "Exam",
          entityId: examId,
          after: {
            scopes,
            excludedStudentIds,
            force,
            reason,
            classId: input.classId || null,
            subjectId: input.subjectId || null,
          },
          reason: reason || null,
        },
      });
      return { created, readiness, exam: releasedExam };
    });

    try {
      // Only notify families whose component grades were actually released;
      // an exam-only release must not ping component-only marks.
      const releasedComponentIds = result.created.some(
        (release: any) => release.scopeType !== "EXAM"
      )
        ? result.readiness.componentIds
        : [];
      const companionCreated =
        scopeType === "EXAM" &&
        result.created.some((release: any) => release.scopeType === "COMPONENT");
      await notifyFamilies(
        result.exam,
        releasedComponentIds,
        excludedStudentIds,
        {
          // Only the companion component release is narrowed to the exam class.
          classId: companionCreated ? input.classId ?? result.exam.classId : input.classId,
          subjectId: companionCreated ? input.subjectId ?? result.exam.subjectId : input.subjectId,
        },
        result.created[0]?.id
      );
    } catch (err: any) {
      console.warn("[academic] GRADE_RELEASED notify failed:", err?.message || err);
    }
    // Releases change report visibility (R-01).
    invalidateGradeReviewReports(user.schoolId);
    return {
      releases: result.created,
      readinessAfter: result.readiness,
      exam: result.exam,
    };
  },

  /** Backward-compatible boolean un-release: revoke every active scope of the exam. */
  async revokeExam(user: ReleaseUser, examId: string, reason?: string) {
    assertCanRelease(user);
    const result = await prisma.$transaction(async (tx) => {
      const exam = await tx.exam.findFirst({ where: { id: examId, schoolId: user.schoolId } });
      if (!exam) throw httpError("Exam not found", 404);
      // Include the period: a PERIOD release keeps the exam's grades visible
      // even after the EXAM/COMPONENT rows are revoked (G-06).
      const { scopes, periodId } = await examMirrorScopes(tx, exam);
      await lockScopes(tx, scopes);
      const releases = await (tx as any).gradeScopeRelease.findMany({
        where: { schoolId: user.schoolId, status: "RELEASED", OR: scopes },
      });

      // Revoking a period release also hides every other exam's grades in that
      // period, so report it instead of silently unreleasing them.
      const warnings: string[] = [];
      if (periodId && releases.some((release: any) => release.scopeType === "PERIOD")) {
        const components = await (tx as any).examComponent.findMany({
          where: { schoolId: user.schoolId, periodId },
          select: { id: true },
        });
        const otherComponentIds = components
          .map((component: any) => component.id)
          .filter((id: string) => id !== exam.examComponentId);
        const otherExams = otherComponentIds.length
          ? await (tx as any).exam.count({
              where: { schoolId: user.schoolId, examComponentId: { in: otherComponentIds } },
            })
          : 0;
        if (otherExams > 0) {
          warnings.push(
            `The period release is shared with ${otherExams} other exam(s); revoking it hides their grades too.`
          );
        }
      }

      for (const release of releases) {
        await (tx as any).gradeScopeRelease.update({
          where: { id: release.id },
          data: {
            status: "REVOKED",
            revokedAt: new Date(),
            revokedById: user.id,
            revokeReason: String(reason || "").trim() || null,
          },
        });
      }
      // Only clear the mirror when nothing still covers the exam/component/period.
      const remaining = await (tx as any).gradeScopeRelease.count({
        where: { schoolId: user.schoolId, status: "RELEASED", OR: scopes },
      });
      if (!remaining) {
        await (tx as any).exam.update({
          where: { id: examId },
          data: { isGradesReleased: false, releasedAt: null, releasedById: null },
        });
      }
      await (tx as any).gradeAudit.create({
        data: {
          schoolId: user.schoolId,
          actorId: user.id,
          action: "REVOKE",
          entityType: "Exam",
          entityId: examId,
          before: {
            releaseIds: releases.map((release: any) => release.id),
            warnings,
          },
          reason: String(reason || "").trim() || null,
        },
      });
      const refreshed = await tx.exam.findUnique({ where: { id: examId } });
      return warnings.length ? { ...refreshed, releaseWarnings: warnings } : refreshed;
    });
    // Revoked releases hide grades again (R-01).
    invalidateGradeReviewReports(user.schoolId);
    return result;
  },

  async revoke(user: ReleaseUser, releaseId: string, reason?: string) {
    assertCanRelease(user);
    const result = await prisma.$transaction(async (tx) => {
      const release = await (tx as any).gradeScopeRelease.findFirst({
        where: { id: releaseId, schoolId: user.schoolId },
      });
      if (!release) throw httpError("Release not found", 404);
      if (release.status !== "RELEASED") return { release };
      await lockScopes(tx, [{ scopeType: release.scopeType, scopeId: release.scopeId }]);
      const updated = await (tx as any).gradeScopeRelease.update({
        where: { id: releaseId },
        data: {
          status: "REVOKED",
          revokedAt: new Date(),
          revokedById: user.id,
          revokeReason: String(reason || "").trim() || null,
        },
      });
      if (release.scopeType === "EXAM" || release.scopeType === "COMPONENT" || release.scopeType === "PERIOD") {
        // The mirror must stay true while ANY active release still covers the
        // exam: its own row, the component, or the component's period. A
        // PERIOD release alone keeps grades visible, so it cannot be ignored.
        const affectedExams: Array<{ id: string; examComponentId: string | null }> = [];
        if (release.scopeType === "EXAM") {
          affectedExams.push(
            ...(await (tx as any).exam.findMany({
              where: { id: release.scopeId, schoolId: user.schoolId },
              select: { id: true, examComponentId: true },
            }))
          );
        } else if (release.scopeType === "COMPONENT") {
          affectedExams.push(
            ...(await (tx as any).exam.findMany({
              where: { schoolId: user.schoolId, examComponentId: release.scopeId },
              select: { id: true, examComponentId: true },
            }))
          );
        } else {
          const components = await (tx as any).examComponent.findMany({
            where: { schoolId: user.schoolId, periodId: release.scopeId },
            select: { id: true },
          });
          const componentIds = components.map((component: any) => component.id);
          if (componentIds.length) {
            affectedExams.push(
              ...(await (tx as any).exam.findMany({
                where: { schoolId: user.schoolId, examComponentId: { in: componentIds } },
                select: { id: true, examComponentId: true },
              }))
            );
          }
        }
        for (const exam of affectedExams) {
          const { scopes } = await examMirrorScopes(tx, exam);
          const remaining = await (tx as any).gradeScopeRelease.count({
            where: { schoolId: user.schoolId, status: "RELEASED", OR: scopes },
          });
          if (!remaining) {
            await (tx as any).exam.update({
              where: { id: exam.id },
              data: { isGradesReleased: false, releasedAt: null, releasedById: null },
            });
          }
        }
      }
      await (tx as any).gradeAudit.create({
        data: {
          schoolId: user.schoolId,
          actorId: user.id,
          action: "REVOKE",
          entityType: "GradeScopeRelease",
          entityId: releaseId,
          before: {
            id: release.id,
            scopeType: release.scopeType,
            scopeId: release.scopeId,
            status: release.status,
            excludedStudentIds: release.excludedStudentIds,
          },
          reason: String(reason || "").trim() || null,
        },
      });
      return { release: updated };
    });
    // Revoked releases hide grades again (R-01).
    invalidateGradeReviewReports(user.schoolId);
    return result;
  },
};
