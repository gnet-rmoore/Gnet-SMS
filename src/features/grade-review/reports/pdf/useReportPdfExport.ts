import { useCallback, useState } from "react";
import type { ResolvedReportScope } from "../reportTypes";

/**
 * Capture the hidden A4 report pages with the shared client-side PDF engine.
 * No server round-trip: once the report data is rendered, the file is produced
 * entirely in the browser and can be opened offline.
 */
export function useReportPdfExport() {
  const [exporting, setExporting] = useState(false);

  const exportPdf = useCallback(async (scope?: ResolvedReportScope) => {
    setExporting(true);
    try {
      // Two frames let Recharts finish its synchronous layout without animation.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      );
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      );
      await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
      if (document.fonts) await document.fonts.ready;
      // Recharts measures its container asynchronously. Wait until the number
      // of rendered chart surfaces is stable, but never block the export forever.
      let lastSurfaces = -1;
      let stableChecks = 0;
      for (let attempt = 0; attempt < 24; attempt++) {
        const pages = document.querySelectorAll(".report-print-page").length;
        const surfaces = document.querySelectorAll(
          ".report-print-page .recharts-surface"
        ).length;
        if (pages > 0 && surfaces > 0 && surfaces === lastSurfaces) {
          stableChecks++;
          if (stableChecks >= 2) break;
        } else {
          lastSurfaces = surfaces;
          stableChecks = 0;
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
      }

      const elements = Array.from(
        document.querySelectorAll<HTMLElement>(".report-print-page")
      );
      if (!elements.length) throw new Error("Report pages are not ready yet.");

      const stamp = new Date().toISOString().slice(0, 10);
      const mode = scope?.statusMode || "Official";
      // The PDF engine (html2canvas + jsPDF) is heavy: load it only when the
      // user actually exports instead of shipping it with the reports tab.
      const { downloadPdf } = await import("../../../../lib/pdf-download");
      await downloadPdf({
        filename: `GNET_GradeReview_${scope?.schoolYearKey || "report"}_${stamp}_${mode}.pdf`,
        source: {
          kind: "pages",
          elements,
          page: {
            format: "a4",
            marginMm: 0,
            pagination: "fit",
            captureStyles: [
              "* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }",
              ".report-print-page { box-shadow: none !important; }",
            ],
          },
        },
      });
    } finally {
      setExporting(false);
    }
  }, []);

  return { exporting, exportPdf };
}
