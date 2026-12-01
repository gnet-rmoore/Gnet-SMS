import { readFileSync } from "node:fs";
import { createAssert } from "./helpers/assert.ts";
import {
  DEFAULT_IDENTITY_NUMBER_GENERATION,
  formatIdentityNumber,
  getIdentityNumberRule,
  isIdentityNumberCounterOverflow,
  normalizeSuppliedIdentityNumber,
  parseIdentityNumberGeneration,
  parseIdentityNumberKind,
  serializeIdentityNumberGeneration,
  validateIdentityNumberGeneration,
  validateIdentityNumberRule,
} from "../services/identity/src/lib/identityNumberGeneration.ts";
import {
  canManageIdentityNumberRules,
  isStaffIdentityRole,
} from "../services/identity/src/lib/roleChange.ts";
import {
  DEFAULT_IDENTITY_NUMBER_RULES,
  formatIdentityNumber as formatFrontendIdentityNumber,
  parseIdentityNumberRules,
  validateIdentityNumberRules,
} from "../src/lib/identityNumberGeneration.ts";

const { assert, summary } = createAssert();

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

assert(
  DEFAULT_IDENTITY_NUMBER_GENERATION.student.start === 100000,
  "student numbering starts at 100000"
);
assert(
  getIdentityNumberRule(undefined, "STUDENT").start === DEFAULT_IDENTITY_NUMBER_GENERATION.student.start &&
    getIdentityNumberRule({ version: 1 }, "STAFF").start === DEFAULT_IDENTITY_NUMBER_GENERATION.staff.start,
  "missing backend rules resolve to complete defaults"
);
assert(
  getIdentityNumberRule(
    {
      version: 1,
      student: { prefix: "STU", start: 500, step: 1, padding: 4, suffix: "" },
      staff: DEFAULT_IDENTITY_NUMBER_GENERATION.staff,
    },
    "STUDENT"
  ).start === 500 &&
    getIdentityNumberRule(
      {
        version: 1,
        student: DEFAULT_IDENTITY_NUMBER_GENERATION.student,
        staff: { prefix: "EMP", start: 20, step: 2, padding: 4, suffix: "" },
      },
      "STAFF"
    ).start === 20,
  "uppercase identity kinds resolve their lowercase rule keys"
);
assert(
  formatIdentityNumber(DEFAULT_IDENTITY_NUMBER_GENERATION.staff, 7) === "EMP0007",
  "staff numbering formats with prefix and padding"
);
assert(
  formatIdentityNumber({ prefix: "STU", start: 1, step: 1, padding: 5, suffix: "" }, 42) === "STU00042",
  "number formatting supports custom rules"
);
assert(
  parseIdentityNumberGeneration({ student: { prefix: "bad prefix" } }).student.prefix === "",
  "invalid rule prefix falls back to default"
);
assert(
  parseIdentityNumberGeneration(
    JSON.stringify({ student: { prefix: "stu", start: 5, padding: 6 }, staff: { prefix: "emp" } })
  ).student.prefix === "STU",
  "stored rule JSON is parsed and normalized"
);
assert(
  serializeIdentityNumberGeneration(DEFAULT_IDENTITY_NUMBER_GENERATION) ===
    JSON.stringify(DEFAULT_IDENTITY_NUMBER_GENERATION),
  "rule serialization round-trips defaults"
);
assert(validateIdentityNumberGeneration(DEFAULT_IDENTITY_NUMBER_GENERATION) === null, "default rules validate");
assert(
  validateIdentityNumberGeneration({
    version: 1,
    student: { prefix: "", start: 1, step: 1, padding: 0, suffix: "" },
    staff: DEFAULT_IDENTITY_NUMBER_GENERATION.staff,
  }) !== null,
  "short generated IDs are rejected"
);
assert(normalizeSuppliedIdentityNumber(" stu-001 ") === "STU-001", "supplied IDs normalize to uppercase");
assert(normalizeSuppliedIdentityNumber("ab") === null, "short supplied IDs are rejected");
assert(parseIdentityNumberKind("staff") === "STAFF", "kind parser is case-insensitive");
assert(isIdentityNumberCounterOverflow(2_147_483_640, 10), "counter overflow is detected");
assert(
  validateIdentityNumberRule(
    { prefix: "EMP", start: 1_999_999_950, step: 100, padding: 4, suffix: "" },
    "STAFF"
  ) !== null,
  "rule validation rejects start plus step near the counter limit"
);
assert(
  parseIdentityNumberGeneration("").staff.padding === 4,
  "empty stored rules fall back to staff padding 4"
);
assert(
  parseIdentityNumberRules(undefined).student.start === DEFAULT_IDENTITY_NUMBER_RULES.student.start &&
    parseIdentityNumberRules(undefined).staff.start === DEFAULT_IDENTITY_NUMBER_RULES.staff.start,
  "missing frontend rules normalize to complete defaults"
);
assert(
  parseIdentityNumberRules(JSON.stringify(DEFAULT_IDENTITY_NUMBER_RULES)).staff.padding === 4,
  "frontend parses serialized rules without losing staff padding"
);
assert(
  validateIdentityNumberRules({
    ...DEFAULT_IDENTITY_NUMBER_RULES,
    student: { prefix: "STU", start: 1_999_999_950, step: 100, padding: 4, suffix: "" },
  }) !== null,
  "frontend rejects start plus step near the counter limit"
);

