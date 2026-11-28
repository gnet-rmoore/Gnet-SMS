import { loginAs, clearAuthCache } from "./helpers/auth.ts";
import { apiFetch, isGatewayUp } from "./helpers/http.ts";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAILED: ${msg}`);
    failed++;
  } else {
    console.log(`PASSED: ${msg}`);
  }
}

console.log("=========================================");
console.log(" GRADES IMPORT ROLE TESTS");
console.log("=========================================\n");

const up = await isGatewayUp();
if (!up) {
  console.log("SKIPPED: gateway not reachable — start compose (api-gateway on :8081)");
  process.exit(0);
}

clearAuthCache();

try {
  const admin = await loginAs("schoolAdmin");
  const teacher = await loginAs("teacher");
  const path = `/api/schools/${admin.school!.id}/gradebook/import/template?classId=missing-class`;

  const adminRes = await apiFetch(path, { token: admin.accessToken });
  assert(
    [200, 400, 404].includes(adminRes.status),
    `school admin reaches grade import template route (got ${adminRes.status})`
  );

  const teacherRes = await apiFetch(path, { token: teacher.accessToken });
  assert(teacherRes.status === 403, `teacher is blocked from grade import (got ${teacherRes.status})`);

  const teacherPreview = await apiFetch(
    `/api/schools/${teacher.school!.id}/gradebook/import/preview`,
    {
      method: "POST",
      token: teacher.accessToken,
      body: {
        classId: "missing-class",
        gradingClassroomId: "missing-room",
        subjectId: "missing-subject",
        sourceFileName: "grades.csv",
        rows: [
          {
            studentId: "s1",
            subjectId: "missing-subject",
            gradingClassroomId: "missing-room",
            assessmentId: "a1",
            structureColumnId: "c1",
            grade: 10,
          },
        ],
      },
    }
  );
  assert(
    teacherPreview.status === 403,
    `teacher is blocked from grade import preview (got ${teacherPreview.status})`
  );
} catch (err: any) {
  console.log(
    `SKIPPED: seed login failed (${err?.message || err}). Ensure identity seed users exist.`
  );
  process.exit(0);
}

console.log("\n=========================================");
if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("All grades-import role tests passed");
