import React from "react";
import {
  assembleReportCardPayload,
  getReportCardTemplateDef,
  InternationalReportCard,
  iprepProgressVariant,
  IprepProgressReport,
  IprepSemesterBifold,
  IprepSemesterBooklet,
  isIprepReportCardTemplate,
  isIprepSemesterBifoldTemplate,
  isIprepSemesterTemplate,
  isLiberianReportCardTemplate,
  LiberianReportCardBooklet,
} from "../../report-cards";
import {
  getGradeSheetTemplateDef,
  GradeSheetView,
  resolveGradeSheetTemplateKey,
  sampleGradeSheetData,
} from "../../gradesheets";
import {
  type CertificateDefaults,
} from "../../certificates";
import {
  parseDocumentSignatories,
  resolveDocumentSignatory,
  type DocumentSignatories,
  type DocumentSignatorySlot,
  type StaffSignatureRef,
} from "../../../lib/documentSignatories";
import { getTranscriptTemplateOption } from "../../transcripts/api";
import { legendGradeColors, passThresholdFromScales, pickLegendScales, type GradeLegendLike } from "../../../lib/gradeLegend";
import {
  sampleAcademicShape,
  shapeForPreview,
  type ShapeComponent,
} from "../../academics-shared/documentTemplates/renderContext";
import { academicShapeFromCalendar } from "../../academics-shared/calendar/selectors";
import type {
  AcademicPatternKind,
  AcademicShape,
} from "../../academics-shared/calendar/academicShape";
import { deriveGradeSheetPeriodSettings, parseGradeSheetPeriodSettings, resolveGradeSheetAssessments } from "../../gradesheets/assessments";
import {
  SAMPLE_TRANSCRIPT_RECORDS,
  TranscriptPreview,
} from "../../transcripts/components/TranscriptPreview";
import { CertificateTemplatePreview } from "./CertificateTemplatePreview";

export type TemplatePreviewSchool = {
  id?: string | null;
  name?: string | null;
  address?: string | null;
  poBox?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  country?: string | null;
  county?: string | null;
  district?: string | null;
  logoUrl?: string | null;
  brandColor?: string | null;
  branding?: string | null;
  motto?: string | null;
  crestInitials?: string | null;
};

export type TemplatePreviewCalendar = {
  name?: string | null;
  patternType?: string | null;
  periods?: Array<{
    id?: string;
    label?: string | null;
    shortCode?: string | null;
    periodNumber?: number | null;
    orderIndex?: number | null;
    startDate?: string | null;
    endDate?: string | null;
    examComponents?: Array<{
      id?: string;
      label?: string | null;
      shortCode?: string | null;
      componentType?: string | null;
    }> | null;
  }> | null;
} | null;

export type TemplatePreviewOptions = {
  school?: TemplatePreviewSchool | null;
  calendar?: TemplatePreviewCalendar;
  documentSignatories?: DocumentSignatories | null;
  staff?: StaffSignatureRef[] | null;
  logoUrl?: string | null;
  brandColor?: string | null;
  certificateDefaults?: CertificateDefaults | null;
  gradeLegends?: GradeLegendLike[] | null;
  /** Preview shape override chosen in the modal (Semester / Term / Custom). */
  shapeKind?: AcademicPatternKind | null;
  /** Pre-resolved real shape (wins over calendar). */
  shape?: AcademicShape | null;
  /** School gradebook structure used by preview grade sheets. */
  gradebookConfig?: string | null;
  /** ARTS | SCIENCE preview stream, when streams are enforced. */
  stream?: string | null;
  /** Stored assessment-column choice; null means "follow the calendar". */
  periodSettings?: import("../../gradesheets/assessments").GradeSheetPeriodSettings | null;
  /** 0-100 transparency percent of the grade-sheet logo watermark. */
  gradeSheetWatermarkOpacity?: number | null;
};

export type TemplatePreviewProps = {
  templateId: string;
  type?: "GRADE" | "REPORT" | "TRANSCRIPT" | "CERT";
  schoolName?: string;
  address?: string;
  opts?: TemplatePreviewOptions;
};

type Identity = {
  id?: string;
  name: string;
  address: string;
  poBox: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  country: string | null;
  county: string | null;
  district: string | null;
  logoUrl: string | null;
  brandColor: string | null;
  branding: string | null;
  motto: string | null;
  crestInitials: string;
  contact: string;
  location: string;
};

