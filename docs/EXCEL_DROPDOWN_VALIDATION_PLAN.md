# Excel Import Template Dropdown Validation Implementation Plan

Status: implemented on 2026-11-28; this document records the shipped design and verification.

## 1. Objective

Add native Microsoft Excel Data Validation (List) drop-downs to every generated bulk import workbook, backed by a visible `Dropdown_Options` worksheet and workbook-scoped named ranges. The drop-downs must replace the current "extra keys file / extra key field" pattern where the value itself is already accepted by the import parser, while preserving all existing headers, values, formulas, sheet names, and workbook structure. For Students, keep the current minimal headers but append optional parent/guardian columns because parent accounts are created from the same import row.

Important constraint: CSV cannot contain native Excel Data Validation. Roster templates that are currently CSV/ZIP must gain `.xlsx` equivalents. Existing CSV/ZIP endpoints must remain available for compatibility, but the SPA should download the new `.xlsx` templates.

## 2. Current state audit

### 2.1 Template inventory

| Template | Current generator | Format | Sheets / files | Delivery |
|---|---|---|---|---|
| Students | `studentImportTemplateCsv()` in `services/identity/src/domain/bulkImport.ts:855-860` | CSV | `student-import-template.csv` | `GET /api/schools/:schoolId/students/import/template.csv` |
| Student keys | `studentImportKeysCsv(rows)` in `services/identity/src/domain/bulkImport.ts:862-869` | CSV | `student-import-keys.csv` inside ZIP | `GET /api/schools/:schoolId/students/import/template.zip` |
| Staff | `staffImportTemplateCsv()` in `services/identity/src/domain/bulkImport.ts:871-876` | CSV | `staff-import-template.csv` | `GET /api/schools/:schoolId/staff/import/template.csv` |
| Teachers | `teacherImportTemplateCsv()` in `services/identity/src/domain/bulkImport.ts:878-883` | CSV | `teacher-import-template.csv` | `GET /api/schools/:schoolId/teachers/import/template.csv` |
| Grades | `buildGradeImportWorkbook()` in `src/features/grade-import/gradeImportTemplate.ts:121-211` | XLSX | `Grades`, `Structure`, `Grade Legend`, `Instructions` | Client download after `GET /api/schools/:schoolId/gradebook/import/template` JSON descriptor |
| Lesson Plans | `downloadLessonPlanTemplate()` in `src/features/lesson-plans/parseLessonPlanSheet.ts:340-381` | XLSX | `Lesson Plans`, `Instructions` | Client download only |
| Exam / Question Bank | `downloadQuestionTemplate()` in `src/features/online-exam/parseQuestionSheet.ts:96-125` | XLSX | `Questions`, `Instructions` | Client download only |

There are no static `.xlsx`, `.xls`, or `.csv` template files in the repository. All templates are generated at runtime.

### 2.2 Existing headers

Legacy students CSV (`services/identity/src/domain/bulkImport.ts:855-860`):

```text
name,email,studentIdNumber,gradeLevel,feeCohort,classroomCode
```

The Students XLSX replaces `gradeLevel` and `classroomCode` with a single `classGroup` column and appends `parentName`, `parentEmail`, `parentPhone`, `parent2Name`, `parent2Email`, `parent2Phone`. The server resolves the class group name (or code) to `gradeLevelId` and a homeroom classroom membership. Legacy CSV/ZIP uploads still accept `gradeLevel` and `classroomCode`. Do not add generated credential columns to the template; see section 4.1.

Staff (`services/identity/src/domain/bulkImport.ts:871-876`):

```text
name,email,employeeId,role,department,designation,phone,dob,gender,address,joiningDate,documents,customFields
```

Teachers (`services/identity/src/domain/bulkImport.ts:878-883`):

```text
name,email,employeeId,department,designation,phone,dob,gender,address,joiningDate
```

Grades (`src/features/grade-import/gradeImportTemplate.ts:10-30`):

```text
Student ID | Student Name | Student Number | Subject ID | Subject | Grading Class ID | Assessment ID | Assessment | Column ID | Column Code | Column | Max Score | Score | Incomplete | Note | Notes | Letter (CLASS legend) | Weight % | Legend category
```

