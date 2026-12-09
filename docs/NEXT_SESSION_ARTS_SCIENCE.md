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

## Known follow-ups (not blocking the toggle-off legacy path)

- Column “fork” migration tool and affected-grade counts on removal are not built;
  removal already warns and never deletes grade entries.
- Grade Review batches show rows, not per-stream column tabs.
- Translations: new stream labels fall back to English defaults (i18n gate already
  has unrelated pre-existing missing leaves).
- Admission stream is stored in application notes and applied at enrollment; it is
  not yet a first-class column on `AdmissionApplication`.
