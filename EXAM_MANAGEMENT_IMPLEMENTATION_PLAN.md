# Exam Management Implementation Plan (Reviewed & Corrected)

*Integrating Question Bank, Exam Paper creation, Admin Review, Scheduling, Student Delivery, and Proctoring into a single, organized UI/UX and backend flow.*

> **Status:** revised after a code-grounded review. The original draft was written as a greenfield design, but this repository **already ships** an exam subsystem in the `academic` microservice. The plan below is therefore corrected to (a) fix the bugs in the original draft and (b) close gaps against the existing implementation instead of rebuilding it.

---

## 0. Review Findings — Bugs & Potential Bugs Fixed

The following were defects in the original plan. Each is corrected in the relevant section below.

| # | Original issue | Severity | Correction |
|---|---|---|---|
| 1 | Plan proposed new models `Question`, `ExamPaper`, `PaperQuestion`, `ExamSchedule`, `Attempt` that **duplicate existing** `QuestionBankItem`, `Exam`, `ExamQuestion`, `ExamSchedule`, `ExamAttempt` in `services/academic/prisma/schema.prisma`. | Blocker | Reuse the existing academic models; only add genuinely missing fields/tables. |
| 2 | Prisma schema used `@defaultNow()` (invalid). | Blocker | Use `@default(now())`. |
| 3 | `@@ unique(paperId, order)` is invalid Prisma (space + not a primary key). `PaperQuestion` had no `@id`/`@@id`. | Blocker | Removed; existing `ExamQuestion` has `@id` + `examId` relation. Additive models use `@id`. |
| 4 | Relations declared on one side only (`PaperQuestion` → `ExamPaper`, `Attempt.student` → `User`, etc.). Prisma validation fails without opposite relation fields. | Blocker | Use existing models (both sides already declared). Additive models include opposite fields. |
| 5 | `Attempt.student User` referenced a `User` model that does not exist in the academic schema (identity is a separate service/schema). | Blocker | Cross-schema IDs are plain `String` UUIDs (existing convention). No `User` FK. |
| 6 | **No `schoolId` on any model** despite multi-tenant design and a `requireTenant` pillar. Cross-school data leak. | Critical | Every academic model has `schoolId` + `@@index([schoolId])`; keep it. |
| 7 | Join-table model (`PaperQuestion`) would make live exams mutate when a bank question is edited/deleted, destroying historical integrity. | Critical | Existing design **snapshots/copies** questions into `ExamQuestion` on insert (`save-to-bank` is the reverse copy). Keep snapshot semantics. |
| 8 | `Question` model had no choices/correct answer, so MCQ/true-false could never be graded. | Critical | Existing `ExamChoice` / `QuestionBankChoice` carry `isCorrect`; keep them. |
| 9 | `PaperStatus` enum lacked `REJECTED`/`RETURNED` while §4.3 said “reject → rejected”. Contradiction. | High | Use existing string statuses `DRAFT \| SUBMITTED \| APPROVED \| RETURNED`. Reject = `RETURNED`, not a non-existent enum value. |
| 10 | `AttemptStatus` lacked `AUTO_SUBMITTED`/`EXPIRED` although §4.5 relies on auto-submit. | High | Use `IN_PROGRESS \| SUBMITTED \| AUTO_SUBMITTED \| EXPIRED` (existing). |
| 11 | Statuses were Prisma `enum`s, but the whole academic schema uses validated `String` statuses. Introducing enums would force a disruptive migration and client regeneration. | Medium | Use existing string statuses + Zod validation in `validation/schemas.ts`. |
| 12 | `ExamPaper.maxScore Int`; existing scores use `Float`. Type mismatch and overflow risk. | Medium | Use `Float` and derive totals by summing `ExamQuestion.points` (no denormalized `maxScore` column). |
| 13 | `ExamSchedule.mode` used lowercase `"offline" \| "online" \| "hybrid"` while the app uses uppercase `ONLINE \| OFFLINE \| HYBRID`. | Medium | Use uppercase `deliveryMode` values. |
| 14 | Proposed permission middleware placed in `src/lib/examMiddleware.ts` — that is the **frontend** tree; it cannot enforce server security and is currently imported by nothing. | Critical | Implement in `services/academic/src/middleware/`; delete/repurpose the dead frontend file. |
| 15 | `paperOwner(paperId)`, `scheduleConflictCheck(start, end)`, `attemptWindow(scheduleId)` captured values at **route-definition time** (closure over undefined/static args) instead of reading `req.params`/`req.body`. | Blocker | Middleware reads the request at call time; no stale closure args. |
| 16 | `scheduleConflictCheck` overlap query `{ startTime: { lte: end, gte: start } }` is logically wrong and treats back-to-back slots as conflicts. | High | Correct predicate: `startAt < newEnd AND endAt > newStart`, excluding self; align to `windowsOverlap` in `examScheduleService.ts`. |
| 17 | `mapRoleToCapabilities` `default:` branch granted **all** capabilities to unknown roles (privilege escalation). | Critical | Default-deny; only explicit roles/capabilities pass. `SUPER_ADMIN` is the only bypass. |
| 18 | Capability keys `action.exams.*` do not match the real catalog (`action.exam_paper.approve`) and bypass `actorHasCapability`. | High | Use/extend the canonical catalog in `services/identity/src/lib/capabilities.ts` and `actorHasCapability` in `services/academic/src/lib/capabilities.ts`. |
| 19 | `GET /api/questions` was marked **Public (for paper builder)** while the bank stores correct answers. Answer-key leak. | Critical | Authenticate + tenant-scope; strip `correctAnswer`/`isCorrect` for student roles. |
| 20 | Proposed endpoints (`/api/questions`, `/api/papers`, `/api/attempts`) collide with or shadow the real API surface (`/api/schools/:schoolId/question-bank`, `/api/exams/:id/paper`, `/api/exams/:id/attempt`, `/api/exam-attempts/:attemptId/...`). | High | Reuse existing routes; only add genuine gaps. |
| 21 | §7 role table used non-existent roles (“IT Admin”, “Dean of Students”, “Dean”) and contradicted §3 (School Admin could not create questions while middleware granted it). | High | Align to actual roles and the real route role lists (see §7). |
| 22 | §8 pointed at `src/i18n/catalogs/` with `en.ts` only; actual catalogs are `en.ts` + `locales/*.ts`, validated by `scripts/i18n-check.ts`. | Medium | Corrected paths + `npm run i18n:check`. |
| 23 | §9 assumed Cypress, in-memory DB, and k6. Repo uses Playwright (`e2e/`), `tsx tests/*.test.ts` against Postgres, no k6 harness. | Medium | Corrected to the real test stack and existing exam test scripts. |
| 24 | §10 recommended `prisma migrate reset` — data-destructive and unacceptable for production. | Critical | Never reset prod; use `db push` (entrypoint default) after a backup, or `migrate deploy` once adopted. |
| 25 | §13 step 1 said `npx prisma migrate dev` without naming the target service; root `prisma/schema.prisma` is a **monolith mirror**, not the academic source of truth, and academic actually uses `db push`. | High | Sync inside `services/academic` against the `academic` schema (`npm run db:push`); add concurrent index SQL in `prisma/manual/`. |
| 26 | `ExamSchedule.proctors String[]` with no relation/validation; existing model stores `invigilatorId`. | Medium | Add `ExamProctorAssignment` join model (validated UUIDs, tenant-scoped) instead of an unvalidated string array. |
| 27 | No unique constraints for attempts or proctor assignment; duplicate attempts/assignments possible. | High | Existing `@@unique([examId, studentId, attemptNumber])`; additive model gets `@@unique([examScheduleId, userId])`. |
| 28 | No cascade rules on the proposed schedule→paper relation. | Medium | Use `onDelete: Cascade` / `Restrict` intentionally (existing models already cascade). |
| 29 | “Students see exams where `startTime ≤ now ≤ endTime` and enrolled in course” ignored class-based audience and hybrid legs. | Medium | Gate by `Exam.classId` membership (or school) and `ExamPaperRosterFlag.leg`. |
| 30 | Section 6 auth column mostly `–` despite “all endpoints protected”. | Medium | Explicit role/capability per endpoint (§6). |

