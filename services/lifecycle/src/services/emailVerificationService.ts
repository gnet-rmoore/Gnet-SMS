import crypto from "node:crypto";
import prisma from "../lib/prisma";
import { getIdentitySchool } from "../lib/identityClient";
import { parseAdmissionPolicy, type AdmissionPolicy } from "../domain/admissionPolicy";
import { renderTransactionalEmail, sendTransactionalEmail } from "../lib/mailClient";
import {
  buildEntranceUrl,
  buildStatusUrl,
  MAX_PARENT_CONTACTS,
  normalizeParentEmails,
  sendApplicationReceivedEmail,
  type ParentEmailRecipient,
} from "../lib/applicationEmail";
import { createStatusToken, hashVerificationCode } from "../lib/tokenSigning";

const PURPOSE = "APPLICATION_PARENT_EMAIL";

type ApplicationLike = {
  id: string;
  schoolId: string;
  applicationNumber: string | null;
  studentName: string;
  parentEmail: string | null;
  parentContacts: string | null;
  gradeLevelName: string | null;
  entranceToken?: string | null;
  entranceTokenExpiresAt: Date | null;
  statusTokenEpoch?: number | null;
};

type SchoolLike = {
  id?: string;
  name?: string | null;
  slug?: string | null;
  defaultLocale?: string | null;
  admissionPolicy?: any;
} | null;

