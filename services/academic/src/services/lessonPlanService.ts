import prisma from "../lib/prisma";
import { getIdentityUsersByRoles } from "../lib/identityClient";
import { notifyInApp, notifyInAppMany } from "../lib/notifyInApp";
import { shareLessonPlanToClassroom, parseSyllabusUnits } from "../lib/lessonShare";
import { actorHasCapability } from "../lib/capabilities";
import { getClassroomById, listClassroomsBySchool } from "../lib/classroomClient";
import {
  buildLessonPrefillFields,
  deriveScheduleContext,
  isValidYmd,
  periodDisplayLabel,
  resolvePeriodDuration,
  validateScheduleOccurrence,
  type LessonContentSeed,
} from "../lib/lessonSchedulePrefill";

export const LESSON_REVIEWER_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"] as const;
export const LESSON_EDITABLE = new Set(["DRAFT", "RETURNED"]);
export const LESSON_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "RETURNED"] as const;
export const LESSON_RESCHEDULABLE = new Set(["DRAFT", "RETURNED"]);

type ActivityStep = { title: string; minutes?: number | null; description?: string };

export type { SyllabusUnit } from "../lib/lessonShare";
export { parseSyllabusUnits } from "../lib/lessonShare";

function assertCanOwn(
  existing: { teacherId: string },
  actor: { id: string; role: string; capabilities?: string[] },
  action: string
) {
  const isReviewer =
    Array.isArray(actor.capabilities)
      ? actor.capabilities.includes("action.lesson_plans.approve")
      : LESSON_REVIEWER_ROLES.includes(actor.role as any);
  if (actor.role === "TEACHER" && existing.teacherId !== actor.id) {
    throw Object.assign(new Error(`You can only ${action} your own lesson plans`), {
      status: 403,
    });
  }
  if (!isReviewer && existing.teacherId !== actor.id) {
    throw Object.assign(new Error(`Not allowed to ${action} this lesson plan`), { status: 403 });
  }
}

function planError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

function isUniqueConflict(err: any): boolean {
  return err?.code === "P2002";
}

async function assertNoLinkedDuplicate(
  schoolId: string,
  timetableEntryId: string,
  lessonDate: string,
  excludePlanId?: string
) {
  const duplicate = await prisma.lessonPlan.findFirst({
    where: {
      schoolId,
      timetableEntryId,
      lessonDate,
      ...(excludePlanId ? { id: { not: excludePlanId } } : {}),
    },
    select: { id: true, title: true, teacherName: true },
  });
  if (duplicate) {
    throw planError(
      `A lesson plan already exists for this scheduled class on ${lessonDate}`,
      409,
      "LESSON_ALREADY_SCHEDULED"
    );
  }
}

async function resolveLinkedEntry(input: {
  schoolId: string;
  teacherId: string;
  timetableEntryId: string;
  lessonDate: string;
}) {
  const entry = await prisma.timetableEntry.findFirst({
    where: { id: input.timetableEntryId, schoolId: input.schoolId },
    include: { schedulePeriod: true, bellSchedule: true },
  });
  if (!entry) {
    throw planError("Scheduled class not found", 400, "SCHEDULE_LINK_INVALID");
  }
  if (entry.teacherId !== input.teacherId) {
    throw planError(
      "You can only link lesson plans to your own scheduled classes",
      403,
      "SCHEDULE_LINK_MISMATCH"
    );
  }
  const validation = validateScheduleOccurrence({
    lessonDate: input.lessonDate,
    schoolId: input.schoolId,
    entry,
  });
  if (!validation.ok) {
    throw planError(
      validation.message || "Invalid scheduled class date",
      409,
      validation.code
    );
  }
  return entry;
}

function templateContent(tpl: {
  title: string;
  objectives: string;
  standards: string | null;
  warmUp: string | null;
  activities: string;
  materials: string | null;
  assessment: string | null;
  differentiation: string | null;
  homework: string | null;
  sourceLessonPlanId?: string | null;
}): LessonContentSeed {
  return {
    source: "template",
    title: tpl.title,
    objectives: parseObjectives(tpl.objectives),
    standards: tpl.standards,
    warmUp: tpl.warmUp,
    activities: parseActivities(tpl.activities),
    materials: tpl.materials ? parseStringList(tpl.materials) : [],
    assessment: tpl.assessment,
    differentiation: tpl.differentiation,
    homework: tpl.homework,
  };
}

function syllabusUnitLabel(unit: any, index: number) {
  const week = String(unit?.week || "").trim();
  const topic = String(unit?.topic || "").trim();
  if (week && topic) return `${week}: ${topic}`;
  return topic || week || `Unit ${index + 1}`;
}

function mapSyllabusUnitToLessonPlanSeed(syllabus: any, unit: any, unitIndex: number) {
  const objectivesFromSyllabus = parseObjectives(syllabus?.objectives);
  const objectives = objectivesFromSyllabus.length > 0
    ? objectivesFromSyllabus.slice(0, 3)
    : [String(unit?.topic || "Complete unit learning goals").trim()].filter(Boolean);
  const activityText = String(unit?.activities || "");
  const activities = activityText
    ? activityText
        .split(/[;\n]+/)
        .map((s: string) => s.trim())
        .filter(Boolean)
        .map((title: string) => ({ title, minutes: null as number | null, description: "" }))
    : [{ title: String(unit?.topic || "Unit activities"), minutes: 20 as number | null, description: "" }];
  return {
    syllabusPlanId: String(syllabus?.id || ""),
    syllabusTitle: String(syllabus?.title || ""),
    syllabusUnitIndex: unitIndex,
    syllabusUnitLabel: syllabusUnitLabel(unit, unitIndex),
    title: String(unit?.topic || `${syllabus?.title || "Syllabus"} - ${unit?.week || "Unit"}`),
    subjectId: syllabus?.subjectId,
    subjectName: syllabus?.subjectName,
    gradeLevelId: syllabus?.gradeLevelId,
    gradeLevelName: syllabus?.gradeLevelName,
    objectives,
    standards: syllabus?.standardsFramework || null,
    activities,
    assessment: unit?.assessment || null,
    differentiation: syllabus?.differentiation || null,
    materials: [] as string[],
    warmUp: null as string | null,
  };
}

