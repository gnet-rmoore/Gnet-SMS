import { injectExcelDataValidations } from "./injectDataValidations";
import type { WorkbookValidationSpec } from "./types";

const OPTIONS_SHEET = "Dropdown_Options";

export type WorkbookSheetInput = {
  name: string;
  rows: unknown[][];
  cols?: unknown[];
};

export async function finalizeWorkbook(
  workbook: any,
  spec: WorkbookValidationSpec
): Promise<Uint8Array> {
  const XLSX = await import("xlsx");
  const existingIndex = workbook.SheetNames.indexOf(OPTIONS_SHEET);
  if (existingIndex >= 0) {
    workbook.SheetNames.splice(existingIndex, 1);
    delete workbook.Sheets[OPTIONS_SHEET];
  }

  const optionRows: unknown[][] = [spec.lists.map((list) => list.label)];
  const maxOptions = Math.max(0, ...spec.lists.map((list) => list.values.length));
  for (let rowIndex = 0; rowIndex < maxOptions; rowIndex += 1) {
    const row: unknown[] = [];
    let hasValue = false;
    spec.lists.forEach((list, columnIndex) => {
      if (rowIndex < list.values.length) {
        row[columnIndex] = list.values[rowIndex];
        hasValue = true;
      }
    });
    if (hasValue) optionRows.push(row);
  }
  workbook.Sheets[OPTIONS_SHEET] = XLSX.utils.aoa_to_sheet(optionRows);
  workbook.SheetNames.push(OPTIONS_SHEET);

  const output = XLSX.write(workbook, {
    bookType: "xlsx",
    type: "array",
    compression: true,
  }) as Uint8Array | ArrayBuffer;
  const bytes = output instanceof Uint8Array ? output : new Uint8Array(output as ArrayBuffer);
  return injectExcelDataValidations(bytes, spec);
}

export async function buildValidatedWorkbook(
  sheets: WorkbookSheetInput[],
  spec: WorkbookValidationSpec
): Promise<Uint8Array> {
  const XLSX = await import("xlsx");
  const workbook: any = { SheetNames: [], Sheets: {} };
  for (const sheet of sheets) {
    if (workbook.SheetNames.includes(sheet.name)) {
      throw new Error(`Duplicate worksheet ${sheet.name}`);
    }
    workbook.SheetNames.push(sheet.name);
    workbook.Sheets[sheet.name] = XLSX.utils.aoa_to_sheet(sheet.rows);
    if (sheet.cols) workbook.Sheets[sheet.name]["!cols"] = sheet.cols;
  }
  return finalizeWorkbook(workbook, spec);
}