---

## 1. Vision & High-Level Flow (corrected)

```
+----------------------+      +---------------------------+      +----------------------+
|  Question Bank       |      |  Exam + Paper Package     |      |  Exam Schedule       |
| QuestionBankItem     |──►──►| Exam / ExamQuestion       |──►──►| ExamSchedule         |
| (+choices, metadata) | copy | ExamPaperPackage (review) |      | (class, room, time)  |
+----------------------+      +---------------------------+      +----------------------+
        │                              │                                │
        ▼                              ▼                                ▼
+----------------------+   +------------------------+      +----------------------+
| Teacher Author UI    |   | Admin Review UI        |      | Student Exam UI      |
| (online-exam/*)      |   | (exam-paper/*)         |      | (online-exam/*)      |
+----------------------+   +------------------------+      +----------------------+
        │                              │                                │
        ▼                              ▼                                ▼
+----------------------+   +------------------------+      +----------------------+
| Proctor UI           |   | Notification / Status  |      | Results/Analytics    |
| (ProctorPage)        |   | (comms service)        |      | (Results + gradebook)|
+----------------------+   +------------------------+      +----------------------+
```

### Core pillars (mapped to existing code)

| Pillar | Existing implementation |
|---|---|
| **Question Bank** | `QuestionBankItem` / `QuestionBankChoice`, routes in `services/academic/src/routes/questionBankRoutes.ts`, UI in `src/features/online-exam/QuestionBank*`. |
| **Exam Paper** | `Exam` + `ExamQuestion`/`ExamChoice` (snapshot of bank items) + `ExamPaperPackage` for PDF/review. |
| **Review & Approve** | `ExamPaperPackage.status` + `ExamPaperRevision` audit log; `examPaperRoutes.ts`. |
| **Scheduling** | `ExamSchedule` (+ `ExamSeatAllocation`), `examScheduleService.ts`, `ScheduleExamModal.tsx`. |
| **Student Delivery** | `onlineExamRoutes.ts`, `TakePage.tsx`, `KioskUI.tsx`, offline PDF via `exam-paper` PDF endpoints. |
| **Proctoring** | `ProctorPage.tsx`, `ExamViolation`, `ExamProctorFrame`, live stream/attempts endpoints. |
| **Results** | Auto-grading in online exam service, `push-to-gradebook`, gradebook + report cards. |

