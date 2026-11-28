import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { DropdownRule, WorkbookValidationSpec } from "./types";

const OPTIONS_SHEET = "Dropdown_Options";

const LATER_SHEET_TAGS = [
  "<hyperlinks",
  "<printOptions",
  "<pageMargins",
  "<pageSetup",
  "<headerFooter",
  "<rowBreaks",
  "<colBreaks",
  "<customProperties",
  "<cellWatches",
  "<ignoredErrors",
  "<smartTags",
  "<drawing",
  "<legacyDrawing",
  "<legacyDrawingHF",
  "<picture",
  "<oleObjects",
  "<controls",
  "<tableParts",
  "<webPublishItems",
  "<extLst",
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function columnName(index: number): string {
  let result = "";
  let value = index;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function columnNumber(column: string): number {
  let value = 0;
  for (const character of column) {
    value = value * 26 + (character.charCodeAt(0) - 64);
  }
  return value;
}

function normalizeRelationshipTarget(target: string): string {
  let normalized = target.replace(/\\/g, "/");
  let parts: string[];
  if (normalized.startsWith("/")) {
    normalized = normalized.slice(1);
    parts = [];
  } else if (normalized.startsWith("xl/")) {
    parts = [];
  } else {
    parts = ["xl"];
  }
  for (const part of normalized.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function getAttribute(tag: string, name: string): string {
  const match = tag.match(new RegExp(`${name}="([^"]*)"`));
  return match ? decodeXml(match[1]) : "";
}

function resolveSheetParts(
  workbookXml: string,
  relationshipsXml: string
): Map<string, string> {
  const relationshipTargets = new Map<string, string>();
  const relationshipPattern = /<Relationship\b[^>]*\/>/g;
  for (const tag of relationshipsXml.match(relationshipPattern) || []) {
    const id = getAttribute(tag, "Id");
    const target = getAttribute(tag, "Target");
    if (id && target) relationshipTargets.set(id, normalizeRelationshipTarget(target));
  }

  const sheets = new Map<string, string>();
  const sheetPattern = /<sheet\b[^>]*\/>/g;
  for (const tag of workbookXml.match(sheetPattern) || []) {
    const name = getAttribute(tag, "name");
    const relationshipId = getAttribute(tag, "r:id");
    const target = relationshipTargets.get(relationshipId);
    if (name && target) sheets.set(name, target);
  }
  return sheets;
}

function addDefinedNames(workbookXml: string, entries: string[]): string {
  if (!entries.length) return workbookXml;
  const existing = workbookXml.match(/<definedNames>([\s\S]*?)<\/definedNames>/);
  if (existing) {
    const combined = `${existing[1]}${entries.join("")}`;
    return workbookXml.replace(existing[0], `<definedNames>${combined}</definedNames>`);
  }
  const block = `<definedNames>${entries.join("")}</definedNames>`;
  const selfClosing = workbookXml.match(/<definedNames\s*\/>/);
  if (selfClosing) return workbookXml.replace(selfClosing[0], block);
  if (workbookXml.includes("</sheets>")) {
    return workbookXml.replace("</sheets>", `</sheets>${block}`);
  }
  const successor = workbookXml.search(/<(?:calcPr|extLst)\b/);
  if (successor >= 0) {
    return `${workbookXml.slice(0, successor)}${block}${workbookXml.slice(successor)}`;
  }
  return workbookXml.replace("</workbook>", `${block}</workbook>`);
}

function buildDefinedName(listName: string, columnIndex: number): string {
  const column = columnName(columnIndex);
  const range = `${OPTIONS_SHEET}!$${column}$2:INDEX(${OPTIONS_SHEET}!$${column}:$${column},MAX(2,COUNTA(${OPTIONS_SHEET}!$${column}:$${column})))`;
  return `<definedName name="${escapeXml(listName)}">${escapeXml(range)}</definedName>`;
}

function buildDataValidationsXml(
  rules: DropdownRule[],
  listNames: Set<string>
): string {
  const entries = rules.map((rule) => {
    if (!listNames.has(rule.listName)) {
      throw new Error(`Data validation list ${rule.listName} is missing`);
    }
    if (!/^[A-Z]{1,3}$/.test(rule.column) || columnNumber(rule.column) > 16384) {
      throw new Error(`Invalid data validation column ${rule.column}`);
    }
    if (
      !Number.isInteger(rule.startRow) ||
      !Number.isInteger(rule.endRow) ||
      rule.startRow < 1 ||
      rule.endRow > 1048576 ||
      rule.endRow < rule.startRow
    ) {
      throw new Error(`Invalid data validation range for ${rule.sheetName}!${rule.column}`);
    }
    const errorStyle = rule.errorStyle === "warning" ? "warning" : "stop";
    const prompt = errorStyle === "warning" ? "Check the example value." : "Use the drop-down arrow.";
    return [
      "<dataValidation",
      ' type="list"',
      ' allowBlank="1"',
      ' showDropDown="0"',
      ' showInputMessage="1"',
      ` promptTitle="${errorStyle === "warning" ? "Example value" : "Select a value"}"`,
      ` prompt="${prompt}"`,
      ' showErrorMessage="1"',
      ` errorStyle="${errorStyle}"`,
      ` errorTitle="${errorStyle === "warning" ? "Check value" : "Invalid value"}"`,
      ` error="${errorStyle === "warning" ? "This sample value may not exist for your school." : "Choose a value from the drop-down list."}"`,
      ` sqref="${rule.column}${rule.startRow}:${rule.column}${rule.endRow}">`,
      `<formula1>${escapeXml(rule.listName)}</formula1>`,
      "</dataValidation>",
    ].join("");
  });
  return `<dataValidations count="${entries.length}">${entries.join("")}</dataValidations>`;
}

function injectIntoSheetXml(sheetXml: string, validationsXml: string): string {
  const existing = sheetXml.match(/<dataValidations\b[^>]*>([\s\S]*?)<\/dataValidations>/);
  if (existing) {
    const existingCount = Number(getAttribute(existing[0], "count")) || 0;
    const addedCount = Number(getAttribute(validationsXml, "count")) || 0;
    const addedEntries = validationsXml
      .replace(/^<dataValidations\b[^>]*>/, "")
      .replace(/<\/dataValidations>$/, "");
    return sheetXml.replace(
      existing[0],
      `<dataValidations count="${existingCount + addedCount}">${existing[1]}${addedEntries}</dataValidations>`
    );
  }
  const selfClosing = sheetXml.match(/<dataValidations\b[^>]*\/>/);
  if (selfClosing) return sheetXml.replace(selfClosing[0], validationsXml);

  let insertAt = -1;
  for (const tag of LATER_SHEET_TAGS) {
    const index = sheetXml.indexOf(tag);
    if (index >= 0 && (insertAt < 0 || index < insertAt)) insertAt = index;
  }
  if (insertAt < 0) insertAt = sheetXml.lastIndexOf("</worksheet>");
  if (insertAt < 0) throw new Error("Invalid worksheet XML");
  return `${sheetXml.slice(0, insertAt)}${validationsXml}${sheetXml.slice(insertAt)}`;
}

export function injectExcelDataValidations(
  workbookBytes: Uint8Array,
  spec: WorkbookValidationSpec
): Uint8Array {
  const files = unzipSync(workbookBytes);
  const workbookPath = "xl/workbook.xml";
  const relationshipsPath = "xl/_rels/workbook.xml.rels";
  if (!files[workbookPath] || !files[relationshipsPath]) {
    throw new Error("Invalid XLSX package");
  }

  const workbookXml = strFromU8(files[workbookPath]);
  const relationshipsXml = strFromU8(files[relationshipsPath]);
  const sheetParts = resolveSheetParts(workbookXml, relationshipsXml);
  const allNames = spec.lists.map((list) => list.name);
  if (new Set(allNames).size !== allNames.length) {
    throw new Error("Duplicate data validation list name");
  }
  const populatedLists = spec.lists.filter((list) => list.values.length > 0);
  const listNames = new Set(populatedLists.map((list) => list.name));

  if (populatedLists.length !== spec.lists.length && spec.rules.length > 0) {
    const emptyRule = spec.rules.find((rule) => !listNames.has(rule.listName));
    if (emptyRule) {
      throw new Error(`Data validation list ${emptyRule.listName} has no values`);
    }
  }

  const definedNames = spec.lists
    .map((list, index) => ({ list, index }))
    .filter(({ list }) => list.values.length > 0)
    .map(({ list, index }) => buildDefinedName(list.name, index + 1));
  files[workbookPath] = strToU8(addDefinedNames(workbookXml, definedNames));

  const rulesBySheet = new Map<string, DropdownRule[]>();
  for (const rule of spec.rules) {
    const current = rulesBySheet.get(rule.sheetName) || [];
    current.push(rule);
    rulesBySheet.set(rule.sheetName, current);
  }

  for (const [sheetName, rules] of rulesBySheet) {
    const sheetPath = sheetParts.get(sheetName);
    if (!sheetPath || !files[sheetPath]) {
      throw new Error(`Worksheet ${sheetName} not found`);
    }
    const validationsXml = buildDataValidationsXml(rules, listNames);
    files[sheetPath] = strToU8(
      injectIntoSheetXml(strFromU8(files[sheetPath]), validationsXml)
    );
  }

  return zipSync(files);
}
