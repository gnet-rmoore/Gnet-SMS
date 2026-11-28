# Admissions Lifecycle — Comprehensive Implementation Plan

> Status: Proposed, audited against code on 2026-11-28
> Date: 2026-11-28
> Scope: `services/lifecycle`, `services/academic`, `services/identity`, `services/finance`, `src/features/registrar`, `src/features/parent`, `src/features/fees`, `src/components/ui`, `src/i18n`
> Non-goals: no rebuild of legacy root `prisma/schema.prisma`; no plaintext credential storage; no direct registrar access to academic Question Bank CRUD; no registrar-controlled fee creation/waiver.

---

## 1. Objective

Make the applicant → admission → enrollment journey one coherent, stage-based workflow:

`Submitted → Review → Entrance → Approved → Enrolled`

Every stage must be simple for the registrar, transparent for the applicant/parent, and server-enforced. The UI must be clean, modern and professional while reducing the number of decisions shown at any one time.

### User-facing promise

- Applicant submits the online application first; no entrance date is required on that first form.
- Immediately after submission, the system sends a one-time verification code to each intended parent email address. No application details or scheduling link are sent yet.
- Applicant/parent enters the verification code on the verification page. After successful verification, the system sends the application details only to that verified address, including a prefilled entrance scheduling link when self-service scheduling is enabled.
- The scheduling link already contains the applicant's application scheduling code/token, so the applicant is identified automatically and never types a code.
- The applicant opens the link and schedules entrance according to the school's entrance settings; when self-service is disabled, Registrar schedules it instead.
- Registrar reviews completeness, confirms/schedules entrance, chooses entrance subjects, and can create questions manually, from the Question Bank, or by spreadsheet import through a controlled internal flow.
- Entrance is conducted on campus or online according to school policy; results are recorded per subject.
- After a successful entrance, Registrar requests documents and sends applicant/parent login credentials by email.
- Applicant/parent logs in and uploads documents; `ACCOUNTANT` (Finance) approves or waives fees.
- Registrar can see the credential email that was sent, with secrets masked by default.
- Registrar can enroll only after entrance, documents and Finance clearance are satisfied.
- `Enrolled` only confirms class/group placement; enrollment itself happens in `Approved`.

---

## 2. Audited baseline

### 2.1 Authoritative sources

- Authoritative Prisma schema: `services/lifecycle/prisma/schema.prisma:8-12,70,94`. Root `prisma/schema.prisma:65-89` is the smaller legacy model and must not gain lifecycle fields.
- `AdmissionApplication` fields: `services/lifecycle/prisma/schema.prisma:14-71`.
- `AdmissionDocument` fields: `services/lifecycle/prisma/schema.prisma:73-95`.
- Stage reference: `docs/APPLICATION_REVIEW_DRAWER_STAGE_UX_PLAN.md:9-18`.
- Status machine: `services/lifecycle/src/domain/admissionStates.ts:4-29`.
- Admission policy: `services/lifecycle/src/domain/admissionPolicy.ts:12-32`.
- Shared UI tokens: `src/components/ui/tokens.ts:7-86`.

### 2.2 Current behavior facts that constrain the plan

