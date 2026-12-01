import prisma from "../lib/prisma";
import { logSystemEvent } from "../utils/logger";
import { isStaffIdentityRole, SCHOOL_ASSIGNABLE_ROLES } from "../lib/roleChange";
import {
  getIdentityNumberRule,
  formatIdentityNumber,
  isIdentityNumberCounterOverflow,
  parseIdentityNumberGeneration,
  type IdentityNumberGeneration,
  type IdentityNumberKind,
  type IdentityNumberRule,
} from "../lib/identityNumberGeneration";

const MAX_ATTEMPTS = 10;

export type IdentityNumberCounterStatus = {
  nextValue: number;
  preview: string;
  previewOnly: boolean;
  lastIssued: string | null;
  updatedAt: string | null;
};

export type IdentityNumberGenerationStatus = {
  rules: IdentityNumberGeneration;
  counters: Record<IdentityNumberKind, IdentityNumberCounterStatus>;
};

function allocationError(message: string): Error {
  return Object.assign(new Error(message), { status: 503 });
}

export function isStudentIdConflict(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (String(code || "") !== "P2002") return false;
  const meta = (error as { meta?: unknown } | null)?.meta;
  return JSON.stringify(meta ?? "").includes("studentIdNumber");
}

export async function withStudentIdRetry<T>(
  suppliedId: string | null,
  allocate: () => Promise<string>,
  create: (studentIdNumber: string) => Promise<T>
): Promise<T> {
  const attempts = suppliedId ? 1 : MAX_ATTEMPTS;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const studentIdNumber = attempt === 0 && suppliedId ? suppliedId : await allocate();
    try {
      return await create(studentIdNumber);
    } catch (error) {
      if (!isStudentIdConflict(error) || attempt === attempts - 1) {
        if (suppliedId && isStudentIdConflict(error)) {
          throw Object.assign(new Error("Student ID number already exists"), { status: 409 });
        }
        throw error;
      }
    }
  }
  throw allocationError("Could not allocate a student ID, try again");
}

async function loadRules(schoolId: string): Promise<IdentityNumberGeneration> {
  const school = await prisma.school.findUnique({
    where: { id: schoolId },
    select: { identityNumberGeneration: true },
  });
  if (!school) {
    throw Object.assign(new Error("School not found"), { status: 404 });
  }
  return parseIdentityNumberGeneration(school.identityNumberGeneration);
}

async function mirrorLegacyStudentCounter(schoolId: string, nextValue: number): Promise<void> {
  try {
    const advanced = await prisma.studentIdCounter.updateMany({
      where: { schoolId, next: { lt: nextValue } },
      data: { next: nextValue },
    });
    if (advanced.count === 0) {
      try {
        await prisma.studentIdCounter.create({ data: { schoolId, next: nextValue } });
      } catch (error: any) {
        if (String(error?.code || "") !== "P2002") throw error;
      }
    }
  } catch (error: any) {
    console.warn("[identity] legacy student counter mirror failed:", error?.message || error);
  }
}

async function candidateExists(
  schoolId: string,
  kind: IdentityNumberKind,
  candidate: string
): Promise<boolean> {
  if (kind === "STUDENT") {
    const found = await prisma.user.findUnique({
      where: { studentIdNumber: candidate },
      select: { id: true },
    });
    return Boolean(found);
  }
  const found = await prisma.user.findFirst({
    where: { schoolId, employeeId: candidate },
    select: { id: true },
  });
  return Boolean(found);
}

export async function allocateIdentityNumber(
  schoolId: string,
  kind: IdentityNumberKind
): Promise<string> {
  const rules = await loadRules(schoolId);
  const rule: IdentityNumberRule = getIdentityNumberRule(rules, kind);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    let counter = await prisma.identityNumberCounter.findUnique({
      where: { schoolId_kind: { schoolId, kind } },
    });
    if (!counter) {
      try {
        counter = await prisma.identityNumberCounter.create({
          data: { schoolId, kind, nextValue: rule.start },
        });
      } catch (error: any) {
        if (String(error?.code || "").startsWith("P2002")) continue;
        throw error;
      }
    }

    if (isIdentityNumberCounterOverflow(counter.nextValue, rule.step)) {
      throw allocationError("Could not allocate an identity number, try again");
    }

    const candidate = formatIdentityNumber(rule, counter.nextValue);
    const nextValue = counter.nextValue + rule.step;
    const exists = await candidateExists(schoolId, kind, candidate);
    const reserved = await prisma.identityNumberCounter.updateMany({
      where: { id: counter.id, nextValue: counter.nextValue },
      data: { nextValue, lastIssued: candidate },
    });
    if (reserved.count !== 1) continue;

    if (kind === "STUDENT") await mirrorLegacyStudentCounter(schoolId, nextValue);

    if (!exists) return candidate;
  }

  throw allocationError("Could not allocate an identity number, try again");
}

