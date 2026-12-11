import {
  parseGradebookDocument as parseSpaDocument,
  independentColumnsForTrack,
  resolveGradebookCategories as resolveSpaCategories,
  serializeGradebookDocument,
} from "../src/lib/gradebookConfig.ts";
import {
  mergeStructureColumns,
  parseGradebookDocument as parseApiDocument,
  resolveGradebookCategories as resolveApiCategories,
  resolveEffectiveAssessmentStructure as resolveApiStructure,
} from "../services/academic/src/lib/assessmentStructure.ts";
import {
  parseGradebookDocument as parseIdentityDocument,
  serializeGradebookDocument as serializeIdentityDocument,
} from "../services/identity/src/lib/gradebookConfig.ts";
import { resolveEffectiveAssessmentStructure as resolveSpaStructure } from "../src/lib/assessmentStructure.ts";
import {
  isSubjectAvailableToStream,
  normalizeStudentStream,
  resolveGradebookStream,
  studentStreamLabel,
} from "../src/lib/studentStreams.ts";
import { isStreamScopedGradebook } from "../src/features/gradebook/lib/streamTabs.ts";
import { structureStreamForRow } from "../services/academic/src/lib/gradebookStreamScope.ts";
import { createAssert } from "./helpers/assert.ts";
import fs from "node:fs";
import path from "node:path";

const { assert, summary } = createAssert();

console.log("=========================================");
console.log(" ARTS / SCIENCE STREAM TESTS");
console.log("=========================================\n");

const hw = {
  shortCode: "HW",
  label: "Homework",
  weightPct: 50,
  maxScore: 10,
  componentType: "HOMEWORK",
  isActive: true,
};
const artsColumn = { ...hw, shortCode: "ART1", code: "ART1", label: "Arts Studio", weightPct: 70 };
const scienceColumn = { ...hw, shortCode: "LAB", code: "LAB", label: "Lab Work", weightPct: 60 };

const legacyArray = JSON.stringify([hw]);
const legacyCategories = JSON.stringify({ categories: [hw] });
const version2 = JSON.stringify({
  version: 2,
  default: [hw],
  tracks: { ARTS: [artsColumn], SCIENCE: [scienceColumn] },
});
const lowerCaseTracks = JSON.stringify({
  version: 2,
  default: [hw],
  tracks: { arts: [artsColumn] },
});
const invalidDefaultWithTrack = JSON.stringify({
  version: 2,
  default: [{ weightPct: "bad" }],
  tracks: { ARTS: [artsColumn] },
});

for (const [name, raw] of [
  ["legacy array", legacyArray],
  ["legacy categories", legacyCategories],
  ["v2 tracks", version2],
  ["lowercase track keys", lowerCaseTracks],
  ["invalid default with a valid track", invalidDefaultWithTrack],
  ["invalid JSON", "{not-json"],
  ["empty", ""],
] as const) {
  assert(
    JSON.stringify(parseSpaDocument(raw)) === JSON.stringify(parseApiDocument(raw)),
    `SPA and academic normalizers agree for ${name}`
  );
  assert(
    JSON.stringify(parseSpaDocument(raw)) === JSON.stringify(parseIdentityDocument(raw)),
    `SPA and identity normalizers agree for ${name}`
  );
}

assert(
  resolveSpaCategories(version2, "ARTS")[0]?.shortCode === "ART1",
  "Arts resolves the Arts track"
);
assert(
  resolveSpaCategories(version2, "SCIENCE")[0]?.shortCode === "LAB",
  "Science resolves the Science track"
);
assert(
  resolveSpaCategories(version2, null)[0]?.shortCode === "HW",
  "No stream resolves the default track"
);
assert(
  resolveSpaCategories(lowerCaseTracks, "ARTS")[0]?.shortCode === "ART1",
  "lowercase track keys are normalized"
);
assert(
  resolveApiCategories(version2, "ARTS")[0]?.shortCode === "ART1" &&
    resolveApiCategories(version2, "SCIENCE")[0]?.shortCode === "LAB",
  "academic resolver matches the SPA resolver"
);
assert(
  JSON.parse(serializeGradebookDocument(parseSpaDocument(version2))).version === 2,
  "serializer writes version 2"
);
const identityRoundTrip = parseIdentityDocument(
  serializeIdentityDocument(parseSpaDocument(version2))
);
assert(
  identityRoundTrip.default[0]?.shortCode === "HW" &&
    identityRoundTrip.tracks.ARTS?.[0]?.shortCode === "ART1" &&
    identityRoundTrip.tracks.SCIENCE?.[0]?.shortCode === "LAB",
  "identity document round-trips without losing tracks"
);

const copyDocument = parseSpaDocument(version2);
const copiedToScience = independentColumnsForTrack({
  columns: copyDocument.default,
  document: copyDocument,
  targetTrack: "SCIENCE",
});
assert(
  copiedToScience[0]?.shortCode === "HW" &&
    copiedToScience[0]?.id !== "HW" &&
    copiedToScience[0]?.id !== copyDocument.tracks.SCIENCE?.[0]?.id,
  "copying a structure gives the target track fresh column ids"
);
const copiedAgain = independentColumnsForTrack({
  columns: copyDocument.default,
  document: { ...copyDocument, tracks: { ...copyDocument.tracks, SCIENCE: copiedToScience } },
  targetTrack: "SCIENCE",
});
assert(
  copiedAgain[0]?.id !== copiedToScience[0]?.id,
  "a second copy never collides with the first"
);