async function enrichLessonPlansWithSyllabusContext<T extends any>(schoolId: string, rows: T[]): Promise<T[]> {
  const ids = Array.from(new Set(rows.map((r: any) => String(r?.syllabusPlanId || "")).filter((id) => id && !rows.find((x:any)=>x?.syllabusPlanId===id && x?.syllabusTitle))));
  // resolve titles for any row missing syllabusTitle but having syllabusPlanId
  const missing = Array.from(new Set(rows.filter((r:any)=> r?.syllabusPlanId && !r?.syllabusTitle).map((r:any)=>String(r.syllabusPlanId))));
  if (missing.length === 0) return rows;
  const plans = await prisma.syllabusPlan.findMany({ where: { schoolId, id: { in: missing } }, select: { id: true, title: true, units: true } });
  const byId = new Map(plans.map((p:any) => [p.id, p]));
  return rows.map((r:any) => {
    if (!r?.syllabusPlanId) return r;
    const plan = byId.get(r.syllabusPlanId);
    const title = r.syllabusTitle || plan?.title || null;
    let unitLabel = r.syllabusUnitLabel || null;
    if (!unitLabel && plan && (r.syllabusUnitIndex === 0 || Number(r.syllabusUnitIndex) > 0)) {
      const units = parseSyllabusUnits(plan.units);
      const unit = units[Number(r.syllabusUnitIndex)];
      if (unit) unitLabel = syllabusUnitLabel(unit, Number(r.syllabusUnitIndex));
    }
    if (title === r.syllabusTitle && unitLabel === r.syllabusUnitLabel) return r;
    return { ...r, syllabusTitle: title, syllabusUnitLabel: unitLabel };
  });
}

