import { unzipSync } from "fflate";
import {
  gradeInputErrors,
  parseSimpleGradeTemplateContent,
  resolveClassGroupName,
  resolveSimpleGradeRows,
  type ParsedSimpleGradeTemplate,
  type SimpleGradeRow,
} from "./simpleSchoolGradeImport";
import type {
  GradeImportRequest,
  GradeImportRow,
  GradeImportTemplatePayload,
} from "./types";

export type GradeImportIssue = {
  code: string;
  message: string;
  severity: "error" | "warning";
  file?: string;
  row?: number;
};

export type VirtualGradeFile = { name: string; path: string; bytes: Uint8Array };

export const GRADE_BUNDLE_LIMITS = {
  maxEntries: 500,
  maxEntryBytes: 5 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
  maxFileRows: 10_000,
  maxGroupRows: 2000,
};

const TEMPLATE_EXTENSIONS = [".xlsx", ".xls", ".csv"];

function extension(name: string): string {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index).toLowerCase() : "";
}

function baseName(path: string): string {
  return path.split("/").pop() || path;
}

function normalize(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err || "Unknown error");
}

/** Expand a File[]-like input (templates + ZIPs) into virtual template files. */
export function expandGradeFiles(
  inputs: Array<{ name: string; path?: string; bytes: Uint8Array }>,
  limits = GRADE_BUNDLE_LIMITS
): { files: VirtualGradeFile[]; issues: GradeImportIssue[] } {
  const files: VirtualGradeFile[] = [];
  const issues: GradeImportIssue[] = [];

  for (const input of inputs) {
    const path = String(input.path || input.name).replace(/\\/g, "/");
    const base = baseName(path);
    const lowerPath = path.toLowerCase();
    if (
      lowerPath.includes("__macosx/") ||
      base.toLowerCase() === ".ds_store" ||
      base.toLowerCase() === "thumbs.db" ||
      base.startsWith("~$") ||
      base.startsWith(".")
    ) {
      issues.push({
        code: "IGNORED_FILE",
        severity: "warning",
        file: path,
        message: `Skipped ${path}.`,
      });
      continue;
    }
    if (!path.toLowerCase().endsWith(".zip")) {
      if (!TEMPLATE_EXTENSIONS.includes(extension(path))) {
        issues.push({
          code: "UNSUPPORTED_FILE_TYPE",
          severity: "error",
          file: path,
          message: `${path} is not a template (.xlsx, .xls, .csv).`,
        });
        continue;
      }
      if (!input.bytes.length) {
        issues.push({ code: "EMPTY_FILE", severity: "error", file: path, message: `${path} is empty.` });
        continue;
      }
      files.push({ name: baseName(path), path, bytes: input.bytes });
      continue;
    }

    const seen = new Set<string>();
    let entries = 0;
    let totalBytes = 0;
    try {
      const unpacked = unzipSync(input.bytes, {
        filter: (entry) => {
          const name = entry.name.replace(/\\/g, "/");
          if (name.endsWith("/")) return false;
          entries += 1;
          if (entries > limits.maxEntries) {
            issues.push({
              code: "ZIP_TOO_MANY_ENTRIES",
              severity: "error",
              file: path,
              message: `The ZIP has more than ${limits.maxEntries} entries.`,
            });
            return false;
          }
          if (entry.originalSize > limits.maxEntryBytes) {
            issues.push({
              code: "ZIP_ENTRY_TOO_LARGE",
              severity: "error",
              file: name,
              message: `${name} is larger than ${Math.round(limits.maxEntryBytes / 1024 / 1024)} MB.`,
            });
            return false;
          }
          totalBytes += entry.originalSize;
          if (totalBytes > limits.maxTotalBytes) {
            issues.push({
              code: "ZIP_TOO_LARGE",
              severity: "error",
              file: path,
              message: `The ZIP expands to more than ${Math.round(limits.maxTotalBytes / 1024 / 1024)} MB.`,
            });
            return false;
          }
          if (seen.has(name)) {
            issues.push({
              code: "DUPLICATE_ZIP_ENTRY",
              severity: "error",
              file: name,
              message: `The ZIP contains ${name} more than once.`,
            });
            return false;
          }
          seen.add(name);
          return true;
        },
      });

      for (const [entryName, bytes] of Object.entries(unpacked)) {
        const entryPath = entryName.replace(/\\/g, "/");
        const lower = entryPath.toLowerCase();
        const base = baseName(entryPath);
        if (
          lower.includes("__macosx/") ||
          base.toLowerCase() === ".ds_store" ||
          base.toLowerCase() === "thumbs.db" ||
          base.startsWith("~$") ||
          base.startsWith(".")
        ) {
          issues.push({
            code: "IGNORED_FILE",
            severity: "warning",
            file: entryPath,
            message: `Skipped ${entryPath}.`,
          });
          continue;
        }
        if (lower.endsWith(".zip")) {
          issues.push({
            code: "NESTED_ZIP",
            severity: "error",
            file: entryPath,
            message: "Nested ZIP files are not supported. Extract them first.",
          });
          continue;
        }
        if (!TEMPLATE_EXTENSIONS.includes(extension(entryPath))) {
          issues.push({
            code: "UNSUPPORTED_FILE_TYPE",
            severity: "warning",
            file: entryPath,
            message: `Skipped unsupported file ${entryPath}.`,
          });
          continue;
        }
        if (!bytes.length) {
          issues.push({ code: "EMPTY_FILE", severity: "error", file: entryPath, message: `${entryPath} is empty.` });
          continue;
        }
        files.push({ name: base, path: entryPath, bytes });
      }
    } catch (err) {
      issues.push({
        code: "ZIP_UNREADABLE",
        severity: "error",
        file: path,
        message: `Could not read ${path}: ${errorMessage(err)}`,
      });
    }
  }

  if (!files.length && !issues.some((issue) => issue.severity === "error")) {
    issues.push({
      code: "EMPTY_FOLDER",
      severity: "error",
      message: "No grade templates were found in this selection.",
    });
  }
  return { files, issues };
}

