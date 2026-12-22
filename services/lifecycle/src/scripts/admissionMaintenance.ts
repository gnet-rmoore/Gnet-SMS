/**
 * Admission maintenance CLI - safe, idempotent operations for CI/CD.
 *
 * Runs inside the lifecycle container after deployment:
 *   node dist/scripts/admissionMaintenance.cjs <command> [flags]
 *
 * Commands
 *   postdeploy                     backfill review columns + reconcile pending fees
 *   backfill-review [--apply]      copy legacy notes review state into columns
 *   reconcile-fees                 repair FEE_PENDING applications whose fee is PAID
 *   dedupe-application-numbers [--apply] [--add-unique-index]
 *   backfill-student-login [--apply] [--limit N]
 *   report-duplicate-students [--apply] [--limit N] relink returning enrollments to the real student
 *   reconcile-enrolling [--minutes N] [--apply] revert stale ENROLLING claims
 *   check-schema                   verify the enrollment-saga columns exist
 *   report-classrooms              read-only classroom/membership mismatch report
 *   retention [--years N] [--apply] anonymize old terminal applications + delete documents
 *   verify-storage [--apply]       report/fix S3 public access + lifecycle rules
 *   help
 *
 * Destructive commands require --apply. Everything is idempotent and logs counts.
 */
import {
  DeleteObjectCommand,
  GetBucketLifecycleConfigurationCommand,
  GetBucketPolicyStatusCommand,
  GetPublicAccessBlockCommand,
  PutBucketLifecycleConfigurationCommand,
  PutPublicAccessBlockCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import prisma from "../lib/prisma";
import { admissionService } from "../services/admissionService";
import { getIdentityUser, getStudentParentIds, linkParentStudent } from "../lib/identityClient";
import { storageKeyFromFileUrl } from "../lib/storage";
import {
  claimStudentSeat,
  listSchoolClassrooms,
  listClassroomMembers,
  removeStudentSeat,
} from "../lib/classroomClient";
import { parseApplicationNotes } from "../domain/admissionPolicy";
import { recordAdmissionEvent } from "../lib/admissionAudit";
import { releaseEnrollmentSeat } from "../lib/enrollmentSeat";

const args = process.argv.slice(2);
const command = (args[0] || "help").toLowerCase();
const hasFlag = (flag: string) => args.includes(flag);
const flagValue = (flag: string): string | undefined => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

const APPLY = hasFlag("--apply");
const LIMIT = Math.max(1, Math.min(5000, Number(flagValue("--limit")) || 500));

function log(message: string) {
  console.log(`[admission-maintenance] ${message}`);
}

function warn(message: string) {
  console.warn(`[admission-maintenance] WARN ${message}`);
}

function s3Client(): S3Client | null {
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) return null;
  return new S3Client({
    region: process.env.S3_REGION || "us-east-1",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
    credentials: { accessKeyId, secretAccessKey },
  });
}

const BUCKET = process.env.S3_BUCKET || "sms-admissions";

async function deleteStoredObject(storageKey: string): Promise<boolean> {
  const s3 = s3Client();
  if (!s3) {
    warn(`S3 is not configured; leaving object ${storageKey} in place`);
    return false;
  }
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: storageKey }));
  return true;
}