- `WAITLISTED` is not terminal: `WAITLISTED → APPROVED` exists at `services/lifecycle/src/domain/admissionStates.ts:25`, and `WAITLISTED` is in `AUTO_APPROVE_FROM` at `:62`.
- Entrance can currently be recorded in `UNDER_REVIEW`, `WAITLISTED`, `APPROVED`, `FEE_PENDING`, `DOCS_PENDING` and `ENROLLED`: `services/lifecycle/src/domain/admissionStates.ts:31-45`; `services/lifecycle/src/services/admissionService.ts:488-494,516-530`. It does not change status.
- Approval has no entrance guard: `services/lifecycle/src/services/admissionService.ts:713-717,757-763`.
- Direct enroll can auto-approve from `PENDING`, `UNDER_REVIEW`, `WAITLISTED` with no entrance check: `services/lifecycle/src/services/admissionService.ts:835-860`.
- Fee gate is conditional and waivable from the request body: `services/lifecycle/src/services/admissionService.ts:782-795`; `services/lifecycle/src/controllers/admissionController.ts:173-180`.
- Document gate code exists but is effectively disabled because both policy parsers force `requiredDocTypes = []`: `services/lifecycle/src/domain/admissionPolicy.ts:126-128`; `services/identity/src/lib/admissionPolicy.ts:136-137,171-172`.
- Classroom gate is optional and seat-claim failures are non-fatal: `services/lifecycle/src/services/admissionService.ts:864-869,921-932`.
- `idempotency-key` is read/echoed but does not deduplicate before side effects: `services/lifecycle/src/controllers/admissionController.ts:179`; `services/lifecycle/src/services/admissionService.ts:822,936,962,993`.
- Accounts are created inside enroll, using a placeholder student login: `services/lifecycle/src/services/admissionService.ts:871-919`. Credentials are returned in the enroll response, not by a dedicated email.
- Registrar can currently create entrance fees and pass waiver flags: `services/lifecycle/src/routes/admissionRoutes.ts:153-159`; `src/features/registrar/hooks/usePageActions.ts:73-74,274-282`; `src/features/registrar/api.ts:62`.
- There is no `FINANCE` role. Finance staff are `ACCOUNTANT` and `SCHOOL_ADMIN`: `services/identity/src/lib/capabilities.ts:438-802`.
- Registrar already has temporary-password and parent-access-code reveal rights today: `services/identity/src/lib/capabilities.ts:576`; `services/identity/src/services/temporaryPasswordService.ts:8-15`; `services/identity/src/routes/parentAccessRoutes.ts:23,99-118`.
- Question Bank roles are `SCHOOL_ADMIN`, `PRINCIPAL`, `VPI`, `TEACHER`; registrar is excluded: `services/academic/src/routes/questionBankRoutes.ts:14`. Exam import is limited to `SCHOOL_ADMIN`, `PRINCIPAL`, `VPI`: `services/academic/src/routes/onlineExamRoutes.ts:26-27,146-171`.
- Question shape is `MULTIPLE_CHOICE | TRUE_FALSE | FILL_BLANK | ESSAY` with `{ type, prompt, points, orderIndex, correctAnswer, caseSensitive, choices }`: `services/academic/src/lib/questionImport.ts:10-48`.
- Public route inventory: `services/lifecycle/src/routes/admissionRoutes.ts:176-188`. The planned `:token` paths were wrong; actual routes use `:id` plus token in query/body, and entrance routes use `/api/public/entrance/:token/book|reschedule|cancel`.
- The intended scheduling-email flow is already specified in `docs/CLASS_CAPACITY_AND_ENTRANCE_SCHEDULING_PLAN.md:162,193,199,247`: submission generates an entrance token, emails a prefilled scheduling link, and the link resolves the applicant automatically. Preserve this flow, gate it behind parent-email verification, and harden token storage/redaction.
- Reusable verification patterns exist but are not wired to applications: token + 60s resend cooldown in `services/identity/src/services/emailAuthService.ts:46-76`, and hashed OTP with `purpose`, `scopeKey`, `expiresAt`, `consumedAt` in `services/identity/src/services/mfaService.ts:66-71,90,118,148-158`. Application submission currently does not verify `parentEmail` before sending details.
- Submission currently returns raw `entranceToken`/`statusToken` and the public page shows `Schedule my entrance` immediately: `services/lifecycle/src/services/admissionService.ts:644-649`; `src/pages/PublicApply.tsx:306-365`. The public token resolver at `services/lifecycle/src/services/entranceService.ts:128-143` has no verification guard.
- Both staff-direct and public create paths send application-details/scheduling emails immediately: `services/lifecycle/src/controllers/admissionController.ts:118-134,320-330`.
- Applications support multiple parent contacts and the details email fans out to all of them; verification must be per recipient, not only on the primary `parentEmail`: `services/lifecycle/src/services/admissionService.ts:58-79,599,657`; `services/lifecycle/src/lib/applicationEmail.ts:105,120-145`.
- The registrar drawer currently keeps only `nextAction`/`blockedBy`/`documentEligibility` from `next-action` and derives the active stage client-side: `src/features/registrar/components/ApplicationReviewModal.tsx:118-125`; `src/features/registrar/lib/admissionStage.ts:95-166`.
- `GET /api/public/entrance/:token` is currently broken because the route has no `slug` parameter while the controller reads `req.params.slug`: `services/lifecycle/src/routes/admissionRoutes.ts:178`; `services/lifecycle/src/controllers/entranceController.ts:7-10`.
- `GET /api/public/applications/lookup` currently returns raw `accessToken` and an entrance URL containing the entrance token without token proof: `services/lifecycle/src/services/admissionService.ts:244-246,284,1128-1144`.
- Public `addDocument` accepts client-supplied `status` and does not set `uploadedBy` from the token: `services/lifecycle/src/services/admissionService.ts:1012`; `services/lifecycle/src/controllers/admissionController.ts:370-385`.
- `src/features/admissions` does not exist. Fees tabs live under `src/features/fees/components/`. `StatusBadge` is registrar-local, not in the shared UI barrel.

---

## 3. Gap analysis

| Area | Current state | Required change |
| :--- | :--- | :--- |
| Stage semantics | Statuses are rich but stages are derived ad hoc in `src/features/registrar/lib/admissionStage.ts`. | Add one server-derived stage payload consumed by all UIs; compute on read, do not cache in DB. |
| Entrance ordering | Entrance is not a gate and can be recorded after approval/enrollment. | Enforce entrance before approval and block post-approval rewrites. |
| WAITLISTED | Direct `WAITLISTED → APPROVED` bypasses entrance. | Remove direct transition or apply the same entrance guard; recommended removal. |
| Parent email verification | Application details are sent without proving any parent email belongs to the family, and details fan out to multiple parent contacts. | Send a one-time verification code first; send application details only to recipient addresses that have been verified. |
| Entrance date/mode | Email link flow is specified and partly implemented; no reliable delivery mode. | Make submission → email verification → verified details + scheduling invite → applicant scheduling a first-class flow; add `entranceMode ON_CAMPUS/ONLINE` and slot-level mode/join URL. |
| Entrance subjects/questions | No registrar flow; one categorical result. | Add per-subject setup, question snapshots and per-subject results. |
| Question bank/import | Exists in academic; registrar excluded from both bank and import roles. | Add internal academic endpoints with `x-internal-token`; do not add registrar to bank CRUD roles. |
| Approved stage | Accounts created at enroll; credentials returned in response. | Create/ensure accounts at Approved, send email, persist IDs, keep token fallback. |
| Documents | Gate disabled; public upload trusts client status. | Enable required-doc gate in both policy parsers and harden upload. |
| Finance clearance | No persisted decision; registrar waiver flags still exist. | Add Finance-owned clearance with `ACCOUNTANT` actor; remove registrar fee controls. |
| Sent email visibility | No registrar-facing delivery log. | Add redacted `AdmissionEmailDelivery` audit and audited reveal/resend. |
| Enrolled | Enrollment happens in Approved. | Keep it that way; `Enrolled` is placement-only. |
| Idempotency | Key is not used for dedupe. | Add persisted dedupe before side effects. |