export async function parseGradeBundleFiles(files: VirtualGradeFile[]): Promise<{
  parsed: Array<{ file: VirtualGradeFile; template: ParsedSimpleGradeTemplate }>;
  issues: GradeImportIssue[];
}> {
  const parsed: Array<{ file: VirtualGradeFile; template: ParsedSimpleGradeTemplate }> = [];
  const issues: GradeImportIssue[] = [];
  for (const file of files) {
    try {
      const template = await parseSimpleGradeTemplateContent({
        name: file.path,
        bytes: file.bytes,
      });
      if (template.rows.length > GRADE_BUNDLE_LIMITS.maxFileRows) {
        issues.push({
          code: "ROW_LIMIT",
          severity: "error",
          file: file.path,
          message: `${file.path} has more than ${GRADE_BUNDLE_LIMITS.maxFileRows} rows.`,
        });
        continue;
      }
      parsed.push({ file, template });
    } catch (err) {
      issues.push({
        code: "WORKBOOK_UNREADABLE",
        severity: "error",
        file: file.path,
        message: `Could not read ${file.path}: ${errorMessage(err)}`,
      });
    }
  }
  return { parsed, issues };
}

export type GradeScopeSource = {
  room: { id: string; subjectId: string; subjectName?: string };
  payload: GradeImportTemplatePayload;
};

export type GradeScopeRef = {
  key: string;
  classGroup: string;
  classGroupDisplay: string;
  subject: string;
  subjectDisplay: string;
  assessment: string;
  assessmentDisplay: string;
  assessmentId: string;
  periodId: string;
  periodLabel: string;
  gradingClassroomId: string;
  subjectId: string;
  /** ARTS | SCIENCE when the school enforces streams. */
  stream?: string | null;
  /** Present when the caller already loaded the template; otherwise use loadPayload(). */
  payload?: GradeImportTemplatePayload;
};

