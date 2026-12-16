import React from "react";
import {
  Archive,
  ArrowRight,
  BadgeCheck,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  Crown,
  Layers,
  Lock,
  RotateCcw,
  School,
  Trash2,
  TriangleAlert,
  User,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { UserAvatar } from "../../../components/UserAvatar";
import { formatDate, formatRelative } from "../../../i18n/format";
import {
  duplicateStatusTone,
  orderedDuplicateWarnings,
  type DuplicateBatchCard,
  type DuplicateGroup,
} from "../types";

type Props = {
  card: DuplicateBatchCard;
  group: DuplicateGroup;
  canManage: boolean;
  onDelete: (card: DuplicateBatchCard) => void;
  onRestore: (card: DuplicateBatchCard) => void;
  onOpenRecords: (filters: Record<string, string | null>) => void;
};

const TONE_CLASSES: Record<string, string> = {
  submitted: "bg-amber-50 text-amber-700 ring-amber-100",
  accepted: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  rejected: "bg-rose-50 text-rose-700 ring-rose-100",
  mixed: "bg-indigo-50 text-indigo-700 ring-indigo-100",
  released: "bg-sky-50 text-sky-700 ring-sky-100",
  deleted: "bg-slate-100 text-slate-500 ring-slate-200",
};

const ACCENT_CLASSES: Record<string, string> = {
  submitted: "bg-amber-400",
  accepted: "bg-emerald-500",
  rejected: "bg-rose-500",
  mixed: "bg-indigo-500",
  released: "bg-sky-500",
  deleted: "bg-slate-300",
};

function statusLabel(card: DuplicateBatchCard): string {
  if (card.isDeleted) return "Deleted";
  if (card.isReleased) return "Released";
  switch (card.status) {
    case "SUBMITTED":
      return "Awaiting review";
    case "ACCEPTED":
      return "Approved";
    case "REJECTED":
      return "Returned";
    default:
      return "Mixed";
  }
}

/** "Dec 3, 2026 · 10:14 AM" + "2 days ago" */
function When({ value, muted }: { value: string | null; muted?: boolean }) {
  if (!value) return <span className="text-slate-400">—</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className={muted ? "text-slate-500" : "font-bold text-slate-800"}>
        {formatDate(value, "MMM d, yyyy · h:mm a")}
      </span>
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
        {formatRelative(value)}
      </span>
    </span>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Icon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
        {label}
      </span>
      <span className="truncate text-xs font-bold text-slate-700">{value}</span>
    </span>
  );
}

