/** Resolve which student a document page may render for the current viewer. */
export function resolveDocumentStudentId(input: {
  role?: string | null;
  userId?: string | null;
  paramStudentId?: string | null;
  parentStudentId?: string | null;
  childIds: string[];
}): string {
  if (input.role === "PARENT") {
    if (input.paramStudentId && input.childIds.includes(input.paramStudentId)) {
      return input.paramStudentId;
    }
    return input.parentStudentId || "";
  }
  // A student can only ever open their own documents.
  if (input.role === "STUDENT") return input.userId || "";
  return input.paramStudentId || input.userId || "";
}
