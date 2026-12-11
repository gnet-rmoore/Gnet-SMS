# Class-Based Schedule & Big Tabs — Implementation Plan

## 1. Goal

Move scheduling from a **subject-room–first** experience to a **class-first** experience:

1. **UI** — adopt the segmented pill tabs already used in *Classrooms → Quick Assign subjects → Assign subjects* (`ClassroomWizardModal`), make them **bigger**, and give the **selected tab a filled background color**.
2. **Downloads** — the schedule PDF must be downloadable **per class** and **per teacher**, and its cells must read class-first (class name prominent, subject secondary), not subject-first.
3. **Role views**:
   - **Student** sees the schedule of **their class** (the class group + its subject rooms).
   - **Teacher** sees the schedules of **all their classes** (per-class sections plus a combined view).
4. No regression to the admin timetable editor, conflicts, auto-fill, or publishing.

---

## Implementation status (this pass)

Done:

- [x] Shared `SegmentedTabs` component (big pills, filled selected tab) and the Quick Assign modal migrated to it.
- [x] Backend: `classGroupId` read filter, class-group fields on timetable entries, student/parent visibility expanded to the class's sibling subject rooms, class-grid replace mode with a class-level duplicate-slot guard.
- [x] PDF: class/teacher document kinds, stacked lessons per slot, redesigned header (school identity · document badge/title · organized meta strip), WinAnsi-safe text normalization.
- [x] Class Schedules page: big **By class / By teacher** tabs, class picker, class summary line, class PDF and teacher PDF.
- [x] My Schedule: class grouping tabs, class-first cells, per-class and teacher PDFs.
- [x] Class-grid editing: the admin grid edits the whole class (one lesson per class slot), resolves the target subject room from the chosen subject, saves with `classGroupId`, and aggregates occupancy, publish, copy and repair across the class's rooms.
- [x] Playwright spec `e2e/class-schedule.spec.ts` for the tabs, both PDFs and the teacher/student views.
- [x] Regression tests covering the tabs, PDF header/cells, service aggregation and class save.

Notes:

- The editor keeps one lesson per class slot by design: the backend rejects two lessons in the same class slot, so a `DraftCell[]` editor is not needed. The PDF still stacks entries defensively in case older data contains duplicates.
- Existing duplicates in old data are collapsed to one cell in the editor (the last row wins) until cleaned up.

---

## 2. Current State Review

### 2.1 Data model

`services/classroom/prisma/schema.prisma` → `Classroom`:

- A **class group** (homeroom) has `subjectId = null` (e.g. “Grade 5 A”).
- A **subject room** has `subjectId` set and `parentClassroomId` pointing at its class group (e.g. “Grade 5 A - Math”).
- `parentClassroomId` is already indexed. Backfill endpoint exists: `POST /api/schools/:schoolId/classrooms/backfill-parent-links` (`classroomRoutes.ts:46`, `classroomService.backfillParentClassroomIds`).

`services/academic/prisma/schema.prisma` → `TimetableEntry` (lines 1139–1178):

- One row = `classroomId` + `teacherId` + `dayOfWeek` + `schedulePeriodId` (+ optional `subjectId`, `subjectName`, `effectiveFrom/To`, `status`, `version`).
- Entries are stored **per classroom**. In schools that use subject rooms, a class’s week is spread across several `classroomId`s.

### 2.2 Backend

`services/academic/src/services/scheduleService.ts`:

- `resolveVisibilityClassroomIds()` (lines 361–403):
  - Admin roles → school-wide.
  - `TEACHER` → rooms where they are `TEACHER`/`CO_TEACHER` member, plus `teacherId` match in `entryVisible`.
  - `STUDENT` → rooms where they are a `STUDENT` member.
  - `PARENT` → the selected child’s rooms.
- `entryVisible()` (lines 405–413) allows an entry if school-wide, own teacher, or classroom in scope.
- `listTimetable()` (lines 777–815) supports `bellScheduleId`, `classroomId`, `teacherId`, `studentId`, `date`, `from`, `to`. It returns flat `TimetableEntryDto` rows; **no class-group information is attached**.
- `expandForCalendar()` (lines 2151–2241) uses the same visibility model.

