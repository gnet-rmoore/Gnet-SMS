import {
  isGradebookStreamScoped,
  isStreamAllowedByScope,
  resolveAssignedSubjectScope as resolveSpa,
  suggestAssignmentScope as suggestSpa,
} from "../src/lib/studentStreams.ts";
import {
  resolveAssignedSubjectScope as resolveApi,
  suggestAssignmentScope as suggestApi,
} from "../services/academic/src/lib/subjectStreamScope.ts";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" SUBJECT STREAM SCOPE TESTS");
console.log("=========================================\n");

const resolveCases = [
  { assignmentScope: undefined, classroomStream: null, classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: undefined, classroomStream: "ARTS", classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "SCIENCE", classroomStream: null, classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "ARTS", classroomStream: "ARTS", classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "SCIENCE", classroomStream: "ARTS", classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "ARTS", classroomStream: null, classroomPolicy: "OFF", schoolEnforcement: true },
  { assignmentScope: "ARTS", classroomStream: "ARTS", classroomPolicy: "INHERIT", schoolEnforcement: false },
  { assignmentScope: "ALL", classroomStream: "SCIENCE", classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "inherit", classroomStream: "SCIENCE", classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "ARTS", allowAllStudents: true, classroomStream: null, classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "SCIENCE", allowAllStudents: true, classroomStream: "ARTS", classroomPolicy: "INHERIT", schoolEnforcement: true },
  { assignmentScope: "ALL", allowAllStudents: true, classroomStream: null, classroomPolicy: "INHERIT", schoolEnforcement: true },
];

for (const input of resolveCases) {
  const spa = resolveSpa(input as any);
  const api = resolveApi(input as any);
  assert(
    JSON.stringify(spa) === JSON.stringify(api),
    `SPA and academic resolvers agree for ${JSON.stringify(input)}`
  );
}

for (const input of [
  { subjectDefault: "SCIENCE", classroomStream: null },
  { subjectDefault: "SCIENCE", classroomStream: "ARTS" },
  { subjectDefault: "ALL", classroomStream: "SCIENCE" },
  { subjectDefault: "ARTS", offeringScope: "SCIENCE", classroomStream: null },
  { subjectDefault: "general", classroomStream: null },
]) {
  assert(
    JSON.stringify(suggestSpa(input)) === JSON.stringify(suggestApi(input)),
    `SPA and academic suggestions agree for ${JSON.stringify(input)}`
  );
}

// --- The regression that motivated this plan --------------------------------
const noAssignment = resolveSpa({
  assignmentScope: undefined,
  classroomStream: null,
  classroomPolicy: "INHERIT",
  schoolEnforcement: true,
});
assert(noAssignment.scope === "ALL", "no assignment means ALL");
assert(!noAssignment.applies, "no assignment does not filter");
assert(
  isStreamAllowedByScope(noAssignment, null),
  "an unassigned student keeps access when no assignment exists"
);

const arts = resolveSpa({
  assignmentScope: "ARTS",
  classroomStream: null,
  classroomPolicy: "INHERIT",
  schoolEnforcement: true,
});
assert(arts.applies && arts.allowedStreams === "ARTS", "an Arts assignment applies to Arts");
assert(isStreamAllowedByScope(arts, "ARTS"), "Arts student is allowed");
assert(!isStreamAllowedByScope(arts, "SCIENCE"), "Science student is excluded");
assert(!isStreamAllowedByScope(arts, null), "unassigned student is not guessed into a stream");

const all = resolveSpa({
  assignmentScope: "ALL",
  classroomStream: "SCIENCE",
  classroomPolicy: "INHERIT",
  schoolEnforcement: true,
});
assert(isStreamAllowedByScope(all, "ARTS") && isStreamAllowedByScope(all, "SCIENCE"), "ALL allows both");

const mismatch = resolveSpa({
  assignmentScope: "SCIENCE",
  classroomStream: "ARTS",
  classroomPolicy: "INHERIT",
  schoolEnforcement: true,
});
assert(mismatch.reason === "CLASS_STREAM_MISMATCH", "a single-stream mismatch is reported");

const off = resolveSpa({
  assignmentScope: "ARTS",
  classroomStream: "ARTS",
  classroomPolicy: "OFF",
  schoolEnforcement: true,
});
assert(!off.applies && off.reason === "CLASS_OPTED_OUT", "a class can opt out");

const disabled = resolveSpa({
  assignmentScope: "ARTS",
  classroomStream: "ARTS",
  classroomPolicy: "INHERIT",
  schoolEnforcement: false,
});
assert(!disabled.applies && disabled.reason === "STREAMS_OFF", "streams disabled means no filtering");

// --- Stream exception -------------------------------------------------------
const exception = resolveSpa({
  assignmentScope: "ARTS",
  allowAllStudents: true,
  classroomStream: null,
  classroomPolicy: "INHERIT",
  schoolEnforcement: true,
});
assert(
  exception.scope === "ARTS" && exception.exception,
  "the exception keeps the Arts label"
);
assert(
  isStreamAllowedByScope(exception, "SCIENCE") && isStreamAllowedByScope(exception, null),
  "the exception includes the other stream and unassigned students"
);
assert(!isGradebookStreamScoped(exception), "the exception does not split the gradebook");
assert(isGradebookStreamScoped(arts), "a normal Arts subject still splits the gradebook");

const allWithException = resolveSpa({
  assignmentScope: "ALL",
  allowAllStudents: true,
  classroomStream: null,
  classroomPolicy: "INHERIT",
  schoolEnforcement: true,
});
assert(!allWithException.exception, "ALL has nothing to except from");

// --- Suggestions ------------------------------------------------------------
assert(suggestSpa({ subjectDefault: "SCIENCE" }).scope === "ALL", "a class without a stream seeds ALL");
assert(
  suggestSpa({ subjectDefault: "SCIENCE" }).needsReview,
  "a non-ALL subject default is flagged for review"
);
assert(suggestSpa({ subjectDefault: "SCIENCE", classroomStream: "ARTS" }).scope === "ARTS", "a class stream wins");
assert(!suggestSpa({ subjectDefault: "SCIENCE", classroomStream: "ARTS" }).needsReview, "class stream needs no review");

summary("stream-scope-resolution");
