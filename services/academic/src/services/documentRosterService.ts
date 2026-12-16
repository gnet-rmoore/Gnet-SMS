import prisma from "../lib/prisma";
import {
  getClassroomById,
  getClassroomMembers,
} from "../lib/classroomClient";
import { getIdentityUsersByIds, getSchoolStreamSettings } from "../lib/identityClient";
import { gradeReleaseService } from "./gradeReleaseService";
import { isGradeVisibleToFamily } from "../lib/gradeVisibility";
import { createTtlCache } from "../lib/ttlCache";
import { pageRoster } from "../lib/rosterPaging";
import { createStreamStructureCache } from "../lib/streamStructure";
import { resolveClassroomSubjectScope } from "../lib/subjectEligibility";
import { structureStreamForScope } from "../lib/subjectStreamScope";
import {
  resolveEffectiveAssessmentStructure,
  type AssessmentStructureColumn,
} from "../lib/assessmentStructure";
import { assessmentTotalForStudent } from "../lib/assessmentRollup";
import { filterGradesForStudentStream } from "../lib/streamGradeFilter";

const rosterCache = createTtlCache<string, any>({
  // Short TTL: official documents must not lag a grade edit for long, and
  // there is no cross-service invalidation on grade writes.
  ttlMs: 5_000,
  maxEntries: 100,
});

/**
 * Drop cached roster payloads immediately (gradebook delete/restore). The TTL
 * would expire them within 5 s anyway; this closes that window for an action
 * that changes what official documents may contain.
 */
export function invalidateDocumentRosterCache(): void {
  rosterCache.clear();
}

export type DocumentRosterQuery = {
  schoolId: string;
  examId: string;
  classId: string;
  cursor?: string | null;
  pageSize?: number;
  stream?: "ARTS" | "SCIENCE" | null;
  types?: string | null;
  /** Extra assessment components whose grades belong on the same document. */
  assessmentIds?: string[] | null;
  /**
   * false = family-facing copy: only grades visible to the family are used
   * (rows AND totals). Staff documents default to true to match the Gradebook.
   */
  includeUnreleased?: boolean;
};