type Academic = {
  yearLabel: string;
  periodLabel: string;
  examTitle: string;
  termLabel: string;
  issueDate: string;
  nowIso: string;
  shape: AcademicShape;
  periods: Array<{
    id: string;
    label: string;
    shortCode: string;
    orderIndex: number;
    groupIndex: number | null;
    groupLabel: string | null;
    examComponents: Array<{
      id: string;
      label: string;
      shortCode: string;
      componentType: string;
    }>;
  }>;
};

type Signatures = {
  principal: { name: string | null; signatureUrl: string | null };
  registrar: { name: string | null; signatureUrl: string | null };
  academic: { name: string | null; signatureUrl: string | null };
  vpi: { name: string | null; signatureUrl: string | null };
  vpa: { name: string | null; signatureUrl: string | null };
  gradeSheetVp: { name: string | null; signatureUrl: string | null };
  gradeSheetGm: { name: string | null; signatureUrl: string | null };
};

const PREVIEW_STUDENT = {
  id: "PREVIEW-0001",
  name: "Sample Learner",
  sex: "—",
  classLabel: "Grade 10 · A",
  gradeLevelLabel: "Grade 10",
  section: "A",
};

const PREVIEW_ASSESSMENTS = {
  conduct: {
    "Is a good listener": "4",
    "Is kind and helpful": "4",
    "Shares with others": "3",
    "Shows respect to others": "4",
    "Expresses ideas clearly verbally": "3",
    "Expresses ideas in drawing": "3",
    "Unexcused Absence": "0",
    "Day(s) Late": "1",
  },
  attitude: {
    "Tidy / properly dressed": "4",
    "Obeys rules and regulations": "4",
    "Shows appropriate manners": "4",
    Responsible: "3",
    "Kindness / Sharing": "4",
    Tardiness: "3",
  },
  progress: {
    "Demonstrates understanding and application at grade-level": "4",
    "Engages in classroom activities": "4",
    "Completes and turns in assignments within expected timeframe": "3",
    "Listens attentively and follows instructions clearly": "4",
    "Demonstrates a positive attitude towards learning": "4",
    "Shows enthusiasm and willingness to engage": "3",
    "Consistency, effort, and attitude towards learning": "3",
    "Demonstrates good communication skills": "4",
    "Behavior in classroom (disruptive)": "4",
  },
};

const PREVIEW_PROMOTION = {
  outcome: "PROMOTED",
  conditionedSubjects: "None",
  remarks: "Promoted on the basis of sustained work and satisfactory attendance.",
};

const IPREP_SUBJECTS = [
  { id: "m", name: "Mathematics", code: "MTH" },
  { id: "e", name: "English Language", code: "ENG" },
  { id: "s", name: "Integrated Science", code: "SCI" },
  { id: "h", name: "Social Studies", code: "SST" },
  { id: "r", name: "Religious Education", code: "REL" },
  { id: "f", name: "French", code: "FRN" },
  { id: "c", name: "Creative Arts", code: "CRT" },
  { id: "p", name: "Physical Education", code: "PED" },
] as const;

const IPREP_TERM_SCORES: Record<string, number[]> = {
  m: [94, 91, 96],
  e: [88, 92, 90],
  s: [86, 89, 92],
  h: [82, 85, 88],
  r: [95, 93, 94],
  f: [78, 82, 85],
  c: [90, 92, 91],
  p: [92, 94, 93],
};

const IPREP_SEMESTER_SCORES: Record<string, number[]> = {
  m: [92, 88, 94, 95, 91, 96, 93, 94],
  e: [86, 90, 88, 91, 89, 92, 94, 93],
  s: [84, 88, 91, 89, 90, 93, 92, 95],
  h: [80, 84, 86, 88, 85, 89, 90, 91],
  r: [94, 92, 95, 93, 96, 94, 95, 96],
  f: [76, 80, 83, 85, 82, 86, 88, 87],
  c: [89, 91, 90, 93, 92, 94, 93, 95],
  p: [91, 93, 92, 94, 93, 95, 94, 96],
};

