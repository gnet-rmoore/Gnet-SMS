/**
 * Single role/capability matrix for the exam lifecycle (A-32).
 *
 * VPA is a full academic reviewer alongside VPI across exam editing, paper
 * review, schedule overrides, admission management and gradesheet QR issuance.
 */
export const EXAM_SCHOOL_LEADERSHIP: string[] = ["SCHOOL_ADMIN", "PRINCIPAL", "VPI", "VPA"];

export const EXAM_ROLES: Record<
  | "examRead"
  | "examWrite"
  | "examAdmin"
  | "scheduleRead"
  | "scheduleWrite"
  | "admissionManage"
  | "venueManage"
  | "paperReview"
  | "pdfRead"
  | "pdfWrite"
  | "conflictOverride",
  string[]
> = {
  examRead: [...EXAM_SCHOOL_LEADERSHIP, "TEACHER", "STUDENT", "PARENT"],
  examWrite: [...EXAM_SCHOOL_LEADERSHIP, "TEACHER"],
  examAdmin: [...EXAM_SCHOOL_LEADERSHIP],
  scheduleRead: [...EXAM_SCHOOL_LEADERSHIP, "TEACHER"],
  scheduleWrite: [...EXAM_SCHOOL_LEADERSHIP],
  admissionManage: [...EXAM_SCHOOL_LEADERSHIP],
  venueManage: [...EXAM_SCHOOL_LEADERSHIP],
  paperReview: [...EXAM_SCHOOL_LEADERSHIP],
  pdfRead: [...EXAM_SCHOOL_LEADERSHIP, "TEACHER", "STUDENT", "PARENT", "REGISTRAR"],
  pdfWrite: [...EXAM_SCHOOL_LEADERSHIP, "TEACHER"],
  conflictOverride: [...EXAM_SCHOOL_LEADERSHIP, "SUPER_ADMIN"],
};