function hash(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function normalizeEmail(value: unknown): string {
  return String(value || "").trim().toLowerCase();
}

function fail(message: string, status: number, code: string, extra: Record<string, unknown> = {}) {
  throw Object.assign(new Error(message), { status, code, ...extra });
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function textToHtml(text: string) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#0f172a">${text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p style="margin:4px 0">${escapeHtml(line)}</p>`)
    .join("")}</div>`;
}

async function loadContext(schoolId: string): Promise<{ school: SchoolLike; policy: AdmissionPolicy }> {
  const school = (await getIdentitySchool(schoolId)) as SchoolLike;
  if (!school?.id) {
    fail("School policy is unavailable", 503, "SCHOOL_POLICY_UNAVAILABLE");
  }
  return { school, policy: parseAdmissionPolicy(school?.admissionPolicy) };
}

function knownRecipients(app: ApplicationLike): ParentEmailRecipient[] {
  const unique = new Map<string, ParentEmailRecipient>();
  for (const entry of normalizeParentEmails(app.parentContacts, app.parentEmail)) {
    const email = normalizeEmail(entry.email);
    if (email && !unique.has(email)) unique.set(email, { ...entry, email });
  }
  return [...unique.values()].slice(0, MAX_PARENT_CONTACTS);
}

function assertKnownRecipient(app: ApplicationLike, recipient: string) {
  if (!knownRecipients(app).some((entry) => entry.email === recipient)) {
    fail("Recipient is not on this application", 400, "RECIPIENT_NOT_ALLOWED");
  }
}

function roleForRecipient(app: ApplicationLike, recipient: string): ParentEmailRecipient["role"] {
  return knownRecipients(app).find((entry) => entry.email === recipient)?.role || "GUARDIAN";
}

function roleLabel(role: ParentEmailRecipient["role"]) {
  return { FATHER: "father", MOTHER: "mother", GUARDIAN: "guardian", STUDENT: "student" }[role];
}

async function issueVerificationCode(opts: {
  app: ApplicationLike;
  recipient: ParentEmailRecipient;
  policy: AdmissionPolicy;
  school: SchoolLike;
  resendCount: number;
  bestEffort: boolean;
  actorId?: string | null;
}) {
  const { app, recipient, policy, school, resendCount, bestEffort, actorId } = opts;
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + policy.parentEmailVerificationTtlMinutes * 60_000);
  const record = await prisma.admissionEmailVerification.create({
    data: {
      schoolId: app.schoolId,
      applicationId: app.id,
      purpose: PURPOSE,
      recipient: recipient.email,
      codeHash: hashVerificationCode(code),
      resendCount,
      expiresAt,
    },
  });

  const rendered = await renderTransactionalEmail(
    "parentEmailVerificationCode",
    school?.defaultLocale || null,
    {
      schoolName: school?.name || "School",
      code,
      parentRole: roleLabel(recipient.role),
      expiresInMinutes: String(policy.parentEmailVerificationTtlMinutes),
    }
  );

  if (!rendered) {
    // Never leave a half-created code behind: it would shadow the previous valid code.
    await prisma.admissionEmailVerification.delete({ where: { id: record.id } }).catch(() => undefined);
    if (!bestEffort) fail("Verification email unavailable", 503, "EMAIL_TEMPLATE_UNAVAILABLE");
    return false;
  }

  const result = await sendTransactionalEmail({
    to: recipient.email,
    subject: rendered.subject,
    text: rendered.text,
    html: textToHtml(rendered.text),
    sensitive: true,
  });

  if (!result.ok) {
    // Keep the previous working code valid when the new send fails.
    await prisma.admissionEmailVerification.delete({ where: { id: record.id } }).catch(() => undefined);
    if (!bestEffort) fail("Failed to send verification email", 503, "EMAIL_SEND_FAILED");
    return false;
  }

  await prisma.admissionEmailDelivery.create({
    data: {
      schoolId: app.schoolId,
      applicationId: app.id,
      templateKey: "parentEmailVerificationCode",
      recipient: recipient.email,
      subject: rendered.subject,
      bodyPreview: "One-time verification code sent.",
      provider: result.provider || null,
      status: "SENT",
      sentBy: actorId || null,
    },
  });

  return true;
}

async function sendVerifiedApplicationDetails(
  app: ApplicationLike,
  recipient: string,
  policy: AdmissionPolicy,
  school: SchoolLike,
  force = false
) {
  if (!force) {
    const alreadySent = await prisma.admissionEmailDelivery.findFirst({
      where: { applicationId: app.id, templateKey: "applicationReceived", recipient, status: "SENT" },
      select: { id: true },
    });
    if (alreadySent) return false;
  }

  let entranceToken: string | null = null;
  let inviteId: string | null = null;
  if (policy.entranceSchedulingEnabled) {
    entranceToken = crypto.randomBytes(24).toString("hex");
    let expiresAt: Date | null = null;
    const deadline = new Date(String(policy.entranceBookingDeadline || ""));
    if (!Number.isNaN(deadline.getTime())) expiresAt = deadline;
    const invite = await prisma.admissionEntranceInvite.create({
      data: {
        schoolId: app.schoolId,
        applicationId: app.id,
        recipient,
        tokenHash: hash(entranceToken),
        expiresAt,
      },
    });
    inviteId = invite.id;
  }

  let delivered = false;
  try {
    delivered = await sendApplicationReceivedEmail({
      schoolName: school?.name || "School",
      slug: school?.slug || app.schoolId,
      locale: school?.defaultLocale || null,
      application: {
        ...app,
        entranceToken,
        entranceEnabled: Boolean(entranceToken),
        entranceDeadline: policy.entranceBookingDeadline,
        entranceAvailabilityNote: policy.entranceAvailabilityNote,
        parentEmails: [{ email: recipient, role: roleForRecipient(app, recipient) }],
      },
    });
  } catch (err) {
    if (inviteId) await prisma.admissionEntranceInvite.delete({ where: { id: inviteId } });
    throw err;
  }

  if (delivered) {
    if (inviteId) {
      await prisma.admissionEntranceInvite.deleteMany({
        where: { applicationId: app.id, recipient, id: { not: inviteId } },
      });
    }
    if (entranceToken) {
      await prisma.admissionApplication.update({
        where: { id: app.id },
        data: { entranceInviteSentAt: new Date(), entranceMode: policy.entranceMode },
      });
    }
  } else if (inviteId) {
    await prisma.admissionEntranceInvite.delete({ where: { id: inviteId } });
  }

  await prisma.admissionEmailDelivery.create({
    data: {
      schoolId: app.schoolId,
      applicationId: app.id,
      templateKey: "applicationReceived",
      recipient,
      subject: "Application details",
      bodyPreview: "Application details and verified scheduling link sent.",
      status: delivered ? "SENT" : "FAILED",
      sentBy: null,
    },
  });

  return delivered;
}

/**
 * Testing/contingency path (guardian email confirmation disabled): issue a
 * scheduling invite and return the URL so the submitting page can display it.
 * `sendEmail` is only used for staff-created applications.
 */
export async function createSchedulingLinkForApplication(
  app: ApplicationLike,
  opts: { sendEmail?: boolean } = {}
): Promise<{ schedulingUrl: string | null; statusUrl: string; recipient: string | null }> {
  const { school, policy } = await loadContext(app.schoolId);
  const slug = String(school?.slug || app.schoolId);
  const statusUrl = buildStatusUrl(
    slug,
    createStatusToken(app.id, { epoch: Number(app.statusTokenEpoch) || 0 })
  );
  const recipient = knownRecipients(app)[0]?.email || null;
  if (!recipient || !policy.entranceSchedulingEnabled) {
    return { schedulingUrl: null, statusUrl, recipient };
  }

  const token = crypto.randomBytes(24).toString("hex");
  const deadline = new Date(String(policy.entranceBookingDeadline || ""));
  const expiresAt = Number.isNaN(deadline.getTime()) ? null : deadline;
  const invite = await prisma.admissionEntranceInvite.create({
    data: {
      schoolId: app.schoolId,
      applicationId: app.id,
      recipient,
      tokenHash: hash(token),
      expiresAt,
    },
  });

  if (opts.sendEmail) {
    const delivered = await sendApplicationReceivedEmail({
      schoolName: school?.name || "School",
      slug,
      locale: school?.defaultLocale || null,
      application: {
        ...app,
        entranceToken: token,
        entranceEnabled: true,
        entranceDeadline: policy.entranceBookingDeadline,
        entranceAvailabilityNote: policy.entranceAvailabilityNote,
        parentEmails: [{ email: recipient, role: roleForRecipient(app, recipient) }],
      },
    });
    if (!delivered) {
      await prisma.admissionEntranceInvite.delete({ where: { id: invite.id } });
      return { schedulingUrl: null, statusUrl, recipient };
    }
  }

  return { schedulingUrl: buildEntranceUrl(slug, token), statusUrl, recipient };
}

async function loadApplication(applicationId: string, schoolId?: string): Promise<ApplicationLike> {  const app = await prisma.admissionApplication.findUnique({ where: { id: applicationId } });
  if (!app || (schoolId && app.schoolId !== schoolId)) {
    fail("Application not found", 404, "APPLICATION_NOT_FOUND");
  }
  return app as ApplicationLike;
}

export async function startApplicationEmailVerification(
  app: ApplicationLike,
  recipients?: ParentEmailRecipient[],
  actorId?: string | null
) {
  try {
    const { school, policy } = await loadContext(app.schoolId);
    const unique = new Map<string, ParentEmailRecipient>();
    for (const entry of recipients || normalizeParentEmails(app.parentContacts, app.parentEmail)) {
      const email = normalizeEmail(entry.email);
      if (email && !unique.has(email)) unique.set(email, { ...entry, email });
    }
    const verified = await prisma.admissionVerifiedEmail.findMany({
      where: { applicationId: app.id },
      select: { email: true },
    });
    const verifiedSet = new Set(verified.map((entry) => entry.email));
    const targets = [...unique.values()].filter((entry) => !verifiedSet.has(entry.email));

    for (const recipient of targets) {
      await issueVerificationCode({
        app,
        recipient,
        policy,
        school,
        resendCount: 0,
        bestEffort: true,
        actorId,
      });
    }

    return {
      recipients: targets.map((entry) => entry.email),
      expiresInMinutes: policy.parentEmailVerificationTtlMinutes,
    };
  } catch (err: any) {
    console.warn("[lifecycle] failed to start application email verification:", err?.message || err);
    return { recipients: [] as string[], expiresInMinutes: 0, skipped: true };
  }
}

export async function sendApplicationEmailVerification(opts: {
  applicationId: string;
  recipient: string;
  schoolId?: string;
}) {
  const recipient = normalizeEmail(opts.recipient);
  if (!recipient || !recipient.includes("@")) {
    fail("Valid recipient email required", 400, "INVALID_RECIPIENT");
  }

  const app = await loadApplication(opts.applicationId, opts.schoolId);
  assertKnownRecipient(app, recipient);
  const alreadyVerified = await prisma.admissionVerifiedEmail.findUnique({
    where: { applicationId_email: { applicationId: app.id, email: recipient } },
    select: { verifiedAt: true },
  });
  if (alreadyVerified) {
    return { ok: true, alreadyVerified: true, verifiedAt: alreadyVerified.verifiedAt.toISOString() };
  }

  const { school, policy } = await loadContext(app.schoolId);
  const latest = await prisma.admissionEmailVerification.findFirst({
    where: { applicationId: app.id, purpose: PURPOSE, recipient },
    orderBy: { sentAt: "desc" },
  });
  const cooldownMs = policy.parentEmailVerificationResendCooldownSeconds * 1000;
  if (latest && Date.now() - latest.sentAt.getTime() < cooldownMs) {
    const retryAfterSeconds = Math.ceil(
      (cooldownMs - (Date.now() - latest.sentAt.getTime())) / 1000
    );
    fail("Please wait before requesting another code", 429, "VERIFICATION_RESEND_COOLDOWN", {
      retryAfterSeconds,
    });
  }

  const role = roleForRecipient(app, recipient);
  const sent = await issueVerificationCode({
    app,
    recipient: { email: recipient, role },
    policy,
    school,
    resendCount: (latest?.resendCount || 0) + 1,
    bestEffort: false,
  });
  if (!sent) fail("Failed to send verification email", 503, "EMAIL_SEND_FAILED");

  return {
    ok: true,
    recipient,
    expiresInMinutes: policy.parentEmailVerificationTtlMinutes,
    retryAfterSeconds: policy.parentEmailVerificationResendCooldownSeconds,
  };
}

export async function confirmApplicationEmailVerification(opts: {
  applicationId: string;
  recipient: string;
  code: string;
  schoolId?: string;
}) {
  const recipient = normalizeEmail(opts.recipient);
  const code = String(opts.code || "").trim();
  if (!recipient || !recipient.includes("@")) {
    fail("Valid recipient email required", 400, "INVALID_RECIPIENT");
  }
  if (!/^\d{6}$/.test(code)) fail("Invalid verification code", 400, "INVALID_CODE");

  const app = await loadApplication(opts.applicationId, opts.schoolId);
  assertKnownRecipient(app, recipient);
  const { school, policy } = await loadContext(app.schoolId);

  const existing = await prisma.admissionVerifiedEmail.findUnique({
    where: { applicationId_email: { applicationId: app.id, email: recipient } },
  });
  if (existing) {
    // Already verified: never resend application details (PII) from this
    // unauthenticated confirm call (A-17). The verified session reads them
    // from the status page.
    return {
      ok: true,
      alreadyVerified: true,
      detailsSent: false,
      detailsPending: false,
    };
  }

  const record = await prisma.admissionEmailVerification.findFirst({
    where: { applicationId: app.id, purpose: PURPOSE, recipient },
    orderBy: [{ sentAt: "desc" }, { id: "desc" }],
  });
  if (!record) fail("Request a verification code first", 400, "VERIFICATION_NOT_FOUND");
  if (record.consumedAt) {
    fail("This verification code was already used. Request a new code.", 410, "VERIFICATION_USED");
  }
  if (record.expiresAt.getTime() < Date.now()) {
    fail("Verification code has expired", 410, "VERIFICATION_EXPIRED");
  }
  // Atomic guarded increment: parallel guesses cannot exceed the attempt cap.
  const guard = await prisma.admissionEmailVerification.updateMany({
    where: {
      id: record.id,
      consumedAt: null,
      attempts: { lt: policy.parentEmailVerificationMaxAttempts },
    },
    data: { attempts: { increment: 1 } },
  });
  if (guard.count === 0) {
    fail("Too many incorrect attempts", 429, "VERIFICATION_TOO_MANY_ATTEMPTS");
  }
  if (!hashesEqual(hashVerificationCode(code), record.codeHash)) {
    const attempts = record.attempts + 1;
    fail("Invalid verification code", 400, "INVALID_CODE", {
      attemptsRemaining: Math.max(0, policy.parentEmailVerificationMaxAttempts - attempts),
    });
  }

  const verifiedAt = new Date();
  const won = await prisma.$transaction(async (tx) => {
    const consumed = await tx.admissionEmailVerification.updateMany({
      where: { id: record.id, consumedAt: null },
      data: { consumedAt: verifiedAt },
    });
    if (consumed.count === 0) return false;
    await tx.admissionVerifiedEmail.upsert({
      where: { applicationId_email: { applicationId: app.id, email: recipient } },
      create: {
        schoolId: app.schoolId,
        applicationId: app.id,
        email: recipient,
        verifiedAt,
      },
      update: { verifiedAt },
    });
    if (normalizeEmail(app.parentEmail) === recipient) {
      await tx.admissionApplication.update({
        where: { id: app.id },
        data: { parentEmailVerifiedAt: verifiedAt },
      });
    }
    return true;
  });
  if (!won) {
    // Another request consumed this code first; do not send a second copy.
    return { ok: true, alreadyVerified: true, detailsSent: false, detailsPending: false };
  }

  let detailsSent = false;
  let detailsPending = false;
  try {
    detailsSent = await sendVerifiedApplicationDetails(app, recipient, policy, school);
  } catch (err: any) {
    console.warn("[lifecycle] failed to send verified application details:", err?.message || err);
    detailsPending = true;
  }
  return {
    ok: true,
    verified: true,
    detailsSent,
    detailsPending,
    verifiedAt: verifiedAt.toISOString(),
  };
}

export async function resendApplicationDetailsToVerifiedRecipients(
  applicationId: string,
  actorId?: string | null
) {
  const app = await loadApplication(applicationId);
  const { school, policy } = await loadContext(app.schoolId);
  const verified = await prisma.admissionVerifiedEmail.findMany({
    where: { applicationId: app.id },
    select: { email: true },
  });
  let sent = 0;
  for (const entry of verified) {
    if (await sendVerifiedApplicationDetails(app, entry.email, policy, school, true)) sent += 1;
  }
  await prisma.admissionEmailDelivery.create({
    data: {
      schoolId: app.schoolId,
      applicationId: app.id,
      templateKey: "applicationDetailsResendRequested",
      recipient: "registrar",
      subject: "Application details resend requested",
      bodyPreview: `Resent details to ${sent} verified recipient(s).`,
      status: sent ? "SENT" : "SKIPPED",
      sentBy: actorId || null,
    },
  });
  return { ok: true, sent };
}

/** Test/contingency mode: the school policy turned guardian email confirmation off. */
async function emailVerificationDisabled(schoolId: string): Promise<boolean> {
  try {
    const { policy } = await loadContext(schoolId);
    return policy.parentEmailVerificationRequired === false;
  } catch {
    return false; // fail closed
  }
}

export async function resolveVerifiedEntranceApplication(rawToken: string) {
  const token = String(rawToken || "").trim();
  if (!token) fail("Not found", 404, "NOT_FOUND");
  const tokenHash = hash(token);

  const INVITE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const earliest = (...dates: Array<Date | null | undefined>): Date | null => {
    const valid = dates.filter(
      (d): d is Date => d instanceof Date && !Number.isNaN(d.getTime())
    );
    if (!valid.length) return null;
    return valid.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b));
  };

  const invite = await prisma.admissionEntranceInvite.findUnique({ where: { tokenHash } });
  if (invite) {
    const app = await prisma.admissionApplication.findUnique({ where: { id: invite.applicationId } });
    if (!app) fail("Not found", 404, "NOT_FOUND");
    const verified = await prisma.admissionVerifiedEmail.findUnique({
      where: {
        applicationId_email: { applicationId: invite.applicationId, email: invite.recipient },
      },
      select: { id: true },
    });
    if (!verified && !(await emailVerificationDisabled(app.schoolId))) {
      fail("Verify your email before scheduling", 403, "VERIFICATION_REQUIRED");
    }
    return {
      app,
      expiresAt: earliest(
        invite.expiresAt,
        app.entranceTokenExpiresAt,
        new Date(invite.createdAt.getTime() + INVITE_MAX_AGE_MS)
      ),
    };
  }

  const app = await prisma.admissionApplication.findUnique({ where: { entranceTokenHash: tokenHash } });
  if (!app) fail("Not found", 404, "NOT_FOUND");
  const verifiedCount = await prisma.admissionVerifiedEmail.count({
    where: { applicationId: app.id },
  });
  if (!verifiedCount && !(await emailVerificationDisabled(app.schoolId))) {
    fail("Verify your email before scheduling", 403, "VERIFICATION_REQUIRED");
  }
  return {
    app,
    expiresAt: earliest(
      app.entranceTokenExpiresAt,
      new Date(app.appliedAt.getTime() + INVITE_MAX_AGE_MS)
    ),
  };
}
