import bcrypt from "bcryptjs";
import prisma from "../lib/prisma";
import { fetchSchoolGradeLevelsInternal } from "../lib/academicClient";
import { parseSecurityPolicy, DEFAULT_SECURITY_POLICY } from "../lib/securityPolicy";
import {
  staffQuotaHeadroom,
  studentQuotaHeadroom,
  type StaffQuotaClient,
} from "../lib/quotaEnforcement";
import { userService } from "./userService";
import { parentAccessService } from "./parentAccessService";
import { emailAuthService } from "./emailAuthService";
import { temporaryPasswordFields } from "../lib/credentialCrypto";
import { generateTemporaryPassword } from "../lib/tempPassword";
import { createZipArchive } from "../lib/zip";
import { allocateStudentId } from "./studentIdService";
import { allocateIdentityNumber, withStudentIdRetry } from "./idNumberService";
import { normalizeSuppliedIdentityNumber } from "../lib/identityNumberGeneration";
import { CUSTOM_ROLE_PREFIX } from "../lib/roleChange";
import {
  type ClassGroupRef,
  filterNonEmptyRows,
  normalizeRowKeys,
  staffImportTemplateCsv,
  staffRolesAllowedForActor,
  studentImportKeysCsv,
  studentImportTemplateCsv,
  teacherImportTemplateCsv,
  type StudentImportKeyRow,
  validateStaffRows,
  validateStudentRows,
  validateTeacherRows,
  type BulkImportPreviewResult,
  type PreparedStaffRow,
  type PreparedStudentRow,
} from "../domain/bulkImport";

function extractRows(body: any): Record<string, unknown>[] {
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  return filterNonEmptyRows(rows as Record<string, unknown>[]);
}

async function existingEmailSet(emails: string[]): Promise<Set<string>> {
  if (!emails.length) return new Set();
  const found = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { email: true },
  });
  return new Set(found.map((u) => u.email.toLowerCase()));
}

async function allocateAvoidingUsed(
  schoolId: string,
  kind: "STUDENT" | "STAFF",
  used: Set<string>
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const value =
      kind === "STUDENT"
        ? await allocateStudentId(schoolId)
        : await allocateIdentityNumber(schoolId, "STAFF");
    if (!used.has(value)) {
      used.add(value);
      return value;
    }
  }
  throw Object.assign(new Error("Could not allocate an identity number, try again"), {
    status: 503,
  });
}

type StudentImportFailure = {
  index: number;
  rowNumber?: number;
  email: string | null;
  errors: string[];
};

function normalizedImportEmails(rows: Record<string, unknown>[]) {
  const students: string[] = [];
  const parents = new Set<string>();
  for (const raw of rows) {
    const { row } = normalizeRowKeys(raw, "student");
    const email = String(row.email || "")
      .trim()
      .toLowerCase();
    const parentEmail = String(row.parentEmail || "")
      .trim()
      .toLowerCase();
    const parent2Email = String(row.parent2Email || "")
      .trim()
      .toLowerCase();
    if (email) students.push(email);
    if (parentEmail && parentEmail !== email) parents.add(parentEmail);
    if (parent2Email && parent2Email !== email) parents.add(parent2Email);
  }
  return { students, parents: [...parents] };
}

function normalizedImportStudentIds(rows: Record<string, unknown>[]): string[] {
  const ids = new Set<string>();
  for (const raw of rows) {
    const { row } = normalizeRowKeys(raw, "student");
    const studentIdNumber = normalizeSuppliedIdentityNumber(row.studentIdNumber);
    if (studentIdNumber) ids.add(studentIdNumber);
  }
  return [...ids];
}

function normalizedImportEmployeeIds(rows: Record<string, unknown>[]): string[] {
  const ids = new Set<string>();
  for (const raw of rows) {
    const { row } = normalizeRowKeys(raw, "staff");
    const employeeId = String(row.employeeId || "")
      .trim()
      .toUpperCase();
    if (employeeId) ids.add(employeeId);
  }
  return [...ids];
}

async function existingStudentIdSet(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const found = await prisma.user.findMany({
    where: { studentIdNumber: { in: ids } },
    select: { studentIdNumber: true },
  });
  return new Set(found.map((u) => u.studentIdNumber).filter(Boolean) as string[]);
}

async function existingEmployeeIdSet(schoolId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const found = await prisma.user.findMany({
    where: { schoolId, employeeId: { in: ids } } as any,
    select: { employeeId: true } as any,
  });
  return new Set((found as any[]).map((u) => u.employeeId).filter(Boolean) as string[]);
}

async function blockedParentEmailSet(schoolId: string, emails: string[]): Promise<Set<string>> {
  if (!emails.length) return new Set();
  const found = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { email: true, role: true, schoolId: true },
  });
  return new Set(
    found
      .filter((u) => u.role !== "PARENT" || (u.schoolId && u.schoolId !== schoolId))
      .map((u) => u.email.toLowerCase())
  );
}

function failedRowsFromValidation(
  rows: Record<string, unknown>[],
  validated: { rows: Array<{ index: number; rowNumber?: number; ok: boolean; errors: string[] }> }
): StudentImportFailure[] {
  return validated.rows
    .filter((row) => !row.ok)
    .map((row) => {
      const { row: normalized } = normalizeRowKeys(rows[row.index] || {}, "student");
      return {
        index: row.index,
        rowNumber: row.rowNumber,
        email: String(normalized.email || "")
          .trim()
          .toLowerCase()
          .replace(/^$/, "") || null,
        errors: row.errors,
      };
    });
}

async function loadGradeLevels(schoolId: string) {
  const raw = await fetchSchoolGradeLevelsInternal(schoolId);
  const list = Array.isArray(raw) ? raw : raw?.gradeLevels || raw?.data || [];
  return (list as any[])
    .map((g) => ({ id: String(g.id), name: String(g.name || "") }))
    .filter((g) => g.id && g.name);
}