Lesson Plans (`src/features/lesson-plans/parseLessonPlanSheet.ts:23-39`):

```text
Title | Date | Subject | Grade Level | Classroom | Duration (min) | Period | Objectives | Standards | Warm-up | Activities | Materials | Assessment | Differentiation | Homework
```

Questions (`src/features/online-exam/parseQuestionSheet.ts:23-34`):

```text
Type | Question | Option A | Option B | Option C | Option D | Correct Answer | Points | Case Sensitive | Image
```

### 2.3 Native validation gap

- The installed SheetJS Community Edition is `xlsx@0.18.5` (`package.json:205`).
- Its writer has only a placeholder comment for validation: `node_modules/xlsx/xlsx.js:15099` (`/* dataValidations */`). It does not emit `ws['!dataValidation']`.
- Searches across `src/` and `services/` found no existing `dataValidation`, `!dataValidation`, or `DataValidation` implementation.
- Therefore the implementation must inject OOXML `<dataValidations>` directly into the generated `.xlsx` package after SheetJS writes the workbook.

## 3. Core decisions

1. **Use native XLSX validation only.** Add `.xlsx` roster templates; keep CSV/ZIP routes as legacy fallbacks.
2. **Do not switch workbook libraries.** Rewriting with `exceljs` risks changing formatting, sheet order, and generated XML. Keep SheetJS as the workbook author and post-process only the required XML parts.
3. **Use a shared post-processor.** Generate the workbook with SheetJS, write to a `Uint8Array`, inject defined names and validation XML, then download the resulting blob.
4. **Add a visible `Dropdown_Options` sheet to every generated/enhanced workbook.** Row 1 contains the list key; rows 2+ contain selectable values.
5. **Use workbook defined names for every list.** Names point to dynamic ranges on `Dropdown_Options` so maintainers can add/remove options in one place.
6. **Server validation remains authoritative.** Drop-downs guide input only. Parsers and services must not trust workbook validation as authorization or data integrity.
7. **Preserve existing workbook content except the intentional Students `classGroup` change.** Keep examples, IDs, formulas, sheet names, and existing values intact. `Dropdown_Options` is the structural addition; the student template intentionally replaces `gradeLevel` + `classroomCode` with `classGroup`.
8. **Do not add drop-downs to free text, dates, numbers, JSON, URLs, or required internal ID columns.**
9. **Use `errorStyle="stop"` for normal data rows.** Use `errorStyle="warning"` only on generated example rows whose sample value is not guaranteed to exist in tenant-specific option data.
10. **Show the drop-down arrow.** In OOXML, `showDropDown="0"` means the arrow is visible; `showDropDown="1"` hides it.

## 4. Dropdown column matrix

Ranges assume row 1 is the header row and example data starts at row 2. Maximum data rows follow existing import limits.

### 4.1 Students XLSX

Sheet name: `Students`. Use one `classGroup` column in place of separate `gradeLevel` and `classroomCode` columns, then append optional guardian columns. `parseRosterFile()` reads the first sheet, so `Students` must remain the first worksheet.

Headers in order:

```text
name | email | studentIdNumber | classGroup | feeCohort | parentName | parentEmail | parentPhone | parent2Name | parent2Email | parent2Phone
```

Why parent columns are required:

- `parentEmail` is the trigger that creates/links a parent account in `services/identity/src/services/bulkImportService.ts:614-646`.
- `parentName` and `parentPhone` populate the created parent user (`:617-625`).
- `parent2Email`, `parent2Name`, and `parent2Phone` create/link the second guardian (`:648-679`).
- Generated `parentTemporaryPassword` and `parentAccessCode` values are produced after account creation (`:631,637,665,671`) and exported in the credentials CSV (`src/features/bulk-import/parseSpreadsheet.ts:134-220`). They must not be input columns in the import template.
- The single-parent wording in `docs/BULK_IMPORT_PLAN.md:103` is superseded by the two-guardian note at `:275`; the current code and credentials CSV support two guardians. This plan follows the implementation.

