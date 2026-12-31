/**
 * Academic demo seed: a complete exam + online-exam testing experience.
 *
 * Gated by SEED_DEMO=true for the CLI run (same switch as the Identity demo
 * seed). Also exported as `seedDemoExamForSchool()` so the super-admin
 * "seed demo school" endpoint can populate a newly created demo school through
 * the internal Academic API. Idempotent: the demo exam is torn down and rebuilt
 * on every run while the school-owned venue is upserted.
 *
 * Covers every persona and the full exam lifecycle (A-01..A-33, F-01..F-08):
 * - School Admin / Principal / VPI / VPA: approved paper + revision, scheduled
 *   sitting with availability window, proctor roster + audits, grade release,
 *   QR gradesheet verification with expiry, archived exam + audit logs.
 * - IT Admin: kiosk/shuffle/retake config, question bank (private by default,
 *   explicit key-sharing confirmation), durable live-event outbox, notification
 *   delivery logs.
 * - Teachers: paper authoring/approval, proctor assignment, seat/admit cards and
 *   admission audits, proctor action audits, essay mark audit, grade entry.
 * - Students: admit cards, IN_PROGRESS + SUBMITTED attempts with session
 *   binding, all four question types, violations, appeal, reset request and a
 *   self-service sitting correction request.
 * - Parents (linked via Identity): family grade visibility + notifications.
 *
 * Prerequisites: the Identity demo seed (SEED_DEMO=true) or the super-admin
 * seed-demo endpoint must have created the demo school and its users.
 *
 * Run: npm --prefix services/academic run seed:demo
 */
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createDemoToken } from "../lib/onlineExamDemoLink";
import {
  getIdentityUsersByRoles,
  getStudentParentIds,
  listIdentityStudents,
} from "../lib/identityClient";
import { listClassroomsBySchool } from "../lib/classroomClient";

const DEMO_SCHOOL_SLUG = process.env.DEMO_SCHOOL_SLUG || "demo-school";
const IDENTITY_URL = process.env.IDENTITY_URL || "http://localhost:3013";

/** Legacy fixed IDs from earlier demo seeds, cleaned up on rebuild. */
const LEGACY_DEMO_EXAM_ID = "11111111-1111-4111-8111-111111111111";
const LEGACY_DEMO_SCHEDULE_ID = "22222222-2222-4222-8222-222222222222";
const LEGACY_DEMO_BANK_ITEM_ID = "33333333-3333-4333-8333-333333333333";
const VENUE_NAME = "Demo Exam Hall";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const QR_TTL_DAYS = Number(process.env.GRADESHEET_QR_TTL_DAYS) || 1825;

type AnyPrisma = any;

let cliPrisma: PrismaClient | null = null;
function getCliPrisma(): PrismaClient {
  if (!cliPrisma) cliPrisma = new PrismaClient();
  return cliPrisma;
}

