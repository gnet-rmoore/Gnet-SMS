import { readFileSync } from "node:fs";
import {
  PARENT_STUDENT_LINK_CAPABILITY,
  PARENT_STUDENT_LINK_MAX_BATCH,
  PARENT_STUDENT_LINK_REASON_MAX,
  PARENT_STUDENT_LINK_ROLES,
  canManageParentStudentLinks,
  normalizeLinkReason,
  parentSchoolAssociationWhere,
  partitionRequestedIds,
} from "../services/identity/src/domain/parentStudentLink";
import {
  parentStudentLinkSchema,
  parentStudentUnlinkSchema,
} from "../services/identity/src/validation/schemas";
import {
  CAPABILITY_CATALOG as IDENTITY_CATALOG,
  DEFAULT_ROLE_CAPABILITIES as IDENTITY_DEFAULTS,
} from "../services/identity/src/lib/capabilities";
import {
  CAPABILITY_CATALOG as SPA_CATALOG,
  DEFAULT_ROLE_CAPABILITIES as SPA_DEFAULTS,
} from "../src/lib/capabilities";
import { createAssert } from "./helpers/assert";

const { assert, summary } = createAssert();
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

console.log("=========================================");
console.log(" PARENT-STUDENT LINK MANAGEMENT");
console.log("=========================================\n");

assert(PARENT_STUDENT_LINK_CAPABILITY === "action.parent_student_link.manage", "capability key is stable");
assert(
  PARENT_STUDENT_LINK_ROLES.length === 2 &&
    PARENT_STUDENT_LINK_ROLES.includes("SCHOOL_ADMIN") &&
    PARENT_STUDENT_LINK_ROLES.includes("REGISTRAR"),
  "only School Admin and Registrar roles are allowed"
);
assert(PARENT_STUDENT_LINK_MAX_BATCH === 50, "link batches are bounded");
assert(PARENT_STUDENT_LINK_REASON_MAX === 500, "unlink reason is bounded");

assert(
  canManageParentStudentLinks({ role: "SCHOOL_ADMIN", schoolId: "school-1" }, "school-1"),
  "school admin can manage links in their school"
);
assert(
  canManageParentStudentLinks({ role: "REGISTRAR", schoolId: "school-1" }, "school-1"),
  "registrar can manage links in their school"
);
assert(
  !canManageParentStudentLinks({ role: "PRINCIPAL", schoolId: "school-1" }, "school-1"),
  "principal cannot manage parent-student links"
);
assert(
  !canManageParentStudentLinks({ role: "IT_ADMIN", schoolId: "school-1" }, "school-1"),
  "IT admin cannot manage parent-student links"
);
assert(
  !canManageParentStudentLinks({ role: "SCHOOL_ADMIN", schoolId: "school-2" }, "school-1"),
  "cross-school link management is rejected"
);
assert(
  !canManageParentStudentLinks({ role: "REGISTRAR", schoolId: null }, "school-1"),
  "school association is required"
);

const association = parentSchoolAssociationWhere("school-1");
assert(
  association.OR.some((clause: any) => clause.schoolId === "school-1"),
  "parents assigned to the school are eligible"
);
assert(
  association.OR.some((clause: any) => clause.children?.some?.student?.schoolId === "school-1"),
  "parents linked to a student in the school are eligible"
);

assert(normalizeLinkReason("  wrong guardian  ") === "wrong guardian", "reason is trimmed");
assert(normalizeLinkReason("   ") === null, "blank reason is omitted");
assert(
  normalizeLinkReason("x".repeat(PARENT_STUDENT_LINK_REASON_MAX + 20))?.length ===
    PARENT_STUDENT_LINK_REASON_MAX,
  "reason is capped"
);

const partition = partitionRequestedIds(["a", "b", "c"], ["b"]);
assert(partition.existingIds.join(",") === "b", "existing ids are reported separately");
assert(partition.missingIds.join(",") === "a,c", "missing ids are reported separately");