export function DuplicateCopyCard({
  card,
  group,
  canManage,
  onDelete,
  onRestore,
  onOpenRecords,
}: Props) {
  const { t } = useTranslation("pages");
  const tone = duplicateStatusTone(card);
  const warnings = orderedDuplicateWarnings(card);
  const accepted = (card.statusCounts.ACCEPTED || 0) + (card.statusCounts.RELEASED || 0);

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border bg-white ${
        card.isDeleted
          ? "border-dashed border-slate-300 bg-slate-50/60"
          : "border-slate-200 shadow-[0_1px_2px_rgb(15,23,42,0.04)]"
      }`}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 w-1 ${ACCENT_CLASSES[tone]}`}
      />
      <div className="space-y-3 p-4 pl-5 sm:p-5 sm:pl-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ring-1 ${TONE_CLASSES[tone]}`}
            >
              {card.isDeleted ? <Archive className="h-3 w-3" /> : null}
              {card.isReleased && !card.isDeleted ? <Lock className="h-3 w-3" /> : null}
              {statusLabel(card)}
            </span>
            {card.isNewest ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                <Crown className="h-3 w-3" />
                {t("gradeReview.duplicates.newest", { defaultValue: "Newest" })}
              </span>
            ) : null}
            {card.isSuggestedKeep ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 ring-1 ring-emerald-100">
                <BadgeCheck className="h-3 w-3" />
                {t("gradeReview.duplicates.suggestedKeep", { defaultValue: "Suggested keep" })}
              </span>
            ) : null}
            {card.pendingRequest ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-violet-700 ring-1 ring-violet-100">
                <Clock className="h-3 w-3" />
                {t("gradeReview.duplicates.pendingRequest", { defaultValue: "Return pending" })}
              </span>
            ) : null}
          </div>
          <div className="flex min-w-0 items-center gap-2 text-right">
            <UserAvatar
              name={card.teacher?.name || "Teacher"}
              userId={card.teacher?.id}
              size="sm"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-extrabold text-slate-800">
                {card.teacher?.name || "Teacher"}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {card.isDeleted ? "Archived copy" : "Submitted by"}
              </p>
            </div>
          </div>
        </div>

        <div className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Subject
            </span>
            <span className="truncate font-bold text-slate-800">
              {group.identity.subjectName}
              {group.identity.subjectCode ? ` (${group.identity.subjectCode})` : ""}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <ClipboardList className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Assessment
            </span>
            <span className="truncate font-bold text-slate-800">
              {group.identity.assessmentTitle}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <School className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Class
            </span>
            <span className="truncate font-bold text-slate-800">
              {group.identity.className}
            </span>
          </div>
          {group.identity.periodLabel ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Term
              </span>
              <span className="truncate font-bold text-slate-800">
                {group.identity.periodLabel}
              </span>
            </div>
          ) : null}
        </div>

        <div className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Submitted
            </span>
            <When value={card.submittedAt} />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Last edit
            </span>
            <When value={card.lastMarkUpdatedAt} muted />
          </div>
          {card.reviewedAt ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Reviewed
              </span>
              <When value={card.reviewedAt} muted />
              {card.reviewedBy ? (
                <span className="text-slate-500">by {card.reviewedBy.name}</span>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Stat icon={Users} label="Students" value={String(card.studentCount)} />
          <Stat icon={BookOpen} label="Columns" value={String(card.columnCount)} />
          <Stat icon={CheckCircle2} label="Marks" value={String(card.gradeCount)} />
          <Stat
            icon={BadgeCheck}
            label="Approved"
            value={String(accepted)}
          />
          <Stat
            icon={User}
            label="Avg"
            value={card.averagePercent != null ? `${card.averagePercent}%` : "—"}
          />
        </div>

        {!card.isDeleted && !card.isNewest && card.overlapWithNewest > 0 ? (
          <p className="text-[11px] font-bold text-amber-700">
            {t("gradeReview.duplicates.sharesWithNewest", {
              count: card.overlapWithNewest,
              defaultValue: "shares {{count}} marks with the newest copy",
            })}
          </p>
        ) : null}
        {card.internalDuplicateCells > 0 ? (
          <p className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600">
            <TriangleAlert className="h-3.5 w-3.5" />
            Contains {card.internalDuplicateCells} duplicated mark
            {card.internalDuplicateCells === 1 ? "" : "s"}
          </p>
        ) : null}
        {warnings.length ? (
          <div className="flex flex-wrap gap-1.5">
            {warnings.map((warning) => (
              <span
                key={warning}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600"
              >
                <TriangleAlert className="h-3 w-3 text-amber-500" />
                {warning === "LAST_COPY"
                  ? "Last copy"
                  : warning === "NEWEST"
                    ? "Newest copy"
                    : warning === "SIBLING_UNREVIEWED"
                      ? "Other copy not approved"
                      : "Scope released"}
              </span>
            ))}
          </div>
        ) : null}

        {card.isDeleted ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-slate-200">
            <p className="min-w-0 text-[11px] font-medium text-slate-600">
              <span className="font-extrabold text-slate-800">
                Deleted {card.deletedAt ? formatDate(card.deletedAt, "MMM d, yyyy · h:mm a") : ""}
              </span>
              {card.deletedBy ? ` by ${card.deletedBy.name}` : ""}
              {card.deleteReason ? (
                <span className="text-slate-500"> · “{card.deleteReason}”</span>
              ) : null}
            </p>
            {canManage ? (
              <button
                type="button"
                onClick={() => onRestore(card)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 transition-colors hover:bg-emerald-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("gradeReview.duplicates.restoreCopy", { defaultValue: "Restore copy" })}
              </button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenRecords(card.filters)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 transition-colors hover:bg-slate-50"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              {t("gradeReview.duplicates.viewRecords", { defaultValue: "View records" })}
            </button>
            {canManage && card.canDelete ? (
              <button
                type="button"
                onClick={() => onDelete(card)}
                className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("gradeReview.duplicates.deleteCopy", { defaultValue: "Delete copy" })}
              </button>
            ) : null}
            {card.blockReason ? (
              <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-bold text-slate-400">
                <Lock className="h-3 w-3" />
                {card.blockReason === "RELEASED"
                  ? t("gradeReview.duplicates.warningReleased", {
                      defaultValue: "This copy is released to families. Revoke the release first.",
                    })
                  : t("gradeReview.duplicates.warningPendingRequest", {
                      defaultValue:
                        "A return request is pending for this copy. Finish it in Approvals first.",
                    })}
              </span>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