/** One reference per subject/assessment, used to recognize uploaded templates. */
export function buildGradeScopeIndex(sources: GradeScopeSource[]): GradeScopeRef[] {
  const refs: GradeScopeRef[] = [];
  for (const source of sources) {
    const classGroupDisplay = resolveClassGroupName(
      source.payload.class.name,
      null,
      source.payload.subject.name
    );
    for (const assessment of source.payload.scope.assessments || []) {
      refs.push({
        key: [
          normalize(classGroupDisplay),
          normalize(source.payload.subject.name),
          normalize(assessment.label),
          assessment.id,
          assessment.periodId,
          String(source.payload.stream || "").toUpperCase(),
        ].join("|"),
        classGroup: normalize(classGroupDisplay),
        classGroupDisplay,
        subject: normalize(source.payload.subject.name),
        subjectDisplay: source.payload.subject.name,
        assessment: normalize(assessment.label),
        assessmentDisplay: assessment.label,
        assessmentId: assessment.id,
        periodId: assessment.periodId,
        periodLabel: assessment.periodLabel,
        gradingClassroomId: source.payload.gradingClassroom?.id || source.room.id,
        subjectId: source.payload.subject.id,
        stream: source.payload.stream || null,
        payload: source.payload,
      });
    }
  }
  return refs;
}

/**
 * Build the scope index from classroom metadata plus the school year's
 * assessment list. Templates are loaded lazily only for uploaded files.
 */
export function buildGradeScopeIndexFromRooms(
  rooms: Array<{
    id: string;
    subjectId: string;
    subjectName: string;
    classGroupName: string;
  }>,
  assessments: Array<{
    id: string;
    label: string;
    periodId: string;
    periodLabel: string;
  }>,
  streams: string[] = []
): GradeScopeRef[] {
  const refs: GradeScopeRef[] = [];
  // Include the stream-less ref: All-students templates have no Stream column,
  // and the API resolves a scoped subject's own stream when none is requested.
  const streamKeys: Array<string | null> = streams.length ? [null, ...streams] : [null];
  for (const room of rooms) {
    for (const assessment of assessments) {
      for (const stream of streamKeys) {
        refs.push({
          key: [
            normalize(room.classGroupName),
            normalize(room.subjectName),
            normalize(assessment.label),
            assessment.id,
            assessment.periodId,
            stream || "",
          ].join("|"),
          classGroup: normalize(room.classGroupName),
          classGroupDisplay: room.classGroupName,
          subject: normalize(room.subjectName),
          subjectDisplay: room.subjectName,
          assessment: normalize(assessment.label),
          assessmentDisplay: assessment.label,
          assessmentId: assessment.id,
          periodId: assessment.periodId,
          periodLabel: assessment.periodLabel,
          gradingClassroomId: room.id,
          subjectId: room.subjectId,
          stream,
        });
      }
    }
  }
  return refs;
}

function rowScope(row: SimpleGradeRow): {
  classGroup: string;
  subject: string;
  assessment: string;
  stream: string;
} {
  return {
    classGroup: normalize(row.classGroup),
    subject: normalize(row.subject),
    assessment: normalize(row.assessment),
    stream: normalize(row.stream),
  };
}