---

## 4. Design principles

1. **Server owns state, money and permissions.** Client never decides status, payment outcome or clearance.
2. **Fix existing leaks before adding features.** Token leak, upload trust and waiver bypass are blockers.
3. **One stage, one purpose, one primary action.**
4. **Progressive disclosure.** Question import and email audit are opt-in panels.
5. **Explain blockers.** Disabled buttons show reason and exact next step.
6. **Idempotent mutations.** Use a persisted dedupe key for enrollment, credentials, results, document review and clearance.
7. **Tenant and relation scoped.** Every endpoint checks `schoolId` from auth context and ownership/link where applicable.
8. **No plaintext secrets.** Emails store masked previews; encrypted full bodies use the existing `enc:v1:` string scheme.
9. **Design system first.** Use `src/components/ui/tokens.ts`, `Surface`, `Button`, `Field`, `PageShell`, `DataTable`; note `StatusBadge` is currently registrar-local.
10. **Mobile-first and accessible.** 40px+ controls, labels, hints, `aria-live`, focus trap, Escape/backdrop, reduced motion, color never sole signal.

---

## 5. Target stage model

### 5.1 Stage derivation

Add a pure domain function:

`services/lifecycle/src/domain/admissionStages.ts` — `deriveAdmissionStage({ application, policy, documents, financeClearance, users })`.

It must return:

```ts
{
  stage: "SUBMITTED" | "REVIEW" | "ENTRANCE" | "APPROVED" | "ENROLLED" | "TERMINAL";
  status: AdmissionStatus;
  nextActions: string[];
  blockers: string[];
}
```

Compute it in detail/list responses. Do **not** add `currentStage String?` to the database; it would drift because many writes bypass a single recomputation path and policy changes need no application write. If list filtering needs an indexed value later, use a new enum plus backfill plus a single enforced write path.

### 5.2 Stage conditions

| Stage | Condition | Registrar goal |
| :--- | :--- | :--- |
| `Submitted` | `PENDING` with `parentEmailVerifiedAt` null → verified | Verify application received, parent email verified, and verified details/scheduling invite delivered; entrance date/slot is captured after the applicant uses the link, or by Registrar if self-service is off. |
| `Review` | `UNDER_REVIEW` with no scheduled entrance/result | Confirm required details. |
| `Entrance` | Entrance scheduled/conducted while `UNDER_REVIEW` / `WAITLISTED` | Configure subjects/questions, run entrance, record per-subject results. |
| `Approved` | `APPROVED` / `FEE_PENDING` / `DOCS_PENDING` | Send credentials, request/review documents, wait for Finance clearance, enroll. |
| `Enrolled` | `ENROLLED` | Confirm class/group placement only. |
| `Terminal` | `REJECTED` / `WITHDRAWN` | Render terminal summary. |

`WAITLISTED` is an active holding state, not terminal. Remove direct `WAITLISTED → APPROVED` or require the same entrance guard before allowing it.

### 5.3 Transition rules

- Keep `ALLOWED` in `admissionStates.ts` as the single source of truth.
- Add an entrance guard to both `transition()` and `enroll()`: entrance must be complete with `PASSED`, `SAT` or `EXEMPT`, and `admissionDecision === "ADMITTED"` where required, unless `entranceRequired === false`. `entranceSchedulingEnabled` only controls token/booking, not whether entrance is required.
- Restrict `completeEntrance()` to `UNDER_REVIEW` and `WAITLISTED`; no writes after `APPROVED` or `ENROLLED`.
- Add an `ENROLLED` guard: documents approved + Finance clearance `APPROVED`/`WAIVED` + classroom when `requireClassroomOnEnroll` is true.
- Remove `waiveFee` / `waiveDocs` from request bodies and service logic. Waiver authority belongs to Finance clearance.
- Keep `AUTO_APPROVE_FROM` only for legacy backfill; remove `PENDING`/`UNDER_REVIEW`/`WAITLISTED` from the normal enroll auto-path.

---

## 6. Data model changes

### 6.1 Lifecycle schema additions

In `services/lifecycle/prisma/schema.prisma`:

- Add to `AdmissionApplication`:
  - `entranceMode String?`
  - `entrancePublishedAt DateTime?`
  - `entrancePassedAt DateTime?`
  - `entranceInviteSentAt DateTime?`
  - `parentEmailVerifiedAt DateTime?`
  - `documentsRequestedAt DateTime?`
  - `credentialsSentAt DateTime?`
- Keep existing `studentUserId`, `parentUserId`, `classroomId`, `entranceSlotId`, `entranceScheduledAt`, `entranceLocation`, `entranceResult`, `entranceCompletedAt`, `entranceTokenHash`, `entranceTokenExpiresAt`.
- Remove or rotate the raw `entranceToken` field once the prefilled email link flow is migrated to a signed/opaque code that is stored hashed.
- Do **not** add `currentStage` or `financeClearanceId`; Finance clearance is authoritative in the finance service.
- Add to `AdmissionDocument`:
  - `storageKey String?`
  - `uploadTokenHash String?`
  - `scanStatus String?`
  - `scannedAt DateTime?`

### 6.2 New lifecycle models