`services/academic/src/routes/scheduleRoutes.ts`:

- `GET /api/schools/:schoolId/timetable` is readable by all roles (lines 99–105).
- Write/health/auto-fill endpoints are restricted to `action.schedules.manage` (lines 107–209).

`services/academic/src/lib/classroomClient.ts`:

- `ClassroomRef` already includes `parentClassroomId`.
- `listSubjectRooms(schoolId, classGroupId)` helper already exists (lines 96–104).

### 2.3 Frontend

`src/features/class-schedule/Page.tsx` (admin editor, ~2,100 lines):

- Two selects: **Classroom** and **Teacher view** (lines 902–932).
- Grid is edited **per classroom**. `openCell()` defaults the subject from the room’s own subject.
- **PDF** button exports only the currently selected classroom (`downloadPdf`, lines 641–663).
- Teacher lens is a read-only grid at the bottom (lines 1183–1300) with **no PDF**.
- Save sends one `classroomId` and replaces that room’s grid (`saveGrid`, lines 448–518).

`src/features/class-schedule/MySchedulePage.tsx`:

- `WeekTable` (lines 48–168) renders `subjectName` as the primary cell text and `classroomName` second; teacher name is hidden from teachers.
- Teacher request passes `teacherId = user.id`; parent passes `studentId`; student relies on membership (lines 210–217).
- **One PDF** for the first bell (lines 249–268), titled “My schedule” or “{{name}} — My classes”.
- `entriesToPdfCells()` silently **overwrites** duplicate entries in the same slot (a real bug when a class has several rooms in one period) instead of stacking them.

`src/features/class-schedule/lib/schedulePdf.ts`:

- `ScheduleWeekPdfOptions` has a single `classroomName` title and `cells: Record<string, DraftLike>` where `DraftLike = { subjectName, teacherName }` (lines 11–30).
- Header eyebrow is hard-coded “CLASS SCHEDULE” (line 158); cell title is `cell.subjectName || "Class"` (lines 270–285).
- `entriesToPdfCells()` (lines 402–414) maps entries to one cell per day/period.

`src/features/classrooms/components/ClassroomWizardModal.tsx` (lines 354–378) is the reference tab design:

```
container: flex gap-2 p-1 rounded-2xl bg-slate-100
tab:       flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold
selected:  bg-white text-indigo-600 shadow-[...]
idle:      text-slate-500 hover:text-slate-700
```

Routes (`src/App.tsx` lines 629–657): `schedules` is admin-only; `my-schedule` is open to the roles explicitly listed there (all roles except `SUPER_ADMIN`, `ACCOUNTANT`, `HOSTEL_WARDEN`).

### 2.4 What already works

- Visibility scoping server-side is solid for teacher/student/parent.
- `parentClassroomId` links exist and can be backfilled.
- PDF rendering is already a reusable builder.
- The tab pattern exists and just needs extraction.

---

## 3. Gap Analysis

| Requirement | Current | Gap |
|---|---|---|
| Big pill tabs with filled selected tab | Wizard has small white-on-grey tabs | No shared component; not used on schedule pages |
| Class-based schedule | Grid and PDF are per `classroomId` (often a subject room) | No aggregation of class group + subject rooms |
| Download per class | PDF = selected room only | Need merged class PDF titled with class name |
| Download per teacher | Teacher lens is read-only, no PDF | Need teacher PDF and entries for all classes |
| Cell hierarchy class-first | PDF title = subject, subtitle = teacher | Need class → subject → teacher hierarchy |
| Student sees their class | Student sees only rooms they are a direct member of | Sibling subject rooms are missed when roster sync is stale |
| Teacher sees all classes | Combined grid, unlabeled by class | Need per-class grouping/sections and per-class download |

---

## 4. Definitions & Decisions

- **Class** = a class group plus all subject rooms whose `parentClassroomId` is that group.
  - If a subject room has no parent, it is treated as its own single-room class (display its room name).
  - If a class group has no subject rooms, it is a single-room class.