const WISTERIA_SUBJECTS = [
  { id: "m", name: "Algebra I", code: "MTH" },
  { id: "e", name: "English Language", code: "ENG" },
  { id: "s", name: "Physical Science", code: "SCI" },
  { id: "h", name: "World History", code: "HIS" },
  { id: "f", name: "French", code: "FRN" },
  { id: "c", name: "Visual Arts", code: "ART" },
  { id: "p", name: "Physical Education", code: "PED" },
  { id: "t", name: "Computer Studies", code: "ICT" },
] as const;

const WISTERIA_SCORES: Record<string, number[]> = {
  m: [94, 91, 96, 93],
  e: [88, 92, 90, 94],
  s: [86, 89, 92, 90],
  h: [82, 85, 88, 91],
  f: [78, 82, 85, 87],
  c: [90, 92, 91, 94],
  p: [92, 94, 93, 95],
  t: [89, 87, 92, 94],
};

function clean(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

function initialsFor(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() || "")
    .join("");
}

function yearFromDate(value: unknown): number | null {
  const match = clean(value).match(/^(\d{4})/);
  return match ? Number(match[1]) : null;
}

function schoolIdentity(
  fallbackName: string,
  fallbackAddress: string,
  opts?: TemplatePreviewOptions
): Identity {
  const source = opts?.school;
  const name = clean(source?.name) || clean(fallbackName) || "Current School";
  const address = clean(source?.address) || clean(fallbackAddress);
  const contactPhone = clean(source?.contactPhone);
  const contactEmail = clean(source?.contactEmail);
  const district = clean(source?.district);
  const county = clean(source?.county);
  const country = clean(source?.country);
  return {
    id: clean(source?.id) || undefined,
    name,
    address,
    poBox: clean(source?.poBox) || null,
    contactPhone: contactPhone || null,
    contactEmail: contactEmail || null,
    country: country || null,
    county: county || null,
    district: district || null,
    logoUrl: source?.logoUrl ?? opts?.logoUrl ?? null,
    brandColor: source?.brandColor ?? opts?.brandColor ?? null,
    branding: clean(source?.branding) || null,
    motto: clean(source?.motto) || null,
    crestInitials: clean(source?.crestInitials) || initialsFor(name),
    contact: [contactPhone, contactEmail].filter(Boolean).join(" · "),
    location: [district, county, country].filter(Boolean).join(", "),
  };
}

function resolvePreviewShape(opts?: TemplatePreviewOptions): AcademicShape {
  const real = opts?.shape?.periods.length
    ? opts.shape
    : opts?.calendar?.periods?.length
      ? academicShapeFromCalendar(opts.calendar as any)
      : null;
  if (!real?.periods.length) return sampleAcademicShape(opts?.shapeKind || "SEMESTER");
  return opts?.shapeKind ? shapeForPreview(real, opts.shapeKind) : real;
}

function academicContext(
  calendar?: TemplatePreviewCalendar,
  shapeOverride?: AcademicShape
): Academic {
  const now = new Date();
  const shape = shapeOverride || sampleAcademicShape();
  const rawPeriods = calendar?.periods || [];
  const periods = shape.periods.map((period, index) => {
    const raw = rawPeriods.find((item) => item.id && item.id === period.id) || rawPeriods[index];
    const group = shape.groups.find((item) => item.periodIds.includes(period.id));
    const components = (raw?.examComponents || []).map((component, componentIndex) => ({
      id: component.id || `preview-${period.id}-${componentIndex + 1}`,
      label: clean(component.label) || `Assessment ${componentIndex + 1}`,
      shortCode: clean(component.shortCode) || `A${componentIndex + 1}`,
      componentType: clean(component.componentType) || "EXAM",
    }));
    return {
      id: period.id,
      label: clean(period.label) || `Period ${index + 1}`,
      shortCode: clean(period.shortLabel) || `P${index + 1}`,
      orderIndex: period.orderIndex ?? index,
      groupIndex: group?.index ?? null,
      groupLabel: group?.label ?? null,
      examComponents: components,
    };
  });
  const startYear =
    yearFromDate(rawPeriods.find((period) => yearFromDate(period.startDate) != null)?.startDate) ??
    now.getFullYear();
  const endYear =
    yearFromDate(
      [...rawPeriods].reverse().find((period) => yearFromDate(period.endDate) != null)?.endDate
    ) ?? startYear + 1;
  const yearLabel = startYear === endYear ? String(startYear) : `${startYear} - ${endYear}`;
  const periodLabel = periods[0]?.label || "Current Term";
  return {
    yearLabel,
    periodLabel,
    examTitle: periods[0] ? `${periods[0].label} Examination` : `${yearLabel} Examination`,
    termLabel: `${periodLabel} — ${yearLabel}`,
    issueDate: now.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
    nowIso: now.toISOString(),
    shape,
    periods,
  };
}