| Column | Header | Options source | Named range | Validation range |
|---|---|---|---|---|
| D | `classGroup` | Tenant homeroom/class-group name from the existing keys loader | `DV_StudentClassGroup` | `D2:D1501` |
| E | `feeCohort` | Static `NEW`, `RETURNING` | `DV_FeeCohort` | `E2:E1501` |

No drop-downs for `name`, `email`, `studentIdNumber`, or any parent/guardian column. Parent emails are free-text emails with server-side format, duplicate, cross-school, and student-email conflict checks (`services/identity/src/domain/bulkImport.ts:513-543`). `parent2Email` is conditionally required when `parent2Name` or `parent2Phone` is filled (`:515-522`). Do not try to encode these cross-field rules as list drop-downs; keep them server-authoritative.

Example values in A-E and a primary-guardian example in F-H; leave I-K empty:

```text
Ada Lovelace | ada.lovelace@example.com | 100456 | Grade 7-A | NEW | Ada Parent | parent.ada@example.com | +2315550002 | (blank) | (blank) | (blank)
```

Because `Grade 7-A` may not exist for a school, row 2 gets warning-level validation for D; rows 3-1501 use stop-level validation. Column E uses stop-level validation from row 2 onward. Parent/guardian columns F-K have no validation rules. Unknown class groups fail server validation; the server derives `gradeLevelId` from the resolved homeroom and adds the student as a classroom member after account creation.

### 4.2 Staff XLSX

Sheet name: `Staff`. Headers stay identical to the current CSV.

| Column | Header | Options source | Named range | Validation range |
|---|---|---|---|---|
| D | `role` | Actor-filtered school-assignable roles from `staffRolesAllowedForActor()`; exclude `STUDENT`, `PARENT`, and platform-only `SUPER_ADMIN` | `DV_StaffRole` | `D2:D1501` |
| I | `gender` | Static `MALE`, `FEMALE`, `OTHER` | `DV_Gender` | `I2:I1501` |

No drop-downs for `department`, `designation`, `phone`, `dob`, `address`, `joiningDate`, `documents`, or `customFields`. There is no canonical department/designation catalog, and `documents`/`customFields` are structured JSON.

### 4.3 Teacher XLSX

Sheet name: `Teachers`. Headers stay identical to the current CSV.

| Column | Header | Options source | Named range | Validation range |
|---|---|---|---|---|
| H | `gender` | Static `MALE`, `FEMALE`, `OTHER` | `DV_Gender` | `H2:H1501` |

Do not add a `role` column. Teacher imports are hard-restricted to `TEACHER` in `services/identity/src/domain/bulkImport.ts:833-837`; exposing a role list would imply a choice that does not exist.

### 4.4 Grades XLSX

Existing sheets stay in order: `Grades`, `Structure`, `Grade Legend`, `Instructions`; append `Dropdown_Options`.

| Sheet | Column | Header | Options source | Named range | Validation range |
|---|---|---|---|---|---|
| `Grades` | N | `Incomplete` | Static `TRUE`, `FALSE` | `DV_TrueFalse` | `N2:N2001` |

Do not add drop-downs to `Student ID`, `Subject ID`, `Grading Class ID`, `Assessment ID`, `Column ID`, `Column Code`, `Score`, `Note`, `Notes`, `Letter (CLASS legend)`, `Weight %`, or `Legend category`. The parser requires ID columns (`src/features/grade-import/parseGradeTemplate.ts:31-37`); score is numeric; notes are free text; letter/weight/category are derived and ignored on upload.

`Structure.Component Type` and `Grade Legend.Category` are generated reference data from school gradebook config, not upload inputs. Leave them unchanged in this phase.

### 4.5 Lesson Plans XLSX

Existing sheets stay in order: `Lesson Plans`, `Instructions`; append `Dropdown_Options`.

