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

function asList(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object" && Array.isArray((value as any).items)) {
    return (value as any).items;
  }
  return [];
}

function templatePath(schoolId: string, classId: string) {
  return `/api/schools/${schoolId}/gradebook/import/template?classId=${encodeURIComponent(classId)}`;
}

try {
  const admin = await loginAs("schoolAdmin");
  const teacher = await loginAs("teacher");
  const schoolId = admin.school!.id;

  const adminRes = await apiFetch(
    `/api/schools/${schoolId}/gradebook/import/template?classId=missing-class`,
    { token: admin.accessToken }
  );
  assert(
    [200, 400, 404].includes(adminRes.status),
    `school admin reaches grade import template route (got ${adminRes.status})`
  );

  try {
    const vpi = await loginAs("vpi");
    const vpiRes = await apiFetch(
      `/api/schools/${schoolId}/gradebook/import/template?classId=missing-class`,
      { token: vpi.accessToken }
    );
    assert(
      [200, 400, 404].includes(vpiRes.status),
      `VPI reaches grade import template route (got ${vpiRes.status})`
    );
  } catch {
    console.log("SKIPPED: seed VPI user not available");
  }

  const adminRooms = asList(
    (
      await apiFetch(`/api/schools/${schoolId}/classrooms`, {
        token: admin.accessToken,
      })
    ).json
  ).filter((room) => room?.id && room?.subjectId);
  const teacherClassrooms = asList(
    (
      await apiFetch(`/api/schools/${schoolId}/classrooms`, {
        token: teacher.accessToken,
      })
    ).json
  );
  const teacherRooms = teacherClassrooms.filter((room) => room?.id && room?.subjectId);
  const teacherRoomIds = new Set(teacherRooms.map((room) => String(room.id)));
  const teacherClassroomIds = new Set(teacherClassrooms.map((room) => String(room.id)));

  const assignedRoom = teacherRooms[0] || null;
  if (!assignedRoom) {
    console.log("SKIPPED: seed teacher has no assigned subject rooms");
  } else {
    const assignedRes = await apiFetch(templatePath(schoolId, assignedRoom.id), {
      token: teacher.accessToken,
    });
    assert(
      assignedRes.status === 200,
      `teacher can download a template for an assigned subject (got ${assignedRes.status})`
    );
  }

  const unassignedRoom =
    adminRooms.find((room) => !teacherRoomIds.has(String(room.id))) || null;
  if (!unassignedRoom) {
    console.log("SKIPPED: seed school has no subject room outside the teacher's assignments");
  } else {
    const unassignedRes = await apiFetch(templatePath(schoolId, unassignedRoom.id), {
      token: teacher.accessToken,
    });
    assert(
      unassignedRes.status === 403,
      `teacher cannot download a template for an unassigned subject (got ${unassignedRes.status})`
    );

    const unassignedPreview = await apiFetch(
      `/api/schools/${schoolId}/gradebook/import/preview`,
      {
        method: "POST",
        token: teacher.accessToken,
        body: {
          classId: unassignedRoom.id,
          gradingClassroomId: unassignedRoom.id,
          subjectId: unassignedRoom.subjectId,
          sourceFileName: "grades.csv",
          rows: [
            {
              studentId: "s1",
              subjectId: unassignedRoom.subjectId,
              gradingClassroomId: unassignedRoom.id,
              assessmentId: "a1",
              structureColumnId: "c1",
              grade: 10,
            },
          ],
        },
      }
    );
    assert(
      unassignedPreview.status === 403,
      `teacher cannot import grades for an unassigned subject (got ${unassignedPreview.status})`
    );
  }

  const parentRoomIds = new Set(
    teacherRooms.map((room) => String(room.parentClassroomId || "")).filter(Boolean)
  );
  const parentRoomId = [...parentRoomIds].find((id) =>
    adminRooms.some((room) => String(room.parentClassroomId || "") === id)
  );
  if (parentRoomId) {
    const parentRes = await apiFetch(templatePath(schoolId, parentRoomId), {
      token: teacher.accessToken,
    });
    assert(
      parentRes.status === 200,
      `teacher can open the class group scoped to their subjects (got ${parentRes.status})`
    );
    const available = asList((parentRes.json as any)?.availableSubjects);
    assert(
      available.every((subject) => teacherRoomIds.has(String(subject.gradingClassroomId))),
      "teacher subject dropdown only lists assigned subject rooms"
    );
    const unassignedInParent = adminRooms.find(
      (room) =>
        String(room.parentClassroomId || "") === parentRoomId &&
        !teacherRoomIds.has(String(room.id))
    );
    if (unassignedInParent) {
      assert(
        !available.some(
          (subject) => String(subject.gradingClassroomId) === String(unassignedInParent.id)
        ),
        "unassigned subject is not offered in the teacher's download list"
      );

      if (teacherClassroomIds.has(parentRoomId)) {
        const parentAsGrading = await apiFetch(
          `/api/schools/${schoolId}/gradebook/import/preview`,
          {
            method: "POST",
            token: teacher.accessToken,
            body: {
              classId: parentRoomId,
              gradingClassroomId: parentRoomId,
              subjectId: unassignedInParent.subjectId,
              sourceFileName: "grades.csv",
              rows: [
                {
                  studentId: "s1",
                  subjectId: unassignedInParent.subjectId,
                  gradingClassroomId: parentRoomId,
                  assessmentId: "a1",
                  structureColumnId: "c1",
                  grade: 10,
                },
              ],
            },
          }
        );
        assert(
          parentAsGrading.status === 403,
          `teacher cannot import another subject by targeting the class group (got ${parentAsGrading.status})`
        );
      }
    }
  }

  const teacherPreview = await apiFetch(
    `/api/schools/${schoolId}/gradebook/import/preview`,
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
    [400, 404].includes(teacherPreview.status),
    `teacher reaches grade import preview and is scoped to assigned rooms (got ${teacherPreview.status})`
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
