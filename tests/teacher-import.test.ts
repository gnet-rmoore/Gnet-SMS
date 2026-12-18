/**
 * Teacher-only bulk import domain and wiring contract.
 * Run: npm run test:teacher-import
 */
import { readFileSync } from "node:fs";
import {
  teacherImportTemplateCsv,
  validateTeacherRows,
} from "../services/identity/src/domain/bulkImport.ts";
import {
  DEFAULT_SECURITY_POLICY,
  validatePasswordAgainstPolicy,
  type SecurityPolicy,
} from "../services/identity/src/lib/securityPolicy.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

const row = (overrides: Record<string, unknown> = {}) => ({
  name: "Jane Doe",
  email: "jane.doe@example.com",
  __sourceRow: 2,
  ...overrides,
});

{
  const result = validateTeacherRows({ rows: [row()], existingEmails: new Set() });
  assert(result.ok && result.canImport, "a clean teacher row is importable");
  assert(result.prepared[0].role === "TEACHER", "the prepared role is always TEACHER");
  assert(result.validCount === 1 && result.errorCount === 0, "preview counts a valid row");
  assert(
    result.warnings.some((warning) => warning.includes("generated when the import is committed")),
    "preview warns that credentials are generated on commit"
  );
}

{
  const password = validateTeacherRows({
    rows: [row({ role: "SCHOOL_ADMIN", staffRole: "PRINCIPAL", password: "weak" })],
    existingEmails: new Set(),
  });
  assert(password.ok, "uploaded role and password columns do not fail the row");
  assert(password.prepared[0].role === "TEACHER", "privileged uploaded roles are forced to TEACHER");
  assert(
    password.prepared[0].temporaryPassword !== "weak",
    "uploaded passwords are ignored in favor of a generated one"
  );
  assert(
    password.warnings.some((warning) => warning.includes("ignores the role column")),
    "a role column produces one warning"
  );
  assert(
    password.warnings.some((warning) => warning.includes("ignores the password column")),
    "a password column produces one warning"
  );
  assert(
    password.warnings.filter((warning) => warning.includes("ignores the role column")).length === 1,
    "ignored column warnings are emitted once, not per row"
  );
}

{
  const strict: SecurityPolicy = {
    ...DEFAULT_SECURITY_POLICY,
    passwordMinLength: 12,
    requireStrongPassword: true,
  };
  const result = validateTeacherRows({
    rows: [row(), row({ email: "second.user@example.com" })],
    existingEmails: new Set(),
    passwordPolicy: strict,
  });
  assert(result.ok, "generated passwords satisfy a strict school policy");
  assert(
    result.prepared.every(
      (prepared) => validatePasswordAgainstPolicy(prepared.temporaryPassword, strict) === null
    ),
    "every generated password passes validatePasswordAgainstPolicy"
  );
  assert(
    !JSON.stringify(result.rows).includes("temporaryPassword"),
    "preview rows never expose passwords"
  );
}

{
  const result = validateTeacherRows({
    rows: [row(), row({ email: "jane.doe@example.com", name: "Second Jane" })],
    existingEmails: new Set(),
  });
  assert(!result.ok && !result.canImport, "duplicate emails make the file uncommittable");
  assert(
    result.rows[1].errors.some((error) => error.includes("duplicate email in this file")),
    "duplicate email in the file is a row error"
  );
}

{
  const result = validateTeacherRows({
    rows: [row()],
    existingEmails: new Set(["jane.doe@example.com"]),
  });
  assert(
    result.rows[0].errors.some((error) => error === "email already exists"),
    "an existing global email is reported generically"
  );
}

{
  const result = validateTeacherRows({
    rows: [row({ employeeId: "EMP-2001" }), row({ email: "second@example.com", employeeId: "EMP-2001" })],
    existingEmails: new Set(),
  });
  assert(
    result.rows[1].errors.some((error) => error.includes("duplicate employeeId in this file")),
    "duplicate employee IDs in the file are row errors"
  );
  const existing = validateTeacherRows({
    rows: [row({ employeeId: "EMP-2001" })],
    existingEmails: new Set(),
    existingEmployeeIds: new Set(["EMP-2001"]),
  });
  assert(
    existing.rows[0].errors.some((error) => error.includes("employeeId already exists")),
    "an employee ID already used by the school is a row error"
  );
}

{
  const result = validateTeacherRows({
    rows: [
      row({ dob: "1990-04-12", joiningDate: "2026-01-15" }),
      row({ email: "second@example.com", dob: "12/04/1990" }),
    ],
    existingEmails: new Set(),
  });
  assert(!result.ok, "invalid dates prevent import");
  assert(
    result.rows[0].normalized?.dob === "1990-04-12" &&
      result.rows[0].normalized?.joiningDate === "2026-01-15",
    "valid ISO dates are normalized as YYYY-MM-DD"
  );
  assert(
    result.rows[1].errors.some((error) => error.includes("use YYYY-MM-DD")),
    "non-ISO dates are rejected"
  );
  const defaulted = validateTeacherRows({ rows: [row()], existingEmails: new Set() });
  assert(
    typeof defaulted.rows[0].normalized?.joiningDate === "string",
    "blank joiningDate defaults to today"
  );
}

{
  const tooMany = Array.from({ length: 1501 }, (_, index) =>
    row({ email: `teacher${index}@example.com`, employeeId: `EMP-${index}` })
  );
  const result = validateTeacherRows({ rows: tooMany, existingEmails: new Set() });
  assert(!result.ok && !result.canImport, "row cap makes the file uncommittable");
  assert(result.warnings.some((warning) => warning.includes("Maximum 1500 rows")), "row cap warns");
}