async function loadClassrooms(schoolId: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  const res = await fetch(`${CLASSROOM_URL}/api/internal/schools/${schoolId}/classrooms`, {
    headers,
  });
  if (!res.ok) throw new Error(`Unable to load classrooms (${res.status})`);
  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : raw?.items || raw?.classrooms || [];
  return (list as any[])
    .map((c) => ({
      id: String(c.id || ""),
      name: String(c.name || ""),
      classCode: String(c.classCode || c.code || ""),
      gradeLevelId: String(c.gradeLevelId || ""),
      schoolYearId: String(c.schoolYearId || ""),
      subjectId: String(c.subjectId || ""),
      stream: String(c.stream || ""),
      streamPolicy: String(c.streamPolicy || "INHERIT"),
    }))
    .filter((c) => c.id && (c.classCode || c.name));
}

function classGroupsFromClassrooms(
  classrooms: Awaited<ReturnType<typeof loadClassrooms>> | null
): ClassGroupRef[] {
  return (classrooms || [])
    .filter((classroom) => !classroom.subjectId)
    .map((classroom) => ({
      id: classroom.id,
      name: classroom.name,
      classCode: classroom.classCode,
      gradeLevelId: classroom.gradeLevelId,
    }));
}

async function sendVerificationEmailsInBatches(
  users: Array<{ id: string; email: string }>
): Promise<string[]> {
  const warnings: string[] = [];
  const concurrency = 10;
  for (let i = 0; i < users.length; i += concurrency) {
    const batch = users.slice(i, i + concurrency);
    const results = await Promise.allSettled(
      batch.map((user) => emailAuthService.sendVerificationEmail(user.id))
    );
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        warnings.push(
          `${batch[index].email}: verification email failed — ${result.reason?.message || "unknown error"}`
        );
      }
    });
  }
  return warnings;
}

async function loadTenantStudentImportKeys(schoolId: string): Promise<StudentImportKeyRow[]> {
  const [gradeResult, classroomResult] = await Promise.allSettled([
    loadGradeLevels(schoolId),
    loadClassrooms(schoolId),
  ]);

  const gradeLevels = gradeResult.status === "fulfilled" ? gradeResult.value : [];
  const classrooms = classroomResult.status === "fulfilled" ? classroomResult.value : [];
  const warnings: StudentImportKeyRow[] = [];
  if (gradeResult.status === "rejected") {
    warnings.push({
      key: "warning",
      value: "gradeLevels unavailable",
      details: "Grade-level keys could not be loaded; download again after the academic service recovers.",
    });
  }
  if (classroomResult.status === "rejected") {
    warnings.push({
      key: "warning",
      value: "classroomCodes unavailable",
      details:
        "Class-group keys could not be loaded; download again after the classroom service recovers.",
    });
  }

  const gradeNameById = new Map(gradeLevels.map((grade) => [grade.id, grade.name]));
  const rows: StudentImportKeyRow[] = [];
  for (const grade of [...gradeLevels].sort((a, b) => a.name.localeCompare(b.name))) {
    rows.push({
      key: "gradeLevel",
      value: grade.name,
      label: grade.name,
      id: grade.id,
      details: "Use in the gradeLevel column",
    });
  }
  const classGroups = classrooms.filter((classroom) => !classroom.subjectId);
  for (const classroom of [...classGroups].sort((a, b) =>
    (a.classCode || a.name).localeCompare(b.classCode || b.name)
  )) {
    const gradeName = classroom.gradeLevelId
      ? gradeNameById.get(classroom.gradeLevelId) || classroom.gradeLevelId
      : "";
    rows.push({
      key: "classroomCode",
      value: classroom.classCode || classroom.name,
      label: classroom.name,
      id: classroom.id,
      details: gradeName ? `gradeLevel:${gradeName}; classGroup` : "classGroup",
    });
    rows.push({
      key: "classGroup",
      value: classroom.name || classroom.classCode,
      label: classroom.name || classroom.classCode,
      id: classroom.id,
      details: gradeName ? `gradeLevel:${gradeName}` : "class group",
    });
  }
  for (const cohort of ["NEW", "RETURNING"]) {
    rows.push({
      key: "feeCohort",
      value: cohort,
      label: cohort === "NEW" ? "New student" : "Returning student",
      details: "Accepted value",
    });
  }
  for (const stream of ["ARTS", "SCIENCE"]) {
    rows.push({
      key: "stream",
      value: stream,
      label: stream === "ARTS" ? "Arts" : "Science",
      details: "Use in the stream column (optional unless streams are enabled)",
    });
  }
  return [...rows, ...warnings];
}

function studentTemplateOptionsFromKeys(rows: StudentImportKeyRow[]): Record<string, string[]> {
  const valuesFor = (key: string) =>
    [...new Set(rows.filter((row) => row.key === key).map((row) => row.value).filter(Boolean))];
  const warnings = rows
    .filter((row) => row.key === "warning")
    .map((row) => row.details || row.value)
    .filter(Boolean);
  return {
    classGroup: valuesFor("classGroup"),
    gradeLevel: valuesFor("gradeLevel"),
    classroomCode: valuesFor("classroomCode"),
    feeCohort: valuesFor("feeCohort"),
    stream: valuesFor("stream"),
    ...(warnings.length ? { warnings } : {}),
  };
}

async function loadPasswordPolicy(schoolId: string) {
  const school = await prisma.school.findUnique({
    where: { id: schoolId },
    select: { securityPolicy: true },
  });
  return parseSecurityPolicy(school?.securityPolicy) || DEFAULT_SECURITY_POLICY;
}

async function loadStreamEnforcement(schoolId: string) {
  const school = await prisma.school.findUnique({
    where: { id: schoolId },
    select: { streamEnforcement: true },
  });
  return Boolean(school?.streamEnforcement);
}

const CLASSROOM_URL = process.env.CLASSROOM_URL || "http://localhost:3014";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

type ClassAssignReason = "not_found" | "stream_mismatch" | "member_failed";
type ClassAssignResult = { ok: boolean; reason?: ClassAssignReason };

/**
 * A student can only join a single-stream classroom when their stream matches.
 * When the student has no stream yet, adopt the classroom's stream (the class
 * is the authoritative placement); never silently override an existing one.
 */