/** Components from the shape, synthesized when the preview calendar has none. */
function previewComponents(academic: Academic): ShapeComponent[] {
  const real: ShapeComponent[] = [];
  academic.periods.forEach((period, periodIndex) => {
    for (const component of period.examComponents) {
      real.push({
        id: component.id,
        periodId: period.id,
        periodIndex,
        groupId: period.groupIndex == null ? null : `semester-${period.groupIndex + 1}`,
        groupIndex: period.groupIndex,
        label: component.label,
        shortCode: component.shortCode,
        componentType: component.componentType,
        maxScore: null,
        weightPct: null,
        isGraded: true,
        startDate: null,
        endDate: null,
        deadline: null,
        gradebookStructure: null,
        gradebookStructureCustom: false,
      });
    }
  });
  if (real.length) return real;
  return academic.periods.map((period, index) => ({
    id: `preview-${period.id}`,
    periodId: period.id,
    periodIndex: index,
    groupId: period.groupIndex == null ? null : `semester-${period.groupIndex + 1}`,
    groupIndex: period.groupIndex,
    label: `${period.label} Assessment`,
    shortCode: period.shortCode,
    componentType: "EXAM",
    maxScore: null,
    weightPct: null,
    isGraded: true,
    startDate: null,
    endDate: null,
    deadline: null,
    gradebookStructure: null,
    gradebookStructureCustom: false,
  }));
}

/** Deterministic sample marks for one subject list, keyed by real components. */
function shapeMockGrades(
  subjects: ReadonlyArray<{ id: string; name: string; code: string }>,
  components: ShapeComponent[],
  classLabel: string
) {
  return subjects.flatMap((subject, subjectIndex) =>
    components.map((component, componentIndex) => ({
      id: `${subject.id}-${component.id}`,
      score: 55 + ((subjectIndex * 13 + componentIndex * 17) % 45),
      status: "RELEASED",
      subject: { id: subject.id, name: subject.name, code: subject.code },
      examComponent: {
        id: component.id,
        shortCode: component.shortCode,
        label: component.label,
        componentType: component.componentType,
      },
      classroom: { name: classLabel },
    }))
  );
}

function previewSignatures(opts?: TemplatePreviewOptions): Signatures {
  const map = parseDocumentSignatories(opts?.documentSignatories);
  const resolve = (slot: DocumentSignatorySlot) => {
    const signature = resolveDocumentSignatory(slot, map, opts?.staff);
    return { name: signature.name || null, signatureUrl: signature.signatureUrl };
  };
  const principal = resolve("principal");
  const vpi = resolve("vpi");
  const vpa = resolve("vpa");
  const academic = vpi.signatureUrl || vpi.name ? vpi : principal;
  return {
    principal,
    registrar: resolve("registrar"),
    academic,
    vpi,
    vpa,
    // Mirror useDocumentOfficialSignatures exactly so the preview can never
    // show a signer the generated sheet would print differently.
    gradeSheetVp: resolve("gradeSheetVp"),
    gradeSheetGm: resolve("gradeSheetGm"),
  };
}

function previewHeader(label: string, basis?: string | null) {
  return (
    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-3 self-start">
      {label}
      {basis ? ` · ${basis}` : ""}
    </p>
  );
}

function reportCardSchool(school: Identity) {
  return {
    id: school.id,
    name: school.name,
    address: school.address,
    poBox: school.poBox,
    logoUrl: school.logoUrl,
    brandColor: school.brandColor,
    branding: school.branding,
    motto: school.motto,
    country: school.country,
    county: school.county,
    district: school.district,
    contactPhone: school.contactPhone,
    contactEmail: school.contactEmail,
  };
}