function parseIntOrNull(value: unknown, min: number, max: number): number | null {
  const n = Number(regexDigits(value));
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function regexDigits(value: unknown): string {
  return String(value ?? "").replace(/[^0-9]/g, "");
}

function safeJson(value: string | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Backfill review state from legacy notes JSON (columns are authoritative now)
// ---------------------------------------------------------------------------
async function backfillReview(apply = APPLY && command !== "postdeploy") {
  let scanned = 0;
  let updated = 0;
  let cursor: string | undefined;
  for (let page = 0; page < 50; page += 1) {
    const rows = await prisma.admissionApplication.findMany({
      where: { notes: { not: null } },
      select: {
        id: true,
        notes: true,
        testScore: true,
        interviewRating: true,
        reviewCompleted: true,
        pendingPhotoUrl: true,
      },
      orderBy: { id: "asc" },
      take: 200,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (!rows.length) break;
    cursor = rows[rows.length - 1].id;
    for (const row of rows) {
      scanned += 1;
      const notes = safeJson(row.notes);
      if (!notes) continue;
      const patch: Record<string, unknown> = {};
      if (row.testScore === null) {
        const score = parseIntOrNull(notes.testScore, 0, 1000);
        if (score !== null) patch.testScore = score;
      }
      if (row.interviewRating === null) {
        const rating = parseIntOrNull(notes.interviewRating, 0, 10);
        if (rating !== null) patch.interviewRating = rating;
      }
      if (row.reviewCompleted === false && notes.reviewCompleted === true) {
        patch.reviewCompleted = true;
      }
      if (!row.pendingPhotoUrl && typeof notes.pendingPhotoUrl === "string") {
        const photo = notes.pendingPhotoUrl;
        if (/^(data:image\/(png|jpe?g|webp|gif);|https?:\/\/)/i.test(photo) && photo.length <= 500_000) {
          patch.pendingPhotoUrl = photo;
        }
      }
      if (!Object.keys(patch).length) continue;
      if (!apply) {
        log(`would backfill ${row.id}: ${Object.keys(patch).join(", ")}`);
        continue;
      }
      await prisma.admissionApplication.update({ where: { id: row.id }, data: patch });
      updated += 1;
    }
  }
  log(
    `backfill-review: scanned=${scanned} updated=${updated}${apply ? "" : " (dry run, pass --apply)"}`
  );
  return { scanned, updated };
}

// ---------------------------------------------------------------------------
// Fee reconciliation (lost Finance webhooks)
// ---------------------------------------------------------------------------
async function reconcileFees() {
  const result = await admissionService.reconcilePendingFees();
  log(
    `reconcile-fees: checked=${result.checked} advanced=${result.advanced} skipped=${result.skipped} failed=${result.failed}`
  );
  return result;
}

// ---------------------------------------------------------------------------
// Application number duplicates
// ---------------------------------------------------------------------------
async function applicationNumberDuplicateCount(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(`
    WITH ranked AS (
      SELECT id,
             ROW_NUMBER() OVER (
               PARTITION BY "schoolId", "applicationNumber"
               ORDER BY "appliedAt" ASC, id ASC
             ) AS rn
      FROM "lifecycle"."AdmissionApplication"
      WHERE "applicationNumber" IS NOT NULL
    )
    SELECT count(*)::bigint AS count FROM ranked WHERE rn > 1
  `);
  return Number(rows[0]?.count || 0);
}

async function dedupeApplicationNumbers(apply: boolean, addUniqueIndex: boolean) {
  let duplicates = await applicationNumberDuplicateCount();
  log(`dedupe-application-numbers: duplicates=${duplicates}`);
  if (!apply) {
    log("dry run: pass --apply to regenerate duplicate numbers");
    return { duplicates, regenerated: 0 };
  }
  let regenerated = 0;
  for (let pass = 0; pass < 5 && duplicates > 0; pass += 1) {
    const changed = await prisma.$executeRawUnsafe(`
      WITH ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (
                 PARTITION BY "schoolId", "applicationNumber"
                 ORDER BY "appliedAt" ASC, id ASC
               ) AS rn
        FROM "lifecycle"."AdmissionApplication"
        WHERE "applicationNumber" IS NOT NULL
      )
      UPDATE "lifecycle"."AdmissionApplication" a
      SET "applicationNumber" = left(a."applicationNumber", 20) || '-' || upper(substr(md5(random()::text), 1, 6))
      FROM ranked r
      WHERE a.id = r.id AND r.rn > 1
    `);
    regenerated += Number(changed || 0);
    duplicates = await applicationNumberDuplicateCount();
    log(`pass ${pass + 1}: regenerated=${changed} remaining=${duplicates}`);
  }
  if (addUniqueIndex && duplicates === 0) {
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "AdmissionApplication_schoolId_applicationNumber_key"
      ON "lifecycle"."AdmissionApplication"("schoolId", "applicationNumber")
    `);
    log("unique index ensured (remember to mirror it in schema.prisma)");
  }
  return { duplicates, regenerated };
}

// ---------------------------------------------------------------------------
// Durable student login email
// ---------------------------------------------------------------------------
async function backfillStudentLogin(apply: boolean) {
  const rows = await prisma.admissionApplication.findMany({
    where: { status: "ENROLLED", studentUserId: { not: null }, studentLoginEmail: null },
    select: { id: true, studentUserId: true },
    take: LIMIT,
    orderBy: { enrolledAt: "desc" },
  });
  let updated = 0;
  for (const row of rows) {
    const user = await getIdentityUser(String(row.studentUserId));
    if (!user?.email) continue;
    if (!apply) {
      log(`would set login email for ${row.id}`);
      continue;
    }
    await prisma.admissionApplication.update({
      where: { id: row.id },
      data: { studentLoginEmail: user.email },
    });
    updated += 1;
  }
  log(`backfill-student-login: candidates=${rows.length} updated=${updated}${apply ? "" : " (dry run)"}`);
  return { candidates: rows.length, updated };
}

// ---------------------------------------------------------------------------
// Duplicate returning-student accounts (A-06)
// ---------------------------------------------------------------------------
/**
 * Applications enrolled before the returning-student fix may point at a
 * placeholder `student_<appId>@placeholder.local` account while the real
 * returning student is recorded in notes.existingStudentUserId.
 *
 * Dry run by default. `--apply` relinks the application (and parent links and
 * the classroom seat) to the real student; it never deletes or deactivates the
 * placeholder account, which Identity must clean up separately.
 */
async function reportDuplicateStudents(apply: boolean) {
  const rows = await prisma.admissionApplication.findMany({
    where: {
      status: "ENROLLED",
      studentUserId: { not: null },
      studentLoginEmail: { endsWith: "@placeholder.local" },
    },
    select: {
      id: true,
      schoolId: true,
      studentUserId: true,
      studentLoginEmail: true,
      notes: true,
      classroomId: true,
      parentUserId: true,
    },
    take: LIMIT,
    orderBy: { enrolledAt: "desc" },
  });

  let candidates = 0;
  let merged = 0;
  for (const row of rows) {
    const notes = parseApplicationNotes(row.notes);
    const targetId = String(notes.existingStudentUserId || "").trim();
    if (!targetId || targetId === row.studentUserId) continue;

    const placeholderId = String(row.studentUserId);
    const [target, placeholder] = await Promise.all([
      getIdentityUser(targetId),
      getIdentityUser(placeholderId),
    ]);
    if (!target || target.role !== "STUDENT" || target.schoolId !== row.schoolId || target.isActive === false) {
      log(`skip ${row.id}: returning target ${targetId} is not a valid active student`);
      continue;
    }
    const parentIds = await getStudentParentIds(placeholderId);
    candidates += 1;

    if (!apply) {
      log(
        `would merge ${row.id}: ${row.studentLoginEmail || placeholderId} -> ${target.email} (parents=${parentIds.length})`
      );
      continue;
    }

    // Seat first: claim the real student in the homeroom, then free the duplicate.
    if (row.classroomId) {
      try {
        await claimStudentSeat(row.classroomId, targetId);
        await removeStudentSeat(row.classroomId, placeholderId);
      } catch (err: any) {
        log(`skip ${row.id}: classroom seat transfer failed (${err?.message || err})`);
        continue;
      }
    }
    for (const parentId of parentIds) {
      try {
        await linkParentStudent(parentId, targetId);
      } catch (err: any) {
        log(`warn ${row.id}: parent ${parentId} relink failed (${err?.message || err})`);
      }
    }
    await prisma.admissionApplication.update({
      where: { id: row.id },
      data: {
        studentUserId: targetId,
        studentLoginEmail: target.email || null,
        parentUserId: row.parentUserId || parentIds[0] || null,
        ...(target.studentIdNumber ? { studentIdNumber: target.studentIdNumber } : {}),
      },
    });
    await recordAdmissionEvent({
      schoolId: row.schoolId,
      applicationId: row.id,
      fromStage: "ENROLLED",
      toStage: "ENROLLED",
      action: "MERGE_DUPLICATE_STUDENT",
      metadata: {
        fromUserId: placeholderId,
        toUserId: targetId,
        placeholderEmail: placeholder?.email || row.studentLoginEmail,
        movedParentLinks: parentIds.length,
      },
    });
    merged += 1;
    log(
      `merged ${row.id}: ${row.studentLoginEmail || placeholderId} -> ${target.email}; placeholder account left for Identity cleanup`
    );
  }
  log(
    `report-duplicate-students: candidates=${candidates} merged=${merged}${apply ? "" : " (dry run)"}`
  );
  return { candidates, merged };
}

// ---------------------------------------------------------------------------
// Stale enrollment saga rows (A-07)
// ---------------------------------------------------------------------------
/**
 * An enrollment claim that never completed (process crash, lost request) leaves
 * the application in ENROLLING. Revert rows older than `minutes` to the status
 * they came from so staff can retry; a retry recovers the temporary password.
 */
async function reconcileEnrolling(minutes: number, apply: boolean) {
  const cutoff = new Date(Date.now() - minutes * 60 * 1000);
  const rows = await prisma.admissionApplication.findMany({
    where: {
      status: "ENROLLING",
      enrollmentStartedAt: { lt: cutoff },
      // A running enrollment refreshes its heartbeat; only silent claims revert.
      OR: [{ enrollmentHeartbeatAt: null }, { enrollmentHeartbeatAt: { lt: cutoff } }],
    },
    select: {
      id: true,
      schoolId: true,
      enrollmentFromStatus: true,
      enrollmentStartedAt: true,
      enrollmentClassroomId: true,
      enrollmentSeatClaimed: true,
      enrollmentSeatWasMember: true,
      studentUserId: true,
      matchedStudentUserId: true,
      notes: true,
    },
    take: LIMIT,
    orderBy: { enrollmentStartedAt: "asc" },
  });
  let reverted = 0;
  for (const row of rows) {
    const target = row.enrollmentFromStatus || "APPROVED";
    if (!apply) {
      log(
        `would revert ${row.id} (${row.enrollmentStartedAt?.toISOString()}) -> ${target}` +
          (row.enrollmentClassroomId ? ` and release its seat in ${row.enrollmentClassroomId}` : "")
      );
      continue;
    }
    // Fence on the lease so an active attempt is never reverted by mistake.
    const claimed = await prisma.admissionApplication.updateMany({
      where: {
        id: row.id,
        status: "ENROLLING",
        ...(row.enrollmentStartedAt ? { enrollmentStartedAt: row.enrollmentStartedAt } : {}),
      },
      data: {
        status: target,
        enrollmentStartedAt: null,
        enrollmentFromStatus: null,
        enrollmentKey: null,
        enrollmentClassroomId: null,
        enrollmentSeatClaimed: null,
        enrollmentSeatWasMember: null,
        enrollmentHeartbeatAt: null,
      },
    });
    if (claimed.count === 0) continue;
    // Only after winning the revert: never release a seat an active attempt owns.
    if (row.enrollmentClassroomId) await releaseEnrollmentSeat(row);
    reverted += 1;
    await recordAdmissionEvent({
      schoolId: row.schoolId,
      applicationId: row.id,
      fromStage: "ENROLLING",
      toStage: target,
      action: "ENROLL_RECONCILED",
      metadata: { staleMinutes: minutes },
    });
    log(`reverted ${row.id} -> ${target}`);
  }
  log(
    `reconcile-enrolling: candidates=${rows.length} reverted=${reverted}${apply ? "" : " (dry run)"}`
  );
  return { candidates: rows.length, reverted };
}

// ---------------------------------------------------------------------------
// Classroom / membership reconciliation report
// ---------------------------------------------------------------------------
async function reportClassrooms(schoolId?: string) {
  const apps = await prisma.admissionApplication.findMany({
    where: {
      status: "ENROLLED",
      classroomId: { not: null },
      ...(schoolId ? { schoolId } : {}),
    },
    select: { id: true, schoolId: true, classroomId: true, studentUserId: true },
    take: 2000,
  });
  const bySchool = new Map<string, typeof apps>();
  for (const app of apps) {
    const list = bySchool.get(app.schoolId) || [];
    list.push(app);
    bySchool.set(app.schoolId, list);
  }
  let mismatched = 0;
  let multiPlaced = 0;
  for (const [sid, schoolApps] of bySchool) {
    const classrooms = await listSchoolClassrooms(sid);
    if (!classrooms.length && schoolApps.length) {
      warn(`no classrooms returned for school ${sid}; skipping (service unavailable?)`);
      continue;
    }
    const homerooms = classrooms.filter((room) => !room.subjectId);
    const membership = new Map<string, string[]>();
    for (const room of homerooms) {
      for (const member of await listClassroomMembers(room.id)) {
        if (member.role !== "STUDENT") continue;
        const rooms = membership.get(member.userId) || [];
        rooms.push(room.id);
        membership.set(member.userId, rooms);
      }
    }
    for (const app of schoolApps) {
      if (!app.studentUserId) continue;
      const rooms = membership.get(app.studentUserId) || [];
      if (!rooms.includes(String(app.classroomId))) {
        mismatched += 1;
        log(`MISMATCH app=${app.id} recorded=${app.classroomId} actual=${rooms.join("|") || "none"}`);
      }
      if (rooms.length > 1) {
        multiPlaced += 1;
        log(`MULTI app=${app.id} student=${app.studentUserId} rooms=${rooms.join("|")}`);
      }
    }
  }
  log(`report-classrooms: checked=${apps.length} mismatched=${mismatched} multiPlaced=${multiPlaced}`);
  return { checked: apps.length, mismatched, multiPlaced };
}

// ---------------------------------------------------------------------------
// Retention / PII anonymization
// ---------------------------------------------------------------------------
async function retention(years: number, apply: boolean) {
  const cutoff = new Date(Date.now() - years * 365 * 24 * 60 * 60 * 1000);
  const where = {
    status: { in: ["WITHDRAWN", "REJECTED"] },
    appliedAt: { lt: cutoff },
  };
  const candidates = await prisma.admissionApplication.findMany({
    where,
    select: { id: true, schoolId: true },
    take: LIMIT,
    orderBy: { appliedAt: "asc" },
  });
  log(`retention: years=${years} cutoff=${cutoff.toISOString()} candidates=${candidates.length}${apply ? "" : " (dry run, pass --apply)"}`);
  let anonymized = 0;
  let documentsDeleted = 0;
  for (const app of candidates) {
    if (!apply) continue;
    const documents = await prisma.admissionDocument.findMany({
      where: { applicationId: app.id },
      select: { id: true, storageKey: true, fileUrl: true },
    });
    for (const doc of documents) {
      const key = doc.storageKey || storageKeyFromFileUrl(doc.fileUrl);
      if (key) {
        try {
          if (await deleteStoredObject(key)) documentsDeleted += 1;
        } catch (err: any) {
          warn(`failed to delete object ${key}: ${err?.message || err}`);
        }
      }
      await prisma.admissionDocument.delete({ where: { id: doc.id } });
    }
    await prisma.$transaction([
      prisma.admissionEmailVerification.deleteMany({ where: { applicationId: app.id } }),
      prisma.admissionVerifiedEmail.deleteMany({ where: { applicationId: app.id } }),
      prisma.admissionEntranceInvite.deleteMany({ where: { applicationId: app.id } }),
      prisma.admissionEmailDelivery.deleteMany({ where: { applicationId: app.id } }),
      prisma.admissionDocumentRequest.deleteMany({ where: { applicationId: app.id } }),
      prisma.admissionUpload.deleteMany({ where: { applicationId: app.id } }),
      prisma.admissionEntrancePaper.deleteMany({ where: { applicationId: app.id } }),
      prisma.admissionApplication.update({
        where: { id: app.id },
        data: {
          studentName: "REDACTED",
          parentName: "REDACTED",
          parentEmail: null,
          parentPhone: "",
          studentIdNumber: null,
          studentEmail: null,
          studentPhone: null,
          dob: null,
          address: null,
          notes: null,
          documents: null,
          evaluation: null,
          parentContacts: null,
          pendingPhotoUrl: null,
          entranceNotes: null,
          entranceLocation: null,
          studentLoginEmail: null,
        },
      }),
    ]);
    anonymized += 1;
  }
  log(`retention: anonymized=${anonymized} documentsDeleted=${documentsDeleted}`);
  return { candidates: candidates.length, anonymized, documentsDeleted };
}

// ---------------------------------------------------------------------------
// Storage hardening
// ---------------------------------------------------------------------------
async function verifyStorage(apply: boolean) {
  const s3 = s3Client();
  if (!s3) {
    warn("S3 is not configured (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY)");
    return { configured: false };
  }
  let publicAccessBlocked = false;
  let policyPublic: boolean | null = null;
  try {
    const block = await s3.send(new GetPublicAccessBlockCommand({ Bucket: BUCKET }));
    publicAccessBlocked = Boolean(
      block.PublicAccessBlockConfiguration?.BlockPublicAcls &&
        block.PublicAccessBlockConfiguration?.BlockPublicPolicy &&
        block.PublicAccessBlockConfiguration?.IgnorePublicAcls &&
        block.PublicAccessBlockConfiguration?.RestrictPublicBuckets
    );
  } catch (err: any) {
    warn(`public access block not readable: ${err?.message || err}`);
  }
  try {
    const policy = await s3.send(new GetBucketPolicyStatusCommand({ Bucket: BUCKET }));
    policyPublic = Boolean(policy.PolicyStatus?.IsPublic);
  } catch (err: any) {
    warn(`bucket policy status not readable: ${err?.message || err}`);
  }
  let lifecycleRules: any[] = [];
  try {
    const lifecycle = await s3.send(new GetBucketLifecycleConfigurationCommand({ Bucket: BUCKET }));
    lifecycleRules = (lifecycle.Rules || []) as any[];
  } catch (err: any) {
    warn(`lifecycle not readable: ${err?.message || err}`);
  }
  log(
    `verify-storage: bucket=${BUCKET} publicAccessBlocked=${publicAccessBlocked} policyPublic=${policyPublic} lifecycleRules=${lifecycleRules.length}`
  );
  if (!apply) {
    log("dry run: pass --apply to enforce public-access block and a lifecycle rule");
    return { configured: true, publicAccessBlocked, policyPublic, lifecycleRules: lifecycleRules.length };
  }
  await s3.send(
    new PutPublicAccessBlockCommand({
      Bucket: BUCKET,
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    })
  );
  const ourRule = {
    ID: "admissions-retention-backstop",
    Status: "Enabled" as const,
    Filter: { Prefix: "admissions/" },
    Expiration: { Days: Number(process.env.ADMISSION_OBJECT_RETENTION_DAYS) || 2555 },
    AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
  };
  const otherRules = lifecycleRules.filter((rule) => rule?.ID !== ourRule.ID);
  await s3.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: BUCKET,
      LifecycleConfiguration: { Rules: [ourRule, ...otherRules] as any },
    })
  );
  log("verify-storage: public access blocked and lifecycle rule applied (other rules preserved)");
  return { configured: true, applied: true };
}

// ---------------------------------------------------------------------------
// Status link revocation
// ---------------------------------------------------------------------------
async function revokeStatusTokens(
  applicationId: string | undefined,
  schoolId: string | undefined,
  apply: boolean
) {
  if (!applicationId && !schoolId) {
    warn("revoke-status-tokens needs --application-id ID or --school-id ID");
    return { matched: 0 };
  }
  const where = applicationId ? { id: applicationId } : { schoolId };
  const matched = await prisma.admissionApplication.count({ where });
  log(`revoke-status-tokens: matched=${matched}${apply ? "" : " (dry run, pass --apply)"}`);
  if (!apply || !matched) return { matched };
  const updated = await prisma.admissionApplication.updateMany({
    where,
    data: { statusTokenEpoch: { increment: 1 } },
  });
  log(`revoke-status-tokens: revoked=${updated.count}`);
  return { matched, revoked: updated.count };
}

// ---------------------------------------------------------------------------
/**
 * The lifecycle entrypoint runs `prisma db push`, so the saga columns normally
 * exist by the time this script runs. Fail loudly if an environment skipped it:
 * every admission read would break on a missing column.
 */
async function verifyEnrollmentSagaColumns() {
  const required = [
    "enrollmentStartedAt",
    "enrollmentFromStatus",
    "enrollmentKey",
    "enrollmentClassroomId",
    "enrollmentSeatClaimed",
    "enrollmentSeatWasMember",
    "enrollmentHeartbeatAt",
  ];
  const rows = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'lifecycle' AND table_name = 'AdmissionApplication'`
  );
  const found = new Set(rows.map((row) => row.column_name));
  const missing = required.filter((column) => !found.has(column));
  if (missing.length) {
    throw new Error(
      `AdmissionApplication is missing enrollment-saga columns: ${missing.join(", ")}. ` +
        "Apply services/lifecycle/prisma/manual/2026-12-20_enrollment_saga.sql " +
        "(the lifecycle entrypoint's prisma db push normally applies it)."
    );
  }
  log("enrollment-saga columns present");
}

async function postdeploy() {
  await verifyEnrollmentSagaColumns();
  await backfillReview(true);
  await reconcileFees();
  const removed = await prisma.admissionUpload.deleteMany({
    where: { expiresAt: { lt: new Date() }, consumedAt: null },
  });
  log(`postdeploy: cleaned ${removed.count} expired uploads`);
  log("postdeploy: done (run retention/dedupe/verify-storage via the maintenance workflow)");
}

async function main() {
  switch (command) {
    case "postdeploy":
      await postdeploy();
      break;
    case "backfill-review":
      await backfillReview(APPLY);
      break;
    case "reconcile-fees":
      await reconcileFees();
      break;
    case "dedupe-application-numbers":
      await dedupeApplicationNumbers(APPLY, hasFlag("--add-unique-index"));
      break;
    case "backfill-student-login":
      await backfillStudentLogin(APPLY);
      break;
    case "report-duplicate-students":
      await reportDuplicateStudents(APPLY);
      break;
    case "reconcile-enrolling":
      await reconcileEnrolling(Number(flagValue("--minutes")) || 30, APPLY);
      break;
    case "check-schema":
      await verifyEnrollmentSagaColumns();
      break;
    case "report-classrooms":
      await reportClassrooms(flagValue("--school-id"));
      break;
    case "retention":
      await retention(Number(flagValue("--years")) || 7, APPLY);
      break;
    case "verify-storage":
      await verifyStorage(APPLY);
      break;
    case "revoke-status-tokens":
      await revokeStatusTokens(
        flagValue("--application-id"),
        flagValue("--school-id"),
        APPLY
      );
      break;
    default:
      console.log(
        [
          "Admission maintenance CLI",
          "",
          "Commands:",
          "  postdeploy",
          "  backfill-review [--apply]",
          "  reconcile-fees",
          "  dedupe-application-numbers [--apply] [--add-unique-index]",
          "  backfill-student-login [--apply] [--limit N]",
          "  report-duplicate-students [--apply] [--limit N]",
          "  reconcile-enrolling [--minutes N] [--apply]",
          "  check-schema                   verify the enrollment-saga columns exist",
          "  report-classrooms [--school-id ID]",
          "  retention [--years N] [--apply]",
          "  verify-storage [--apply]",
          "  revoke-status-tokens (--application-id ID | --school-id ID) [--apply]",
        ].join("\n")
      );
  }
}

main()
  .catch((err) => {
    console.error("[admission-maintenance] FAILED", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