async function matchStudentStreamToClassroom(
  userId: string,
  classroom: { stream?: string | null; streamPolicy?: string | null }
): Promise<"ok" | "stream_mismatch"> {
  const classStream = String(classroom.stream || "").toUpperCase();
  const policy = String(classroom.streamPolicy || "INHERIT").toUpperCase();
  if (!classStream || policy === "OFF") return "ok";
  const student = await prisma.user.findUnique({
    where: { id: userId },
    select: { stream: true },
  });
  const studentStream = String(student?.stream || "").toUpperCase();
  if (!studentStream) {
    await prisma.user.update({ where: { id: userId }, data: { stream: classStream } });
    return "ok";
  }
  return studentStream === classStream ? "ok" : "stream_mismatch";
}

async function addStudentMember(
  classroomId: string,
  userId: string
): Promise<ClassAssignResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  const memberRes = await fetch(`${CLASSROOM_URL}/api/internal/classrooms/${classroomId}/members`, {
    method: "POST",
    headers,
    body: JSON.stringify({ userId, role: "STUDENT" }),
  });
  if (memberRes.ok) return { ok: true };
  const data = await memberRes.json().catch(() => null);
  return {
    ok: false,
    reason: data?.code === "CLASSROOM_STREAM_MISMATCH" ? "stream_mismatch" : "member_failed",
  };
}

async function assignStudentClassroomByCode(
  schoolId: string,
  userId: string,
  classroomCode: string,
  knownClassrooms?: Awaited<ReturnType<typeof loadClassrooms>> | null
): Promise<ClassAssignResult> {
  const code = String(classroomCode || "").trim();
  if (!code) return { ok: false };
  let classrooms = knownClassrooms;
  if (!classrooms) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
    const listRes = await fetch(`${CLASSROOM_URL}/api/internal/schools/${schoolId}/classrooms`, {
      headers,
    });
    if (!listRes.ok) return { ok: false, reason: "not_found" };
    const list = await listRes.json();
    classrooms = (Array.isArray(list) ? list : []).map((c: any) => ({
      id: String(c.id || ""),
      name: String(c.name || ""),
      classCode: String(c.classCode || c.code || ""),
      gradeLevelId: String(c.gradeLevelId || ""),
      schoolYearId: String(c.schoolYearId || ""),
      subjectId: String(c.subjectId || ""),
      stream: String(c.stream || ""),
      streamPolicy: String(c.streamPolicy || "INHERIT"),
    }));
  }
  const match = classrooms.find(
    (c: any) =>
      String(c.classCode || c.code || c.name || "")
        .trim()
        .toLowerCase() === code.toLowerCase()
  );
  if (!match?.id) return { ok: false, reason: "not_found" };
  const streamCheck = await matchStudentStreamToClassroom(userId, match);
  if (streamCheck !== "ok") return { ok: false, reason: streamCheck };
  return addStudentMember(match.id, userId);
}

async function assignStudentClassroomById(
  schoolId: string,
  userId: string,
  classroomId: string
): Promise<ClassAssignResult> {
  const id = String(classroomId || "").trim();
  if (!id) return { ok: false };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  const listRes = await fetch(`${CLASSROOM_URL}/api/internal/schools/${schoolId}/classrooms`, {
    headers,
  });
  if (!listRes.ok) return { ok: false, reason: "not_found" };
  const list = await listRes.json();
  const classrooms = Array.isArray(list) ? list : [];
  const match = classrooms.find((classroom: any) => String(classroom.id) === id);
  if (!match) return { ok: false, reason: "not_found" };
  const streamCheck = await matchStudentStreamToClassroom(userId, match);
  if (streamCheck !== "ok") return { ok: false, reason: streamCheck };
  return addStudentMember(id, userId);
}

/**
 * Roles an actor may use in a staff import: the built-in assignable roles plus
 * this school's active custom roles, so every role picker offers them.
 */
async function allowedStaffImportRoles(
  schoolId: string,
  actorRole?: string | null
): Promise<string[]> {
  const base = staffRolesAllowedForActor(actorRole);
  const custom = await prisma.customRole.findMany({
    where: { schoolId, isActive: true },
    select: { id: true },
  });
  return [...base, ...custom.map((role) => `${CUSTOM_ROLE_PREFIX}${role.id}`)];
}

function previewPayload(result: BulkImportPreviewResult) {
  return {
    ok: result.ok,
    canImport: result.canImport,
    importableCount: result.importableCount,
    rowCount: result.rowCount,
    validCount: result.validCount,
    errorCount: result.errorCount,
    warnings: result.warnings,
    rows: result.rows,
  };
}

