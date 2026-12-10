import React, { useEffect, useMemo, useState } from "react";
import { Lock, Pencil, Plus, RotateCcw, Save, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../store/authStore";
import { invalidateCustomRolesCache } from "../../hooks/useCustomRoles";
import { ASSIGNABLE_SCHOOL_ROLES, CUSTOM_ROLE_VALUE_PREFIX, schoolRoleLabel } from "../../lib/roleAccess";
import { fieldInput, fieldLabel } from "../academics-shared/FeatureModalShell";
import { confirmAction } from "../../lib/swal";
import { PERMISSIONS_CATALOG } from "../../i18n/catalogs/permissions";
import { DetailDrawerShell } from "../../components/ui/DetailDrawerShell";
import {
  roleAccessApi,
  type CapabilityDef,
  type CapabilityOverride,
  type CustomRole,
  type RoleCapabilityMatrix,
} from "./api";

type Props = {
  showToast: (msg: string, kind?: "success" | "error" | "info") => void;
};

type RoleForm = {
  id: string | null;
  name: string;
  description: string;
  permissions: Set<string>;
  isActive: boolean;
};

const CUSTOM_ROLE_VALUE = CUSTOM_ROLE_VALUE_PREFIX;

type DrawerState = {
  open: boolean;
  onClose: () => void;
};

type PermissionItem = { key: string; label: string };

/** Searchable capability picker shared by the inline and drawer role forms. */
function PermissionPicker({
  groups,
  selected,
  onToggle,
  disabled,
}: {
  groups: Array<[string, PermissionItem[]]>;
  selected: Set<string>;
  onToggle: (key: string) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = React.useState("");
  const normalized = query.trim().toLowerCase();
  const filtered = groups
    .map(
      ([category, items]) =>
        [
          category,
          items.filter(
            (item) =>
              !normalized ||
              item.label.toLowerCase().includes(normalized) ||
              item.key.toLowerCase().includes(normalized)
          ),
        ] as [string, PermissionItem[]]
    )
    .filter(([, items]) => items.length > 0);

  return (
    <div className="space-y-2">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search actions and features…"
        className={fieldInput}
        disabled={disabled}
      />
      <div className="max-h-64 overflow-y-auto pr-1 space-y-3">
        {filtered.map(([category, items]) => {
          const allSelected = items.every((item) => selected.has(item.key));
          return (
            <div key={category}>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {category}
                </p>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    items.forEach((item) => {
                      const on = selected.has(item.key);
                      if (allSelected ? on : !on) onToggle(item.key);
                    })
                  }
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
                >
                  {allSelected ? "Clear" : "Select all"}
                </button>
              </div>
              <div className="space-y-1.5">
                {items.map((p) => (
                  <label
                    key={p.key}
                    className="flex items-start gap-3 p-2 rounded-xl border border-slate-100 bg-white cursor-pointer hover:border-indigo-200"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      checked={selected.has(p.key)}
                      disabled={disabled}
                      onChange={() => onToggle(p.key)}
                    />
                    <div className="min-w-0">
                      <span className="text-sm font-bold text-slate-900">{p.label}</span>
                      <p className="text-xs text-slate-500">{p.key}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          );
        })}
        {filtered.length === 0 ? (
          <p className="text-xs text-slate-500">No actions match “{query}”.</p>
        ) : null}
      </div>
    </div>
  );
}

export function CustomizeRolesPanel({ showToast }: Props) {
  const { t } = useTranslation(["pages", "common"]);
  const { school, setAuth, setCapabilities } = useAuthStore();
  const [matrix, setMatrix] = useState<RoleCapabilityMatrix | null>(null);
  const [role, setRole] = useState("PRINCIPAL");
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [roleForm, setRoleForm] = useState<RoleForm | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  const [deletingRoleId, setDeletingRoleId] = useState<string | null>(null);
  const [customRoles, setCustomRoles] = useState<CustomRole[]>([]);
  const [drawer, setDrawer] = useState<DrawerState>({ open: false, onClose: () => {} });

  const refreshCustomRoles = async () => {
    if (!school?.id) return;
    const res = await roleAccessApi.listCustomRoles(school.id).catch(() => null);
    if (res && Array.isArray(res.roles)) setCustomRoles(res.roles);
  };

  const load = async () => {
    if (!school?.id) return;
    setLoading(true);
    try {
      const [m, rolesRes] = await Promise.all([
        roleAccessApi.getCapabilityMatrix(school.id),
        roleAccessApi.listCustomRoles(school.id).catch(() => ({ roles: [] })),
      ]);
      setMatrix(m);
      setCustomRoles(Array.isArray(rolesRes?.roles) ? rolesRes.roles : []);
      const effective = m.roles[role]?.effective || [];
      setDraft(new Set(effective));
    } catch (e: any) {
      showToast(e?.message || t("roleAccess.toast.loadCapabilitiesFailed"), "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [school?.id]);

  useEffect(() => {
    if (!matrix || role.startsWith(CUSTOM_ROLE_VALUE)) return;
    setDraft(new Set(matrix.roles[role]?.effective || []));
  }, [role, matrix]);

  const catalogByCategory = useMemo(() => {
    const map = new Map<string, CapabilityDef[]>();
    for (const c of matrix?.catalog || []) {
      const list = map.get(c.category) || [];
      list.push(c);
      map.set(c.category, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [matrix]);

  // Actions + sidebar features that can be granted to a custom role.
  const rolePermissionGroups = useMemo(() => {
    const map = new Map<string, { key: string; label: string }[]>();
    const seen = new Set<string>();
    const add = (key: string, label: string, category: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      const list = map.get(category) || [];
      list.push({ key, label });
      map.set(category, list);
    };
    for (const c of matrix?.catalog || []) add(c.key, c.label, c.category);
    for (const p of PERMISSIONS_CATALOG) add(p.key, p.label, "Additional permissions");
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [matrix]);

  // --- Custom role create/edit form state ---
  const openNewRole = () =>
    setRoleForm({ id: null, name: "", description: "", permissions: new Set<string>(), isActive: true });

  const closeRoleForm = () => {
    if (savingRole) return;
    setDrawer({ open: false, onClose: () => {} });
    if (role.startsWith(CUSTOM_ROLE_VALUE)) setRole("PRINCIPAL");
    setRoleForm(null);
  };

  const openEditRole = (r: CustomRole) => {
    const customRoleValue = `${CUSTOM_ROLE_VALUE}${r.id}`;
    setRole(customRoleValue);
    // Load the role's current values - an empty form made editing impossible.
    setRoleForm({
      id: r.id,
      name: r.name,
      description: r.description || "",
      permissions: new Set(Array.isArray(r.permissions) ? r.permissions : []),
      isActive: r.isActive !== false,
    });
    setDrawer({ open: true, onClose: closeRoleForm });
  };

  const toggleRolePermission = (key: string) => {
    setRoleForm((prev) => {
      if (!prev) return prev;
      const next = new Set(prev.permissions);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...prev, permissions: next };
    });
  };

  const submitRoleForm = async () => {
    if (!school?.id || !roleForm) return;
    const name = roleForm.name.trim();
    if (!name) {
      showToast("Role name is required.", "error");
      return;
    }
    if (roleForm.permissions.size === 0) {
      showToast("Select at least one action or feature for this role.", "error");
      return;
    }
    setSavingRole(true);
    try {
      const payload = {
        name,
        description: roleForm.description.trim(),
        permissions: Array.from(roleForm.permissions),
        isActive: roleForm.isActive,
      };
      if (roleForm.id) {
        await roleAccessApi.updateCustomRole(school.id, roleForm.id, payload);
        showToast(`Custom role "${name}" updated.`);
      } else {
        await roleAccessApi.createCustomRole(school.id, payload);
        showToast(`Custom role "${name}" created.`);
      }
      if (role.startsWith(CUSTOM_ROLE_VALUE)) setRole("PRINCIPAL");
      setRoleForm(null);
      invalidateCustomRolesCache(school.id);
      await refreshCustomRoles();
    } catch (e: any) {
      showToast(
        e?.message ||
          (roleForm.id ? "Failed to update custom role." : "Failed to create custom role."),
        "error"
      );
    } finally {
      setSavingRole(false);
    }
  };

  const deleteCustomRole = async (r: CustomRole) => {
    if (!school?.id) return;
    const ok = await confirmAction({
      title: "Delete custom role?",
      text: `"${r.name}" will be removed from this school. If it is assigned to anyone, reassign those users first.`,
      confirmText: "Delete",
    });
    if (!ok) return;
    setDeletingRoleId(r.id);
    try {
      await roleAccessApi.deleteCustomRole(school.id, r.id);
      showToast(`Custom role "${r.name}" deleted.`);
      if (roleForm?.id === r.id) setRoleForm(null);
      if (role === `${CUSTOM_ROLE_VALUE}${r.id}`) setRole("PRINCIPAL");
      invalidateCustomRolesCache(school.id);
      await refreshCustomRoles();
    } catch (e: any) {
      showToast(e?.message || "Failed to delete custom role.", "error");
    } finally {
      setDeletingRoleId(null);
    }
  };

  const selectedCustomRole = useMemo(
    () => customRoles.find((r) => `${CUSTOM_ROLE_VALUE}${r.id}` === role) || null,
    [customRoles, role]
  );

  const handleRoleChange = (value: string) => {
    setRole(value);
    if (value.startsWith(CUSTOM_ROLE_VALUE)) {
      const next = customRoles.find((r) => `${CUSTOM_ROLE_VALUE}${r.id}` === value);
      if (next) openEditRole(next);
    } else {
      setRoleForm(null);
    }
  };

  // --- New / edit role form (rendered inside drawer when editing a custom role) ---
  const roleFormView = roleForm ? (
    <div className="rounded-2xl border border-indigo-300 bg-indigo-50 p-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 className="font-bold text-sm text-indigo-700">
          {roleForm.id ? "Edit custom role" : "Create custom role"}
        </h3>
        <span className="text-xs font-bold text-indigo-700">
          {roleForm.permissions.size} selected
        </span>
      </div>
      <div className="space-y-3">
        <div>
          <label className={fieldLabel}>Role name</label>
          <input
            className={`${fieldInput} mt-1.5`}
            value={roleForm.name}
            onChange={(e) => setRoleForm((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
            disabled={savingRole}
            placeholder="e.g. Exam Invigilator"
          />
        </div>
        <div>
          <label className={fieldLabel}>Description</label>
          <input
            className={`${fieldInput} mt-1.5`}
            value={roleForm.description}
            onChange={(e) =>
              setRoleForm((prev) => (prev ? { ...prev, description: e.target.value } : prev))
            }
            disabled={savingRole}
            placeholder="Optional description"
          />
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-indigo-100 bg-white px-3 py-2">
          <input
            id="custom-role-active"
            type="checkbox"
            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            checked={roleForm.isActive}
            disabled={savingRole}
            onChange={(e) =>
              setRoleForm((prev) => (prev ? { ...prev, isActive: e.target.checked } : prev))
            }
          />
          <label htmlFor="custom-role-active" className="text-sm font-bold text-slate-800">
            Active
            <span className="block text-xs font-medium text-slate-500">
              Inactive roles stay in the list but are hidden from role pickers.
            </span>
          </label>
        </div>
        <div>
          <label className={fieldLabel}>Actions, features & scope</label>
          <p className="text-xs text-slate-500 mb-2">
            Choose any actions and sidebar features this role should unlock. Select at least one.
          </p>
          <PermissionPicker
            groups={rolePermissionGroups}
            selected={roleForm.permissions}
            onToggle={toggleRolePermission}
            disabled={savingRole}
          />
        </div>
        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={closeRoleForm}
            className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-700"
            disabled={savingRole}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submitRoleForm()}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 text-sm font-bold"
            disabled={savingRole || !roleForm.name.trim() || roleForm.permissions.size === 0}
          >
            {savingRole ? "Saving…" : roleForm.id ? "Save changes" : "Create role"}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const locked = useMemo(() => {
    if (role !== "SCHOOL_ADMIN") return new Set<string>();
    return new Set(matrix?.lockedKeysForSchoolAdmin || []);
  }, [matrix, role]);

  const dirty = useMemo(() => {
    if (!matrix || role.startsWith(CUSTOM_ROLE_VALUE)) return false;
    const effective = new Set(matrix.roles[role]?.effective || []);
    if (effective.size !== draft.size) return true;
    for (const k of draft) if (!effective.has(k)) return true;
    return false;
  }, [matrix, role, draft]);

  const defaults = useMemo(
    () => new Set(matrix?.roles[role]?.defaults || []),
    [matrix, role]
  );

  const toggle = (key: string) => {
    if (locked.has(key)) return;
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const resetToDefaults = async () => {
    const ok = await confirmAction({
      title: t("roleAccess.confirm.resetDefaultsTitle"),
      text: t("roleAccess.confirm.resetDefaultsText", { role: schoolRoleLabel(role) }),
      confirmText: t("common:reset"),
    });
    if (!ok) return;
    setDraft(new Set(defaults));
  };

  const save = async () => {
    if (!school?.id || !matrix) return;
    const ok = await confirmAction({
      title: t("roleAccess.confirm.saveCapabilitiesTitle", { role: schoolRoleLabel(role) }),
      text: t("roleAccess.confirm.saveCapabilitiesText"),
      confirmText: t("roleAccess.confirm.saveCapabilitiesConfirm"),
    });
    if (!ok) return;

    setSaving(true);
    try {
      const overrides: CapabilityOverride[] = [];
      for (const c of matrix.catalog) {
        const on = draft.has(c.key);
        const wasDefault = defaults.has(c.key);
        if (on !== wasDefault) {
          overrides.push({ capabilityKey: c.key, allowed: on });
        }
      }
      const next = await roleAccessApi.saveRoleCapabilities(school.id, role, overrides);
      setMatrix(next);
      showToast(t("roleAccess.toast.capabilitiesUpdated", { role: schoolRoleLabel(role) }));

      try {
        const session = await roleAccessApi.refreshSession();
        setAuth(session.user as any, session.accessToken, session.school as any, session.capabilities);
        setCapabilities(session.capabilities);
      } catch {
        /* non-fatal */
      }
    } catch (e: any) {
      showToast(e?.message || t("roleAccess.toast.saveCapabilitiesFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-[32px] border border-slate-200 bg-white p-6 sm:p-8 shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.06)] space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <SlidersHorizontal className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
              Customize staff roles
            </h2>
          </div>
          <p className="text-sm text-slate-500 font-medium max-w-2xl">
            Every account type starts with platform defaults. Turn capabilities off or on for this
            school — or create a custom role with its own actions and features.
          </p>
        </div>
        {!role.startsWith(CUSTOM_ROLE_VALUE) ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void resetToDefaults()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:border-slate-300"
            >
              <RotateCcw className="w-4 h-4" />
              Reset defaults
            </button>
            <button
              type="button"
              disabled={saving || loading || !dirty}
              onClick={() => void save()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold"
            >
              <Save className="w-4 h-4" />
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-end justify-between">
        <div className="max-w-sm w-full">
          <label className={fieldLabel}>Role to customize</label>
          <select
            className={`${fieldInput} mt-1.5`}
            value={role}
            disabled={loading || saving}
            onChange={(e) => handleRoleChange(e.target.value)}
          >
            {ASSIGNABLE_SCHOOL_ROLES.map((r) => (
              <option key={r} value={r}>
                {schoolRoleLabel(r)}
              </option>
            ))}
            {customRoles.length > 0 ? (
              <optgroup label="Custom roles">
                {customRoles.map((r) => (
                  <option key={r.id} value={`${CUSTOM_ROLE_VALUE}${r.id}`}>
                    {r.name}
                    {r.isActive ? "" : " (inactive)"}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </div>
        <button
          type="button"
          onClick={openNewRole}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50 text-sm font-bold text-indigo-700 hover:bg-indigo-100"
        >
          <Plus className="w-4 h-4" />
          New custom role
        </button>
      </div>

      {roleFormView && !drawer.open}

      {role.startsWith(CUSTOM_ROLE_VALUE) && drawer.open ? (
        <DetailDrawerShell
          open={drawer.open}
          onClose={drawer.onClose}
          title={roleForm?.id ? "Edit custom role" : "Create custom role"}
          subtitle={roleForm?.id ? `Editing “${roleForm.name}”` : "Create a new custom role for your school"}
        >
          <div className="p-6 sm:p-8">
            <div className="space-y-4">
              <div>
                <label className={fieldLabel}>Role name</label>
                <input
                  className={`${fieldInput} mt-1.5`}
                  value={roleForm?.name || ""}
                  onChange={(e) =>
                    setRoleForm((prev) => (prev ? { ...prev, name: e.target.value } : prev))
                  }
                  disabled={savingRole}
                  placeholder="e.g. Exam Invigilator"
                />
              </div>
              <div>
                <label className={fieldLabel}>Description</label>
                <input
                  className={`${fieldInput} mt-1.5`}
                  value={roleForm?.description || ""}
                  onChange={(e) =>
                    setRoleForm((prev) => (prev ? { ...prev, description: e.target.value } : prev))
                  }
                  disabled={savingRole}
                  placeholder="Optional description"
                />
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-indigo-100 bg-white px-3 py-2">
                <input
                  id="custom-role-active"
                  type="checkbox"
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  checked={roleForm?.isActive ?? true}
                  disabled={savingRole}
                  onChange={(e) =>
                    setRoleForm((prev) =>
                      prev ? { ...prev, isActive: e.target.checked } : prev
                    )
                  }
                />
                <label htmlFor="custom-role-active" className="text-sm font-bold text-slate-800">
                  Active
                  <span className="block text-xs font-medium text-slate-500">
                    Inactive roles stay in the list but are hidden from role pickers.
                  </span>
                </label>
              </div>
              <div>
                <label className={fieldLabel}>Actions, features & scope</label>
                <p className="text-xs text-slate-500 mb-2">
                  Choose any actions and sidebar features this role should unlock. Select at least one.
                </p>
                {roleForm ? (
                  <PermissionPicker
                    groups={rolePermissionGroups}
                    selected={roleForm.permissions}
                    onToggle={toggleRolePermission}
                    disabled={savingRole}
                  />
                ) : null}
              </div>
              <div className="flex gap-3 justify-end">
                <button
                  type="button"
                  onClick={closeRoleForm}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-700"
                  disabled={savingRole}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void submitRoleForm()}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 text-sm font-bold"
                  disabled={savingRole || !roleForm?.name?.trim() || roleForm?.permissions.size === 0}
                >
                  {savingRole ? "Saving…" : roleForm?.id ? "Save changes" : "Create role"}
                </button>
              </div>
            </div>
          </div>
        </DetailDrawerShell>
      ) : null}

      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">Custom roles</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Active custom roles can be assigned to staff. Edit their actions, features, or
              active state here; delete only roles that are no longer assigned.
            </p>
          </div>
          <span className="text-xs font-bold text-slate-500">{customRoles.length}</span>
        </div>
        {customRoles.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No custom roles yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {customRoles.map((r) => {
              const permissions = Array.isArray(r.permissions) ? r.permissions : [];
              const isDeleting = deletingRoleId === r.id;
              return (
                <li key={r.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{r.name}</p>
                    {r.description ? (
                      <p className="text-xs text-slate-500 truncate">{r.description}</p>
                    ) : null}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {permissions.slice(0, 8).map((p) => (
                        <span
                          key={p}
                          className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded"
                        >
                          {p}
                        </span>
                      ))}
                      {permissions.length > 8 ? (
                        <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                          +{permissions.length - 8} more
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="shrink-0 flex items-center gap-2">
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        r.isActive ? "text-emerald-700 bg-emerald-50" : "text-slate-500 bg-slate-100"
                      }`}
                    >
                      {r.isActive ? "Active" : "Inactive"}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditRole(r)}
                      disabled={savingRole || isDeleting}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50"
                      aria-label={`Edit ${r.name}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteCustomRole(r)}
                      disabled={savingRole || isDeleting}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      aria-label={`Delete ${r.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isDeleting ? "Deleting…" : "Delete"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}