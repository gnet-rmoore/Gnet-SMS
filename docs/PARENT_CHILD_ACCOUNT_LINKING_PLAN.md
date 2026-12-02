# Parent–Student Account Linking Implementation Plan

> **Status:** Implemented — post-review hardening
> **Scope:** Give school administrators and registrars a safe way to link existing parent accounts to one or more student accounts, inspect those links, and correct mistakes by unlinking the wrong relationship.

## 1. Goal

Add a staff-only workflow to maintain parent-to-student associations. It must support:

- Linking one existing parent account to one or multiple students.
- Linking more than one parent account to a student when the school has multiple guardians.
- Viewing a parent’s currently linked children and the parents linked to a student.
- Removing an incorrect parent–student association, then linking the correct account.
- Preventing cross-school access, duplicate relationships, accidental account creation, and silent partial updates.

The workflow manages account relationships only. It does not create parent accounts, change student or parent records, alter login credentials, or infer a relationship from names, phone numbers, or guardian text fields.

## 2. Current implementation findings

- Identity owns the `User` and `ParentStudent` models in `services/identity/prisma/schema.prisma`.
- `ParentStudent` is an explicit many-to-many relationship with a database uniqueness constraint on `(parentId, studentId)`. No schema migration appears necessary for the initial feature.
- `User` records carry `role` and `schoolId`. Parent accounts may also be associated with a school through linked children; some cross-school parent flows are intentionally supported.
- Identity already exposes an internal-only `POST /api/internal/parent-links` operation. It calls `userService.createParentLink(parentId, studentId)`. This is used by existing identity/lifecycle flows and is not an appropriate staff-facing API as-is: the operation does not accept a school scope or validate parent/student school membership itself.
- `userService.createParentLink` is idempotent for a single pair and calls `parentAccessService.ensureForStudent` after linking. That operation loops over every parent linked to the student and can create missing/expired parent access-code records. It does not itself send those codes, but it is a credential-related side effect and must not be copied blindly into a staff batch operation.
- Parent access administration is implemented at `src/features/parent-access/Page.tsx`, backed by `parentAccessService.listParentDirectory` and `/api/schools/:schoolId/parent-access`. The current page focuses on parent access and does not provide relationship management.
- Parent directory records include parents assigned to the school or already linked to a student in that school. The service currently returns parent metadata, not a child relationship list, and does not filter inactive parents; the new linking workflow must distinguish visible existing relationships from eligible link candidates.
- School-scoped student listing already exists through `GET /api/schools/:schoolId/students` and `userService.getStudents`.
- `REGISTRAR` already has `action.parent_access.manage` and the `nav.parent-access` capability in the identity capability defaults. Existing parent-access routes also include other roles. The new relationship-management permission should be no broader than the requested School Admin and Registrar roles.
- Parent links are also created automatically when student records are created with guardian email and during student bulk import; admission approval links the parent account to the enrolled student through the internal Identity API. The staff workflow must preserve these existing paths and remain a correction/maintenance surface, not replace account creation or import behavior.
- `GET /api/parents/:parentId/children` backs `src/context/ParentChildContext.tsx`. The context fetches the child list on mount and stores only the selected child ID in school-scoped local storage. The endpoint currently returns all explicit links, while its route/resource-loader and controller role checks do not fully align for cross-school parents or Registrar access. Do not assume this route is a safe school-scoped candidate API; test or separately address these existing constraints.
- Parent-facing services rely on explicit `ParentStudent` links for child access and notifications. Current consumers include academic grades/exams, campus/classroom checks, finance, attendance, and admission/notification flows. A mistaken link can expose student information and may affect future parent notification recipients. Removing a link cannot retract notifications or documents already delivered.
- The classroom route named `backfill-parent-links` updates classroom hierarchy (`parentClassroomId`), not `ParentStudent` account relationships; do not treat it as an existing family-link management API.
- The shared SPA API wrapper supports JSON bodies on `POST`/`PATCH`, but its `DELETE` helper accepts only request options and has no body parameter. A batch unlink API should therefore use a `POST .../unlink` action or a bodyless per-pair `DELETE` path; do not design a `DELETE` endpoint that silently depends on a body the current client cannot send.
- Identity school deletion explicitly removes associated `ParentStudent` rows inside its existing transaction. Keep that cleanup intact and ensure any new relationship audit/outbox design does not block or leave partial school deletion.
- `logSystemEvent` writes to the Identity audit log but catches and suppresses persistence errors. A call to this helper alone does not guarantee that each relationship mutation has a durable audit record; the implementation must resolve this explicitly.
- No dedicated student school-transfer operation was identified in this review. Since `ParentStudent` itself has no `schoolId`, the feature must verify transfer/re-enrollment semantics before rollout rather than assuming links are automatically school-scoped or cleaned up when a student changes schools.