| Column | Header | Options source | Named range | Validation range |
|---|---|---|---|---|
| C | `Subject` | Tenant subject names already loaded for the lesson planner | `DV_LessonSubject` | `C2:C201` |
| D | `Grade Level` | Tenant grade level names | `DV_LessonGrade` | `D2:D201` |
| E | `Classroom` | Tenant classroom names | `DV_LessonClassroom` | `E2:E201` |
| G | `Period` | Active bell-schedule period labels; static `Period 1`-`Period 8` only as fallback | `DV_LessonPeriod` | `G2:G201` |

No drop-downs for `Date` (`YYYY-MM-DD`), `Duration (min)` (number), or free-text pedagogy columns.

The example row uses `Mathematics`, `Grade 5`, `5A`, and `Period 1`, which may not exist for every school or schedule. Keep the example values unchanged but apply warning-level validation to C, D, E, and G on row 2; use stop-level validation from row 3 onward.

### 4.6 Exam / Question Bank XLSX

Existing sheets stay in order: `Questions`, `Instructions`; append `Dropdown_Options`.

| Column | Header | Options source | Named range | Validation range |
|---|---|---|---|---|
| A | `Type` | Static canonical labels: `Multiple Choice`, `True/False`, `Fill in the blank`, `Essay` | `DV_QuestionType` | `A2:A101` |
| I | `Case Sensitive` | Static `Yes`, `No` | `DV_YesNo` | `I2:I101` |

Do not add a single drop-down to `Correct Answer`. It is deliberately free text for `Fill in the blank`, blank for `Essay`, `A`-`D` for multiple choice, and `True`/`False` for true/false. A single list would block valid inputs. Dependent answer validation may be a later enhancement with warning-level rules only; it is out of scope here.

## 5. OOXML implementation specification

### 5.1 New shared module

Create `src/features/import-templates/`:

- `types.ts`: `DropdownList`, `DropdownRule`, `WorkbookValidationSpec`, `TemplateOptionSet`.
- `optionLists.ts`: static lists (`gender`, `fee cohort`, `yes/no`, `true/false`, `question type`).
- `buildWorkbook.ts`: builds an XLSX from headers/examples plus `Dropdown_Options`, then finalizes it with validations.
- `injectDataValidations.ts`: OOXML post-processor.
- `download.ts`: Blob-based browser download helper.
- `index.ts`: exports.

Add direct dependency `fflate` to `package.json` (already present transitively at `0.8.2`) and add script `test:import-templates`.

### 5.2 `Dropdown_Options` layout

Row 1 is a human-readable key; rows 2+ are values. Example for a Staff workbook:

```text
A1: Staff Role        B1: Gender
A2: SCHOOL_ADMIN      B2: MALE
A3: PRINCIPAL         B3: FEMALE
...
                      B4: OTHER
```

Each populated column gets a dynamic defined name. Use `INDEX`/`COUNTA` rather than a fixed range:

```text
DV_StaffRole = Dropdown_Options!$A$2:INDEX(Dropdown_Options!$A:$A,MAX(2,COUNTA(Dropdown_Options!$A:$A)))
DV_Gender    = Dropdown_Options!$B$2:INDEX(Dropdown_Options!$B:$B,MAX(2,COUNTA(Dropdown_Options!$B:$B)))
```

If a list is empty, emit no validation rule for that column rather than an empty list.

### 5.3 Named range rules

- Names must start with a letter or underscore, contain only letters/digits/underscore/period, and be unique per workbook.
- Keep names stable across releases so tests and users can rely on them.
- `formula1` in validation XML is the bare defined name (`DV_Gender`), not `=DV_Gender`.

### 5.4 Validation XML

Per target worksheet, inject one `<dataValidations>` block containing one `<dataValidation>` per column:

```xml
<dataValidations count="1">
  <dataValidation type="list" allowBlank="1" showDropDown="0"
    showInputMessage="1" promptTitle="Select a value" prompt="Use the drop-down arrow."
    showErrorMessage="1" errorStyle="stop"
    errorTitle="Invalid value" error="Choose a value from the drop-down list."
    sqref="H2:H1501">
    <formula1>DV_Gender</formula1>
  </dataValidation>
</dataValidations>
```

