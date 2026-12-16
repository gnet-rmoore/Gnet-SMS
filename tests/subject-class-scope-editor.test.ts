import {
  activeScopeForRows,
  buildClassScopeRows,
  buildSubjectStreamBadges,
  exceptionRowsMissingReason,
  scopeAssignmentsToSave,
  scopeMismatch,
} from "../src/features/curriculum/lib/classStreamScopes.ts";
import { subjectClassScopeBatchSchema } from "../services/academic/src/validation/schemas.ts";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" SUBJECT → CLASS STREAM EDITOR TESTS");
console.log("=========================================\n");

const rooms = [
  {
    id: "group-arts",
    name: "Grade 10-A",
    subjectId: null,
    stream: "ARTS",
    gradeLevel: { name: "Grade 10" },
    parentClassroomId: null,
  },
  {
    id: "room-physics-arts",
    name: "Grade 10-A - Physics",
    subjectId: "physics",
    parentClassroomId: "group-arts",
  },
  {
    id: "group-mixed",
    name: "Grade 10-B",
    subjectId: null,
    stream: null,
    parentClassroomId: null,
  },
  {
    id: "room-physics-mixed",
    name: "Grade 10-B - Physics",
    subjectId: "physics",
    parentClassroomId: "group-mixed",
  },
  {
    id: "room-math",
    name: "Grade 10-A - Math",
    subjectId: "math",
    parentClassroomId: "group-arts",
  },
];

const assignments = [
  // Stored directly on the Arts subject room.
  { classroomId: "room-physics-arts", classGroupId: "group-arts", streamScope: "ARTS" },
  // Stored on the mixed class group.
  { classroomId: "group-mixed", classGroupId: null, streamScope: "SCIENCE" },
];

const rows = buildClassScopeRows({ subjectId: "physics", rooms, assignments });
assert(rows.length === 2, "only rooms of this subject are listed");
assert(
  rows[0].label.startsWith("Grade 10-A"),
  "rows are sorted by class label"
);
const arts = rows.find((row) => row.roomId === "room-physics-arts")!;
assert(arts.scope === "ARTS" && arts.stored, "room assignment resolves");
assert(arts.classStream === "ARTS", "class stream is shown");
assert(arts.assignmentClassroomId === "room-physics-arts", "existing assignment key is kept");

const mixed = rows.find((row) => row.roomId === "room-physics-mixed")!;
assert(mixed.scope === "SCIENCE" && mixed.stored, "class-group assignment resolves for the room");
assert(mixed.assignmentClassroomId === "group-mixed", "class-group assignment key is kept");

const lowercased = buildClassScopeRows({
  subjectId: "physics",
  rooms: [
    { id: "group-lower", name: "Grade 9-C", subjectId: null, stream: "arts" },
    { id: "room-lower", name: "Grade 9-C - Physics", subjectId: "physics", parentClassroomId: "group-lower" },
  ],
  assignments: [],
});
assert(lowercased[0].classStream === "ARTS", "class stream is normalized for display and checks");

const unassigned = buildClassScopeRows({ subjectId: "math", rooms, assignments: [] });
assert(
  unassigned.length === 1 && unassigned[0].scope === "ALL" && !unassigned[0].stored,
  "no assignment means All (access preserved)"
);

const toSave = scopeAssignmentsToSave("physics", [
  ...rows,
  {
    roomId: "room-new",
    assignmentClassroomId: null,
    classGroupId: "group-new",
    label: "New",
    classStream: null,
    scope: "ALL",
    stored: false,
  },
]);
assert(
  toSave.every((item) => item.classroomId !== "room-new"),
  "an untouched All row is not written"
);
assert(
  toSave.some((item) => item.classroomId === "room-physics-arts" && item.scope === "ARTS"),
  "stored scopes are kept"
);
assert(
  toSave.some((item) => item.classroomId === "group-mixed"),
  "the existing class-group key is reused instead of duplicating"
);

const storedAll = scopeAssignmentsToSave("physics", [
  {
    roomId: "room-x",
    assignmentClassroomId: "room-x",
    classGroupId: "group-x",
    label: "X",
    classStream: "ARTS",
    scope: "ALL",
    stored: true,
  },
]);
assert(storedAll.length === 1 && storedAll[0].scope === "ALL", "an explicit reset to All is saved");