export function resolveParsedFileScope(
  parsed: ParsedSimpleGradeTemplate,
  index: GradeScopeRef[],
  options: { periodId?: string } = {}
): { ref?: GradeScopeRef; issues: GradeImportIssue[] } {
  const issues: GradeImportIssue[] = [];
  const scopes = new Map<
    string,
    { classGroup: string; subject: string; assessment: string; streams: Set<string> }
  >();
  for (const row of parsed.rows) {
    const scope = rowScope(row);
    const key = `${scope.classGroup}|${scope.subject}|${scope.assessment}`;
    const current = scopes.get(key) || {
      classGroup: scope.classGroup,
      subject: scope.subject,
      assessment: scope.assessment,
      streams: new Set<string>(),
    };
    if (scope.stream) current.streams.add(scope.stream);
    scopes.set(key, current);
  }
  if (!scopes.size) {
    return {
      issues: [
        {
          code: "EMPTY_TEMPLATE",
          severity: "warning",
          file: parsed.sourceFileName,
          message: `${parsed.sourceFileName} has no filled rows; skipped.`,
        },
      ],
    };
  }
  if (scopes.size > 1) {
    return {
      issues: [
        {
          code: "MIXED_SCOPE_IN_FILE",
          severity: "error",
          file: parsed.sourceFileName,
          message: `${parsed.sourceFileName} mixes more than one class/subject/assessment.`,
        },
      ],
    };
  }
  const wanted = [...scopes.values()][0];
  const wantedStreams = [...wanted.streams];
  let matches = index.filter(
    (ref) =>
      ref.classGroup === wanted.classGroup &&
      ref.subject === wanted.subject &&
      ref.assessment === wanted.assessment
  );
  if (options.periodId) matches = matches.filter((ref) => ref.periodId === options.periodId);
  if (!matches.length) {
    issues.push({
      code: "SCOPE_NOT_FOUND",
      severity: "error",
      file: parsed.sourceFileName,
      message: `${parsed.sourceFileName} does not match a class, subject and assessment in this school year.`,
    });
    return { issues };
  }
  if (wantedStreams.length === 1) {
    const streamMatches = matches.filter(
      (ref) => normalize(ref.stream || "") === wantedStreams[0]
    );
    if (!streamMatches.length) {
      issues.push({
        code: "STREAM_MISMATCH",
        severity: "error",
        file: parsed.sourceFileName,
        message: `${parsed.sourceFileName} declares stream ${wantedStreams[0]}, but no matching template exists for that stream.`,
      });
      return { issues };
    }
    matches = streamMatches;
  } else {
    // No stream, or a mix of streams in one file: an All-students subject
    // template contains every student. Collapse refs that only differ by
    // stream for the same room/subject/assessment.
    const byRoom = new Map<string, GradeScopeRef>();
    for (const ref of matches) {
      const key = [
        ref.gradingClassroomId,
        ref.subjectId,
        ref.assessmentId,
        ref.periodId,
      ].join("|");
      const current = byRoom.get(key);
      if (!current || (current.stream && !ref.stream)) byRoom.set(key, ref);
    }
    matches = [...byRoom.values()];
  }
  if (matches.length > 1) {
    issues.push({
      code: "SCOPE_AMBIGUOUS",
      severity: "error",
      file: parsed.sourceFileName,
      message: `${parsed.sourceFileName} matches ${matches.length} assessments. Select the term or assessment first.`,
    });
    return { issues };
  }
  return { ref: matches[0], issues };
}

export type GradeImportGroup = {
  key: string;
  label: string;
  ref: GradeScopeRef;
  payload: GradeImportTemplatePayload;
  rows: GradeImportRow[];
  request: GradeImportRequest;
  issues: GradeImportIssue[];
};

function entryKey(row: GradeImportRow): string {
  return [
    row.studentId,
    row.subjectId,
    row.gradingClassroomId,
    row.assessmentId,
    row.structureColumnId,
  ].join(":");
}

function scoreText(value: GradeImportRow["grade"]): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