- **Class schedule** = union of timetable entries whose `classroomId` is in the class’s room set.
- **Teacher schedule** = all published entries where `teacherId` = the teacher.
- **Class-first cell** = `{ classGroupName, subjectName, teacherName }`; render class name as the main line in teacher views and subject as the main line in class views (the class is already in the header).
- **No new database tables are required.** `parentClassroomId` already models the hierarchy.
- Keep the existing per-room edit path working; the class view is an aggregation layer over it.

---

## 5. Proposed UX

### 5.1 Shared `SegmentedTabs` component (Phase 1)

New file `src/components/ui/SegmentedTabs.tsx`, exported from `src/components/ui/index.ts`.

```tsx
type SegmentedTabOption<T extends string> = {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  count?: number;
  disabled?: boolean;
};

type SegmentedTabsProps<T extends string> = {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedTabOption<T>[];
  size?: "md" | "lg";       // lg = "big"
  ariaLabel?: string;
  className?: string;
};
```

Styling (big, `size="lg"`):

- Container: `flex w-full gap-2 rounded-2xl bg-slate-100 p-1.5`
- Tab: `inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold transition-colors sm:text-base`
- **Selected: `bg-indigo-600 text-white shadow-[0_1px_2px_rgb(15,23,42,0.04),0_8px_24px_rgb(15,23,42,0.12)]`**
- Idle: `text-slate-500 hover:bg-white/60 hover:text-slate-700`
- Optional count badge: `rounded-full px-2 py-0.5 text-xs font-extrabold` (`bg-white/20` when selected, `bg-slate-200` otherwise).
- `role="tablist"` / `aria-selected`; keyboard arrow navigation.

Migrate `ClassroomWizardModal`’s two mode buttons to `<SegmentedTabs size="lg" />` so there is exactly one tab design in the app.

### 5.2 Class Schedules admin page (`src/features/class-schedule/Page.tsx`)

Replace the two side-by-side selects with big tabs:

```
[ By class ]  [ By teacher ]
```

- **By class** (default):
  - Class picker: class groups only (`subjectId == null`), grouped by grade; searchable.
  - Aggregated grid for the class (class group + its subject rooms).
  - Cell content: subject (bold) + teacher (muted). Multiple entries in a slot are stacked.
  - **Type change:** `draft` is currently `Record<string, DraftCell>` (one cell per slot) and silently loses duplicates. It becomes `Record<string, DraftCell[]>` (or a `DraftSlot` with a list), and `entriesToDraft` / `applyCell` / `clearCell` / auto-fill merge logic are updated accordingly. This also fixes the existing duplicate-collapse bug in `entriesToPdfCells`.
  - Editing a cell opens the existing assign modal with **subject + teacher**. On apply, the target room is resolved as:
    1. the class’s subject room whose `subjectId` matches the chosen subject;
    2. otherwise the class group itself if it has no subject rooms;
    3. otherwise block with “Assign this subject to the class first” and a link to Quick Assign.
  - Save: new `classGroupId` mode on `PUT /timetable` (see §6.2) so removed cells are also deleted across all rooms of the class in one transaction.
  - **PDF** button downloads the merged class schedule.
- **By teacher**:
  - Teacher picker.
  - Read-only aggregated grid (same structure as today’s teacher lens, promoted to a tab).
  - **PDF** button downloads the teacher schedule.
  - Clicking a lesson jumps to the By class tab at that class.
- Keep bell periods, teacher limits, history, copy, auto-fill, repair, publish, save in the existing header. Auto-fill/repair stay scoped to the selected class group (server already accepts `classroomIds`; pass the class’s room ids).

### 5.3 My Schedule (`src/features/class-schedule/MySchedulePage.tsx`)

Role-aware, class-first:

- **Student**: “My class” section(s). One section per class group; each has its own PDF. Big tabs appear only when the student belongs to more than one class group.
- **Teacher**: big tabs `[ All classes ] [ <Class A> ] [ <Class B> ] …` (or `All classes` + a class picker when > 5 classes). “All classes” is the combined grid today; each class tab has its own PDF.
- **Parent**: unchanged child switcher; the selected child’s class sections are shown.
- Cell content in all views: **class name (bold) → subject (muted) → teacher (muted, hidden from the teacher themself)**.
- Header PDF on `All classes`/teacher view = teacher PDF; on a class tab = class PDF.

---

## 6. Backend Changes

### 6.1 Enrich timetable entries with class information

In `scheduleService.listTimetable()`:

1. Load the school’s classrooms once (`listClassroomsBySchool(user.schoolId)`).
2. Build `roomById` and resolve `classGroupId`:
   - `room.parentClassroomId` if set;
   - else `room.id` when `room.subjectId` is null;
   - else `room.id` (standalone subject room).
3. Return each mapped entry with:
   ```ts
   classGroupId: string;
   classGroupName: string;   // class group name, or the room name for standalone rooms
   roomName: string;         // existing classroomName
   ```
4. `mapEntry` stays pure; enrichment happens after mapping (backward compatible).

Update `TimetableEntryDto` in `src/features/class-schedule/types.ts` with the new fields.

### 6.2 `classGroupId` filter + class save

**Read** — extend `listTimetable` query with `classGroupId`:

- Resolve `classroomIds = [classGroupId, ...subjectRoomIds]` via `listSubjectRooms`.
- `where.classroomId = { in: classroomIds }` (takes precedence over `classroomId`).
- Controller: pass `req.query.classGroupId` (`scheduleController.listTimetable`).

**Write** — extend `PUT /api/schools/:schoolId/timetable`:

```ts
{
  bellScheduleId: string;
  classGroupId?: string;        // NEW: replace the whole class grid
  effectiveFrom?: string;
  effectiveTo?: string;
  entries: Array<{
    classroomId: string;       // resolved target room per entry
    teacherId: string;
    subjectId?: string | null;
    dayOfWeek: number;
    schedulePeriodId: string;
  }>;
  gridRevision?: string;
  overrides?: ...;
}
```

- Validate `classGroupId` belongs to the school and every `entry.classroomId` is in the class’s room set.
- `classroomId` and `classGroupId` are mutually exclusive (400 if both are sent).
- Replace mode: delete existing rows for all rooms in the class set (matching the current effective-range semantics), then upsert payload entries. Reuse the existing transaction and conflict validation.
  - The existing code excludes the rows being replaced with `ignoreEntryIds: existingRows.map(...)` (not `excludeClassroomIds`, which is a `validateTimetable` parameter that `putTimetable` does not currently use).
  - The final `findMany` and the `staleIds` calculation are both scoped by the replaced classroom today; both must also be scoped by the class room set, otherwise the class save returns/deletes the wrong rows.
- Keep the existing `classroomId` mode untouched.

**API client** (`src/features/class-schedule/api.ts`): add `classGroupId` to `listTimetable` params (already generic `Record<string,string>`) and `putTimetable` body typing.

### 6.3 Student visibility includes the whole class

In `resolveVisibilityClassroomIds()` for `STUDENT` (and `PARENT`):

- Get direct rooms by membership as today.
- For every class group found (or parent of a found room), add all sibling subject rooms (`listSubjectRooms`).
- Rationale: a student is enrolled in the class, so they should see the class timetable even if roster propagation to a subject room is stale.
- Keep teacher visibility unchanged (it already covers own lessons plus memberships).
- Update `expandForCalendar()` automatically (it uses the same resolver).

### 6.4 Optional class-groups endpoint (only if needed)

If My Schedule needs the class list without fetching all classrooms, add:

```
GET /api/schools/:schoolId/timetable/class-groups
→ [{ id, name, gradeLevelId, gradeLevelName, subjectRoomIds }]
```

Visibility follows the requester (admin: all; teacher: classes they teach; student: their classes). Prefer doing this only if the enriched entries are not enough for grouping (they are enough for display; the class picker on My Schedule may need names before entries load).

---