const validLink = parentStudentLinkSchema.safeParse({
  parentId: "11111111-1111-4111-8111-111111111111",
  studentIds: ["22222222-2222-4222-8222-222222222222"],
});
assert(validLink.success, "valid link body is accepted");
const duplicateLink = parentStudentLinkSchema.safeParse({
  parentId: "11111111-1111-4111-8111-111111111111",
  studentIds: [
    "22222222-2222-4222-8222-222222222222",
    "22222222-2222-4222-8222-222222222222",
  ],
});
assert(!duplicateLink.success, "duplicate student ids are rejected");
const oversized = parentStudentLinkSchema.safeParse({
  parentId: "11111111-1111-4111-8111-111111111111",
  studentIds: Array.from({ length: PARENT_STUDENT_LINK_MAX_BATCH + 1 }, (_, index) =>
    `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
  ),
});
assert(!oversized.success, "oversized link batches are rejected");
const validUnlink = parentStudentUnlinkSchema.safeParse({
  parentId: "11111111-1111-4111-8111-111111111111",
  studentIds: ["22222222-2222-4222-8222-222222222222"],
  reason: "Linked to the wrong guardian",
});
assert(validUnlink.success, "valid unlink body is accepted");
const longReason = parentStudentUnlinkSchema.safeParse({
  parentId: "11111111-1111-4111-8111-111111111111",
  studentIds: ["22222222-2222-4222-8222-222222222222"],
  reason: "x".repeat(PARENT_STUDENT_LINK_REASON_MAX + 1),
});
assert(!longReason.success, "oversized unlink reasons are rejected");

const identityCapability = IDENTITY_CATALOG.find(
  (entry) => entry.key === PARENT_STUDENT_LINK_CAPABILITY
);
const spaCapability = SPA_CATALOG.find((entry) => entry.key === PARENT_STUDENT_LINK_CAPABILITY);
assert(Boolean(identityCapability), "Identity capability catalog includes link management");
assert(
  JSON.stringify(identityCapability) === JSON.stringify(spaCapability),
  "Identity and SPA capability entries stay in sync"
);
assert(
  JSON.stringify(IDENTITY_DEFAULTS) === JSON.stringify(SPA_DEFAULTS),
  "Identity and SPA default role capabilities stay in sync"
);
assert(
  IDENTITY_DEFAULTS.SCHOOL_ADMIN.includes(PARENT_STUDENT_LINK_CAPABILITY),
  "School Admin gets link management by default"
);
assert(
  IDENTITY_DEFAULTS.REGISTRAR.includes(PARENT_STUDENT_LINK_CAPABILITY),
  "Registrar gets link management by default"
);
for (const role of ["PRINCIPAL", "IT_ADMIN", "TEACHER", "PARENT", "STUDENT"]) {
  assert(
    !(IDENTITY_DEFAULTS[role] || []).includes(PARENT_STUDENT_LINK_CAPABILITY),
    `${role} does not get link management by default`
  );
}

const routes = read("services/identity/src/routes/parentAccessRoutes.ts");
assert(
  routes.includes("/api/schools/:schoolId/parent-student-links") &&
    routes.includes("/api/schools/:schoolId/parent-student-links/unlink"),
  "staff link and unlink routes are mounted"
);
assert(
  routes.includes("requireCapability(PARENT_STUDENT_LINK_CAPABILITY") &&
    routes.includes("requireRoles([...PARENT_STUDENT_LINK_ROLES])"),
  "link routes enforce both capability and strict role allowlist"
);
assert(
  !routes.includes("ADMIN_ROLES = PARENT_STUDENT_LINK_ROLES"),
  "link policy stays separate from broader parent access roles"
);

const service = read("services/identity/src/services/parentStudentLinkService.ts");
assert(service.includes("prisma.$transaction"), "link mutations run in a transaction");
assert(
  service.includes("tx.systemLog.create") &&
    service.includes("parent_student_link_created") &&
    service.includes("parent_student_link_removed"),
  "each changed pair writes durable audit rows inside the transaction"
);
assert(
  service.includes("tx.parentStudent.createManyAndReturn({") &&
    service.includes("skipDuplicates: true") &&
    service.includes("createdSet"),
  "duplicate link races are idempotent without false audit rows"
);
assert(
  service.includes(
    "beforeValue: data.removed ? JSON.stringify({ ...pair, reason: data.reason })"
  ),
  "unlink audit rows retain the optional reason"
);
assert(
  service.includes("Math.floor(rawPage)") && service.includes("Math.floor(rawPageSize)"),
  "pagination inputs are normalized to integers"
);
assert(!service.includes("ensureForStudent"), "staff linking does not provision all-parent access codes");
assert(!service.includes("ensureParentAccessCode"), "staff linking does not create credentials");
assert(service.includes("parentSchoolAssociationWhere"), "school association is verified server-side");
assert(service.includes("deleteMany({"), "unlink removes only explicit pairs");
assert(
  service.includes('orderBy: [{ isActive: "desc"'),
  "listCandidateParents orders active first"
);
assert(
  service.includes('parents: { some: { parentId } }'),
  "listCandidateStudents includes parent filter"
);

const controller = read("services/identity/src/controllers/parentStudentLinkController.ts");
assert(controller.includes("canManageParentStudentLinks"), "controller re-checks link management authority");
assert(controller.includes("listParentsForStudent"), "student-to-parent relationships are viewable");

const parentAccess = read("services/identity/src/services/parentAccessService.ts");
const drawerA11y = read("src/hooks/useDrawerA11y.ts");
const detailDrawer = read("src/components/ui/DetailDrawerShell.tsx");
const page = read("src/features/parent-access/Page.tsx");
const familyLinks = read("src/features/parent-access/FamilyLinks.tsx");
assert(
  parentAccess.includes("isActive: Boolean(parent.isActive)"),
  "parent directory exposes active state to the family-link drawer"
);
assert(
  drawerA11y.includes("suspend = false") &&
    drawerA11y.includes("if (!open || suspend) return;") &&
    drawerA11y.includes("if (!suspendRef.current)"),
  "nested confirmations suspend drawer keyboard handling without unlocking scroll"
);
assert(
  detailDrawer.includes("suspend: suspendA11y"),
  "detail drawer forwards nested-modal suspension to the a11y hook"
);
assert(
  page.includes("familyLinksDrawerOpen") &&
    page.includes("<FamilyLinks") &&
    page.includes("suspendA11y={familyLinksConfirmOpen}"),
  "Family links render inside an accessible drawer"
);
assert(
  page.includes("onClick={() => openFamilyLinks(parent)}") &&
    page.includes("preferredParent={preferredFamilyLinkParent}"),
  "the manage action opens the drawer for the clicked parent"
);
assert(
  page.includes('"action.parent_student_link.manage"'),
  "Family links UI is capability-gated"
);
assert(
  familyLinks.includes("familyLinksConfirmLinkTitle") &&
    familyLinks.includes("familyLinksConfirmUnlinkTitle"),
  "link and unlink require explicit confirmation"
);
assert(
  familyLinks.includes("setSelectedStudentIds([])") &&
    familyLinks.includes("setActionError("),
  "failure retains actionable error handling while success clears selection"
);
assert(
  page.includes('user?.role === "SCHOOL_ADMIN"') &&
    page.includes('user?.role === "REGISTRAR"') &&
    page.includes('hasCapability(capabilities, "action.parent_student_link.manage")'),
  "Page strict gate requires School Admin or Registrar + capability"
);
assert(
  page.includes("onModalStateChange={setFamilyLinksConfirmOpen}"),
  "drawer a11y is suspended while a nested family-link confirmation is open"
);
assert(
  (page.match(/regenerateAccessCode\(/g) || []).length === 1,
  "Regenerate code remains only in the parent detail drawer"
);
assert(
  familyLinks.includes("familyLinksSelectionLimit") &&
    familyLinks.includes("familyLinksClearSelection") &&
    familyLinks.includes("familyLinksRemoveSelection") &&
    familyLinks.includes("familyLinksInactiveParentLinkHint") &&
    familyLinks.includes("familyLinksAlreadyLinked") &&
    familyLinks.includes("familyLinksConfirmParentAccount"),
  "FamilyLinks UI includes new selection and translation keys"
);
assert(
  familyLinks.includes('aria-controls="family-links-student-list"') &&
    familyLinks.includes('aria-expanded'),
  "FamilyLinks accessibility attributes present"
);
assert(
  familyLinks.includes("onModalStateChange?.(Boolean(confirm))") &&
    familyLinks.includes("onModalStateChange?.(false)"),
  "FamilyLinks reports nested confirmation state to the drawer"
);
assert(
  familyLinks.indexOf("const seq = ++parentSeq.current;") <
    familyLinks.indexOf("const timer = window.setTimeout") &&
    familyLinks.indexOf("const seq = ++studentSeq.current;") <
      familyLinks.indexOf("const timer = window.setTimeout", familyLinks.indexOf("const seq = ++studentSeq.current;")),
  "search changes invalidate stale in-flight responses before the debounce fires"
);
summary("parent-student-link");
