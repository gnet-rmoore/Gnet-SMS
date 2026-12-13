import html2canvas from "html2canvas-pro";
import { jsPDF } from "jspdf";
import type {
  PdfDocumentSource,
  PdfDownloadOptions,
  PdfPageOptions,
  PdfJsOptions,
} from "./types";

const DEFAULT_MAX_CANVAS_PIXELS = 60_000_000;
const DEFAULT_MAX_PDF_BYTES = 100 * 1024 * 1024;
const DEFAULT_SCALE = 3;

/**
 * Page selectors often combine several classes (`#report-card > div,
 * .intl-a4-page`), which can match a wrapper and a page inside it. Keep the
 * innermost visible, connected elements so a page is never captured twice.
 */
export function normalizePdfPageElements(
  elements: readonly HTMLElement[]
): HTMLElement[] {
  const list = [...new Set(elements)].filter(
    (element): element is HTMLElement => Boolean(element)
  );
  // Keep disconnected nodes so renderPages can raise its specific
  // "no longer available" error instead of a generic empty-document error.
  const disconnected = list.filter((element) => element.isConnected === false);
  const usable = list.filter(
    (element) =>
      element.isConnected !== false &&
      element.offsetWidth > 0 &&
      element.offsetHeight > 0
  );
  const innermost = usable.filter(
    (element) => !usable.some((other) => other !== element && element.contains(other))
  );
  return [...disconnected, ...innermost];
}

export class PdfDownloadError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PdfDownloadError";
  }
}

export function normalizePdfFilename(filename: string): string {
  const safe = String(filename || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .trim()
    .replace(/[. ]+$/g, "");
  const base = safe.replace(/\.pdf$/i, "").trim();
  if (!base) throw new PdfDownloadError("A PDF filename is required");
  return `${base}.pdf`;
}

async function assertPdfBlob(blob: Blob): Promise<void> {
  if (!(blob instanceof Blob) || blob.size < 8) {
    throw new PdfDownloadError("The PDF output is empty or invalid");
  }
  if (blob.size > DEFAULT_MAX_PDF_BYTES) {
    throw new PdfDownloadError("The PDF exceeds the maximum download size");
  }
  const signature = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  if (
    signature[0] !== 0x25 ||
    signature[1] !== 0x50 ||
    signature[2] !== 0x44 ||
    signature[3] !== 0x46 ||
    signature[4] !== 0x2d
  ) {
    throw new PdfDownloadError("The downloaded file is not a valid PDF");
  }
}

function assertPageOptions(page: PdfPageOptions): void {
  const margin = page.marginMm ?? 0;
  const scale = page.scale ?? DEFAULT_SCALE;
  const maxCanvasPixels = page.maxCanvasPixels ?? DEFAULT_MAX_CANVAS_PIXELS;
  if (!Number.isFinite(margin) || margin < 0 || margin >= 100) {
    throw new PdfDownloadError("Invalid PDF page margin");
  }
  if (!Number.isFinite(scale) || scale < 1 || scale > 4) {
    throw new PdfDownloadError("PDF capture scale must be between 1 and 4");
  }
  if (!Number.isSafeInteger(maxCanvasPixels) || maxCanvasPixels < 1) {
    throw new PdfDownloadError("Invalid PDF canvas limit");
  }
}

async function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map(async (image) => {
      if (!image.complete) {
        await new Promise<void>((resolve, reject) => {
          image.addEventListener("load", () => resolve(), { once: true });
          image.addEventListener(
            "error",
            () => reject(new PdfDownloadError("A required document image failed to load")),
            { once: true }
          );
        });
      } else if (image.naturalWidth === 0) {
        throw new PdfDownloadError("A required document image failed to load");
      }
      if (typeof image.decode === "function") {
        try {
          await image.decode();
        } catch (error) {
          throw new PdfDownloadError("A required document image could not be decoded", {
            cause: error,
          });
        }
      }
    })
  );
}

async function waitForAssets(root: HTMLElement): Promise<void> {
  const fontSet = root.ownerDocument.fonts;
  if (fontSet) await fontSet.ready;
  await waitForImages(root);
}

function pageSize(page: PdfPageOptions): PdfJsOptions {
  return {
    format: page.format || "a4",
    orientation: page.orientation || "portrait",
  };
}

type PdfPagesState = { pdf?: jsPDF; outputPageCount: number };

