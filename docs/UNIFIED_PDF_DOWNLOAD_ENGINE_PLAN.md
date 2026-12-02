# Unified PDF Download Engine Implementation Plan

> **Status:** Implementation in progress; full acceptance criteria are not yet verified.
> **Scope:** Centralize PDF generation and delivery for every in-app PDF download while preserving the appearance of the document shown to the user.

## Goal

Provide one application-level PDF download engine. Every feature that offers a PDF download calls that engine; features no longer create their own download links, invoke `save()` on a PDF library, or independently assemble a PDF that can drift from the on-screen document.

The downloaded file must:

1. Contain only the requested document or document sheet—not the application shell, page title, navigation, modal controls, other cards, or surrounding content.
2. Match the selected document as rendered in the application, including template, layout, colors, typography, images, signatures, and page dimensions.
3. Preserve intentional multi-page and multi-document exports.
4. Report failures to the caller so existing UI can display them; never silently produce a blank, partial, or unrelated PDF.

## Current state

PDF creation and delivery are currently distributed across the SPA and services:

| Area | Existing approach to audit/migrate |
|---|---|
| Report cards | `src/pages/School/ReportCard.tsx` tries a server PDF, then captures template sheets with `html2canvas` and `jsPDF`. |
| Gradesheets | `src/pages/School/GradeSheet.tsx` tries a server PDF, then captures `#grade-sheet` with `html2canvas` and `jsPDF`. |
| Certificates | `src/features/certificates/lib/exportCertificate.ts` captures certificate sheets; print and PDF export have separate flows. |
| Transcripts | `src/features/transcripts/api.ts` fetches server-generated PDF bytes; the page owns its download behavior. |
| Receipts | Finance service supports PDFKit and HTML-to-PDF rendering (`services/finance/src/lib/receiptPdf.ts`, `receiptHtmlToPdf.ts`); audit how the receipt preview and PDF share their layout. |
| Other exports | Timetables, lesson plans, promotion statements, exam papers/admit cards, ledgers, expenses, payroll, and other features contain direct `jsPDF`, `html2canvas`, browser-print, or server-PDF paths. |

This list is an initial inventory, not an exhaustive allowlist. Phase 0 must search the entire repository for PDF creation and delivery paths, including `save()`, `window.print()`, `URL.createObjectURL`, PDF responses, and backend PDF renderers.

### Implementation checkpoint

- The shared facade now handles explicit DOM-page capture, PDF Blob validation/delivery, and bounded fetching/validation of HTTP(S) PDF sources.
- Report cards, gradesheets, certificates, exam papers, answer scripts, transcripts, receipts, and several generated PDF exports have been routed through the facade.
- Answer scripts use the facade's multi-page capture mode with question-block-aware preferred page breaks.
- Full visual parity is still unverified. Schedule, lesson-plan, promotion, fee/expense ledger, and exam-detail document PDFs still originate from feature-authored `jsPDF` layouts; they are centrally delivered but have not yet been unified with their on-screen document surfaces.
- Uploaded exam-paper PDFs remain distinct source documents and are now delivered through the facade after validation.
- Remaining work includes the broader export inventory, per-family pagination/visual checks, direct-download regression guard, and a successful type-check. Do not treat the plan's acceptance criteria as complete until those checks pass.

## Product and implementation decisions

1. **One public download API.** Add a typed facade at `src/lib/pdf-download/`; feature code must not call `jsPDF.save()`, create PDF object URLs, or implement its own anchor download.
2. **The displayed document is the visual source of truth.** For document previews already rendered in the UI, capture the explicit document root from the DOM rather than redrawing its data with PDF primitives.
3. **Capture a document root, never a page container.** Each export provides a direct element reference to the document surface (or its explicit page roots). Do not use a broad page/modal selector or infer the target from nearby buttons.
4. **Preserve server-rendered outputs only when their template matches the displayed document.** Where a server PDF and on-page preview have separate layout implementations, converge them on one canonical document renderer before treating the server PDF as a valid source. The facade may deliver validated PDF bytes from a server when that output is the canonical representation.
5. **Keep printing distinct from downloading.** Existing print actions may keep their print UX, but an in-app “Download PDF” action must use the shared engine. Do not silently change a print-only action into a download.
6. **No blanket replacement of document templates.** Migrate incrementally and preserve each feature's design, paper size, orientation, page count, filenames, and business content.
7. **Do not send documents to third-party conversion services.** Student, financial, and staff data must remain within the app's existing trusted client/service boundary.
8. **A screen layout is not automatically a printable document.** If the page only shows a clipped, virtualized, responsive, or partial view, create/use a canonical document surface for both preview and export before claiming visual parity.