```prisma
model AdmissionEntranceSubject {
  id             String   @id @default(cuid())
  schoolId       String
  applicationId  String?
  name           String
  code           String?
  sortOrder      Int      @default(0)
  isActive       Boolean  @default(true)
  createdBy      String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@index([schoolId, isActive, sortOrder])
  @@index([applicationId])
}

model AdmissionEntranceQuestion {
  id               String   @id @default(cuid())
  schoolId         String
  subjectId        String
  source           String
  sourceQuestionId String?
  snapshotJson     Json
  sortOrder        Int      @default(0)
  createdBy        String?
  createdAt        DateTime @default(now())
  @@index([schoolId, subjectId, sortOrder])
}

model AdmissionEntranceResult {
  id            String   @id @default(cuid())
  schoolId      String
  applicationId String
  subjectId     String
  attempt       Int      @default(1)
  marksObtained Decimal?
  maxMarks      Decimal?
  outcome       String
  notes         String?
  recordedBy    String
  recordedAt    DateTime @default(now())
  @@unique([applicationId, subjectId, attempt])
  @@index([schoolId, applicationId])
}

model AdmissionDocumentRequest {
  id              String    @id @default(cuid())
  schoolId        String
  applicationId   String
  docType         String
  required        Boolean   @default(true)
  status          String    @default("REQUESTED")
  dueAt           DateTime?
  requestedBy     String
  requestedAt     DateTime  @default(now())
  reviewedBy      String?
  reviewedAt      DateTime?
  rejectionReason String?
  @@unique([applicationId, docType])
  @@index([schoolId, status])
}

model AdmissionEmailVerification {
  id           String    @id @default(cuid())
  schoolId     String
  applicationId String
  purpose      String    @default("APPLICATION_PARENT_EMAIL")
  recipient    String
  codeHash     String
  attempts     Int       @default(0)
  resendCount  Int       @default(0)
  sentAt       DateTime  @default(now())
  expiresAt    DateTime
  consumedAt   DateTime?
  @@index([schoolId, applicationId, purpose])
}

model AdmissionVerifiedEmail {
  id           String   @id @default(cuid())
  schoolId     String
  applicationId String
  email        String
  verifiedAt   DateTime @default(now())
  verifiedBy   String?
  @@unique([applicationId, email])
  @@index([schoolId, applicationId])
}

model AdmissionEmailDelivery {
  id                String   @id @default(cuid())
  schoolId          String
  applicationId     String
  templateKey       String
  recipient         String
  subject           String
  bodyPreview       String
  encryptedBody     String?
  provider          String?
  providerMessageId String?
  status            String
  sentBy            String?
  sentAt            DateTime @default(now())
  error             String?
  @@index([schoolId, applicationId, sentAt])
}

model AdmissionStageEvent {
  id            String   @id @default(cuid())
  schoolId      String
  applicationId String
  fromStage     String?
  toStage       String
  action        String
  actorId       String?
  actorRole     String?
  metadataJson  Json?
  createdAt     DateTime @default(now())
  @@index([schoolId, applicationId, createdAt])
}

model AdmissionMutationIdempotency {
  id            String   @id @default(cuid())
  schoolId      String
  applicationId String
  action        String
  idempotencyKey String
  resultJson    Json?
  createdAt     DateTime @default(now())
  @@unique([applicationId, action, idempotencyKey])
  @@index([schoolId, applicationId])
}
```

Notes:

- `parentEmailVerifiedAt` is only a convenience flag for the primary applicant parent; `AdmissionVerifiedEmail` is authoritative per recipient. `applicationEmail` must filter its fan-out to verified addresses only.
- `AdmissionEntranceQuestion.snapshotJson` holds one normalized question from `services/academic/src/lib/questionImport.ts`; do not duplicate `optionsJson`, `correctAnswer` or `marks` columns.
- `outcome` values: `PASSED | FAILED | EXEMPT`. The legacy `SAT` overall result remains supported for compatibility.
- `encryptedBody` uses the existing `enc:v1:` string scheme from `services/identity/src/lib/credentialCrypto.ts`, not `Bytes`.
- `providerMessageId` is stored only if the mail provider is extended to return it; otherwise leave nullable.

### 6.3 Finance schema addition

In `services/finance/prisma/schema.prisma`:

```prisma
model AdmissionFinanceClearance {
  id             String   @id @default(cuid())
  schoolId       String
  applicationId  String   @unique
  status         String
  feePaymentId   String?
  amountDue      Decimal?
  amountPaid     Decimal?
  waivedAmount   Decimal?
  waiverReason   String?
  decidedByUserId String
  decidedAt      DateTime @default(now())
  notes          String?
  @@index([schoolId, status])
}
```

Finance is authoritative for money. Lifecycle reads through an internal endpoint; it does not write this table.

### 6.4 Policy extension

Extend both `services/lifecycle/src/domain/admissionPolicy.ts` and `services/identity/src/lib/admissionPolicy.ts` identically:

- `entranceRequired: boolean` default `true` (distinct from `entranceSchedulingEnabled`).
- `entranceMode: "ON_CAMPUS" | "ONLINE"` default `ON_CAMPUS`.
- `entranceSchedulingMode: "SELF_SERVICE" | "REGISTRAR_ONLY"` default `REGISTRAR_ONLY`.
- `entranceRequiresSubjects: boolean` default `true`.
- `onlineEntranceInstructions: string | null`.
- `entrancePassingScorePercent: number` default `50`.
- `credentialEmailEnabled: boolean` default `true`.
- `parentEmailVerificationTtlMinutes: number` default `10`.
- `parentEmailVerificationResendCooldownSeconds: number` default `60`.
- `parentEmailVerificationMaxAttempts: number` default `5`.

Extend `AdmissionEntranceSlot` with `mode` and `joinUrl`; `instructions` already exists in both policy types/parsers. Entrance-fee authority must be unified: Finance `entranceFeesEnabled` currently gates fee resolution, while Identity `requireEntranceFee`/`entranceFeeAmount` gates lifecycle enroll and is currently editable by `REGISTRAR` through the school policy PATCH. Move fee enablement/waiver authority to Finance clearance and remove registrar editability of those policy fields.