## 3. Product and safety decisions

1. **Existing accounts only.** Staff select a parent account already associated with the school. Account creation, account merging, and changing a parent’s email remain separate workflows.
2. **School Admin and Registrar only.** Enforce both the role allowlist and the school-scoped capability on the new endpoints. Do not rely on hiding UI controls for authorization.
3. **Use explicit associations only in this staff workflow.** Staff must choose an existing account; do not infer links from `parentName`, `parentPhone`, matching email, or similar student fields. Preserve separate enrollment/import flows that explicitly collect guardian email and intentionally create parent accounts/links.
4. **Support multiple guardians and siblings.** Do not impose a one-parent-per-child or one-child-per-parent rule; preserve the existing many-to-many model.
5. **Correction is an explicit unlink plus link.** Show the existing relationship and require a confirmation before removal. Log the removal and subsequent addition separately. Do not silently replace another guardian or bundle two changes into an opaque operation.
6. **No credential side effects in the UI contract.** Linking does not display, regenerate, reset, or send a parent password/access code. The default should be no access-code provisioning as part of staff linking. If an access-code record is an established invariant, provision only for the newly linked parent after commit, never call the all-parents `ensureForStudent` blindly, never return the secret, and report provisioning failure separately from the already-committed relationship.
7. **No unsafe global parent search.** Candidate parents must be verifiably associated with the current school: normally `schoolId` matches, or the account already has an explicit link to a student in that school. A `PARENT` with no school assignment and no existing school link cannot be safely attributed to the school through an arbitrary email lookup; do not expose such accounts until an approved, verified school-association path exists.
8. **Batch operations are atomic.** Validate all requested IDs before writing. If a batch contains an invalid/cross-school account, reject the batch without partial changes. Already-existing links are reported as unchanged/idempotent rather than duplicated.
9. **Inactive accounts remain findable for correction, not creation.** Candidate search must be able to surface inactive parents and students that already have a school-scoped relationship so staff can inspect/remove stale links. Inactive records are never eligible for new links, and the UI must clearly mark them.
10. **Selection must stay visible and bounded.** Staff can select students across multiple searches, so the UI must show removable selected-student chips, provide a clear-all action, cap selection at the server batch limit, and mark already-linked students instead of allowing a no-op confirmation.

## 4. Proposed user experience

### Entry point

Extend the existing Parent Access page with a **Family links** section or a tab in the parent directory. Keep access-code and phone-login controls separate from relationship management. Render link controls only when the current user has the new linking capability **and** is a School Admin or Registrar; do not let the generic capability OR-role helper (which bypasses for `SUPER_ADMIN` and any custom grant) widen this gate. Prefer one parent picker: either move Family Links to a tab or preselect/sync the parent selected in the parent directory so staff do not search twice.

### Link flow

1. Search/select a parent from the school-scoped parent directory. Search by parent name or email; display enough identifying information to disambiguate accounts. Provide pagination/total counts, and include inactive parents that already have a current-school relationship with a clear inactive marker.
2. Display the selected parent’s current linked children, including student name, stable student identifier where available, and inactive status. Existing inactive links remain visible and removable, but inactive accounts are not eligible for new links. Ignore stale child-list responses when the selected parent changes.
3. Search/select one or more students from the current school. Show student name, student ID number, grade/class label if available, and active status. Provide pagination/total counts, mark already-linked students, and include inactive students already linked to the selected parent for inspection/removal, but never as new-link candidates.
4. Review the parent and selected children together, then confirm **Link**. Explain that linking establishes the relationship that the parent portal uses and may make the parent eligible for future student-scoped notifications; do not imply that credentials are created or sent.
5. Show which pairs were newly linked and which were already linked. Refresh the parent’s child list and the relevant student relationship display.
6. Display actionable errors without clearing the current selection on failure, keep the confirmation dialog open, and preserve any unlink reason. Show feedback in a place visible from the current scroll position.
7. Keep selected students visible as removable chips with a clear-all action and enforce the server batch limit in the UI.
8. If no eligible parent is found, explain that parent accounts are created through enrollment/import or need school association support; do not leave a dead end.