## 7. PDF Changes (`src/features/class-schedule/lib/schedulePdf.ts`)

### 7.1 Generalize the options

```ts
export type PdfCell = {
  title: string;        // class or subject depending on document kind
  subtitle?: string;    // subject / teacher
  meta?: string;        // room or teacher
};

export type ScheduleWeekPdfOptions = {
  kind?: "CLASS" | "TEACHER";
  title?: string;                // new preferred title
  classroomName?: string;        // legacy title, kept for existing callers/tests
  subtitle?: string;              // grade level / department
  bellName: string;
  periods: SchedulePeriodDto[];
  daysOfWeek?: number[];
  cells: Record<string, LegacyCell | PdfCell | Array<LegacyCell | PdfCell>>;
  schoolName?: string;
  address?: string | null;
  academicYear?: string;
  logoUrl?: string | null;
  effectiveFrom?: string;
  effectiveTo?: string;
};
```

`LegacyCell = { subjectName: string | null; teacherName: string }` is normalized to `{ title: subjectName || "Class", subtitle: teacherName }`, so `tests/class-schedule-admin.test.ts` keeps working unchanged.

### 7.2 Rendering rules

- Eyebrow: `CLASS SCHEDULE` or `TEACHER SCHEDULE`.
- Header title: class name or teacher name.
- Cell:
  - **Class PDF**: line 1 = subject (fallback “Class”), line 2 = teacher.
  - **Teacher PDF**: line 1 = class name, line 2 = subject, line 3 = room (optional).
- Support multiple entries per slot by stacking lines and clipping to the row height; if a slot overflows, add a “+N more” marker.
- Footer label follows `kind`.

### 7.3 Exports

- `downloadClassSchedulePdf(opts)` → filename `<class>-schedule.pdf`.
- `downloadTeacherSchedulePdf(opts)` → filename `<teacher>-schedule.pdf`.
- Keep `downloadScheduleWeekPdf` as a thin wrapper for existing callers.
- Add `entriesToClassPdfCells(entries)` and `entriesToTeacherPdfCells(entries)` next to `entriesToPdfCells`.

---

## 8. Frontend File-by-File

| File | Change |
|---|---|
| `src/components/ui/SegmentedTabs.tsx` | **New** big pill tabs with filled selected state |
| `src/components/ui/index.ts` | Export `SegmentedTabs` |
| `src/features/classrooms/components/ClassroomWizardModal.tsx` | Replace inline mode buttons with `SegmentedTabs` |
| `src/features/class-schedule/Page.tsx` | By class / By teacher tabs; class aggregation; class & teacher PDF; class save |
| `src/features/class-schedule/MySchedulePage.tsx` | Role-aware class sections/tabs; class-first cells; per-class and teacher PDF |
| `src/features/class-schedule/lib/schedulePdf.ts` | Generalized document kind/cells; class & teacher exports |
| `src/features/class-schedule/types.ts` | `classGroupId`, `classGroupName`, `PdfCell` types |
| `src/features/class-schedule/api.ts` | `classGroupId` on list/save |
| `src/i18n/catalogs/en.ts` (+ other locales) | New `classSchedule.*` keys |

New i18n keys (English examples):

```ts
classSchedule.tabs.byClass = "By class"
classSchedule.tabs.byTeacher = "By teacher"
classSchedule.allClasses = "All classes"
classSchedule.classSchedule = "Class schedule"
classSchedule.teacherSchedule = "Teacher schedule"
classSchedule.downloadClassPdf = "Download class PDF"
classSchedule.downloadTeacherPdf = "Download teacher PDF"
classSchedule.noClassSubjectRoom = "This subject has no room in this class yet. Assign it to the class first."
```

Translate into all locales shipped in `src/i18n/catalogs/locales` or fall back to English via `defaultValue`.

---

## 9. Edge Cases

