import type { Request, Response } from "express";
import { generatePDF } from "../lib/pdfService";
import { getGradeSheetTemplateDef, resolveGradeSheetTemplateKey } from "../features/gradesheets";
import { buildReportCardContext } from "../features/report-cards/context";
import { renderReportCardHtml } from "../features/report-cards/htmlBuilder";
import {
  isIprepSemesterBifoldTemplate,
  resolveReportCardTemplateKey,
} from "../features/report-cards/registry";
import prisma from "../lib/prisma";
import QRCode from "qrcode";
import { gradesheetVerificationService } from "../services/gradesheetVerificationService";
import { gradeReleaseService } from "../services/gradeReleaseService";
import {
  isGradeVisibleToFamily,
  type GradeScopeReleaseLike,
} from "../lib/gradeVisibility";
import { appBaseUrl } from "../lib/appUrl";

const GRADE_SHEET_TEMPLATES = {
  TEMPLATE_1: "LedgerReport",
  TEMPLATE_2: "MasteryBarsReport",
  INTL_STANDARD_TERM: "AcademicSummaryGradeSheet",
  INTL_EXECUTIVE: "AcademicSummaryGradeSheet",
} as const;

function getGradeSheetHTML(
  templateId: string,
  data: any,
  school: any,
  legends: any[],
  signatures: any,
  exam: any,
  verify?: { qrDataUrl?: string | null; url?: string | null } | null
): string {
  const resolvedTemplateId = resolveGradeSheetTemplateKey(templateId);
  const templateName =
    GRADE_SHEET_TEMPLATES[resolvedTemplateId as keyof typeof GRADE_SHEET_TEMPLATES] || "LedgerReport";
  const templateDef = getGradeSheetTemplateDef(resolvedTemplateId);

  // Build the HTML for the grade sheet using React components server-side
  // For now, we'll use a simplified HTML generation approach
  // In production, you'd use ReactDOMServer.renderToStaticMarkup

  const studentName = data.studentName || "Student";
  const examTitle = data.examTitle || "Examination";
  const examDate = data.examDate || new Date().toISOString();
  const grades = data.grades || [];
  const schoolName = school?.name || "School";

  const legendsHTML = legends.map((l: any) => `
    <tr>
      <td>${l.gradeLetter || l.letter}</td>
      <td>${l.minScore || l.min} - ${l.maxScore || l.max}</td>
      <td>${l.remark || l.gpaPoints || ""}</td>
    </tr>
  `).join("");

  const gradesHTML = grades.map((g: any) => `
    <tr>
      <td>${g.subject?.name || g.subjectName || ""}</td>
      <td>${g.subject?.code || g.subjectCode || ""}</td>
      <td>${g.classroom?.name || g.className || ""}</td>
      <td>${g.score !== null && g.score !== undefined ? g.score : "—"}</td>
      <td>${g.status || "—"}</td>
    </tr>
  `).join("");

  const principalSig = signatures?.principal
    ? `<img src="${signatures.principal}" alt="Principal Signature" style="max-height: 40px; max-width: 150px;" />`
    : "<div style='border-bottom: 1px solid #000; width: 150px; height: 40px;'></div>";

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${studentName} - ${examTitle} - Grade Sheet</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; margin: 0; padding: 20px; color: #000; }
    .container { max-width: 100%; margin: 0 auto; }
    .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #000; padding-bottom: 20px; }
    .school-name { font-size: 24px; font-weight: bold; margin-bottom: 5px; }
    .exam-title { font-size: 18px; color: #333; margin-bottom: 5px; }
    .student-info { display: flex; justify-content: space-between; margin-bottom: 20px; font-size: 14px; }
    .student-info div { flex: 1; }
    .student-info label { font-weight: bold; display: block; margin-bottom: 2px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 12px; }
    th, td { border: 1px solid #000; padding: 8px; text-align: left; }
    th { background: #f0f0f0; font-weight: bold; }
    .legend-table { margin-top: 30px; }
    .signature-block { display: flex; justify-content: space-between; margin-top: 50px; }
    .signature-line { text-align: center; width: 200px; }
    .signature-line img { max-height: 50px; }
    .signature-line .line { border-bottom: 1px solid #000; margin-top: 30px; padding-bottom: 5px; }
    .signature-line .title { font-size: 11px; color: #666; }
    @page { margin: 20mm; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
    .no-print { display: none; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="school-name">${schoolName}</div>
      <div class="exam-title">${examTitle}</div>
      <div>Grade Sheet</div>
    </div>

    <div class="student-info">
      <div>
        <label>Student Name</label>
        <span>${studentName}</span>
      </div>
      <div>
        <label>Exam Date</label>
        <span>${new Date(examDate).toLocaleDateString()}</span>
      </div>
      <div>
        <label>Template</label>
        <span>${templateId}</span>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Subject</th>
          <th>Code</th>
          <th>Class</th>
          <th>Score</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        ${gradesHTML}
      </tbody>
    </table>

    ${legends.length > 0 ? `
    <table class="legend-table">
      <thead>
        <tr>
          <th>Grade</th>
          <th>Range</th>
          <th>Remark</th>
        </tr>
      </thead>
      <tbody>
        ${legendsHTML}
      </tbody>
    </table>
    ` : ""}

    <div class="signature-block">
      <div class="signature-line">
        <div>${principalSig}</div>
        <div class="line"></div>
        <div class="title">Principal</div>
      </div>
      <div class="signature-line">
        <div class="line"></div>
        <div class="title">Class Teacher</div>
      </div>
      <div class="signature-line">
        <div class="line"></div>
        <div class="title">Parent / Guardian</div>
      </div>
    </div>
    ${
      verify?.qrDataUrl
        ? `<div style="margin-top:18px;display:flex;align-items:center;gap:10px;">
             <img src="${verify.qrDataUrl}" alt="Verification QR" style="width:72px;height:72px;" />
             <div style="font-size:9px;color:#555;line-height:1.4;">
               Scan to verify this grade sheet<br />
               <span style="word-break:break-all;">${String(verify.url || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</span>
             </div>
           </div>`
        : ""
    }
  </div>
</body>
</html>
  `;
}

async function getGradeSheetData(
  examId: string,
  studentId: string,
  schoolId: string,
  opts?: { releases?: GradeScopeReleaseLike[] }
) {
  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  if (!exam) throw new Error("Exam not found");

  const student = await prisma.user.findUnique({ where: { id: studentId } });
  if (!student) throw new Error("Student not found");
  if ((student as any).schoolId && (student as any).schoolId !== schoolId) {
    throw Object.assign(new Error("Student does not belong to this school"), { status: 403 });
  }

  const school = await prisma.school.findUnique({ where: { id: schoolId } });
  if (!school) throw new Error("School not found");

  // Official sheets only ever show approved marks (never drafts, submitted
  // marks awaiting review, or rejected marks).
  const gradeEntries = await prisma.gradeEntry.findMany({
    where: {
      examId,
      studentId,
      schoolId,
      status: { in: ["ACCEPTED", "RELEASED"] },
    },
    include: {
      subject: true,
      exam: true,
      classroom: true,
      examComponent: { select: { periodId: true } },
    },
  });

  // Family downloads must pass the same release resolver as the grades API:
  // the exam-level mirror alone ignores per-student exclusions and
  // class/subject narrowing.
  const visibleGradeEntries = opts?.releases
    ? gradeEntries.filter((g) =>
        isGradeVisibleToFamily(
          {
            studentId: g.studentId,
            schoolId: g.schoolId,
            classId: g.classId,
            subjectId: g.subjectId,
            examId: g.examId,
            examComponentId: g.examComponentId,
            periodId: g.examComponent?.periodId ?? null,
            status: g.status,
          },
          opts.releases
        )
      )
    : gradeEntries;

  const gradeLegends = await prisma.gradeLegend.findMany({
    where: { schoolId },
    include: { scales: true },
  });

  const legends = gradeLegends.flatMap((lg) => lg.scales);

  // Get signatures
  const signatures = await prisma.school.findUnique({
    where: { id: schoolId },
    select: { documentSignatories: true },
  });

  let principalSig = null;
  if (signatures?.documentSignatories) {
    try {
      const sigs = JSON.parse(signatures.documentSignatories);
      principalSig = sigs.principal;
    } catch {}
  }

  return {
    studentName: student.name,
    examTitle: exam.title,
    examDate: exam.startDate,
    grades: visibleGradeEntries.map((g) => ({
      subject: { name: g.subject?.name, code: g.subject?.code },
      classroom: { name: g.classroom?.name },
      score: g.score,
      status: g.status,
    })),
    legends,
    signatures: { principal: principalSig },
    schoolName: school.name,
    templateId: resolveGradeSheetTemplateKey(school.gradeSheetTemplate),
  };
}

function sanitizeReportCardFilename(value: string): string {
  return (
    String(value || "")
      .replace(/[\u0000-\u001F\u007F-\u009F"'\\/:*?<>|]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "") || "ReportCard.pdf"
  );
}

function asciiReportCardFilename(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7E]/g, "_") || "ReportCard.pdf"
  );
}

function rfc5987Filename(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export const pdfController = {
  async generateGradeSheetPDF(req: Request, res: Response) {
    const { examId, studentId } = req.params;
    const user = (req as any).user;

    // Authorization: student can only view own, parent needs link, staff can view all
    if (user.role === "STUDENT" && user.id !== studentId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    if (user.role === "PARENT") {
      const { assertParentLinked } = await import("../lib/identityClient");
      const ok = await assertParentLinked(user.id, studentId);
      if (!ok) return res.status(403).json({ error: "Unauthorized" });
    }
    const isFamily = ["STUDENT", "PARENT"].includes(user.role);
    // The release rows are the source of truth; the Exam mirror ignores
    // per-student exclusions and class/subject narrowing.
    const familyReleases = isFamily
      ? await gradeReleaseService.releasesForStudent(studentId, user.schoolId)
      : null;
    if (isFamily && !familyReleases?.length) {
      return res.status(403).json({ error: "Grades for this exam have not been released yet" });
    }

    try {
      const schoolId = user.schoolId;
      const data = await getGradeSheetData(examId, studentId, schoolId, {
        releases: familyReleases ?? undefined,
      });
      if (isFamily && !data.grades.length) {
        return res.status(403).json({ error: "Grades for this exam have not been released yet" });
      }
      const templateId = resolveGradeSheetTemplateKey(
        (await prisma.school.findUnique({ where: { id: schoolId }, select: { gradeSheetTemplate: true } }))?.gradeSheetTemplate
      );
      const templateDef = getGradeSheetTemplateDef(templateId);

      const examRow = await prisma.exam.findUnique({
        where: { id: examId },
        select: { examComponentId: true },
      });
      let verify: { qrDataUrl: string; url: string } | null = null;
      try {
        const row = await gradesheetVerificationService.issueFor({
          schoolId,
          studentId,
          examId,
          assessmentIds: examRow?.examComponentId ? [examRow.examComponentId] : [],
          issuedBy: user.id,
        });
        const url = `${appBaseUrl()}/verify/gradesheet/${encodeURIComponent(row.code)}`;
        verify = {
          qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 160 }),
          url,
        };
      } catch (qrErr) {
        // The sheet must still print even if verification issuance fails.
        console.warn("[pdf] QR verification skipped:", qrErr);
      }

      const html = getGradeSheetHTML(templateId, data, { name: data.schoolName }, data.legends, data.signatures, { title: data.examTitle, startDate: data.examDate }, verify);

      const pdfBuffer = await generatePDF({
        html,
        format: templateDef.pageSize === "legal" ? "Legal" : "A4",
        margin: { top: "15mm", bottom: "15mm", left: "15mm", right: "15mm" },
        printBackground: true,
      });

      const filename = `${data.studentName.replace(/\s+/g, "_")}_GradeSheet_${data.examTitle.replace(/\s+/g, "_")}.pdf`;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("Content-Length", pdfBuffer.length);
      res.send(pdfBuffer);
    } catch (err: any) {
      console.error("[pdf] Grade sheet PDF generation failed:", err);
      res.status(500).json({ error: err.message || "Failed to generate PDF" });
    }
  },

  async generateReportCardPDF(req: Request, res: Response) {
    const { examId, studentId } = req.params;
    const user = (req as any).user;

    // Similar authorization as grade sheet
    if (user.role === "STUDENT" && user.id !== studentId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    if (user.role === "PARENT") {
      const { assertParentLinked } = await import("../lib/identityClient");
      const ok = await assertParentLinked(user.id, studentId);
      if (!ok) return res.status(403).json({ error: "Unauthorized" });
    }
    const isFamily = ["STUDENT", "PARENT"].includes(user.role);
    if (isFamily) {
      // GradeScopeRelease is the source of truth; the Exam mirror is only
      // set for exam-scope releases and misses component/period releases.
      const releases = await gradeReleaseService.releasesForStudent(
        studentId,
        user.schoolId
      );
      if (!releases.length) {
        return res.status(403).json({ error: "Grades for this exam have not been released yet" });
      }
    }

    try {
      const schoolId = user.schoolId;
      const payload = await buildReportCardContext(examId, studentId, schoolId, {
        includeUnreleased: !isFamily,
      });
      if (isFamily && !payload.subjects.length) {
        return res.status(403).json({ error: "Grades for this exam have not been released yet" });
      }
      const templateId = resolveReportCardTemplateKey(payload.templateKey);
      const html = renderReportCardHtml(templateId, payload);

      const pdfBuffer = await generatePDF({
        html,
        format: "A4",
        landscape: isIprepSemesterBifoldTemplate(templateId),
        margin: { top: "0", bottom: "0", left: "0", right: "0" },
        printBackground: true,
      });

      const filename = sanitizeReportCardFilename(
        `${payload.student.name}_ReportCard_${payload.academicYear.label}.pdf`
      );
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${asciiReportCardFilename(filename)}"; filename*=UTF-8''${rfc5987Filename(filename)}`
      );
      res.setHeader("Content-Length", pdfBuffer.length);
      res.send(pdfBuffer);
    } catch (err: any) {
      console.error("[pdf] Report card PDF generation failed:", err);
      res.status(500).json({ error: err.message || "Failed to generate PDF" });
    }
  },

  async generateBulkGradeSheetPDF(req: Request, res: Response) {
    const { examId, classId } = req.params;
    const user = (req as any).user;

    if (!["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "TEACHER"].includes(user.role)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    try {
      const schoolId = user.schoolId;

      // Get all students in the class
      const classroom = await prisma.classroom.findUnique({ where: { id: classId } });
      if (!classroom) throw new Error("Classroom not found");
      if ((classroom as any).schoolId && (classroom as any).schoolId !== schoolId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      if (user.role === "TEACHER") {
        const { assertTeacherClassAccess } = await import("../lib/identityClient");
        try {
          await assertTeacherClassAccess(user.id, classId, user.role);
        } catch {
          return res.status(403).json({ error: "Unauthorized" });
        }
      }

      const members = await prisma.classroomMember.findMany({
        where: { classroomId: classId, role: "STUDENT" },
        include: { user: true },
      });

      const exam = await prisma.exam.findUnique({ where: { id: examId } });
      if (!exam) throw new Error("Exam not found");
      if (exam.schoolId !== schoolId) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      // For bulk, we'd typically generate a ZIP file with multiple PDFs
      // For now, return a simple response
      res.json({
        message: "Bulk PDF generation would create a ZIP with individual grade sheets",
        count: members.length,
        examTitle: exam.title,
        className: classroom.name,
      });
    } catch (err: any) {
      console.error("[pdf] Bulk grade sheet PDF failed:", err);
      res.status(500).json({ error: err.message || "Failed to generate bulk PDFs" });
    }
  },
};