function parseStringList(raw: string): string[] {
  try {
    const value = JSON.parse(raw);
    if (Array.isArray(value)) return value.map((x) => String(x || "").trim()).filter(Boolean);
  } catch {
    /* plain text */
  }
  return String(raw || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function asJsonString(value: unknown, fallback: string): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function parseObjectives(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
  } catch {
    /* plain text */
  }
  return String(raw || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseActivities(raw: string): ActivityStep[] {
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) {
      return v
        .map((a) => ({
          title: String(a?.title || "").trim(),
          minutes: a?.minutes != null && a.minutes !== "" ? Number(a.minutes) : null,
          description: String(a?.description || "").trim(),
        }))
        .filter((a) => a.title);
    }
  } catch {
    /* ignore */
  }
  return [];
}

function validateForSubmit(row: {
  title: string;
  subjectId: string;
  lessonDate: string;
  objectives: string;
  activities: string;
}) {
  if (!String(row.title || "").trim()) {
    throw Object.assign(new Error("Title is required to submit"), { status: 400 });
  }
  if (!row.subjectId) {
    throw Object.assign(new Error("Subject is required to submit"), { status: 400 });
  }
  if (!isValidYmd(row.lessonDate)) {
    throw Object.assign(new Error("A real lesson date (YYYY-MM-DD) is required to submit"), {
      status: 400,
    });
  }
  if (parseObjectives(row.objectives).length < 1) {
    throw Object.assign(new Error("Add at least one learning objective before submitting"), {
      status: 400,
    });
  }
  if (parseActivities(row.activities).length < 1) {
    throw Object.assign(new Error("Add at least one activity before submitting"), {
      status: 400,
    });
  }
}

function assertEditable(status: string) {
  if (!LESSON_EDITABLE.has(status)) {
    throw Object.assign(
      new Error("Only draft or returned lesson plans can be edited"),
      { status: 409, code: "NOT_EDITABLE" }
    );
  }
}

async function logLessonPlanEvent(data: {
  schoolId: string;
  lessonPlanId: string;
  actorId?: string | null;
  actorName?: string | null;
  eventType: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  note?: string | null;
  meta?: any;
}) {
  try {
    const anyPrisma = prisma as any;
    if (!anyPrisma.lessonPlanEvent?.create) return;
    await anyPrisma.lessonPlanEvent.create({
      data: {
        schoolId: data.schoolId,
        lessonPlanId: data.lessonPlanId,
        actorId: data.actorId || null,
        actorName: data.actorName || null,
        eventType: data.eventType,
        fromStatus: data.fromStatus || null,
        toStatus: data.toStatus || null,
        note: data.note || null,
        meta: data.meta ? JSON.stringify(data.meta) : null,
      },
    });
  } catch (err) {
    console.warn("lessonPlanEvent not recorded:", err);
  }
}

export const lessonPlanService = {
  async list(
    schoolId: string,
    opts: {
      teacherId?: string;
      scope?: "mine" | "all";
      status?: string;
      from?: string;
      to?: string;
      q?: string;
      page?: number;
      pageSize?: number;
      isReviewer?: boolean;
    }
  ) {
    const where: any = { schoolId };
    if (opts.scope === "mine" || (!opts.isReviewer && opts.teacherId)) {
      where.teacherId = opts.teacherId;
    }
    if (opts.status && opts.status !== "ALL") {
      where.status = opts.status;
    }
    if (opts.from || opts.to) {
      where.lessonDate = {};
      if (opts.from) where.lessonDate.gte = opts.from;
      if (opts.to) where.lessonDate.lte = opts.to;
    }
    const q = opts.q?.trim();
    if (q) {
      where.OR = [
        { title: { contains: q, mode: "insensitive" } },
        { subjectName: { contains: q, mode: "insensitive" } },
      ];
    }

    const page = Math.max(1, Number(opts.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(opts.pageSize) || 50));
    const orderBy = [{ lessonDate: "desc" as const }, { updatedAt: "desc" as const }];

    const [total, items] = await Promise.all([
      prisma.lessonPlan.count({ where }),
      prisma.lessonPlan.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const enriched = await enrichLessonPlansWithSyllabusContext(schoolId, items as any[]);
    return { items: enriched, total, page, pageSize };
  },

  async summary(
    schoolId: string,
    actor: { id: string; role: string; capabilities?: string[] },
    opts: { scope?: "mine" | "all"; from?: string; to?: string } = {}
  ) {
    const isReviewer = await actorHasCapability(actor, "action.lesson_plans.approve", [
      ...LESSON_REVIEWER_ROLES,
    ]);
    const mineOnly = opts.scope === "mine" || !isReviewer;
    const where: any = mineOnly ? { schoolId, teacherId: actor.id } : { schoolId };
    const rangeWhere = { ...where };
    if (opts.from || opts.to) {
      rangeWhere.lessonDate = {};
      if (opts.from) rangeWhere.lessonDate.gte = opts.from;
      if (opts.to) rangeWhere.lessonDate.lte = opts.to;
    }

    const [draft, submitted, approved, returned, total, weekItems] = await Promise.all([
      prisma.lessonPlan.count({ where: { ...where, status: "DRAFT" } }),
      prisma.lessonPlan.count({ where: { ...where, status: "SUBMITTED" } }),
      prisma.lessonPlan.count({ where: { ...where, status: "APPROVED" } }),
      prisma.lessonPlan.count({ where: { ...where, status: "RETURNED" } }),
      prisma.lessonPlan.count({ where }),
      prisma.lessonPlan.findMany({
        where: rangeWhere,
        orderBy: [{ lessonDate: "asc" }, { updatedAt: "desc" }],
      }),
    ]);

    return {
      counts: { draft, submitted, approved, returned, total },
      weekItems,
    };
  },

  async listPending(schoolId: string) {
    const rows = await prisma.lessonPlan.findMany({
      where: { schoolId, status: "SUBMITTED" },
      orderBy: [{ submittedAt: "asc" }, { updatedAt: "asc" }],
    });
    return enrichLessonPlansWithSyllabusContext(schoolId, rows as any[]);
  },

  async getById(id: string) {
    const row = await prisma.lessonPlan.findUnique({ where: { id } });
    if (!row) {
      throw Object.assign(new Error("Lesson plan not found"), { status: 404 });
    }
    const [enriched] = await enrichLessonPlansWithSyllabusContext((row as any).schoolId, [row as any]);
    return enriched as any;
  },

  async create(
    schoolId: string,
    data: any,
    actor: { id: string; name: string; role: string }
  ) {
    const teacherId = data.teacherId || actor.id;
    const teacherName = data.teacherName || actor.name || "Teacher";
    if (actor.role === "TEACHER" && teacherId !== actor.id) {
      throw Object.assign(new Error("Teachers can only create their own lesson plans"), {
        status: 403,
      });
    }

    const lessonDate = data.lessonDate || new Date().toISOString().slice(0, 10);
    if (!isValidYmd(lessonDate)) {
      throw planError("lessonDate must be a real calendar date (YYYY-MM-DD)", 400, "INVALID_DATE");
    }
    let schedulePeriodId = data.schedulePeriodId || null;
    let timetableEntryId = data.timetableEntryId || null;
    if (timetableEntryId) {
      const entry = await resolveLinkedEntry({
        schoolId,
        teacherId,
        timetableEntryId,
        lessonDate,
      });
      schedulePeriodId = entry.schedulePeriodId;
      await assertNoLinkedDuplicate(schoolId, timetableEntryId, lessonDate);
    }

    // Canonicalize key references when provided (prevents stale/cross-school names).
    if (data.subjectId) {
      const subject = await prisma.subject.findFirst({ where: { id: data.subjectId, schoolId }, select: { id: true, name: true } });
      if (!subject) throw planError("Subject not found for this school", 400, "INVALID_SUBJECT");
      data.subjectName = subject.name;
    }
    if (data.gradeLevelId) {
      const grade = await prisma.gradeLevel.findFirst({ where: { id: data.gradeLevelId, schoolId }, select: { id: true, name: true } });
      if (!grade) throw planError("Grade level not found for this school", 400, "INVALID_GRADE_LEVEL");
      data.gradeLevelName = grade.name;
    }
    if (data.classroomId) {
      const classroom = await getClassroomById(String(data.classroomId)).catch(() => null);
      if (!classroom) throw planError("Classroom not found", 404, "INVALID_CLASSROOM");
      if (classroom.schoolId && classroom.schoolId !== schoolId) throw planError("Classroom does not belong to this school", 403, "INVALID_CLASSROOM");
      data.classroomName = classroom.name || data.classroomName;
      if (!data.gradeLevelId && classroom.gradeLevelId) {
        data.gradeLevelId = classroom.gradeLevelId;
        const grade = await prisma.gradeLevel.findFirst({ where: { id: classroom.gradeLevelId, schoolId }, select: { name: true } });
        if (grade?.name) data.gradeLevelName = grade.name;
      }
    }

    try {
      return await prisma.lessonPlan.create({
        data: {
          schoolId,
          teacherId,
          teacherName,
          subjectId: data.subjectId,
          subjectName: data.subjectName || "",
          gradeLevelId: data.gradeLevelId || null,
          gradeLevelName: data.gradeLevelName || null,
          classroomId: data.classroomId || null,
          classroomName: data.classroomName || null,
          syllabusPlanId: data.syllabusPlanId || null,
          syllabusTitle: data.syllabusTitle ? String(data.syllabusTitle).trim() : null,
          syllabusUnitIndex: data.syllabusUnitIndex === 0 || Number(data.syllabusUnitIndex) > 0 ? Number(data.syllabusUnitIndex) : null,
          syllabusUnitLabel: data.syllabusUnitLabel ? String(data.syllabusUnitLabel).trim() : null,
          title: String(data.title || "").trim() || "Untitled lesson",
          lessonDate,
          durationMinutes:
            Number(data.durationMinutes) > 0 ? Number(data.durationMinutes) : 45,
          periodLabel: data.periodLabel || null,
          schedulePeriodId,
          timetableEntryId,
          objectives: asJsonString(data.objectives ?? [], "[]"),
          standards: data.standards || null,
          warmUp: data.warmUp || null,
          activities: asJsonString(data.activities ?? [], "[]"),
          materials: data.materials != null ? asJsonString(data.materials, "[]") : null,
          assessment: data.assessment || null,
          differentiation: data.differentiation || null,
          homework: data.homework || null,
          reflection: data.reflection || null,
          status: "DRAFT",
        },
      });
    } catch (err: any) {
      if (isUniqueConflict(err)) {
        throw planError(
          `A lesson plan already exists for this scheduled class on ${lessonDate}`,
          409,
          "LESSON_ALREADY_SCHEDULED"
        );
      }
      throw err;
    }
  },

  async update(
    id: string,
    data: any,
    actor: { id: string; role: string }
  ) {
    const existing = await this.getById(id);
    assertCanOwn(existing, actor, "edit");
    assertEditable(existing.status);

    const updateData: any = {};
    const fields = [
      "title",
      "lessonDate",
      "durationMinutes",
      "periodLabel",
      "schedulePeriodId",
      "timetableEntryId",
      "standards",
      "warmUp",
      "assessment",
      "differentiation",
      "homework",
      "reflection",
      "subjectId",
      "subjectName",
      "gradeLevelId",
      "gradeLevelName",
      "classroomId",
      "classroomName",
      "syllabusPlanId",
      "syllabusTitle",
      "syllabusUnitIndex",
      "syllabusUnitLabel",
    ] as const;
    for (const key of fields) {
      if (data[key] !== undefined) updateData[key] = data[key];
    }
    if (data.objectives !== undefined) {
      updateData.objectives = asJsonString(data.objectives, "[]");
    }
    if (data.activities !== undefined) {
      updateData.activities = asJsonString(data.activities, "[]");
    }
    if (data.materials !== undefined) {
      updateData.materials =
        data.materials == null ? null : asJsonString(data.materials, "[]");
    }
    if (updateData.durationMinutes != null) {
      updateData.durationMinutes =
        Number(updateData.durationMinutes) > 0 ? Number(updateData.durationMinutes) : 45;
    }
    if (updateData.title != null) {
      updateData.title = String(updateData.title).trim() || existing.title;
    }
    if (updateData.lessonDate != null && !isValidYmd(updateData.lessonDate)) {
      throw planError("lessonDate must be a real calendar date (YYYY-MM-DD)", 400, "INVALID_DATE");
    }

    if (updateData.syllabusTitle != null) updateData.syllabusTitle = String(updateData.syllabusTitle).trim() || null;
    if (updateData.syllabusUnitLabel != null) updateData.syllabusUnitLabel = String(updateData.syllabusUnitLabel).trim() || null;
    if (updateData.syllabusUnitIndex !== undefined) {
      updateData.syllabusUnitIndex = (updateData.syllabusUnitIndex === 0 || Number(updateData.syllabusUnitIndex) > 0)
        ? Number(updateData.syllabusUnitIndex)
        : null;
    }
    if (updateData.syllabusPlanId === null) {
      if (updateData.syllabusUnitIndex === undefined) updateData.syllabusUnitIndex = null;
      if (updateData.syllabusUnitLabel === undefined) updateData.syllabusUnitLabel = null;
      if (updateData.syllabusTitle === undefined) updateData.syllabusTitle = null;
    }

    if (updateData.subjectId) {
      const subject = await prisma.subject.findFirst({ where: { id: updateData.subjectId, schoolId: existing.schoolId }, select: { id: true, name: true } });
      if (!subject) throw planError("Subject not found for this school", 400, "INVALID_SUBJECT");
      updateData.subjectName = subject.name;
    }
    if (updateData.gradeLevelId) {
      const grade = await prisma.gradeLevel.findFirst({ where: { id: updateData.gradeLevelId, schoolId: existing.schoolId }, select: { id: true, name: true } });
      if (!grade) throw planError("Grade level not found for this school", 400, "INVALID_GRADE_LEVEL");
      updateData.gradeLevelName = grade.name;
    }
    if (updateData.classroomId) {
      const classroom = await getClassroomById(String(updateData.classroomId)).catch(() => null);
      if (!classroom) throw planError("Classroom not found", 404, "INVALID_CLASSROOM");
      if (classroom.schoolId && classroom.schoolId !== existing.schoolId) throw planError("Classroom does not belong to this school", 403, "INVALID_CLASSROOM");
      updateData.classroomName = classroom.name || updateData.classroomName || existing.classroomName;
    }

    const nextLessonDate = updateData.lessonDate ?? existing.lessonDate;
    const nextEntryId =
      updateData.timetableEntryId !== undefined
        ? updateData.timetableEntryId || null
        : existing.timetableEntryId;
    if (nextEntryId) {
      const entry = await resolveLinkedEntry({
        schoolId: existing.schoolId,
        teacherId: existing.teacherId,
        timetableEntryId: nextEntryId,
        lessonDate: nextLessonDate,
      });
      updateData.timetableEntryId = nextEntryId;
      updateData.schedulePeriodId = entry.schedulePeriodId;
      await assertNoLinkedDuplicate(
        existing.schoolId,
        nextEntryId,
        nextLessonDate,
        existing.id
      );
    } else if (existing.timetableEntryId) {
      updateData.timetableEntryId = null;
    }

    try {
      return await prisma.lessonPlan.update({ where: { id }, data: updateData });
    } catch (err: any) {
      if (isUniqueConflict(err)) {
        throw planError(
          `A lesson plan already exists for this scheduled class on ${nextLessonDate}`,
          409,
          "LESSON_ALREADY_SCHEDULED"
        );
      }
      throw err;
    }
  },

  async submit(id: string, actor: { id: string; role: string; name?: string }) {
    const existing = await this.getById(id);
    if (actor.role === "TEACHER" && existing.teacherId !== actor.id) {
      throw Object.assign(new Error("You can only submit your own lesson plans"), {
        status: 403,
      });
    }
    assertEditable(existing.status);
    validateForSubmit(existing);

    const updated = await prisma.lessonPlan.update({
      where: { id },
      data: {
        status: "SUBMITTED",
        submittedAt: new Date(),
        feedback: null,
        reviewedById: null,
        reviewedAt: null,
      },
    });

    const approvers = await getIdentityUsersByRoles(existing.schoolId, [
      ...LESSON_REVIEWER_ROLES,
    ]);
    await notifyInAppMany(
      approvers
        .filter((a) => a.id !== actor.id)
        .map((a) => ({
          schoolId: existing.schoolId,
          userId: a.id,
          eventKey: "LESSON_PLAN_SUBMITTED",
          title: "Lesson plan pending review",
          body: `${existing.teacherName}: "${existing.title}" (${existing.lessonDate}) needs approval.`,
          href: "/lesson-plans",
          meta: { lessonPlanId: existing.id },
        }))
    );

    await logLessonPlanEvent({
      schoolId: existing.schoolId,
      lessonPlanId: existing.id,
      actorId: actor.id,
      actorName: actor.name || null,
      eventType: "SUBMITTED",
      fromStatus: existing.status,
      toStatus: "SUBMITTED",
    });

    return updated;
  },

  async review(
    id: string,
    body: { status: "APPROVED" | "RETURNED"; feedback?: string },
    actor: { id: string; role: string; name?: string; schoolId?: string | null; capabilities?: string[] }
  ) {
    const canReview = await actorHasCapability(
      actor,
      "action.lesson_plans.approve",
      LESSON_REVIEWER_ROLES
    );
    if (!canReview) {
      throw Object.assign(new Error("Not allowed to review lesson plans"), { status: 403 });
    }
    const existing = await this.getById(id);
    if (existing.status !== "SUBMITTED") {
      throw Object.assign(new Error("Only submitted lesson plans can be reviewed"), {
        status: 409,
      });
    }
    if (body.status !== "APPROVED" && body.status !== "RETURNED") {
      throw Object.assign(new Error("Review status must be APPROVED or RETURNED"), {
        status: 400,
      });
    }
    if (body.status === "RETURNED" && !String(body.feedback || "").trim()) {
      throw Object.assign(new Error("Feedback is required when returning a lesson plan"), {
        status: 400,
      });
    }

    const updated = await prisma.lessonPlan.update({
      where: { id },
      data: {
        status: body.status,
        feedback: body.feedback ? String(body.feedback).trim() : null,
        reviewedById: actor.id,
        reviewedAt: new Date(),
      },
    });

    const approved = body.status === "APPROVED";
    await notifyInApp({
      schoolId: existing.schoolId,
      userId: existing.teacherId,
      eventKey: approved ? "LESSON_PLAN_APPROVED" : "LESSON_PLAN_RETURNED",
      title: approved ? "Lesson plan approved" : "Lesson plan returned",
      body: approved
        ? `"${existing.title}" was approved.`
        : `"${existing.title}" was returned: ${String(body.feedback || '').trim()}`,
      href: "/lesson-plans",
      meta: { lessonPlanId: existing.id },
    });

    await logLessonPlanEvent({
      schoolId: existing.schoolId,
      lessonPlanId: existing.id,
      actorId: actor.id,
      actorName: actor.name || null,
      eventType: approved ? "APPROVED" : "RETURNED",
      fromStatus: existing.status,
      toStatus: body.status,
      note: body.feedback ? String(body.feedback).trim() : null,
    });

    return updated;
  },

  async duplicate(
    id: string,
    data: { lessonDate?: string },
    actor: { id: string; role: string; name?: string }
  ) {
    const existing = await this.getById(id);
    if (actor.role === "TEACHER" && existing.teacherId !== actor.id) {
      throw Object.assign(new Error("You can only duplicate your own lesson plans"), {
        status: 403,
      });
    }

    const lessonDate = data.lessonDate || existing.lessonDate;
    if (!isValidYmd(lessonDate)) {
      throw planError("lessonDate must be a real calendar date (YYYY-MM-DD)", 400, "INVALID_DATE");
    }

    let timetableEntryId: string | null = null;
    let schedulePeriodId: string | null = null;
    let periodLabel: string | null = null;
    if (existing.timetableEntryId && lessonDate === existing.lessonDate) {
      timetableEntryId = existing.timetableEntryId;
      schedulePeriodId = existing.schedulePeriodId ?? null;
      periodLabel = existing.periodLabel ?? null;
    } else if (existing.timetableEntryId && lessonDate !== existing.lessonDate) {
      try {
        await resolveLinkedEntry({
          schoolId: existing.schoolId,
          teacherId: existing.teacherId,
          timetableEntryId: existing.timetableEntryId,
          lessonDate,
        });
        await assertNoLinkedDuplicate(
          existing.schoolId,
          existing.timetableEntryId,
          lessonDate
        );
        timetableEntryId = existing.timetableEntryId;
        schedulePeriodId = existing.schedulePeriodId ?? null;
        periodLabel = existing.periodLabel ?? null;
      } catch {
        // Date no longer matches the linked timetable slot; drop link to avoid inconsistent metadata.
        timetableEntryId = null;
        schedulePeriodId = null;
        periodLabel = null;
      }
    } else {
      schedulePeriodId = existing.schedulePeriodId ?? null;
      periodLabel = existing.periodLabel ?? null;
    }

    try {
      return await prisma.lessonPlan.create({
        data: {
          schoolId: existing.schoolId,
          teacherId: existing.teacherId,
          teacherName: existing.teacherName,
          subjectId: existing.subjectId,
          subjectName: existing.subjectName,
          gradeLevelId: existing.gradeLevelId,
          gradeLevelName: existing.gradeLevelName,
          classroomId: existing.classroomId,
          classroomName: existing.classroomName,
          syllabusPlanId: existing.syllabusPlanId,
          syllabusTitle: (existing as any).syllabusTitle || null,
          syllabusUnitIndex: (existing as any).syllabusUnitIndex ?? null,
          syllabusUnitLabel: (existing as any).syllabusUnitLabel || null,
          title: existing.title,
          lessonDate,
          durationMinutes: existing.durationMinutes,
          periodLabel,
          schedulePeriodId,
          timetableEntryId,
          objectives: existing.objectives,
          standards: existing.standards,
          warmUp: existing.warmUp,
          activities: existing.activities,
          materials: existing.materials,
          assessment: existing.assessment,
          differentiation: existing.differentiation,
          homework: existing.homework,
          reflection: null,
          status: "DRAFT",
        },
      });
    } catch (err: any) {
      if (isUniqueConflict(err)) {
        throw planError(
          `A lesson plan already exists for this scheduled class on ${lessonDate}`,
          409,
          "LESSON_ALREADY_SCHEDULED"
        );
      }
      throw err;
    }
  },

  async remove(id: string, actor: { id: string; role: string }) {
    const existing = await this.getById(id);
    assertCanOwn(existing, actor, "delete");
    assertEditable(existing.status);
    await prisma.lessonPlan.delete({ where: { id } });
  },

  async reschedule(
    id: string,
    lessonDate: string,
    actor: { id: string; role: string }
  ) {
    if (!isValidYmd(lessonDate)) {
      throw planError("lessonDate must be a real calendar date (YYYY-MM-DD)", 400, "INVALID_DATE");
    }
    const existing = await this.getById(id);
    assertCanOwn(existing, actor, "reschedule");
    if (!LESSON_RESCHEDULABLE.has(existing.status)) {
      throw Object.assign(
        new Error("Only draft or returned plans can be dragged to a new date"),
        { status: 409, code: "NOT_RESCHEDULABLE" }
      );
    }
    if (existing.timetableEntryId) {
      await resolveLinkedEntry({
        schoolId: existing.schoolId,
        teacherId: existing.teacherId,
        timetableEntryId: existing.timetableEntryId,
        lessonDate,
      });
      await assertNoLinkedDuplicate(
        existing.schoolId,
        existing.timetableEntryId,
        lessonDate,
        existing.id
      );
    }
    try {
      return await prisma.lessonPlan.update({
        where: { id },
        data: { lessonDate },
      });
    } catch (err: any) {
      if (isUniqueConflict(err)) {
        throw planError(
          `A lesson plan already exists for this scheduled class on ${lessonDate}`,
          409,
          "LESSON_ALREADY_SCHEDULED"
        );
      }
      throw err;
    }
  },

  async listScheduleOptions(schoolId: string, actor: { id: string }) {
    const entries = await prisma.timetableEntry.findMany({
      where: { schoolId, teacherId: actor.id },
      include: {
        schedulePeriod: true,
        bellSchedule: { select: { id: true, name: true } },
      },
      orderBy: [{ dayOfWeek: "asc" }, { schedulePeriod: { orderIndex: "asc" } }],
    });
    if (!entries.length) return [];

    const classroomIds = [...new Set(entries.map((e) => e.classroomId))];
    const allClassrooms = await listClassroomsBySchool(schoolId).catch(() => []);
    const classroomById = new Map(
      allClassrooms.filter((c) => classroomIds.includes(c.id)).map((c) => [c.id, c])
    );
    const subjectIds = [
      ...new Set(
        [
          ...entries.map((e) => e.subjectId),
          ...entries.map((e) => classroomById.get(e.classroomId)?.subjectId || null),
        ].filter(Boolean) as string[]
      ),
    ];
    const gradeIds = [
      ...new Set(
        entries
          .map((e) => classroomById.get(e.classroomId)?.gradeLevelId || null)
          .filter(Boolean) as string[]
      ),
    ];
    const [subjects, grades] = await Promise.all([
      subjectIds.length
        ? prisma.subject.findMany({
            where: { schoolId, id: { in: subjectIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      gradeIds.length
        ? prisma.gradeLevel.findMany({
            where: { schoolId, id: { in: gradeIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    const gradeById = new Map(grades.map((g) => [g.id, g]));
    const subjectById = new Map(subjects.map((s) => [s.id, s]));

    return entries.map((entry) => {
      const period = entry.schedulePeriod;
      const classroom = classroomById.get(entry.classroomId) || null;
      const subjectId = entry.subjectId || classroom?.subjectId || null;
      const subject = subjectId ? subjectById.get(subjectId) : null;
      const gradeLevelId = classroom?.gradeLevelId || null;
      const gradeLevel = gradeLevelId ? gradeById.get(gradeLevelId) : null;
      return {
        timetableEntryId: entry.id,
        schoolId: entry.schoolId,
        teacherId: entry.teacherId,
        teacherName: entry.teacherName,
        bellScheduleId: entry.bellScheduleId,
        bellScheduleName: entry.bellSchedule?.name || "",
        dayOfWeek: entry.dayOfWeek,
        schedulePeriodId: entry.schedulePeriodId,
        periodLabel: periodDisplayLabel(period),
        shortCode: period.shortCode,
        startTime: period.startTime,
        endTime: period.endTime,
        durationMinutes: resolvePeriodDuration(period.startTime, period.endTime) ?? 45,
        classroomId: entry.classroomId,
        classroomName: entry.classroomName,
        subjectId,
        subjectName: subject?.name || entry.subjectName || null,
        gradeLevelId,
        gradeLevelName: gradeLevel?.name || null,
        effectiveFrom: entry.effectiveFrom,
        effectiveTo: entry.effectiveTo,
      };
    });
  },

  async prefillSchedulePlan(
    schoolId: string,
    body: {
      timetableEntryId?: string;
      lessonDate?: string;
      contentSource?: "none" | "template" | "previous_plan" | "syllabus_unit";
      templateId?: string;
      previousPlanId?: string;
      syllabusPlanId?: string;
      unitIndex?: number;
    },
    actor: { id: string; role: string }
  ) {
    const timetableEntryId = String(body.timetableEntryId || "").trim();
    const lessonDate = String(body.lessonDate || "").trim();
    if (!timetableEntryId) {
      throw planError("timetableEntryId is required", 400, "SCHEDULE_LINK_INVALID");
    }
    if (!isValidYmd(lessonDate)) {
      throw planError("lessonDate must be a real calendar date (YYYY-MM-DD)", 400, "INVALID_DATE");
    }

    const entry = await resolveLinkedEntry({
      schoolId,
      teacherId: actor.id,
      timetableEntryId,
      lessonDate,
    });
    const classroom = await getClassroomById(entry.classroomId).catch(() => null);
    const subjectId = entry.subjectId || classroom?.subjectId || null;
    const [subject, grade] = await Promise.all([
      subjectId
        ? prisma.subject.findFirst({
            where: { id: subjectId, schoolId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
      classroom?.gradeLevelId
        ? prisma.gradeLevel.findFirst({
            where: { id: classroom.gradeLevelId, schoolId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
    ]);
    const context = deriveScheduleContext({
      lessonDate,
      entry,
      period: entry.schedulePeriod,
      classroom,
      subject,
      gradeLevel: grade,
      bellScheduleId: entry.bellScheduleId,
    });

    let content: LessonContentSeed | null = null;
    const source = body.contentSource || "none";
    if (source === "template") {
      if (!body.templateId) {
        throw planError("templateId is required for this content source", 400, "PREFILL_SOURCE_INVALID");
      }
      const tpl = await prisma.lessonPlanTemplate.findFirst({
        where: { id: body.templateId, schoolId },
      });
      if (!tpl) throw planError("Template not found", 404, "PREFILL_SOURCE_INVALID");
      content = templateContent(tpl);
    } else if (source === "previous_plan") {
      const previous = body.previousPlanId
        ? await prisma.lessonPlan.findFirst({
            where: { id: body.previousPlanId, schoolId },
          })
        : await prisma.lessonPlan.findFirst({
            where: {
              schoolId,
              teacherId: actor.id,
              lessonDate: { lt: lessonDate },
              ...(context.subjectId ? { subjectId: context.subjectId } : {}),
            },
            orderBy: [{ lessonDate: "desc" }, { updatedAt: "desc" }],
          });
      if (!previous) {
        throw planError("Previous lesson plan not found", 404, "PREFILL_SOURCE_INVALID");
      }
      if (actor.role === "TEACHER" && previous.teacherId !== actor.id) {
        throw planError(
          "You can only reuse your own previous lesson plans",
          403,
          "PREFILL_SOURCE_INVALID"
        );
      }
      content = {
        source: "previous_plan",
        sourceId: previous.id,
        title: previous.title,
        objectives: parseObjectives(previous.objectives),
        standards: previous.standards,
        warmUp: previous.warmUp,
        activities: parseActivities(previous.activities),
        materials: previous.materials ? parseStringList(previous.materials) : [],
        assessment: previous.assessment,
        differentiation: previous.differentiation,
        homework: previous.homework,
      };
    } else if (source === "syllabus_unit") {
      if (!body.syllabusPlanId || body.unitIndex == null) {
        throw planError(
          "syllabusPlanId and unitIndex are required for this content source",
          400,
          "PREFILL_SOURCE_INVALID"
        );
      }
      const syllabus = await prisma.syllabusPlan.findFirst({
        where: { id: body.syllabusPlanId, schoolId },
      });
      if (!syllabus) throw planError("Syllabus plan not found", 404, "PREFILL_SOURCE_INVALID");
      if (syllabus.status === "REJECTED") {
        throw planError("Rejected syllabi cannot be used to seed lesson plans", 409, "PREFILL_SOURCE_INVALID");
      }
      const units = parseSyllabusUnits(syllabus.units);
      const unit = units[body.unitIndex];
      if (!unit) throw planError("Unit index out of range", 400, "PREFILL_SOURCE_INVALID");
      const seed = mapSyllabusUnitToLessonPlanSeed(syllabus, unit, body.unitIndex);
      content = {
        source: "syllabus",
        sourceId: syllabus.id,
        sourceLabel: seed.syllabusUnitLabel || null,
        title: seed.title,
        objectives: seed.objectives,
        standards: seed.standards,
        warmUp: seed.warmUp,
        activities: seed.activities,
        materials: seed.materials,
        assessment: seed.assessment,
        differentiation: seed.differentiation,
        syllabusPlanId: seed.syllabusPlanId,
        syllabusTitle: seed.syllabusTitle,
        syllabusUnitIndex: seed.syllabusUnitIndex,
        syllabusUnitLabel: seed.syllabusUnitLabel,
      } as any;
    } else if (source !== "none") {
      throw planError("Unknown content source", 400, "PREFILL_SOURCE_INVALID");
    }

    const existingPlan = await prisma.lessonPlan.findFirst({
      where: { schoolId, timetableEntryId, lessonDate },
      select: { id: true, title: true, status: true },
    });

    return {
      context,
      existingPlan,
      fields: buildLessonPrefillFields({ context, content }),
    };
  },

  async listTemplates(
    schoolId: string,
    opts?: { subjectId?: string; mine?: string; userId?: string }
  ) {
    const where: any = { schoolId };
    if (opts?.subjectId) where.subjectId = opts.subjectId;
    if (opts?.mine === "1" && opts.userId) where.createdById = opts.userId;
    return prisma.lessonPlanTemplate.findMany({
      where,
      orderBy: { updatedAt: "desc" },
    });
  },

  async syllabusCoverage(
    schoolId: string,
    syllabusPlanId: string,
    opts: { classroomId?: string; teacherId?: string } = {}
  ) {
    const syllabus = await prisma.syllabusPlan.findFirst({ where: { id: syllabusPlanId, schoolId } });
    if (!syllabus) throw Object.assign(new Error("Syllabus plan not found"), { status: 404 });
    const units = parseSyllabusUnits((syllabus as any).units);
    const where: any = { schoolId, syllabusPlanId };
    if (opts.classroomId) where.classroomId = opts.classroomId;
    if (opts.teacherId) where.teacherId = opts.teacherId;
    const plans = await prisma.lessonPlan.findMany({
      where,
      orderBy: [{ lessonDate: "asc" }, { updatedAt: "desc" }],
      select: {
        id: true,
        title: true,
        lessonDate: true,
        status: true,
        classroomId: true,
        classroomName: true,
        teacherId: true,
        teacherName: true,
        syllabusUnitIndex: true,
        syllabusUnitLabel: true,
      } as any,
    });

    const byIndex = new Map<number, any[]>();
    const unlinked: any[] = [];
    for (const p of plans as any[]) {
      const idx = p.syllabusUnitIndex;
      if (idx === 0 || Number(idx) > 0) {
        const n = Number(idx);
        byIndex.set(n, [...(byIndex.get(n) || []), p]);
      } else {
        unlinked.push(p);
      }
    }

    const rank: Record<string, number> = { DRAFT: 1, SUBMITTED: 2, RETURNED: 2, APPROVED: 3 };
    const unitRows = units.map((unit: any, index: number) => {
      const linked = byIndex.get(index) || [];
      let statusSummary = "NOT_PLANNED";
      if (linked.length > 0) {
        statusSummary = linked
          .slice()
          .sort((a: any, b: any) => (rank[String(b.status)] || 0) - (rank[String(a.status)] || 0))[0].status || "PLANNED";
      }
      return {
        unitIndex: index,
        week: unit?.week || "",
        topic: unit?.topic || "",
        label: syllabusUnitLabel(unit, index),
        lessonPlans: linked,
        lessonCount: linked.length,
        statusSummary,
      };
    });

    const plannedCount = unitRows.filter((u) => u.lessonCount > 0).length;
    const nextUnplanned = unitRows.find((u) => u.lessonCount === 0) || null;
    return {
      syllabus: {
        id: (syllabus as any).id,
        title: (syllabus as any).title,
        subjectName: (syllabus as any).subjectName,
        gradeLevelName: (syllabus as any).gradeLevelName,
      },
      totalUnits: unitRows.length,
      plannedCount,
      unplannedCount: Math.max(0, unitRows.length - plannedCount),
      nextUnplannedUnitIndex: nextUnplanned ? nextUnplanned.unitIndex : null,
      units: unitRows,
      unlinkedLessonPlans: unlinked,
    };
  },

  async saveAsTemplate(id: string, actor: { id: string; name: string; role: string }) {
    const existing = await this.getById(id);
    assertCanOwn(existing, actor, "save as template");
    return prisma.lessonPlanTemplate.create({
      data: {
        schoolId: existing.schoolId,
        createdById: actor.id,
        createdByName: actor.name || existing.teacherName,
        title: existing.title,
        subjectId: existing.subjectId,
        subjectName: existing.subjectName,
        gradeLevelId: existing.gradeLevelId,
        gradeLevelName: existing.gradeLevelName,
        durationMinutes: existing.durationMinutes,
        periodLabel: existing.periodLabel,
        objectives: existing.objectives,
        standards: existing.standards,
        warmUp: existing.warmUp,
        activities: existing.activities,
        materials: existing.materials,
        assessment: existing.assessment,
        differentiation: existing.differentiation,
        homework: existing.homework,
        sourceLessonPlanId: existing.id,
      },
    });
  },

  async createFromTemplate(
    schoolId: string,
    templateId: string,
    data: { lessonDate?: string; classroomId?: string; classroomName?: string },
    actor: { id: string; name: string; role: string }
  ) {
    const tpl = await prisma.lessonPlanTemplate.findFirst({
      where: { id: templateId, schoolId },
    });
    if (!tpl) {
      throw Object.assign(new Error("Template not found"), { status: 404 });
    }
    return this.create(
      schoolId,
      {
        subjectId: tpl.subjectId,
        subjectName: tpl.subjectName,
        gradeLevelId: tpl.gradeLevelId,
        gradeLevelName: tpl.gradeLevelName,
        classroomId: data.classroomId,
        classroomName: data.classroomName,
        title: tpl.title,
        lessonDate: data.lessonDate,
        durationMinutes: tpl.durationMinutes,
        periodLabel: tpl.periodLabel,
        objectives: tpl.objectives,
        standards: tpl.standards,
        warmUp: tpl.warmUp,
        activities: tpl.activities,
        materials: tpl.materials,
        assessment: tpl.assessment,
        differentiation: tpl.differentiation,
        homework: tpl.homework,
        teacherId: actor.id,
        teacherName: actor.name,
      },
      actor
    );
  },

  async deleteTemplate(
    id: string,
    actor: { id: string; role: string; capabilities?: string[] }
  ) {
    const tpl = await prisma.lessonPlanTemplate.findUnique({ where: { id } });
    if (!tpl) {
      throw Object.assign(new Error("Template not found"), { status: 404 });
    }
    const canManage = await actorHasCapability(actor, "action.lesson_plans.approve", [
      ...LESSON_REVIEWER_ROLES,
    ]);
    if (!canManage && tpl.createdById !== actor.id) {
      throw Object.assign(new Error("You can only delete your own templates"), { status: 403 });
    }
    await prisma.lessonPlanTemplate.delete({ where: { id } });
  },

  async listSyllabusUnits(schoolId: string, actor?: { id: string; role: string; capabilities?: string[] }) {
    const where: any = { schoolId };
    if (actor?.role === "TEACHER") {
      // Teachers see their own syllabi (any status) + approved syllabi from school (shared/templates/future approved).
      where.OR = [{ teacherId: actor.id }, { status: "APPROVED" }];
    }
    const rows = await prisma.syllabusPlan.findMany({
      where,
      orderBy: { updatedAt: "desc" },
    });
    return rows.map((s) => ({
      id: s.id,
      title: s.title,
      subjectId: s.subjectId,
      subjectName: s.subjectName,
      gradeLevelId: s.gradeLevelId,
      gradeLevelName: s.gradeLevelName,
      teacherId: s.teacherId,
      teacherName: s.teacherName,
      academicYear: s.academicYear,
      standardsFramework: s.standardsFramework,
      objectives: parseObjectives(s.objectives),
      units: parseSyllabusUnits(s.units),
    }));
  },

  async createFromSyllabusUnit(
    schoolId: string,
    body: {
      syllabusPlanId: string;
      unitIndex: number;
      lessonDate?: string;
      classroomId?: string;
      classroomName?: string;
    },
    actor: { id: string; name: string; role: string }
  ) {
    const syllabus = await prisma.syllabusPlan.findFirst({
      where: { id: body.syllabusPlanId, schoolId },
    });
    if (!syllabus) {
      throw Object.assign(new Error("Syllabus plan not found"), { status: 404 });
    }
    if (syllabus.status === "REJECTED") {
      throw Object.assign(new Error("Rejected syllabi cannot be used to seed lesson plans"), {
        status: 409,
      });
    }
    const units = parseSyllabusUnits(syllabus.units);
    const unit = units[body.unitIndex];
    if (!unit) {
      throw Object.assign(new Error("Unit index out of range"), { status: 400 });
    }

    const seed = mapSyllabusUnitToLessonPlanSeed(syllabus, unit, body.unitIndex);

    return this.create(
      schoolId,
      {
        subjectId: seed.subjectId,
        subjectName: seed.subjectName,
        gradeLevelId: seed.gradeLevelId,
        gradeLevelName: seed.gradeLevelName,
        classroomId: body.classroomId,
        classroomName: body.classroomName,
        syllabusPlanId: seed.syllabusPlanId,
        syllabusTitle: seed.syllabusTitle,
        syllabusUnitIndex: seed.syllabusUnitIndex,
        syllabusUnitLabel: seed.syllabusUnitLabel,
        title: seed.title,
        lessonDate: body.lessonDate,
        durationMinutes: 45,
        objectives: seed.objectives,
        standards: seed.standards,
        warmUp: seed.warmUp || undefined,
        activities: seed.activities,
        materials: seed.materials,
        assessment: seed.assessment || null,
        differentiation: seed.differentiation || null,
        teacherId: actor.id,
        teacherName: actor.name,
      },
      actor
    );
  },

  async shareToClassroom(id: string, actor: { id: string; role: string; capabilities?: string[]; name?: string }) {
    const existing = await this.getById(id);
    assertCanOwn(existing, actor, "share");
    if (existing.classroomPostId) {
      return existing; // idempotent: already shared
    }
    if (!existing.classroomId) {
      throw Object.assign(new Error("Assign a classroom before sharing this lesson plan"), { status: 400 });
    }
    const classroom = await getClassroomById(existing.classroomId).catch(() => null);
    if (!classroom) {
      throw Object.assign(new Error("Classroom not found for this lesson plan"), { status: 404 });
    }
    if (classroom.schoolId && classroom.schoolId !== existing.schoolId) {
      throw Object.assign(new Error("Classroom does not belong to this school"), { status: 403 });
    }
    const post = await shareLessonPlanToClassroom(existing, actor);
    const updated = await prisma.lessonPlan.update({
      where: { id },
      data: {
        classroomPostId: post.id,
        // These fields are safe after migration is applied; ignored by TS until client regen.
        ...( { sharedAt: new Date(), sharedById: actor.id, shareStatus: "SHARED" } as any ),
      } as any,
    });

    // Best-effort audit event (available after migration).
    try {
      const anyPrisma = prisma as any;
      if (anyPrisma.lessonPlanEvent?.create) {
        await anyPrisma.lessonPlanEvent.create({
          data: {
            schoolId: existing.schoolId,
            lessonPlanId: existing.id,
            actorId: actor.id,
            actorName: (actor as any).name || null,
            eventType: "SHARED_TO_CLASSROOM",
            fromStatus: existing.status,
            toStatus: existing.status,
            meta: JSON.stringify({ classroomPostId: post.id, classroomId: existing.classroomId }),
          },
        });
      }
    } catch (err) {
      console.warn("lesson plan share event not recorded:", err);
    }

    return updated;
  },
};
