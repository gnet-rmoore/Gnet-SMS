/**
 * Thin HTTP client to the Identity service for user name/email enrichment.
 */
import { createTtlCache } from "./ttlCache";

const IDENTITY_URL = process.env.IDENTITY_URL || process.env.MONOLITH_URL || "http://localhost:3011";
const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;
// Bulk lookup is the default (one request per 500 users). Set to "false" only
// for an identity deployment that predates /api/internal/users/bulk.
const BATCH_ENABLED = process.env.EXAM_IDENTITY_BATCH_ENABLED !== "false";
const CACHE_TTL_MS = Number(process.env.EXAM_IDENTITY_CACHE_TTL_MS) || 60_000;

function internalHeaders() {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (INTERNAL_TOKEN) headers["x-internal-token"] = INTERNAL_TOKEN;
  return headers;
}

type CacheEntry = { v: IdentityUserRef; exp: number };
const cache = new Map<string, CacheEntry>();
function getCached(id: string) {
  const e = cache.get(id);
  if (!e || Date.now() > e.exp) return null;
  return e.v;
}
function setCached(id: string, v: IdentityUserRef) {
  cache.set(id, { v, exp: Date.now() + CACHE_TTL_MS });
}

export type IdentityUserRef = {
  id: string;
  name: string;
  email: string;
  role?: string;
  schoolId?: string | null;
  studentIdNumber?: string | null;
  gradeLevelId?: string | null;
  stream?: string | null;
  gender?: string | null;
  isActive?: boolean;
  photoUrl?: string | null;
  signatureUrl?: string | null;
};

