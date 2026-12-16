import React from "react";
import { BookOpen, Layers, School } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { DuplicateBatchCard, DuplicateGroup } from "../types";
import { DuplicateCopyCard } from "./DuplicateCopyCard";

type Props = {
  group: DuplicateGroup;
  canManage: boolean;
  onDelete: (card: DuplicateBatchCard) => void;
  onRestore: (card: DuplicateBatchCard) => void;
  onOpenRecords: (filters: Record<string, string | null>) => void;
};

export function DuplicateGroupCard({
  group,
  canManage,
  onDelete,
  onRestore,
  onOpenRecords,
}: Props) {
  const { t } = useTranslation("pages");
  const unresolved = group.activeCopies > 1;

  return (
    <section className="space-y-3">
      <div className="rounded-[24px] border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-indigo-600">
              <Layers className="h-3.5 w-3.5" />
              Duplicate gradebook
            </div>
            <h2 className="mt-1 truncate text-lg font-extrabold tracking-tight text-slate-900">
              {group.identity.subjectName}
              <span className="text-slate-400"> · </span>
              {group.identity.assessmentTitle}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-500">
              <span className="inline-flex items-center gap-1">
                <School className="h-3.5 w-3.5 text-slate-400" />
                {group.identity.className}
              </span>
              {group.identity.periodLabel ? <span>{group.identity.periodLabel}</span> : null}
              {group.identity.schoolYearLabel ? (
                <span>{group.identity.schoolYearLabel}</span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <BookOpen className="h-3.5 w-3.5 text-slate-400" />
                {group.identity.subjectCode || group.identity.subjectName}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider ${
                unresolved
                  ? "bg-amber-50 text-amber-700 ring-1 ring-amber-100"
                  : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100"
              }`}
            >
              {t("gradeReview.duplicates.copies", {
                count: group.copies,
                defaultValue: "{{count}} copies",
              })}
            </span>
            {group.deletedCopies > 0 ? (
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                {t("gradeReview.duplicates.deletedCopiesShort", {
                  count: group.deletedCopies,
                  defaultValue: "{{count}} deleted",
                })}
              </span>
            ) : null}
            {group.activeCopies > 1 ? (
              <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 ring-1 ring-indigo-100">
                {t("gradeReview.duplicates.activeCopies", {
                  count: group.activeCopies,
                  defaultValue: "{{count}} active",
                })}
              </span>
            ) : null}
          </div>
        </div>
        <p className="mt-3 text-xs font-semibold text-slate-500">
          {group.sharedCells == null
            ? t("gradeReview.duplicates.sharedNotComputed", {
                defaultValue: "Overlap not computed for this page",
              })
            : group.sharedCells > 0
              ? t("gradeReview.duplicates.sharedMarks", {
                  count: group.sharedCells,
                  defaultValue: "{{count}} marks exist in more than one copy",
                })
              : t("gradeReview.duplicates.noSharedMarks", {
                  defaultValue:
                    "Copies do not share any marks (they may cover different streams)",
                })}
        </p>
      </div>

      <ul className="space-y-3">
        {group.batches.map((card) => (
          <li key={card.archiveId || card.batchId}>
            <DuplicateCopyCard
              group={group}
              card={card}
              canManage={canManage}
              onDelete={onDelete}
              onRestore={onRestore}
              onOpenRecords={onOpenRecords}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