---

## 2. Data Model — Reuse Existing, Add Only Gaps

**Source of truth:** `services/academic/prisma/schema.prisma` (Postgres schema `academic`). Do **not** add exam models to root `prisma/schema.prisma` unless the monolith is re-enabled.

Existing exam models (keep; do not recreate):

| Existing model | Replaces plan model | Notes |
|---|---|---|
| `QuestionBankItem` / `QuestionBankChoice` | `Question` (+ choices) | `prompt`, `type`, `points`, `correctAnswer`, `caseSensitive`, `subjectId`, `gradeLevelId`, `topic`, `tags` (comma string), `visibility`, `createdBy`, `updatedBy`, `sourceExamId`. |
| `Exam` | `ExamPaper` | Owns schedule window, `deliveryMode`, `paperStatus`, `maxViolations`, `proctorLevel`, `kioskConfig`, `autoPostGrades`, `classId`, `subjectId`. |
| `ExamQuestion` / `ExamChoice` | `PaperQuestion` | **Snapshot copy**, not a join table. Has `points Float`, `orderIndex`, `correctAnswer`, choices. |
| `ExamPaperPackage` | (review half of `ExamPaper`) | `status` `DRAFT\|SUBMITTED\|APPROVED\|RETURNED`, `revision`, `pdfObjectKey`, `feedback`, `reviewedBy`. |
| `ExamPaperRevision` | (audit) | Append-only `CREATE\|UPDATE\|SUBMIT\|APPROVE\|RETURN`. |
| `ExamPaperRosterFlag` | (hybrid) | Per-student `ONLINE\|OFFLINE` leg. |
| `ExamSchedule` / `ExamSeatAllocation` | `ExamSchedule` | `startAt`, `endAt`, `room`, `session`, `classId`, `invigilatorId`. |
| `ExamAttempt` / `ExamAnswer` | `Attempt` | `attemptNumber`, `endsAt`, `status`, score fields, `gradeEntryId`. |
| `ExamViolation` / `ExamProctorFrame` | (proctoring) | Violation types + consent-gated screen frames. |