async function appendPages(
  state: PdfPagesState,
  elements: readonly HTMLElement[],
  page: PdfPageOptions = {}
): Promise<void> {
  const pages = normalizePdfPageElements(elements);
  if (!pages.length) throw new PdfDownloadError("No document pages were provided");
  assertPageOptions(page);
  const maxCanvasPixels = page.maxCanvasPixels ?? DEFAULT_MAX_CANVAS_PIXELS;
  const scale = page.scale ?? DEFAULT_SCALE;
  let pdf = state.pdf;
  let outputPageCount = state.outputPageCount;

  try {
  for (const [index, element] of pages.entries()) {
    if (!element.isConnected) {
      throw new PdfDownloadError("The document page is no longer available");
    }
    await waitForAssets(element);
    const bounds = element.getBoundingClientRect();
    const width = Math.ceil(element.offsetWidth || bounds.width);
    const height = Math.ceil(element.offsetHeight || bounds.height);
    if (!width || !height) {
      throw new PdfDownloadError("The document page has no rendered dimensions");
    }
    if (width * height * scale * scale > maxCanvasPixels) {
      throw new PdfDownloadError("The document page exceeds the capture size limit");
    }

    let canvas: HTMLCanvasElement | undefined;
    try {
      canvas = await html2canvas(element, {
        backgroundColor: "#ffffff",
        logging: false,
        scale,
        useCORS: true,
        allowTaint: false,
        imageTimeout: 15000,
        width,
        height,
        windowWidth: Math.max(width, element.ownerDocument.documentElement.clientWidth),
        windowHeight: Math.max(height, element.ownerDocument.documentElement.clientHeight),
        scrollX: 0,
        scrollY: 0,
        onclone: page.captureStyles?.length
          ? (clonedDocument) => {
              const style = clonedDocument.createElement("style");
              style.textContent = page.captureStyles?.join("\n") || "";
              clonedDocument.head.appendChild(style);
            }
          : undefined,
      });
      if (!canvas.width || !canvas.height) {
        throw new PdfDownloadError("The document page rendered empty");
      }
      if (!pdf) {
        pdf = new jsPDF({
          ...pageSize(page),
          unit: "mm",
          compress: true,
        });
      }

      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = page.marginMm ?? 0;
      const availableWidth = pageWidth - margin * 2;
      const availableHeight = pageHeight - margin * 2;
      if (availableWidth <= 0 || availableHeight <= 0) {
        throw new PdfDownloadError("The PDF margins leave no printable page area");
      }
      if (canvas.width * canvas.height > maxCanvasPixels) {
        throw new PdfDownloadError("The rendered document exceeds the capture size limit");
      }
      if (page.pagination !== "split") {
        if (outputPageCount > 0) {
          pdf.addPage(page.format || "a4", page.orientation || "portrait");
        }
        const fit = Math.min(availableWidth / canvas.width, availableHeight / canvas.height);
        const imageWidth = canvas.width * fit;
        const imageHeight = canvas.height * fit;
        const x = (pageWidth - imageWidth) / 2;
        const y = (pageHeight - imageHeight) / 2;
        pdf.addImage(canvas, "PNG", x, y, imageWidth, imageHeight);
        outputPageCount += 1;
      } else {
        const pixelRatio = canvas.width / width;
        const maxSliceHeight = Math.max(1, Math.floor(availableHeight / (availableWidth / canvas.width)));
        const breakPoints: number[] = [];
        if (page.pageBreakSelector) {
          let breakElements: Element[];
          try {
            breakElements = Array.from(element.querySelectorAll(page.pageBreakSelector));
          } catch (error) {
            throw new PdfDownloadError("Invalid PDF page-break selector", { cause: error });
          }
          const rootTop = element.getBoundingClientRect().top;
          breakPoints.push(
            ...breakElements
              .map((breakElement) =>
                Math.round(
                  (breakElement.getBoundingClientRect().top - rootTop) * pixelRatio
                )
              )
              .filter((point) => point > 0 && point < canvas.height)
              .sort((a, b) => a - b)
          );
        }

        let sliceTop = 0;
        while (sliceTop < canvas.height) {
          let sliceBottom = Math.min(sliceTop + maxSliceHeight, canvas.height);
          const preferredBreakMin = sliceTop + Math.floor(maxSliceHeight * 0.65);
          const preferredBreakMax = Math.min(
            sliceTop + maxSliceHeight,
            canvas.height
          );
          const preferredBreak = breakPoints
            .filter((point) => point >= preferredBreakMin && point <= preferredBreakMax)
            .sort(
              (a, b) =>
                Math.abs(a - sliceTop - maxSliceHeight) -
                Math.abs(b - sliceTop - maxSliceHeight)
            )[0];
          if (preferredBreak && preferredBreak > sliceTop) {
            sliceBottom = preferredBreak;
          }

          const sliceHeight = sliceBottom - sliceTop;
          if (sliceHeight <= 0) {
            throw new PdfDownloadError("The document could not be split into PDF pages");
          }
          const sliceCanvas = element.ownerDocument.createElement("canvas");
          sliceCanvas.width = canvas.width;
          sliceCanvas.height = sliceHeight;
          try {
            const context = sliceCanvas.getContext("2d");
            if (!context) {
              throw new PdfDownloadError("The PDF page canvas could not be created");
            }
            context.imageSmoothingEnabled = true;
            context.imageSmoothingQuality = "high";
            context.drawImage(
              canvas,
              0,
              sliceTop,
              canvas.width,
              sliceHeight,
              0,
              0,
              canvas.width,
              sliceHeight
            );
            if (outputPageCount > 0) {
              pdf.addPage(page.format || "a4", page.orientation || "portrait");
            }
            const fit = Math.min(
              availableWidth / sliceCanvas.width,
              availableHeight / sliceCanvas.height
            );
            const imageWidth = sliceCanvas.width * fit;
            const imageHeight = sliceCanvas.height * fit;
            pdf.addImage(
              sliceCanvas,
              "PNG",
              (pageWidth - imageWidth) / 2,
              (pageHeight - imageHeight) / 2,
              imageWidth,
              imageHeight
            );
            outputPageCount += 1;
          } finally {
            sliceCanvas.width = 0;
            sliceCanvas.height = 0;
          }
          sliceTop = sliceBottom;
        }
      }
    } catch (error) {
      if (error instanceof PdfDownloadError) throw error;
      throw new PdfDownloadError(`Failed to render document page ${index + 1}`, {
        cause: error,
      });
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  } finally {
    state.pdf = pdf;
    state.outputPageCount = outputPageCount;
  }
}

async function renderPages(
  elements: readonly HTMLElement[],
  page: PdfPageOptions = {}
): Promise<Blob> {
  const state: PdfPagesState = { outputPageCount: 0 };
  await appendPages(state, elements, page);
  if (!state.pdf || state.pdf.getNumberOfPages() !== state.outputPageCount) {
    throw new PdfDownloadError("The PDF did not contain all requested pages");
  }
  return state.pdf.output("blob");
}

export type PdfPageAccumulator = {
  add(elements: readonly HTMLElement[]): Promise<void>;
  finish(): Blob;
  pageCount(): number;
};

/**
 * Incremental version of renderPages: add pages one student at a time so the
 * DOM stays small while a single PDF grows across a whole class or term.
 */
export function createPdfPageAccumulator(
  page: PdfPageOptions = {}
): PdfPageAccumulator {
  const state: PdfPagesState = { outputPageCount: 0 };
  return {
    async add(elements) {
      await appendPages(state, elements, page);
    },
    finish() {
      if (!state.pdf || state.pdf.getNumberOfPages() !== state.outputPageCount) {
        throw new PdfDownloadError("The PDF did not contain all requested pages");
      }
      return state.pdf.output("blob");
    },
    pageCount: () => state.outputPageCount,
  };
}

async function resolveSource(source: PdfDocumentSource): Promise<Blob> {
  if (source.kind === "blob") return source.blob;
  if (source.kind === "pages") return renderPages(source.elements, source.page);

  let url: URL;
  try {
    url = new URL(
      source.url,
      typeof window !== "undefined" ? window.location?.href : undefined
    );
  } catch (error) {
    throw new PdfDownloadError("The PDF download URL is invalid", { cause: error });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new PdfDownloadError("The PDF download URL must use HTTP or HTTPS");
  }
  const response = await fetch(url, { credentials: "omit" });
  if (!response.ok) {
    throw new PdfDownloadError(`The PDF download failed with status ${response.status}`);
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > DEFAULT_MAX_PDF_BYTES) {
    throw new PdfDownloadError("The PDF exceeds the maximum download size");
  }
  if (!response.body) return response.blob();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > DEFAULT_MAX_PDF_BYTES) {
      await reader.cancel();
      throw new PdfDownloadError("The PDF exceeds the maximum download size");
    }
    chunks.push(value);
  }
  return new Blob(chunks, {
    type: response.headers.get("content-type") || "application/pdf",
  });
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  let anchor: HTMLAnchorElement | undefined;
  try {
    anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw new PdfDownloadError("The PDF download could not be started", { cause: error });
  } finally {
    anchor?.remove();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function createPdfBlob(source: PdfDocumentSource): Promise<Blob> {
  return resolveSource(source);
}

export function downloadBlob(blob: Blob, filename: string): void {
  saveBlob(blob, normalizePdfFilename(filename));
}

export async function downloadPdf(options: PdfDownloadOptions): Promise<void> {
  const filename = normalizePdfFilename(options.filename);
  const blob = await createPdfBlob(options.source);
  await assertPdfBlob(blob);
  downloadBlob(blob, filename);
}

export type {
  PdfDocumentSource,
  PdfDownloadOptions,
  PdfPageFormat,
  PdfPageOptions,
  PdfPageOrientation,
} from "./types";
