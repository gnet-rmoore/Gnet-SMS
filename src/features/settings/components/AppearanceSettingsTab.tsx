import React from "react";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import {
  Palette,
  Upload,
  Eye,
  Check,
  CalendarDays,
  AlertTriangle,
  School as SchoolIcon,
  FileText,
  Award,
  Receipt,
  ReceiptText,
  BadgeDollarSign,
  FileSpreadsheet,
  Wallet,
  ScrollText,
  Banknote,
  type LucideIcon,
} from "lucide-react";
import {
  persistableReportCardKey,
  reportCardPickerGroups,
  type ReportCardTemplateDef,
} from "../../report-cards";
import { GRADE_SHEET_TEMPLATES, resolveGradeSheetTemplateKey } from "../../gradesheets";
import type {
  GradeSheetCalendarLike,
  GradeSheetPeriodSettings,
} from "../../gradesheets";
import { MAX_GRADE_SHEET_ASSESSMENTS } from "../../gradesheets";
import { academicShapeFromCalendar } from "../../academics-shared/calendar/selectors";
import { confirmAction } from "../../../lib/swal";
import {
  DOCUMENT_SIGNATORY_SLOTS,
  DOCUMENT_SIGNATORY_SLOT_LABELS,
  GRADE_SHEET_SIGNEE_SLOTS,
  type DocumentSignatories,
  type DocumentSignatorySlot,
  type StaffSignatureRef,
} from "../../../lib/documentSignatories";
import { getOfficialSignatureUrl } from "../../../lib/userSignature";
import { GradeSheetSigneesCard } from "./GradeSheetSigneesCard";
import {
  RECEIPT_PICKER_TYPE_KEYS,
  RECEIPT_TEMPLATES,
  type ReceiptTemplateId,
  type ReceiptTypeKey,
  type ReceiptTemplatesByType,
} from "../../receipts/registry";
import {
  SELECTABLE_TRANSCRIPT_TEMPLATE_OPTIONS,
  resolveSelectableTranscriptTemplateKey,
  type TranscriptTemplateKey,
} from "../../transcripts/api";

/** Preset brand swatches for Settings → Appearance (16 total). */
const BRAND_COLORS = [
  { nameKey: "Blue", hex: "#2563eb" },
  { nameKey: "Indigo", hex: "#4f46e5" },
  { nameKey: "Navy", hex: "#1e3a8a" },
  { nameKey: "Sky", hex: "#0ea5e9" },
  { nameKey: "Cyan", hex: "#0891b2" },
  { nameKey: "Teal", hex: "#0d9488" },
  { nameKey: "Emerald", hex: "#10b981" },
  { nameKey: "Lime", hex: "#4d7c0f" },
  { nameKey: "Amber", hex: "#f59e0b" },
  { nameKey: "Orange", hex: "#ea580c" },
  { nameKey: "Crimson", hex: "#be123c" },
  { nameKey: "Rose", hex: "#f43f5e" },
  { nameKey: "Fuchsia", hex: "#c026d3" },
  { nameKey: "Violet", hex: "#7c3aed" },
  { nameKey: "Burgundy", hex: "#9f1239" },
  { nameKey: "Slate", hex: "#475569" },
] as const;

export const LESSON_PLAN_FORMAT_OPTIONS = [
  { id: "GNET_DEFAULT", label: "Current (GNET default)", description: "The existing GNET lesson plan form and layout." },
  { id: "LIBERIAN_DAILY", label: "Liberian daily lesson plan (Recommended)", description: "Liberian competency-based daily plan with initiating, developmental, evaluation, assignment, and reflection." },
  { id: "AMERICAN_HUNTER", label: "American (Hunter/Backward design)", description: "Standards-aligned lesson with anticipatory set, modeling, guided/independent practice, and exit ticket." },
  { id: "BRITISH_DAILY", label: "British (England) lesson plan", description: "Objective/success criteria, starter-main-plenary, misconceptions, adaptive teaching, and assessment for learning." },
  { id: "NIGERIAN_LESSON_NOTE", label: "Nigerian lesson note", description: "Behavioural objectives, entry behaviour, teacher/student activities, evaluation, board summary, and assignment." },
  { id: "STANDARD_5E", label: "Standard lesson plan (5E)", description: "Single-lesson format with objectives, checks, and a 5E lesson sequence." },
  { id: "WEEKLY_GRID", label: "Weekly lesson plan", description: "Weekly grid format for planning multiple sessions across the week." },
] as const;

export type LessonPlanFormatId = (typeof LESSON_PLAN_FORMAT_OPTIONS)[number]["id"];