### 2.1 Additive schema changes (only if the listed gaps are in scope)

```prisma
// services/academic/prisma/schema.prisma

// Gap: question difficulty + media were requested by the plan but don't exist yet.
model QuestionBankItem {
  // ...existing fields unchanged...
  difficulty Int?    // 1–5, optional
  mediaUrl   String? // image/audio object URL
}

// Gap: existing ExamSchedule has a single invigilatorId. Add validated multi-proctor support.
model ExamProctorAssignment {
  id             String       @id @default(uuid())
  schoolId       String
  examScheduleId String
  userId         String       // Identity.User.id (no cross-schema FK)
  role           String       @default("INVIGILATOR") // INVIGILATOR | LEAD | IT_SUPPORT
  createdAt      DateTime     @default(now())
  schedule       ExamSchedule @relation(fields: [examScheduleId], references: [id], onDelete: Cascade)

  @@unique([examScheduleId, userId])
  @@index([schoolId])
  @@index([userId])
  @@schema("academic")
}

model ExamSchedule {
  // ...existing fields unchanged...
  proctorAssignments ExamProctorAssignment[]

  // Required for room/invigilator conflict queries:
  @@index([schoolId, room, startAt])
  @@index([schoolId, invigilatorId, startAt])
}
```

### 2.2 Rules

* **Tenant isolation:** every model keeps `schoolId` and a `@@index([schoolId])`. Cross-tenant reads/writes are forbidden by `requireTenant` + service scoping.
* **Snapshot semantics:** inserting bank items into an exam **copies** them; later bank edits never mutate a live/submitted exam. Never replace this with a join table.
* **Max score:** derive by summing `ExamQuestion.points` (Float). Do not add a denormalized `Int` column.
* **Statuses:** validated `String` (Zod), not Prisma enums, to match the rest of the academic schema.
* **Cross-schema IDs:** `studentId`, `createdBy`, `reviewedBy`, `userId` are plain UUID strings; no `User` relation in the academic schema.

---

## 3. Permission Middleware (corrected — backend only)

All enforcement lives in the academic service, not the frontend. The existing dead placeholder `src/lib/examMiddleware.ts` must be **deleted** (or moved to `services/academic/src/middleware/examAccess.ts`).

**Reuse the canonical stack:**

```ts
import { authenticate, requireTenant, requireRoles, requireResourceTenant } from "../middleware/auth";
import { resourceLoaders } from "../middleware/resourceLoaders";
import { actorHasCapability } from "../lib/capabilities";
```

| Helper | Purpose | Notes |
|---|---|---|
| `requireExamCapability(key, legacyRoles)` | Calls `actorHasCapability(req.user, key, legacyRoles)`. | Prefer JWT `capabilities`; fall back to role list; **default deny**; `SUPER_ADMIN` bypass only. |
| `requireTenant` / `requireResourceTenant(resourceLoaders.exam)` | Ensure `req.user.schoolId` matches the resource’s `schoolId`. | Already used by exam routes. |
| `requirePaperOwner` | Reads `req.params.packageId` / `req.params.id` **at request time**; allows author, admin/principal/VPI, or `SUPER_ADMIN`. | No closure-captured ID. |
| `assertScheduleConflict` | Reads `req.body.startAt/endAt/room/invigilatorId/classId`; rejects overlap (`windowsOverlap`), ignoring adjacent endpoints and self on update. | Align with `examScheduleService.assertNoScheduleConflict`. |
| `assertAttemptWindow` | Loads the attempt’s `endsAt` and exam window; rejects starts outside the scheduled window and submissions after `endsAt`. | Server-authoritative; never trust client timers. |

**Canonical capability keys** (extend `services/identity/src/lib/capabilities.ts`, keep the SPA copy in sync):

