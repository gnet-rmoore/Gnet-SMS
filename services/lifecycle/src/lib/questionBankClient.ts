/** Internal client for the Academic question bank (entrance question authoring). */
import { fetchWithTimeout } from "./fetchTimeout";

const ACADEMIC_URL = process.env.ACADEMIC_URL || "http://localhost:3015";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

function headers(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) h["x-internal-token"] = INTERNAL_TOKEN;
  return h;
}

export type QuestionBankChoice = {
  id?: string;
  label?: string;
  text?: string;
  isCorrect?: boolean;
};

export type QuestionBankItem = {
  id: string;
  type: string;
  prompt: string;
  points: number;
  correctAnswer: string | null;
  caseSensitive: boolean;
  subjectId?: string | null;
  gradeLevelId?: string | null;
  topic?: string | null;
  difficulty?: number | null;
  choices: QuestionBankChoice[];
};

function failure(res: Response, body: any, fallback: string) {
  const message = body?.error || fallback;
  throw Object.assign(new Error(message), {
    status: res.status,
    code: body?.code,
  });
}

export async function listQuestionBankItems(
  schoolId: string,
  params: { subjectId?: string; gradeLevelId?: string; search?: string; page?: number; pageSize?: number } = {}
): Promise<{ items: QuestionBankItem[]; total: number }> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const res = await fetchWithTimeout(
    `${ACADEMIC_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/question-bank?${search.toString()}`,
    { headers: headers() }
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) failure(res, body, "Failed to load question bank");
  return body as { items: QuestionBankItem[]; total: number };
}

export async function getQuestionBankItem(
  schoolId: string,
  itemId: string
): Promise<QuestionBankItem> {
  const res = await fetchWithTimeout(
    `${ACADEMIC_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/question-bank/${encodeURIComponent(itemId)}`,
    { headers: headers() }
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) failure(res, body, "Failed to load bank question");
  return (body as { item: QuestionBankItem }).item;
}

export async function createQuestionBankItems(
  schoolId: string,
  payload: {
    questions: Array<Record<string, unknown>>;
    subjectId?: string | null;
    gradeLevelId?: string | null;
    topic?: string | null;
    difficulty?: number | null;
    visibility?: "PRIVATE" | "SHARED";
  }
): Promise<QuestionBankItem[]> {
  const res = await fetchWithTimeout(
    `${ACADEMIC_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/question-bank`,
    { method: "POST", headers: headers(), body: JSON.stringify(payload) }
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) failure(res, body, "Failed to save questions to the bank");
  const items = (body as any)?.items;
  return Array.isArray(items) ? items : [];
}
