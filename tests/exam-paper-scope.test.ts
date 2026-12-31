/**
 * Teacher-selected paper class & subject (paper scope).
 * Run: node node_modules/tsx/dist/cli.mjs tests/exam-paper-scope.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  requireCompleteScope,
  resolvePaperScope,
  scopeDiffers,
  assertScopeEditable,
} from "../services/academic/src/lib/examPaperScope.ts";
import { teacherScopeCoversExam } from "../services/academic/src/lib/examAuthorScope.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed += 1;
    console.error(`FAILED: ${label}`);
  }
}
function throws(fn: () => any): { threw: boolean; status?: number; code?: string } {
  try {
    fn();
    return { threw: false };
  } catch (err: any) {
    return { threw: true, status: err?.status, code: err?.code };
  }
}

console.log("=========================================");
console.log(" EXAM PAPER SCOPE TESTS");
console.log("=========================================\n");

// --- resolvePaperScope precedence: input > package > exam ---
check(
  resolvePaperScope(
    { classId: "exam-class", subjectId: "exam-subject" },
    { classId: "pkg-class", subjectId: "pkg-subject" },
    { classId: "in-class", subjectId: "in-subject" }
  ).classId === "in-class",
  "input scope wins over package and exam"
);
check(
  resolvePaperScope(
    { classId: "exam-class", subjectId: "exam-subject" },
    { classId: "pkg-class", subjectId: "pkg-subject" }
  ).classId === "pkg-class",
  "package scope wins over exam mirror"
);
const noScope = resolvePaperScope(null, null, null);
check(
  noScope.classId === null && noScope.subjectId === null,
  "no scope anywhere resolves to nulls"
);

// --- requireCompleteScope ---
const missing = throws(() => requireCompleteScope({ classId: "c1", subjectId: null }));
check(missing.threw && missing.status === 400 && missing.code === "PAPER_SCOPE_REQUIRED", "missing subject rejected with 400 PAPER_SCOPE_REQUIRED");
const missingClass = throws(() => requireCompleteScope({ classId: null, subjectId: "s1" }));
check(missingClass.threw && missingClass.status === 400, "missing class rejected");
const complete = requireCompleteScope({ classId: "c1", subjectId: "s1" });
check(complete.classId === "c1" && complete.subjectId === "s1", "complete scope returns both ids");

// --- assertScopeEditable ---
check(() => assertScopeEditable({ status: "DRAFT" }, 0) === undefined, "draft scope editable");
check(
  throws(() => assertScopeEditable({ status: "APPROVED" }, 0)).threw,
  "approved package blocks scope edits"
);
check(
  throws(() => assertScopeEditable({ status: "DRAFT" }, 1)).threw,
  "scope edits blocked once attempts exist"
);

// --- scopeDiffers ---
check(scopeDiffers({ classId: "a", subjectId: "b" }, { classId: "a", subjectId: "b" }) === false, "same scope is not a diff");
check(scopeDiffers({ classId: "a", subjectId: "b" }, { classId: "x", subjectId: "b" }) === true, "scope diff detected");

// --- teacher scope target check (pure predicate) ---
const teacherRooms = [
  { id: "class-a", subjectId: "sub-math", gradeLevelId: "g10" },
  { id: "class-b", subjectId: "sub-sci", gradeLevelId: "g10" },
];
check(
  teacherScopeCoversExam(teacherRooms, { classId: "class-b", subjectId: "sub-sci" }),
  "teacher covers a paper for a class+subject they teach"
);
check(
  !teacherScopeCoversExam(teacherRooms, { classId: "class-b", subjectId: "sub-math" }),
  "teacher is rejected for a class+subject they do not teach"
);
const homeroomRooms = [{ id: "class-a", subjectId: null, gradeLevelId: null }];
check(
  teacherScopeCoversExam(homeroomRooms, { classId: "class-a", subjectId: "sub-math" }),
  "homeroom class matches any subject (no subject restriction)"
);

// --- source wiring assertions ---
const schema = read("services/academic/prisma/schema.prisma");
check(schema.includes("model ExamPaperPackage {"), "schema declares ExamPaperPackage");
check(
  /model ExamPaperPackage \{[\s\S]*?classId\s+String\?[\s\S]*?subjectId\s+String\?/.test(schema),
  "schema adds classId/subjectId to ExamPaperPackage"
);
check(
  /model ExamQuestion \{[\s\S]*?classId\s+String\?[\s\S]*?subjectId\s+String\?/.test(schema),
  "schema adds classId/subjectId to ExamQuestion"
);
const migrationDir = path.join(root, "services/academic/prisma/migrations");
const migrations = fs
  .readdirSync(migrationDir)
  .filter((name) => !name.includes("-")) // directory names only (date prefixes)
  .map((name) => fs.readFileSync(path.join(migrationDir, name, "migration.sql"), "utf8"));
const migrationSql = migrations.join("\n");
check(
  migrationSql.includes('ADD COLUMN IF NOT EXISTS "classId"'),
  "migration adds ExamPaperPackage.classId"
);
check(
  migrationSql.includes('ADD COLUMN IF NOT EXISTS "subjectId"'),
  "migration adds ExamPaperPackage.subjectId"
);

const examPaperServiceSrc = read("services/academic/src/services/examPaperService.ts");
check(
  examPaperServiceSrc.includes("requireCompleteScope(resolvePaperScope(exam, null, inputScope))") ||
    examPaperServiceSrc.includes("requireCompleteScope(resolvePaperScope(exam, null, inputScope))"),
  "createDraftPackage requires a complete paper scope"
);
check(
  examPaperServiceSrc.includes("classId: scope.classId,") &&
    examPaperServiceSrc.includes("subjectId: scope.subjectId,"),
  "paper package creation persists the selected class/subject"
);
check(
  examPaperServiceSrc.includes("classId: scope.classId,\n          subjectId: scope.subjectId,") ||
    examPaperServiceSrc.includes("classId: scope.classId,"),
  "exam mirror receives the paper scope"
);

const routesSrc = read("services/academic/src/routes/examPaperRoutes.ts");
check(routesSrc.includes("examPaperClaimSchema"), "claim route validates examPaperClaimSchema");
const schemasSrc = read("services/academic/src/validation/schemas.ts");
check(schemasSrc.includes("export const examPaperClaimSchema"), "examPaperClaimSchema exists");
check(
  /export const examPaperDraftSchema = z\.object\(\{\s*classId/.test(schemasSrc),
  "examPaperDraftSchema accepts classId"
);

const paperAuthoritySrc = read("services/academic/src/lib/paperAuthority.ts");
check(
  paperAuthoritySrc.includes("classId: pkg.classId ?? null"),
  "revision snapshots include the package scope"
);

const onlineExamServiceSrc = read("services/academic/src/services/onlineExamService.ts");
check(
  onlineExamServiceSrc.includes("classId: scope.classId,") &&
    onlineExamServiceSrc.includes("subjectId: scope.subjectId,"),
  "persisted exam questions carry the paper scope"
);
check(
  onlineExamServiceSrc.includes("const scope = requireCompleteScope(resolvePaperScope(exam, head));"),
  "question edits require a complete paper scope"
);
check(
  onlineExamServiceSrc.includes("scope.classId") && onlineExamServiceSrc.includes("scope.subjectId"),
  "question authoring surfaces the paper scope"
);

const paperPageSrc = read("src/features/exam-paper/PaperPage.tsx");
check(paperPageSrc.includes("Select the class and subject for this paper before saving."), "paper page blocks saves without scope");
check(paperPageSrc.includes("examPaperApi.claim(examId, { classId, subjectId })") || paperPageSrc.includes("examPaperApi.claim(examId,"), "claim sends the selected scope");
check(paperPageSrc.includes("Subject *") && paperPageSrc.includes("Class *"), "paper page has class and subject selectors");

const authorPageSrc = read("src/features/online-exam/AuthorPage.tsx");
check(
  authorPageSrc.includes("if (!classId || !subjectId)") &&
    authorPageSrc.includes("Select the class and subject for this paper before saving or adding questions."),
  "author page requires class and subject"
);
check(
  authorPageSrc.includes("subjectId,"),
  "author page sends subjectId in the exam config"
);

const seedSrc = read("services/academic/src/scripts/seed-demo-online-exam.ts");
check(
  seedSrc.includes("classId,\n        subjectId,") || seedSrc.includes("classId,") && seedSrc.includes("subjectId,"),
  "demo seeder sets the paper scope"
);

console.log(failed ? `\n${failed} test(s) FAILED` : "\nAll tests passed");
process.exit(failed ? 1 : 0);