* Existing: `action.exam_paper.approve`, `nav.exams`, `nav.exam-paper-review`, `nav.online-exams`, `nav.question-bank`.
* Add (if granular gating is desired): `action.question_bank.manage`, `action.exam_paper.author`, `action.exam.schedule`, `action.exam.proctor`, `action.exam_results.view`.
* Legacy role lists remain the fallback exactly as today (see §7).

**Structured errors:** `{ code, message }` with `401` unauthenticated, `403` forbidden, `404` not found, `409` window/conflict, `422` validation.

---

## 4. UI / UX Flow (corrected to existing components)

### 4.1 Question Bank (Teachers)
| Page | Controls |
|---|---|
| **Question List** | `src/features/online-exam/QuestionBankPage.tsx`; search/filter by subject, grade level, type, visibility, topic; paginate. |
| **Create / Edit** | `QuestionBankEditorModal.tsx`; type from `MULTIPLE_CHOICE \| TRUE_FALSE \| FILL_BLANK \| ESSAY`; choices with one correct; optional `difficulty`, `mediaUrl`, tags. |
| **Import** | `QuestionBankImportModal.tsx` (CSV/rows preview then commit). |

### 4.2 Exam-Paper Builder
| Page | Flow |
|---|---|
| **Author** | `src/features/online-exam/AuthorPage.tsx`; pick questions from bank (copy-on-insert), set order/points, preview totals. |
| **Save draft / submit** | `PUT /api/exams/:id/paper` then `POST /api/exams/:id/paper/submit` (sets package `SUBMITTED` + `Exam.paperStatus`). |
| **Paper Dashboard** | `src/features/exam-paper/*`; status pill `DRAFT/SUBMITTED/APPROVED/RETURNED`; edit/duplicate/delete. |

### 4.3 Admin Review Dashboard
| Page | Controls |
|---|---|
| **Pending Reviews** | `GET /api/schools/:schoolId/exam-papers/pending`; `ReviewPage.tsx`. |
| **Review Detail** | `PreviewPage.tsx` + revision history (`ExamPaperRevision`). |
| **Approve** | `POST /api/exam-papers/:packageId/review` `{ action: "APPROVE" }` → `APPROVED`; notify author. |
| **Return / Reject** | `{ action: "RETURN", feedback }` → `RETURNED` (not “rejected”; not silently back to draft). Author edits and resubmits. |

### 4.4 Scheduling Exam
| Page | Steps |
|---|---|
| **Schedule New** | `ScheduleExamModal.tsx`: select an **approved** exam/paper; pick `startAt`/`endAt`; choose `deliveryMode` `ONLINE/OFFLINE/HYBRID`; set `room`/`session` for offline; assign one or more proctors; conflict check (class + room + invigilator). |
| **Schedule List** | Calendar/`Exams Page`; filter by class/course/room/proctor; edit/cancel (`DELETE /api/exam-schedules/:scheduleId`). Cancel does not delete the approved paper. |

### 4.5 Student Exam Interface
| Page | Behaviour |
|---|---|
| **My Exams** | Only when inside the schedule window (or the exam’s window for unscheduled legacy exams), the student is in scope (`Exam.classId` or school), and no conflicting `ExamPaperRosterFlag` leg. |
| **Start** | Pre-flight (instructions acceptance, screen-share consent when `proctorLevel = SCREEN_VIEW`), then `POST /api/exams/:id/attempt`. |
| **Online** | `TakePage.tsx` + `KioskUI.tsx`; server `endsAt = min(startedAt + duration, exam.endDate)`; heartbeat + violation reporting; auto-submit on expiry. |
| **Offline** | PDF via `/api/exams/:id/paper/pdf*`; scores entered in gradebook/`ResultsPage`. |
| **Hybrid** | `ExamPaperRosterFlag.leg` determines online vs offline component per student. |
| **Proctor** | `ProctorPage.tsx`: live attempts, warn/flag/force-submit/extend, screen frames, announcements. |