export const bulkImportService = {
  studentTemplateCsv: studentImportTemplateCsv,
  staffTemplateCsv: staffImportTemplateCsv,

  async studentTemplateOptions(schoolId: string): Promise<Record<string, string[]>> {
    const keys = await loadTenantStudentImportKeys(schoolId);
    return studentTemplateOptionsFromKeys(keys);
  },

  async staffTemplateOptions(
    schoolId: string,
    actorRole?: string | null
  ): Promise<Record<string, string[]>> {
    return { staffRole: await allowedStaffImportRoles(schoolId, actorRole) };
  },

  teacherTemplateOptions(): Record<string, string[]> {
    return {};
  },

  async studentTemplateBundle(schoolId: string): Promise<Buffer> {
    const keys = await loadTenantStudentImportKeys(schoolId);
    return createZipArchive([
      { name: "student-import-template.csv", content: studentImportTemplateCsv() },
      { name: "student-import-keys.csv", content: studentImportKeysCsv(keys) },
    ]);
  },

  async previewStudents(schoolId: string, body: any) {
    const rows = extractRows(body);
    if (!rows.length) {
      return {
        ok: false,
        canImport: false,
        rowCount: 0,
        validCount: 0,
        errorCount: 0,
        warnings: [],
        rows: [{ index: 0, ok: false, errors: ["No data rows found"] }],
      };
    }
    let gradeLevels: { id: string; name: string }[] = [];
    try {
      gradeLevels = await loadGradeLevels(schoolId);
    } catch (err: any) {
      throw Object.assign(new Error(err?.message || "Failed to load grade levels"), {
        status: 502,
      });
    }
    const classGroups = classGroupsFromClassrooms(
      await loadClassrooms(schoolId).catch(() => null)
    );
    const { students: normalizedEmails, parents: parentEmails } = normalizedImportEmails(rows);
    const existingAll = await existingEmailSet(normalizedEmails);
    const existingStudentIds = await existingStudentIdSet(normalizedImportStudentIds(rows));
    const blockedParentEmails = await blockedParentEmailSet(schoolId, parentEmails);
    const passwordPolicy = await loadPasswordPolicy(schoolId);
    const streamEnforcement = await loadStreamEnforcement(schoolId);

    const result = validateStudentRows({
      rows,
      gradeLevels,
      classGroups,
      existingEmails: existingAll,
      existingStudentIds,
      blockedParentEmails,
      passwordPolicy,
      streamEnforcement,
    });
    const preview = previewPayload(result);
    if (streamEnforcement) {
      const counts = { ARTS: 0, SCIENCE: 0, UNASSIGNED: 0 };
      for (const row of result.prepared) {
        if (row.stream === "ARTS") counts.ARTS++;
        else if (row.stream === "SCIENCE") counts.SCIENCE++;
        else counts.UNASSIGNED++;
      }
      (preview as any).streamCounts = counts;
      preview.warnings = [
        ...preview.warnings,
        `Streams: Arts ${counts.ARTS}, Science ${counts.SCIENCE}, Unassigned ${counts.UNASSIGNED}.`,
      ];
    }
    const headroom = await studentQuotaHeadroom(schoolId);
    if (headroom) {
      preview.importableCount = Math.min(preview.validCount, headroom.remaining);
      if (preview.validCount > headroom.remaining) {
        preview.warnings = [
          ...preview.warnings,
          `Student seat limit allows ${headroom.remaining} more student(s); ${
            preview.validCount - headroom.remaining
          } valid row(s) will be skipped.`,
        ];
      }
      if (preview.importableCount === 0) preview.canImport = false;
    }
    return preview;
  },

  async importStudents(schoolId: string, body: any) {
    const rows = extractRows(body);
    if (!rows.length) {
      const err: any = new Error("No data rows found");
      err.status = 400;
      err.preview = {
        ok: false,
        canImport: false,
        rowCount: 0,
        validCount: 0,
        errorCount: 0,
        warnings: [],
        rows: [{ index: 0, ok: false, errors: ["No data rows found"] }],
      };
      throw err;
    }

    let gradeLevels: { id: string; name: string }[] = [];
    try {
      gradeLevels = await loadGradeLevels(schoolId);
    } catch (e: any) {
      throw Object.assign(new Error(e?.message || "Failed to load grade levels"), { status: 502 });
    }
    const classrooms = await loadClassrooms(schoolId).catch(() => null);
    const classGroups = classGroupsFromClassrooms(classrooms);

    const { students: normalizedEmails, parents: parentEmails } = normalizedImportEmails(rows);
    const existingAll = await existingEmailSet(normalizedEmails);
    const existingStudentIds = await existingStudentIdSet(normalizedImportStudentIds(rows));
    const blockedParentEmails = await blockedParentEmailSet(schoolId, parentEmails);
    const passwordPolicy = await loadPasswordPolicy(schoolId);

    const validated = validateStudentRows({
      rows,
      gradeLevels,
      classGroups,
      existingEmails: existingAll,
      existingStudentIds,
      blockedParentEmails,
      passwordPolicy,
      streamEnforcement: await loadStreamEnforcement(schoolId),
    });
    if (!validated.canImport) {
      const err: any = new Error("Import validation failed");
      err.status = 400;
      err.preview = previewPayload(validated);
      throw err;
    }

    const headroom = await studentQuotaHeadroom(schoolId);
    if (headroom && headroom.remaining <= 0) {
      const err: any = new Error(`Student seat limit reached (${headroom.limit})`);
      err.status = 403;
      err.code = "QUOTA_EXCEEDED";
      err.preview = {
        ...previewPayload(validated),
        canImport: false,
        importableCount: 0,
        warnings: [
          ...validated.warnings,
          `Student seat limit reached (${headroom.limit}). Upgrade your plan or free a seat.`,
        ],
      };
      err.details = { reason: "QUOTA_EXCEEDED", failedCount: validated.validCount };
      throw err;
    }

    const warnings = [...validated.warnings];
    const verifyEmails = await emailAuthService.isEmailVerificationRequired();
    const failed: StudentImportFailure[] = failedRowsFromValidation(rows, validated);
    const prepared = validated.prepared as PreparedStudentRow[];
    const validIndices = validated.rows.filter((row) => row.ok).map((row) => row.index);

    // Build a set of parent emails that already exist in the system
    const allParentEmails = new Set<string>();
    for (const r of rows) {
      const { row: normalized } = normalizeRowKeys(r, "student");
      if (String(normalized.parentEmail || "").trim()) allParentEmails.add(String(normalized.parentEmail || "").trim().toLowerCase());
      if (String(normalized.parent2Email || "").trim()) allParentEmails.add(String(normalized.parent2Email || "").trim().toLowerCase());
    }
    const existingParentEmails = await existingEmailSet(Array.from(allParentEmails));

    const accepted: PreparedStudentRow[] = [];
    const acceptedIndices: number[] = [];
    prepared.forEach((row, position) => {
      if (headroom && position >= headroom.remaining) {
        failed.push({
          index: validIndices[position],
          rowNumber: validated.rows[validIndices[position]]?.rowNumber,
          email: row.email,
          errors: [
            `Student seat limit allows ${headroom.remaining} more student(s); this valid row was skipped.`,
          ],
        });
        return;
      }
      accepted.push(row);
      acceptedIndices.push(validIndices[position]);
    });
    if (headroom && prepared.length > headroom.remaining) {
      warnings.push(
        `Student seat limit allows ${headroom.remaining} more student(s); ${
          prepared.length - headroom.remaining
        } valid row(s) were skipped.`
      );
    }

    type CreatedStudent = {
      id: string;
      name: string;
      email: string;
      role: string;
      studentIdNumber?: string | null;
      gradeLevelId: string | null;
      feeCohort: string | null;
      temporaryPassword: string;
      classroomCode?: string | null;
      classroomId?: string | null;
      documents: PreparedStudentRow["documents"];
      customFields: PreparedStudentRow["customFields"];
      parentName: string | null;
      parentEmail: string | null;
      parentTemporaryPassword?: string;
      parentAccessCode?: string;
      parentCreated: boolean;
      parentLinkFailed: boolean;
      parent2Name: string | null;
      parent2Email: string | null;
      parent2TemporaryPassword?: string;
      parent2AccessCode?: string;
      parent2Created: boolean;
      parent2LinkFailed: boolean;
    };

    const created: CreatedStudent[] = [];
    const verificationTargets: Array<{ id: string; email: string }> = [];
    const usedStudentIds = new Set(
      accepted.map((row) => row.studentIdNumber).filter((value): value is string => Boolean(value))
    );
    for (let i = 0; i < accepted.length; i++) {
      const row = accepted[i];
      const index = acceptedIndices[i];
      let user: {
        id: string;
        name: string;
        email: string;
        role: string;
        studentIdNumber?: string | null;
        gradeLevelId: string | null;
      } | null = null;
      try {
        const clash = await prisma.user.findUnique({
          where: { email: row.email },
          select: { id: true },
        });
        if (clash) {
          failed.push({
            index,
            rowNumber: validated.rows[index]?.rowNumber,
            email: row.email,
            errors: ["email already exists"],
          });
          continue;
        }
        if (row.studentIdNumber) {
          const idClash = await prisma.user.findUnique({
            where: { studentIdNumber: row.studentIdNumber },
            select: { id: true },
          });
          if (idClash) {
            failed.push({
              index,
              rowNumber: validated.rows[index]?.rowNumber,
              email: row.email,
              errors: ["studentIdNumber already exists"],
            });
            continue;
          }
        }
        const passwordHash = bcrypt.hashSync(row.temporaryPassword, 12);
        user = (await withStudentIdRetry(
          row.studentIdNumber || null,
          () => allocateAvoidingUsed(schoolId, "STUDENT", usedStudentIds),
          (studentIdNumber) =>
            prisma.user.create({
              data: {
                name: row.name,
                email: row.email,
                passwordHash,
                role: "STUDENT",
                schoolId,
                studentIdNumber,
                dob: row.dob,
                gender: row.gender,
                phone: row.phone,
                address: row.address,
                parentName: row.parentName,
                parentPhone: row.parentPhone,
                gradeLevelId: row.gradeLevelId,
                feeCohort: row.feeCohort,
                stream: row.stream,
                documents: row.documents as any,
                customFields: row.customFields as any,
                ...temporaryPasswordFields(row.temporaryPassword),
                mustChangePassword: true,
                isActive: true,
              } as any,
              select: {
                id: true,
                name: true,
                email: true,
                role: true,
                ...({ studentIdNumber: true } as any),
                gradeLevelId: true,
              },
            }) as any
        )) as any;
      } catch (err: any) {
        failed.push({
          index,
          rowNumber: validated.rows[index]?.rowNumber,
          email: row.email,
          errors: [err?.message || "Failed to create student"],
        });
        continue;
      }
      if (!user) continue;

      const record: CreatedStudent = {
        ...user,
        feeCohort: row.feeCohort,
        temporaryPassword: row.temporaryPassword,
        classroomCode: row.classroomCode,
        classroomId: row.classroomId,
        documents: row.documents,
        customFields: row.customFields,
        parentName: row.parentName,
        parentEmail: null,
        parentCreated: false,
        parentLinkFailed: false,
        parent2Name: row.parent2Name,
        parent2Email: null,
        parent2Created: false,
        parent2LinkFailed: false,
      };

      if (verifyEmails) {
        verificationTargets.push({ id: user.id, email: user.email });
      }

      // Determine which parent email to use based on priority logic:
      // - If only parentEmail is provided, use it
      // - If only parent2Email is provided, use it
      // - If both are provided, prioritize the one already associated with existing students/parents
      const rowParentEmail = String(row.parentEmail || "").trim().toLowerCase();
      const rowParent2Email = String(row.parent2Email || "").trim().toLowerCase();
      let selectedParentEmail: string | null = null;
      let selectedParent2Email: string | null = null;
      let useParent1First = true;

      if (rowParentEmail && rowParent2Email) {
        // Both provided - check which one exists in the system
        const parent1Exists = existingParentEmails.has(rowParentEmail);
        const parent2Exists = existingParentEmails.has(rowParent2Email);

        if (parent1Exists && !parent2Exists) {
          selectedParentEmail = rowParentEmail;
          useParent1First = true;
        } else if (!parent1Exists && parent2Exists) {
          selectedParent2Email = rowParent2Email;
          useParent1First = false;
        } else if (parent1Exists && parent2Exists) {
          // Both exist - prioritize parent1email
          selectedParentEmail = rowParentEmail;
          useParent1First = true;
        } else {
          // Neither exists - use parentEmail as consistent default
          selectedParentEmail = rowParentEmail;
          useParent1First = true;
        }
      } else if (rowParentEmail) {
        selectedParentEmail = rowParentEmail;
        useParent1First = true;
      } else if (rowParent2Email) {
        selectedParent2Email = rowParent2Email;
        useParent1First = false;
      }

      // Process parent1Email (parentEmail) first if useParent1First, otherwise process parent2Email
      if (useParent1First) {
        // Process parentEmail
        if (rowParentEmail) {
          try {
            const parentPassword = generateTemporaryPassword("Pa");
            const parentUser = await userService.findOrCreateUser({
              email: rowParentEmail,
              name: row.parentName?.trim() || row.parentEmail,
              role: "PARENT",
              schoolId,
              password: parentPassword,
              phone: row.parentPhone,
              sendWelcomeEmail: false,
            });
            if (parentUser.role !== "PARENT") {
              warnings.push(`${row.email}: parent email belongs to a non-parent account`);
            } else {
              record.parentEmail = parentUser.email;
              record.parentCreated = parentUser.created === true;
              record.parentTemporaryPassword = parentUser.created ? parentPassword : undefined;
              await userService.createParentLink(parentUser.id, user.id);
              const accessCode = await parentAccessService.regenerateParentAccessCode(
                parentUser.id,
                schoolId
              );
              record.parentAccessCode = accessCode.accessCode;
              if (verifyEmails) {
                verificationTargets.push({ id: parentUser.id, email: parentUser.email });
              }
            }
          } catch (err: any) {
            record.parentLinkFailed = true;
            warnings.push(`${row.email}: parent account/link failed — student still created`);
          }
        }

        // Process parent2Email only if provided and not already selected as primary
        if (rowParent2Email && selectedParent2Email === null) {
          try {
            const parent2Password = generateTemporaryPassword("Pa");
            const parent2User = await userService.findOrCreateUser({
              email: rowParent2Email,
              name: row.parent2Name?.trim() || row.parent2Email,
              role: "PARENT",
              schoolId,
              password: parent2Password,
              phone: row.parent2Phone,
              sendWelcomeEmail: false,
            });
            if (parent2User.role !== "PARENT") {
              warnings.push(`${row.email}: parent2 email belongs to a non-parent account`);
            } else {
              record.parent2Email = parent2User.email;
              record.parent2Created = parent2User.created === true;
              record.parent2TemporaryPassword = parent2User.created ? parent2Password : undefined;
              await userService.createParentLink(parent2User.id, user.id);
              const accessCode = await parentAccessService.regenerateParentAccessCode(
                parent2User.id,
                schoolId
              );
              record.parent2AccessCode = accessCode.accessCode;
              if (verifyEmails) {
                verificationTargets.push({ id: parent2User.id, email: parent2User.email });
              }
            }
          } catch (err2: any) {
            record.parent2LinkFailed = true;
            warnings.push(`${row.email}: parent2 account/link failed — student still created`);
          }
        }
      } else {
        // parent2Email was selected as primary - process it first
        if (rowParent2Email) {
          try {
            const parent2Password = generateTemporaryPassword("Pa");
            const parent2User = await userService.findOrCreateUser({
              email: rowParent2Email,
              name: row.parent2Name?.trim() || row.parent2Email,
              role: "PARENT",
              schoolId,
              password: parent2Password,
              phone: row.parent2Phone,
              sendWelcomeEmail: false,
            });
            if (parent2User.role !== "PARENT") {
              warnings.push(`${row.email}: parent2 email belongs to a non-parent account`);
            } else {
              record.parent2Email = parent2User.email;
              record.parent2Created = parent2User.created === true;
              record.parent2TemporaryPassword = parent2User.created ? parent2Password : undefined;
              await userService.createParentLink(parent2User.id, user.id);
              const accessCode = await parentAccessService.regenerateParentAccessCode(
                parent2User.id,
                schoolId
              );
              record.parent2AccessCode = accessCode.accessCode;
              if (verifyEmails) {
                verificationTargets.push({ id: parent2User.id, email: parent2User.email });
              }
            }
          } catch (err: any) {
            record.parent2LinkFailed = true;
            warnings.push(`${row.email}: parent2 account/link failed — student still created`);
          }
        }

        // Process parentEmail if provided but not selected as primary
        if (rowParentEmail && selectedParentEmail === null) {
          try {
            const parentPassword = generateTemporaryPassword("Pa");
            const parentUser = await userService.findOrCreateUser({
              email: rowParentEmail,
              name: row.parentName?.trim() || row.parentEmail,
              role: "PARENT",
              schoolId,
              password: parentPassword,
              phone: row.parentPhone,
              sendWelcomeEmail: false,
            });
            if (parentUser.role !== "PARENT") {
              warnings.push(`${row.email}: parent email belongs to a non-parent account`);
            } else {
              record.parentEmail = parentUser.email;
              record.parentCreated = parentUser.created === true;
              record.parentTemporaryPassword = parentUser.created ? parentPassword : undefined;
              await userService.createParentLink(parentUser.id, user.id);
              const accessCode = await parentAccessService.regenerateParentAccessCode(
                parentUser.id,
                schoolId
              );
              record.parentAccessCode = accessCode.accessCode;
              if (verifyEmails) {
                verificationTargets.push({ id: parentUser.id, email: parentUser.email });
              }
            }
          } catch (err: any) {
            record.parentLinkFailed = true;
            warnings.push(`${row.email}: parent account/link failed — student still created`);
          }
        }
      }

      created.push(record);
    }

    if (verifyEmails) {
      warnings.push(...(await sendVerificationEmailsInBatches(verificationTargets)));
    }

    for (const row of created) {
      if (!row.classroomId && !row.classroomCode) continue;
      try {
        const assigned = row.classroomId
          ? await assignStudentClassroomById(schoolId, row.id, row.classroomId)
          : await assignStudentClassroomByCode(
              schoolId,
              row.id,
              row.classroomCode || "",
              classrooms
            );
        if (!assigned.ok) {
          const reason =
            assigned.reason === "stream_mismatch"
              ? "student stream does not match the class group stream"
              : assigned.reason === "not_found"
                ? row.classroomId
                  ? "class group not found"
                  : `classroom "${row.classroomCode}" not found`
                : "classroom assign failed";
          warnings.push(`${row.email}: ${reason} — student created without class assign`);
        }
      } catch {
        warnings.push(`${row.email}: classroom assign failed — student still created`);
      }
    }

    if (!created.length) {
      const err: any = new Error("No rows were imported");
      err.status = 400;
      err.code = "NO_ROWS_IMPORTED";
      err.preview = {
        ...previewPayload(validated),
        canImport: false,
        importableCount: 0,
        warnings,
        rows: validated.rows.map((row) => {
          const failure = failed.find((item) => item.index === row.index);
          return failure
            ? {
                ...row,
                ok: false,
                errors: [...new Set([...row.errors, ...failure.errors])],
              }
            : row;
        }),
      };
      err.details = { reason: "NO_ROWS_IMPORTED", failedCount: failed.length, failed, warnings };
      throw err;
    }

    return {
      ok: true,
      canImport: true,
      rowCount: rows.length,
      validCount: validated.validCount,
      createdCount: created.length,
      failedCount: failed.length,
      created,
      failed,
      warnings,
    };
  },

  async previewStaff(schoolId: string, body: any, actorRole?: string | null) {
    const rows = extractRows(body);
    if (!rows.length) {
      return {
        ok: false,
        canImport: false,
        rowCount: 0,
        validCount: 0,
        errorCount: 0,
        warnings: [],
        rows: [{ index: 0, ok: false, errors: ["No data rows found"] }],
      };
    }
    const normalizedEmails = rows
      .map((r) => {
        const { row } = normalizeRowKeys(r, "staff");
        return String(row.email || "")
          .trim()
          .toLowerCase();
      })
      .filter(Boolean);
    const existingAll = await existingEmailSet(normalizedEmails);
    const existingEmployeeIds = await existingEmployeeIdSet(
      schoolId,
      normalizedImportEmployeeIds(rows)
    );
    const policy = await loadPasswordPolicy(schoolId);
    const result = validateStaffRows({
      rows,
      existingEmails: existingAll,
      existingEmployeeIds,
      passwordPolicy: policy,
      allowedRoles: await allowedStaffImportRoles(schoolId, actorRole),
    });
    const preview = previewPayload(result);
    const headroom = await staffQuotaHeadroom(schoolId);
    if (headroom) {
      preview.importableCount = Math.min(preview.validCount, headroom.remaining);
      if (preview.validCount > headroom.remaining) {
        preview.canImport = false;
        preview.warnings = [
          ...preview.warnings,
          `Staff seat limit allows ${headroom.remaining} more staff member(s); reduce the file size or upgrade your plan.`,
        ];
      }
      if (preview.importableCount === 0) preview.canImport = false;
    }
    return preview;
  },

  async importStaff(schoolId: string, body: any, actorRole?: string | null) {
    const rows = extractRows(body);
    if (!rows.length) {
      const err: any = new Error("No data rows found");
      err.status = 400;
      err.preview = {
        ok: false,
        canImport: false,
        rowCount: 0,
        validCount: 0,
        errorCount: 0,
        warnings: [],
        rows: [{ index: 0, ok: false, errors: ["No data rows found"] }],
      };
      throw err;
    }

    const normalizedEmails = rows
      .map((r) => {
        const { row } = normalizeRowKeys(r, "staff");
        return String(row.email || "")
          .trim()
          .toLowerCase();
      })
      .filter(Boolean);
    const existingAll = await existingEmailSet(normalizedEmails);
    const existingEmployeeIds = await existingEmployeeIdSet(
      schoolId,
      normalizedImportEmployeeIds(rows)
    );
    const policy = await loadPasswordPolicy(schoolId);
    const validated = validateStaffRows({
      rows,
      existingEmails: existingAll,
      existingEmployeeIds,
      passwordPolicy: policy,
      allowedRoles: await allowedStaffImportRoles(schoolId, actorRole),
    });
    if (!validated.ok) {
      const err: any = new Error("Import validation failed");
      err.status = 400;
      err.preview = previewPayload(validated);
      throw err;
    }

    const headroom = await staffQuotaHeadroom(schoolId);
    if (headroom && validated.prepared.length > headroom.remaining) {
      const err: any = new Error(`Staff seat limit allows ${headroom.remaining} more staff member(s)`);
      err.status = 403;
      err.code = "QUOTA_EXCEEDED";
      err.preview = {
        ...previewPayload(validated),
        canImport: false,
        importableCount: Math.max(0, headroom.remaining),
        warnings: [
          ...validated.warnings,
          `Staff seat limit allows ${headroom.remaining} more staff member(s); reduce the file size or upgrade your plan.`,
        ],
      };
      throw err;
    }

    const prepared = validated.prepared as PreparedStaffRow[];
    const usedStaffIds = new Set(
      prepared.map((row) => row.employeeId).filter((value): value is string => Boolean(value))
    );
    const staffIds: string[] = [];
    for (const row of prepared) {
      staffIds.push(row.employeeId || (await allocateAvoidingUsed(schoolId, "STAFF", usedStaffIds)));
    }
    const verifyEmails = await emailAuthService.isEmailVerificationRequired();
    const created = await prisma.$transaction(
      async (tx) => {
        const out: Array<{
          id: string;
          name: string;
          email: string;
          role: string;
          employeeId: string | null;
          temporaryPassword: string;
        }> = [];
        for (let index = 0; index < prepared.length; index += 1) {
          const row = prepared[index];
          const clash = await tx.user.findUnique({
            where: { email: row.email },
            select: { id: true },
          });
          if (clash) {
            throw Object.assign(new Error(`email already exists: ${row.email}`), {
              status: 400,
            });
          }
          if (row.employeeId) {
            const idClash = await tx.user.findFirst({
              where: { schoolId, employeeId: row.employeeId } as any,
              select: { id: true },
            });
            if (idClash) {
              throw Object.assign(new Error(`employeeId already exists: ${row.employeeId}`), {
                status: 400,
              });
            }
          }
          const passwordHash = bcrypt.hashSync(row.temporaryPassword, 12);
          const user = await tx.user.create({
            data: {
              name: row.name,
              email: row.email,
              passwordHash,
              role: row.role,
              schoolId,
              employeeId: staffIds[index],
              department: row.department,
              designation: row.designation,
              phone: row.phone,
              address: row.address,
              dob: row.dob,
              gender: row.gender,
              joiningDate: row.joiningDate,
              documents: row.documents as any,
              customFields: row.customFields as any,
              ...temporaryPasswordFields(row.temporaryPassword),
              isActive: true,
              mustChangePassword: true,
            } as any,
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              employeeId: true,
            },
          });
          out.push({ ...user, temporaryPassword: row.temporaryPassword });
        }
        return out;
      },
      { timeout: 300_000 }
    );

    const warnings = [...validated.warnings];
    if (verifyEmails) {
      warnings.push(
        ...(await sendVerificationEmailsInBatches(
          created.map((user) => ({ id: user.id, email: user.email }))
        ))
      );
    }

    return {
      ok: true,
      rowCount: rows.length,
      validCount: validated.validCount,
      createdCount: created.length,
      failedCount: 0,
      created,
      warnings,
    };
  },

  teacherTemplateCsv: teacherImportTemplateCsv,

  async previewTeachers(schoolId: string, body: any) {
    const rows = extractRows(body);
    if (!rows.length) {
      return {
        ok: false,
        canImport: false,
        rowCount: 0,
        validCount: 0,
        errorCount: 0,
        warnings: [],
        rows: [{ index: 0, ok: false, errors: ["No data rows found"] }],
      };
    }
    const normalizedEmails = rows
      .map((r) => {
        const { row } = normalizeRowKeys(r, "staff");
        return String(row.email || "")
          .trim()
          .toLowerCase();
      })
      .filter(Boolean);
    const existingAll = await existingEmailSet(normalizedEmails);
    const existingEmployeeIds = await existingEmployeeIdSet(
      schoolId,
      normalizedImportEmployeeIds(rows)
    );
    const policy = await loadPasswordPolicy(schoolId);
    const result = validateTeacherRows({
      rows,
      existingEmails: existingAll,
      existingEmployeeIds,
      passwordPolicy: policy,
    });
    const preview = previewPayload(result);
    const headroom = await staffQuotaHeadroom(schoolId);
    if (headroom) {
      preview.importableCount = Math.min(preview.validCount, headroom.remaining);
      if (preview.validCount > headroom.remaining) {
        preview.canImport = false;
        preview.warnings = [
          ...preview.warnings,
          `Staff seat limit allows ${headroom.remaining} more teacher(s); reduce the file size or upgrade your plan.`,
        ];
      }
      if (preview.importableCount === 0) preview.canImport = false;
    }
    return preview;
  },

  async importTeachers(schoolId: string, body: any) {
    const rows = extractRows(body);
    if (!rows.length) {
      const err: any = new Error("No data rows found");
      err.status = 400;
      err.code = "VALIDATION_FAILED";
      err.preview = {
        ok: false,
        canImport: false,
        rowCount: 0,
        validCount: 0,
        errorCount: 0,
        warnings: [],
        rows: [{ index: 0, ok: false, errors: ["No data rows found"] }],
      };
      throw err;
    }

    const normalizedEmails = rows
      .map((r) => {
        const { row } = normalizeRowKeys(r, "staff");
        return String(row.email || "")
          .trim()
          .toLowerCase();
      })
      .filter(Boolean);
    const existingAll = await existingEmailSet(normalizedEmails);
    const existingEmployeeIds = await existingEmployeeIdSet(
      schoolId,
      normalizedImportEmployeeIds(rows)
    );
    const policy = await loadPasswordPolicy(schoolId);
    const validated = validateTeacherRows({
      rows,
      existingEmails: existingAll,
      existingEmployeeIds,
      passwordPolicy: policy,
    });
    if (!validated.ok) {
      const err: any = new Error("Import validation failed");
      err.status = 400;
      err.code = "VALIDATION_FAILED";
      err.preview = previewPayload(validated);
      throw err;
    }

    const headroom = await staffQuotaHeadroom(schoolId);
    const quotaWarning = headroom
      ? `Staff seat limit allows ${headroom.remaining} more teacher(s); reduce the file size or upgrade your plan.`
      : null;
    if (headroom && validated.prepared.length > headroom.remaining) {
      const err: any = new Error("Staff seat limit reached");
      err.status = 403;
      err.code = "QUOTA_EXCEEDED";
      err.preview = {
        ...previewPayload(validated),
        canImport: false,
        importableCount: Math.max(0, headroom.remaining),
        warnings: [...validated.warnings, quotaWarning || ""],
      };
      err.details = { reason: "QUOTA_EXCEEDED", failedCount: validated.prepared.length };
      throw err;
    }

    const usedTeacherIds = new Set(
      validated.prepared
        .map((row) => row.employeeId)
        .filter((value): value is string => Boolean(value))
    );
    const teacherIds: string[] = [];
    for (const row of validated.prepared) {
      teacherIds.push(row.employeeId || (await allocateAvoidingUsed(schoolId, "STAFF", usedTeacherIds)));
    }
    const hashedRows = await Promise.all(
      validated.prepared.map(async (row, index) => ({
        row,
        employeeId: teacherIds[index],
        passwordHash: await bcrypt.hash(row.temporaryPassword, 12),
      }))
    );
    let created: Array<{
      id: string;
      name: string;
      email: string;
      employeeId: string | null;
      role: "TEACHER";
      temporaryPassword: string;
    }>;
    try {
      created = await prisma.$transaction(
        async (tx) => {
          const txHeadroom = await staffQuotaHeadroom(
            schoolId,
            tx as unknown as StaffQuotaClient
          );
          if (txHeadroom && hashedRows.length > txHeadroom.remaining) {
            throw Object.assign(new Error("Staff seat limit reached"), {
              status: 403,
              code: "QUOTA_EXCEEDED",
            });
          }
          const out: Array<{
            id: string;
            name: string;
            email: string;
            employeeId: string | null;
            role: "TEACHER";
            temporaryPassword: string;
          }> = [];
          for (const { row, employeeId, passwordHash } of hashedRows) {
            const clash = await tx.user.findUnique({
              where: { email: row.email },
              select: { id: true },
            });
            if (clash) {
              throw Object.assign(new Error("email already exists"), {
                status: 400,
                code: "VALIDATION_FAILED",
              });
            }
            if (row.employeeId) {
              const idClash = await tx.user.findFirst({
                where: { schoolId, employeeId: row.employeeId } as any,
                select: { id: true },
              });
              if (idClash) {
                throw Object.assign(new Error("employeeId already exists"), {
                  status: 400,
                  code: "VALIDATION_FAILED",
                });
              }
            }
            const user = await tx.user.create({
              data: {
                name: row.name,
                email: row.email,
                passwordHash,
                role: "TEACHER",
                schoolId,
                employeeId,
                department: row.department,
                designation: row.designation,
                phone: row.phone,
                address: row.address,
                dob: row.dob,
                gender: row.gender,
                joiningDate: row.joiningDate,
                ...temporaryPasswordFields(row.temporaryPassword),
                isActive: true,
                mustChangePassword: true,
              } as any,
              select: {
                id: true,
                name: true,
                email: true,
                employeeId: true,
                role: true,
              } as any,
            });
            out.push({
              ...user,
              role: "TEACHER" as const,
              temporaryPassword: row.temporaryPassword,
            } as any);
          }
          return out;
        },
        { timeout: 300_000 }
      );
    } catch (err: any) {
      if (!err.preview) err.preview = previewPayload(validated);
      throw err;
    }

    const warnings = [...validated.warnings];
    if (await emailAuthService.isEmailVerificationRequired()) {
      warnings.push(
        ...(await sendVerificationEmailsInBatches(
          created.map((user) => ({ id: user.id, email: user.email }))
        ))
      );
    }

    return {
      ok: true,
      rowCount: rows.length,
      validCount: validated.validCount,
      createdCount: created.length,
      failedCount: 0,
      created,
      warnings,
    };
  },
};