### Correct an incorrect link

1. In the parent’s linked-child list, offer **Unlink** for each child.
2. Show a confirmation dialog identifying both accounts and explaining that this removes that parent’s future access to that child through the explicit relationship and stops future relationship-based notifications where consumers check the link.
3. On confirmation, remove only that exact pair. Keep other parent links and the student account untouched.
4. Let the staff member create the corrected link as a separate step, with the same review and confirmation flow.
5. Report errors and reload authoritative relationship state after the operation.

For discoverability and operational support, consider exposing a read-only “Linked parents” section in the student detail view. Keep the parent directory as the single initial management surface unless implementation evidence shows a second editor is necessary.

## 5. API and service design

Implement staff operations in the Identity service, which owns `ParentStudent`. Do not add a direct database write from the SPA or put relationship writes in Academic/Lifecycle services.

### Candidate endpoints

Use the project’s existing route and response conventions. Prefer placing the new staff routes alongside parent access routes, but keep their role/capability policy separate from the broader existing parent-login administration routes. Proposed shapes:

```text
GET    /api/schools/:schoolId/parent-student-links/parents?q=&page=&pageSize=
GET    /api/schools/:schoolId/parent-student-links/students?q=&page=&pageSize=
GET    /api/schools/:schoolId/parents/:parentId/children
POST   /api/schools/:schoolId/parent-student-links
POST   /api/schools/:schoolId/parent-student-links/unlink
```

Example request bodies:

```json
{
  "parentId": "parent-user-id",
  "studentIds": ["student-user-id-1", "student-user-id-2"]
}
```

```json
{
  "parentId": "parent-user-id",
  "studentIds": ["student-user-id-1"],
  "reason": "Linked to the wrong guardian account"
}
```

The exact paths may be adjusted to match the existing `parentAccessRoutes.ts` organization. Use `POST .../unlink` for the batch body shown above because the shared SPA `api.delete()` helper cannot send a JSON body. Alternatively use a bodyless path for one pair at a time. Keep the public staff API distinct from `POST /api/internal/parent-links`; do not expose that internal endpoint or weaken its authentication.

### Authorization and tenant checks

- Authenticate the request.
- Require the School Admin or Registrar role and a dedicated `action.parent_student_link.manage` capability (recommended), with defaults granted only to those roles. If a separate capability is inconsistent with current capability governance, use the existing capability but retain the strict role restriction and document the coupling. Keep the new role constant separate from `ADMIN_ROLES` so existing parent-access routes do not accidentally change.
- Require tenant context and verify the path `schoolId` equals the authenticated actor’s school ID on every operation.
- For **new links**, resolve the parent as an active `PARENT` with a verified school association and each student as an active `STUDENT` whose `schoolId` equals the requested school.
- For **reading/removal of existing links**, permit inactive parent/student accounts so staff can correct stale relationships. Require the exact existing pair and prove the student belongs to the requested school; for a parent with `schoolId = null` or another school, the existing relationship to a current-school student is the school association. Do not allow this exception to create a new link.
- Handle a repeated unlink of an already-removed pair explicitly. If a parent has no school assignment and no remaining current-school links, do not reveal or mutate global parent data merely to return an idempotent no-op; return a non-disclosing not-found/forbidden result.
- Never trust a client-supplied school ID as proof of membership. Derive and validate membership server-side.
- Return only necessary parent/student summary fields. Do not expose password, access-code, reset, MFA, or unrelated sensitive account fields.
- Identity does not own classroom/academic joins. Use student labels already provided by supported APIs; omit class-group labels if obtaining them would require a cross-service database join.

### Link operation

- Validate IDs as non-empty, unique, bounded arrays; enforce a conservative maximum batch size.
- In a transaction, fetch and validate the parent and all student records against role, active state, and school-association policy; check existing link pairs; create missing pairs idempotently.
- Use the existing compound unique key to protect against concurrent duplicate requests. Treat duplicate races as idempotent success after confirming the relation exists; surface other database failures.
- Return separate `linked` and `alreadyLinked` pair lists. Do not return secrets.
- Do not call `ensureForStudent` as a default side effect: it operates on all linked parents and may create access-code records for parents other than the one just selected. If product owners confirm code provisioning is required, use a targeted idempotent operation after commit and define a response that makes clear the relationship succeeded even if provisioning failed. Never return credentials from link APIs.