export async function getIdentityNumberStatus(
  schoolId: string
): Promise<IdentityNumberGenerationStatus> {
  const rules = await loadRules(schoolId);
  const kinds: IdentityNumberKind[] = ["STUDENT", "STAFF"];
  const counters = {} as Record<IdentityNumberKind, IdentityNumberCounterStatus>;

  for (const kind of kinds) {
    const rule = getIdentityNumberRule(rules, kind);
    const counter = await prisma.identityNumberCounter.findUnique({
      where: { schoolId_kind: { schoolId, kind } },
    });
    const nextValue = counter?.nextValue ?? rule.start;
    counters[kind] = {
      nextValue,
      preview: formatIdentityNumber(rule, nextValue),
      previewOnly: true,
      lastIssued: counter?.lastIssued ?? null,
      updatedAt: counter?.updatedAt ? counter.updatedAt.toISOString() : null,
    };
  }

  return { rules, counters };
}

export async function backfillIdentityNumbers(
  schoolId?: string,
  kind?: IdentityNumberKind,
  dryRun = false
): Promise<{ assigned: number; sample: string[] }> {
  const kinds: IdentityNumberKind[] = kind ? [kind] : ["STUDENT", "STAFF"];
  const staffRoles = SCHOOL_ASSIGNABLE_ROLES.filter(isStaffIdentityRole);
  const dryRunCounters = new Map<string, number>();
  let assigned = 0;
  const sample: string[] = [];

  for (const currentKind of kinds) {
    const users = await prisma.user.findMany({
      where: {
        ...(schoolId ? { schoolId } : { schoolId: { not: null } }),
        ...(currentKind === "STUDENT"
          ? { role: "STUDENT", studentIdNumber: null }
          : { role: { in: staffRoles }, employeeId: null }),
      },
      select: { id: true, schoolId: true },
    });
    for (const user of users) {
      if (!user.schoolId) continue;
      try {
        if (dryRun) {
          const key = `${user.schoolId}:${currentKind}`;
          let nextValue = dryRunCounters.get(key);
          if (nextValue === undefined) {
            const status = await getIdentityNumberStatus(user.schoolId);
            nextValue = status.counters[currentKind].nextValue;
          }
          const rule = (await loadRules(user.schoolId))[currentKind];
          dryRunCounters.set(key, nextValue + rule.step);
          if (sample.length < 10) sample.push(formatIdentityNumber(rule, nextValue));
          assigned += 1;
          continue;
        }
        const value = await allocateIdentityNumber(user.schoolId, currentKind);
        await prisma.user.update({
          where: { id: user.id },
          data:
            currentKind === "STUDENT"
              ? { studentIdNumber: value }
              : { employeeId: value },
        });
        assigned += 1;
        if (sample.length < 10) sample.push(value);
      } catch (error: any) {
        console.warn(`[identity] backfill ${currentKind} id failed for ${user.id}:`, error?.message || error);
      }
    }
  }

  await logSystemEvent(
    "identity_numbers_backfilled",
    "IDENTITY",
    `Identity number backfill: ${assigned} assigned, kind=${kind || "ALL"}, dryRun=${dryRun}`,
    "INFO",
    undefined,
    {
      schoolId: schoolId ?? null,
      entityType: "IDENTITY_NUMBER_BACKFILL",
      entityId: schoolId ?? null,
      tags: ["identity-number", kind || "ALL", dryRun ? "dry-run" : "commit"],
      changesSummary: `assigned=${assigned}`,
      dataSensitivity: "INTERNAL",
    }
  );

  return { assigned, sample };
}
