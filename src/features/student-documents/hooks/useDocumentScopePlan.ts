import React from "react";
import { useAuthStore } from "../../../store/authStore";
import {
  parseGradeSheetPeriodSettings,
  type GradeSheetPeriodSettings,
} from "../../gradesheets";
import { buildDocumentRenderContext } from "../../academics-shared/documentTemplates/renderContext";

/**
 * The Grade Sheet period setting actually used to print assessment columns.
 *
 * The shape-aware plan wins when the template family supports it; otherwise
 * the school's stored choice applies. Shared by generation and preview so the
 * two can never print different columns.
 */
export function gradeSheetPeriodSettingsFor(
  school: { gradeSheetPeriodSettings?: string | null } | null | undefined,
  documentContext: ReturnType<typeof buildDocumentRenderContext>
): GradeSheetPeriodSettings {
  return documentContext.familyEnabled
    ? documentContext.periodSettings
    : parseGradeSheetPeriodSettings(school?.gradeSheetPeriodSettings);
}

/**
 * Shape + assessment-column plan shared by document generation and preview.
 * Same resolver chain the Grade Sheet page uses, from the session school.
 */
export function useDocumentScopePlan(calendar: unknown) {
  const { school } = useAuthStore();
  const documentContext = React.useMemo(
    () =>
      buildDocumentRenderContext({
        calendar: calendar as any,
        templateKind: "GRADE_SHEET",
        templateId: school?.gradeSheetTemplate,
        gradebookConfig: school?.gradebookConfig,
        streamEnforcement: school?.streamEnforcement,
        streams: school?.streamEnforcement ? [null, "ARTS", "SCIENCE"] : [null],
        periodSettings: school?.gradeSheetPeriodSettings,
        schoolId: school?.id,
        yearId: (calendar as any)?.id,
      }),
    [calendar, school]
  );
  const periodSettings = React.useMemo(
    () => gradeSheetPeriodSettingsFor(school, documentContext),
    [school, documentContext]
  );
  return {
    documentContext,
    academicShape: documentContext.shape,
    gradeShapeEnabled: documentContext.familyEnabled,
    periodSettings,
  };
}