## Proposed architecture

```text
src/lib/pdf-download/
  index.ts                 # single public downloadPdf() facade
  types.ts                 # source, page, filename, and capture option types
  captureElement.ts        # render explicit DOM document root(s)
  downloadBlob.ts          # validated bytes/blob delivery and URL cleanup
  errors.ts                # typed, user-presentable export errors
```

### Public contract

Expose one primary operation, conceptually:

```ts
downloadPdf({
  filename,
  source,
  page,
});
```

- `source` is either an explicit document element/page collection or a PDF `Blob`/byte source produced from the canonical document template.
- `page` carries the document's declared format, orientation, margins, capture viewport/scale, and pagination policy. Reuse existing template metadata where available; do not infer paper size from the app viewport or the responsive preview's current pixel dimensions.
- The engine owns PDF rendering, output validation, file naming, browser download, and object-URL cleanup.
- The caller owns feature-specific data fetching, choosing the exact on-screen document root, and application UI state/messages.
- The facade rejects missing/disconnected roots, empty input, invalid PDF bytes, capture failures, and output with no pages. It must not fall back to a different document or silently download nothing.
- Preserve authentication and API error details when the source is fetched remotely. Do not hide service failures behind a client fallback that may produce a different layout.
- Use an explicit discriminated source type so DOM elements, page collections, and pre-rendered PDF bytes cannot be confused. Keep fetch/authentication in the feature API layer; the download engine receives only the resulting document source and owns final delivery.
- Validate filenames (including `.pdf` extension), non-empty output, PDF MIME/signature for byte sources, and configured size/page limits before download. Never treat an HTML/JSON error response as a successful PDF.
- Make concurrent exports independent: use per-request staging state, unique identifiers, `try/finally` cleanup, and no shared temporary DOM node that can be removed or overwritten by another export.

### DOM capture and document isolation

1. Require an explicit document root, preferably marked with a stable attribute such as `data-pdf-document`. Capture that node or its explicitly supplied page roots only; never capture `body`, the app root, an entire route, or a modal wrapper.
2. Before capture, verify the root is connected, laid out, and corresponds to the requested document. Do not export a `display:none` tab, a loading/empty state, a virtualized table viewport, or a scroll-clipped preview as if it were the full document.
3. Keep the export DOM isolated from unrelated page contents without losing CSS context. Preserve required ancestor classes/CSS variables and document styles, but do not copy unrelated UI into the captured bounds. Do not rely on copying computed styles as a universal fix; pseudo-elements, inherited styles, and responsive selectors need real template coverage.
4. Do not resize or mutate the visible UI to prepare the export. Capture from the document's canonical page layout at its declared rendering viewport; if a responsive preview is scaled on screen, render the same template at canonical page dimensions rather than using the current viewport size.
5. Wait for `document.fonts.ready`, image `decode()`/load completion, and required background assets before capture. Check failed image state (including `complete` with zero natural dimensions), and distinguish required from optional assets. Apply explicit CORS handling; never set `allowTaint` to make a failed asset appear successful.
6. Capture at a documented scale with preserved aspect ratio. Set pixel and page-size limits before allocating large canvases; process explicit pages incrementally and release canvases/temporary nodes in `finally` to reduce memory pressure.
7. Prefer explicit page roots for designed multi-page documents (for example booklet spreads and certificate sets). For continuous documents, define pagination/keep-together rules and test long content, overflow, and page-break boundaries. Never stretch one oversized image across pages in a way that clips, duplicates, or unexpectedly scales content.
8. Keep accessibility and selectable-text tradeoffs explicit. Raster capture is a fidelity-first option, not a guarantee of identical rendering: unsupported CSS, canvas, transforms, filters, and browser differences can alter output. Prototype against representative documents before locking the renderer. If fidelity is insufficient, use a browser-rendered canonical document surface or another renderer proven against that surface; do not silently use a visually different vector redraw.

### Download delivery

The facade owns safe filename normalization, `application/pdf` output, browser download invocation, and delayed object-URL revocation (with cleanup tested in supported browsers). A server response must be checked for a successful status, expected content type, non-zero body, and PDF signature before delivery; enforce a configurable maximum response size. Keep authenticated request construction and tenant authorization in the existing API/service layer, and do not accept arbitrary external URLs as document sources.

API errors, unavailable required fonts/assets, invalid capture targets, unsupported layouts, size-limit violations, and engine failures must propagate to the feature's existing visible error handling. The engine must not catch errors and return a blank or stale PDF as a success-shaped fallback.

## Implementation phases

### Phase 0 — Inventory and baseline