assert(isStaffIdentityRole("TEACHER"), "teacher is a staff identity role");
assert(isStaffIdentityRole("SCHOOL_ADMIN"), "school admin is a staff identity role");
assert(!isStaffIdentityRole("STUDENT"), "student is not a staff identity role");
assert(!isStaffIdentityRole("PARENT"), "parent is not a staff identity role");
assert(!isStaffIdentityRole("SUPER_ADMIN"), "super admin is not a school identity role");
assert(canManageIdentityNumberRules("SCHOOL_ADMIN"), "school admin can manage identity rules");
assert(canManageIdentityNumberRules("IT_ADMIN"), "IT admin can manage identity rules");
assert(!canManageIdentityNumberRules("PRINCIPAL"), "principal cannot manage identity rules");
assert(!canManageIdentityNumberRules("VPI"), "VPI cannot manage identity rules");

const identityService = read("../services/identity/src/services/idNumberService.ts");
assert(
  identityService.includes("getIdentityNumberRule(rules, kind)"),
  "identity allocation and status resolve rules before reading their fields"
);
assert(identityService.includes('previewOnly: true'), "status previews are never reserved");
assert(identityService.includes('schoolId_kind'), "counters are keyed by school and kind");
assert(identityService.includes('studentIdNumber: null'), "student backfill targets missing IDs");
assert(identityService.includes('employeeId: null'), "staff backfill targets missing IDs");
assert(
  identityService.includes('export async function withStudentIdRetry'),
  "student ID collisions are retried"
);
assert(
  identityService.includes('next: { lt: nextValue }'),
  "legacy counter mirror only advances forward"
);
assert(
  identityService.includes('studentIdCounter.create'),
  "legacy counter mirror creates a missing counter"
);
assert(
  identityService.includes('logSystemEvent(\n    "identity_numbers_backfilled"'),
  "backfill runs are audited"
);

const userService = read("../services/identity/src/services/userService.ts");
assert(userService.includes('withStudentIdRetry'), "single student creation retries ID collisions");
assert(userService.includes('allocateIdentityNumber(schoolId, "STAFF")'), "createStaff assigns a staff ID");
assert(userService.includes('needsStaffId = isStaffIdentityRole'), "role changes assign staff IDs");

const bulkImportService = read("../services/identity/src/services/bulkImportService.ts");
assert(bulkImportService.includes('allocateAvoidingUsed(schoolId, "STUDENT"'), "student import assigns IDs");
assert(bulkImportService.includes('allocateAvoidingUsed(schoolId, "STAFF"'), "staff import assigns IDs");
assert(bulkImportService.includes('withStudentIdRetry'), "student import retries ID collisions");

const rootSeed = read("../prisma/seed.ts");
assert(!rootSeed.includes('backfillIdentityNumbers'), "root seed does not use the identity Prisma client");

const gateway = read("../services/gateway/src/server.ts");
assert(
  gateway.includes('"identity-number-rules": "identity"'),
  "gateway routes identity rules to the identity service"
);

const schema = read("../services/identity/prisma/schema.prisma");
assert(schema.includes('identityNumberGeneration String?'), "school stores identity number rules");
assert(schema.includes('model IdentityNumberCounter'), "identity number counters are persisted");
assert(schema.includes('@@unique([schoolId, kind])'), "counter uniqueness is enforced");
const migration = read(
  "../services/identity/prisma/migrations/20261129130000_identity_number_generation/migration.sql"
);
assert(migration.includes('CREATE TYPE "identity"."IdentityNumberKind"'), "migration creates the enum");
assert(
  migration.includes('CREATE TABLE IF NOT EXISTS "identity"."IdentityNumberCounter"'),
  "migration creates counters"
);
assert(migration.includes("LEAST(GREATEST"), "migration clamps seeded counters to the Int column");
assert(
  migration.includes("regexp_replace(u.\"employeeId\""),
  "migration seeds staff counters above existing numeric staff IDs"
);