### 4.6 Results & Analytics
| Page | Data |
|---|---|
| **Grade Entry** | Gradebook / `ResultsPage.tsx`; manual essay grading via `/answers/:questionId/grade`. |
| **Auto Grading** | MCQ/true-false scored on submit; `push-to-gradebook` respects `autoPostGrades`. |
| **Distribution / Export** | Gradebook analytics + existing report-card/CSV exports. |

---

## 5. Implementation Phases (gap-closing, not rebuild)

| Phase | Deliverables | Target |
|---|---|---|
| **P1 – Audit & Hardening** | Verify tenant scoping on every exam route; remove `src/lib/examMiddleware.ts`; add `requireExamCapability` with default-deny; correct conflict/window checks; add missing `@@index([schoolId, room, startAt])` / invigilator indexes. | 1 week |
| **P2 – Question Bank gaps** | Add optional `difficulty`/`mediaUrl` if approved; confirm pagination/search; ensure answer keys stripped for students; i18n keys. | 1–2 weeks |
| **P3 – Paper Review gaps** | Confirm submit/approve/return status transitions + revision audit; add duplicate endpoint if missing; author notifications via comms. | 1–2 weeks |
| **P4 – Scheduling gaps** | Room/invigilator/class conflict checks (done); calendar range endpoint (done); multi-proctor assignments (schema added, API pending); cancellation semantics. | 2 weeks |
| **P5 – Delivery gaps** | Verify attempt window + `endsAt` enforcement, reconnect, hybrid leg routing, offline PDF; accessibility pass. | 2 weeks |
| **P6 – Proctor & Results gaps** | Reconnect/expiry sweeps, frame retention, grade export, distribution filters; load/rate-limit checks. | 2 weeks |
| **P7 – Tests, Docs, Rollout** | Expand role/permission matrix tests, Playwright E2E, `i18n:check`, docs. | 1–2 weeks |

*Revised effort: ~10–14 developer-weeks of gap work, because the core subsystem already exists.*

---

## 6. API Endpoints (existing surface + gaps)

All routes require `authenticate`; school-scoped routes require `requireTenant`/`requireResourceTenant`.

| Method | Route (existing) | Description | Access |
|---|---|---|---|
| `GET` | `/api/schools/:schoolId/question-bank` | List/search bank (paginated) | `SCHOOL_ADMIN, PRINCIPAL, VPI, TEACHER` |
| `POST` | `/api/schools/:schoolId/question-bank` | Create item | same |
| `GET/PUT/DELETE` | `/api/schools/:schoolId/question-bank/:itemId` | Read/update/delete | same (author or admin) |
| `POST` | `/api/exams/:id/questions/save-to-bank` | Copy exam questions to bank | same |
| `GET/PUT` | `/api/exams/:id/paper` | Read/update paper package | `SCHOOL_ADMIN, PRINCIPAL, VPI, TEACHER` (author) |
| `POST` | `/api/exams/:id/paper/submit` | Submit for review | author |
| `GET` | `/api/schools/:schoolId/exam-papers/pending` | Review queue | `SCHOOL_ADMIN, PRINCIPAL, VPI` |
| `POST` | `/api/exam-papers/:packageId/review` | Approve/return | `SCHOOL_ADMIN, PRINCIPAL, VPI` |
| `GET/POST` | `/api/exams/:id/paper/pdf/*` | PDF presign/confirm/fetch | author/reviewer |
| `GET` | `/api/exams/:id/paper/revisions` | Audit history | author/reviewer |
| `GET/POST` | `/api/exams/:id/schedule` | List/create sittings | read: staff; write: `SCHOOL_ADMIN, PRINCIPAL, VPI, VPA` |
| `PATCH/DELETE` | `/api/exam-schedules/:scheduleId` | Update/cancel | same write roles |
| `GET` | `/api/schools/:schoolId/online-exams` | Online exam list | staff |
| `POST` | `/api/exams/:id/attempt` | Start attempt | `STUDENT` (enrolled/in scope) |
| `GET/PATCH` | `/api/exam-attempts/:attemptId` | Read/update attempt | owner student |
| `PUT` | `/api/exam-attempts/:attemptId/answers` | Save answers | owner student |
| `POST` | `/api/exam-attempts/:attemptId/submit` | Submit | owner student |
| `POST` | `/api/exam-attempts/:attemptId/heartbeat` | Proctor liveness | owner student |
| `POST` | `/api/exam-attempts/:attemptId/violations` | Report violation | owner student |
| `GET` | `/api/exam-attempts/:attemptId/results` | Results (if released) | owner student |
| `POST` | `/api/exam-attempts/:attemptId/{warn,flag,force-submit,extend}` | Proctor actions | `SCHOOL_ADMIN, PRINCIPAL, VPI, TEACHER` (in scope) |
| `POST` | `/api/exams/:id/push-to-gradebook` | Post results | staff |
| `POST` | `/api/exams/sweep-expired` | Expire stale attempts | internal/admin |

