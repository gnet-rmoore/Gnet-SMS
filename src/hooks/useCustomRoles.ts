import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuthStore } from "../store/authStore";
import { roleAccessApi, type CustomRole } from "../features/role-access/api";

const cache = new Map<string, CustomRole[]>();
const inflight = new Map<string, Promise<CustomRole[]>>();

function loadCustomRoles(schoolId: string): Promise<CustomRole[]> {
  const pending = inflight.get(schoolId);
  if (pending) return pending;
  const request = roleAccessApi
    .listCustomRoles(schoolId)
    .then((res) => {
      const roles = Array.isArray(res?.roles) ? res.roles : [];
      cache.set(schoolId, roles);
      return roles;
    })
    .finally(() => {
      inflight.delete(schoolId);
    });
  inflight.set(schoolId, request);
  return request;
}

/**
 * School-defined custom roles, shared across role selectors (staff create/edit,
 * filters, announcement/document audiences, security policy).
 */
export function useCustomRoles() {
  const schoolId = useAuthStore((s) => s.school?.id);
  const [customRoles, setCustomRoles] = useState<CustomRole[]>(() =>
    schoolId ? cache.get(schoolId) ?? [] : []
  );
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!schoolId) {
      setCustomRoles([]);
      return;
    }
    const cached = cache.get(schoolId);
    if (cached) setCustomRoles(cached);

    let cancelled = false;
    loadCustomRoles(schoolId)
      .then((roles) => {
        if (!cancelled) setCustomRoles(roles);
      })
      .catch(() => {
        /* Caller may not be allowed to list roles; keep built-in selectors. */
      });
    return () => {
      cancelled = true;
    };
  }, [schoolId, nonce]);

  const reload = useCallback(() => {
    if (schoolId) cache.delete(schoolId);
    setNonce((n) => n + 1);
  }, [schoolId]);

  return useMemo(
    () => ({
      customRoles,
      activeCustomRoles: customRoles.filter((role) => role.isActive),
      reload,
    }),
    [customRoles, reload]
  );
}
