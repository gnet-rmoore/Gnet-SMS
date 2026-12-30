/**
 * A-28: persisted, versioned gradesheet / report-card PDF artifacts.
 *
 * Each artifact is bound to a GradeSheetVerification code and its canonical
 * payload hash. Storing and downloading both go through the same release
 * visibility resolver used by the grades API; a leaked verification code alone
 * never downloads a document.
 */
import crypto from "node:crypto";
import prisma from "../lib/prisma";
import {
  EXAM_PAPER_MAX_BYTES,
  getExamObject,
  putExamObject,
} from "../lib/examPaperStorage";
import { gradeReleaseService } from "./gradeReleaseService";
import { isGradeVisibleToFamily } from "../lib/gradeVisibility";
import { FAMILY_ROLES } from "../lib/familyRoles";

const DOCUMENT_TYPES = new Set(["GRADESHEET", "REPORT_CARD"]);

function canonicalAssessmentIds(ids: unknown): string[] {
  return Array.isArray(ids)
    ? [...new Set(ids.filter((x): x is string => typeof x === "string" && Boolean(x.trim())).map((x) => x.trim()))]
        .sort()
        .slice(0, 20)
    : [];
}

function payloadHash(input: {
  schoolId: string;
  studentId: string;
  examId: string | null;
  assessmentIds: string[];
}): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        schoolId: input.schoolId,
        studentId: input.studentId,
        examId: input.examId,
        assessmentIds: input.assessmentIds,
      })
    )
    .digest("hex");
}

function httpError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, code });
}

async function assertFamilyMaySeeGrades(input: {
  viewer: { id: string; role: string; schoolId: string | null };
  schoolId: string;
  studentId: string;
  examId: string | null;
  assessmentIds: string[];
}) {
  const { viewer } = input;
  if (viewer.schoolId !== input.schoolId) {
    throw httpError("Forbidden", 403);
  }
  const role = String(viewer.role || "").toUpperCase();
  if (!FAMILY_ROLES.has(role)) return;
  if (role === "STUDENT" && viewer.id !== input.studentId) {
    throw httpError("Forbidden", 403);
  }
  const { assertParentLinked } = await import("../lib/identityClient");
  if (role === "PARENT" && !(await assertParentLinked(viewer.id, input.studentId))) {
    throw httpError("Forbidden", 403);
  }

  const [releases, entries, components] = await Promise.all([
    gradeReleaseService.releasesForStudent(input.studentId, input.schoolId),
    prisma.gradeEntry.findMany({
      where: {
        schoolId: input.schoolId,
        studentId: input.studentId,
        status: { in: ["ACCEPTED", "RELEASED"] },
        ...(input.examId ? { OR: [{ examId: input.examId }, { examComponentId: { in: input.assessmentIds } }] } : {}),
      },
      select: {
        studentId: true,
        schoolId: true,
        classId: true,
        subjectId: true,
        examId: true,
        examComponentId: true,
        status: true,
        examComponent: { select: { periodId: true } },
      },
    }),
    input.assessmentIds.length
      ? prisma.examComponent.findMany({
          where: { id: { in: input.assessmentIds }, schoolId: input.schoolId },
          select: { id: true, periodId: true },
        })
      : Promise.resolve([]),
  ]);
  const periodByComponent = new Map(components.map((c) => [c.id, c.periodId]));
  const visible = entries.some((entry) =>
    isGradeVisibleToFamily(
      {
        studentId: entry.studentId,
        schoolId: entry.schoolId,
        classId: entry.classId,
        subjectId: entry.subjectId,
        examId: entry.examId ?? input.examId,
        examComponentId: entry.examComponentId,
        periodId: entry.examComponent?.periodId ?? periodByComponent.get(entry.examComponentId || "") ?? null,
        status: entry.status,
      },
      releases
    )
  );
  if (!visible) {
    throw httpError("Grades for this document have not been released yet", 403, "GRADES_NOT_RELEASED");
  }
}