/** Resolve every parsed file into import groups, merging duplicates and flagging conflicts. */
export function buildGradeImportGroups(
  parsedFiles: Array<{ file: VirtualGradeFile; template: ParsedSimpleGradeTemplate }>,
  index: GradeScopeRef[],
  options: {
    academicYearId: string;
    periodId?: string;
    maxGroupRows?: number;
  } = {
    academicYearId: "",
  }
): { groups: GradeImportGroup[]; issues: GradeImportIssue[] } {
  const issues: GradeImportIssue[] = [];
  const groups = new Map<string, GradeImportGroup>();
  const maxRows = options.maxGroupRows || GRADE_BUNDLE_LIMITS.maxGroupRows;

  for (const { file, template } of parsedFiles) {
    const scope = resolveParsedFileScope(template, index, { periodId: options.periodId });
    issues.push(...scope.issues);
    if (!scope.ref) {
      for (const message of template.parseErrors) {
        issues.push({ code: "PARSE_ERROR", severity: "error", file: file.path, message });
      }
      continue;
    }
    const ref = scope.ref;
    const payload = ref.payload;
    if (!payload) {
      issues.push({
        code: "SCOPE_UNAVAILABLE",
        severity: "error",
        file: file.path,
        message: `Could not load the Gradebook scope for ${ref.classGroupDisplay} · ${ref.subjectDisplay} · ${ref.assessmentDisplay}.`,
      });
      continue;
    }
    const resolved = resolveSimpleGradeRows(template, payload, ref.assessmentId);
    for (const message of resolved.errors) {
      const empty = message === "No importable grade rows were found";
      issues.push({
        code: empty ? "EMPTY_TEMPLATE" : "ROW_ERROR",
        severity: empty ? "warning" : "error",
        file: file.path,
        message,
      });
    }

    const groupKey = `${ref.gradingClassroomId}:${ref.subjectId}:${ref.assessmentId}:${ref.stream || ""}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        key: groupKey,
        label: `${ref.classGroupDisplay} · ${ref.subjectDisplay} · ${ref.assessmentDisplay}`,
        ref,
        payload,
        rows: [],
        request: {
          classId: payload.class.id,
          gradingClassroomId: ref.gradingClassroomId,
          subjectId: ref.subjectId,
          sourceFileName: file.path,
          ...(options.academicYearId ? { academicYearId: options.academicYearId } : {}),
          ...(ref.periodId ? { periodId: ref.periodId } : {}),
          ...(ref.stream ? { stream: ref.stream } : {}),
          rows: [],
        },
        issues: [],
      };
      groups.set(groupKey, group);
    }
    const rowByKey = new Map<string, GradeImportRow>();
    for (const existing of group.rows) rowByKey.set(entryKey(existing), existing);

    for (const row of resolved.rows) {
      const maxScore =
        payload.columns.find(
          (column) =>
            column.assessmentId === row.assessmentId &&
            column.structureColumnId === row.structureColumnId
        )?.maxScore ?? 0;
      const scoreErrors = gradeInputErrors(row.grade, maxScore);
      if (scoreErrors.length) {
        issues.push({
          code: "SCORE_INVALID",
          severity: "error",
          file: file.path,
          message: `Row ${row.__sourceRow ?? "?"}: ${scoreErrors.join(", ")}`,
        });
      }
      const key = entryKey(row);
      const existing = rowByKey.get(key);
      if (!existing) {
        group.rows.push(row);
        rowByKey.set(key, row);
        continue;
      }
      if (scoreText(existing.grade) === scoreText(row.grade)) {
        group.issues.push({
          code: "DUPLICATE_SAME_SCORE",
          severity: "warning",
          file: file.path,
          message: `Duplicate row for ${row.studentName || row.studentId} / ${row.columnLabel || row.columnCode}; kept one.`,
        });
      } else {
        group.issues.push({
          code: "CONFLICTING_SCORE",
          severity: "error",
          file: file.path,
          message: `${row.studentName || row.studentId} / ${row.columnLabel || row.columnCode} has different scores (${scoreText(existing.grade)} vs ${scoreText(row.grade)}).`,
        });
      }
    }
    if (group.rows.length > maxRows) {
      group.issues.push({
        code: "ROW_LIMIT",
        severity: "error",
        message: `${group.label} has more than ${maxRows} rows. Narrow the scope.`,
      });
    }
  }

  const list = [...groups.values()]
    .filter((group) => group.rows.length > 0)
    .map((group) => ({
      ...group,
      request: {
        classId: group.ref.gradingClassroomId,
        gradingClassroomId: group.ref.gradingClassroomId,
        subjectId: group.ref.subjectId,
        sourceFileName: group.request.sourceFileName,
        ...(options.academicYearId ? { academicYearId: options.academicYearId } : {}),
        ...(group.ref.periodId ? { periodId: group.ref.periodId } : {}),
        ...(group.ref.stream ? { stream: group.ref.stream } : {}),
        rows: group.rows,
      },
      issues: [...group.issues],
    }));
  for (const group of list) {
    issues.push(...group.issues.map((issue) => ({ ...issue, file: issue.file || group.label })));
  }
  return { groups: list, issues };
}