---

## 7. Required security/rule hardening first

These are bugs in the current implementation and must land before the new UI depends on them:

1. Remove registrar fee controls completely: `waiveFee`/`waiveDocs`, `amount`, `entranceFeeAmount` and `createFee` from PATCH `updateApplication` → `transition()` (`services/lifecycle/src/controllers/admissionController.ts:150,161-166`; `services/lifecycle/src/services/admissionService.ts:694-699,728-745`), the enroll waiver flags (`admissionController.ts:173-180`; `admissionService.ts:779-823,1000-1001,1321-1402`), the PATCH auto-enroll waiver path (`admissionService.ts:685-690`), bulk `amount`, and the matching `src/features/registrar/hooks/usePageActions.ts` / `src/features/registrar/api.ts` fields.
2. Move entrance-fee creation to a Finance-capability route. Removing `REGISTRAR` from `POST /api/applications/:id/create-entrance-fee` at `services/lifecycle/src/routes/admissionRoutes.ts:153-159` is not enough because the route still uses `action.admissions.manage`, which `ACCOUNTANT` lacks; use `action.fees.manage` or move the route into the finance service.
3. Stop returning raw `accessToken` and entrance tokens from token-free lookup: `services/lifecycle/src/services/admissionService.ts:244-246,284,1128-1144`.
4. Fix the broken `GET /api/public/entrance/:token` slug mismatch.
5. Reject client-supplied document `status`; force `uploadedBy` from token/auth; bind `storageKey` to the presigned record; validate MIME/size at confirm; make virus-scan failure fail closed.
6. Add persisted idempotency dedupe before side effects, not after.
7. Pass `sensitive: true` through the internal mail endpoint (`services/identity/src/controllers/mailController.ts:7-24`) so credential emails never fall back to plaintext console logging.
8. Gate all entrance token resolution/booking endpoints on a verified recipient; stop returning raw `entranceToken`/`statusToken` from create responses (`services/lifecycle/src/services/admissionService.ts:644-649`) and hide the public `Schedule my entrance` CTA until verification succeeds (`src/pages/PublicApply.tsx:306-365`).
9. Change both create call sites — staff-direct and public (`services/lifecycle/src/controllers/admissionController.ts:118-134,320-330`) — to send only the verification code first; application details/scheduling email is sent only after verification.
10. Make the registrar drawer consume `stage`, `nextActions` and `blockers` from `next-action` instead of deriving `activeStage` client-side; update `refreshNextAction` (`src/features/registrar/components/ApplicationReviewModal.tsx:118-125`) to preserve the full payload.

---

## 8. API plan

### 8.1 Lifecycle registrar/staff endpoints

Base: `services/lifecycle/src/routes/admissionRoutes.ts`, controller `services/lifecycle/src/controllers/admissionController.ts`.

- Extend `GET /api/applications/:id/next-action` with `stage`, `nextActions`, `blockers`, `entrance`, `documents`, `financeClearance`, `recentEmails`.
- Add or extend detail endpoint `GET /api/applications/:id/detail` for the review drawer.
- On application submission from either staff-direct or public create, create one `AdmissionEmailVerification` per intended recipient and send only a verification code; do not send application details yet.
- After successful code confirmation, write `AdmissionVerifiedEmail`, set `parentEmailVerifiedAt` for the primary recipient, mark the verification record consumed, then send the application-details email containing the prefilled scheduling link only to verified recipients and store `entranceInviteSentAt`. Use one details email per verified recipient, not competing invites.
- `POST /api/applications/:id/entrance/invite/resend` — registrar-triggered resend if the family loses the email; idempotent and audited.
- `PATCH /api/applications/:id/entrance` — mode/date/slot/location/instructions. Roles: `REGISTRAR`, `SCHOOL_ADMIN`.
- `POST /api/applications/:id/entrance/subjects` — idempotent subject set.
- `POST /api/applications/:id/entrance/questions/manual` — normalized manual question snapshot.
- `POST /api/applications/:id/entrance/questions/from-bank` — lifecycle calls academic internal endpoint.
- `POST /api/applications/:id/entrance/questions/import` — lifecycle calls academic internal import; preview/commit reuses grade-import UX patterns.
- `GET /api/applications/:id/entrance/questions` — question preview.
- `POST /api/applications/:id/entrance/results` — bulk per-subject results; verifies entrance guard and writes `AdmissionStageEvent`.
- `POST /api/applications/:id/documents/request` — request/upsert required document types.
- `POST /api/applications/:id/documents/:documentId/review` — approve/reject with reason.
- `POST /api/applications/:id/credentials/send` — Identity internal call + `AdmissionEmailDelivery`; idempotent.
- `GET /api/applications/:id/emails` — masked delivery list.
- `POST /api/applications/:id/emails/:deliveryId/resend` — requires `action.admissions.reveal_credentials`.
- `POST /api/applications/:id/enroll` — hardened gate, no waiver flags, persisted idempotency.

### 8.2 Internal endpoints

- Academic, guarded by `authenticateInternal` and explicit `schoolId`:
  - `GET /api/internal/question-bank/for-entrance`
  - `POST /api/internal/question-bank/import-for-entrance`
  - Add `services/lifecycle/src/lib/academicClient.ts` using `x-internal-token`.
  - Do not add `REGISTRAR` to `BANK_ROLES` or `EXAM_AUTHOR_ROLES`.