### Unlink operation

- Validate the parent and all requested student IDs using the removal-specific school checks above; allow inactive accounts, but remove only exact existing pairs whose student belongs to this school.
- In a transaction, delete only the specified `(parentId, studentId)` relationships. Do not delete either `User`.
- Return `unlinked` and `notLinked` pairs explicitly; repeated delete requests should not damage unrelated relationships.
- Do not invalidate credentials shared across the parent’s other children or schools.
- Consider rejecting a removal that would leave a student with no linked parents only if another established business rule requires a guardian. The current schema does not enforce such a rule, so the MVP should allow it and clearly show the impact.

### Errors and concurrency

Use repository-standard typed HTTP errors and consistent JSON error envelopes for invalid IDs, unauthorized roles, cross-school records, missing records, oversized batches, and database failures. The UI must not display success for a partially completed or rejected batch. Add transaction-level tests for duplicate and concurrent requests where feasible.

## 6. Audit and privacy

Write a durable security/audit event for every successful link and unlink pair. Include:

- Actor user ID and role.
- School ID.
- Parent ID and student ID for each changed pair.
- Action (`parent_student_link_created` / `parent_student_link_removed`).
- Outcome and a timestamp.
- Optional short staff-provided reason for a correction, with length limits.

Do not log passwords, access codes, tokens, full student records, or unnecessary guardian contact data. Treat the optional reason as untrusted user input: cap its length, trim it, and instruct staff not to include contact details or unrelated sensitive information. `logSystemEvent` currently suppresses persistence errors; either refactor/add a strict audit writer or persist the audit event in the same transaction/outbox as the link mutation. Define failure semantics so the API cannot return success for an unaudited mutation, and avoid returning a misleading error after a committed mutation without a way to discover the committed result. Record failures only according to existing audit conventions; avoid noisy logging of ordinary search requests.

Review the privacy implications with existing Parent Portal authorization tests. Removing a relationship must cause the next server-side explicit-link check to deny access; local storage or a stale `ParentChildContext` list must never authorize data access. Refresh the parent child list on the next mount/focus or other existing refresh boundary, and ensure invalid selected-child IDs are discarded. Previously delivered notifications/documents cannot be revoked and must not be presented as if unlinking erased history.

## 7. Frontend implementation

- Add a small API module or typed functions for listing candidates, fetching current relationships, linking, and unlinking.
- Extend `src/features/parent-access/Page.tsx` (or extract a focused `FamilyLinks` component if needed) without coupling link management to password/access-code state. Keep inactive linked rows visible with an unlink-only action; do not offer them as new link candidates.
- Reuse existing search, paging, drawer, confirmation, toast/error, and capability patterns. Use the shared pagination component and destructive button variant rather than hand-rolled alternatives.
- Debounce search and cancel or disregard stale responses so old results cannot replace a newer query. The same stale-response protection is required for the selected parent’s child list.
- Handle loading, empty, no-match, forbidden, validation, and server-error states explicitly. On mutation failure, keep the dialog open and preserve user input.
- Disable duplicate submissions while requests are in flight; prevent accidental double-click links and removals.
- Show selected students as removable chips, provide clear-all, enforce the batch maximum, and mark already-linked pairs.
- Add English translation keys and update all supported locale catalogs using the repository’s established fallback/translation workflow. If adding a capability, update both the Identity capability catalog and its SPA counterpart, plus capability/default-role tests; preserve any per-school capability override behavior.
- Check narrow viewports and keyboard accessibility: labels, focus trap/restore, safe default focus for destructive actions, visible confirmation target, and status announcements. Destructive confirmations must name both accounts with enough identifiers to disambiguate duplicate names and use danger styling.

## 8. Data and migration strategy