For example rows with dynamic tenant values that may not exist, create a second rule for `sqref="D2"` with `errorStyle="warning"` and keep `errorStyle="stop"` from row 3 onward. The `count` attribute must equal the number of `<dataValidation>` elements in that block. Keep option values in `Dropdown_Options` contiguous with no blank rows between values.

### 5.5 Injection algorithm

`injectDataValidations.ts` must:

1. Receive the SheetJS `Uint8Array` output and a `WorkbookValidationSpec`.
2. Unzip with `fflate.unzipSync`.
3. Read `xl/workbook.xml` and `xl/_rels/workbook.xml.rels`; resolve sheet names to `xl/worksheets/sheetN.xml` via `r:id`. Do not assume sheet order.
4. Add `<definedNames>` to `xl/workbook.xml` immediately after `</sheets>` (or before `<calcPr>` if present), preserving all other XML.
5. For each target worksheet XML:
   - Insert `<dataValidations>` after all elements that must precede it (`sheetData`, `mergeCells`, `conditionalFormatting`) and before the first later element (`hyperlinks`, `printOptions`, `pageMargins`, `pageSetup`, `headerFooter`, `ignoredErrors`, `drawing`, etc.). If none exist, insert before `</worksheet>`.
   - XML-escape all attribute values.
   - Preserve every other byte of that worksheet.
6. Rezip with `fflate.zipSync` and return a new `Uint8Array`.
7. Fail loudly if a named sheet cannot be resolved or if an option list is empty where a rule was requested.

The post-processor must be covered by fixture tests that compare non-target ZIP entries byte-for-byte with the original workbook.

## 6. Backend option endpoints

Add read-only JSON endpoints in Identity so client-side XLSX generation can stay the single workbook-authoring path.

| Endpoint | Middleware | Response |
|---|---|---|
| `GET /api/schools/:schoolId/students/import/template/options` | Same gate as the other student import routes: `authenticate`, `requireTenant`, `requireCapability("action.bulk_import.roster", ["SCHOOL_ADMIN", "REGISTRAR"])` | `{ classGroup: string[], gradeLevel: string[], classroomCode: string[], feeCohort: string[] }`; only `classGroup` is used by the XLSX template |
| `GET /api/schools/:schoolId/staff/import/template/options` | Same gate as staff template: `authenticate`, `requireTenant`, `requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPA", "SUPER_ADMIN"])` | `{ staffRole: string[] }`; gender list is static client-side |
| `GET /api/schools/:schoolId/teachers/import/template/options` | Same gate as teacher template: `authenticate`, `requireTenant`, `requireRoles(["SCHOOL_ADMIN", "PRINCIPAL", "VPA", "SUPER_ADMIN"])`, `requireCapability("action.bulk_import.roster", ["SCHOOL_ADMIN", "PRINCIPAL", "VPA"])` | `{}`; gender list is static client-side |

Implementation notes:

- Refactor `loadTenantStudentImportKeys()` in `services/identity/src/services/bulkImportService.ts:197-255` to expose structured lists without changing the existing ZIP keys CSV.
- Reuse `staffRolesAllowedForActor()` from `services/identity/src/domain/bulkImport.ts:16-23,712-715` so privileged roles remain actor-aware.
- On tenant lookup failure, return an empty list plus a `warnings` entry rather than failing the request; the workbook builder omits validation for empty lists.
- Static gender/cohort values live in `src/features/import-templates/optionLists.ts` for the client and must mirror parser-accepted values.
- Do not change upload schemas: `studentImportRequestSchema`, staff validation, or `teacherImportRequestSchema`.
- Keep existing CSV/ZIP template routes and tests intact.
- Run `npm.cmd run inventory:api` after adding routes and commit the regenerated `docs/generated/api-endpoint-inventory.json`.

## 7. Frontend changes

### 7.1 Roster downloads

`src/features/bulk-import/api.ts`:

- Add `fetchStudentImportOptions`, `fetchStaffImportOptions`, `fetchTeacherImportOptions`.
- Change `downloadStudentTemplate`, `downloadStaffTemplate`, and `downloadTeacherTemplate` to fetch options, build the corresponding `.xlsx` through the shared module, and download it.
- Keep `downloadStudentTemplateBundle()` for the legacy keys ZIP.
- Update filenames to `student-import-template.xlsx`, `staff-import-template.xlsx`, `teacher-import-template.xlsx`.

