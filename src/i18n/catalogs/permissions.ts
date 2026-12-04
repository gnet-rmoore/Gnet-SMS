/**
 * Permission catalog for the Roles & Access feature.
 * 
 * Centralized list of permission keys used by the frontend PermissionMatrix
 * and backend checkPermission service. Keeps sync between UI and auth logic.
 * 
 * Format: { key, label } where key is the canonical identifier used in
 * permissions JSONB arrays and backend checks.
 */
export const PERMISSIONS_CATALOG = [
  { key: "exams.schedule.view", label: "View exam schedules" },
  { key: "exams.schedule.manage", label: "Manage exam schedules" },
  { key: "students.roster.read", label: "View student roster" },
  { key: "students.roster.manage", label: "Manage student enrollments" },
  { key: "reports.generate", label: "Generate system reports" },
  { key: "finance.installments", label: "View/manage fee installments" },
  { key: "users.role.manage", label: "Manage user roles" },
  { key: "tenants.manage", label: "Manage tenants/schools" },
] as const;

/**
 * Type guard for permission keys.
 * Usage: `isPermissionKey(key)` narrows `string` to `PermissionKey`.
 */
export const isPermissionKey = (
  key: string
): key is PermissionKey =>
  PERMISSIONS_CATALOG.some((p) => p.key === key);

/**
 * Derived type from the catalog.
 */
export type PermissionKey = typeof PERMISSIONS_CATALOG[number]["key"];