- **Class group with no subject rooms** → single-room class; edit writes to the class group.
- **Standalone subject room without parent** → treated as its own class; label uses the room name.
- **Subject chosen without a matching subject room** → block save with the Quick Assign link.
- **Student in multiple class groups** (e.g. elective) → multiple sections, tabs shown.
- **Co-teacher / assistant** → teacher tab includes lessons where they are `teacherId`; per-class membership remains.
- **Parent with several children** → child switcher scopes everything, including PDFs.
- **Unpublished entries** → non-writers still see only `PUBLISHED` rows (unchanged).
- **Effective-date ranges** → class aggregation keeps the current `from`/`to` filtering; the class PDF uses the same range.
- **Stale `parentClassroomId`** → run `POST /classrooms/backfill-parent-links` once per school; show a warning in the admin class picker when a subject room has no parent.
- **Conflicts across subject rooms in a class** → class grid stacks all entries in a slot and highlights the clash; save validation still blocks.

---

## 10. Testing Plan

**Backend (Jest/Vitest, `services/academic`)**

- `classGroupIdsFor`/aggregation: class group + subject rooms; standalone room; empty class.
- `listTimetable({ classGroupId })` returns only that class’s entries and attaches `classGroupId/classGroupName`.
- Student visibility: student in class group only still receives subject-room entries.
- Teacher: entries across all owned rooms are returned.
- `putTimetable({ classGroupId })` replaces entries across rooms and rejects foreign rooms.
- Existing per-room save tests still pass.

**Frontend**

- `SegmentedTabs`: renders options, selected has the filled class, keyboard nav, `aria-selected`.
- `entriesToClassPdfCells` / `entriesToTeacherPdfCells` mapping.
- `MySchedulePage` grouping for student, teacher, parent.

**E2E (Playwright)**

1. Admin opens Schedules → By class → picks a class → sees merged grid → downloads PDF (assert `download` event and filename).
2. Admin switches to By teacher → picks a teacher → downloads teacher PDF.
3. Teacher logs in → My Schedule → sees every class section → downloads a class PDF and the combined PDF.
4. Student logs in → sees their class’s schedule including a subject room they were not directly added to.
5. Regression: admin edits a cell in the class grid, saves, reloads, and sees the entry in the correct subject room.

---

## 11. Phases & Acceptance Criteria

### Phase 1 — Tabs foundation
- `SegmentedTabs` with `size="lg"`, selected tab has a filled background.
- Wizard migrated to it.
- ✅ Visual parity across the app; no behavior change.

### Phase 2 — Backend class aggregation
- Entries enriched with `classGroupId/classGroupName`.
- `classGroupId` read filter and save mode.
- Student visibility expanded to sibling subject rooms.
- ✅ API tests pass; no schema migration.

### Phase 3 — Admin schedule tabs + PDFs
- By class / By teacher big tabs.
- Class aggregation grid, class save, class PDF, teacher PDF.
- ✅ Downloads contain every lesson of the class/teacher.

### Phase 4 — My Schedule role views
- Student class schedule, teacher all-classes sections/tabs, per-class PDFs.
- ✅ Students see their class; teachers see all classes.

### Phase 5 — Polish
- i18n, empty states, loading skeletons, accessibility, docs.
- ✅ All locales fall back cleanly; keyboard-only flow works.

---

## 12. Risks & Open Questions

1. **Editing semantics in the class grid** — when a cell’s subject has no subject room, should we auto-create the room or require Quick Assign first? *Plan assumes: block + link (safer).*
2. **One lesson per slot** — the DB unique key is per classroom, not per class. A class could theoretically have two lessons in one slot from two subject rooms. The class grid stacks them; should save block it? *Plan assumes: show and flag, let existing conflict rules decide.*
3. **`parentClassroomId` coverage** — old schools may have unlinked rooms. Run the backfill endpoint during rollout.
4. **Teacher route access** — teachers currently use `my-schedule`, not `schedules`. The plan gives them per-class PDFs on `my-schedule` and leaves `schedules` admin-only. Confirm if teachers should also open the admin schedule page read-only.
5. **PDF for unsaved edits** — the admin PDF currently uses `draft`. Class/teacher PDFs will use saved entries; unsaved cells show a “Save first” hint.