`src/features/bulk-import/ImportRosterModal.tsx`:

- Keep the existing upload flow and accepted file types (`.csv`, `.xlsx`, `.xls`).
- Update template hints so the primary download is the `.xlsx` with drop-downs; do not require users to open a separate keys file. Mention that optional guardian columns create/link parent accounts and that credentials are generated after import.
- Add new i18n keys in `src/i18n/catalogs/en.ts` and all locale catalogs if copy changes.

### 7.2 Grades

`src/features/grade-import/gradeImportTemplate.ts`:

- Keep `buildGradeImportWorkbook()` returning a SheetJS workbook for existing tests.
- Add `buildGradeImportValidationSpec()` for `Grades!N2:N2001`.
- Have `downloadGradeImportWorkbook()` write to bytes, run the injector, and download the finalized `.xlsx`.

### 7.3 Lesson Plans

`src/features/lesson-plans/parseLessonPlanSheet.ts`:

- Extend `downloadLessonPlanTemplate(fileName, options?)` with subjects, grade levels, classrooms, and periods.
- Add the four validation rules from section 4.5 and finalize the workbook.
- Do not change parser semantics; optional/unknown values must still be reported by `validateLessonPlanImportRows()`.

`src/features/lesson-plans/Page.tsx` / `LessonPlanImportModal.tsx`:

- Include `schedulePeriods` in `LessonPlanImportLookups` (`Page.tsx:81-83`) and pass it to the template download.

### 7.4 Questions

`src/features/online-exam/parseQuestionSheet.ts`:

- Add the `Type` and `Case Sensitive` validation rules from section 4.6.
- Keep all example rows and instruction text unchanged except for a short note that lists come from `Dropdown_Options`.

## 8. Tests

Create `tests/import-template-dropdowns.test.ts` and wire `test:import-templates` into `package.json`.

Required assertions:

1. Every enhanced workbook contains `Dropdown_Options` and the expected original sheets in original order.
2. Every original header row is byte-for-byte unchanged.
3. Generated examples and existing data values are unchanged.
4. Each expected column has a native `<dataValidation type="list">` with:
   - `showDropDown="0"`;
   - `allowBlank="1"`;
   - `showErrorMessage="1"`;
   - `errorStyle="stop"` (or `warning` for documented example rows);
   - `formula1` matching a defined name.
5. Every named range resolves to the correct `Dropdown_Options` column.
6. No validation rule exists on any excluded free-text/date/number/JSON/ID column.
7. Validation ranges cover the full configured row limit.
8. Non-target ZIP entries are unchanged by injection.
9. SheetJS can reopen the finalized workbook and read the same headers/values.
10. Staff role options never contain `STUDENT`, `PARENT`, or `SUPER_ADMIN`.
11. Teacher template has no role column and no role validation.
12. Question `Correct Answer` has no validation rule.
13. Student XLSX headers are exactly the six legacy headers followed by `parentName`, `parentEmail`, `parentPhone`, `parent2Name`, `parent2Email`, `parent2Phone`.
14. Student example row preserves A-F values, includes a valid primary-guardian example in G-I, and leaves J-L blank.
15. Student template has no `parentTemporaryPassword`, `parentAccessCode`, `temporaryPassword`, or `password` column.
16. No validation rule exists on any parent/guardian column.

Update existing tests where they assert filenames/MIME types:

- `tests/student-import-template-bundle.test.ts` (keep legacy ZIP assertions, add new XLSX header/parent-column assertions).
- `tests/bulk-import.test.ts` (assert the new student example row normalizes parent fields and still passes server validation).
- `tests/bulk-import.test.ts` and `tests/teacher-import-template.test.ts` (new filenames/wrappers; keep CSV endpoint contract).
- `tests/grades-import.test.ts` (validation spec does not alter rows/headers).
- `tests/question-import.test.ts` (template examples still validate).

