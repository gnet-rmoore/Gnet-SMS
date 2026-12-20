import React from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Check, Plus, Trash2, X } from "lucide-react";
import { Button } from "../../../components/ui";
import { useAuthStore } from "../../../store/authStore";
import { registrarApi } from "../api";

type Subject = { id: string; name: string; code?: string | null; isActive?: boolean };
type Question = {
  id: string;
  source: string;
  reviewStatus: string;
  sortOrder: number;
  snapshotJson: { prompt?: string; type?: string; points?: number };
};
type BankItem = { id: string; prompt: string; type: string };

type Props = {
  onMessage?: (msg: string, kind?: "success" | "error") => void;
};

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm";

/**
 * Entrance exam authoring: subjects, questions (manual / bank / teacher submissions),
 * and save-to-bank. Papers are issued per applicant from the entrance review stage.
 */
export function EntranceExamSettingsCard({ onMessage }: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const schoolId = useAuthStore((s) => s.school?.id);
  const [subjects, setSubjects] = React.useState<Subject[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = React.useState("");
  const [questions, setQuestions] = React.useState<Question[]>([]);
  const [bankItems, setBankItems] = React.useState<BankItem[]>([]);
  const [bankSelection, setBankSelection] = React.useState<string[]>([]);
  const [bankQuery, setBankQuery] = React.useState("");
  const [newSubjectName, setNewSubjectName] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const [qType, setQType] = React.useState<"MCQ" | "TRUE_FALSE" | "SHORT" | "ESSAY">("MCQ");
  const [prompt, setPrompt] = React.useState("");
  const [points, setPoints] = React.useState("1");
  const [choicesText, setChoicesText] = React.useState("");
  const [correctAnswer, setCorrectAnswer] = React.useState("");
  const [saveToBank, setSaveToBank] = React.useState(false);

  const loadSubjects = React.useCallback(async () => {
    if (!schoolId) return;
    try {
      const data: any = await registrarApi.listEntranceSubjects(schoolId);
      const items = Array.isArray(data?.items) ? data.items : [];
      setSubjects(items);
      setSelectedSubjectId((prev) => (prev && items.some((s: Subject) => s.id === prev) ? prev : items[0]?.id || ""));
    } catch {
      setSubjects([]);
    }
  }, [schoolId]);

  const loadQuestions = React.useCallback(async () => {
    if (!schoolId || !selectedSubjectId) {
      setQuestions([]);
      return;
    }
    try {
      const data: any = await registrarApi.listEntranceQuestions(schoolId, selectedSubjectId);
      setQuestions(Array.isArray(data?.items) ? data.items : []);
    } catch {
      setQuestions([]);
    }
  }, [schoolId, selectedSubjectId]);

  const loadBank = React.useCallback(async () => {
    if (!schoolId) return;
    try {
      const data: any = await registrarApi.listEntranceQuestionBank(schoolId, {
        search: bankQuery,
        pageSize: "50",
      });
      setBankItems(Array.isArray(data?.items) ? data.items : []);
    } catch {
      setBankItems([]);
    }
  }, [schoolId, bankQuery]);

  React.useEffect(() => {
    void loadSubjects();
  }, [loadSubjects]);
  React.useEffect(() => {
    void loadQuestions();
  }, [loadQuestions]);
  React.useEffect(() => {
    const timer = setTimeout(() => {
      void loadBank();
    }, 300);
    return () => clearTimeout(timer);
  }, [loadBank]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      onMessage?.(t("admissions.onlineRegistration.toast.saved", { defaultValue: "Saved" }));
    } catch (err: any) {
      onMessage?.(err?.message || "Action failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const addSubject = () =>
    run(async () => {
      if (!schoolId || !newSubjectName.trim()) return;
      const created: any = await registrarApi.createEntranceSubject(schoolId, {
        name: newSubjectName.trim(),
      });
      setNewSubjectName("");
      await loadSubjects();
      if (created?.id) setSelectedSubjectId(String(created.id));
    });

  const addQuestion = () =>
    run(async () => {
      if (!schoolId || !selectedSubjectId || !prompt.trim()) return;
      const payload: Record<string, unknown> = {
        type: qType,
        prompt: prompt.trim(),
        points: Number(points) || 1,
        saveToBank,
      };
      if (qType === "MCQ") {
        payload.choices = choicesText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
      }
      payload.correctAnswer = qType === "ESSAY" ? null : correctAnswer.trim();
      await registrarApi.createEntranceQuestion(schoolId, selectedSubjectId, payload);
      setPrompt("");
      setChoicesText("");
      setCorrectAnswer("");
      setPoints("1");
      setSaveToBank(false);
      await loadQuestions();
    });

  const review = (questionId: string, approved: boolean) =>
    run(async () => {
      if (!schoolId) return;
      await registrarApi.reviewEntranceQuestion(schoolId, selectedSubjectId, questionId, {
        approved,
      });
      await loadQuestions();
    });

  const removeQuestion = (questionId: string) =>
    run(async () => {
      if (!schoolId) return;
      await registrarApi.deleteEntranceQuestion(schoolId, selectedSubjectId, questionId);
      await loadQuestions();
    });

  const importSelected = () =>
    run(async () => {
      if (!schoolId || !selectedSubjectId || bankSelection.length === 0) return;
      await registrarApi.importEntranceQuestions(schoolId, selectedSubjectId, bankSelection);
      setBankSelection([]);
      await loadQuestions();
    });

  const selectedSubject = subjects.find((subject) => subject.id === selectedSubjectId) || null;

  return (
    <section className="space-y-4 rounded-[32px] border border-slate-200 bg-white p-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <BookOpen className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
            {t("admissions.entranceSetup.title", { defaultValue: "Entrance exam setup" })}
          </h2>
          <p className="text-sm text-slate-500">
            {t("admissions.entranceSetup.hint", {
              defaultValue:
                "Subjects and questions used when issuing entrance papers. Questions can be written here, pulled from the question bank, or submitted by teachers for review.",
            })}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {subjects.map((subject) => (
            <button
              key={subject.id}
              type="button"
              onClick={() => setSelectedSubjectId(subject.id)}
              className={`rounded-xl border px-3 py-1.5 text-sm font-bold ${
                subject.id === selectedSubjectId
                  ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-white text-slate-600 hover:border-indigo-200"
              }`}
            >
              {subject.name}
            </button>
          ))}
          {subjects.length === 0 ? (
            <p className="text-sm text-slate-500">
              {t("admissions.entranceSetup.noSubjects", { defaultValue: "No subjects yet." })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={newSubjectName}
            onChange={(e) => setNewSubjectName(e.target.value)}
            placeholder={t("admissions.entranceSetup.subjectName", { defaultValue: "New subject name" })}
            className={inputClass}
          />
          <Button type="button" disabled={busy || !newSubjectName.trim()} onClick={() => void addSubject()}>
            <Plus className="h-4 w-4" />
            {t("admissions.entranceSetup.addSubject", { defaultValue: "Add subject" })}
          </Button>
        </div>
      </div>

      {selectedSubject ? (
        <div className="space-y-4 border-t border-slate-100 pt-4">
          <p className="text-xs font-black uppercase tracking-widest text-slate-500">
            {t("admissions.entranceSetup.questionsFor", {
              subject: selectedSubject.name,
              defaultValue: "Questions · {{subject}}",
            })}
          </p>
          <ul className="divide-y divide-slate-100">
            {questions.map((question) => (
              <li key={question.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-800">
                    {question.snapshotJson?.prompt || "-"}
                  </p>
                  <p className="text-xs font-medium text-slate-500">
                    {question.snapshotJson?.type || "MCQ"} · {question.snapshotJson?.points || 1} pts ·{" "}
                    {question.source} · {question.reviewStatus}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  {question.reviewStatus === "PENDING" ? (
                    <>
                      <button type="button" disabled={busy} onClick={() => void review(question.id, true)} className="rounded-lg border border-emerald-100 bg-emerald-50 p-1.5 text-emerald-700" aria-label="Approve">
                        <Check className="h-4 w-4" />
                      </button>
                      <button type="button" disabled={busy} onClick={() => void review(question.id, false)} className="rounded-lg border border-rose-100 bg-rose-50 p-1.5 text-rose-700" aria-label="Reject">
                        <X className="h-4 w-4" />
                      </button>
                    </>
                  ) : null}
                  <button type="button" disabled={busy} onClick={() => void removeQuestion(question.id)} className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500" aria-label="Delete">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
            {questions.length === 0 ? (
              <li className="py-2 text-sm text-slate-500">
                {t("admissions.entranceSetup.noQuestions", { defaultValue: "No questions yet." })}
              </li>
            ) : null}
          </ul>

          <div className="space-y-2 rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500">
              {t("admissions.entranceSetup.addQuestion", { defaultValue: "Add a question" })}
            </p>
            <div className="grid gap-2 sm:grid-cols-[140px_100px_1fr]">
              <select value={qType} onChange={(e) => setQType(e.target.value as any)} className={inputClass}>
                <option value="MCQ">Multiple choice</option>
                <option value="TRUE_FALSE">True / False</option>
                <option value="SHORT">Short answer</option>
                <option value="ESSAY">Essay</option>
              </select>
              <input value={points} onChange={(e) => setPoints(e.target.value)} inputMode="numeric" className={inputClass} placeholder="Points" />
              <input value={prompt} onChange={(e) => setPrompt(e.target.value)} className={inputClass} placeholder={t("admissions.entranceSetup.prompt", { defaultValue: "Question prompt" })} />
            </div>
            {qType === "MCQ" ? (
              <textarea value={choicesText} onChange={(e) => setChoicesText(e.target.value)} rows={3} className={inputClass} placeholder={t("admissions.entranceSetup.choices", { defaultValue: "Choices, one per line" })} />
            ) : null}
            {qType !== "ESSAY" ? (
              <input value={correctAnswer} onChange={(e) => setCorrectAnswer(e.target.value)} className={inputClass} placeholder={t("admissions.entranceSetup.correctAnswer", { defaultValue: "Correct answer" })} />
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
                <input type="checkbox" checked={saveToBank} onChange={(e) => setSaveToBank(e.target.checked)} />
                {t("admissions.entranceSetup.saveToBank", { defaultValue: "Also save to the question bank" })}
              </label>
              <Button type="button" disabled={busy || !prompt.trim()} onClick={() => void addQuestion()}>
                <Plus className="h-4 w-4" />
                {t("admissions.entranceSetup.addQuestionAction", { defaultValue: "Add question" })}
              </Button>
            </div>
          </div>

          <div className="space-y-2 rounded-2xl border border-slate-100 bg-white p-4">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500">
              {t("admissions.entranceSetup.fromBank", { defaultValue: "Pull from the question bank" })}
            </p>
            <input value={bankQuery} onChange={(e) => setBankQuery(e.target.value)} className={inputClass} placeholder={t("common:search", { defaultValue: "Search" })} />
            <ul className="max-h-48 space-y-1 overflow-y-auto">
              {bankItems.map((item) => (
                <li key={item.id}>
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={bankSelection.includes(item.id)}
                      onChange={(e) =>
                        setBankSelection((prev) =>
                          e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id)
                        )
                      }
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-slate-700">{item.prompt}</span>
                      <span className="text-xs text-slate-400">{item.type}</span>
                    </span>
                  </label>
                </li>
              ))}
              {bankItems.length === 0 ? (
                <li className="px-2 py-1 text-sm text-slate-500">
                  {t("admissions.entranceSetup.bankEmpty", { defaultValue: "No bank questions found." })}
                </li>
              ) : null}
            </ul>
            <Button type="button" disabled={busy || bankSelection.length === 0} onClick={() => void importSelected()}>
              {t("admissions.entranceSetup.importSelected", {
                count: bankSelection.length,
                defaultValue: "Import selected ({{count}})",
              })}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
