import React from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Link2, Search, Unlink, Users, X } from "lucide-react";
import { Button, ListPagination } from "../../components/ui";
import { PageToast, usePageToast } from "../academics-shared/PageToast";
import {
  FAMILY_LINK_MAX_BATCH,
  familyLinksApi,
  type FamilyLinkParent,
  type FamilyLinkStudent,
  type FamilyLinkedChild,
  type FamilyLinkedParent,
} from "./familyLinksApi";

const PARENT_PAGE_SIZE = 25;
const STUDENT_PAGE_SIZE = 25;

type ConfirmItem = {
  id: string;
  label: string;
  detail?: string;
};

type ConfirmState =
  | {
      kind: "link";
      studentIds: string[];
      items: ConfirmItem[];
    }
  | {
      kind: "unlink";
      studentIds: string[];
      items: ConfirmItem[];
    };

function errorMessage(err: any, fallback: string) {
  return err?.message ? String(err.message) : fallback;
}

function studentLabel(student: FamilyLinkStudent) {
  return student.studentIdNumber ? `${student.name} · ${student.studentIdNumber}` : student.name;
}

export function FamilyLinks({
  schoolId,
  preferredParent,
  onModalStateChange,
}: {
  schoolId: string;
  preferredParent?: FamilyLinkParent | null;
  onModalStateChange?: (open: boolean) => void;
}) {
  const { t } = useTranslation(["pages", "common"]);
  const p = (key: string, opts?: Record<string, unknown>) => t(`parentAccess.${key}`, opts);
  const { toast, showToast } = usePageToast();

  const [parentQuery, setParentQuery] = React.useState("");
  const [parentPage, setParentPage] = React.useState(1);
  const [parentTotal, setParentTotal] = React.useState(0);
  const [parents, setParents] = React.useState<FamilyLinkParent[]>([]);
  const [parentsLoading, setParentsLoading] = React.useState(false);
  const [parentsError, setParentsError] = React.useState<string | null>(null);

  const [studentQuery, setStudentQuery] = React.useState("");
  const [studentPage, setStudentPage] = React.useState(1);
  const [studentTotal, setStudentTotal] = React.useState(0);
  const [studentRefreshKey, setStudentRefreshKey] = React.useState(0);
  const [students, setStudents] = React.useState<FamilyLinkStudent[]>([]);
  const [studentsLoading, setStudentsLoading] = React.useState(false);
  const [studentsError, setStudentsError] = React.useState<string | null>(null);

  const [selectedParent, setSelectedParent] = React.useState<FamilyLinkParent | null>(null);
  const [children, setChildren] = React.useState<FamilyLinkedChild[]>([]);
  const [childrenLoading, setChildrenLoading] = React.useState(false);
  const [childrenError, setChildrenError] = React.useState<string | null>(null);

  const [expandedStudentId, setExpandedStudentId] = React.useState<string | null>(null);
  const [studentParents, setStudentParents] = React.useState<FamilyLinkedParent[]>([]);
  const [studentParentsLoading, setStudentParentsLoading] = React.useState(false);
  const [studentParentsError, setStudentParentsError] = React.useState<string | null>(null);

  const [selectedStudentIds, setSelectedStudentIds] = React.useState<string[]>([]);
  const [selectedStudentCache, setSelectedStudentCache] = React.useState<
    Record<string, FamilyLinkStudent>
  >({});
  const [confirm, setConfirm] = React.useState<ConfirmState | null>(null);
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const confirmButtonRef = React.useRef<HTMLButtonElement>(null);
  const cancelButtonRef = React.useRef<HTMLButtonElement>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const appliedPreferredParentRef = React.useRef<FamilyLinkParent | null>(null);

  const parentSeq = React.useRef(0);
  const studentSeq = React.useRef(0);
  const childrenSeq = React.useRef(0);
  const studentParentsSeq = React.useRef(0);

  const linkedChildIds = React.useMemo(
    () => new Set(children.map((child) => child.id)),
    [children]
  );
  const canSelectStudents = Boolean(selectedParent?.isActive);
  const selectionFull = selectedStudentIds.length >= FAMILY_LINK_MAX_BATCH;

  React.useEffect(() => {
    if (!schoolId) return;
    const seq = ++parentSeq.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setParents([]);
      setParentTotal(0);
      setParentsLoading(true);
      setParentsError(null);
      try {
        const result = await familyLinksApi.listParents(
          schoolId,
          { q: parentQuery.trim() || undefined, page: parentPage, pageSize: PARENT_PAGE_SIZE },
          controller.signal
        );
        if (seq === parentSeq.current) {
          setParents(result.items || []);
          setParentTotal(Number(result.total) || 0);
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        if (seq === parentSeq.current) {
          setParentsError(errorMessage(err, t("common:errorGeneric")));
        }
      } finally {
        if (seq === parentSeq.current) setParentsLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [parentPage, parentQuery, schoolId, t]);

  React.useEffect(() => {
    if (!schoolId) return;
    const seq = ++studentSeq.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStudents([]);
      setStudentTotal(0);
      setStudentsLoading(true);
      setStudentsError(null);
      try {
        const result = await familyLinksApi.listStudents(
          schoolId,
          {
            q: studentQuery.trim() || undefined,
            page: studentPage,
            pageSize: STUDENT_PAGE_SIZE,
            parentId: selectedParent?.id,
          },
          controller.signal
        );
        if (seq === studentSeq.current) {
          setStudents(result.items || []);
          setStudentTotal(Number(result.total) || 0);
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        if (seq === studentSeq.current) {
          setStudentsError(errorMessage(err, t("common:errorGeneric")));
        }
      } finally {
        if (seq === studentSeq.current) setStudentsLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedParent?.id, studentPage, studentQuery, studentRefreshKey, schoolId, t]);

  React.useEffect(() => {
    onModalStateChange?.(Boolean(confirm));
  }, [confirm, onModalStateChange]);

  React.useEffect(() => {
    return () => onModalStateChange?.(false);
  }, [onModalStateChange]);

  React.useEffect(() => {
    if (!confirm) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const initialFocus =
      confirm.kind === "unlink" ? cancelButtonRef.current : confirmButtonRef.current;
    window.setTimeout(() => initialFocus?.focus(), 0);
    return () => previouslyFocused?.focus?.();
  }, [confirm]);

  React.useEffect(() => {
    if (!confirm) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        setActionError(null);
        setConfirm(null);
        return;
      }
      if (event.key !== "Tab") return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirm, submitting]);

  const loadChildren = React.useCallback(
    async (parentId: string) => {
      const seq = ++childrenSeq.current;
      setChildrenLoading(true);
      setChildrenError(null);
      try {
        const rows = await familyLinksApi.listChildren(schoolId, parentId);
        if (seq !== childrenSeq.current) return;
        const nextChildren = Array.isArray(rows) ? rows : [];
        setChildren(nextChildren);
        const linkedIds = new Set(nextChildren.map((child) => child.id));
        setSelectedStudentIds((current) => current.filter((id) => !linkedIds.has(id)));
        setSelectedStudentCache((cache) => {
          const next = { ...cache };
          for (const id of linkedIds) delete next[id];
          return next;
        });
      } catch (err: any) {
        if (seq !== childrenSeq.current) return;
        setChildrenError(errorMessage(err, t("common:errorGeneric")));
      } finally {
        if (seq === childrenSeq.current) setChildrenLoading(false);
      }
    },
    [schoolId, t]
  );

  const toggleStudentParents = async (studentId: string) => {
    if (expandedStudentId === studentId) {
      studentParentsSeq.current += 1;
      setExpandedStudentId(null);
      return;
    }
    const seq = ++studentParentsSeq.current;
    setExpandedStudentId(studentId);
    setStudentParents([]);
    setStudentParentsError(null);
    setStudentParentsLoading(true);
    try {
      const rows = await familyLinksApi.listParentsForStudent(schoolId, studentId);
      if (seq === studentParentsSeq.current) {
        setStudentParents(Array.isArray(rows) ? rows : []);
      }
    } catch (err: any) {
      if (seq === studentParentsSeq.current) {
        setStudentParentsError(errorMessage(err, t("common:errorGeneric")));
      }
    } finally {
      if (seq === studentParentsSeq.current) setStudentParentsLoading(false);
    }
  };

  const selectParent = (parent: FamilyLinkParent) => {
    setSelectedParent(parent);
    setSelectedStudentIds([]);
    setSelectedStudentCache({});
    setChildren([]);
    setStudentPage(1);
    setActionError(null);
    studentParentsSeq.current += 1;
    setExpandedStudentId(null);
    setStudentParents([]);
    void loadChildren(parent.id);
  };

  React.useEffect(() => {
    if (!preferredParent) return;
    if (appliedPreferredParentRef.current === preferredParent) return;
    appliedPreferredParentRef.current = preferredParent;
    selectParent(preferredParent);
  }, [preferredParent]);

  const removeSelectedStudent = (studentId: string) => {
    setSelectedStudentIds((current) => current.filter((id) => id !== studentId));
    setSelectedStudentCache((cache) => {
      const next = { ...cache };
      delete next[studentId];
      return next;
    });
  };

  const clearSelectedStudents = () => {
    setSelectedStudentIds([]);
    setSelectedStudentCache({});
  };

  const toggleStudent = (student: FamilyLinkStudent) => {
    if (selectedStudentIds.includes(student.id)) {
      removeSelectedStudent(student.id);
      return;
    }
    if (!canSelectStudents || linkedChildIds.has(student.id)) return;
    if (selectionFull) {
      setActionError(p("familyLinksSelectionLimit", { max: FAMILY_LINK_MAX_BATCH }));
      return;
    }
    setActionError(null);
    setSelectedStudentIds((current) => [...current, student.id]);
    setSelectedStudentCache((cache) => ({ ...cache, [student.id]: student }));
  };

  const requestLink = () => {
    if (!selectedParent || !selectedParent.isActive || selectedStudentIds.length === 0) return;
    setActionError(null);
    setConfirm({
      kind: "link",
      studentIds: [...selectedStudentIds],
      items: selectedStudentIds.map((id) => {
        const student = selectedStudentCache[id] || students.find((row) => row.id === id);
        return {
          id,
          label: student ? studentLabel(student) : id,
          detail: student?.email,
        };
      }),
    });
  };

  const requestUnlink = (child: FamilyLinkedChild) => {
    if (!selectedParent) return;
    setActionError(null);
    setReason("");
    setConfirm({
      kind: "unlink",
      studentIds: [child.id],
      items: [{ id: child.id, label: studentLabel(child), detail: child.email }],
    });
  };

  const closeConfirm = () => {
    if (submitting) return;
    setActionError(null);
    setConfirm(null);
  };

  const submitConfirm = async () => {
    if (!confirm || !selectedParent || !schoolId) return;
    setSubmitting(true);
    setActionError(null);
    try {
      if (confirm.kind === "link") {
        const result = await familyLinksApi.link(
          schoolId,
          selectedParent.id,
          confirm.studentIds
        );
        const linked = result.linked?.length || 0;
        const already = result.alreadyLinked?.length || 0;
        showToast(p("familyLinksLinked", { count: linked, already }), "success");
        clearSelectedStudents();
      } else {
        const result = await familyLinksApi.unlink(
          schoolId,
          selectedParent.id,
          confirm.studentIds,
          reason
        );
        const unlinked = result.unlinked?.length || 0;
        showToast(p("familyLinksUnlinked", { count: unlinked }), "success");
      }
      setConfirm(null);
      setReason("");
      studentParentsSeq.current += 1;
      setExpandedStudentId(null);
      setStudentParents([]);
      setStudentRefreshKey((key) => key + 1);
      await loadChildren(selectedParent.id);
    } catch (err: any) {
      setActionError(errorMessage(err, t("common:errorGeneric")));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmPendingCount = confirm?.studentIds.length || 0;

  return (
    <section
      id="family-links-section"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <PageToast toast={toast} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
            <Link2 className="h-5 w-5 text-blue-600" aria-hidden />
            {p("familyLinksTitle")}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">{p("familyLinksSubtitle")}</p>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 p-4">
          <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">
            {p("familyLinksSelectParent")}
          </h3>
          <label className="mt-3 block">
            <span className="sr-only">{p("familyLinksSearchParents")}</span>
            <span className="relative block">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
              <input
                type="search"
                value={parentQuery}
                onChange={(event) => {
                  setParentQuery(event.target.value);
                  setParentPage(1);
                }}
                placeholder={p("familyLinksSearchParents")}
                className="w-full rounded-xl border border-slate-200 py-2 ps-9 pe-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
              />
            </span>
          </label>
          {parentsError && (
            <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
              {parentsError}
            </p>
          )}
          {parentsLoading ? (
            <p className="mt-3 text-sm text-slate-500">{t("common:loading")}</p>
          ) : parents.length === 0 ? (
            <>
              <p className="mt-3 text-sm text-slate-500">{p("familyLinksNoParents")}</p>
              <p className="mt-1 text-xs text-slate-500">{p("familyLinksNoParentsHelp")}</p>
            </>
          ) : (
            <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto pe-1">
              {parents.map((parent) => {
                const active = selectedParent?.id === parent.id;
                return (
                  <li key={parent.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => selectParent(parent)}
                      className={`w-full rounded-xl border px-3 py-2 text-start transition ${
                        active
                          ? "border-blue-500 bg-blue-50"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-800">
                          {parent.name}
                        </span>
                        {!parent.isActive && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                            {p("familyLinksInactive")}
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-slate-500">{parent.email}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <ListPagination
            total={parentTotal}
            page={parentPage}
            pageSize={PARENT_PAGE_SIZE}
            onPageChange={setParentPage}
            className="mt-3"
          />
        </section>

        <section className="rounded-2xl border border-slate-200 p-4">
          <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">
            {p("familyLinksCurrentChildren")}
          </h3>
          {!selectedParent ? (
            <p className="mt-3 text-sm text-slate-500">{p("familyLinksSelectParentHint")}</p>
          ) : (
            <>
              <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2">
                <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-800">
                  {selectedParent.name}
                  {!selectedParent.isActive && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                      {p("familyLinksInactive")}
                    </span>
                  )}
                </p>
                <p className="text-xs text-slate-500">{selectedParent.email}</p>
              </div>
              {childrenError && (
                <p className="mt-2 text-xs font-medium text-rose-700">{childrenError}</p>
              )}
              {childrenLoading ? (
                <p className="mt-3 text-sm text-slate-500">{t("common:loading")}</p>
              ) : children.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">{p("familyLinksNoChildren")}</p>
              ) : (
                <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto pe-1">
                  {children.map((child) => (
                    <li
                      key={child.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-800">
                          {studentLabel(child)}
                        </p>
                        <p className="truncate text-xs text-slate-500">{child.email}</p>
                        {!child.isActive && (
                          <span className="mt-1 inline-block rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                            {p("familyLinksInactive")}
                          </span>
                        )}
                      </div>
                      <Button
                        type="button"
                        size="compact"
                        variant="danger"
                        disabled={submitting}
                        onClick={() => requestUnlink(child)}
                      >
                        <Unlink className="h-3.5 w-3.5" aria-hidden />
                        {p("familyLinksUnlink")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      </div>

      <section className="mt-5 rounded-2xl border border-slate-200 p-4">
        <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-slate-500">
          <Users className="h-4 w-4" aria-hidden />
          {p("familyLinksSelectStudents")}
        </h3>
        {!selectedParent && (
          <p className="mt-1 text-xs font-medium text-amber-700">
            {p("familyLinksSelectParentFirst")}
          </p>
        )}
        {selectedParent && !selectedParent.isActive && (
          <p className="mt-1 text-xs font-medium text-amber-700">
            {p("familyLinksInactiveParentLinkHint")}
          </p>
        )}
        <label className="mt-3 block">
          <span className="sr-only">{p("familyLinksSearchStudents")}</span>
          <span className="relative block">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <input
              type="search"
              value={studentQuery}
              onChange={(event) => {
                setStudentQuery(event.target.value);
                setStudentPage(1);
              }}
              aria-controls="family-links-student-list"
              aria-expanded={students.length > 0}
              placeholder={p("familyLinksSearchStudents")}
              className="w-full rounded-xl border border-slate-200 py-2 ps-9 pe-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
            />
          </span>
        </label>
        {studentsError && (
          <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
            {studentsError}
          </p>
        )}
        {studentsLoading ? (
          <p className="mt-3 text-sm text-slate-500">{t("common:loading")}</p>
        ) : students.length === 0 ? (
          <p id="family-links-student-list" className="mt-3 text-sm text-slate-500">
            {p("familyLinksNoStudents")}
          </p>
        ) : (
          <ul
            id="family-links-student-list"
            className="mt-3 grid max-h-72 gap-2 overflow-y-auto pe-1 sm:grid-cols-2"
          >
            {students.map((student) => {
              const checked = selectedStudentIds.includes(student.id);
              const alreadyLinked = linkedChildIds.has(student.id);
              const checkboxDisabled =
                !canSelectStudents || alreadyLinked || (!checked && selectionFull);
              return (
                <li
                  key={student.id}
                  className={`rounded-xl border ${
                    checked ? "border-blue-500 bg-blue-50" : "border-slate-200"
                  }`}
                >
                  <label
                    className={`flex items-start gap-3 px-3 py-2 ${
                      checkboxDisabled && !checked ? "cursor-not-allowed" : "cursor-pointer"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={checkboxDisabled}
                      onChange={() => toggleStudent(student)}
                      className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-800">
                        {studentLabel(student)}
                      </span>
                      <span className="block truncate text-xs text-slate-500">{student.email}</span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {!student.isActive && (
                          <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-700">
                            {p("familyLinksInactive")}
                          </span>
                        )}
                        {alreadyLinked && (
                          <span className="rounded-full bg-blue-50 px-1.5 py-0.5 text-[11px] font-bold text-blue-700">
                            {p("familyLinksAlreadyLinked")}
                          </span>
                        )}
                      </span>
                    </span>
                  </label>
                  <div className="border-t border-slate-200/70 px-3 pb-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void toggleStudentParents(student.id)}
                      className="text-xs font-bold text-blue-700 hover:text-blue-800 hover:underline"
                    >
                      {expandedStudentId === student.id
                        ? p("familyLinksHideParents")
                        : p("familyLinksViewParents")}
                    </button>
                    {expandedStudentId === student.id && (
                      <div className="mt-2 space-y-1">
                        {studentParentsLoading ? (
                          <p className="text-xs text-slate-500">{t("common:loading")}</p>
                        ) : studentParentsError ? (
                          <p className="text-xs font-medium text-rose-700">{studentParentsError}</p>
                        ) : studentParents.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            {p("familyLinksNoStudentParents")}
                          </p>
                        ) : (
                          studentParents.map((parent) => (
                            <div key={parent.id} className="text-xs">
                              <span className="font-semibold text-slate-700">{parent.name}</span>
                              <span className="text-slate-500"> · {parent.email}</span>
                              {!parent.isActive && (
                                <span className="ms-1 rounded-full bg-amber-50 px-1.5 py-0.5 font-bold text-amber-700">
                                  {p("familyLinksInactive")}
                                </span>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <ListPagination
          total={studentTotal}
          page={studentPage}
          pageSize={STUDENT_PAGE_SIZE}
          onPageChange={setStudentPage}
          className="mt-3"
        />

        {selectedStudentIds.length > 0 && (
          <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-700">
                {p("familyLinksSelected", { count: selectedStudentIds.length })}
              </p>
              <button
                type="button"
                onClick={clearSelectedStudents}
                className="text-xs font-bold text-blue-700 hover:text-blue-800 hover:underline"
              >
                {p("familyLinksClearSelection")}
              </button>
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {selectedStudentIds.map((id) => {
                const student = selectedStudentCache[id] || students.find((row) => row.id === id);
                const label = student ? studentLabel(student) : id;
                return (
                  <li key={id}>
                    <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-white px-2 py-1 text-xs font-semibold text-blue-800">
                      {label}
                      <button
                        type="button"
                        onClick={() => removeSelectedStudent(id)}
                        aria-label={p("familyLinksRemoveSelection", { name: label })}
                        className="rounded-full p-0.5 hover:bg-blue-100"
                      >
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
            {selectionFull && (
              <p className="mt-2 text-xs font-medium text-amber-700">
                {p("familyLinksSelectionLimit", { max: FAMILY_LINK_MAX_BATCH })}
              </p>
            )}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-sm font-medium text-slate-600">
            {p("familyLinksSelected", { count: selectedStudentIds.length })}
          </p>
          <Button
            type="button"
            disabled={
              !selectedParent ||
              !selectedParent.isActive ||
              selectedStudentIds.length === 0 ||
              submitting
            }
            onClick={requestLink}
          >
            <Link2 className="h-4 w-4" aria-hidden />
            {p("familyLinksLink")}
          </Button>
        </div>
      </section>

      {confirm
        ? createPortal(
            <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-slate-900/40" onClick={closeConfirm} />
              <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="family-links-confirm-title"
                aria-describedby={
                  actionError
                    ? "family-links-confirm-body family-links-confirm-error"
                    : "family-links-confirm-body"
                }
                tabIndex={-1}
                className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-slate-200 bg-white p-6 shadow-xl"
              >
                <h3
                  id="family-links-confirm-title"
                  className="text-lg font-extrabold text-slate-900"
                >
                  {confirm.kind === "link"
                    ? p("familyLinksConfirmLinkTitle")
                    : p("familyLinksConfirmUnlinkTitle")}
                </h3>
                <p id="family-links-confirm-body" className="mt-2 text-sm text-slate-600">
                  {confirm.kind === "link"
                    ? p("familyLinksConfirmLinkBody", { parent: selectedParent?.name || "" })
                    : p("familyLinksConfirmUnlinkBody", { parent: selectedParent?.name || "" })}
                </p>

                {selectedParent && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">
                      {p("familyLinksConfirmParentAccount")}
                    </p>
                    <p className="text-sm font-bold text-slate-800">{selectedParent.name}</p>
                    <p className="text-xs text-slate-500">{selectedParent.email}</p>
                  </div>
                )}

                <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto rounded-xl bg-slate-50 p-3 text-sm text-slate-800">
                  {confirm.items.map((item) => (
                    <li key={item.id}>
                      <span className="block font-semibold">{item.label}</span>
                      {item.detail && (
                        <span className="block text-xs text-slate-500">{item.detail}</span>
                      )}
                    </li>
                  ))}
                </ul>
                {confirm.kind === "unlink" && (
                  <label className="mt-4 block" htmlFor="family-links-unlink-reason">
                    <span className="block text-sm font-bold text-slate-700">
                      {p("familyLinksReason")}
                    </span>
                    <textarea
                      id="family-links-unlink-reason"
                      value={reason}
                      maxLength={500}
                      onChange={(event) => setReason(event.target.value)}
                      rows={3}
                      placeholder={p("familyLinksReasonPlaceholder")}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                    />
                    <span className="mt-1 block text-xs text-slate-500">
                      {p("familyLinksReasonHint")}
                    </span>
                  </label>
                )}

                {actionError && (
                  <div
                    id="family-links-confirm-error"
                    role="alert"
                    className="mt-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                    {actionError}
                  </div>
                )}

                <div className="mt-5 flex flex-wrap justify-end gap-2">
                  <Button
                    ref={cancelButtonRef}
                    type="button"
                    variant="secondary"
                    disabled={submitting}
                    onClick={closeConfirm}
                  >
                    {t("common:cancel")}
                  </Button>
                  <Button
                    ref={confirmButtonRef}
                    type="button"
                    variant={confirm.kind === "unlink" ? "danger" : "primary"}
                    loading={submitting}
                    onClick={() => void submitConfirm()}
                  >
                    {confirm.kind === "link"
                      ? p("familyLinksConfirmLinkAction", { count: confirmPendingCount })
                      : p("familyLinksConfirmUnlinkAction")}
                  </Button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </section>
  );
}
