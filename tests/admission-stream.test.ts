import {
  buildAdmissionApiPayload,
  emptyAdmissionApplicationForm,
  studentToAdmissionApplicationForm,
  validateAdmissionForm,
  validateAdmissionStep,
} from "../src/features/admission-form/schema.ts";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" ADMISSION STREAM TESTS");
console.log("=========================================\n");

const base = {
  ...emptyAdmissionApplicationForm(),
  firstName: "Ada",
  lastName: "Lovelace",
  gradeLevelId: "g1",
};

const missing = validateAdmissionStep("student", base, "staff", { streamRequired: true });
assert(missing.stream === "required", "enforcement requires a stream on the student step");

const filled = validateAdmissionStep(
  "student",
  { ...base, stream: "ARTS" },
  "staff",
  { streamRequired: true }
);
assert(!filled.stream, "a chosen stream satisfies the requirement");

const legacy = validateAdmissionStep("student", base, "staff");
assert(!legacy.stream, "schools without streams are unaffected");

const wholeForm = validateAdmissionForm(base, "staff", { streamRequired: true });
assert(wholeForm.student?.stream === "required", "the wizard-level validation enforces the stream");

const payload = buildAdmissionApiPayload({
  form: { ...base, stream: "SCIENCE" },
  gradeLevelName: "Grade 1",
});
assert(payload.stream === "SCIENCE", "the stream is sent as a first-class field");
assert(
  JSON.parse(payload.notes).stream === "SCIENCE",
  "the stream is also carried in application notes for legacy readers"
);

const legacyPayload = buildAdmissionApiPayload({ form: base, gradeLevelName: "Grade 1" });
assert(legacyPayload.stream === null, "no stream is sent when the school does not use streams");
assert(
  JSON.parse(legacyPayload.notes).stream === undefined,
  "no stream is written to notes when the school does not use streams"
);

const prefilled = studentToAdmissionApplicationForm({ name: "Ada L", stream: "ARTS" });
assert(prefilled.stream === "ARTS", "editing an existing student prefills the stream");

summary("admission-stream");