/** Render grade-sheet / report-card / certificate template previews. */
export function renderTemplatePreview({
  templateId,
  type = "GRADE",
  schoolName = "",
  address = "",
  opts,
}: TemplatePreviewProps) {
  const school = schoolIdentity(schoolName, address, opts);
  const academic = academicContext(opts?.calendar, resolvePreviewShape(opts));
  const components = previewComponents(academic);
  const signatures = previewSignatures(opts);

  if (type === "CERT") {
    return (
      <CertificateTemplatePreview
        templateId={templateId}
        schoolName={school.name}
        address={school.address}
        opts={opts}
      />
    );
  }

  if (type === "TRANSCRIPT") {
    const transcriptDef = getTranscriptTemplateOption(templateId);
    return (
      <div className="bg-slate-300/70 p-4 rounded-2xl inline-flex flex-col items-center min-w-min mx-auto">
        {previewHeader(`A4 · 210 × 297 mm · ${transcriptDef.key}`, "Transcript")}
        <TranscriptPreview
          templateKey={transcriptDef.key}
          schoolName={school.name}
          address={[school.address, school.location].filter(Boolean).join(" · ")}
          logoUrl={school.logoUrl}
          studentName={PREVIEW_STUDENT.name}
          studentId={PREVIEW_STUDENT.id}
          gradeLevel={PREVIEW_STUDENT.gradeLevelLabel}
          academicYear={academic.yearLabel}
          records={SAMPLE_TRANSCRIPT_RECORDS}
          honors="Good standing"
          preparedBy={signatures.registrar.name || "Registrar"}
          reviewedBy={signatures.principal.name || "Principal"}
        />
      </div>
    );
  }

  if (type === "REPORT" && isIprepReportCardTemplate(templateId)) {
    const semester = isIprepSemesterTemplate(templateId);
    const bifold = isIprepSemesterBifoldTemplate(templateId);
    const basis = getReportCardTemplateDef(templateId).basisLabel;
    const mockGrades = shapeMockGrades(
      IPREP_SUBJECTS,
      components,
      PREVIEW_STUDENT.classLabel
    );
    const payload = assembleReportCardPayload({
      templateKey: templateId,
      school: reportCardSchool(school),
      student: {
        id: PREVIEW_STUDENT.id,
        name: PREVIEW_STUDENT.name,
        sex: PREVIEW_STUDENT.sex,
        classLabel: PREVIEW_STUDENT.classLabel,
        gradeLevelLabel: PREVIEW_STUDENT.gradeLevelLabel,
      },
      academicYearLabel: academic.yearLabel,
      grades: mockGrades,
      shape: academic.shape,
      calendar: {
        patternType: academic.shape.patternType,
        periods: academic.periods.map((period) => ({
          id: period.id,
          label: period.label,
          shortCode: period.shortCode,
          orderIndex: period.orderIndex,
          examComponents: period.examComponents,
        })),
      },
    });
    payload.aggregates.classPosition = "1 of 32";
    payload.aggregates.attendanceRate = 96;
    payload.assessments = PREVIEW_ASSESSMENTS;
    payload.promotion = {
      ...PREVIEW_PROMOTION,
      toGrade: semester ? "11" : "3",
      finalizedAt: academic.nowIso,
    };
    payload.officialSignatures = signatures;
    return (
      <div className="bg-slate-300/70 p-4 rounded-2xl inline-flex flex-col items-center min-w-min mx-auto">
        {previewHeader(
          bifold
            ? "A4 landscape · 297 × 210 mm · bi-fold"
            : "A4 · 210 × 297 mm · actual print size",
          basis
        )}
        {bifold ? (
          <IprepSemesterBifold payload={payload} preview />
        ) : semester ? (
          <IprepSemesterBooklet payload={payload} preview />
        ) : (
          <IprepProgressReport
            payload={payload}
            variant={iprepProgressVariant(templateId)}
            preview
          />
        )}
      </div>
    );
  }

  if (type === "REPORT" && isLiberianReportCardTemplate(templateId)) {
    const basis = getReportCardTemplateDef(templateId).basisLabel;
    const subjects = [
      { id: "m", name: "Mathematics", code: "MATH" },
      { id: "e", name: "English", code: "ENG" },
      { id: "b", name: "Bible", code: "BIB" },
      { id: "s", name: "G. Science", code: "SCI" },
    ] as const;
    const mockGrades = shapeMockGrades(
      subjects,
      components,
      PREVIEW_STUDENT.classLabel
    );
    const payload = assembleReportCardPayload({
      templateKey: templateId,
      school: reportCardSchool(school),
      student: {
        id: PREVIEW_STUDENT.id,
        name: PREVIEW_STUDENT.name,
        sex: PREVIEW_STUDENT.sex,
        classLabel: PREVIEW_STUDENT.classLabel,
        gradeLevelLabel: PREVIEW_STUDENT.gradeLevelLabel,
      },
      academicYearLabel: academic.yearLabel,
      grades: mockGrades,
      shape: academic.shape,
      calendar: {
        patternType: academic.shape.patternType,
        periods: academic.periods.map((period) => ({
          id: period.id,
          label: period.label,
          shortCode: period.shortCode,
          orderIndex: period.orderIndex,
          examComponents: period.examComponents,
        })),
      },
    });
    payload.aggregates.classPosition = "4 of 38";
    payload.aggregates.attendanceRate = 94;
    payload.promotion = {
      ...PREVIEW_PROMOTION,
      toGrade: "11",
      finalizedAt: academic.nowIso,
    };
    payload.officialSignatures = signatures;
    return (
      <div className="bg-slate-300/70 p-4 rounded-2xl inline-flex flex-col items-center min-w-min mx-auto">
        {previewHeader("A4 · 210 × 297 mm · actual print size", basis)}
        <LiberianReportCardBooklet payload={payload} preview />
      </div>
    );
  }

  if (type === "REPORT") {
    const basis = getReportCardTemplateDef(templateId).basisLabel;
    const periods = academic.periods;
    const periodKeys = periods.map((period) => period.shortCode);
    const calendarPeriods = periods.map((period) => ({
      id: period.id,
      label: period.label,
      shortCode: period.shortCode,
      orderIndex: period.orderIndex,
      examComponents: period.examComponents,
    }));
    const intlGrades = WISTERIA_SUBJECTS.flatMap((subject, subjectIndex) =>
      periodKeys.map((key, periodIndex) => ({
        id: `${subject.id}-${key}`,
        score: WISTERIA_SCORES[subject.id][periodIndex % 4],
        status: "RELEASED",
        subject: { id: subject.id, name: subject.name, code: subject.code },
        examComponent: { shortCode: key, label: key },
        classroom: { name: PREVIEW_STUDENT.classLabel },
      }))
    );
    const attendanceDays = {
      total: periodKeys.length * 45,
      present: periodKeys.length * 43,
      absent: periodKeys.length * 2,
      byPeriod: Object.fromEntries(
        periods.flatMap((period) => {
          const entry: [string, { total: number; present: number; absent: number }] = [
            period.id,
            { total: 45, present: 43, absent: 2 },
          ];
          // Wisteria indexes by column key (the period id); keep the short
          // code as an alias for legacy callers.
          return period.shortCode && period.shortCode !== period.id
            ? [entry, [period.shortCode, entry[1]] as [string, { total: number; present: number; absent: number }]]
            : [entry];
        })
      ),
    };
    return (
      <div className="bg-slate-300/70 p-4 rounded-2xl inline-flex flex-col items-center min-w-min mx-auto">
        {previewHeader("A4 · 210 × 297 mm · actual print size", basis)}
        <InternationalReportCard
          templateKey={templateId}
          studentName={PREVIEW_STUDENT.name}
          examTitle={academic.examTitle}
          examDate={academic.nowIso}
          grades={intlGrades}
          school={{
            name: school.name,
            address: school.address,
            brandColor: school.brandColor || (templateId === "INTL_WISTERIA_GREEN" ? "#0f766e" : undefined),
            logoUrl: school.logoUrl,
            contactPhone: school.contactPhone,
            contactEmail: school.contactEmail,
          }}
          academicYearLabel={academic.yearLabel}
          calendarPeriods={calendarPeriods}
          shape={academic.shape}
          gradeLegends={opts?.gradeLegends}
          gradeColors={legendGradeColors(opts?.gradeLegends)}
          attendanceDays={attendanceDays}
          studentId={PREVIEW_STUDENT.id}
          attendanceRate={96}
          classPosition="2 of 32"
          gpa={3.6}
          teacherComment="The learner shows strong command across the reporting periods, especially in Algebra and Computer Studies. Continued reading practice will strengthen written expression."
          officialSignatures={signatures}
          preview
        />
      </div>
    );
  }

  const key = resolveGradeSheetTemplateKey(templateId);
  const def = getGradeSheetTemplateDef(key);
  const sizeLabel =
    def.pageSize === "legal"
      ? "Legal · 8.5 × 14 in · actual print size"
      : "A4 · 210 × 297 mm · actual print size";
  const basis =
    key === "INTL_STANDARD_TERM" || key === "INTL_EXECUTIVE"
      ? "Term-based · single term"
      : null;
  const periodSettings =
    opts?.periodSettings != null
      ? parseGradeSheetPeriodSettings(opts.periodSettings)
      : deriveGradeSheetPeriodSettings(components);
  const calendarForAssessments = {
    patternType: academic.shape.patternType,
    periods: academic.periods.map((period) => ({
      id: period.id,
      label: period.label,
      shortCode: period.shortCode,
      orderIndex: period.orderIndex,
      examComponents: period.examComponents,
    })),
  };
  // Use the same resolver as generation so the preview shows exactly the
  // columns the saved setting will print.
  const assessments = resolveGradeSheetAssessments({
    settings: periodSettings,
    calendar: calendarForAssessments,
    shape: academic.shape,
    currentAssessmentId: components[0]?.id ?? null,
    grades: [],
    includeCurrent: periodSettings.mode !== "MULTIPLE",
  }).map((assessment) => ({
    id: assessment.id,
    label: assessment.label,
    shortLabel: assessment.shortLabel,
    periodLabel: assessment.periodLabel,
  }));
  const previewSubjects = [
    { id: "m", name: "Mathematics", code: "MTH" },
    { id: "e", name: "English Language", code: "ENG" },
    { id: "s", name: "Integrated Science", code: "SCI" },
    { id: "h", name: "Social Studies", code: "SST" },
    { id: "r", name: "Religious Education", code: "REL" },
    { id: "f", name: "French", code: "FRN" },
    { id: "c", name: "Creative Arts", code: "CRT" },
    { id: "p", name: "Physical Education", code: "PED" },
    { id: "b", name: "Biology", code: "BIO" },
    { id: "ch", name: "Chemistry", code: "CHM" },
    { id: "ph", name: "Physics", code: "PHY" },
    { id: "g", name: "Geography", code: "GEO" },
  ];
  const grades = shapeMockGrades(
    previewSubjects,
    components,
    PREVIEW_STUDENT.classLabel
  );

  return (
    <div className="bg-slate-300/70 p-4 rounded-2xl inline-flex flex-col items-center min-w-min mx-auto">
      {previewHeader(sizeLabel, basis)}
      <GradeSheetView
        templateId={key}
        studentName={PREVIEW_STUDENT.name}
        examTitle={academic.examTitle}
        examDate={academic.nowIso}
        grades={grades}
        assessments={assessments}
        school={{
          name: school.name,
          address: school.address,
          contactPhone: school.contactPhone,
          contactEmail: school.contactEmail,
          motto: school.motto,
          logoUrl: school.logoUrl,
          gradebookConfig: opts?.gradebookConfig ?? null,
          streamEnforcement: Boolean(opts?.stream),
          gradeSheetWatermarkOpacity: opts?.gradeSheetWatermarkOpacity ?? null,
        }}
        gradeLegends={opts?.gradeLegends}
        studentStream={opts?.stream ?? null}
        admissionNo={PREVIEW_STUDENT.id}
        classLabel={PREVIEW_STUDENT.classLabel}
        section={PREVIEW_STUDENT.section}
        dob="14 May 2010"
        guardian="Mrs. A. Johnson"
        attendancePresent={58}
        attendanceTotal={62}
        gpa={3.4}
        classPosition="4 of 38"
        nextTermStart="12 Jan 2027"
        teacherComment="The learner works consistently and contributes thoughtfully in class."
        principalComment="Keep up the steady effort."
        academicYearLabel={academic.yearLabel}
        shape={academic.shape}
        calendar={{
          patternType: academic.shape.patternType,
          periods: academic.periods.map((period) => ({
            id: period.id,
            label: period.label,
            shortCode: period.shortCode,
            examComponents: period.examComponents,
          })),
        }}
        periodSettings={periodSettings}
        signatures={{
          teacher: { name: null },
          principal: signatures.principal,
          vicePrincipal: signatures.gradeSheetVp,
          generalManager: signatures.gradeSheetGm,
        }}
        compact
      />
    </div>
  );
}
