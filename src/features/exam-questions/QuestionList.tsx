import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/cn";
import { Loader2, Search, ChevronDown, ChevronUp } from "lucide-react";

type Question = {
  id: string;
  text: string;
  type: string;
  difficulty: number;
  tags: string[];
};

type QuestionListProps = {
  /** Initial data loaded from the API */
  initialQuestions: Question[];
  /** Page size (questions per page) */
  pageSize?: number;
};

export function QuestionList({ initialQuestions, pageSize = 20 }: QuestionListProps) {
  const { t } = useTranslation(["exam"]);
  const [questions, setQuestions] = useState<Question[]>(initialQuestions);
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(questions.length / pageSize));

  // slice the current page
  const pagedQuestions = questions.slice((page - 1) * pageSize, page * pageSize);

  const prevPage = page > 1;
  const nextPage = page < totalPages;

  const goToPage = (p: number) => {
    setPage(p);
  };

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">{t("questionBank.title", "Question Bank")}</h2>

      <div className="flex items-center justify-between mb-2">
        <Search className="mr-2 h-4 w-4" />{" "}
        {t("questionBank.searchPlaceholder", "Search tags or text...")}
      </div>

      <table className="w-full text-sm text-left text-gray-500 rounded-lg overflow-hidden">
        <thead className="text-xs text-gray-700 bg-gray-50">
          <tr>
            <th scope="col" className="p-4">{t("questionBank.id")}</th>
            <th scope="col" className="p-4">{t("questionBank.text")}</th>
            <th scope="col" className="p-4">{t("questionBank.type")}</th>
            <th scope="col" className="p-4">{t("questionBank.difficulty")}</th>
            <th scope="col" className="p-4">{t("questionBank.tags")}</th>
            <th scope="col" className="p-4">{t("questionBank.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {pagedQuestions.map((q) => (
            <tr key={q.id} className="border-b bg-white hover:bg-gray-50">
              <td className="p-4">{q.id.substring(0, 8)}…</td>
              <td className="p-4 line-clamp-2">{q.text}</td>
              <td className="p-4">
                {q.type === "MCQ"
                  ? t("questionBank.type.mcq", "MCQ")
                  : q.type === "TRUE_FALSE"
                  ? t("questionBank.type.trueFalse", "True/False")
                  : t("questionBank.type.other", "Other")}
              </td>
              <td className="p-4">
                {Array.from({ length: q.difficulty }, (_, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center rounded.bg-yellow-100 px-2 py-0.5 text-xs text-yellow-800"
                  >
                    &
                  </span>
                ))}
              </td>
              <td className="p-4">
                {q.tags.map((tag, i) => (
                  <span key={tag} className="inline-flex items-center rounded.bg-gray-200 px-2 py-0.5 text-xs text-gray-700 mr-1">
                    #{tag}
                  </span>
                ))}
              </td>
              <td className="p-4">
                <button
                  className="underline text-indigo-600 hover:text-indigo-800"
                  onClick={() => console.log("Edit", q.id)}
                >
                  {t("common:edit")}
                </button>
                <button
                  className="ml-2 underline text-rose-600 hover:text-rose-800"
                  onClick={() => console.log("Delete", q.id)}
                >
                  {t("common:delete")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Pagination controls */}
      <div className="flex justify-between items-center mt-4">
        <span className="text-sm text-gray-500">
          {t("questionBank.pageInfo", "Page {page} of {total}", {
            page,
            total: totalPages,
          })}
        </span>
        <div className="flex gap-2">
          {prevPage && (
            <button
              onClick={() => goToPage(page - 1)}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
            >
              {t("common:previous")}
            </button>
          )}
          {nextPage && (
            <button
              onClick={() => goToPage(page + 1)}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
            >
              {t("common:next")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* Default export for use in pages */
export default QuestionList;
