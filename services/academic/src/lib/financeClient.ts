/** Finance-owned exam clearance client. Academic never computes invoice balances. */
const FINANCE_URL = process.env.FINANCE_URL || process.env.MONOLITH_URL || "http://localhost:3016";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

function internalHeaders() {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  return headers;
}

export type ExamInstallmentClearance = {
  checkedAt: string;
  policyVersion: string;
  schoolYearKey: string;
  academicPeriodId: string;
  students: Array<{
    studentId: string;
    eligible: boolean;
    outstanding: number;
    reasonCodes: string[];
  }>;
};

export type ExamDueDateClearance = {
  checkedAt: string;
  policyVersion: string;
  sittingStartAt: string;
  students: Array<{
    studentId: string;
    eligible: boolean;
    outstanding: number;
    reasonCodes: string[];
  }>;
};

export async function getExamDueDateClearance(
  schoolId: string,
  sittingStartAt: Date,
  studentIds: string[]
): Promise<ExamDueDateClearance> {
  const res = await fetch(
    `${FINANCE_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/exam-due-date-clearance`,
    {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify({ sittingStartAt: sittingStartAt.toISOString(), studentIds }),
    }
  );
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Finance exam clearance fetch failed: ${res.status} ${txt}`);
  }
  const payload: unknown = await res.json();
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { students?: unknown }).students)
  ) {
    throw new Error("Finance exam clearance response was invalid");
  }
  const result = payload as ExamDueDateClearance;
  const requested = new Set(studentIds);
  if (
    typeof result.checkedAt !== "string" ||
    !result.checkedAt ||
    result.policyVersion !== "required-fees-due-by-sitting-v1" ||
    result.sittingStartAt !== sittingStartAt.toISOString()
  ) {
    throw new Error("Finance exam clearance response was incomplete");
  }
  const returnedIds = new Set(result.students.map((student) => student.studentId));
  if (
    result.students.length !== requested.size ||
    returnedIds.size !== result.students.length ||
    result.students.some(
      (student) =>
        !requested.has(student.studentId) ||
        typeof student.eligible !== "boolean" ||
        !Number.isFinite(student.outstanding) ||
        student.outstanding < 0 ||
        !Array.isArray(student.reasonCodes) ||
        student.reasonCodes.some((code) => typeof code !== "string")
    )
  ) {
    throw new Error("Finance exam clearance response did not match the requested students");
  }
  return result;
}

export async function getExamInstallmentClearance(
  schoolId: string,
  academicPeriodId: string,
  studentIds: string[]
): Promise<ExamInstallmentClearance> {
  const res = await fetch(
    `${FINANCE_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/exam-installment-clearance`,
    {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify({ academicPeriodId, studentIds }),
    }
  );
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Finance exam clearance fetch failed: ${res.status} ${txt}`);
  }
  const payload: unknown = await res.json();
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { students?: unknown }).students)
  ) {
    throw new Error("Finance exam clearance response was invalid");
  }
  const result = payload as ExamInstallmentClearance;
  const requested = new Set(studentIds);
  if (
    typeof result.checkedAt !== "string" ||
    !result.checkedAt ||
    typeof result.policyVersion !== "string" ||
    !result.policyVersion ||
    result.academicPeriodId !== academicPeriodId ||
    !Array.isArray(result.students)
  ) {
    throw new Error("Finance exam clearance response was incomplete");
  }
  const returnedIds = new Set(result.students.map((student) => student.studentId));
  if (
    result.students.length !== requested.size ||
    returnedIds.size !== result.students.length ||
    result.students.some(
      (student) =>
        !requested.has(student.studentId) ||
        typeof student.eligible !== "boolean" ||
        !Number.isFinite(student.outstanding) ||
        student.outstanding < 0 ||
        !Array.isArray(student.reasonCodes) ||
        student.reasonCodes.some((code) => typeof code !== "string")
    )
  ) {
    throw new Error("Finance exam clearance response did not match the requested students");
  }
  return result;
}