export async function getIdentityUser(id: string): Promise<IdentityUserRef | null> {
  try {
    const res = await fetch(`${IDENTITY_URL}/api/internal/users/${id}`, {
      headers: internalHeaders(),
    });
    if (res.status === 404) return null;
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function getIdentityUsersByIds(
  ids: string[]
): Promise<Map<string, IdentityUserRef>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, IdentityUserRef>();
  const missing: string[] = [];
  for (const id of unique) {
    const c = getCached(id);
    if (c) map.set(id, c);
    else missing.push(id);
  }
  if (missing.length === 0) return map;
  if (BATCH_ENABLED) {
    for (let i = 0; i < missing.length; i += 500) {
      const batch = missing.slice(i, i + 500);
      try {
        const res = await fetch(`${IDENTITY_URL}/api/internal/users/bulk`, {
          method: "POST",
          headers: { ...internalHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({ ids: batch }),
        });
        if (!res.ok) continue;
        const data: any = await res.json();
        const list: IdentityUserRef[] = data.users || [];
        for (const u of list) {
          map.set(u.id, u);
          setCached(u.id, u);
        }
      } catch {
        // This chunk falls through to the per-user fallback below.
      }
    }
  }
  const stillMissing = missing.filter((id) => !map.has(id));
  const CHUNK = 50;
  for (let i = 0; i < stillMissing.length; i += CHUNK) {
    const chunk = stillMissing.slice(i, i + CHUNK);
    await Promise.all(
      chunk.map(async (id) => {
        const u = await getIdentityUser(id);
        if (u) {
          map.set(id, u);
          setCached(id, u);
        }
      })
    );
  }
  return map;
}

export async function getIdentityUsersByRoles(
  schoolId: string,
  roles: string[]
): Promise<IdentityUserRef[]> {
  const cleaned = [...new Set(roles.map((r) => String(r || "").trim()).filter(Boolean))];
  if (!schoolId || cleaned.length === 0) return [];
  try {
    const qs = new URLSearchParams({ roles: cleaned.join(",") });
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/schools/${schoolId}/users?${qs}`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/** Returns false on a missing link or unavailable Identity service (fail closed). */
export async function assertParentLinked(parentId: string, studentId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/parents/${encodeURIComponent(parentId)}/students/${encodeURIComponent(studentId)}/assert-link`,
      { headers: internalHeaders() }
    );
    return res.status === 204;
  } catch {
    return false;
  }
}

export { assertTeacherClassAccess } from "./gradeAccess";

/** Linked parent ids for a student (Identity ParentStudent join). */
export async function getStudentParentIds(studentId: string): Promise<string[]> {
  try {
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/students/${encodeURIComponent(studentId)}/parents`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
      .map((row: any) => (typeof row === "string" ? row : row.parentId || row.id))
      .filter(Boolean) as string[];
  } catch {
    return [];
  }
}

export async function getSchoolGradebookConfig(schoolId: string): Promise<string | null> {
  const settings = await getSchoolStreamSettings(schoolId);
  return settings.gradebookConfig;
}

export type SchoolStreamSettings = {
  enforcement: boolean;
  gradebookConfig: string | null;
};

const streamSettingsCache = createTtlCache<string, SchoolStreamSettings>({
  // Short TTL: there is no cross-service invalidation when Settings changes.
  ttlMs: 5_000,
  maxEntries: 200,
});

/** Gradebook structure document + Arts/Science enforcement flag. */
export async function getSchoolStreamSettings(
  schoolId: string
): Promise<SchoolStreamSettings> {
  return streamSettingsCache.getOrLoad(schoolId, async () => {
    try {
      const res = await fetch(
        `${IDENTITY_URL}/api/internal/schools/${encodeURIComponent(schoolId)}`,
        { headers: internalHeaders() }
      );
      if (!res.ok) return { enforcement: false, gradebookConfig: null };
      const school = await res.json();
      return {
        enforcement: Boolean(school?.streamEnforcement),
        gradebookConfig:
          typeof school?.gradebookConfig === "string" ? school.gradebookConfig : null,
      };
    } catch {
      return { enforcement: false, gradebookConfig: null };
    }
  });
}

export type SchoolLocality = {
  country: string | null;
  region: string | null;
  /** IANA zone of the school (wall-clock math for scheduling). */
  timezone: string | null;
  holidayEnabled: boolean;
  holidayTypes: string[] | null;
};

/** Residence locality + holiday display preferences for a school. */
export async function getSchoolLocality(schoolId: string): Promise<SchoolLocality | null> {
  try {
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/schools/${encodeURIComponent(schoolId)}`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return null;
    const school = await res.json();
    const holidayTypes = Array.isArray(school?.holidayTypes)
      ? school.holidayTypes.filter((t: unknown) => typeof t === "string")
      : null;
    return {
      country: typeof school?.country === "string" ? school.country : null,
      region: typeof school?.region === "string" ? school.region : null,
      timezone: typeof school?.timezone === "string" ? school.timezone : null,
      holidayEnabled: school?.holidayEnabled !== false,
      holidayTypes,
    };
  } catch {
    return null;
  }
}

/** Children linked to a parent (Identity ParentStudent join). */
export async function getParentChildren(parentId: string): Promise<{ id: string }[]> {
  try {
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/parents/${encodeURIComponent(parentId)}/children`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
      .map((row: any) => ({ id: typeof row === "string" ? row : row.id }))
      .filter((r) => r.id);
  } catch {
    return [];
  }
}

export type IdentityStudentRef = {
  id: string;
  name?: string;
  email?: string;
  gender?: string | null;
  gradeLevelId?: string | null;
  stream?: string | null;
  feeCohort?: string | null;
  isActive?: boolean;
};

export async function listIdentityStudents(schoolId: string): Promise<IdentityStudentRef[]> {
  const res = await fetch(`${IDENTITY_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/students`, {
    headers: internalHeaders(),
  });
  if (!res.ok) throw new Error(`Identity list students failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
}

export type IdentitySchoolUserRef = {
  id: string;
  name: string;
  email: string;
  role: string;
  schoolId?: string | null;
  gender?: string | null;
  isActive?: boolean;
};

/**
 * School-scoped student name search (records `q` filter). Identity caps the
 * result and reports `truncated` so the UI never pretends a partial list is
 * complete. Returns ids/names only - never an account enumeration payload.
 */
export async function searchIdentityStudents(
  schoolId: string,
  q: string,
  limit = 200
): Promise<{ ids: string[]; truncated: boolean }> {
  const query = String(q || "").trim();
  if (!schoolId || !query) return { ids: [], truncated: false };
  try {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/users/search?${params}`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return { ids: [], truncated: false };
    const data: any = await res.json();
    const ids = Array.isArray(data?.ids) ? data.ids.map(String).filter(Boolean) : [];
    return { ids, truncated: Boolean(data?.truncated) };
  } catch {
    return { ids: [], truncated: false };
  }
}

/**
 * Security policy of a school, read from the school row (never the JWT) so a
 * settings change applies immediately. `requireSecondGradeConfirm` defaults
 * to ON when the stored JSON predates the field.
 */
export async function getSchoolSecurityPolicy(
  schoolId: string
): Promise<{ requireSecondGradeConfirm: boolean }> {
  try {
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/schools/${encodeURIComponent(schoolId)}`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return { requireSecondGradeConfirm: true };
    const school: any = await res.json();
    let raw = school?.securityPolicy;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = null;
      }
    }
    return { requireSecondGradeConfirm: raw?.requireSecondGradeConfirm !== false };
  } catch {
    // Fail closed: if the policy cannot be read, keep the four-eyes control.
    return { requireSecondGradeConfirm: true };
  }
}

/** Active users of one school by role (teacher/staff directories). */
export async function listIdentityUsersByRoles(
  schoolId: string,
  roles: string[]
): Promise<IdentitySchoolUserRef[]> {
  const params = new URLSearchParams({ roles: roles.join(",") });
  const res = await fetch(
    `${IDENTITY_URL}/api/internal/schools/${encodeURIComponent(schoolId)}/users?${params}`,
    { headers: internalHeaders() }
  );
  if (!res.ok) {
    throw new Error(`Identity list users failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
}

export async function patchIdentityUserPlacement(
  userId: string,
  patch: { gradeLevelId?: string | null; feeCohort?: string | null }
): Promise<void> {
  const res = await fetch(`${IDENTITY_URL}/api/internal/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: internalHeaders(),
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error(`Identity patch user failed: ${res.status} ${await res.text()}`);
  }
}

export type IdentitySchoolRef = {
  id: string;
  name: string;
  slug?: string;
  logoUrl?: string | null;
  address?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  brandColor?: string | null;
  reportCardTemplate?: string | null;
  documentSignatories?: string | Record<string, unknown> | null;
};

/** School identity/letterhead fields for official documents. */
export async function getIdentitySchool(schoolId: string): Promise<IdentitySchoolRef | null> {
  try {
    const res = await fetch(
      `${IDENTITY_URL}/api/internal/schools/${encodeURIComponent(schoolId)}`,
      { headers: internalHeaders() }
    );
    if (!res.ok) return null;
    const school: any = await res.json();
    if (!school?.id) return null;
    return {
      id: school.id,
      name: school.name || "School",
      slug: school.slug,
      logoUrl: school.logoUrl ?? null,
      address: school.address ?? null,
      city: school.city ?? null,
      region: school.region ?? null,
      country: school.country ?? null,
      contactEmail: school.contactEmail ?? null,
      contactPhone: school.contactPhone ?? null,
      brandColor: school.brandColor ?? null,
      reportCardTemplate: school.reportCardTemplate ?? null,
      documentSignatories: school.documentSignatories ?? null,
    };
  } catch {
    return null;
  }
}