const schoolController = read("../services/identity/src/controllers/schoolController.ts");
assert(schoolController.includes('canManageIdentityNumberRules'), "school settings guard is enforced");
assert(schoolController.includes('getIdentityNumberStatus'), "status endpoint is implemented");
const schoolRoutes = read("../services/identity/src/routes/schoolRoutes.ts");
assert(schoolRoutes.includes('/identity-number-rules'), "identity rules route is registered");
assert(
  schoolRoutes.includes('requireRoles(["SCHOOL_ADMIN", "IT_ADMIN"])'),
  "identity rules route is restricted to admins"
);

const settingsApi = read("../src/features/settings/api.ts");
assert(settingsApi.includes('/identity-number-rules'), "settings API calls the status endpoint");
const settingsPage = read("../src/features/settings/Page.tsx");
assert(settingsPage.includes('"IDENTITY_NUMBERS"'), "settings tab is registered");
assert(settingsPage.includes('handleSaveIdentityNumbers'), "settings page saves identity rules");
assert(settingsPage.includes('!canManageFullSettings'), "unauthorized roles are redirected away");
const identityTab = read("../src/features/settings/components/IdentityNumberGenerationTab.tsx");
assert(identityTab.includes('settings.identityNumberTab.'), "tab uses translated labels");
assert(identityTab.includes('ruleKey(kind)'), "tab edits the lowercase student/staff rule keys");
assert(identityTab.includes('validateIdentityNumberRules'), "tab validates rules before saving");

const enCatalog = read("../src/i18n/catalogs/en.ts");
assert(enCatalog.includes('identityNumbers: "Identity numbers"'), "English tab label exists");
assert(enCatalog.includes('identityNumberTab: {'), "English tab copy exists");
assert(enCatalog.includes('counterOverflow:'), "English counter overflow validation copy exists");
for (const locale of ["ar", "de", "es", "fr", "hi", "zh-Hans"]) {
  const catalog = read(`../src/i18n/catalogs/locales/${locale}.ts`);
  assert(catalog.includes('"identityNumberTab"'), `${locale} locale has identity tab copy`);
  assert(catalog.includes('"saved"'), `${locale} locale has identity save toast copy`);
  assert(catalog.includes('"counterOverflow"'), `${locale} locale has overflow validation copy`);
}

assert(
  DEFAULT_IDENTITY_NUMBER_RULES.staff.prefix === "EMP",
  "frontend defaults match backend staff defaults"
);
assert(
  formatFrontendIdentityNumber(DEFAULT_IDENTITY_NUMBER_RULES.staff, 3) === "EMP0003",
  "frontend preview matches backend formatting"
);
assert(validateIdentityNumberRules(DEFAULT_IDENTITY_NUMBER_RULES) === null, "frontend defaults validate");
assert(
  validateIdentityNumberRules({
    ...DEFAULT_IDENTITY_NUMBER_RULES,
    student: { prefix: "A", start: 1, step: 1, padding: 0, suffix: "" },
  }) !== null,
  "frontend rejects short generated IDs"
);
assert(
  validateIdentityNumberRules({
    ...DEFAULT_IDENTITY_NUMBER_RULES,
    staff: { prefix: "EMP", start: 2_147_483_600, step: 100, padding: 4, suffix: "" },
  }) !== null,
  "frontend rejects out-of-range counter start"
);

const addStaffModal = read("../src/features/staff-management/components/AddStaffModal.tsx");
assert(
  addStaffModal.includes("employeeId?: string"),
  "add staff success can show a generated employee ID"
);
assert(
  addStaffModal.includes('t("pages:staff.employeeId")'),
  "add staff success labels the employee ID"
);
const staffManagementPage = read("../src/pages/School/StaffManagement.tsx");
assert(
  staffManagementPage.includes("employeeId?: string"),
  "staff creation response exposes the generated employee ID"
);

const packageJson = read("../package.json");
assert(packageJson.includes('"test:identity-numbers"'), "identity number test script is registered");

summary("identity-number-generation");