export const gradesheetArtifactService = {
  async store(input: {
    verificationCode: string;
    documentType: string;
    pdf: Buffer | string;
    schoolId: string;
    actor: { id: string; role: string; schoolId: string | null };
  }) {
    const documentType = String(input.documentType || "").toUpperCase();
    if (!DOCUMENT_TYPES.has(documentType)) {
      throw httpError("Unknown document type", 400, "INVALID_DOCUMENT_TYPE");
    }
    const verification = await prisma.gradeSheetVerification.findUnique({
      where: { code: String(input.verificationCode || "").trim() },
    });
    if (!verification) throw httpError("Verification code not found", 404);
    if (verification.schoolId !== input.schoolId || input.actor.schoolId !== input.schoolId) {
      throw httpError("Forbidden", 403);
    }
    const expired = Boolean(
      (verification as any).expiresAt && new Date((verification as any).expiresAt) < new Date()
    );
    if (verification.revokedAt || expired) {
      throw httpError("Verification code is no longer valid", 410, "CODE_INVALID");
    }
    const assessmentIds = canonicalAssessmentIds(
      (() => {
        try {
          return JSON.parse(verification.assessmentIds || "[]");
        } catch {
          return [];
        }
      })()
    );
    await assertFamilyMaySeeGrades({
      viewer: input.actor,
      schoolId: verification.schoolId,
      studentId: verification.studentId,
      examId: verification.examId,
      assessmentIds,
    });

    const pdf = Buffer.isBuffer(input.pdf)
      ? input.pdf
      : Buffer.from(String(input.pdf || ""), "base64");
    if (pdf.length > EXAM_PAPER_MAX_BYTES || pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw httpError("A valid PDF under the size limit is required", 400, "INVALID_PDF");
    }
    const sha256 = crypto.createHash("sha256").update(pdf).digest("hex");
    const expectedPayloadHash = payloadHash({
      schoolId: verification.schoolId,
      studentId: verification.studentId,
      examId: verification.examId,
      assessmentIds,
    });
    if (verification.payloadHash && verification.payloadHash !== expectedPayloadHash) {
      throw httpError("Verification payload hash mismatch", 409, "PAYLOAD_HASH_MISMATCH");
    }
    // Legacy verification rows may predate payloadHash; still bind the artifact.
    const boundPayloadHash = verification.payloadHash || expectedPayloadHash;
    const storageKey = `gradesheet-artifacts/${verification.schoolId}/${verification.code}/${documentType}-${sha256.slice(0, 16)}.pdf`;
    await putExamObject(storageKey, pdf);
    const row = await (prisma as any).gradeSheetArtifact.upsert({
      where: {
        verificationCode_documentType: {
          verificationCode: verification.code,
          documentType,
        },
      },
      create: {
        schoolId: verification.schoolId,
        studentId: verification.studentId,
        examId: verification.examId,
        assessmentIds: verification.assessmentIds,
        documentType,
        payloadHash: boundPayloadHash,
        pdfObjectKey: storageKey,
        sha256,
        renderedById: input.actor.id,
        verificationCode: verification.code,
      },
      update: {
        pdfObjectKey: storageKey,
        sha256,
        renderedAt: new Date(),
        renderedById: input.actor.id,
        payloadHash: boundPayloadHash,
      },
    });
    return {
      id: row.id,
      documentType: row.documentType,
      sha256: row.sha256,
      renderedAt: row.renderedAt,
      verificationCode: row.verificationCode,
    };
  },

  async download(input: {
    verificationCode: string;
    documentType: string;
    viewer: { id: string; role: string; schoolId: string | null };
    schoolId: string;
  }) {
    const documentType = String(input.documentType || "").toUpperCase();
    if (!DOCUMENT_TYPES.has(documentType)) {
      throw httpError("Unknown document type", 400, "INVALID_DOCUMENT_TYPE");
    }
    const row = await (prisma as any).gradeSheetArtifact.findUnique({
      where: {
        verificationCode_documentType: {
          verificationCode: String(input.verificationCode || "").trim(),
          documentType,
        },
      },
    });
    if (!row) throw httpError("Document artifact not found", 404);
    if (row.schoolId !== input.schoolId || input.viewer.schoolId !== input.schoolId) {
      throw httpError("Forbidden", 403);
    }
    const verification = await prisma.gradeSheetVerification.findUnique({
      where: { code: row.verificationCode },
      select: { revokedAt: true, expiresAt: true },
    });
    const expired = Boolean(
      (verification as any)?.expiresAt && new Date((verification as any).expiresAt) < new Date()
    );
    if (verification?.revokedAt || expired) {
      throw httpError("Verification code is no longer valid", 410, "CODE_INVALID");
    }
    const assessmentIds = canonicalAssessmentIds(
      (() => {
        try {
          return JSON.parse(row.assessmentIds || "[]");
        } catch {
          return [];
        }
      })()
    );
    await assertFamilyMaySeeGrades({
      viewer: input.viewer,
      schoolId: row.schoolId,
      studentId: row.studentId,
      examId: row.examId,
      assessmentIds,
    });
    const pdf = await getExamObject(row.pdfObjectKey);
    if (!pdf) throw httpError("Stored PDF is unavailable", 503, "STORAGE_UNAVAILABLE");
    const actualHash = crypto.createHash("sha256").update(pdf).digest("hex");
    if (actualHash !== row.sha256) {
      throw httpError("Stored PDF integrity check failed", 409, "ARTIFACT_HASH_MISMATCH");
    }
    return {
      pdf,
      sha256: row.sha256,
      fileName: `${documentType.toLowerCase()}-${
        String(row.studentId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 8) || "document"
      }.pdf`,
    };
  },
};