{
  const template = teacherImportTemplateCsv();
  const [header, example] = template.split("\n");
  assert(
    header === "name,email,employeeId,department,designation,phone,dob,gender,address,joiningDate",
    "teacher template has the fixed header"
  );
  assert(example.includes("jane.doe@example.com"), "teacher template includes one example row");
  assert(!header.includes("role") && !header.includes("password"), "teacher template omits role and password");
}

{
  const routes = readFileSync("services/identity/src/routes/userRoutes.ts", "utf8");
  assert(
    routes.includes('"/api/schools/:schoolId/teachers/import/template.csv"') &&
      routes.includes('"/api/schools/:schoolId/teachers/import/preview"') &&
      routes.includes('"/api/schools/:schoolId/teachers/import"'),
    "identity exposes all three teacher import routes"
  );
  const teacherRoutes = routes.slice(routes.indexOf("/api/schools/:schoolId/teachers/import/template.csv"));
  assert(
    teacherRoutes.includes("requireTenant") &&
      teacherRoutes.includes('requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPA", "SUPER_ADMIN"])') &&
      teacherRoutes.includes(
        'requireCapability("action.bulk_import.roster", ["SCHOOL_ADMIN", "PRINCIPAL", "VPA"])'
      ) &&
      teacherRoutes.includes("validateBody(teacherImportRequestSchema)"),
    "teacher routes require tenant, role, capability, and body validation"
  );

  const controller = readFileSync("services/identity/src/controllers/userController.ts", "utf8");
  assert(
    controller.includes("bulk_teachers_imported") &&
      controller.includes("bulk_teachers_import_failed") &&
      controller.includes("sanitizeImportFileName"),
    "teacher import audits success and failure with a sanitized file name"
  );
  const teacherController = controller.slice(controller.indexOf("async teacherImportTemplate"));
  assert(
    !teacherController.includes("temporaryPassword"),
    "teacher import controller never audits passwords"
  );

  const service = readFileSync("services/identity/src/services/bulkImportService.ts", "utf8");
  assert(
    service.includes("validateTeacherRows") &&
      service.includes("staffQuotaHeadroom(schoolId, tx)") &&
      // Cost 12 is the app-wide bcrypt standard (auth, MFA, API keys...).
      service.includes("bcrypt.hash(row.temporaryPassword, 12)") &&
      service.includes("mustChangePassword: true"),
    "teacher import validates, rechecks quota in the transaction, and pre-hashes passwords"
  );

  const schema = readFileSync("services/identity/src/validation/schemas.ts", "utf8");
  assert(schema.includes("teacherImportRequestSchema"), "teacher requests have a Zod schema");

  const gateway = readFileSync("services/gateway/src/server.ts", "utf8");
  assert(
    gateway.includes('teachers: "identity"') &&
      gateway.includes("(?:students|staff|teachers)\\/import"),
    "gateway routes teacher import to identity with the long timeout"
  );

  const entitlements = readFileSync("services/identity/src/lib/entitlementRules.ts", "utf8");
  assert(
    entitlements.includes("teachers\\/import") && entitlements.includes('feature: "bulk_import"'),
    "teacher import is gated by the bulk_import entitlement"
  );
}

{
  const modal = readFileSync("src/features/bulk-import/ImportRosterModal.tsx", "utf8");
  assert(modal.includes('kind: "student" | "staff" | "teacher"'), "modal supports teacher kind");
  assert(
    [
      "titleTeachers",
      "subtitleTeachers",
      "downloadTeacherTemplateHint",
      "confirmTitleTeacher",
      "confirmTextTeachers",
      "credentialsHintTeachers",
      "importedTeachers",
    ].every((key) => modal.includes(key)),
    "every teacher copy branch is explicit in the modal"
  );
  assert(modal.includes("${kind}-credentials-"), "teacher credentials use the shared CSV naming");

  const api = readFileSync("src/features/bulk-import/api.ts", "utf8");
  assert(
    ["previewTeachers", "importTeachers", "downloadTeacherTemplate"].every((name) => api.includes(name)),
    "SPA has teacher import API wrappers"
  );

  const page = readFileSync("src/pages/School/StaffManagement.tsx", "utf8");
  assert(
    page.includes("showTeacherImportModal") &&
      page.includes("canImportTeachers") &&
      page.includes('kind="teacher"') &&
      page.includes("bulkImportApi.importTeachers"),
    "Staff Management renders and wires the teacher import button and modal"
  );

  const catalogPaths = [
    "src/i18n/catalogs/en.ts",
    "src/i18n/catalogs/locales/ar.ts",
    "src/i18n/catalogs/locales/de.ts",
    "src/i18n/catalogs/locales/es.ts",
    "src/i18n/catalogs/locales/fr.ts",
    "src/i18n/catalogs/locales/hi.ts",
    "src/i18n/catalogs/locales/zh-Hans.ts",
  ];
  const keys = [
    "titleTeachers",
    "subtitleTeachers",
    "downloadTeacherTemplateHint",
    "importedTeachers",
    "confirmTitleTeacher",
    "confirmTextTeachers",
    "credentialsHintTeachers",
  ];
  for (const catalogPath of catalogPaths) {
    const catalog = readFileSync(catalogPath, "utf8");
    assert(
      keys.every((key) => catalog.includes(key)),
      `${catalogPath} contains all teacher import keys`
    );
  }
}

if (failed) {
  console.error(`\n${failed} assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll teacher-import tests passed.");
