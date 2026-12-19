/**
 * EP-07: paper content versioning (CAS + atomic revision).
 * Run: npx tsx tests/paper-content-version.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  commitPaperMutation,
  parseBaseContentVersion,
} from "../services/academic/src/lib/paperAuthority.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

console.log("=========================================");
console.log(" PAPER CONTENT VERSION TESTS");
console.log("=========================================\n");

// --- parseBaseContentVersion ------------------------------------------------
check(parseBaseContentVersion(undefined) === null, "missing base version is null (rollout compat)");
check(parseBaseContentVersion("3") === 3, "numeric string is accepted");
check(parseBaseContentVersion(0) === null, "zero is rejected");
check(parseBaseContentVersion("abc") === null, "garbage is rejected");
check(parseBaseContentVersion(1.5) === null, "non-integer is rejected");

// --- fake transaction -------------------------------------------------------
function makeTx(state: {
  pkg: any;
  revisions: any[];
  failRevision?: boolean;
}) {
  return {
    examPaperPackage: {
      async updateMany({ where, data }: any) {
        const pkg = state.pkg;
        if (!pkg || (where.id && pkg.id !== where.id)) return { count: 0 };
        if (where.contentVersion !== undefined && pkg.contentVersion !== where.contentVersion) {
          return { count: 0 };
        }
        if (where.status !== undefined) {
          const allowed =
            typeof where.status === "object" && where.status?.in
              ? where.status.in
              : [where.status];
          if (!allowed.includes(pkg.status)) return { count: 0 };
        }
        for (const [key, value] of Object.entries(data || {})) {
          if (value && typeof value === "object" && "increment" in (value as any)) {
            pkg[key] = (pkg[key] ?? 0) + (value as any).increment;
          } else {
            pkg[key] = value;
          }
        }
        return { count: 1 };
      },
      async findUnique({ where }: any) {
        return state.pkg?.id === where.id
          ? { contentVersion: state.pkg.contentVersion, updatedAt: new Date(0) }
          : null;
      },
      async findUniqueOrThrow({ where }: any) {
        if (state.pkg?.id !== where.id) throw new Error("not found");
        return { ...state.pkg };
      },
    },
    examQuestion: { async findMany() { return []; } },
    examPaperRosterFlag: { async findMany() { return []; } },
    exam: { async findUnique() { return { instructions: null, maxViolations: 3 }; } },
    examPaperRevision: {
      async create({ data }: any) {
        if (state.failRevision) throw new Error("revision insert failed");
        state.revisions.push(data);
        return { id: `rev-${state.revisions.length}` };
      },
    },
  } as any;
}

const pkg = {
  id: "pkg-1",
  examId: "exam-1",
  schoolId: "school-1",
  revision: 2,
  status: "DRAFT",
  deliveryMode: "ONLINE",
  contentVersion: 5,
  authorId: "author-1",
  pdfObjectKey: null,
  pdfFileName: null,
  feedback: null,
  submittedAt: null,
  reviewedBy: null,
  reviewedAt: null,
};

async function run() {
  {
    const state = { pkg: { ...pkg }, revisions: [] as any[] };
    const tx = makeTx(state);
    const result = await commitPaperMutation(tx, {
      pkg: state.pkg,
      actor: { id: "author-1", role: "TEACHER" },
      action: "UPDATE",
      baseContentVersion: 5,
      data: { feedback: "edited" },
    });
    check(result.pkg.contentVersion === 6, "a matching base version increments contentVersion exactly once");
    check(state.revisions.length === 1, "exactly one revision is written per mutation");
    check(
      state.revisions[0]?.contentVersion === 6 && state.revisions[0]?.action === "UPDATE",
      "the revision records the new version and the action"
    );
    check(state.pkg.feedback === "edited", "the data patch is applied with the version bump");
  }

  {
    const state = { pkg: { ...pkg }, revisions: [] as any[] };
    let code: string | undefined;
    try {
      await commitPaperMutation(makeTx(state), {
        pkg: state.pkg,
        actor: { id: "author-1", role: "TEACHER" },
        action: "UPDATE",
        baseContentVersion: 4,
        data: {},
      });
    } catch (err: any) {
      code = err.code;
    }
    check(code === "PAPER_CONTENT_CHANGED", "a stale base version fails with 409 PAPER_CONTENT_CHANGED");
    check(state.revisions.length === 0, "a conflicted mutation writes no revision");
    check(state.pkg.contentVersion === 5, "a conflicted mutation leaves the version untouched");
  }

  {
    const state = { pkg: { ...pkg }, revisions: [] as any[] };
    const result = await commitPaperMutation(makeTx(state), {
      pkg: state.pkg,
      actor: { id: "author-1", role: "TEACHER" },
      action: "UPDATE",
      data: {},
    });
    check(result.pkg.contentVersion === 6, "without a base version the freshly read version is used");
  }

  {
    const state = { pkg: { ...pkg, status: "SUBMITTED" }, revisions: [] as any[] };
    let code: string | undefined;
    try {
      await commitPaperMutation(makeTx(state), {
        pkg: state.pkg,
        actor: { id: "author-1", role: "TEACHER" },
        action: "UPDATE",
        baseContentVersion: 5,
        where: { status: { in: ["DRAFT", "RETURNED"] } },
        data: {},
      });
    } catch (err: any) {
      code = err.code;
    }
    check(code === "PAPER_CONTENT_CHANGED", "extra CAS conditions (status) are enforced");
  }

  {
    const state = { pkg: { ...pkg }, revisions: [] as any[], failRevision: true };
    let threw = false;
    try {
      await commitPaperMutation(makeTx(state), {
        pkg: state.pkg,
        actor: { id: "author-1", role: "TEACHER" },
        action: "UPDATE",
        baseContentVersion: 5,
        data: {},
      });
    } catch {
      threw = true;
    }
    check(threw, "a failed revision insert propagates so the transaction rolls back");
  }

  // --- wiring ---------------------------------------------------------------
  const paperService = read("services/academic/src/services/examPaperService.ts");
  const onlineService = read("services/academic/src/services/onlineExamService.ts");
  const spaApi = read("src/features/exam-paper/api.ts");
  const paperPage = read("src/features/exam-paper/PaperPage.tsx");

  check(
    paperService.includes("commitPaperMutation(tx") &&
      paperService.includes('action: "PDF_ATTACHED"') &&
      paperService.includes('action: "PDF_CLEARED"') &&
      paperService.includes('action: "ROSTER_UPDATED"'),
    "paper settings, PDF and roster mutations commit through the CAS helper"
  );
  check(
    paperService.includes('status: { in: ["DRAFT", "RETURNED"] }') &&
      paperService.includes("revision: { increment: 1 }") &&
      paperService.includes("contentVersion: { increment: 1 }"),
    "submit is a single CAS on status + contentVersion that also bumps the revision"
  );
  check(
    onlineService.includes("commitPaperMutation(tx") &&
      onlineService.includes('action: "QUESTIONS_REPLACED"') &&
      onlineService.includes('action: "QUESTIONS_IMPORTED"'),
    "question replace/import bump the version in the same transaction"
  );
  check(
    spaApi.includes("baseContentVersion") &&
      paperPage.includes("PAPER_CONTENT_CHANGED") &&
      paperPage.includes("This paper changed in another tab"),
    "the SPA sends the version and shows the conflict banner"
  );

  if (failed) {
    console.error(`\n${failed} paper-content-version assertion(s) failed`);
    process.exit(1);
  }
  console.log("\nAll paper content version tests passed.");
}

void run();
