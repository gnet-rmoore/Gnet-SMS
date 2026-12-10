import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuthStore } from "../store/authStore";
import { roleAccessApi, type CustomRole } from "../features/role-access/api";

const cache = new Map<string, CustomRole[]>();
const inflight = new Map<string, Promise<CustomRole[]>>();
const listeners = new Set<() => void>();
/** Bumped on invalidation so an old in-flight response cannot repopulate the cache. */
const versions = new Map<string, number>();

/**
 * Call after creating/updating/deleting a custom role so every mounted role
 * selector refetches instead of showing a stale list until a reload.
 */
export function invalidateCustomRolesCache(schoolId?: string) {
  if (schoolId) {
    versions.set(schoolId, (versions.get(schoolId) || 0) + 1);
    cache.delete(schoolId);
    inflight.delete(schoolId);
  } else {
    for (const id of cache.keys()) {
      versions.set(id, (versions.get(id) || 0) + 1);
    }
    cache.clear();
    inflight.clear();
  }
  for (const listener of listeners) listener();
}

function loadCustomRoles(schoolId: string): Promise<CustomRole[]> {
  const pending = inflight.get(schoolId);
  if (pending) return pending;
  const version = versions.get(schoolId) || 0;
  const request = roleAccessApi
    .listCustomRoles(schoolId)
    .then((res) => {
      const roles = Array.isArray(res?.roles) ? res.roles : [];
      // Drop the response if a role change happened while it was in flight.
      if ((versions.get(schoolId) || 0) === version) cache.set(schoolId, roles);
      return roles;
    })
    .finally(() => {
      if (inflight.get(schoolId) === request) inflight.delete(schoolId);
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
    const listener = () => setNonce((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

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
    invalidateCustomRolesCache(schoolId);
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