- Identity:
   - Extend `POST /api/internal/mail/send` to accept `sensitive`.
   - Add `parentEmailVerificationCode` to `services/identity/src/i18n/emailCatalogs.ts` for all locales; it contains only the one-time code and expiry.
   - Extend `applicationReceived` for all locales so the post-verification email contains application details and the prefilled scheduling link; the code/token appears only in the URL, never as body text.
   - Add `POST /api/internal/applications/:id/credentials`; validate role/school before reusing an email-matched user. `app.studentEmail` is currently always null on create, so add real student-email capture or an invite-link flow; do not rely on `student_<id>@placeholder.local` as a deliverable login.
- Finance:
  - User-JWT route `POST /api/clearance/admissions/:applicationId/decision` guarded by `requireRoles(["SCHOOL_ADMIN","ACCOUNTANT"])` and `action.fees.manage`; resolve `applicationId → schoolId` first and apply `requireResourceTenant` because `requireTenant` cannot derive the tenant from that path.
  - Internal read `GET /api/internal/applications/:id/finance-clearance` for lifecycle.
  - Do not write clearance through the shared service-token channel because it has no actor identity: `services/shared/src/middleware/auth.ts:196-208`.

### 8.3 Public/parent endpoints

- Keep actual public paths:
  - `GET /api/public/applications/:id/status`
  - `POST /api/public/applications/:id/documents`
  - `POST /api/public/applications/:id/documents/presign`
  - `POST /api/public/applications/:id/documents/confirm`
  - `GET /api/public/entrance/:token` after slug fix
  - `POST /api/public/entrance/:token/book|reschedule|cancel`
  - `POST /api/public/applications/:id/email-verification/send` — resend code for a specific recipient with cooldown; invalidates previous code for that recipient.
  - `POST /api/public/applications/:id/email-verification/confirm` — verify code for a specific recipient; on success send verified details + scheduling link only to that recipient.
- Entrance token resolution and `book|reschedule|cancel` must reject requests until the recipient linked to that token is verified. Create responses must not return raw `entranceToken` or `statusToken`.
- The scheduling page must resolve the applicant from the code/token in the emailed URL; there is no manual application-code input on the public page. Verification codes are numeric and entered manually; scheduling codes are never entered manually. If the code is invalid/expired, show a clear “request a new link” action that does not reveal which applications exist.
- Add authenticated:
  - `GET /api/me/admissions/:id`
  - `POST /api/me/admissions/:id/documents`
  - Enforce ownership via `assertParentLinked` / self-check: `services/identity/src/services/userService.ts:863-876`.

---

## 9. UI/UX implementation

### 9.1 Visual system

Use `src/components/ui/tokens.ts`:

- Surfaces: `Surface`, `rounded-[32px]`, soft dual-layer shadow.
- Nested wells: `bg-slate-50 border border-slate-100`, `rounded-2xl`.
- Controls: `rounded-xl`, `min-h-10/11`, indigo focus ring, clear hover/disabled states.
- Typography: `font-heading` titles, `text-xs font-bold uppercase tracking-wider` labels, `text-sm` body.
- Spacing: 8px rhythm; no cramped grids.
- Color: slate neutrals + indigo primary; amber waiting, rose blocked, emerald complete; never color-only.
- Motion: subtle fade/slide only; respect `prefers-reduced-motion`.
- Add a token-migration task for legacy stage bodies that still use one-off `rounded-2xl border border-slate-200` classes.
- `StatusBadge` is registrar-local; either keep importing from `src/features/registrar/components/StatusBadge.tsx` or promote it to the shared UI barrel.

### 9.2 Registrar admissions command center

Refine `src/features/registrar/components/AdmissionsTab.tsx`:

- Stat tiles: `Submitted`, `In review`, `Entrance today`, `Needs finance`, `Ready to enroll`.
- Search + filter chips: stage, class, source, date range, “Needs my action”.
- Table columns: applicant, stage pill, next action, entrance date, documents, finance, updated.
- Row click opens review drawer; primary row action is “Review” or “Continue”.
- Empty state with clear-filters button.

### 9.3 Review drawer stage ownership

Keep `ReviewDrawerShell.tsx`, `StageRail.tsx`, `StageHeader.tsx`, `StageFrame.tsx`, `ReadOnlyStageView.tsx`, `BrowsePreviousMenu.tsx`, `StageHistoryBanner.tsx`.

The drawer must use the server-derived `stage`/`nextActions`/`blockers` from `next-action`; remove `activeStage` derivation from `src/features/registrar/lib/admissionStage.ts` and preserve the full payload in `refreshNextAction`.

Recommended owner per stage:

#### SubmittedStage

- Applicant profile card with photo, name, application number, class applied, source, submitted date.
- Entrance date card: `Confirmed / Needs confirmation / Not provided`.
- Primary action: `Start review`.

#### ReviewStage

- Completion meter grouped into `Identity`, `Guardian`, `Education`, `Class`, `Entrance`.
- Each row: status icon, plain-language label, inline `Fix` link.
- Primary action: `Confirm details`.
- No question import here; entrance work belongs to `EntranceStage`.

#### EntranceStage

- Header: mode pill (`On campus` / `Online`), date/time, capacity, instructions.
- Entrance setup card: subjects list, `Add subject`, `Choose from question bank`, `Import questions`.
- Question paper preview modal with source badges: `Bank`, `Manual`, `Imported`.
- Subject result table: subject, max marks, marks obtained, outcome, notes; inline validation.
- Import modal: download template → upload → preview errors first → warnings → commit. Use XLSX template from `src/features/online-exam/parseQuestionSheet.ts`; add CSV only if explicitly implemented server-side.
- Primary action: `Record entrance result`.

#### ApprovedStage