**Genuine gaps to add (only if not already present):**

* `GET /api/schools/:schoolId/exam-schedules?from=&to=` for calendar range — **added** (`from`/`to` required, max 31 days, exclusive upper bound).
* `POST /api/exams/:id/paper/duplicate` (if duplicate is required).
* Multi-proctor assignment endpoints: `GET/PUT /api/exam-schedules/:scheduleId/proctors`.
* Notification hooks on submit/approve/return (comms service) — no new exam tables.

---

## 7. Role-Based Permissions (aligned to real roles/routes)

Actual roles include `SUPER_ADMIN`, `SCHOOL_ADMIN`, `PRINCIPAL`, `VPI`, `VPA`, `REGISTRAR`, `TEACHER`, `STUDENT`, `PARENT`, `COUNSELOR`, `IT_ADMIN`, `ACCOUNTANT`.

| Role | Create Q | Author paper | Submit | Approve/Return | Schedule | Proctor | View results |
|---|---|---|---|---|---|---|---|
| **TEACHER** | ✔️ | ✔️ (own) | ✔️ (own) | ❌ | ❌ | ✔️ (own exams) | ✔️ (own classes) |
| **SCHOOL_ADMIN** | ✔️ | ✔️ (any) | ✔️ (any) | ✔️ | ✔️ | ✔️ | ✔️ |
| **PRINCIPAL** | ✔️ | ✔️ | ✔️ | ✔️ | ✔️ | ✔️ | ✔️ |
| **VPI** | ✔️ | ✔️ | ✔️ | ✔️ | ✔️ | ✔️ | ✔️ |
| **VPA** | ❌ | ❌ | ❌ | ❌ | ✔️ | ✔️ | ✔️ |
| **IT_ADMIN** | ❌ (not currently) | ❌ (not currently) | ❌ | ❌ | ❌ | ❌ | ❌ |
| **COUNSELOR** | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✔️ (read) |
| **STUDENT** | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✔️ (own, when released) |
| **PARENT** | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✔️ (own child) |

> `IT_ADMIN` is **not** granted exam write today. If the business wants it, add it explicitly to the route role lists **and** the capability catalog — do not let the middleware `default` branch grant it.

---

## 8. Localization & Internationalisation (corrected)

* Source catalog: `src/i18n/catalogs/en.ts`; other locales: `src/i18n/catalogs/locales/{ar,de,es,fr,hi,zh-Hans}.ts`.
* Add keys under existing namespaces (e.g. `pages.exams.*`, `pages.questionBank.*`, `common.*`) — do not invent a top-level `exam.*` namespace.
* Run `npm run i18n:check`; missing leaves fail for locales marked `complete`.
* Date/time via `Intl` and the app locale; calendar respects locale + timezone.

---

## 9. Testing Strategy (real stack)

| Type | How |
|---|---|
| **Unit/integration** | `tsx tests/*.test.ts` against Postgres. Reuse: `test:question-bank`, `test:exam-paper`, `test:exam-author-scope`, `test:online-exam`, `test:schedule-exam-form`, `test:api-envelope`. |
| **Permissions** | Add a role × endpoint matrix covering `401/403/404/409`; include `SUPER_ADMIN`, tenant mismatch, and unknown-role default-deny. |
| **E2E** | Playwright (`e2e/`), not Cypress. Cover author → review → schedule → attempt → proctor flag. |
| **i18n** | `npm run i18n:check`. |
| **A11y** | axe on author, schedule, and exam-start screens. |
| **Load** | Optional; add k6 only if introduced intentionally. Verify `examRateLimit` + expiry sweep. |