## 9. Rollout phases

1. **Baseline** — Record current test state. Known pre-existing failures are `test:ui-drift` and `i18n:check` (6 assertion failures); do not introduce new failures.
2. **Shared infrastructure** — Implement `src/features/import-templates/*`, add `fflate`, and prove the injector with fixture tests.
3. **Already-XLSX templates** — Apply validations to Questions, Lesson Plans, and Grades. Verify manual Excel open/save behavior.
4. **Roster XLSX templates** — Add option endpoints, switch SPA downloads to generated `.xlsx`, retain legacy CSV/ZIP.
5. **Documentation and inventory** — Update this plan's checklists, `docs/README.md`, import plan docs, and generated API inventory.
6. **Verification** — Run automated and manual checklist below.

## 10. Verification commands

Windows/PowerShell must use `npm.cmd`:

```powershell
npm.cmd run lint
npm.cmd run test:import-templates
npm.cmd run test:student-template
npm.cmd run test:bulk-import
npm.cmd run test:teacher-import
npm.cmd run test:grades-import
npm.cmd run test:question-import
npm.cmd run test:lesson-plans
npm.cmd run test:i18n
npm.cmd run inventory:api
npm.cmd run inventory:check
npm.cmd run build
```

Also run `npm.cmd run i18n:check` and compare to the 6-assertion baseline; no new critical-path English leftovers are acceptable.

Manual Excel smoke test for each template:

1. Open downloaded `.xlsx` in Microsoft Excel; no repair prompt.
2. `Dropdown_Options` is visible and contains the expected lists.
3. Click a validated cell; the drop-down arrow appears.
4. Select an option; the cell accepts it.
5. Type an invalid value; stop error alert blocks it (warning only on documented example rows).
6. For Students, fill `parentEmail` (and optionally parent names/phones), import one row, and confirm a linked parent account plus generated parent credentials/access code in the credentials CSV.
7. Add a new option to `Dropdown_Options`; the drop-down updates without rebuilding the workbook.
8. Save, close, and reopen; validation remains.
9. Other sheets, headers, examples, formulas, and sheet order are unchanged.

## 11. Risks and mitigations

| Risk | Mitigation |
|---|---|
| SheetJS CE cannot write validation | Inject OOXML after generation; test with real Excel-compatible XML and no-repair checks. |
| Excel rejects invalid XML element order | Insert `<dataValidations>` at schema-correct position; fixture-test generated XML. |
| Dynamic named ranges fail in some Excel versions | Use `INDEX`/`COUNTA`; fall back to fixed generous ranges (`$A$2:$A$1501`) if manual QA finds incompatibility. |
| Tenant options change after download | Server remains authoritative; show re-download hint in modal/instructions. |
| Example values not in tenant lists | Warning-level validation on example row only; never rewrite existing example values. |
| Student template omits parent data | Append the six optional guardian columns from section 4.1; keep generated credentials out of the template. |
| Users expect old keys ZIP | Keep legacy endpoint and wrapper; change SPA default only. |
| Drop-down values need IDs | Use values parsers already accept (grade name, class code, subject name); do not expose internal IDs. |
| Large option lists slow Excel | Use active/current tenant records only; cap at existing import row limits; omit empty lists. |

## 12. Acceptance criteria

- [x] All generated import workbooks contain native Excel Data Validation lists, not formatting/shape simulations.
- [x] `Dropdown_Options` exists in every enhanced workbook and is visible/maintainable.
- [x] All listed columns have dynamic named ranges and visible drop-down arrows.
- [x] Invalid entries trigger stop alerts on data rows.
- [x] Existing headers, values, formulas, sheet names, and sheet order are preserved.
- [x] Free-text, date, number, JSON, and ID columns have no list validation.
- [x] Student XLSX includes the six legacy headers plus the six optional parent/guardian columns, with no credential/password input columns.
- [x] Student keys ZIP is no longer the primary template path; legacy endpoint still works.
- [ ] Automated tests pass; manual Excel smoke checks remain to be recorded.
- [x] API/SPA inventories and documentation are updated.