- The existing `ParentStudent` table and unique constraint support the requested MVP; avoid schema changes unless implementation uncovers a concrete need.
- Do not backfill links from free-text guardian fields. Such inferred links could grant access to the wrong family member.
- Inventory existing parent accounts with `schoolId = null` and no linked children. Confirm whether these are legitimate unassociated accounts before deciding how staff can safely associate them. Do not solve this by allowing arbitrary global parent search.
- Keep existing internal `/api/internal/parent-links` callers working. If shared service logic is refactored, preserve the internal contract and add explicit school validation to the new staff-facing path rather than silently changing lifecycle behavior.
- Preserve and regression-test automatic links created by `userService.createStudent`, student bulk import (`parentEmail` / `parent2Email`), and lifecycle admission approval. Keep the separate parent-code delivery/regeneration behavior of those flows unchanged unless explicitly scoped for a follow-up.
- **Transfer/re-enrollment policy decision:** `ParentStudent` links persist across student transfers and re-enrollment. The join is identity-wide, cross-school parent associations are intentionally supported, and automatic deletion during transfer could revoke a valid guardian relationship. Staff visibility is school-scoped by the student’s current `schoolId`: the previous school no longer sees the pair once the student leaves, while the new school can see/remove it because the parent is associated through that current-school child. The new-school staff workflow must not create a new link unless the parent is active and otherwise eligible, but may remove the existing pair. This policy must be covered by regression tests; do not silently delete links or add automatic transfer cleanup without a separately reviewed policy.
- Keep separate the classroom `backfill-parent-links` route, which repairs classroom hierarchy and does not manage parent accounts.

## 9. Testing plan

### Domain/service tests

- One parent linked to multiple students; multiple parents linked to one student.
- Idempotent repeated link and database unique-key race.
- Atomic batch rejection when one ID is missing, inactive (per policy), wrong-role, or belongs to another school.
- Parent account accepted when associated with the school by the approved membership rules; unrelated/global parent rejected.
- Existing inactive parent/student links can be listed and removed, but cannot be newly created.
- Unlink removes only selected pair and is idempotent for missing links.
- Unlink preserves other parents/children and user accounts.
- Access-code behavior does not expose secrets or unexpectedly regenerate/send credentials.

### Route/security tests

- School Admin and Registrar with the capability can manage links only in their own school.
- Other roles, missing capability, mismatched tenant, and unauthenticated callers are rejected.
- Capability defaults and overrides are consistent between Identity and SPA definitions; unrelated users of the broader parent-access capability retain their current behavior.
- Client-supplied IDs cannot link users across schools or link non-parent/non-student roles.
- Internal route remains protected by `authenticateInternal` and is not callable as a public staff substitute.
- Audit event is written for each successful changed pair and includes the actor/tenant/target IDs, without secrets.
- Existing `/api/parents/:parentId/children` authorization/resource-loader behavior is explicitly tested or separately corrected; new school-scoped staff APIs do not depend on its current role/school assumptions.

### Frontend tests

- Candidate search and selected-parent child list render correctly.
- Batch link confirmation shows exact parent and children; duplicates are presented as already linked.
- Unlink confirmation names the exact pair and refreshes state after success.
- API failures retain selections and show actionable errors; no success toast is shown.
- Controls are absent for unauthorized roles/capabilities.
- Search race, empty results, pagination, and mobile layouts are covered.
- Parent portal child-selection state is refreshed or invalidated safely after relationship changes; stale local selection never restores access.

### Integration regression

- Run existing parent-child access suites, including `tests/parent-multi-student.test.ts`, `tests/parent-grades-auth.test.ts`, `tests/parent-my-campus-auth.test.ts`, and relevant parent/student authorization tests.
- Verify that a parent loses access to a student after unlinking and retains access to all still-linked siblings.
- Verify fees, grades, attendance, campus, notifications, and other consumer services continue to honor explicit `ParentStudent` links.
- Verify new manual links have the expected parent-visible effect in the parent portal and relationship-based notification paths; verify already-sent notifications are not represented as retractable.
- Verify student creation, import, and admission approval still create their existing parent relationships and do not trigger duplicate links.
- Verify multi-school parent associations and school-transfer/re-enrollment behavior against the policy established in phase 0.
- Verify school deletion still removes its identity-owned parent links atomically and does not leave relationship audit/outbox rows that violate the existing deletion contract.

## 10. Delivery phases

1. **Confirm account and transfer rules:** review parent records, especially null-school accounts; inspect student re-enrollment/transfer behavior, parent-child response scoping, and the existing parent access-code side effect.
2. **Identity API and authorization:** add capability definitions in Identity and SPA, validation schemas, school-scoped candidate and relationship queries, transactional batch link/unlink methods, and durable audit events.
3. **Parent Access UI:** add the Family Links view and correction flow for School Admin and Registrar.
4. **Integration and localization:** preserve admission/import/internal link paths, verify parent portal selection and downstream notification/data consumers, and add translations and accessible mobile behavior.
5. **Verification:** run focused service, route, UI, capability, audit, transfer, and parent access-regression tests; run identity type-check/build.
6. **Rollout:** enable for the intended roles, monitor audit/error events, and document staff workflow. No link backfill is required for launch; any transfer cleanup must follow its separately reviewed policy.