- Documents card: requested/uploaded/approved counts; `Request documents`, `Review documents`.
- Finance card: fee status, amount paid, waiver, decision; read-only for Registrar with `Waiting for ACCOUNTANT`.
- Credential card: `Send parent & student login email` with recipient preview and masked credential summary.
- Email activity link opens sent-email drawer.
- Primary action: `Enroll applicant`, disabled with visible blockers until entrance, documents and Finance clearance are satisfied.

#### EnrolledStage

- Prefilled class/group selector from public application `classroomId`.
- Summary card: applicant, entrance result, documents, finance, credentials sent.
- Primary action: `Confirm placement`.
- Secondary: `View email`, `Print admission summary`.

### 9.4 Sent email drawer

Add `src/features/registrar/components/AdmissionEmailActivityDrawer.tsx`:

- Timeline entries: template icon, subject, recipient, status pill, timestamp, sender.
- Expand body preview; secrets shown as `••••••••`.
- `Reveal (audited)` and `Resend` require `action.admissions.reveal_credentials`; default to `SCHOOL_ADMIN` only because Registrar has legacy reveal rights that must not be assumed.
- Copy buttons for non-secret details only.
- Empty state.

### 9.5 Applicant/parent portal

Add/refine under `src/features/parent` and a new applicant-facing feature folder:

- Mobile-first post-submit verification page: “Check your parent email”, six-digit code input, resend timer, clear invalid/expired messages, and change-email action that re-verifies.
- Application details and scheduling link are not shown until `parentEmailVerifiedAt` is set.
- Mobile-first `My admission` page with stage progress.
- Public entrance scheduling page opened directly from the verified-details email link: applicant identity/application is prefilled from the link code, available slots/instructions follow school policy, and confirmation is immediate. No manual scheduling-code entry.
- Cards: `Entrance date`, `Documents`, `Fees`, `Messages`.
- Document uploader: drag/drop, file type/size hints, per-document status, retry, delete before review.
- Parent dashboard shows linked student and `Upload for child`.
- Plain-language next step under progress.
- Token fallback remains for parents who cannot log in.

### 9.6 Finance clearance queue

Add `src/features/fees/components/AdmissionClearanceTab.tsx`:

- Queue of applications in `Approved` / `FEE_PENDING` / `DOCS_PENDING`.
- Filters: class, amount due, age, waiver status.
- Detail drawer: fee breakdown, payments, previous decisions, notes.
- `Approve` / `Waive` modal requires reason for waiver.
- Visible only to `ACCOUNTANT` and `SCHOOL_ADMIN`.

### 9.7 Easy-use rules

- Never show more than one primary CTA per stage.
- Every disabled control has `aria-describedby` pointing to a visible reason.
- Every async action shows loading and success state.
- Forms autosave drafts locally; scroll position and entered values survive stage browsing.
- Errors appear at top as a summary and inline on fields; focus moves to first error.
- Use plain words: “What we need”, “What happens next”, “Why this is waiting”.
- Avoid raw IDs in primary copy; show names/dates first, IDs as secondary mono text.

---

## 10. Security, audit and compliance

| Action | Registrar | ACCOUNTANT | SCHOOL_ADMIN | Parent/student |
| :--- | :---: | :---: | :---: | :---: |
| Review details / schedule / subjects / staged questions | Yes | No | Yes | No |
| Question Bank CRUD | No | No | Yes | No |
| Request/review documents | Yes | No | Yes | Own only via portal |
| Send credential email | Yes | No | Yes | No |
| View masked email audit | Yes | No | Yes | Own only |
| Reveal/resend secret email | No by default | No | Yes | No |
| Decide fee clearance | No | Yes | Yes | No |
| Create entrance fee / waive fee via Finance-capability route | No | Yes | Yes | No |
| Enroll / set class | Yes | No | Yes | No |

- The create-fee row assumes the route has been moved to `action.fees.manage`; leaving it under `action.admissions.manage` would deny `ACCOUNTANT` even after removing `REGISTRAR`.
- Introduce `action.admissions.reveal_credentials`; remove Registrar from legacy temp-password/PAC reveal lists for admissions contexts.
- All endpoints scope by `schoolId` from authenticated context, never from request body.
- Every irreversible action uses `AdmissionMutationIdempotency`.
- Parent-email verification codes are 6 digits, hashed at rest, single-use, expire in 10 minutes by default, allow max 5 attempts, and are invalidated on resend; resend respects a 60-second cooldown.
- Verification code values never appear in API responses, logs, email audit previews or analytics; only masked hints are stored if needed.
- Changing any recipient email after verification removes its `AdmissionVerifiedEmail` record and, for the primary recipient, clears `parentEmailVerifiedAt`; that recipient must re-verify before any details email is sent again.
- `applicationEmail` fan-out must exclude unverified recipients; no details or scheduling link is sent to an unverified address.
- Every stage transition writes `AdmissionStageEvent`.
- Credential email stores masked body; encrypted full body uses `enc:v1:` and audited decrypt.
- Email provider logs must redact passwords/tokens; pass `sensitive: true`.
- Payment amounts and clearance decisions are server-derived; client cannot submit `amountPaid`.
- Public tokens never appear in unauthenticated lookup responses.

---

## 11. Testing plan

### Unit tests

- `admissionStages.test.ts` — stage derivation, blockers, next actions, WAITLISTED handling.
- `admissionStates.test.ts` — entrance guard in `transition()` and `enroll()`.
- `entranceResults.test.ts` — per-subject aggregation, `PASSED/SAT/EXEMPT` handling.
- `questionSnapshot.test.ts` — reuse `normalizeQuestion` / `validateImportRows`, not new rules.
- `financeClearance.test.ts` — ACCOUNTANT-only decision and enrollment gate.
- `emailRedaction.test.ts` — passwords/tokens never appear in previews, console logs or responses.
- `idempotency.test.ts` — duplicate enroll/credentials/results do not repeat side effects.