export const documentRosterService = {
  async getRoster(input: DocumentRosterQuery) {
    const pageSize = Math.min(50, Math.max(1, Number(input.pageSize) || 25));
    const stream = String(input.stream || "").toUpperCase();
    const assessmentIds = [
      ...new Set(
        (input.assessmentIds || [])
          .map((id) => String(id || "").trim())
          .filter(Boolean)
      ),
    ].slice(0, 6);
    const key = [
      input.schoolId,
      input.examId,
      input.classId,
      input.cursor || "",
      pageSize,
      stream,
      input.types || "",
      [...assessmentIds].sort().join(","),
      input.includeUnreleased === false ? "released" : "all",
    ].join("|");

    return rosterCache.getOrLoad(key, async () => {
      const exam = await prisma.exam.findFirst({
        where: { id: input.examId, schoolId: input.schoolId },
        select: {
          id: true,
          title: true,
          startDate: true,
          endDate: true,
          examComponentId: true,
        },
      });
      if (!exam) {
        throw Object.assign(new Error("Exam not found for this school"), {
          status: 404,
          code: "REPORT_SCOPE_NOT_FOUND",
        });
      }

      const classroom = await getClassroomById(input.classId);
      if (!classroom || classroom.schoolId !== input.schoolId) {
        throw Object.assign(new Error("Classroom not found for this school"), {
          status: 400,
          code: "INVALID_CLASSROOM",
        });
      }

      const members = await getClassroomMembers(input.classId, "STUDENT");
      const memberIds = members.map((member) => member.userId);
      const users = await getIdentityUsersByIds(memberIds);
      const roster = memberIds
        .map((id) => {
          const user = users.get(id);
          return {
            id,
            name: user?.name || "Unknown student",
            studentNumber: user?.studentIdNumber || null,
            stream: String(user?.stream || "").toUpperCase() || null,
            gender: user?.gender || null,
            gradeLevelId: user?.gradeLevelId || null,
          };
        })
        .filter((student) => !stream || student.stream === stream)
        .sort(
          (a, b) =>
            a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
        );

      const paged = pageRoster(roster, input.cursor, pageSize);
      const pageRows = paged.items;
      const total = paged.total;
      const nextCursor = paged.nextCursor;

      const componentYear = exam.examComponentId
        ? await prisma.examComponent.findUnique({
            where: { id: exam.examComponentId },
            select: {
              period: {
                select: {
                  id: true,
                  calendarPattern: { select: { schoolYearId: true } },
                },
              },
            },
          })
        : null;
      const examYearId = componentYear?.period?.calendarPattern?.schoolYearId || null;
      const examPeriodId = componentYear?.period?.id || null;
      const year = examYearId
        ? await prisma.academicYear.findFirst({
            where: { id: examYearId, schoolId: input.schoolId },
            select: { id: true, status: true },
          })
        : await prisma.academicYear.findFirst({
            where: { schoolId: input.schoolId, status: "ACTIVE" },
            select: { id: true, status: true },
          });
      const yearIds = year
        ? [year.id, ...(year.status === "ACTIVE" ? ["CURRENT_YEAR"] : [])]
        : examYearId
          ? [examYearId]
          : ["CURRENT_YEAR"];
      const gradeOr: any[] = [{ examId: exam.id }];
      if (exam.examComponentId) {
        gradeOr.push({ examComponentId: exam.examComponentId });
      }
      // The grade sheet may print several assessment periods, not just the
      // exam being generated: include the school's selected components too.
      if (assessmentIds.length) {
        gradeOr.push({ examComponentId: { in: assessmentIds } });
      }
      const entries = pageRows.length
        ? await prisma.gradeEntry.findMany({
            where: {
              schoolId: input.schoolId,
              studentId: { in: pageRows.map((student) => student.id) },
              schoolYearId: { in: yearIds },
              OR: gradeOr,
            },
            orderBy: { updatedAt: "desc" },
          })
        : [];

      const subjectIds = [...new Set(entries.map((entry) => entry.subjectId))];
      const classIds = [...new Set(entries.map((entry) => entry.classId))];
      const componentIds = [
        ...new Set([
          ...entries
            .map((entry) => entry.examComponentId)
            .filter(Boolean) as string[],
          ...(exam.examComponentId ? [exam.examComponentId] : []),
        ]),
      ];
      const [subjects, classrooms, components] = await Promise.all([
        subjectIds.length
          ? prisma.subject.findMany({
              where: { id: { in: subjectIds }, schoolId: input.schoolId },
              select: { id: true, name: true, code: true },
            })
          : Promise.resolve([]),
        Promise.all(classIds.map((id) => getClassroomById(id).catch(() => null))),
        componentIds.length
          ? prisma.examComponent.findMany({
              where: { id: { in: componentIds }, schoolId: input.schoolId },
              select: {
                id: true,
                label: true,
                shortCode: true,
                componentType: true,
                periodId: true,
                gradebookStructure: true,
                gradebookStructureCustom: true,
              },
            })
          : Promise.resolve([]),
      ]);
      const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
      const classroomById = new Map(
        classrooms
          .filter(Boolean)
          .filter((room) => room!.schoolId === input.schoolId)
          .map((room) => [room!.id, room!])
      );
      const componentById = new Map(
        components.map((component) => [component.id, component])
      );

      // Family-facing copies must never print - or hint at - an unreleased
      // mark, so filter the rows BEFORE the totals: a total computed from a
      // draft would leak it even if the draft cell were hidden.
      const streamCache = createStreamStructureCache();
      streamCache.settings = await getSchoolStreamSettings(input.schoolId);
      const includeUnreleased = input.includeUnreleased !== false;
      const releaseRows = pageRows.length
        ? await gradeReleaseService.releasesForStudents(
            pageRows.map((student) => student.id),
            input.schoolId
          )
        : [];
      const releasesFor = (studentId: string) =>
        releaseRows.filter(
          (release: any) => !release.studentId || release.studentId === studentId
        );
      const documentEntries = includeUnreleased
        ? entries
        : entries.filter((entry) =>
            isGradeVisibleToFamily(
              {
                studentId: entry.studentId,
                schoolId: entry.schoolId,
                classId: entry.classId,
                subjectId: entry.subjectId,
                examId: entry.examId,
                examComponentId: entry.examComponentId,
                periodId: entry.examComponentId
                  ? componentById.get(entry.examComponentId)?.periodId ??
                    examPeriodId ??
                    null
                  : examPeriodId ?? null,
                status: entry.status,
              },
              releasesFor(entry.studentId)
            )
          );

      // A subject assigned to another stream never appears on this learner's
      // document (row, marks and totals). The class-subject exception keeps
      // it, streams off keeps everything, and a learner without a stream
      // keeps everything - a missing stream must never hide marks.
      const entriesByStudent = new Map<string, typeof entries>();
      for (const entry of documentEntries) {
        const list = entriesByStudent.get(entry.studentId);
        if (list) list.push(entry);
        else entriesByStudent.set(entry.studentId, [entry]);
      }
      const eligibleEntries: typeof entries = [];
      for (const [studentId, studentEntries] of entriesByStudent) {
        eligibleEntries.push(
          ...(await filterGradesForStudentStream({
            schoolId: input.schoolId,
            studentStream: users.get(studentId)?.stream ?? null,
            entries: studentEntries,
            cache: streamCache,
          }))
        );
      }

      // Gradebook parity: resolve each component's structure exactly like the
      // Gradebook sheet (subject stream scope, component scoping) and roll the
      // marks up with the same shared cell rules. A printed assessment total is
      // then the number the teacher sees in the Gradebook's Total column.
      const structureCache = new Map<string, AssessmentStructureColumn[]>();
      const structureFor = async (
        subjectId: string,
        componentId: string,
        room: typeof classroom
      ) => {
        const key = `${subjectId}|${componentId}|${room.id}`;
        const cached = structureCache.get(key);
        if (cached) return cached;
        const component = componentById.get(componentId);
        const scope = await resolveClassroomSubjectScope({
          schoolId: input.schoolId,
          subjectId,
          classroomId: room.id,
          classGroupId: room.parentClassroomId ?? null,
          classroomStream: room.stream ?? null,
          classroomPolicy: (room as any)?.streamPolicy ?? null,
          cache: streamCache,
        });
        const stream = structureStreamForScope(scope);
        const { columns } = resolveEffectiveAssessmentStructure({
          componentStructureRaw: component?.gradebookStructure ?? null,
          schoolGradebookConfigRaw: streamCache.settings?.gradebookConfig ?? null,
          structureCustom: Boolean(component?.gradebookStructureCustom),
          stream: streamCache.settings?.enforcement ? stream : null,
          componentId,
          componentType: component?.componentType ?? null,
          componentShortCode: component?.shortCode ?? null,
        });
        structureCache.set(key, columns);
        return columns;
      };

      // A learner's marks live in the room(s) where they were entered (subject
      // rooms, electives), not necessarily in the class the document is
      // generated for. Group by learner + subject + assessment, across rooms,
      // and roll up with the structure of the room holding the newest mark -
      // exactly what the Gradebook shows when opened on that room.
      const entriesByStudentSubjectComponent = new Map<string, typeof entries>();
      for (const entry of eligibleEntries) {
        if (!entry.examComponentId) continue;
        const key = [entry.studentId, entry.subjectId, entry.examComponentId].join("|");
        const group = entriesByStudentSubjectComponent.get(key);
        if (group) group.push(entry);
        else entriesByStudentSubjectComponent.set(key, [entry]);
      }
      const totalByStudentSubjectComponent = new Map<string, number | null>();
      for (const [key, group] of entriesByStudentSubjectComponent) {
        const [studentId, subjectId, componentId] = key.split("|");
        // Entries are ordered newest-first by the query.
        const room = classroomById.get(group[0].classId) ?? classroom;
        const columns = await structureFor(subjectId, componentId, room);
        totalByStudentSubjectComponent.set(
          key,
          assessmentTotalForStudent({ entries: group, columns, studentId })
        );
      }
      // Exact identity: one total per (component, subject) for each student.
      // The sheet looks it up by the same ids, never by subject code or order.
      const assessmentTotalsByStudent = new Map<
        string,
        Record<string, Record<string, number | null>>
      >();
      for (const [key, total] of totalByStudentSubjectComponent) {
        const [studentId, subjectId, componentId] = key.split("|");
        const perStudent = assessmentTotalsByStudent.get(studentId) || {};
        (perStudent[componentId] ||= {})[subjectId] = total;
        assessmentTotalsByStudent.set(studentId, perStudent);
      }

      const latestBySlot = new Map<string, (typeof entries)[number]>();
      for (const entry of eligibleEntries) {
        const key = [
          entry.studentId,
          entry.subjectId,
          entry.classId,
          entry.examComponentId || "",
          entry.structureColumnId || "",
        ].join(":");
        if (!latestBySlot.has(key)) latestBySlot.set(key, entry);
      }
      const gradesByStudent = new Map<string, any[]>();
      for (const entry of latestBySlot.values()) {
        const list = gradesByStudent.get(entry.studentId) || [];
        list.push({
          ...entry,
          exam: { id: exam.id, title: exam.title, startDate: exam.startDate },
          subject: subjectById.get(entry.subjectId) || {
            id: entry.subjectId,
            name: "Subject",
            code: "",
          },
          classroom: classroomById.get(entry.classId)
            ? {
                id: entry.classId,
                name: classroomById.get(entry.classId)!.name,
              }
            : { id: entry.classId, name: "Classroom" },
          examComponent: entry.examComponentId
            ? componentById.get(entry.examComponentId) || null
            : exam.examComponentId
              ? componentById.get(exam.examComponentId) || null
              : null,
        });
        gradesByStudent.set(entry.studentId, list);
      }

      const legends = await prisma.gradeLegend.findMany({
        where: { schoolId: input.schoolId },
        include: { scales: true },
      });

      return {
        exam: {
          id: exam.id,
          title: exam.title,
          startDate: exam.startDate,
          endDate: exam.endDate,
          examComponentId: exam.examComponentId,
        },
        class: {
          id: classroom.id,
          name: classroom.name,
          gradeLevelId: classroom.gradeLevelId,
          stream: classroom.stream || null,
        },
        items: pageRows.map((student) => {
          const studentGrades = gradesByStudent.get(student.id) || [];
          const studentReleases = releasesFor(student.id);
          const released = studentGrades.some((grade) =>
            isGradeVisibleToFamily(
              {
                studentId: grade.studentId,
                schoolId: grade.schoolId,
                classId: grade.classId,
                subjectId: grade.subjectId,
                examId: grade.examId,
                examComponentId: grade.examComponentId,
                periodId: grade.examComponent?.periodId ?? examPeriodId ?? null,
                status: grade.status,
              },
              studentReleases
            )
          );
          return {
            ...student,
            grades: studentGrades,
            released,
            // Gradebook totals by exact (component, subject) identity for the
            // class this document is generated for.
            assessmentTotals: assessmentTotalsByStudent.get(student.id) || {},
          };
        }),
        assessments: components.map((component) => ({
          id: component.id,
          label: component.label,
          shortCode: component.shortCode,
          periodId: component.periodId,
        })),
        legends: legends.map((legend) => ({
          id: legend.id,
          name: legend.name,
          category: legend.category,
          passColor: legend.passColor,
          failColor: legend.failColor,
          scales: legend.scales.map((scale) => ({
            minScore: scale.minScore,
            maxScore: scale.maxScore,
            gradeLetter: scale.gradeLetter,
            gpaPoints: scale.gpaPoints,
            remark: scale.remark,
          })),
        })),
        page: {
          cursor: input.cursor || null,
          nextCursor,
          pageSize,
          total,
        },
        cachedAt: new Date().toISOString(),
        warnings: [],
      };
    });
  },
};