const LESSON_PLAN_PREVIEWS: Record<string, { title: string; sections: { title: string; items: string[] }[] }> = {
  GNET_DEFAULT: { title: "Current (GNET default)", sections: [
    { title: "Lesson details", items: ["Title, date, class, subject, grade, duration, schedule slot"] },
    { title: "Objectives & content", items: ["Objectives", "Materials", "Warm-up", "Activities/steps", "Assessment", "Differentiation/homework/reflection"] },
  ]},
  LIBERIAN_DAILY: { title: "Liberian daily lesson plan", sections: [
    { title: "Lesson details", items: ["Marking period/week, competency, instructional objectives"] },
    { title: "Preparation", items: ["Teaching aids/materials, teaching methods"] },
    { title: "Lesson steps", items: ["Initiating activities", "Developmental activities", "Summary/conclusion"] },
    { title: "Assessment & follow-up", items: ["Evaluation", "Assignment/homework", "Learner support", "Teacher remarks"] },
  ]},
  AMERICAN_HUNTER: { title: "American (Hunter / backward design)", sections: [
    { title: "Standards & goals", items: ["Standard", "Objective", "Evidence of learning", "Materials/technology"] },
    { title: "Lesson sequence", items: ["Anticipatory set/hook", "Input & modeling", "Check for understanding", "Guided practice", "Closure/exit ticket", "Independent practice/homework"] },
    { title: "Support & reflection", items: ["Differentiation/access", "Teacher reflection"] },
  ]},
  BRITISH_DAILY: { title: "British (England) lesson plan", sections: [
    { title: "Lesson intent", items: ["Place in sequence", "Learning objective", "Success criteria", "Prior knowledge/misconceptions", "Adaptive teaching/SEN support"] },
    { title: "Lesson structure", items: ["Starter/retrieval", "Main teaching and practice", "Plenary"] },
    { title: "Assessment & follow-up", items: ["Assessment for learning", "Resources/other adults", "Homework", "Evaluation"] },
  ]},
  NIGERIAN_LESSON_NOTE: { title: "Nigerian lesson note", sections: [
    { title: "Lesson details", items: ["Term/week, topic, sub-topic, behavioural objectives, previous knowledge"] },
    { title: "Materials and references", items: ["Instructional materials", "Reference materials"] },
    { title: "Presentation", items: ["Introduction", "Step I", "Step II", "Step III", "Summary/board note"] },
    { title: "Evaluation & assignment", items: ["Evaluation", "Assignment"] },
  ]},
  STANDARD_5E: { title: "Standard lesson plan (5E)", sections: [
    { title: "Lesson details", items: ["Title, date, class, subject, grade, duration"] },
    { title: "5E sequence", items: ["Engage", "Explore", "Explain", "Elaborate", "Evaluate", "Materials/differentiation"] },
  ]},
  WEEKLY_GRID: { title: "Weekly lesson plan", sections: [
    { title: "Week details", items: ["Week of, class, subject, educator"] },
    { title: "Weekly grid", items: ["Monday–Friday columns", "Objectives, activities, materials, assessment, homework/notes per day"] },
  ]},
};

export type AppearanceSettingsTabProps = {
  logoPreview: string | null;
  brandColor: string;
  gradeSheetTemplate: string;
  lessonPlanTemplate: LessonPlanFormatId | string;
  gradeSheetPeriodSettings: GradeSheetPeriodSettings;
  /** Assessment columns derived from the Academic Calendar shape. */
  derivedGradeSheetPeriodSettings: GradeSheetPeriodSettings;
  /** True while the grade sheet follows the calendar (no explicit choice). */
  periodSettingsAuto: boolean;
  setPeriodSettingsAuto: (auto: boolean) => void;
  /** Link to Settings → Academic Calendar. */
  academicCalendarHref: string;
  calendar?: GradeSheetCalendarLike;
  reportCardTemplate: string;
  transcriptTemplate: string;
  documentSignatories: DocumentSignatories;
  staff: StaffSignatureRef[];
  handleLogoChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveLogo?: () => void;
  setBrandColor: (hex: string) => void;
  setGradeSheetTemplate: (id: string) => void;
  setLessonPlanTemplate: (id: LessonPlanFormatId) => void;
  setGradeSheetPeriodSettings: (next: GradeSheetPeriodSettings) => void;
  setReportCardTemplate: (id: string) => void;
  setTranscriptTemplate: (id: string) => void;
  setDocumentSignatories: (next: DocumentSignatories) => void;
  /** Staff signature editing is limited to roles allowed to PATCH staff users. */
  canEditStaffSignatures?: boolean;
  onSaveStaffSignature?: (userId: string, signatureUrl: string | null) => Promise<void>;
  setPreviewType: (t: "GRADE" | "REPORT" | "TRANSCRIPT" | "RECEIPT") => void;
  setPreviewTemplate: (id: string | null) => void;
  setPreviewReceiptType: (type: ReceiptTypeKey) => void;
  receiptTemplates: ReceiptTemplatesByType;
  receiptTypeKeys?: ReceiptTypeKey[];
  setReceiptTemplateForType: (type: ReceiptTypeKey, id: ReceiptTemplateId) => void;
  schoolId?: string;
  schoolName?: string;
  address?: string;
  /** When true, only receipt template picker is shown (Registrar / Accountant / Principal). */
  receiptTemplateOnly?: boolean;
};