### Integration/contract tests

- Extend `tests/admission-funnel.test.ts` and `tests/fee-scope.test.ts`.
- New `tests/admission-lifecycle.test.ts` covering:
  - Registrar cannot decide fee clearance or waive fees.
  - `ACCOUNTANT` cannot change application details.
   - Application submission sends only a parent-email verification code; no details or scheduling link are sent before verification.
   - Wrong, expired, reused, or over-attempted codes are rejected; resend invalidates the previous code and respects cooldown.
   - Successful verification sends application details once to the verified recipient with a prefilled scheduling link; unverified parent contacts receive nothing.
   - Both staff-direct and public create paths follow the verification-first flow.
   - Entrance token resolution/booking is rejected before verification.
   - The scheduling link resolves the correct applicant without manual code entry and honors school entrance policy.
   - Enroll blocked without entrance pass, docs approval and Finance clearance.
   - `WAITLISTED` cannot skip entrance.
  - Duplicate credential sends are idempotent.
  - Parent can upload only for linked student.
  - Question bank import is school-scoped and internal-token-only.
- Extend `tests/parent-access-code.test.ts`, `tests/email-i18n.test.ts`, `tests/email-providers.test.ts`.

### Security regression tests

- Token-free lookup does not return `accessToken` or entrance URL/token.
- Create responses do not return raw `entranceToken` or `statusToken`.
- Verification code is not returned by send/confirm responses and is redacted in logs and email audit.
- Emailed scheduling code is opaque, hashed at rest, single-purpose and not exposed outside the verified-details email link.
- Public document add rejects client `status` and sets `uploadedBy` from token/auth.
- Virus scan failure fails closed.
- `GET /api/public/entrance/:token` uses the correct param.
- Internal mail forwards `sensitive: true`.

### Frontend tests

- Verification page hides application details and the schedule CTA until code is confirmed.
- Resend timer and invalid-code states render correctly.
- Registrar drawer shows server-derived stage/actions and does not derive `activeStage` client-side.
- Stage rail shows only current/available stages.
- Blocked button reason visible.
- Entrance import preview shows invalid rows first.
- Email audit masks secrets by default.
- Approved stage enroll button respects server blockers.
- Enrolled stage CTA is `Confirm placement`, not a second enrollment.
- Public portal shows correct next step per stage.
- Run `npm.cmd run i18n:check` and `npm.cmd run test:ui-drift` after new UI lands.

---

## 12. Rollout plan

1. **Phase 0 — Security/rule hardening.** Section 7 items, plus public token/upload fixes and idempotency foundation.
2. **Phase 1 — Domain foundation.** Lifecycle/finance schema migrations, pure stage derivation, policy parity, audit events.
3. **Phase 2 — Entrance.** Scheduling, subjects, internal question bank/import, per-subject results, transition guards.
4. **Phase 3 — Approved.** Document requests, credentials/email audit, parent/student access, Finance clearance.
5. **Phase 4 — Enroll hardening.** Remove waiver bypass, enforce gates, persist idempotency, placement-only `Enrolled`.
6. **Phase 5 — UI polish.** Command center, drawer redesign, finance queue, public portal, i18n, a11y.
7. **Phase 6 — Verification.** Unit/integration/contract/security/UI tests, manual smoke, Lighthouse/a11y check.
8. **Phase 7 — Release.** Feature flag per school; migrate existing applications by derived stage; monitor blockers and failed emails.

### Backfill

- Existing `PENDING` → `Submitted`; if `parentEmailVerifiedAt` is null, mark it verified only after manual confirmation or send a verification code before resending details.
- Existing `UNDER_REVIEW` with no entrance → `Review`.
- Existing entrance result set → `Entrance`.
- Existing `APPROVED` / `FEE_PENDING` / `DOCS_PENDING` → `Approved`.
- Existing `ENROLLED` → `Enrolled`; do not retroactively block them if clearance is missing.
- Missing `AdmissionFinanceClearance` rows for enrolled applications are created as `WAIVED` only after documented Finance review; otherwise create `PENDING` and exclude from historical enrolled-gate checks.
- Existing raw token fields require a separate rotation/removal migration; at minimum stop exposing them.

---

## 13. Acceptance criteria

- Application submission sends only parent-email verification codes; after verification, application details and a prefilled scheduling link are sent only to verified recipient addresses, and the applicant schedules entrance without typing any code.
- No raw entrance/status token is returned by create APIs or used before verification.
- Registrar UI uses server-derived stage and next actions.
- A registrar can complete the full happy path using only clear, staged UI without manual status editing.
- Entrance supports school policy mode, multiple subjects, imported/bank/manual questions, and per-subject results.
- `WAITLISTED` cannot skip entrance; entrance cannot be changed after approval/enrollment.
- Credential email is sent at `Approved`, visible in registrar audit, and secrets are masked by default.
- Parent/student can log in and upload documents for the linked application.
- Enrollment is impossible without entrance pass/exempt, approved documents, and Finance clearance/waiver.
- Only `ACCOUNTANT`/`SCHOOL_ADMIN` can approve/waive fees; registrar fee creation and waiver controls are removed.
- No public endpoint leaks raw access or entrance tokens.
- `Enrolled` only confirms placement; enrollment happens once in `Approved` and is idempotent.
- Every new string is localized; every mutation is idempotent; every transition is audited.
- UI matches `src/components/ui/tokens.ts`, has no horizontal scroll on mobile, and passes accessibility focus/label checks.
