import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../store/authStore";
import { PageShell, PageHeader } from "../../components/ui";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import { hasPlanAccess } from "../../lib/entitlements";
import { academicCalendarApi } from "../academics-shared/calendar/api";
import { periodsOf } from "../academics-shared/calendar/selectors";
import {
  PromotionStatementReport,
  type ReportPeriod,
} from "./components/PromotionStatementReport";
import { parsePreviewSelection, previewParams } from "./lib/previewSelection";

// The document generator pulls in QR codes and every PDF template - load it
// only when its tab is opened.
const DocumentCenter = React.lazy(() =>
  import("../student-documents/DocumentCenter").then((m) => ({
    default: m.DocumentCenter,
  }))
);
// Same templates, rendered on screen only - keep it out of the main bundle.
const DocumentPreview = React.lazy(() =>
  import("../student-documents/components/DocumentPreview").then((m) => ({
    default: m.DocumentPreview,
  }))
);

type View = "statement" | "gradesheet" | "report-card" | "preview";

/** Roles allowed to preview documents without generating a PDF. */
const DOCUMENT_PREVIEW_ROLES = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI"];

export function PromotionStatementPage() {
  const { t } = useTranslation("pages");
  const { school, entitlements, user } = useAuthStore();
  const schoolId = school?.id || "";
  const slug = school?.slug || "";
  const [params, setParams] = useSearchParams();
  const { toast } = usePageToast();
  const [periods, setPeriods] = React.useState<ReportPeriod[]>([]);

  const view = ((): View => {
    const raw = params.get("view");
    return raw === "gradesheet" || raw === "report-card" || raw === "preview"
      ? raw
      : "statement";
  })();

  const setView = (next: View) => {
    const p = new URLSearchParams(params);
    if (next === "statement") p.delete("view");
    else p.set("view", next);
    setParams(p, { replace: true });
  };

  const canPreview = DOCUMENT_PREVIEW_ROLES.includes(user?.role || "");
  const views: Array<{ id: View; label: string }> = [
    {
      id: "statement",
      label: t("promotionStatement.tabs.statement", {
        defaultValue: "Promotion statement",
      }),
    },
    ...(hasPlanAccess(entitlements, "report_cards")
      ? ([
          {
            id: "gradesheet",
            label: t("promotionStatement.tabs.gradesheet", {
              defaultValue: "Grade sheets",
            }),
          },
          {
            id: "report-card",
            label: t("promotionStatement.tabs.reportCard", {
              defaultValue: "Report cards",
            }),
          },
          ...(canPreview
            ? [
                {
                  id: "preview" as View,
                  label: t("promotionStatement.tabs.preview", {
                    defaultValue: "Preview",
                  }),
                },
              ]
            : []),
        ] as Array<{ id: View; label: string }>)
      : []),
  ];
  // A deep link to a documents tab must not bypass the plan entitlement.
  const effectiveView: View = views.some((item) => item.id === view) ? view : "statement";

  React.useEffect(() => {
    if (!schoolId) return;
    let cancelled = false;
    academicCalendarApi
      .fetchCalendar(schoolId)
      .then((res) => {
        if (cancelled) return;
        setPeriods(
          periodsOf(res)
            .filter((p) => p.id)
            .map((p) => ({
              id: p.id as string,
              label: p.label || p.shortCode || "Period",
              shortCode: p.shortCode || p.label || "P",
            }))
        );
      })
      .catch(() => setPeriods([]));
    return () => {
      cancelled = true;
    };
  }, [schoolId]);

  return (
    <PageShell width="wide">
      <PageToast toast={toast} />
      <PageHeader
        title={t("promotionStatement.title")}
        subtitle={t("promotionStatement.subtitle")}
        actions={
          <div className="print:hidden">
            <Link
              to={`/${slug}/year-transition`}
              className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
            >
              {t("promotionStatement.backToTransition")}
            </Link>
          </div>
        }
      />
      <div className="flex flex-wrap gap-2 rounded-2xl bg-slate-100 p-1.5 print:hidden">
        {views.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={effectiveView === item.id}
            onClick={() => setView(item.id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-colors ${
              effectiveView === item.id ? "bg-white text-indigo-700 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.08)] ring-1 ring-indigo-100"
                : "text-slate-500 hover:bg-white/70 hover:text-slate-700"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {effectiveView === "statement" ? (
        <PromotionStatementReport
          schoolId={schoolId}
          schoolName={school?.name}
          initialYearKey={params.get("schoolYearKey") || undefined}
          initialRunId={params.get("runId") || undefined}
          periods={periods}
          onNavigate={(next) => {
            const p = new URLSearchParams();
            p.set("schoolYearKey", next.schoolYearKey);
            if (next.scope === "TERM" && next.periodId) p.set("periodId", next.periodId);
            setParams(p, { replace: true });
          }}
        />
      ) : effectiveView === "preview" ? (
        <React.Suspense
          fallback={<div className="h-48 animate-pulse rounded-[32px] bg-slate-100" />}
        >
          <DocumentPreview
            selection={parsePreviewSelection(params)}
            onSelectionChange={(patch) =>
              setParams(previewParams(params, patch), { replace: true })
            }
          />
        </React.Suspense>
      ) : (
        <React.Suspense
          fallback={<div className="h-48 animate-pulse rounded-[32px] bg-slate-100" />}
        >
          <DocumentCenter
            embedded
            lockedKind={effectiveView === "gradesheet" ? "GRADE_SHEET" : "REPORT_CARD"}
          />
        </React.Suspense>
      )}
    </PageShell>
  );
}

export default PromotionStatementPage;