// --- All-students exception -------------------------------------------------
const exceptionRow = {
  roomId: "room-ex",
  assignmentClassroomId: "room-ex",
  classGroupId: "group-ex",
  label: "Grade 10-A",
  classStream: "ARTS",
  scope: "ARTS",
  stored: true,
  allowAllStudents: true,
  exceptionReason: "Special case",
};
const savedException = scopeAssignmentsToSave("physics", [exceptionRow]);
assert(
  savedException[0].allowAllStudents === true &&
    savedException[0].exceptionReason === "Special case",
  "exception is saved with its reason"
);
const clearedException = scopeAssignmentsToSave("physics", [
  { ...exceptionRow, allowAllStudents: false, exceptionReason: "" },
]);
assert(
  clearedException[0].allowAllStudents === false &&
    clearedException[0].exceptionReason === undefined,
  "clearing the exception is explicit and omits the reason"
);
assert(
  !("exceptionReason" in clearedException[0]),
  "no exception → the reason key is not sent as null"
);
const batch = subjectClassScopeBatchSchema.safeParse({
  assignments: scopeAssignmentsToSave("physics", [
    { ...exceptionRow, roomId: "room-7", scope: "SCIENCE" },
    { ...exceptionRow, roomId: "room-8", scope: "ALL", allowAllStudents: false },
  ]),
});
assert(batch.success, "a saved row without an exception passes the API schema");
assert(
  scopeAssignmentsToSave("physics", [{ ...exceptionRow, scope: "ALL" }])[0]
    .allowAllStudents === false,
  "ALL never saves an exception"
);
assert(
  scopeAssignmentsToSave("physics", [{ ...exceptionRow, scope: "arts" }])[0].scope ===
    "ARTS",
  "a lowercase scope is normalized before saving"
);
assert(
  exceptionRowsMissingReason([{ ...exceptionRow, scope: "arts", exceptionReason: " " }])
    .length === 1,
  "missing reason is detected for a lowercase scope too"
);
assert(
  exceptionRowsMissingReason([{ ...exceptionRow, exceptionReason: "  " }]).length === 1,
  "missing exception reason is detected"
);
assert(
  exceptionRowsMissingReason([exceptionRow]).length === 0,
  "a reasoned exception passes"
);

const exceptionRows = buildClassScopeRows({
  subjectId: "physics",
  rooms,
  assignments: [
    {
      classroomId: "room-physics-arts",
      classGroupId: "group-arts",
      streamScope: "ARTS",
      allowAllStudents: true,
      exceptionReason: "Mixed class",
    },
  ],
});
const exceptionBuilt = exceptionRows.find((row) => row.roomId === "room-physics-arts")!;
assert(
  exceptionBuilt.allowAllStudents === true &&
    exceptionBuilt.exceptionReason === "Mixed class",
  "stored exception is loaded into the editor row"
);

assert(scopeMismatch({ classStream: "ARTS", scope: "SCIENCE" }), "contradiction is detected");
assert(scopeMismatch({ classStream: "arts", scope: "SCIENCE" }), "comparison is case-insensitive");
assert(!scopeMismatch({ classStream: "arts", scope: "ARTS" }), "lowercase class stream still matches");
assert(!scopeMismatch({ classStream: "ARTS", scope: "ALL" }), "All never contradicts");
assert(!scopeMismatch({ classStream: "ARTS", scope: "ARTS" }), "matching scope is fine");
assert(!scopeMismatch({ classStream: null, scope: "SCIENCE" }), "no class stream means no contradiction");

// --- Subject card badges ----------------------------------------------------
{
  const noBadge = buildSubjectStreamBadges(
    [{ id: "s1", streamScope: "ALL" }],
    []
  );
  assert(!noBadge.has("s1"), "no badge when nothing is applied");

  const defaultOnly = buildSubjectStreamBadges(
    [{ id: "s1", streamScope: "SCIENCE" }],
    []
  );
  assert(
    !defaultOnly.has("s1"),
    "the default label alone never renders a badge (not applied)"
  );

  const both = buildSubjectStreamBadges(
    [{ id: "s1", streamScope: "ALL" }],
    [
      { subjectId: "s1", streamScope: "ARTS" },
      { subjectId: "s1", streamScope: "SCIENCE" },
      { subjectId: "s1", streamScope: "ARTS" },
    ]
  );
  assert(both.get("s1")?.join(",") === "ARTS,SCIENCE", "applied scopes are deduped and sorted");

  const explicitAll = buildSubjectStreamBadges(
    [{ id: "s1" }],
    [{ subjectId: "s1", streamScope: "ALL" }]
  );
  assert(!explicitAll.has("s1"), "an explicit All assignment renders no badge");
}

// --- Active tab color ------------------------------------------------------
assert(activeScopeForRows([]) === null, "no rows means no active tab");
assert(
  activeScopeForRows([{ scope: "ARTS" }, { scope: "arts" }]) === "ARTS",
  "a uniform selection activates its tab (case-insensitive)"
);
assert(
  activeScopeForRows([{ scope: "ARTS" }, { scope: "SCIENCE" }]) === null,
  "a mixed selection has no active tab"
);

summary("subject-class-scope-editor");