1. Search SPA, shared packages, and services for PDF renderers, direct download code, and print-to-PDF entry points.
2. Record each user-facing PDF action, feature, canonical on-screen root, data source, existing page format/orientation, and current renderer.
3. Classify each path as:
   - rendered DOM document;
   - server-generated PDF with an equivalent on-page template;
   - independently authored PDF layout that must be unified;
   - print-only action (not an in-app download).
4. For every path, record whether the visible item is a complete print-ready document or a partial/virtualized/responsive view; identify fonts/assets, ancestor-dependent CSS, auth/tenant scope, and expected page limits.
5. Capture representative baseline outputs and screenshots for report cards, gradesheets, receipts, transcripts, and certificates. Include multi-page examples, small-screen previews, signatures, logos, custom page sizes, and localized text.
6. Confirm current direct-download behavior and identify existing visual mismatches without changing unrelated output. Choose a deterministic browser/runtime and font fixture for comparisons.

### Phase 1 — Shared engine

1. Add the typed `downloadPdf()` facade and explicit source/page configuration.
2. Build a proof of concept for representative fixed-page, long, and complex documents. Compare the chosen DOM capture backend against the actual on-page root, including responsive templates, transforms, CSS variables, fonts, and CORS assets; settle the renderer based on results rather than assuming html2canvas is pixel-identical.
3. Implement isolated capture at canonical dimensions, asset readiness, pagination, output limits, and reliable download cleanup. Ensure offscreen staging remains measurable/layouted and never uses `display:none`.
4. Add a validated-byte path for canonical server-generated PDFs; keep delivery centralized even when bytes originate from a service. Enforce authentication at the existing API boundary and validate received bytes before save.
5. Add typed errors that allow features to show actionable failure messages and always restore loading state. Ensure a failed server request does not trigger an alternate layout unless parity is proven.
6. Add focused unit tests for disconnected/missing roots, sibling/page-content exclusion, hidden/virtualized roots, CSS-context preservation, asset wait/failure behavior, concurrency/cleanup, page limits, filename normalization, invalid bytes, failures, and object-URL cleanup.

### Phase 2 — Pilot document families

Migrate report cards and gradesheets first because both already have explicit template roots and currently have competing server and browser-rendered outputs.

1. Identify and mark the complete report-card/gradesheet document surface for each selected template. Ensure the root is in the DOM and fully laid out at canonical page dimensions when exported.
2. Preserve configured paper formats, orientation, booklet/spread order, signatures, logos, and existing filenames.
3. Remove direct PDF saving and mismatched server/client fallback behavior from those download handlers. Retain a server path only after its layout passes the same parity check.
4. Add browser-level checks proving the generated PDF contains only the document, not surrounding page UI, and visually matches the rendered template at desktop and narrow viewport widths.
5. Compare output against Phase 0 baselines; resolve clipping, scaling, font, signature, and page-break differences before expanding migration. Do not count implementation as complete while representative templates fail visual parity.

### Phase 3 — Migrate remaining PDFs

Migrate by document family, with a passing visual check for each family:

1. **Certificates:** single and batch downloads; preserve one certificate per page and configured landscape/paper size.
2. **Receipts:** align receipt preview and canonical render; route PDF bytes through the facade. Preserve verification QR, localized labels, signatures, copy variants, and status markings.
3. **Transcripts:** capture the official transcript document shown in the page or make the service render from the same canonical template; preserve approval/status rules and official signatures.
4. **Lesson plans, schedules, promotion statements, ledgers, expenses, and payroll:** migrate all PDF actions found in the repository inventory, preserving intended summaries/tables and multi-page behavior.
5. **Exam papers, admit cards, answer scripts, and other academic PDFs:** migrate each document root and retain any intentionally different source-PDF download as a clearly separate non-generated asset action.
6. Search again for direct PDF generation/delivery outside the engine. Resolve each remaining occurrence or document why it is not an in-app PDF download.

For any feature without an existing complete document surface, first create a canonical document component/template and make the on-screen document preview use it. Do not convert an arbitrary table, drawer, or route screenshot and assume it represents the intended PDF. Keep non-PDF source-file downloads separate and visibly labeled.

### Phase 4 — Consolidate and verify

1. Remove feature-level duplicate download helpers and unused direct PDF saving code only after their callers have migrated.
2. Add a repository guard/test that prevents new in-app PDF download handlers from bypassing the shared facade. Prefer AST-aware checks for client-side direct save/download calls with a documented allowlist for the engine and server-side PDF byte renderers; broad text matching will create false positives.
3. Run focused unit, feature, type-check, and browser tests for all migrated families.
4. Perform visual QA at desktop and narrow viewport widths; exported page geometry must remain independent of viewport width.
5. Verify failures show an actionable message, loading controls recover, and partial/blank files are never presented as successful downloads.
6. Verify concurrent clicks, repeated exports, cancellation/unmount behavior, and cleanup after both success and failure.
7. Update feature docs and this plan's completion status after all acceptance criteria pass.

