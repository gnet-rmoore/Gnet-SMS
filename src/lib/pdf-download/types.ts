import type { jsPDFOptions } from "jspdf";

export type PdfPageFormat = "a4" | "letter" | "legal" | number[];
export type PdfPageOrientation = "portrait" | "landscape";

export type PdfPageOptions = {
  format?: PdfPageFormat;
  orientation?: PdfPageOrientation;
  pagination?: "fit" | "split";
  pageBreakSelector?: string;
  marginMm?: number;
  scale?: number;
  maxCanvasPixels?: number;
  captureStyles?: readonly string[];
};

export type PdfDocumentSource =
  | {
      kind: "pages";
      elements: readonly HTMLElement[];
      page?: PdfPageOptions;
    }
  | {
      kind: "blob";
      blob: Blob;
    }
  | {
      kind: "url";
      url: string;
    };

export type PdfDownloadOptions = {
  filename: string;
  source: PdfDocumentSource;
};

export type PdfJsOptions = Pick<jsPDFOptions, "format" | "orientation">;
