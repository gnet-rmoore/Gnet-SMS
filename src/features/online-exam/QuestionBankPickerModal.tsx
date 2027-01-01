import React from "react";
import { AnimatePresence } from "motion/react";
import {
  Loader2,
  Library,
  Search,
  Lock,
  Users,
  X,
  LayoutGrid,
  FileText,
  ClipboardCheck,
  PenLine,
  BookOpen,
  FolderOpen,
  SlidersHorizontal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { FeatureModalShell, fieldInput, fieldSelect, fieldLabel } from "../academics-shared/FeatureModalShell";
import {
  buildGradeOptions,
  buildSubjectOptions,
  canonicalGradeName,
  canonicalSubjectName,
} from "../academics-shared/gradeSubjectLabels";
import { alertError } from "../../lib/swal";
import { questionBankApi, type BankItem, type BankVisibility } from "./api";
import { bankItemToDraft } from "./mappers";
import type { DraftQuestion } from "./types";
import { RichContent } from "./RichContent";
import { hasRichContent } from "./richText";

type Props = {
  schoolId: string;
  open: boolean;
  onClose: () => void;
  onInsert: (drafts: DraftQuestion[]) => void;
  /** Paper subject: pre-filters the question bank to the paper's subject. */
  defaultSubjectId?: string | null;
};

type Taxonomy = { id: string; name: string };

const TYPE_LABEL_KEY: Record<string, string> = {
  MULTIPLE_CHOICE: "onlineExams.author.questionTypes.MULTIPLE_CHOICE",
  TRUE_FALSE: "onlineExams.author.questionTypes.TRUE_FALSE",
  FILL_BLANK: "onlineExams.author.questionTypes.FILL_BLANK",
  ESSAY: "onlineExams.author.questionTypes.ESSAY",
};

const CATEGORY_PILLS: Array<{ value: string; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { value: "", label: "All", Icon: LayoutGrid },
  { value: "EXAM", label: "Exam", Icon: FileText },
  { value: "QUIZ", label: "Quiz", Icon: ClipboardCheck },
  { value: "ASSIGNMENT", label: "Assignment", Icon: PenLine },
  { value: "CLASSWORK", label: "Classwork", Icon: BookOpen },
  { value: "OTHER", label: "Other", Icon: FolderOpen },
];

function FilterChip({
  children,
  onRemove,
  onClick,
  suggestion,
}: {
  children: React.ReactNode;
  onRemove?: () => void;
  onClick?: () => void;
  suggestion?: boolean;
}) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex max-w-[14rem] items-center gap-1 truncate rounded-full border px-2.5 py-1 text-[11px] font-extrabold transition-all hover:-translate-y-px ${
          suggestion
            ? "border-dashed border-indigo-300 bg-white text-indigo-600 hover:bg-indigo-50"
            : "border-indigo-200 bg-indigo-600 text-white hover:bg-indigo-700"
        }`}
        title="Apply this suggested filter"
      >
        <span className="truncate">{children}</span>
      </button>
    );
  }
  return (
    <span className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-indigo-100 bg-indigo-50/80 py-1 pl-2.5 pr-1 text-[11px] font-bold text-indigo-700">
      <span className="truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove filter"
          className="rounded-full p-0.5 transition hover:bg-indigo-200/70"
        >
          <X className="h-3 w-3" />
        </button>
      ) : null}
    </span>
  );
}

export function QuestionBankPickerModal({
  schoolId,
  open,
  onClose,
  onInsert,
  defaultSubjectId,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const [items, setItems] = React.useState<BankItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [subjects, setSubjects] = React.useState<Taxonomy[]>([]);
  const [grades, setGrades] = React.useState<Taxonomy[]>([]);
  const [search, setSearch] = React.useState("");
  const [subjectId, setSubjectId] = React.useState("");
  const [gradeLevelId, setGradeLevelId] = React.useState("");
  const [visibility, setVisibility] = React.useState<"" | BankVisibility>("");
  const [mine, setMine] = React.useState(false);
  const [category, setCategory] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());

  React.useEffect(() => {
    if (!open) {
      setSelected(new Set());
      setSearch("");
      // Open on ALL subjects so teachers always see their existing bank
      // questions; the paper subject is offered as a one-tap quick filter.
      setSubjectId("");
      setGradeLevelId("");
      setVisibility("");
      setMine(false);
      setCategory("");
    }
  }, [open, defaultSubjectId]);

  React.useEffect(() => {
    if (!open || !schoolId) return;
    let cancelled = false;
    (async () => {
      try {
        const [subs, gls] = await Promise.all([
          questionBankApi.fetchSubjects(schoolId),
          questionBankApi.fetchGradeLevels(schoolId),
        ]);
        if (cancelled) return;
        setSubjects(subs);
        setGrades(gls);
      } catch {
        // taxonomy is optional; ignore failures
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, schoolId]);

  React.useEffect(() => {
    if (!open || !schoolId) return;
    let cancelled = false;
    const handle = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await questionBankApi.list(schoolId, {
          search: search.trim() || undefined,
          subjectId: subjectId || undefined,
          gradeLevelId: gradeLevelId || undefined,
          visibility: visibility || undefined,
          mine,
          category: category || undefined,
        });
        if (!cancelled) setItems(data.items || []);
      } catch (err: any) {
        if (!cancelled) await alertError(t("onlineExams.questionBank.loadFailed"), err?.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [open, schoolId, search, subjectId, gradeLevelId, visibility, mine, category]);

  if (!open) return null;

  const subjectOptions = buildSubjectOptions(subjects, [subjectId]);
  const gradeOptions = buildGradeOptions(grades, [gradeLevelId]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedItems = items.filter((i) => selected.has(i.id));

  const subjectName = (id: string | null) =>
    canonicalSubjectName(subjects.find((s) => s.id === id)?.name);
  const gradeName = (id: string | null) =>
    canonicalGradeName(grades.find((g) => g.id === id)?.name);

  const defaultSubjectLabel = defaultSubjectId ? subjectName(defaultSubjectId) : "";
  const hasActiveFilters = Boolean(
    search.trim() || subjectId || gradeLevelId || visibility || mine || category
  );
  const clearFilters = () => {
    setSearch("");
    setSubjectId("");
    setGradeLevelId("");
    setVisibility("");
    setMine(false);
    setCategory("");
  };

  const handleInsert = () => {
    if (!selectedItems.length) return;
    onInsert(selectedItems.map(bankItemToDraft));
    onClose();
  };

  return (
    <AnimatePresence>
      <FeatureModalShell
        title={t("onlineExams.questionBank.title")}
        subtitle={t("onlineExams.questionBank.pickerSubtitle")}
        eyebrow={t("onlineExams.questionBank.insertFromBank")}
        onClose={onClose}
        wide
        footer={
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm font-medium text-slate-500">
              {t("onlineExams.questionBank.selectedCount", { count: selectedItems.length })}
            </p>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50"
              >
                {t("common:cancel")}
              </button>
              <button
                type="button"
                onClick={handleInsert}
                disabled={!selectedItems.length}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm disabled:opacity-50 inline-flex items-center gap-2"
              >
                <Library className="w-4 h-4" />
                {t("onlineExams.questionBank.insertSelected")}
              </button>
            </div>
          </div>
        }
      >
        <div className="p-6 sm:p-8 space-y-4">
          <div className="rounded-2xl border border-slate-200/80 bg-gradient-to-br from-indigo-50/50 via-white to-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("onlineExams.questionBank.searchPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-white/90 py-2.5 pl-10 pr-9 text-sm font-medium text-slate-800 outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
            <div>
              <label className={fieldLabel}>{t("onlineExams.questionBank.subject")}</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className={`${fieldSelect} mt-1.5`}
              >
                <option value="">{t("onlineExams.questionBank.allSubjects")}</option>
                {subjectOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={fieldLabel}>{t("onlineExams.questionBank.gradeLevel")}</label>
              <select
                value={gradeLevelId}
                onChange={(e) => setGradeLevelId(e.target.value)}
                className={`${fieldSelect} mt-1.5`}
              >
                <option value="">{t("onlineExams.questionBank.allGrades")}</option>
                {gradeOptions.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-400">
                <SlidersHorizontal className="h-3 w-3" /> Category
              </p>
              <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {CATEGORY_PILLS.map(({ value, label, Icon }) => {
                  const active = category === value;
                  return (
                    <button
                      key={value || "all"}
                      type="button"
                      onClick={() => setCategory(value)}
                      aria-pressed={active}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-all duration-200 ${
                        active
                          ? "scale-[1.04] bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-200"
                          : "border border-slate-200 bg-white text-slate-600 hover:-translate-y-px hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <label className={fieldLabel}>{t("onlineExams.questionBank.visibilityLabel")}</label>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as "" | BankVisibility)}
                className={`${fieldSelect} mt-1.5`}
              >
                <option value="">{t("onlineExams.questionBank.visibilityAll")}</option>
                <option value="SHARED">{t("onlineExams.questionBank.visibilityShared")}</option>
                <option value="PRIVATE">{t("onlineExams.questionBank.visibilityPrivate")}</option>
              </select>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={mine}
              onClick={() => setMine((v) => !v)}
              className={`flex items-center justify-between gap-2 self-end rounded-xl border px-3 py-2 text-xs font-extrabold transition-all ${
                mine
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                {t("onlineExams.questionBank.mineOnly")}
              </span>
              <span
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${
                  mine ? "bg-indigo-600" : "bg-slate-300"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all duration-200 ${
                    mine ? "left-[1.125rem]" : "left-0.5"
                  }`}
                />
              </span>
            </button>
          </div>

          {(hasActiveFilters || defaultSubjectId) && (
            <div className="flex flex-wrap items-center gap-1.5 px-1">
              <span className="mr-0.5 inline-flex items-center gap-1 text-[11px] font-black uppercase tracking-wider text-slate-400">
                <SlidersHorizontal className="h-3 w-3" /> Filters
              </span>
              {defaultSubjectId && subjectId !== defaultSubjectId ? (
                <FilterChip suggestion onClick={() => setSubjectId(defaultSubjectId)}>
                  Paper subject{defaultSubjectLabel ? `: ${defaultSubjectLabel}` : ""}
                </FilterChip>
              ) : null}
              {search.trim() ? (
                <FilterChip onRemove={() => setSearch("")}>“{search.trim()}”</FilterChip>
              ) : null}
              {category ? (
                <FilterChip onRemove={() => setCategory("")}>
                  {CATEGORY_PILLS.find((c) => c.value === category)?.label || category}
                </FilterChip>
              ) : null}
              {subjectId ? (
                <FilterChip onRemove={() => setSubjectId("")}>{subjectName(subjectId) || "Subject"}</FilterChip>
              ) : null}
              {gradeLevelId ? (
                <FilterChip onRemove={() => setGradeLevelId("")}>{gradeName(gradeLevelId) || "Grade"}</FilterChip>
              ) : null}
              {visibility ? (
                <FilterChip onRemove={() => setVisibility("")}>
                  {visibility === "SHARED" ? "Shared" : "Private"}
                </FilterChip>
              ) : null}
              {mine ? <FilterChip onRemove={() => setMine(false)}>Mine only</FilterChip> : null}
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="ml-auto text-[11px] font-extrabold text-indigo-600 transition hover:text-indigo-800 hover:underline"
                >
                  Clear all
                </button>
              ) : null}
            </div>
          )}

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500 py-10 justify-center">
              <Loader2 className="w-5 h-5 animate-spin" /> {t("onlineExams.questionBank.loading")}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-10 text-center text-slate-500">
              <p className="font-bold text-slate-600">
                {hasActiveFilters ? "No questions match these filters" : t("onlineExams.questionBank.empty")}
              </p>
              {hasActiveFilters ? (
                <>
                  <p className="mx-auto mt-1 max-w-sm text-sm">
                    Your bank questions may be tagged with another subject or grade. Clear the
                    filters to see every question available to you.
                  </p>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-indigo-700"
                  >
                    Clear filters &amp; show all questions
                  </button>
                </>
              ) : (
                <p className="mx-auto mt-1 max-w-sm text-sm">
                  Questions saved to this school&apos;s question bank will appear here. Use
                  &ldquo;Save to bank&rdquo; after authoring, or submit a paper to save its
                  questions privately.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((item) => {
                const checked = selected.has(item.id);
                return (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => toggle(item.id)}
                    className={`w-full text-left rounded-2xl border p-4 flex gap-3 transition-colors ${
                      checked ? "border-indigo-300 bg-indigo-50/60" : "border-slate-100 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(item.id)}
                      onClick={(e) => e.stopPropagation()}
                      className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded-full bg-slate-900 text-white px-2 py-0.5 font-bold">
                          {t(TYPE_LABEL_KEY[item.type] || item.type)}
                        </span>
                        <span className="font-mono text-slate-500">
                          {item.points} {t("onlineExams.questionBank.points")}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                            item.visibility === "SHARED"
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {item.visibility === "SHARED" ? <Users className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                          {item.visibility === "SHARED"
                            ? t("onlineExams.questionBank.visibilityShared")
                            : t("onlineExams.questionBank.visibilityPrivate")}
                        </span>
                        {subjectName(item.subjectId) ? (
                          <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5">
                            {subjectName(item.subjectId)}
                          </span>
                        ) : null}
                        {gradeName(item.gradeLevelId) ? (
                          <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5">
                            {gradeName(item.gradeLevelId)}
                          </span>
                        ) : null}
                        {item.topic ? (
                          <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5">{item.topic}</span>
                        ) : null}
                      </div>
                      {hasRichContent(item.prompt) ? (
                        <RichContent content={item.prompt} className="text-sm text-slate-800" />
                      ) : (
                        <p className="text-sm text-slate-800 line-clamp-2">{item.prompt}</p>
                      )}
                      {item.tags.length ? (
                        <p className="text-xs text-slate-400 font-mono">{item.tags.join(" · ")}</p>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </FeatureModalShell>
    </AnimatePresence>
  );
}