## Test and visual QA strategy

- **Isolation:** put unique sentinel text and controls around a test document root; assert none appear in the PDF while all expected document sentinels do.
- **Visual parity:** compare the canonical document surface with a rasterized page of the downloaded PDF using the same pinned browser, fonts, locale, and test data. Define a per-template pixel-difference threshold and mask only genuinely nondeterministic fields; require manual review for fonts, colors, positions, cropping, signatures, and backgrounds.
- **Pagination:** verify exact page count and order for multi-page reports, booklets, batch certificates, and long tables. Assert no clipped content, duplicate sheets, or unintended blank pages.
- **Geometry:** assert page size, orientation, margins, and consistent scale for A4, Legal, landscape, and custom certificate formats at multiple viewport widths.
- **Assets:** test delayed fonts/images, `decode()` failures, cross-origin images, CSS background images, transparent logos, and optional versus required branding assets.
- **Layout edges:** test hidden tabs, narrow responsive previews, scroll containers, CSS transforms, long names/text, tables near page boundaries, empty documents, and content at maximum supported page/size limits.
- **Delivery:** verify PDF MIME/content/signature, safe filenames, maximum-size rejection, URL cleanup, concurrent exports, authentication/tenant failures, and user-visible errors. Confirm HTML/JSON error responses are never downloaded with a `.pdf` extension.
- **Regression:** retain representative golden PDF/page images for each template family and compare after changes to CSS, fonts, or renderer behavior.
- **Manual acceptance:** open generated files in common browser PDF viewers and a desktop PDF reader; confirm output appearance and page boundaries match the canonical document surface, not the surrounding responsive app layout.

## Acceptance criteria

- [ ] Every in-app PDF download action routes through the single `downloadPdf()` facade.
- [ ] No feature independently calls a PDF library's `save()` or implements its own PDF file download.
- [ ] Each export captures only the requested document root, without surrounding app content.
- [ ] Exported pages visually match the corresponding on-screen document and selected template.
- [ ] Existing intentional paper sizes, orientations, filenames, batch behavior, and multi-page ordering are preserved.
- [ ] Export geometry is stable across viewport sizes; the canonical page layout is not clipped by responsive or scroll-container dimensions.
- [ ] Required fonts and assets are ready before capture; errors are visible and never produce success-shaped blank files.
- [ ] Concurrent exports and cleanup after success/failure do not interfere with each other.
- [ ] Server-generated PDF sources use the same canonical document layout or are migrated to a matching rendered document.
- [ ] Automated isolation, page-geometry, pagination, delivery, and visual-regression tests pass for each migrated family.
- [ ] A repository guard/test catches newly introduced in-app PDF-download bypasses.
- [ ] PDF content is never sent to an unapproved third-party conversion service.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Cloning a document loses ancestor styles, CSS variables, pseudo-elements, or fonts | Prototype the actual templates first; preserve the necessary style context and reject capture methods that cannot meet parity. |
| Responsive scaling, hidden content, or scroll clipping changes the output | Capture a complete canonical page surface at declared dimensions; explicitly test hidden tabs, narrow viewports, and overflow containers. |
| Raster capture differs across browsers or has soft/unselectable text | Pin the capture runtime/scale for supported exports; document the fidelity/accessibility tradeoff and evaluate an alternate renderer if required. |
| Long documents are clipped, duplicated, or split mid-component | Use explicit page roots or tested pagination/keep-together rules; add worst-case long-content fixtures. |
| Remote logos/signatures fail CORS, decode, or load too late | Await asset decoding, use approved asset origins, distinguish required/optional assets, and fail clearly for required missing assets. |
| Server-generated PDFs or fallback paths diverge from the UI | Use one canonical template and remove unverified fallback paths; compare every retained server output against the on-screen document. |
| Concurrent exports overwrite shared staging state or leak nodes/canvases | Use request-scoped staging identifiers, `try/finally` cleanup, and concurrency/failure tests. |
| Error JSON, oversized bytes, or malformed responses download as PDFs | Validate status, MIME, PDF signature, size, and non-empty output before invoking browser download. |
| Sensitive documents leak to a third-party renderer | Keep rendering inside approved app/browser/services and prohibit external conversion APIs. |
| A feature bypasses the central engine later | Add an AST-aware repository guard for client-side download calls and a documented server-renderer allowlist. |
| Large documents exhaust browser memory | Measure representative worst cases, capture page-by-page, release canvases, and enforce documented size/page limits without changing page geometry. |
