/**
 * Column role resolution (Phase 3).
 *
 * Templates declare slots by ROLE (CA, EXAM, PERIOD_1, ...), never by short
 * code. Gradebook/assessment columns derive a role once here, and the resolver
 * maps slots to concrete columns with explicit warnings instead of guessing.
 */

export type ColumnRole =
  | "CA"
  | "EXAM"
  | "ACTIVITY"
  | "PERIOD_TOTAL"
  | "GROUP_TOTAL"
  | "YEAR_TOTAL";

export type RoleWarningCode =
  | "UNMAPPED_COLUMN"
  | "AMBIGUOUS_COLUMN"
  | "UNKNOWN_ROLE";

export type RoleWarning = {
  code: RoleWarningCode;
  message: string;
  candidates?: string[];
};

export type GradebookColumnLike = {
  id: string;
  role?: ColumnRole | null;
  componentType?: string | null;
  categoryName?: string | null;
  shortCode?: string | null;
  label?: string | null;
};

export type TemplateSlot = {
  key: string;
  role: ColumnRole;
  /** 1-based position for PERIOD_TOTAL / GROUP_TOTAL slots. */
  index?: number | null;
  required?: boolean;
};

export type ResolvedSlot = {
  slot: TemplateSlot;
  columnId: string | null;
  column: GradebookColumnLike | null;
  warnings: RoleWarning[];
};

/**
 * Derive a role from a column's metadata. `componentType` wins, then the
 * category name, then the short code - and only as normalized tokens, never
 * exact string equality.
 */
export function deriveGradebookColumnRole(
  column: GradebookColumnLike
): { role: ColumnRole | null; warning?: RoleWarning } {
  if (column.role) return { role: column.role };
  const raw = [column.componentType, column.categoryName, column.shortCode, column.label]
    .filter(Boolean)
    .join(" ")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
  const has = (pattern: RegExp) => pattern.test(raw);
  if (has(/\b(EXAM|EXAMS|FIN|FINAL)\b/)) return { role: "EXAM" };
  if (has(/\b(CA|CW|HW|QZ|QUIZ|QUIZZES|TEST|TESTS|ASSIGN|ASSIGNMENT|COURSEWORK|WORK|CLASSWORK|HOMEWORK)\b/)) {
    return { role: "CA" };
  }
  if (has(/\b(ATTEND|ATTENDANCE|CONDUCT|BEHAVIOUR|BEHAVIOR|PARTICIPATION)\b/)) {
    return { role: "ACTIVITY" };
  }
  return {
    role: null,
    warning: {
      code: "UNKNOWN_ROLE",
      message: `Could not classify column "${column.label || column.shortCode || column.id}".`,
    },
  };
}

/**
 * Map template slots to columns. A slot with exactly one candidate maps; a
 * slot with several equally valid candidates stays EMPTY and reports
 * AMBIGUOUS_COLUMN (never pick one silently); a slot with none reports
 * UNMAPPED_COLUMN when required.
 */
export function resolveTemplateColumns(
  slots: TemplateSlot[],
  columns: GradebookColumnLike[]
): ResolvedSlot[] {
  const used = new Set<string>();
  return slots.map((slot) => {
    const warnings: RoleWarning[] = [];
    const candidates = columns.filter((column) => {
      if (used.has(column.id)) return false;
      const derived = deriveGradebookColumnRole(column);
      if (derived.role !== slot.role) return false;
      return true;
    });

    if (candidates.length === 0) {
      if (slot.required) {
        warnings.push({
          code: "UNMAPPED_COLUMN",
          message: `No column matches "${slot.key}" (${slot.role}).`,
        });
      }
      return { slot, columnId: null, column: null, warnings };
    }
    if (candidates.length > 1) {
      warnings.push({
        code: "AMBIGUOUS_COLUMN",
        message: `${candidates.length} columns match "${slot.key}" (${slot.role}); leaving it empty.`,
        candidates: candidates.map((column) => column.id),
      });
      return { slot, columnId: null, column: null, warnings };
    }

    const chosen = candidates[0];
    used.add(chosen.id);
    return { slot, columnId: chosen.id, column: chosen, warnings };
  });
}