## 11. Acceptance criteria

- [ ] School Admin and Registrar can find an eligible parent account and link one or multiple current-school students.
- [ ] Staff can inspect current links and remove a mistaken relationship without deleting either account.
- [ ] Parent-to-many-student and student-to-many-parent relationships remain supported.
- [ ] Every write is authenticated, capability-gated, tenant-scoped, role-validated, and audited.
- [ ] Cross-school, wrong-role, inactive, and unassociated global records cannot be newly linked; inactive existing links can still be corrected/removed by authorized staff.
- [ ] Batch operations are bounded, idempotent, and atomic; duplicate clicks do not create duplicate relationships.
- [ ] A link/unlink result is visible and authoritative; failures are explicit and do not masquerade as success.
- [ ] Removing a link revokes that parent's future access to only the removed child, while valid sibling links continue to work; previously delivered notices/documents are not claimed to be revoked.
- [ ] No credential or access-code secret is exposed or unexpectedly regenerated/sent.
- [ ] Existing internal, student-creation, bulk-import, admission, and parent portal link behavior continues to work.
- [ ] School-transfer/re-enrollment policy for parent links is documented and tested; the new UI does not misrepresent the join as school-scoped.
- [ ] Audit persistence failure semantics are explicit and cannot silently turn a successful unaudited mutation into an accepted result.
- [ ] Focused automated tests, type-check/build, and responsive/accessibility checks pass.

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Linking the wrong parent grants access to sensitive student information | Explicit account selection, strong identifying labels, review/confirmation, strict school validation, and audit records. |
| Parent accounts may have a null `schoolId` and no existing links | Do not use global search by email; establish a verified school-association workflow before admitting such accounts. |
| Client-supplied IDs bypass school boundaries | Re-fetch and validate every parent/student on the server for every write, under the authenticated tenant. |
| A mistaken unlink removes access needed elsewhere | Delete only the selected pair; preserve other links and credentials; show exactly which relationship will be removed. |
| Bulk linking partially succeeds | Validate all records first and commit as one transaction; return per-pair `linked`/`alreadyLinked` results. |
| Access-code provisioning leaks credentials or creates surprising side effects | Keep relationship responses secret-free and explicitly test any retained post-link provisioning behavior. |
| Stale frontend data leaves parent portal access appearing active | Refresh authoritative relationship state and ensure downstream authorization checks use live explicit links. |
| New feature accidentally inherits broader parent-access roles | Enforce the requested School Admin/Registrar allowlist on the new endpoints in addition to the capability check. |

## 13. Post-implementation UI/UX review decisions

The first implementation passed the core security/service requirements but exposed the following hardening items. These are part of the current delivery, not optional follow-ups:

- [x] Include inactive parents/students in search when they already have a current-school relationship, while keeping them ineligible for new links.
- [x] Add stale-response protection to the selected parent’s child list, not only the search endpoints.
- [x] Add real pagination/total counts for parent and student candidates instead of silently limiting results to the first page.
- [x] Tighten the SPA render gate so only the strict role allowlist can see Family Links; `SUPER_ADMIN` and custom capability grants must not see a UI that the API rejects.
- [x] Show selected students as removable chips, provide clear-all, and enforce the 50-student maximum client-side.
- [x] Mark already-linked students and prevent no-op selections.
- [x] Make unlink confirmation identify the exact student with name plus ID/email, use destructive styling, and default focus to Cancel for destructive actions.
- [x] Keep the confirmation dialog open on mutation failure, preserve the reason field, and ensure feedback is visible from the current scroll position.
- [x] Use a focus-trapped confirmation dialog with `aria-describedby` and focus restoration to the trigger.
- [x] Reduce parent-picker duplication by syncing the parent selected in the Parent Access directory or moving Family Links to a tab.
- [x] Add guidance when no eligible parent is found (account creation/import or association support).
- [x] Clear stale search results after failed searches and add `aria-expanded`/`aria-controls` to student-parent disclosure controls.
- [x] Clarify “Linked children” as “Linked children in this school” and “linked parents” as current-school relationships.
- [x] Document and test the transfer/re-enrollment policy above.