/** School-scoped deterministic UUID so multiple demo schools never collide. */
function schoolUuid(schoolId: string, tag: string): string {
  const hex = crypto.createHash("sha256").update(`${schoolId}:${tag}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function canonicalPayloadHash(input: {
  schoolId: string;
  studentId: string;
  examId: string | null;
  assessmentIds: string[];
}): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
}

/** Minimal valid PDF so the seeded artifact passes magic-byte checks. */
const DEMO_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n" +
    "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n" +
    "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>endobj\n" +
    "trailer<< /Root 1 0 R >>\n%%EOF\n",
  "latin1"
);

async function resolveDemoSchool(): Promise<{ id: string; name: string; slug: string }> {
  const res = await fetch(
    `${IDENTITY_URL}/api/public/schools/${encodeURIComponent(DEMO_SCHOOL_SLUG)}`
  );
  if (!res.ok) {
    throw new Error(
      `Demo school "${DEMO_SCHOOL_SLUG}" was not found at ${IDENTITY_URL} (${res.status}). ` +
        "Run the Identity seed with SEED_DEMO=true first (npm --prefix services/identity run seed)."
    );
  }
  const school = (await res.json()) as { id: string; name: string; slug?: string };
  return { id: school.id, name: school.name, slug: school.slug || DEMO_SCHOOL_SLUG };
}

export async function seedDemoExamForSchool(
  school: { id: string; name?: string; slug?: string },
  db: AnyPrisma = getCliPrisma()
) {
  const examId = schoolUuid(school.id, "exam");
  const archivedExamId = schoolUuid(school.id, "archived-exam");
  const scheduleId = schoolUuid(school.id, "schedule");
  const bankItemId = schoolUuid(school.id, "bank-item");
  const privateBankItemId = schoolUuid(school.id, "private-bank-item");
  const qId = (n: number) => schoolUuid(school.id, `question-${n}`);
  const cId = (q: number, label: string) => schoolUuid(school.id, `choice-${q}-${label}`);
  const codeTag = school.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase();

  const [
    teacherUsers,
    adminUsers,
    principalUsers,
    vpiUsers,
    vpaUsers,
    itUsers,
    registrarUsers,
    parentUsers,
    allStudents,
    classrooms,
  ] = await Promise.all([
    getIdentityUsersByRoles(school.id, ["TEACHER"]),
    getIdentityUsersByRoles(school.id, ["SCHOOL_ADMIN"]),
    getIdentityUsersByRoles(school.id, ["PRINCIPAL"]),
    getIdentityUsersByRoles(school.id, ["VPI"]),
    getIdentityUsersByRoles(school.id, ["VPA"]),
    getIdentityUsersByRoles(school.id, ["IT_ADMIN"]),
    getIdentityUsersByRoles(school.id, ["REGISTRAR"]),
    getIdentityUsersByRoles(school.id, ["PARENT"]),
    listIdentityStudents(school.id),
    listClassroomsBySchool(school.id).catch(() => [] as any[]),
  ]);

  const students = allStudents.filter((s) => s.isActive !== false);
  if (!students.length) {
    throw new Error(`The demo school ${school.id} has no students. Seed Identity users first.`);
  }
  const teachers = teacherUsers.filter((u) => u.isActive !== false);
  const admins = [...adminUsers, ...vpiUsers, ...vpaUsers].filter((u) => u.isActive !== false);
  const leaders = [...principalUsers, ...adminUsers, ...vpiUsers, ...vpaUsers].filter(
    (u) => u.isActive !== false
  );
  const itAdmins = itUsers.filter((u) => u.isActive !== false);
  const registrars = registrarUsers.filter((u) => u.isActive !== false);
  const parents = parentUsers.filter((u) => u.isActive !== false);

  const actorId = admins[0]?.id || teachers[0]?.id || "demo-seed";
  const authorId = teachers[0]?.id || actorId;
  const reviewerId = leaders.find((u) => u.id !== authorId)?.id || actorId;
  const proctorId = teachers[0]?.id || null;
  const itSupportId = itAdmins[0]?.id || null;
  const classroom = classrooms.find((room: any) => !room.subjectId) || classrooms[0] || null;
  const classId = classroom?.id ?? null;
  const subjectId = classroom?.subjectId || "demo-science";

  const submittedStudent = students[1] || students[0];
  const liveStudent = students.find((s) => s.id !== submittedStudent.id) || null;
  const parentId =
    parents[0]?.id ||
    (await getStudentParentIds(submittedStudent.id).catch(() => [] as string[]))[0] ||
    null;

  const now = new Date();
  const windowStart = new Date(now.getTime() - 30 * MINUTE);
  const windowEnd = new Date(now.getTime() + 7 * DAY);
  const durationMinutes = 45;
  const sittingStart = new Date(now.getTime() + 60 * MINUTE);
  const sittingEnd = new Date(sittingStart.getTime() + durationMinutes * MINUTE);
  const shippedAt = new Date(now.getTime() - 3 * DAY);
  const examIds = [examId, archivedExamId, LEGACY_DEMO_EXAM_ID];

  const venue = await db.examVenue.upsert({
    where: { schoolId_name: { schoolId: school.id, name: VENUE_NAME } },
    update: { capacity: 40, isActive: true },
    create: {
      schoolId: school.id,
      name: VENUE_NAME,
      capacity: 40,
      isActive: true,
      createdById: actorId,
    },
  });

  type SeedQuestion = {
    n: number;
    type: string;
    prompt: string;
    points: number;
    correctAnswer?: string;
    choices?: Array<{ label: string; text: string; correct?: boolean }>;
  };
  const questions: SeedQuestion[] = [
    {
      n: 1,
      type: "MULTIPLE_CHOICE",
      prompt: "Which organ pumps blood around the human body?",
      points: 2,
      choices: [
        { label: "A", text: "Lungs", correct: false },
        { label: "B", text: "Heart", correct: true },
        { label: "C", text: "Liver", correct: false },
        { label: "D", text: "Kidneys", correct: false },
      ],
    },
    {
      n: 2,
      type: "MULTIPLE_CHOICE",
      prompt: "At sea level, water boils at which temperature?",
      points: 1,
      choices: [
        { label: "A", text: "80 °C", correct: false },
        { label: "B", text: "90 °C", correct: false },
        { label: "C", text: "100 °C", correct: true },
        { label: "D", text: "110 °C", correct: false },
      ],
    },
    {
      n: 3,
      type: "TRUE_FALSE",
      prompt: "Photosynthesis releases oxygen.",
      points: 1,
      choices: [
        { label: "TRUE", text: "True", correct: true },
        { label: "FALSE", text: "False", correct: false },
      ],
    },
    {
      n: 4,
      type: "FILL_BLANK",
      prompt: "The chemical symbol for sodium is ____.",
      points: 1,
      correctAnswer: "Na",
    },
    {
      n: 5,
      type: "ESSAY",
      prompt: "Explain two ways plants adapt to dry environments.",
      points: 5,
    },
  ];
  const maxScore = questions.reduce((sum, q) => sum + q.points, 0);
  const { demoToken, expiresAt } = createDemoToken(examId, school.id);
  const activeCode = `DEMO-GS-${codeTag}-ACTIVE`;
  const expiredCode = `DEMO-GS-${codeTag}-EXPIRED`;
  const archivedCode = `DEMO-GS-${codeTag}-ARCHIVED`;
  const activeHash = canonicalPayloadHash({
    schoolId: school.id,
    studentId: submittedStudent.id,
    examId,
    assessmentIds: [],
  });
  const archivedHash = canonicalPayloadHash({
    schoolId: school.id,
    studentId: submittedStudent.id,
    examId: archivedExamId,
    assessmentIds: [],
  });
  const pdfHash = crypto.createHash("sha256").update(DEMO_PDF).digest("hex");

  // Computed inside the transaction but summarized in the return value below,
  // so the list lives in the function scope rather than the callback scope.
  let seated: string[] = [];

  await db.$transaction(async (tx: AnyPrisma) => {
    // --- teardown (idempotent rebuild) -------------------------------------
    await tx.examScoreAppeal.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await tx.examAttemptResetRequest.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await (tx as any).examSittingCorrectionRequest.deleteMany({
      where: { schoolId: school.id, examId: { in: examIds } },
    });
    await (tx as any).examAttemptActionAudit.deleteMany({
      where: { schoolId: school.id, examId: { in: examIds } },
    });
    await (tx as any).examAnswerMarkAudit.deleteMany({
      where: { schoolId: school.id, examId: { in: examIds } },
    });
    await (tx as any).examLiveEventOutbox.deleteMany({
      where: { schoolId: school.id, examId: { in: examIds } },
    });
    await (tx as any).examProctorAudit.deleteMany({
      where: { schoolId: school.id, examId: { in: [examId, LEGACY_DEMO_EXAM_ID] } },
    });
    await tx.examAdmissionAudit.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await tx.examSeatAllocation.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await tx.examProctorAssignment.deleteMany({
      where: { schoolId: school.id, schedule: { examId: { in: examIds } } },
    });
    await tx.examScheduleVenue.deleteMany({
      where: { schoolId: school.id, schedule: { examId: { in: examIds } } },
    });
    await (tx as any).gradeSheetArtifact.deleteMany({
      where: { schoolId: school.id, verificationCode: { in: [activeCode, expiredCode, archivedCode] } },
    });
    await (tx as any).gradeSheetVerification.deleteMany({
      where: { schoolId: school.id, code: { in: [activeCode, expiredCode, archivedCode] } },
    });
    await (tx as any).notificationDeliveryLog.deleteMany({
      where: { schoolId: school.id, eventKey: { startsWith: "DEMO_" } },
    });
    await (tx as any).gradeScopeRelease.deleteMany({
      where: { schoolId: school.id, scopeId: { in: examIds }, scopeType: "EXAM" },
    });
    await tx.gradeEntry.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await tx.examAttempt.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await tx.examPaperPackage.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await (tx as any).examPaperRevision.deleteMany({
      where: { schoolId: school.id, examId: { in: examIds } },
    });
    await tx.examPaperRosterFlag.deleteMany({
      where: { schoolId: school.id, examId: { in: examIds } },
    });
    await tx.examQuestion.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await tx.examSchedule.deleteMany({ where: { schoolId: school.id, examId: { in: examIds } } });
    await tx.exam.deleteMany({ where: { schoolId: school.id, id: { in: examIds } } });
    await (tx as any).questionBankItem.deleteMany({
      where: { schoolId: school.id, id: { in: [bankItemId, privateBankItemId, LEGACY_DEMO_BANK_ITEM_ID] } },
    });

    // --- primary online exam ----------------------------------------------
    await tx.exam.create({
      data: {
        id: examId,
        schoolId: school.id,
        title: "Demo Online Exam · Integrated Science Checkpoint",
        startDate: windowStart,
        endDate: windowEnd,
        gradeSubmissionDeadline: new Date(windowEnd.getTime() + 2 * DAY),
        schedulingWindowStartAt: windowStart,
        schedulingWindowEndAt: windowEnd,
        duration: durationMinutes,
        status: "SCHEDULED",
        isOnline: true,
        showResultsImmediately: true,
        maxViolations: 3,
        instructions:
          "Demo exam seeded for testing. Answer every question, then submit to see the auto-graded result and the pending essay.",
        deliveryMode: "ONLINE",
        paperStatus: "APPROVED",
        paperDueAt: windowStart,
        proctorLevel: "SCREEN_VIEW",
        kioskConfig: JSON.stringify({
          requireFullscreen: true,
          requireScreenShare: false,
          maxViolations: 3,
          warnAt: 1,
          blockedEvents: ["TAB_BLUR", "EXIT_FULLSCREEN"],
          allowReconnect: true,
        }),
        autoPostGrades: false,
        shuffleQuestions: true,
        shuffleChoices: true,
        retakePolicy: JSON.stringify({
          maxRetakes: 1,
          waitingPeriodHours: 24,
          scoreRetention: "best",
        }),
        classId,
        subjectId,
      },
    });

    // --- approved paper package + immutable revision (A-06 / A-29) ---------
    await tx.examPaperPackage.create({
      data: {
        examId,
        schoolId: school.id,
        authorId,
        classId,
        subjectId,
        status: "APPROVED",
        revision: 1,
        deliveryMode: "ONLINE",
        submittedAt: shippedAt,
        reviewedBy: reviewerId,
        reviewedAt: shippedAt,
        contentVersion: 2,
        approvedContentVersion: 1,
      },
    });
    await (tx as any).examPaperRevision.create({
      data: {
        examId,
        schoolId: school.id,
        packageId: schoolUuid(school.id, "paper-package"),
        revision: 1,
        status: "APPROVED",
        deliveryMode: "ONLINE",
        actorId: reviewerId,
        action: "APPROVE",
        contentVersion: 2,
        snapshot: JSON.stringify({ approvedContentVersion: 1, deliveryMode: "ONLINE", classId, subjectId }),
        snapshotBytes: 64,
      },
    });

    // --- questions ---------------------------------------------------------
    for (const [index, q] of questions.entries()) {
      await tx.examQuestion.create({
        data: {
          id: qId(q.n),
          examId,
          schoolId: school.id,
          classId,
          subjectId,
          type: q.type,
          prompt: q.prompt,
          points: q.points,
          orderIndex: index,
          correctAnswer: q.correctAnswer ?? null,
          choices: q.choices
            ? {
                create: q.choices.map((choice, choiceIndex) => ({
                  id: cId(q.n, choice.label),
                  schoolId: school.id,
                  label: choice.label,
                  text: choice.text,
                  isCorrect: choice.correct,
                  orderIndex: choiceIndex,
                })),
              }
            : undefined,
        },
      });
    }

    // --- sitting, venue, proctors and proctor audits -----------------------
    const schedule = await tx.examSchedule.create({
      data: {
        id: scheduleId,
        schoolId: school.id,
        examId,
        classId,
        room: VENUE_NAME,
        session: "Morning",
        startAt: sittingStart,
        endAt: sittingEnd,
        note: "Seeded demo sitting",
        createdById: actorId,
        invigilatorId: proctorId,
      },
    });
    await tx.examScheduleVenue.create({
      data: {
        schoolId: school.id,
        examScheduleId: schedule.id,
        venueId: venue.id,
        capacity: 40,
      },
    });
    const proctorRoster: Array<{ userId: string; role: string }> = [];
    if (proctorId) proctorRoster.push({ userId: proctorId, role: "LEAD" });
    if (itSupportId && itSupportId !== proctorId) {
      proctorRoster.push({ userId: itSupportId, role: "IT_SUPPORT" });
    }
    for (const entry of proctorRoster) {
      await tx.examProctorAssignment.create({
        data: { schoolId: school.id, examScheduleId: schedule.id, ...entry },
      });
      await (tx as any).examProctorAudit.create({
        data: {
          schoolId: school.id,
          examScheduleId: schedule.id,
          actorId,
          action: "ASSIGNED",
          userId: entry.userId,
          role: entry.role,
          reason: "Demo sitting proctor roster",
        },
      });
    }

    // --- seat allocations + admit cards ------------------------------------
    seated = [...new Set([submittedStudent.id, liveStudent?.id, ...students.map((s) => s.id)].filter(Boolean) as string[])].slice(0, 4);
    const allocations: Array<{ id: string; studentId: string; status: string }> = [];
    for (const [index, studentId] of seated.entries()) {
      const status = index === 0 ? "CHECKED_IN" : "ISSUED";
      const allocation = await tx.examSeatAllocation.create({
        data: {
          schoolId: school.id,
          examId,
          examScheduleId: schedule.id,
          scheduleVenueId: (await tx.examScheduleVenue.findFirst({
            where: { examScheduleId: schedule.id },
            select: { id: true },
          }))!.id,
          studentId,
          seatNumber: `A-${String(index + 1).padStart(2, "0")}`,
          room: VENUE_NAME,
          admitCardCode: `DEMO-${codeTag}-ADMIT-${index + 1}`,
          status,
          issuedAt: now,
          issuedById: actorId,
          clearanceCheckedAt: now,
          clearancePolicyVersion: "demo-v1",
          ...(status === "CHECKED_IN" ? { checkedInAt: now, checkedInById: actorId } : {}),
        },
      });
      allocations.push({ id: allocation.id, studentId, status });
      await tx.examAdmissionAudit.create({
        data: {
          schoolId: school.id,
          examId,
          examScheduleId: schedule.id,
          allocationId: allocation.id,
          studentId,
          actorId,
          action: "ISSUED",
          clearanceCheckedAt: now,
          clearancePolicyVersion: "demo-v1",
          metadata: JSON.stringify({ seatNumber: allocation.seatNumber }),
        },
      });
      if (status === "CHECKED_IN") {
        await tx.examAdmissionAudit.create({
          data: {
            schoolId: school.id,
            examId,
            examScheduleId: schedule.id,
            allocationId: allocation.id,
            studentId,
            actorId,
            action: "CHECKED_IN",
          },
        });
      }
    }

    // --- submitted attempt: auto-graded + one pending essay ----------------
    const submittedAt = new Date(now.getTime() - 90 * MINUTE);
    const submittedAttempt = await tx.examAttempt.create({
      data: {
        examId,
        studentId: submittedStudent.id,
        schoolId: school.id,
        attemptNumber: 1,
        status: "SUBMITTED",
        startedAt: new Date(submittedAt.getTime() - durationMinutes * MINUTE),
        endsAt: submittedAt,
        submittedAt,
        instructionsAcceptedAt: new Date(submittedAt.getTime() - durationMinutes * MINUTE),
        score: 4,
        maxScore,
        passedCount: 3,
        missedCount: 1,
        pendingCount: 1,
        submitReason: "STUDENT",
        examScheduleId: schedule.id,
        sessionId: "demo-submitted-session",
        shuffleSeed: "demo-seed",
        shuffleMode: "QC",
        paperContentVersion: 1,
        lastSeenAt: submittedAt,
        answers: {
          create: [
            {
              schoolId: school.id,
              questionId: qId(1),
              selectedChoiceId: cId(1, "B"),
              isCorrect: true,
              pointsAwarded: 2,
            },
            {
              schoolId: school.id,
              questionId: qId(2),
              selectedChoiceId: cId(2, "A"),
              isCorrect: false,
              pointsAwarded: 0,
            },
            {
              schoolId: school.id,
              questionId: qId(3),
              selectedChoiceId: cId(3, "TRUE"),
              isCorrect: true,
              pointsAwarded: 1,
            },
            {
              schoolId: school.id,
              questionId: qId(4),
              textAnswer: "Na",
              isCorrect: true,
              pointsAwarded: 1,
            },
            {
              schoolId: school.id,
              questionId: qId(5),
              textAnswer:
                "Cacti store water in thick stems and have spines instead of leaves; some plants close their stomata during the day.",
              isCorrect: null,
              pointsAwarded: null,
            },
          ],
        },
      },
    });

    // --- in-progress attempt: saved answers, violation, proctor flag -------
    let liveAttemptId: string | null = null;
    if (liveStudent) {
      const liveStartedAt = new Date(now.getTime() - 10 * MINUTE);
      const liveAttempt = await tx.examAttempt.create({
        data: {
          examId,
          studentId: liveStudent.id,
          schoolId: school.id,
          attemptNumber: 1,
          status: "IN_PROGRESS",
          startedAt: liveStartedAt,
          endsAt: new Date(liveStartedAt.getTime() + durationMinutes * MINUTE),
          instructionsAcceptedAt: liveStartedAt,
          examScheduleId: schedule.id,
          sessionId: "demo-live-session",
          shuffleSeed: "demo-live-seed",
          shuffleMode: "QC",
          paperContentVersion: 1,
          lastSeenAt: now,
          violationCount: 1,
          flagged: true,
          flagNote: "Left the exam window once; monitor the next join.",
          rapidGuessCount: 2,
          answers: {
            create: [
              {
                schoolId: school.id,
                questionId: qId(1),
                selectedChoiceId: cId(1, "B"),
              },
              {
                schoolId: school.id,
                questionId: qId(3),
                selectedChoiceId: cId(3, "FALSE"),
              },
            ],
          },
          violations: {
            create: [
              {
                schoolId: school.id,
                type: "TAB_BLUR",
                detail: "Demo violation: the tab lost focus.",
              },
            ],
          },
        },
      });
      liveAttemptId = liveAttempt.id;
      // A-22: proctor time extension audit for the live attempt.
      await (tx as any).examAttemptActionAudit.create({
        data: {
          schoolId: school.id,
          examId,
          attemptId: liveAttempt.id,
          actorId: proctorId || actorId,
          action: "EXTEND_TIME",
          beforeEndsAt: liveAttempt.endsAt,
          afterEndsAt: new Date(liveAttempt.endsAt.getTime() + 5 * MINUTE),
          extraMinutes: 5,
          reason: "Demo proctor extension for a brief connectivity interruption",
        },
      });
      // A-21: student self-service sitting correction ticket.
      await (tx as any).examSittingCorrectionRequest.create({
        data: {
          schoolId: school.id,
          examId,
          studentId: liveStudent.id,
          errorCode: "WINDOW_CLOSED",
          details: JSON.stringify({ sittingStart, windowEnd }),
          reason: "Demo ticket: my admit card link opens before the scheduled sitting window.",
          status: "PENDING",
        },
      });
      await tx.examAttemptResetRequest.create({
        data: {
          schoolId: school.id,
          examId,
          attemptId: liveAttempt.id,
          requestedBy: proctorId || actorId,
          reason: "Connectivity loss during the demo attempt; requesting a proctor-approved reset.",
          penaltyPoints: 1,
          status: "PENDING",
        },
      });
    }

    await tx.examScoreAppeal.create({
      data: {
        schoolId: school.id,
        examId,
        attemptId: submittedAttempt.id,
        studentId: submittedStudent.id,
        reason: "Please re-check question 2; I believe my answer was marked incorrectly.",
        status: "PENDING",
      },
    });
    // A-23: audited essay mark change (returned to pending for a second reviewer).
    await (tx as any).examAnswerMarkAudit.create({
      data: {
        schoolId: school.id,
        examId,
        attemptId: submittedAttempt.id,
        questionId: qId(5),
        actorId: reviewerId,
        beforePointsAwarded: 2,
        afterPointsAwarded: null,
        reason: "Demo re-mark: returned to pending for a second reviewer",
      },
    });

    // --- gradebook + release visibility (A-08 / A-25 / A-26 / A-27 / F-07) -
    const schoolYearId = `demo-${codeTag.toLowerCase()}-year`;
    const gradeClassId = classId || `demo-${codeTag.toLowerCase()}-class`;
    await tx.gradeEntry.create({
      data: {
        schoolId: school.id,
        studentId: submittedStudent.id,
        classId: gradeClassId,
        subjectId: classroom?.subjectId || "demo-science",
        examId,
        schoolYearId,
        score: 4,
        status: "RELEASED",
        enteredBy: authorId,
        feedback: "Demo grade released to the family",
      },
    });
    if (liveStudent) {
      await tx.gradeEntry.create({
        data: {
          schoolId: school.id,
          studentId: liveStudent.id,
          classId: gradeClassId,
          subjectId: classroom?.subjectId || "demo-science",
          examId,
          schoolYearId,
          score: null,
          status: "ACCEPTED",
          enteredBy: authorId,
        },
      });
    }
    await (tx as any).gradeScopeRelease.create({
      data: {
        schoolId: school.id,
        scopeType: "EXAM",
        scopeId: examId,
        classId: gradeClassId,
        status: "RELEASED",
        excludedStudentIds: liveStudent ? [liveStudent.id] : [],
        reason: "Demo grade release (excludes the in-progress student)",
        releasedById: actorId,
      },
    });

    // --- archived exam + QR verification (A-10 / F-01 / F-05 / A-28) -------
    await tx.exam.create({
      data: {
        id: archivedExamId,
        schoolId: school.id,
        title: "Demo Archived Exam · Previous Term",
        startDate: new Date(shippedAt.getTime() - 10 * DAY),
        endDate: shippedAt,
        gradeSubmissionDeadline: new Date(shippedAt.getTime() + 2 * DAY),
        duration: 60,
        status: "ARCHIVED",
        isOnline: false,
        deliveryMode: "OFFLINE",
        paperStatus: "APPROVED",
        isGradesReleased: true,
        releasedAt: shippedAt,
        releasedById: actorId,
        archivedAt: shippedAt,
        archivedById: actorId,
        classId,
      },
    });
    const verificationRows = [
      {
        code: activeCode,
        examId,
        payloadHash: activeHash,
        expiresAt: new Date(now.getTime() + QR_TTL_DAYS * DAY),
        revokedAt: null,
      },
      {
        code: expiredCode,
        examId,
        payloadHash: canonicalPayloadHash({
          schoolId: school.id,
          studentId: submittedStudent.id,
          examId,
          assessmentIds: [],
        }),
        expiresAt: new Date(now.getTime() - DAY),
        revokedAt: null,
      },
      {
        code: archivedCode,
        examId: archivedExamId,
        payloadHash: archivedHash,
        expiresAt: new Date(now.getTime() + QR_TTL_DAYS * DAY),
        revokedAt: null,
      },
    ];
    for (const row of verificationRows) {
      await (tx as any).gradeSheetVerification.create({
        data: {
          ...row,
          schoolId: school.id,
          studentId: submittedStudent.id,
          assessmentIds: "[]",
          issuedBy: actorId,
        },
      });
    }
    await (tx as any).gradeSheetArtifact.create({
      data: {
        schoolId: school.id,
        studentId: submittedStudent.id,
        examId,
        assessmentIds: "[]",
        documentType: "GRADESHEET",
        payloadHash: activeHash,
        pdfObjectKey: `gradesheet-artifacts/${school.id}/${activeCode}/GRADESHEET-demo.pdf`,
        sha256: pdfHash,
        renderedById: actorId,
        verificationCode: activeCode,
      },
    });

    // --- question bank: private by default + explicit key sharing (A-07) ---
    const bankChoices = [
      { label: "A", text: "Mitochondria", correct: true },
      { label: "B", text: "Ribosome", correct: false },
      { label: "C", text: "Nucleus", correct: false },
      { label: "D", text: "Cell wall", correct: false },
    ];
    await (tx as any).questionBankItem.upsert({
      where: { id: bankItemId },
      update: {
        prompt: "Which organelle produces most of the cell's ATP?",
        points: 1,
        visibility: "PRIVATE",
        keySharingConfirmedBy: authorId,
        keySharingConfirmedAt: now,
        choices: {
          deleteMany: {},
          create: bankChoices.map((choice, index) => ({
            schoolId: school.id,
            label: choice.label,
            text: choice.text,
            isCorrect: choice.correct,
            orderIndex: index,
          })),
        },
      },
      create: {
        id: bankItemId,
        schoolId: school.id,
        type: "MULTIPLE_CHOICE",
        prompt: "Which organelle produces most of the cell's ATP?",
        points: 1,
        topic: "Cell biology",
        tags: "demo,biology",
        difficulty: 2,
        visibility: "PRIVATE",
        keySharingConfirmedBy: authorId,
        keySharingConfirmedAt: now,
        createdBy: authorId,
        choices: {
          create: bankChoices.map((choice, index) => ({
            schoolId: school.id,
            label: choice.label,
            text: choice.text,
            isCorrect: choice.correct,
            orderIndex: index,
          })),
        },
      },
    });
    await (tx as any).questionBankItem.create({
      data: {
        id: privateBankItemId,
        schoolId: school.id,
        type: "ESSAY",
        prompt: "Compare aerobic and anaerobic respiration in two sentences.",
        points: 4,
        visibility: "PRIVATE",
        createdBy: authorId,
      },
    });

    // --- durable live-event outbox (A-24 / F-06) ---------------------------
    const eventRows = [
      {
        eventId: schoolUuid(school.id, "outbox-dispatched"),
        eventType: "attempt.started",
        dispatchedAt: now,
        payload: {
          type: "attempt.started",
          eventId: schoolUuid(school.id, "outbox-dispatched"),
          schoolId: school.id,
          payload: {
            examId,
            attemptId: submittedAttempt.id,
            studentId: submittedStudent.id,
            startedAt: submittedAt,
          },
        },
      },
      {
        eventId: schoolUuid(school.id, "outbox-pending"),
        eventType: "attempt.violation",
        dispatchedAt: null,
        payload: {
          type: "attempt.violation",
          eventId: schoolUuid(school.id, "outbox-pending"),
          schoolId: school.id,
          payload: {
            examId,
            attemptId: liveAttemptId || submittedAttempt.id,
            violationCount: 1,
            detail: "Demo outbox replay event",
          },
        },
      },
    ];
    for (const event of eventRows) {
      await (tx as any).examLiveEventOutbox.create({
        data: {
          schoolId: school.id,
          examId,
          eventType: event.eventType,
          eventId: event.eventId,
          payload: JSON.stringify(event.payload),
          dispatchedAt: event.dispatchedAt,
        },
      });
    }

    // --- tracked notification delivery (A-25 / A-30 / F-06) ----------------
    const notificationRows: Array<{
      userId: string;
      eventKey: string;
      entityType: string;
      entityId: string;
      status: string;
    }> = [];
    for (const user of [actorId, authorId, reviewerId].filter(Boolean)) {
      notificationRows.push({
        userId: user,
        eventKey: "DEMO_EXAM_PAPER_APPROVED",
        entityType: "EXAM",
        entityId: examId,
        status: "SENT",
      });
    }
    for (const user of [submittedStudent.id, parentId].filter(Boolean) as string[]) {
      notificationRows.push({
        userId: user,
        eventKey: "DEMO_GRADE_SCOPE_RELEASE",
        entityType: "GRADE_SCOPE_RELEASE",
        entityId: examId,
        status: "SENT",
      });
    }
    if (liveStudent) {
      notificationRows.push({
        userId: liveStudent.id,
        eventKey: "DEMO_EXAM_ADMIT_CARD_ISSUED",
        entityType: "EXAM_SEAT_ALLOCATION",
        entityId: examId,
        status: "FAILED",
      });
    }
    const uniqueNotifications = [...new Map(notificationRows.map((r) => [`${r.userId}|${r.eventKey}`, r])).values()];
    for (const row of uniqueNotifications) {
      await (tx as any).notificationDeliveryLog.create({
        data: {
          ...row,
          schoolId: school.id,
          attempts: row.status === "FAILED" ? 1 : 1,
          lastError: row.status === "FAILED" ? "Demo comms outage (eligible for hourly retry)" : null,
          payload: JSON.stringify({
            schoolId: school.id,
            userId: row.userId,
            eventKey: row.eventKey,
            title: "Demo exam notification",
            body: "Seeded for notification delivery and retry testing.",
            entityType: row.entityType,
            entityId: row.entityId,
          }),
        },
      });
    }
  }, { timeout: 60_000 });

  return {
    schoolId: school.id,
    examId,
    archivedExamId,
    scheduleId,
    activeCode,
    expiredCode,
    archivedCode,
    demoToken,
    expiresAt,
    questions: questions.length,
    maxScore,
    seats: seated.length,
    persona: {
      admins: admins.map((u) => u.id),
      principals: leaders.map((u) => u.id),
      itAdmins: itAdmins.map((u) => u.id),
      teachers: teachers.map((u) => u.id),
      students: students.map((u) => u.id),
      parents: parents.map((u) => u.id),
    },
  };
}

/** CLI entrypoint used by `npm run seed:demo` and the container entrypoint. */
export async function runDemoExamSeedCli() {
  if (process.env.SEED_DEMO !== "true") {
    console.log("[academic-seed] SEED_DEMO is not true; skipping the demo online exam.");
    return;
  }
  const school = await resolveDemoSchool();
  const result = await seedDemoExamForSchool(school, getCliPrisma());
  console.log("");
  console.log("[academic-seed] Full demo exam experience ready");
  console.log(`  school:    ${school.name} (${school.id})`);
  console.log(`  exam:      ${result.examId} (${result.questions} questions, ${result.maxScore} points)`);
  console.log(`  archived:  ${result.archivedExamId} (QR metadata preserved)`);
  console.log(`  sitting:   ${result.scheduleId} at ${VENUE_NAME} (${result.seats} seats)`);
  console.log(`  QR codes:  ${result.activeCode} (valid), ${result.expiredCode} (expired), ${result.archivedCode} (archived exam)`);
  console.log(`  personas:  ${Object.entries(result.persona).map(([role, ids]) => `${role}=${ids.length}`).join(", ")}`);
  console.log(`  demo link: /${school.slug}/online-exams/demo#${result.demoToken}`);
  console.log(`  expires:   ${result.expiresAt}`);
  console.log("");
}