function GradeSheetPick({
  selected,
  onSelect,
  onPreview,
}: {
  selected: string;
  onSelect: (id: string) => void;
  onPreview: (id: string) => void;
}) {
  const { t } = useTranslation("common");
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {GRADE_SHEET_TEMPLATES.map((template) => {
        const key = template.id;
        const active = resolveGradeSheetTemplateKey(selected) === key;
        return (
          <div
            key={template.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(key)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(key);
            }}
            className={`p-4 rounded-2xl border-2 text-start cursor-pointer transition-colors ${
              active
                ? "border-indigo-600 bg-indigo-50/50"
                : "border-slate-100 bg-white hover:border-slate-200"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  active ? "bg-indigo-600 text-white" : "bg-slate-50 text-slate-400"
                }`}
              >
                <FileText className="w-5 h-5" />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreview(key);
                }}
                className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-200 bg-white"
                title={t("preview")}
              >
                <Eye className="w-4 h-4" />
              </button>
            </div>
            <h4 className="text-sm font-extrabold tracking-tight text-slate-900 mt-3">
              {template.name}
            </h4>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {template.description}
            </p>
            <span className="mt-2 inline-flex rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
              {template.pageSize === "legal" ? "Legal · 8.5 × 14 in" : "A4 · 210 × 297 mm"}
            </span>
            {active && (
              <p className="mt-3 flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-indigo-600">
                <Check className="w-3.5 h-3.5" /> {t("selected")}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

const MAX_SHEET_ASSESSMENTS = MAX_GRADE_SHEET_ASSESSMENTS;

type AssessmentColumnOption = {
  id: string;
  label: string;
  periodId: string;
  periodLabel: string;
};

/**
 * Assessment columns printed on the grade sheet.
 *
 * Three states: follow the Academic Calendar (default), the assessment
 * currently open only, or a hand-picked list (max 6). The list comes from the
 * real calendar periods, so it can never point at another year's assessments.
 */
function GradeSheetAssessmentsPick({
  settings,
  derived,
  calendar,
  href,
  auto,
  onAutoChange,
  onChange,
}: {
  settings: GradeSheetPeriodSettings;
  derived: GradeSheetPeriodSettings;
  calendar?: GradeSheetCalendarLike;
  href: string;
  auto: boolean;
  onAutoChange: (auto: boolean) => void;
  onChange: (next: GradeSheetPeriodSettings) => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const periods = calendar?.periods || [];

  // Flatten the calendar into unique, selectable assessment columns.
  const options: AssessmentColumnOption[] = [];
  const seen = new Set<string>();
  let duplicateCount = 0;
  let missingIdCount = 0;
  periods.forEach((period, periodIndex) => {
    for (const component of period.examComponents || []) {
      const id = String(component.id || "").trim();
      if (!id) {
        missingIdCount += 1;
        continue;
      }
      if (seen.has(id)) {
        duplicateCount += 1;
        continue;
      }
      seen.add(id);
      options.push({
        id,
        label: String(component.label || component.shortCode || "Assessment").trim(),
        periodId: String(period.id || `period-${periodIndex + 1}`),
        periodLabel: String(
          period.label || period.shortCode || `Period ${periodIndex + 1}`
        ).trim(),
      });
    }
  });
  const optionById = new Map(options.map((option) => [option.id, option]));

  const storedIds = settings.mode === "MULTIPLE" ? settings.assessmentIds : [];
  const selectedIds = auto ? derived.assessmentIds : storedIds;
  const selectedSet = new Set(selectedIds);
  const staleIds = auto ? [] : storedIds.filter((id) => !seen.has(id));
  const atCap = selectedIds.length >= MAX_SHEET_ASSESSMENTS;
  const mode: "CALENDAR" | "CURRENT" | "CUSTOM" = auto
    ? "CALENDAR"
    : settings.mode === "MULTIPLE"
      ? "CUSTOM"
      : "CURRENT";

  const positionOf = new Map(options.map((option, index) => [option.id, index]));
  const commit = (nextIds: string[]) => {
    // Keep the printed order identical to the calendar order; unknown ids last.
    const ordered = [...nextIds].sort(
      (a, b) =>
        (positionOf.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (positionOf.get(b) ?? Number.MAX_SAFE_INTEGER)
    );
    onAutoChange(false);
    onChange(
      ordered.length
        ? { mode: "MULTIPLE", assessmentIds: ordered }
        : { mode: "SINGLE", assessmentIds: [] }
    );
  };
  const toggle = (id: string) => {
    if (selectedSet.has(id)) commit(selectedIds.filter((x) => x !== id));
    else if (!atCap) commit([...selectedIds, id]);
  };
  const setMode = (next: "CALENDAR" | "CURRENT" | "CUSTOM") => {
    if (next === "CALENDAR") {
      onAutoChange(true);
      return;
    }
    if (next === "CURRENT") {
      onAutoChange(false);
      onChange({ mode: "SINGLE", assessmentIds: [] });
      return;
    }
    onAutoChange(false);
    if (settings.mode !== "MULTIPLE" || !settings.assessmentIds.length) {
      onChange({
        mode: "MULTIPLE",
        assessmentIds: options.slice(0, MAX_SHEET_ASSESSMENTS).map((option) => option.id),
      });
    }
  };

  const modeButton = (
    id: "CALENDAR" | "CURRENT" | "CUSTOM",
    label: string
  ) => (
    <button
      key={id}
      type="button"
      aria-pressed={mode === id}
      onClick={() => setMode(id)}
      className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
        mode === id
          ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200"
          : "text-slate-500 hover:text-slate-700"
      }`}
    >
      {label}
    </button>
  );

  const chip = (option: AssessmentColumnOption) => {
    const active = selectedSet.has(option.id);
    const order = selectedIds.indexOf(option.id) + 1;
    const disabled = !active && atCap;
    return (
      <button
        key={option.id}
        type="button"
        aria-pressed={active}
        disabled={disabled}
        title={
          disabled
            ? t("pages:settings.gradeSheetAssessmentsAtCap", {
                defaultValue: "Column limit reached - deselect one first.",
              })
            : option.label
        }
        onClick={() => toggle(option.id)}
        className={`group inline-flex max-w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-xs font-bold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
          active
            ? "border-indigo-200 bg-white text-indigo-700 shadow-sm ring-1 ring-indigo-100"
            : "border-slate-200 bg-white text-slate-500 hover:border-indigo-200 hover:text-slate-700"
        } disabled:cursor-not-allowed disabled:opacity-40`}
      >
        <span
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition-colors ${
            active
              ? "border-indigo-500 bg-indigo-600 text-white"
              : "border-slate-300 bg-white text-transparent group-hover:border-indigo-300"
          }`}
        >
          <Check className="h-3 w-3" aria-hidden />
        </span>
        <span className="truncate">{option.label}</span>
        {active ? (
          <span className="shrink-0 rounded-md bg-indigo-50 px-1 text-[10px] font-extrabold text-indigo-600">
            {order}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/60 px-4 py-3">
        <div>
          <p className="text-sm font-extrabold tracking-tight text-slate-900">
            {t("pages:settings.gradeSheetAssessments", {
              defaultValue: "Assessments on the grade sheet",
            })}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {t("pages:settings.gradeSheetAssessmentColumnsHint", {
              defaultValue:
                "Pick what prints on the grade sheet. Report cards always print every period.",
            })}
          </p>
        </div>
        <Link
          to={href}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 transition-colors hover:border-indigo-200 hover:text-indigo-700"
        >
          <CalendarDays className="h-3.5 w-3.5" aria-hidden />
          {t("pages:settings.openAcademicCalendar", {
            defaultValue: "Academic Calendar",
          })}
        </Link>
      </div>

      <div className="space-y-4 p-4">
        <div
          role="group"
          aria-label={t("pages:settings.gradeSheetAssessments", {
            defaultValue: "Assessments on the grade sheet",
          })}
          className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1"
        >
          {modeButton(
            "CALENDAR",
            t("pages:settings.gradeSheetAssessmentsCalendar", {
              defaultValue: "Follow calendar",
            })
          )}
          {modeButton(
            "CURRENT",
            t("pages:settings.gradeSheetAssessmentsCurrent", {
              defaultValue: "Current only",
            })
          )}
          {modeButton(
            "CUSTOM",
            t("pages:settings.gradeSheetAssessmentsCustom", {
              defaultValue: "Choose manually",
            })
          )}
        </div>

        {periods.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center">
            <p className="text-sm font-bold text-slate-700">
              {t("pages:settings.gradeSheetAssessmentsNoCalendarTitle", {
                defaultValue: "No periods configured yet",
              })}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {t("pages:settings.gradeSheetAssessmentsNoCalendarHint", {
                defaultValue:
                  "The assessments you can print come from the Academic Calendar. Set up its periods first.",
              })}
            </p>
            <Link
              to={href}
              className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:underline"
            >
              <CalendarDays className="h-3.5 w-3.5" aria-hidden />
              {t("pages:settings.openAcademicCalendar", {
                defaultValue: "Academic Calendar",
              })}
            </Link>
          </div>
        ) : mode === "CUSTOM" ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {t("pages:settings.gradeSheetAssessmentsByPeriod", {
                  defaultValue: "Assessments by period",
                })}
              </p>
              <div className="flex items-center gap-3 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() =>
                    commit(
                      options.slice(0, MAX_SHEET_ASSESSMENTS).map((option) => option.id)
                    )
                  }
                  className="text-indigo-600 hover:underline"
                >
                  {t("pages:settings.gradeSheetAssessmentsSelectAll", {
                    defaultValue: "Select all",
                  })}
                </button>
                <button
                  type="button"
                  onClick={() => setMode("CALENDAR")}
                  className="text-slate-400 hover:text-slate-600 hover:underline"
                >
                  {t("pages:settings.gradeSheetAssessmentsReset", {
                    defaultValue: "Reset",
                  })}
                </button>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {periods.map((period, periodIndex) => {
                const components = (period.examComponents || []).filter(
                  (component) => String(component.id || "").trim()
                );
                return (
                  <div
                    key={period.id || `period-${periodIndex}`}
                    className="rounded-xl border border-slate-100 bg-slate-50/60 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                        {period.label || period.shortCode || `Period ${periodIndex + 1}`}
                      </p>
                      <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-extrabold text-slate-400 ring-1 ring-slate-200">
                        {components.length}
                      </span>
                    </div>
                    {components.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {components.map((component) => {
                          const option = optionById.get(String(component.id));
                          return option ? chip(option) : null;
                        })}
                      </div>
                    ) : (
                      <p className="mt-2 text-[11px] font-medium text-slate-400">
                        {t("pages:settings.gradeSheetAssessmentsNoComponents", {
                          defaultValue: "No assessments in this period.",
                        })}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 text-sm text-slate-600">
            {mode === "CALENDAR"
              ? t("pages:settings.gradeSheetAssessmentsCalendarHint", {
                  defaultValue:
                    "Every assessment from the Academic Calendar is included, in period order (up to six columns).",
                })
              : t("pages:settings.gradeSheetAssessmentsCurrentHint", {
                  defaultValue:
                    "Only the assessment currently open when the sheet is generated is included.",
                })}
          </div>
        )}

        <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
              {t("pages:settings.gradeSheetAssessmentColumnsPreview", {
                defaultValue: "Columns on the grade sheet",
              })}
            </p>
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-extrabold text-indigo-700 ring-1 ring-indigo-100">
              {selectedIds.length} / {MAX_SHEET_ASSESSMENTS}
            </span>
          </div>
          {mode === "CURRENT" ? (
            <p className="mt-1 text-xs font-medium text-indigo-900/70">
              {t("pages:settings.gradeSheetAssessmentsCurrentHint", {
                defaultValue:
                  "Only the assessment currently open when the sheet is generated is included.",
              })}
            </p>
          ) : selectedIds.length ? (
            <ol className="mt-2 flex flex-wrap gap-1.5">
              {selectedIds.map((id, index) => (
                <li
                  key={id}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-indigo-800 ring-1 ring-indigo-100"
                >
                  <span className="text-indigo-400">{index + 1}</span>
                  <span className="truncate">
                    {(optionById.get(id)?.periodLabel
                      ? `${optionById.get(id)?.periodLabel} · `
                      : "") + (optionById.get(id)?.label || id)}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-1 text-xs font-medium text-indigo-900/70">
              {t("pages:settings.gradeSheetAssessmentsNoneSelected", {
                defaultValue:
                  "No assessment selected - the sheet prints the assessment currently open only.",
              })}
            </p>
          )}
          {atCap && mode === "CUSTOM" ? (
            <p className="mt-2 text-[11px] font-bold text-amber-700">
              {t("pages:settings.gradeSheetAssessmentsAtCap", {
                defaultValue: "Column limit reached - deselect one first.",
              })}
            </p>
          ) : null}
        </div>

        {staleIds.length ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-start gap-2">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold text-amber-900">
                  {t("pages:settings.gradeSheetAssessmentsStaleTitle", {
                    defaultValue: "Stored assessments no longer exist in this year",
                  })}
                </p>
                <p className="mt-0.5 text-[11px] font-medium leading-relaxed text-amber-800">
                  {t("pages:settings.gradeSheetAssessmentsStaleHint", {
                    defaultValue:
                      "They are honoured for one release with a deprecation warning, then dropped the next time these settings are saved.",
                  })}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {staleIds.map((id) => (
                    <span
                      key={id}
                      className="rounded-md bg-white px-2 py-1 font-mono text-[10px] font-bold text-amber-800 ring-1 ring-amber-200"
                    >
                      {id}
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const remaining = storedIds.filter((id) => seen.has(id));
                    commit(remaining);
                  }}
                  className="mt-2 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 transition-colors hover:bg-amber-100"
                >
                  {t("pages:settings.gradeSheetAssessmentsRemoveStale", {
                    defaultValue: "Remove them now",
                  })}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {missingIdCount || duplicateCount ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] font-medium leading-relaxed text-rose-800">
            {missingIdCount ? (
              <p>
                {t("pages:settings.gradeSheetAssessmentsMissingIds", {
                  defaultValue:
                    "{{count}} calendar assessment(s) have no id and cannot be printed. Re-save the Academic Calendar.",
                  count: missingIdCount,
                })}
              </p>
            ) : null}
            {duplicateCount ? (
              <p>
                {t("pages:settings.gradeSheetAssessmentsDuplicateIds", {
                  defaultValue:
                    "{{count}} calendar assessment(s) reuse an id; selections affect every duplicate.",
                  count: duplicateCount,
                })}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ReportCardPick({
  groups,
  selected,
  onSelect,
  onPreview,
  patternType,
}: {
  groups: ReturnType<typeof reportCardPickerGroups>;
  selected: string;
  onSelect: (id: string) => void;
  onPreview: (id: string) => void;
  patternType: string;
}) {
  const { t } = useTranslation("common");
  const isActive = (def: ReportCardTemplateDef) => {
    const key = persistableReportCardKey(def);
    return selected === key || selected === def.key;
  };

  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <div key={group.region} className="space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {group.label}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {group.items.map((def) => {
              const selectionKey = def.key;
              const active = isActive(def);
              return (
                <div
                  key={def.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelect(selectionKey)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") onSelect(selectionKey);
                  }}
                  className={`p-4 rounded-2xl border-2 text-start cursor-pointer transition-colors ${
                    active
                      ? "border-indigo-600 bg-indigo-50/50"
                      : "border-slate-100 bg-white hover:border-slate-200"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        active ? "bg-indigo-600 text-white" : "bg-slate-50 text-slate-400"
                      }`}
                    >
                      <Award className="w-5 h-5" />
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreview(selectionKey);
                      }}
                      className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-200 bg-white"
                      title={t("preview")}
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  </div>
                  <h4 className="text-sm font-extrabold tracking-tight text-slate-900 mt-3">
                    {def.label}
                  </h4>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{def.description}</p>
                  {(() => {
                    const affinity = patternType as (typeof def.calendarAffinity)[number];
                    const fits =
                      !def.calendarAffinity?.length ||
                      def.calendarAffinity.includes("ANY") ||
                      def.calendarAffinity.includes(affinity);
                    return (
                      <span
                        className={`mt-2 inline-flex rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                          fits
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {fits
                          ? t("templateFitsCalendar", { defaultValue: "Fits your calendar" })
                          : t("templateCalendarMismatch", {
                              defaultValue: `Designed for ${def.calendarAffinity.join(" / ")}`,
                            })}
                      </span>
                    );
                  })()}
                  <p className="mt-2 text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                    {def.basisLabel}
                  </p>
                  {active && (
                    <p className="mt-3 flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-indigo-600">
                      <Check className="w-3.5 h-3.5" /> {t("selected")}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

const TRANSCRIPT_TEMPLATE_ICONS: Record<TranscriptTemplateKey, LucideIcon> = {
  classic: ScrollText,
  modern: FileText,
  executive: Award,
};

function TranscriptPick({
  selected,
  onSelect,
  onPreview,
}: {
  selected: string;
  onSelect: (id: string) => void;
  onPreview: (id: string) => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {SELECTABLE_TRANSCRIPT_TEMPLATE_OPTIONS.map((option) => {
        const active = resolveSelectableTranscriptTemplateKey(selected) === option.key;
        const Icon = TRANSCRIPT_TEMPLATE_ICONS[option.key];
        return (
          <div
            key={option.key}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(option.key)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(option.key);
            }}
            className={`p-4 rounded-2xl border-2 text-start cursor-pointer transition-colors ${
              active
                ? "border-indigo-600 bg-indigo-50/50"
                : "border-slate-100 bg-white hover:border-slate-200"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  active ? "bg-indigo-600 text-white" : "bg-slate-50 text-slate-400"
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreview(option.key);
                }}
                className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-200 bg-white"
                title={t("preview")}
              >
                <Eye className="w-4 h-4" />
              </button>
            </div>
            <h4 className="text-sm font-extrabold tracking-tight text-slate-900 mt-3">
              {t(`pages:transcripts.${option.nameKey}`)}
            </h4>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {t(`pages:transcripts.${option.descKey}`)}
            </p>
            {active && (
              <p className="mt-3 flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-indigo-600">
                <Check className="w-3.5 h-3.5" /> {t("selected")}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

const RECEIPT_TEMPLATE_ICONS: Record<ReceiptTemplateId, LucideIcon> = {
  FEE_OFFICIAL_RECEIPT: ReceiptText,
  FEE_PAYMENT_CONFIRMATION: BadgeDollarSign,
  PAYSLIP_EARNINGS_DEDUCTIONS: FileSpreadsheet,
  PAYSLIP_NET_PAY_HERO: Wallet,
  EXPENSE_EXECUTIVE_VOUCHER: ScrollText,
  EXPENSE_CLEAN_LEDGER: Banknote,
};

function ReceiptTemplatePick({
  selected,
  typeKey,
  onSelect,
  onPreview,
}: {
  selected: ReceiptTemplateId;
  typeKey?: ReceiptTypeKey;
  onSelect: (id: ReceiptTemplateId) => void;
  onPreview: (id: ReceiptTemplateId) => void;
}) {
  const { t } = useTranslation("common");
  const templates = typeKey
    ? RECEIPT_TEMPLATES.filter((template) => template.recommendedFor.includes(typeKey))
    : RECEIPT_TEMPLATES;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {templates.map((template) => {
        const active = selected === template.id;
        const Icon = RECEIPT_TEMPLATE_ICONS[template.id];
        return (
          <div
            key={template.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(template.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(template.id);
            }}
            className={`p-4 rounded-2xl border-2 text-start cursor-pointer transition-colors ${
              active
                ? "border-indigo-600 bg-indigo-50/50"
                : "border-slate-100 bg-white hover:border-slate-200"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    active ? "bg-indigo-600 text-white" : "bg-slate-50 text-slate-400"
                  }`}
                >
                  <Icon className="w-5 h-5" aria-hidden />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 text-sm">{template.name}</p>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{template.description}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreview(template.id);
                }}
                className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-200 bg-white shrink-0"
                aria-label="Preview"
              >
                <Eye className="w-4 h-4" />
              </button>
            </div>
            {active && (
              <p className="mt-3 flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-indigo-600">
                <Check className="w-3.5 h-3.5" /> {t("selected")}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

const RECEIPT_TYPE_LABEL_KEYS: Record<ReceiptTypeKey, string> = {
  FEE_PAYMENT: "pages:settings.receiptTypeFeePayment",
  PAYSLIP: "pages:settings.receiptTypePayslip",
  EXPENSE: "pages:settings.receiptTypeExpense",
  TRANSACTION: "pages:settings.receiptTypeTransaction",
};

const RECEIPT_TYPE_HINT_KEYS: Record<ReceiptTypeKey, string> = {
  FEE_PAYMENT: "pages:settings.receiptTypeFeePaymentHint",
  PAYSLIP: "pages:settings.receiptTypePayslipHint",
  EXPENSE: "pages:settings.receiptTypeExpenseHint",
  TRANSACTION: "pages:settings.receiptTypeTransactionHint",
};

function ReceiptTemplatesByTypePick({
  values,
  typeKeys = RECEIPT_PICKER_TYPE_KEYS,
  onSelect,
  onPreview,
}: {
  values: ReceiptTemplatesByType;
  typeKeys?: ReceiptTypeKey[];
  onSelect: (type: ReceiptTypeKey, id: ReceiptTemplateId) => void;
  onPreview: (type: ReceiptTypeKey, id: ReceiptTemplateId) => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const visibleTypeKeys = typeKeys.filter((key) => RECEIPT_PICKER_TYPE_KEYS.includes(key));

  return (
    <div className="space-y-8">
      {visibleTypeKeys.map((typeKey) => (
        <div key={typeKey} className="space-y-3">
          <div>
            <h4 className="text-sm font-extrabold tracking-tight text-slate-900">
              {t(RECEIPT_TYPE_LABEL_KEYS[typeKey])}
            </h4>
            <p className="text-sm text-slate-500 mt-0.5">{t(RECEIPT_TYPE_HINT_KEYS[typeKey])}</p>
          </div>
          <ReceiptTemplatePick
            selected={values[typeKey]}
            typeKey={typeKey}
            onSelect={(id) => onSelect(typeKey, id)}
            onPreview={(id) => onPreview(typeKey, id)}
          />
        </div>
      ))}
    </div>
  );
}

export function AppearanceSettingsTab({
  logoPreview,
  brandColor,
  gradeSheetTemplate,
  lessonPlanTemplate,
  gradeSheetPeriodSettings,
  derivedGradeSheetPeriodSettings,
  periodSettingsAuto,
  setPeriodSettingsAuto,
  academicCalendarHref,
  calendar,
  reportCardTemplate,
  transcriptTemplate,
  documentSignatories,
  staff,
  handleLogoChange,
  onRemoveLogo,
  setBrandColor,
  setGradeSheetTemplate,
  setLessonPlanTemplate,
  setGradeSheetPeriodSettings,
  setReportCardTemplate,
  setTranscriptTemplate,
  setDocumentSignatories,
  canEditStaffSignatures,
  onSaveStaffSignature,
  setPreviewType,
  setPreviewTemplate,
  setPreviewReceiptType,
  receiptTemplates,
  receiptTypeKeys,
  setReceiptTemplateForType,
  schoolId: _schoolId,
  schoolName: _schoolName,
  address: _address,
  receiptTemplateOnly = false,
}: AppearanceSettingsTabProps) {
  const [previewFormat, setPreviewFormat] = React.useState<string | null>(null);
  const [previewLessonPlanFormat, setPreviewLessonPlanFormat] = React.useState<string | null>(null);
  const { t } = useTranslation(["pages", "common"]);
  // Map lesson plan format → default curriculum templateType
  const lessonPlanToCurriculumTemplate: Record<string, string> = {
    GNET_DEFAULT: "GNET_DEFAULT",
    LIBERIAN_DAILY: "LIBERIAN_DAILY",
    AMERICAN_HUNTER: "AMERICAN_HUNTER",
    BRITISH_DAILY: "BRITISH_DAILY",
    NIGERIAN_LESSON_NOTE: "NIGERIAN_LESSON_NOTE",
    STANDARD_5E: "STANDARD_5E",
    WEEKLY_GRID: "WEEKLY_GRID",
  };
  const reportGroups = reportCardPickerGroups();
  const calendarShape = React.useMemo(
    () => academicShapeFromCalendar(calendar as any),
    [calendar]
  );
  const calendarPatternType = !calendarShape.periods.length
    ? "ANY"
    : calendarShape.kind === "SEMESTER"
      ? "SEMESTER"
      : calendarShape.kind === "TERM"
        ? calendarShape.periods.length === 2
          ? "TWO_TERM"
          : "THREE_TERM"
        : "ANY";

  const confirmGradeSheetTemplate = async (id: string) => {
    if (id === gradeSheetTemplate) return;
    const ok = await confirmAction({
      title: t("settings.confirmGradeSheetTitle", {
        defaultValue: "Use this Grade Sheet template?",
      }),
      text: t("settings.confirmTemplateText", {
        defaultValue:
          "This template will be used for every student in the school. Already downloaded PDFs are unchanged.",
      }),
      confirmText: t("common:continue", { defaultValue: "Use template" }),
    });
    if (ok) setGradeSheetTemplate(id);
  };

  const confirmReportCardTemplate = async (id: string) => {
    if (id === reportCardTemplate) return;
    const ok = await confirmAction({
      title: t("settings.confirmReportCardTitle", {
        defaultValue: "Use this Report Card template?",
      }),
      text: t("settings.confirmTemplateText", {
        defaultValue:
          "This template will be used for every student in the school. Already downloaded PDFs are unchanged.",
      }),
      confirmText: t("common:continue", { defaultValue: "Use template" }),
    });
    if (ok) setReportCardTemplate(id);
  };

  const setSlotUser = (slot: DocumentSignatorySlot, userId: string) => {
    const next = { ...documentSignatories };
    if (!userId) {
      delete next[slot];
    } else {
      next[slot] = { userId };
    }
    setDocumentSignatories(next);
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-8"
    >
      {!receiptTemplateOnly && (
      <div>
        <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
          {t("pages:settings.appearance")}
        </h2>
        <p className="text-sm text-slate-500 mt-1">{t("pages:settings.appearanceSubtitle")}</p>
      </div>
      )}

      {!receiptTemplateOnly && (
      <>
      <section className="space-y-4">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <Palette className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.schoolLogo")}
        </h3>
        <div className="flex flex-col sm:flex-row items-center gap-6 p-6 bg-slate-50 rounded-2xl border border-slate-100">
          <div className="w-28 h-28 bg-white rounded-2xl border border-dashed border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
            {logoPreview ? (
              <img
                src={logoPreview}
                alt={t("pages:settings.schoolLogo")}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <SchoolIcon className="w-10 h-10 text-slate-300" />
            )}
          </div>
          <div className="space-y-3 text-center sm:text-start">
            <div>
              <p className="font-extrabold tracking-tight text-slate-900">
                {t("pages:settings.uploadLogo")}
              </p>
              <p className="text-sm text-slate-500">{t("pages:settings.uploadLogoHint")}</p>
            </div>
            <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-700 cursor-pointer hover:bg-slate-50 transition-colors">
              <Upload className="w-4 h-4" />
              {t("common:chooseFile")}
              <input
                type="file"
                className="hidden"
                accept="image/*"
                onChange={handleLogoChange}
              />
            </label>
            {logoPreview && onRemoveLogo && (
              <button
                type="button"
                onClick={onRemoveLogo}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-rose-100 text-rose-600 text-sm font-bold hover:bg-rose-50"
              >
                {t("pages:settings.removeLogo")}
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <Palette className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.brandColor")}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 md:grid-cols-8 gap-3">
          {BRAND_COLORS.map((color) => (
            <button
              key={color.hex}
              type="button"
              onClick={() => setBrandColor(color.hex)}
              className={`p-3 rounded-2xl border-2 transition-colors flex flex-col items-center gap-2 ${
                brandColor === color.hex
                  ? "border-indigo-600 bg-indigo-50"
                  : "border-slate-100 bg-white hover:border-slate-200"
              }`}
            >
              <div
                className="w-full h-9 rounded-xl"
                style={{ backgroundColor: color.hex }}
              />
              <p className="text-xs font-bold text-slate-600">{color.nameKey}</p>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {t("pages:settings.customColor")}
          </label>
          <input
            type="color"
            value={brandColor}
            onChange={(e) => setBrandColor(e.target.value)}
            className="h-10 w-14 rounded-xl border border-slate-200 cursor-pointer bg-white"
          />
          <span className="text-sm font-mono text-slate-600">{brandColor}</span>
        </div>
      </section>
      </>
      )}

      <section className="space-y-4">
        {!receiptTemplateOnly && (
          <>
            <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-indigo-600" />
              {t("pages:settings.receiptTemplate")}
            </h3>
            <p className="text-sm text-slate-500">{t("pages:settings.receiptTemplateHint")}</p>
          </>
        )}
        <ReceiptTemplatesByTypePick
          values={receiptTemplates}
          typeKeys={receiptTypeKeys}
          onSelect={setReceiptTemplateForType}
          onPreview={(typeKey, id) => {
            setPreviewReceiptType(typeKey);
            setPreviewType("RECEIPT");
            setPreviewTemplate(id);
          }}
        />
      </section>

      {!receiptTemplateOnly && (
      <>
      <section className="space-y-4">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <FileText className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.gradeSheetTemplate")}
        </h3>
        <GradeSheetPick
          selected={gradeSheetTemplate}
          onSelect={(id) => void confirmGradeSheetTemplate(id)}
          onPreview={(id) => {
            setPreviewType("GRADE");
            setPreviewTemplate(id);
          }}
        />
        <GradeSheetAssessmentsPick
          settings={gradeSheetPeriodSettings}
          derived={derivedGradeSheetPeriodSettings}
          calendar={calendar}
          href={academicCalendarHref}
          auto={periodSettingsAuto}
          onAutoChange={setPeriodSettingsAuto}
          onChange={setGradeSheetPeriodSettings}
        />
        <GradeSheetSigneesCard
          documentSignatories={documentSignatories}
          setDocumentSignatories={setDocumentSignatories}
          staff={staff}
          canEditStaffSignatures={canEditStaffSignatures}
          onSaveStaffSignature={onSaveStaffSignature}
        />
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <FileText className="w-4 h-4 text-indigo-600" />
          Lesson plan format
        </h3>
        <p className="text-sm text-slate-500">
          Choose which lesson plan template your school uses. The current GNET format stays available.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {LESSON_PLAN_FORMAT_OPTIONS.map((opt) => {
            const selected = (lessonPlanTemplate || "GNET_DEFAULT") === opt.id;
            return (
              <div
                key={opt.id}
                className={`text-left rounded-xl border p-4 transition-colors ${
                  selected
                    ? "border-indigo-500 bg-indigo-50/60 ring-1 ring-indigo-200"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <button type="button" onClick={() => setLessonPlanTemplate(opt.id as any)} className="w-full text-left">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{opt.label}</p>
                      <p className="mt-1 text-xs text-slate-500 leading-relaxed">{opt.description}</p>
                    </div>
                    <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${selected ? "border-indigo-500 bg-indigo-500 text-white" : "border-slate-300 bg-white text-transparent"}`}>
                      <Check className="w-3 h-3" />
                    </span>
                  </div>
                </button>
                <div className="mt-3">
                  <button type="button" onClick={() => setPreviewFormat(opt.id)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 underline underline-offset-2">Preview template</button>
                </div>
              </div>
            );
          })}
        </div>
      
        

        {previewFormat && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-slate-900/40" onClick={() => setPreviewFormat(null)} />
            <div className="relative w-full max-w-2xl max-h-[85vh] overflow-auto rounded-2xl bg-white border border-slate-200 shadow-xl p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-lg font-semibold text-slate-900">{(LESSON_PLAN_PREVIEWS[previewFormat] || {title: previewFormat}).title}</p>
                  <p className="text-sm text-slate-500 mt-1">Template preview (sections and fields)</p>
                </div>
                <button type="button" onClick={() => setPreviewFormat(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm">Close</button>
              </div>
              <div className="mt-4 space-y-3">
                {(LESSON_PLAN_PREVIEWS[previewFormat]?.sections || []).map((sec, i) => (
                  <div key={i} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <p className="text-sm font-semibold text-slate-900">{sec.title}</p>
                    <ul className="mt-2 text-sm text-slate-600 list-disc pl-5 space-y-1">
                      {sec.items.map((it, j) => <li key={j}>{it}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}</section>

      <section className="space-y-4">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <Award className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.reportCardTemplate")}
        </h3>
        <p className="text-sm text-slate-500">
          {t("pages:settings.reportCardTemplateHint")}
        </p>
        <ReportCardPick
          groups={reportGroups}
          selected={reportCardTemplate}
          onSelect={(id) => void confirmReportCardTemplate(id)}
          patternType={calendarPatternType}
          onPreview={(id) => {
            setPreviewType("REPORT");
            setPreviewTemplate(id);
          }}
        />
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <ScrollText className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.transcriptTemplate")}
        </h3>
        <p className="text-sm text-slate-500">
          {t("pages:settings.transcriptTemplateHint")}
        </p>
        <TranscriptPick
          selected={transcriptTemplate}
          onSelect={setTranscriptTemplate}
          onPreview={(id) => {
            setPreviewType("TRANSCRIPT");
            setPreviewTemplate(id);
          }}
        />
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          <FileText className="w-4 h-4 text-indigo-600" />
          {t("pages:settings.documentSignaturesTitle")}
        </h3>
        <p className="text-sm text-slate-500">
          {t("pages:settings.documentSignaturesHint")}
        </p>
        <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 space-y-4">
          {DOCUMENT_SIGNATORY_SLOTS.filter(
            (slot) => !GRADE_SHEET_SIGNEE_SLOTS.includes(slot)
          ).map((slot) => {
            const selectedId = documentSignatories[slot]?.userId || "";
            const selected = staff.find((s) => s.id === selectedId);
            const previewUrl = getOfficialSignatureUrl(selected);
            return (
              <div
                key={slot}
                className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end"
              >
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-slate-500">
                    {DOCUMENT_SIGNATORY_SLOT_LABELS[slot]}
                  </span>
                  <select
                    value={selectedId}
                    onChange={(e) => setSlotUser(slot, e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
                  >
                    <option value="">
                      {t("pages:settings.documentSignaturesNone")}
                    </option>
                    {staff.map((s) => {
                      const hasSig = Boolean(getOfficialSignatureUrl(s));
                      return (
                        <option key={s.id} value={s.id}>
                          {s.name}
                          {s.role ? ` (${s.role})` : ""}
                          {hasSig
                            ? ""
                            : ` — ${t("pages:settings.documentSignaturesNoFile")}`}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <div className="h-14 w-36 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden">
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt=""
                      className="max-h-12 max-w-[8rem] object-contain"
                    />
                  ) : (
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      {t("pages:settings.documentSignaturesBlank")}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      </>
      )}
    </motion.div>
  );
}
