# Arts/Science Streams — Session Status

> Full spec: `docs/ARTS_SCIENCE_STREAMS_AND_GRADEBOOK_PLAN.md`

## Done in this pass

Foundation (verified before this pass):

- `src/lib/studentStreams.ts` (normalize, resolve, subject availability)
- v2 Gradebook config (`default` + `ARTS`/`SCIENCE`) in the SPA, Academic **and Identity** normalizers
- Stream-aware `resolveEffectiveAssessmentStructure`
- Schema fields + idempotent SQL migrations (identity, classroom, academic)
- Identity user lookup returns `stream`
- Grade import template/preview/import accepts and validates `stream`
- Tests: `tests/gradebook-streams.test.ts` (41 passing)

Implemented now:

1. **Streams setup wizard** — Settings → Grading → Structure has an Arts/Science card
   (enable toggle with preflight counts, Default/Arts/Science tabs, Copy from Default /
   other stream, Reset, per-track weight/max-point warnings, cross-track column-ID
   conflicts, save-all-tracks with a diff confirmation, `Assign missing` link).
2. **Student stream fields** — Students page filter + badge + bulk assign, both Edit Student
   modals (Students and Registrar), student CSV/XLSX import (Stream column + drop-down +
   preview), student profile badge, parent children badge.
3. **Gradebook stream tabs** — teacher/admin assessment gradebook shows
   All (read-only) / Arts / Science / Needs stream tabs with per-tab column sets,
   per-row structure IDs, locked unassigned rows and `?stream=` URL persistence.
4. **Per-stream downloads** — School-Wide Grade Import ZIP bundles are generated per
   stream (`<Subject> - Arts.xlsx`), the manifest records each file's stream, and the
   simple template carries an optional **Stream** recognition column.
5. **School-Wide stream selector** — Stream filter on the grade import page; templates
   resolve that stream's roster and structure columns.
6. **Server-side column validation** — `upsertComponentGradeEntry`,
   `bulkUpsertComponentGrades`, grade import, online-exam grade push and report totals
   resolve the student's stream structure; cross-stream columns return
   `COLUMN_NOT_IN_STREAM` / `UNKNOWN_GRADE_COLUMN`; mismatched rows return
   `STREAM_MISMATCH` / `STREAM_AMBIGUOUS` / `STREAM_UNASSIGNED_STUDENT`.
7. **Report card / online exam / parent portal resolution** — gradesheets take the
   student's stream, StudentGrades and ReportCard resolve per child, report-card payload
   carries the stream, online-exam pushes map columns per student, parent children API
   includes `stream`.
8. **Tests** — `tests/gradebook-streams.test.ts` (extended, 41),
   `tests/student-stream.test.ts` (13), `tests/grades-import-stream.test.ts` (8),
   plus existing gradebook / grades-import / bulk-import / school-settings suites.

## Verification commands

```bash
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node node_modules/tsx/dist/cli.mjs tests/gradebook-streams.test.ts
node node_modules/tsx/dist/cli.mjs tests/grades-import.test.ts
node node_modules/vite/bin/vite.js build
```

## Follow-ups

Completed in the 2026-12-09 continuation:

- **Column fork migration tool** - `GET /gradebook/column-usage` and
  `POST /gradebook/column-fork[/preview]`. Entries are attributed to a stream
  through their student, other streams and unassigned students are never
  moved, target-slot conflicts are skipped, and every move writes a
  `GradeHistory` record. The Settings → Grading stream editor shows a Fork
  button on shared ids with different semantics and includes the affected
  grade count in the removal confirmation.
- **Grade Review stream tabs** - review rows carry the student's stream and
  the column resolved from their own stream structure; each submission batch
  has All/Arts/Science/No stream tabs grouped by column.
- **Admission stream is first-class** - `AdmissionApplication.stream` (with
  an additive manual SQL migration) is written by the admission forms,
  editable through the review update, and used at enrollment. JSON notes are
  still read as a fallback for legacy rows. The admissions list and review
  stage show the stream badge.
- **Core stream labels translated** in all six complete locales (Stream,
  Arts, Science, Unassigned, choose/required hints, gradebook stream hints).

Still open:

- Some secondary stream labels (curriculum subject scope, classroom stream
  hints, grading track names) still use English defaults.
- Grade Review column metadata falls back to the raw column id when the
  academic service cannot resolve a structure (e.g. offline identity).
