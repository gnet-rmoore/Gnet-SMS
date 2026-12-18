import { assertStudentStream } from "../services/identity/src/lib/studentStreams.ts";
import { validateStudentRows } from "../services/identity/src/domain/bulkImport.ts";
import { admissionStream } from "../src/lib/studentStreams.ts";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" STUDENT STREAM TESTS");
console.log("=========================================\n");

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err: any) {
    return err?.code || null;
  }
}

assert(
  codeOf(() => assertStudentStream({ role: "TEACHER", rawStream: "ARTS", enforcement: false })) ===
    "STREAM_NOT_FOR_ROLE",
  "non-students cannot carry a stream"
);
assert(
  codeOf(() => assertStudentStream({ role: "STUDENT", rawStream: "general", enforcement: false })) ===
    "STREAM_INVALID",
  "unknown stream values are rejected"
);
assert(
  assertStudentStream({ role: "STUDENT", rawStream: null, enforcement: true }) === null,
  "a learner without a stream is allowed even when streams are enforced"
);
assert(
  assertStudentStream({ role: "STUDENT", rawStream: "arts", enforcement: true }) === "ARTS",
  "stream values are normalized"
);
assert(
  assertStudentStream({ role: "STUDENT", rawStream: null, enforcement: false }) === null,
  "enforcement off allows no stream"
);

const gradeLevels = [{ id: "g1", name: "Grade 1" }];
const base = {
  gradeLevels,
  existingEmails: new Set<string>(),
  streamEnforcement: false,
};

const valid = validateStudentRows({
  ...base,
  rows: [
    { name: "Ada", email: "ada@example.com", gradeLevelId: "g1", stream: "arts" },
  ],
});
assert(valid.canImport, "a valid Arts row imports");
assert(valid.prepared[0]?.stream === "ARTS", "prepared row stores the normalized stream");

const invalid = validateStudentRows({
  ...base,
  rows: [
    { name: "Ada", email: "ada@example.com", gradeLevelId: "g1", stream: "general" },
  ],
});
assert(!invalid.canImport, "an invalid stream blocks the row");
assert(
  invalid.rows[0]?.errors.some((message) => message.includes("ARTS or SCIENCE")),
  "the invalid stream error is explained"
);

const missing = validateStudentRows({
  ...base,
  streamEnforcement: true,
  rows: [{ name: "Ada", email: "ada@example.com", gradeLevelId: "g1" }],
});
assert(missing.canImport, "enforcement does not block a row without a stream");
assert(missing.prepared[0]?.stream === null, "an unassigned student imports without a stream");
assert(
  missing.warnings.some((message) => message.includes("no Arts/Science stream")),
  "the missing stream is reported as a warning"
);

const disabled = validateStudentRows({
  ...base,
  rows: [{ name: "Ada", email: "ada@example.com", gradeLevelId: "g1" }],
});
assert(disabled.canImport, "schools without streams are unaffected");
assert(disabled.prepared[0]?.stream === null, "no stream is stored when none was supplied");

assert(
  admissionStream({ stream: "ARTS", notes: JSON.stringify({ stream: "SCIENCE" }) }) === "ARTS",
  "the admission stream column wins over notes"
);
assert(
  admissionStream({ notes: JSON.stringify({ stream: "science" }) }) === "SCIENCE",
  "legacy admission notes are a fallback"
);
assert(admissionStream({ notes: "not json" }) === null, "broken notes do not throw");
assert(admissionStream({ stream: "general" }) === null, "invalid streams are ignored");

summary("student-stream");