---

## 10. Migration & Rollout Safety (corrected)

| Concern | Action |
|---|---|
| Wrong target schema | Run Prisma against `services/academic` only; root `prisma/schema.prisma` is a monolith mirror. |
| Dev sync | Update `services/academic/prisma/schema.prisma`, then `npm run db:push` in `services/academic` (the entrypoint default). Only adopt `prisma migrate dev` if a baseline migration is introduced. |
| Production | The academic entrypoint runs `prisma db push --skip-generate --accept-data-loss` unless `DB_SYNC_STRATEGY=migrate`. Take a verified backup first; apply large-table indexes from `prisma/manual/*.sql` **concurrently** before deploy. **Never** run `prisma migrate reset` in production. |
| Rollback | `db push` is not reversible; use the restore-from-backup runbook. Support `DB_SYNC_STRATEGY=migrate` + `migrate deploy` once migrations are adopted. |
| Feature flag | `examManagement.enabled` (server env + client config). Default off = current behaviour; no orphan UI. |
| API changes | Keep existing `/api/exams/*`, `/api/exam-schedules/*`, `/api/schools/:schoolId/question-bank` paths; additive params only. Version only if breaking. |
| Legacy data | One-off idempotent script mapping old rows into the academic models; dry-run + counts before commit. |

---

## 11. Accessibility (A11y) Checklist

| Requirement | Status / Note |
|---|---|
| **Keyboard focus order** | Logical tab sequence through forms, modals, tables; test with NVDA. |
| **ARIA labels** | Label dynamic question fields, proctor controls, and “acknowledge instructions”; `aria-describedby` for errors. |
| **Color contrast** | 4.5:1 in light/dark; verify question text and status pills. |
| **Live regions** | `aria-live="polite"` for “Submitted for review”, “Exam started”, auto-submit warnings. |
| **Responsive text** | `clamp()` font sizes; test real devices; no zoom overflow. |
| **Locale switching** | Run `i18n:check` after each locale change; verify ARIA roles survive swaps. |

---

## 12. Success Metrics (first 3 months)

| Metric | Target |
|---|---|
| **Paper creation rate** | ≥ 80% of teachers create at least one paper per term. |
| **Review turnaround** | ≤ 48 hours from submission to approval/return. |
| **Scheduling on-time** | ≥ 90% of approved papers scheduled before the exam date. |
| **Student participation** | ≥ 85% of enrolled students attend their scheduled exam (online or offline). |
| **Proctor alerts** | ≤ 5% of attempts generate a violation flag. |
| **Result release** | Auto-graded MCQ within 2 hours of exam end; manual grades within 5 school days. |

---

## 13. Next Steps (corrected)

1. **Audit, don’t recreate:** confirm the existing academic exam models/routes cover each pillar; log only real gaps.
2. **Fix security first:** delete `src/lib/examMiddleware.ts`; implement `services/academic/src/middleware/examAccess.ts` using `authenticate` + `requireTenant` + `actorHasCapability` (default-deny); never expose answer keys.
3. **Harden scheduling:** correct overlap predicate (`startAt < newEnd AND endAt > newStart`), exclude self, add room/invigilator indexes, and enforce `endsAt` server-side.
4. **Close schema gaps** (if approved): `QuestionBankItem.difficulty/mediaUrl`, `ExamProctorAssignment`, schedule indexes — via `services/academic` `db push` (or `migrate deploy` once adopted), never `reset` in prod; apply large-table indexes concurrently from `prisma/manual/`.
5. **UI gaps:** pagination/search on the bank, duplicate paper, calendar range, multi-proctor assignment.
6. **Tests & i18n:** extend role/permission matrix tests, Playwright E2E, and run `npm run i18n:check`.
7. **Rollout:** ship behind `examManagement.enabled` to a canary school; keep existing routes backward-compatible.

---

*Prepared by the integration team — revised to match the existing `academic` service and to remove the bugs listed in §0.*
