import React from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  KeyRound,
  Link2,
  Phone,
  RefreshCw,
  Search,
  ShieldOff,
  UserRound,
  X,
} from "lucide-react";
import { Button, DetailDrawerShell, ListPagination } from "../../components/ui";
import { TemporaryPasswordRevealModal } from "../../components/TemporaryPasswordRevealModal";
import { roleAccessApi } from "../role-access/api";
import { hasCapability, hasCapabilityOrRole } from "../../lib/capabilities";
import { canResetParentPassword } from "../../lib/passwordResetPolicy";
import { api } from "../../services/api";
import { useAuthStore } from "../../store/authStore";
import { FamilyLinks } from "./FamilyLinks";
import type { FamilyLinkParent } from "./familyLinksApi";

type Row = Record<string, any>;

function formatDate(value: unknown) {
  if (!value) return "—";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function DetailItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm font-semibold text-slate-800">{value}</dd>
    </div>
  );
}

export function ParentAccessPage() {
  const { t } = useTranslation(["pages", "common"]);
  const p = (key: string, opts?: Record<string, unknown>) => t(`parentAccess.${key}`, opts);
  const school = useAuthStore((state) => state.school);
  const user = useAuthStore((state) => state.user);
  const [familyLinksDrawerOpen, setFamilyLinksDrawerOpen] = React.useState(false);
  const [familyLinksConfirmOpen, setFamilyLinksConfirmOpen] = React.useState(false);
  const capabilities = useAuthStore((state) => state.capabilities);
  const setAuth = useAuthStore((state) => state.setAuth);

  const [requests, setRequests] = React.useState<Row[]>([]);
  const [requestPage, setRequestPage] = React.useState(1);
  const [requestPageSize, setRequestPageSize] = React.useState(25);
  const [requestTotal, setRequestTotal] = React.useState(0);
  const [requestsLoading, setRequestsLoading] = React.useState(false);
  const [parents, setParents] = React.useState<Row[]>([]);
  const [search, setSearch] = React.useState("");
  const [searchInput, setSearchInput] = React.useState("");
  const [parentPage, setParentPage] = React.useState(1);
  const [parentPageSize, setParentPageSize] = React.useState(25);
  const [parentTotal, setParentTotal] = React.useState(0);
  const [parentLoading, setParentLoading] = React.useState(false);
  const [newCode, setNewCode] = React.useState<string | null>(null);
  const [codeEmailed, setCodeEmailed] = React.useState(false);
  const [revealedCode, setRevealedCode] = React.useState<string | null>(null);
  const [codeRevealUnavailable, setCodeRevealUnavailable] = React.useState(false);
  const [codeCopied, setCodeCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [selectedParentId, setSelectedParentId] = React.useState<string | null>(null);
  const [preferredFamilyLinkParent, setPreferredFamilyLinkParent] =
    React.useState<FamilyLinkParent | null>(null);
  const [resetInput, setResetInput] = React.useState("");
  const [mustChangePassword, setMustChangePassword] = React.useState(true);
  const [temporaryPassword, setTemporaryPassword] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [drawerBusy, setDrawerBusy] = React.useState(false);
  const [revealTarget, setRevealTarget] = React.useState<{
    id: string;
    name?: string | null;
    email?: string | null;
    role?: string | null;
  } | null>(null);
  const loadSequence = React.useRef(0);

  const load = React.useCallback(async (options?: { clearError?: boolean }) => {
    if (!school?.id) return;
    const sequence = ++loadSequence.current;
    if (options?.clearError !== false) setError(null);
    setParentLoading(true);
    setRequestsLoading(true);
    try {
      const [requestRows, parentRows] = await Promise.all([
        api.get(`/api/schools/${school.id}/parent-phone-login-requests`, {
          params: {
            page: requestPage,
            pageSize: requestPageSize,
          },
        }),
        api.get(`/api/schools/${school.id}/parent-access`, {
          params: {
            search: search || undefined,
            page: parentPage,
            pageSize: parentPageSize,
          },
        }),
      ]);
      if (sequence !== loadSequence.current) return;
      setRequests(Array.isArray(requestRows?.items) ? requestRows.items : []);
      setRequestTotal(Number(requestRows?.total) || 0);
      const requestResponsePage = Number(requestRows?.page);
      if (
        Number.isInteger(requestResponsePage) &&
        requestResponsePage > 0 &&
        requestResponsePage !== requestPage
      ) {
        setRequestPage(requestResponsePage);
      }
      setParents(Array.isArray(parentRows?.items) ? parentRows.items : []);
      setParentTotal(Number(parentRows?.total) || 0);
      const responsePage = Number(parentRows?.page);
      if (Number.isInteger(responsePage) && responsePage > 0 && responsePage !== parentPage) {
        setParentPage(responsePage);
      }
    } catch (err: any) {
      if (sequence === loadSequence.current) {
        setError(err?.message || t("common:errorGeneric"));
      }
    } finally {
      if (sequence === loadSequence.current) {
        setParentLoading(false);
        setRequestsLoading(false);
      }
    }
  }, [school?.id, search, parentPage, parentPageSize, requestPage, requestPageSize, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const applySearch = () => {
    const nextSearch = searchInput.trim();
    setSearchInput(nextSearch);
    if (nextSearch === search && parentPage === 1) {
      void load();
      return;
    }
    setSearch(nextSearch);
    setParentPage(1);
  };

  const refreshSession = React.useCallback(async () => {
    try {
      const session = await roleAccessApi.refreshSession();
      setAuth(
        {
          id: session.user.id,
          email: session.user.email,
          name: session.user.name,
          role: session.user.role,
          photoUrl: session.user.photoUrl ?? null,
          mustChangePassword: Boolean(session.user.mustChangePassword),
          authMethod: session.user.authMethod ?? null,
        },
        session.accessToken,
        session.school as any,
        session.capabilities,
        session.entitlements ?? null,
        session.quotas ?? null
      );
      return true;
    } catch {
      return false;
    }
  }, [setAuth]);

  const withFreshSession = React.useCallback(async <T,>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } catch (err: any) {
      if (err?.status !== 403 || !(await refreshSession())) throw err;
      return request();
    }
  }, [refreshSession]);

  const runAction = async (url: string, method: "POST" | "PATCH", body: Row = {}) => {
    setBusy(true);
    setError(null);
    try {
      return await withFreshSession(() =>
        method === "PATCH" ? api.patch(url, body) : api.post(url, body)
      );
    } catch (err: any) {
      setError(err?.message || t("common:errorGeneric"));
      return null;
    } finally {
      setBusy(false);
      await load({ clearError: false });
    }
  };

  const statusLabel = (status: string) => {
    if (status === "PENDING") return t("common:pending");
    if (status === "APPROVED") return t("common:approved");
    if (status === "REJECTED") return t("common:rejected");
    return status;
  };

  const revealParentCode = async (userId: string, expired = false) => {
    if (expired) {
      setRevealedCode(null);
      setCodeRevealUnavailable(false);
      return;
    }
    setDrawerBusy(true);
    try {
      const result = await withFreshSession(() =>
        api.post(`/api/users/${userId}/parent-access-code/reveal`)
      );
      const accessCode = result?.accessCode ? String(result.accessCode) : null;
      setRevealedCode(accessCode);
      setCodeRevealUnavailable(!accessCode);
    } catch (err: any) {
      setRevealedCode(null);
      setCodeRevealUnavailable(false);
      setError(err?.message || t("common:errorGeneric"));
    } finally {
      setDrawerBusy(false);
    }
  };

  const regenerateAccessCode = async (userId: string) => {
    const result = await runAction(`/api/users/${userId}/parent-access-code/regenerate`, "POST");
    if (result?.accessCode) {
      const code = String(result.accessCode);
      setNewCode(code);
      setCodeEmailed(Boolean(result.emailSent));
      setRevealedCode(code);
      setCodeRevealUnavailable(false);
      setCodeCopied(false);
      setSelectedParentId(userId);
    }
  };

  const copyAccessCode = async () => {
    if (!revealedCode) return;
    try {
      await navigator.clipboard.writeText(revealedCode);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      setError(p("copyFailed"));
    }
  };

  const selectedParent = parents.find((parent) => String(parent.id) === selectedParentId) ?? null;
  const sortedParents = React.useMemo(
    () =>
      [...parents].sort((a, b) =>
        String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base" })
      ),
    [parents]
  );
  const canRevealTemporaryPassword = hasCapabilityOrRole(
    capabilities,
    "action.users.reveal_temporary_password",
    ["SCHOOL_ADMIN", "PRINCIPAL", "REGISTRAR", "IT_ADMIN", "SUPER_ADMIN"],
    user?.role
  );
  const canResetSelectedPassword = canResetParentPassword(
    user ? { id: user.id, role: user.role, schoolId: school?.id } : null,
    {
      id: String(selectedParent?.id || ""),
      role: "PARENT",
      schoolId: school?.id,
    }
  );
  const canManageFamilyLinks =
    (user?.role === "SCHOOL_ADMIN" || user?.role === "REGISTRAR") &&
    hasCapability(capabilities, "action.parent_student_link.manage");

  const openParent = (parent: Row) => {
    setSelectedParentId(String(parent.id));
    setResetInput("");
    setMustChangePassword(true);
    setTemporaryPassword(null);
    setCopied(false);
    setRevealedCode(null);
    setCodeRevealUnavailable(false);
    setCodeCopied(false);
    setError(null);
    void revealParentCode(String(parent.id), Boolean(parent.accessCode?.expired));
  };

  const closeParent = () => {
    setSelectedParentId(null);
    setTemporaryPassword(null);
    setRevealedCode(null);
    setCodeRevealUnavailable(false);
    setCodeCopied(false);
    setError(null);
  };

  const openFamilyLinks = (parent: Row) => {
    if (!canManageFamilyLinks || !school?.id) return;
    setPreferredFamilyLinkParent({
      id: String(parent.id),
      name: String(parent.name || ""),
      email: String(parent.email || ""),
      isActive: parent.isActive !== false,
      schoolId: parent.schoolId ? String(parent.schoolId) : school.id,
    });
    closeParent();
    setFamilyLinksDrawerOpen(true);
  };

  const closeFamilyLinksDrawer = () => {
    setFamilyLinksDrawerOpen(false);
    setFamilyLinksConfirmOpen(false);
  };

  const copyTemporaryPassword = async () => {
    if (!temporaryPassword) return;
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(p("copyFailed"));
    }
  };

  const submitPasswordReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedParent || !school?.id) return;
    setDrawerBusy(true);
    setError(null);
    try {
      const password = resetInput.trim();
      const result = await api.post(`/api/users/${selectedParent.id}/parent-password/reset`, {
        ...(password ? { password } : {}),
        mustChangePassword,
      });
      setTemporaryPassword(String(result?.tempPassword || password || ""));
      setResetInput("");
      setCopied(false);
    } catch (err: any) {
      setError(err?.message || t("common:errorGeneric"));
    } finally {
      setDrawerBusy(false);
      await load();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{p("title")}</h1>
        <p className="mt-1 text-sm text-slate-500">{p("subtitle")}</p>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}
      {newCode && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">
          <p>{p("newCode", { code: newCode })}</p>
          {codeEmailed && <p className="mt-1 text-xs font-medium text-emerald-800">{p("codeEmailed")}</p>}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
            <Phone className="h-5 w-5 text-blue-600" aria-hidden />
            {p("requestsTitle")}
          </h2>
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
            {t("common:refresh")}
          </button>
        </div>

        {requests.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">
            {requestsLoading ? t("common:loading") : p("noRequests")}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[46rem] text-start text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-start text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 text-start">{p("parent")}</th>
                  <th className="py-2 text-start">{t("common:phone")}</th>
                  <th className="py-2 text-start">{p("status")}</th>
                  <th className="py-2 text-start">{p("requestedAt")}</th>
                  <th className="py-2 text-start">{t("common:actions")}</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((request) => (
                  <tr key={String(request.id)} className="border-b border-slate-100 last:border-0">
                    <td className="py-3">
                      <p className="font-semibold text-slate-800">{request.parentName}</p>
                      <p className="text-xs text-slate-500">{request.parentEmail}</p>
                    </td>
                    <td className="py-3 font-mono text-xs text-slate-600">{request.phoneHint || request.phoneE164}</td>
                    <td className="py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700">
                        {statusLabel(String(request.status))}
                      </span>
                    </td>
                    <td className="py-3 text-xs text-slate-500">{formatDate(request.requestedAt)}</td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy || request.status !== "VERIFIED"}
                          title={request.status !== "VERIFIED" ? p("verificationRequired") : undefined}
                          onClick={() =>
                            void runAction(
                              `/api/parent-phone-login-requests/${request.id}/approve`,
                              "POST"
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden />
                          {p("approve")}
                        </button>
                        <button
                          type="button"
                          disabled={busy || !["PENDING", "VERIFIED"].includes(String(request.status))}
                          onClick={() =>
                            void runAction(
                              `/api/parent-phone-login-requests/${request.id}/reject`,
                              "POST"
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                          {p("reject")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ListPagination
          total={requestTotal}
          page={requestPage}
          pageSize={requestPageSize}
          onPageChange={setRequestPage}
          onPageSizeChange={(size) => {
            setRequestPage(1);
            setRequestPageSize(size);
          }}
          className="mt-4"
        />
      </section>

      <section
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        aria-busy={parentLoading}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
            <UserRound className="h-5 w-5 text-blue-600" aria-hidden />
            {p("directoryTitle")}
          </h2>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2 sm:max-w-md">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") applySearch();
                }}
                placeholder={p("searchPlaceholder")}
                className="w-full rounded-xl border border-slate-200 py-2 ps-9 pe-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
              />
            </div>
            <button
              type="button"
              onClick={applySearch}
              disabled={parentLoading}
              className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
            >
              {t("common:search")}
            </button>
          </div>
        </div>

        {parents.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">
            {parentLoading ? t("common:loading") : p("noParents")}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[64rem] text-start text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 text-start">{p("parent")}</th>
                  <th className="py-2 text-start">{p("accessCode")}</th>
                  <th className="py-2 text-start">{p("temporaryPassword")}</th>
                  <th className="py-2 text-start">{p("phoneLogin")}</th>
                  <th className="py-2 text-start">{t("common:actions")}</th>
                </tr>
              </thead>
              <tbody>
                {sortedParents.map((parent) => (
                  <tr key={String(parent.id)} className="border-b border-slate-100 last:border-0">
                    <td className="py-3">
                      <p className="font-semibold text-slate-800">{parent.name}</p>
                      <p className="text-xs text-slate-500">{parent.email}</p>
                    </td>
                    <td className="py-3 font-mono text-xs text-slate-600">
                      {String(parent.id) === selectedParentId && revealedCode
                        ? revealedCode
                        : parent.accessCode?.codeHint || "—"}
                    </td>
                    <td className="py-3">
                      {parent.mustChangePassword ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-bold text-amber-700">
                            {p("passwordPending")}
                          </span>
                          {canRevealTemporaryPassword && (
                            <button
                              type="button"
                              title={p("viewTemporaryPassword")}
                              onClick={() =>
                                setRevealTarget({
                                  id: String(parent.id),
                                  name: parent.name,
                                  email: parent.email,
                                  role: "PARENT",
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-700 hover:bg-amber-100"
                            >
                              <KeyRound className="h-3.5 w-3.5" aria-hidden />
                              {p("viewTemporaryPassword")}
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-slate-500">
                          {p("passwordChanged")}
                        </span>
                      )}
                    </td>
                    <td className="py-3">
                      <p className="text-xs font-semibold text-slate-700">
                        {parent.phoneLogin ? parent.phoneLogin.phoneHint : "—"}
                      </p>
                      <p className="text-xs text-slate-500">
                        {parent.phoneLogin?.enabled ? p("enabled") : p("disabled")}
                      </p>
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => openParent(parent)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden />
                          {p("viewDetails")}
                        </button>
                        {canManageFamilyLinks && (
                          <button
                            type="button"
                            onClick={() => openFamilyLinks(parent)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                          >
                            <Link2 className="h-3.5 w-3.5" aria-hidden />
                            {p("familyLinksManage")}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              `/api/users/${parent.id}/parent-login/reset-lockout`,
                              "POST"
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                        >
                          <ShieldOff className="h-3.5 w-3.5" aria-hidden />
                          {p("resetLockout")}
                        </button>
                        <button
                          type="button"
                          disabled={
                            busy ||
                            !parent.phoneLogin ||
                            (!parent.phoneLogin.enabled && !parent.phoneLogin.verifiedAt)
                          }
                          title={
                            !parent.phoneLogin?.enabled && !parent.phoneLogin?.verifiedAt
                              ? p("phoneEnableRequiresVerified")
                              : undefined
                          }
                          onClick={() =>
                            void runAction(`/api/users/${parent.id}/parent-login`, "PATCH", {
                              enabled: !parent.phoneLogin?.enabled,
                            })
                          }
                          className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                        >
                          {parent.phoneLogin?.enabled ? p("phoneDisable") : p("phoneEnable")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ListPagination
          total={parentTotal}
          page={parentPage}
          pageSize={parentPageSize}
          onPageChange={setParentPage}
          onPageSizeChange={(size) => {
            setParentPage(1);
            setParentPageSize(size);
          }}
          className="mt-4"
        />
      </section>

      <DetailDrawerShell
        open={Boolean(selectedParent)}
        onClose={closeParent}
        eyebrow={p("detailsEyebrow")}
        title={selectedParent?.name || ""}
        subtitle={selectedParent?.email || undefined}
        badge={
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold text-indigo-100">
            {p("parent")}
          </span>
        }
      >
        {selectedParent ? (
          <div className="space-y-7">
            <section>
              <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">
                {p("detailsTitle")}
              </h3>
              <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                <DetailItem label={t("common:name")} value={selectedParent.name} />
                <DetailItem label={t("common:email")} value={selectedParent.email} />
                <DetailItem
                  label={p("accessCode")}
                  value={
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono">
                        {revealedCode || selectedParent.accessCode?.codeHint || "—"}
                      </span>
                      {revealedCode && (
                        <Button type="button" size="compact" variant="secondary" onClick={() => void copyAccessCode()}>
                          {codeCopied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                          {codeCopied ? t("common:copied") : t("common:copy")}
                        </Button>
                      )}
                    </span>
                  }
                />
                <DetailItem label={p("issuedAt")} value={formatDate(selectedParent.accessCode?.issuedAt)} />
                <DetailItem label={p("expiresAt")} value={formatDate(selectedParent.accessCode?.expiresAt)} />
                <DetailItem label={p("lockedUntil")} value={formatDate(selectedParent.accessCode?.lockedUntil)} />
                <DetailItem
                  label={p("temporaryPassword")}
                  value={
                    selectedParent.mustChangePassword
                      ? p("passwordPending")
                      : p("passwordChanged")
                  }
                />
                <DetailItem label={p("phoneLogin")} value={selectedParent.phoneLogin?.phoneHint || "—"} />
                <DetailItem label={p("verifiedAt")} value={formatDate(selectedParent.phoneLogin?.verifiedAt)} />
                <DetailItem
                  label={p("status")}
                  value={
                    selectedParent.phoneLogin
                      ? selectedParent.phoneLogin.enabled
                        ? p("enabled")
                        : p("disabled")
                      : "—"
                  }
                />
              </dl>
              {!revealedCode && codeRevealUnavailable && (
                <p className="mt-3 text-xs text-slate-500">{p("codeRevealUnavailable")}</p>
              )}
              {selectedParent.accessCode?.expired && (
                <p className="mt-3 text-xs text-amber-600">{p("codeExpired")}</p>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 p-4">
              <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">
                {p("accessActionsTitle")}
              </h3>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="compact"
                  disabled={busy || drawerBusy}
                  onClick={() => void load()}
                >
                  {t("common:refresh")}
                </Button>
                {canManageFamilyLinks && (
                  <Button
                    type="button"
                    size="compact"
                    variant="secondary"
                    disabled={busy || drawerBusy}
                    onClick={() => openFamilyLinks(selectedParent)}
                  >
                    <Link2 className="h-4 w-4" aria-hidden />
                    {p("familyLinksManage")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="compact"
                  variant="secondary"
                  disabled={busy || drawerBusy || Boolean(selectedParent.accessCode?.expired)}
                  onClick={() =>
                    void revealParentCode(
                      String(selectedParent.id),
                      Boolean(selectedParent.accessCode?.expired)
                    )
                  }
                >
                  <Eye className="h-4 w-4" aria-hidden />
                  {p("revealCode")}
                </Button>
                <Button
                  type="button"
                  size="compact"
                  variant="secondary"
                  disabled={busy || drawerBusy}
                  onClick={() => void regenerateAccessCode(String(selectedParent.id))}
                >
                  <KeyRound className="h-4 w-4" aria-hidden />
                  {p("regenerate")}
                </Button>
                {canRevealTemporaryPassword && selectedParent.mustChangePassword && (
                  <Button
                    type="button"
                    size="compact"
                    variant="secondary"
                    disabled={busy || drawerBusy}
                    onClick={() =>
                      setRevealTarget({
                        id: String(selectedParent.id),
                        name: selectedParent.name,
                        email: selectedParent.email,
                        role: "PARENT",
                      })
                    }
                  >
                    <KeyRound className="h-4 w-4" aria-hidden />
                    {p("viewTemporaryPassword")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="compact"
                  variant="secondary"
                  disabled={busy || drawerBusy}
                  onClick={() =>
                    void runAction(
                      `/api/users/${selectedParent.id}/parent-login/reset-lockout`,
                      "POST"
                    )
                  }
                >
                  <ShieldOff className="h-4 w-4" aria-hidden />
                  {p("resetLockout")}
                </Button>
                <Button
                  type="button"
                  size="compact"
                  variant="secondary"
                  disabled={
                    busy ||
                    drawerBusy ||
                    !selectedParent.phoneLogin ||
                    (!selectedParent.phoneLogin.enabled && !selectedParent.phoneLogin.verifiedAt)
                  }
                  title={
                    !selectedParent.phoneLogin?.enabled && !selectedParent.phoneLogin?.verifiedAt
                      ? p("phoneEnableRequiresVerified")
                      : undefined
                  }
                  onClick={() =>
                    void runAction(`/api/users/${selectedParent.id}/parent-login`, "PATCH", {
                      enabled: !selectedParent.phoneLogin?.enabled,
                    })
                  }
                >
                  {selectedParent.phoneLogin?.enabled ? p("phoneDisable") : p("phoneEnable")}
                </Button>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 p-4">
              <h3 className="text-sm font-black uppercase tracking-wide text-slate-500">
                {p("resetPassword")}
              </h3>
              {!canResetSelectedPassword ? (
                <p className="mt-3 text-sm text-slate-500">{p("passwordResetForbidden")}</p>
              ) : temporaryPassword ? (
                <div role="status" className="mt-3 space-y-3">
                  <p className="text-sm font-medium text-slate-600">{p("temporaryPasswordHint")}</p>
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                    <code className="min-w-0 flex-1 break-all font-mono text-sm font-bold text-emerald-950">
                      {temporaryPassword}
                    </code>
                    <Button type="button" size="compact" variant="secondary" onClick={copyTemporaryPassword}>
                      {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                      {copied ? t("common:copied") : t("common:copy")}
                    </Button>
                    <Button
                      type="button"
                      size="compact"
                      onClick={() => {
                        setTemporaryPassword(null);
                        setError(null);
                      }}
                    >
                      {t("common:done")}
                    </Button>
                  </div>
                </div>
              ) : (
                <form id="parent-password-reset-form" onSubmit={submitPasswordReset} className="mt-3 space-y-4">
                  <div>
                    <label htmlFor="parent-password-reset-input" className="block text-sm font-bold text-slate-700">
                      {t("common:temporaryPassword")}
                    </label>
                    <input
                      id="parent-password-reset-input"
                      type="text"
                      value={resetInput}
                      onChange={(event) => setResetInput(event.target.value)}
                      placeholder={p("resetPasswordPlaceholder")}
                      autoComplete="new-password"
                      className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                    />
                    <p className="mt-1 text-xs text-slate-500">{p("resetPasswordHint")}</p>
                  </div>
                  <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={mustChangePassword}
                      onChange={(event) => setMustChangePassword(event.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    {p("mustChangePassword")}
                  </label>
                  <Button type="submit" loading={drawerBusy} disabled={busy}>
                    {p("resetPassword")}
                  </Button>
                </form>
              )}
            </section>
          </div>
        ) : null}
      </DetailDrawerShell>

      {familyLinksDrawerOpen && canManageFamilyLinks && school?.id ? (
        <DetailDrawerShell
          open={familyLinksDrawerOpen}
          onClose={closeFamilyLinksDrawer}
          eyebrow={p("familyLinksManage")}
          title={p("familyLinksTitle")}
          subtitle={p("familyLinksSubtitle")}
          headerLead={<Link2 className="h-8 w-8 text-indigo-300" aria-hidden />}
          bodyClassName="p-4 sm:p-6"
          layerClass="z-[110]"
          suspendA11y={familyLinksConfirmOpen}
        >
          <FamilyLinks
            schoolId={school.id}
            preferredParent={preferredFamilyLinkParent}
            onModalStateChange={setFamilyLinksConfirmOpen}
          />
        </DetailDrawerShell>
      ) : null}

      <TemporaryPasswordRevealModal
        open={Boolean(revealTarget)}
        target={revealTarget}
        onClose={() => setRevealTarget(null)}
      />
    </div>
  );
}
