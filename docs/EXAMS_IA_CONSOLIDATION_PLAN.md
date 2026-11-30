# Exams IA Consolidation Plan

> **Status:** Phase 1 implemented (2026-11-30)
>
> **Goal:** Make **Exams** the single assessment hub. Online delivery becomes a mode of an exam, not a separate top-level destination.

## Why

- `Exam` already carries `deliveryMode` (`ONLINE | OFFLINE | HYBRID`), `isOnline`, `proctorLevel`, and `kioskConfig`.
- The online APIs are already exam-scoped (`/api/exams/:id/...`), so the split is only in navigation/UI.
- Current gaps:
  - Duplicate nav entries for **Exams** and **Online exams** for every staff role and students.
  - Online authoring page has no inbound link from exam cards or exam details.
  - Proctor console has no inbound link anywhere.
  - `ExamDetails` is delivery-blind and only links to the paper.
  - Staff online list only offers **Preview**; teachers can preview but cannot author.
  - Parents had only **Online exams**, not **Exams**.

## Principles

1. `/exams` is the canonical entry point for every role that has assessment access.
2. `/online-exams/*` stays as a compatibility surface, but is no longer top-level navigation (except the parent fallback is removed by routing `/exams` to online results for parents).
3. Every online action is reachable from the exam it belongs to:
   - **Online builder** (`/exams/:id/online`) for `SCHOOL_ADMIN`, `PRINCIPAL`, `VPI`.
   - **Test this exam** (`/online-exams/:id/preview`) for staff.
   - **Proctor console** (`/online-exams/:id/proctor`) for staff.
4. Role gating stays consistent with the backend:
   - Authoring remains admin/principal/VPI only (`EXAM_AUTHOR_ROLES`).
   - Teachers keep preview/proctor access.
   - Any change to teacher authoring is a separate product/security decision.

## Phases

### Phase 1 — Navigation and entry points (implemented)

- Remove **Online exams** nav entries for `SCHOOL_ADMIN`, `PRINCIPAL`, `VPI`, `VPA`, `TEACHER`, and `STUDENT`.
- Add **Exams** to `PARENT`; route `PARENT` `/exams` to the existing online exams list/results experience so parents use the same nav destination.
- Keep `/online-exams/*` routes for deep links and parent/student attempts/results.
- `Exams` list:
  - Show delivery badge (`Online`, `Offline`, `Hybrid`) on every card.
  - Show online actions for online/hybrid exams: **Online builder** (admins), **Test this exam**, **Proctor console**.
  - Show a staff shortcut to the online exams surface (sample/preview list).
  - Replace staff-only stats/calendar links for students with an online exams CTA.
- `ExamDetails`:
  - Show delivery badge.
  - Add an **Online & proctoring** panel for online/hybrid exams with builder/preview/proctor links.
- Online exams list:
  - Add builder and proctor links per row for staff.
  - Add a back link to **Exams** for staff/students.

### Phase 2 — Consolidate the student experience (follow-up)

- Embed the online exam list as an **Online** tab/section inside `/exams` instead of linking out.
- Give students delivery-aware cards with a **Begin/Continue/View result** action directly in the Exams list.
- Remove the student-facing `/online-exams` list route or redirect it into `/exams`.

### Phase 3 — Canonical online routes (follow-up)

- Add `/exams/:examId/{preview,proctor,results}` aliases and redirect legacy `/online-exams/*` paths.
- Update preview/proctor back-links to the canonical exam routes.
- Consider moving online builder controls into a dedicated tab on `ExamDetails`.

### Phase 4 — Role and delivery cleanup (follow-up)

- Decide whether `TEACHER` may author online questions/config; if yes, align `EXAM_AUTHOR_ROLES` with `staffCanAuthor`, then expose the builder to teachers.
- Unify `/exams` list filtering for students so offline-only exams do not show irrelevant online actions.
- Audit `ExamDetails` for `STUDENT` access (currently renders an empty selection view).

## Verification

- `npx.cmd tsc --noEmit`
- Staff: Exams card → Online builder / Test this exam / Proctor.
- Staff: Exam details → Online & proctoring panel.
- Student: Exams → Online exams CTA → Begin exam.
- Parent: Exams nav → online results list with child switcher.
- Deep links: `/online-exams/:id/preview`, `/online-exams/:id/proctor`, and student take/results routes still work.