const merged = mergeStructureColumns([
  [{ id: "HW", shortCode: "HW", weightPct: 20 }],
  [
    { id: "HW", shortCode: "HW", weightPct: 20 },
    { id: "LAB", shortCode: "LAB", weightPct: 30 },
  ],
]);
assert(merged.length === 2 && merged[1].id === "LAB", "stream columns merge by id");
assert(
  resolveSpaCategories(legacyArray, "ARTS")[0]?.shortCode === "HW",
  "legacy config falls back to default for every stream"
);

// Resolution precedence: custom assessment > stream track > default > built-in.
const customAssessment = JSON.stringify([
  { id: "custom", shortCode: "CUS", label: "Custom", weightPct: 100 },
]);
assert(
  resolveSpaStructure({
    componentStructureRaw: customAssessment,
    structureCustom: true,
    schoolGradebookConfigRaw: version2,
    stream: "ARTS",
  }).columns[0]?.id === "custom",
  "custom assessment structure wins over the stream track"
);
assert(
  resolveSpaStructure({ schoolGradebookConfigRaw: version2, stream: "ARTS" }).columns[0]
    ?.shortCode === "ART1",
  "stream track wins over the default"
);
assert(
  resolveSpaStructure({ schoolGradebookConfigRaw: version2 }).columns[0]?.shortCode === "HW",
  "default track is used when the student has no stream"
);
assert(
  structureStreamForRow({ streamScoped: false, studentStream: "ARTS" }) === null &&
    structureStreamForRow({ streamScoped: false, studentStream: "SCIENCE" }) === null,
  "a shared All-students subject uses the Default structure for both streams"
);
assert(
  structureStreamForRow({ streamScoped: true, studentStream: "arts" }) === "ARTS" &&
    structureStreamForRow({ streamScoped: true, studentStream: "SCIENCE" }) === "SCIENCE",
  "a stream-scoped subject selects the student's track"
);
assert(
  structureStreamForRow({ streamScoped: true, studentStream: null }) === null,
  "a stream-scoped row without a stream falls back to Default until assigned"
);
assert(
  resolveSpaStructure({ schoolGradebookConfigRaw: null }).source === "default",
  "built-in default is the last resort"
);
assert(
  resolveApiStructure({ schoolGradebookConfigRaw: version2, stream: "SCIENCE" }).columns[0]
    ?.shortCode === "LAB",
  "academic resolver applies the stream track"
);

assert(normalizeStudentStream("arts") === "ARTS", "Arts is normalized");
assert(normalizeStudentStream(" Science ") === "SCIENCE", "Science is normalized");
assert(normalizeStudentStream("general") === null, "Unknown stream is rejected");
assert(studentStreamLabel("ARTS") === "Arts", "Stream label is readable");

assert(isSubjectAvailableToStream("ALL", "ARTS"), "ALL subjects are open to Arts");
assert(isSubjectAvailableToStream("ALL", "SCIENCE"), "ALL subjects are open to Science");
assert(isSubjectAvailableToStream("ARTS", "ARTS"), "Arts-only subjects are open to Arts");
assert(!isSubjectAvailableToStream("ARTS", "SCIENCE"), "Arts-only subjects reject Science");
assert(isSubjectAvailableToStream("SCIENCE", "SCIENCE"), "Science-only subjects are open to Science");
assert(!isSubjectAvailableToStream("SCIENCE", "ARTS"), "Science-only subjects reject Arts");
assert(!isSubjectAvailableToStream("SCIENCE", null), "Unassigned students do not pass a scoped subject");

assert(
  resolveGradebookStream({ enforcement: false, studentStream: "ARTS" }).stream === null,
  "streams are ignored when enforcement is off"
);
assert(
  resolveGradebookStream({ enforcement: true, studentStream: "ARTS" }).stream === "ARTS",
  "student stream resolves when enforcement is on"
);
assert(
  resolveGradebookStream({ enforcement: true, studentStream: "ARTS", queryStream: "SCIENCE" })
    .error === "Student is not in the selected stream",
  "conflicting stream filters are rejected"
);
assert(
  resolveGradebookStream({ enforcement: true }).error ===
    "Assign a stream before using the gradebook",
  "missing stream is explained"
);

assert(
  !isStreamScopedGradebook({
    streamEnforcement: false,
    subjectStreamScope: "ARTS",
    subjectStreamScopeApplies: true,
  }),
  "no stream tabs when the school does not enforce streams"
);
assert(
  !isStreamScopedGradebook({
    streamEnforcement: true,
    subjectStreamScope: "ALL",
    subjectStreamScopeApplies: true,
  }),
  "an All-students subject keeps one table even when streams are enforced"
);
assert(
  !isStreamScopedGradebook({
    streamEnforcement: true,
    subjectStreamScope: "ARTS",
    subjectStreamScopeApplies: false,
  }),
  "an ignored scope (no assignment or class opted out) keeps one table"
);
assert(
  isStreamScopedGradebook({
    streamEnforcement: true,
    subjectStreamScope: "ARTS",
    subjectStreamScopeApplies: true,
  }),
  "an Arts-only subject gets the stream tabs"
);
assert(
  isStreamScopedGradebook({
    streamEnforcement: true,
    subjectStreamScope: "science",
    subjectStreamScopeApplies: true,
  }),
  "a Science-only subject gets the stream tabs (case-insensitive)"
);

const gradingSettingsSource = fs.readFileSync(
  path.join(
    import.meta.dirname,
    "..",
    "src/features/settings/components/GradingSettingsTab.tsx"
  ),
  "utf8"
);
assert(
  !/tracks\.(ARTS|SCIENCE)\s*=/.test(gradingSettingsSource),
  "enabling streams never copies the Default structure into Arts or Science"
);

summary("gradebook-streams");
