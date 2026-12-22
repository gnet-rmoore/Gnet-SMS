import prisma from "../lib/prisma";
import { getIdentitySchool } from "../lib/identityClient";
import {
  canSelfScheduleEntrance,
  isEntranceSlotWithinPolicy,
  parseAdmissionPolicy,
  type AdmissionEntranceSlot,
  type AdmissionPolicy,
} from "../domain/admissionPolicy";
import {
  buildStatusUrl,
  normalizeParentEmails,
  sendEntranceScheduledEmail,
  type ParentEmailRecipient,
} from "../lib/applicationEmail";
import { notifyEntranceChange } from "../lib/admissionNotifications";
import { createStatusToken } from "../lib/tokenSigning";
import { resolveVerifiedEntranceApplication } from "./emailVerificationService";

function parseParentContacts(rows: unknown): ParentEmailRecipient[] {
  return normalizeParentEmails(rows);
}

async function loadPolicy(schoolId: string): Promise<AdmissionPolicy> {
  const school = await getIdentitySchool(schoolId);
  return parseAdmissionPolicy(school?.admissionPolicy);
}

function slotClosed(policy: AdmissionPolicy): boolean {
  if (!policy.entranceSchedulingEnabled) return true;
  if (!policy.entranceBookingDeadline) return false;
  const deadline = new Date(policy.entranceBookingDeadline);
  return !Number.isNaN(deadline.getTime()) && deadline.getTime() < Date.now();
}

function canReschedule(policy: AdmissionPolicy, scheduledAt: Date | null): boolean {
  if (!policy.entranceSchedulingEnabled || slotClosed(policy)) return false;
  if (!scheduledAt) return true;
  const cutoff = Number(policy.entranceRescheduleCutoffHours);
  if (!Number.isFinite(cutoff) || cutoff < 0) return true;
  const deadline = new Date(scheduledAt.getTime() - cutoff * 60 * 60 * 1000);
  return Date.now() <= deadline.getTime();
}

/** Entrance mutations only make sense while the application is still in the funnel. */
const ENTRANCE_ACTIVE_STATUSES = [
  "PENDING",
  "UNDER_REVIEW",
  "WAITLISTED",
  "APPROVED",
  "FEE_PENDING",
  "DOCS_PENDING",
];

function assertEntranceMutable(app: { status?: string | null; entranceStatus?: string | null; entranceCompletedAt?: Date | null }) {
  const status = String(app.status || "").toUpperCase();
  if (!ENTRANCE_ACTIVE_STATUSES.includes(status)) {
    throw Object.assign(new Error("This application no longer accepts entrance changes"), {
      status: 409,
      code: "ENTRANCE_APPLICATION_CLOSED",
    });
  }
  if (
    String(app.entranceStatus || "").toUpperCase() === "COMPLETED" ||
    app.entranceCompletedAt
  ) {
    throw Object.assign(new Error("Your entrance has already been recorded"), {
      status: 409,
      code: "ENTRANCE_ALREADY_COMPLETED",
    });
  }
}

function maxReschedules(): number {
  const raw = Number(process.env.ENTRANCE_MAX_RESCHEDULES);
  return Number.isFinite(raw) && raw >= 0 ? raw : 3;
}

function slotBookable(policy: AdmissionPolicy, slot: AdmissionEntranceSlot): boolean {
  const start = new Date(slot.startAt);
  const mode = slot.mode === "ONLINE" ? "ONLINE" : "ON_CAMPUS";
  const modeEnabled =
    mode === "ONLINE" ? policy.entranceOnlineEnabled : policy.entranceOnCampusEnabled;
  return (
    modeEnabled &&
    isEntranceSlotWithinPolicy(policy, slot) &&
    !Number.isNaN(start.getTime()) &&
    start.getTime() > Date.now()
  );
}

function availabilityFor(policy: AdmissionPolicy) {
  return {
    from: policy.entranceAvailableFrom,
    to: policy.entranceAvailableTo,
    weekdays: policy.entranceAvailableWeekdays,
    note: policy.entranceAvailabilityNote,
  };
}

function assertSlotBookable(policy: AdmissionPolicy, slot: AdmissionEntranceSlot) {
  const mode = slot.mode === "ONLINE" ? "ONLINE" : "ON_CAMPUS";
  const delivery = slot.delivery === "PAPER" ? "PAPER" : "CBT";
  if (mode === "ONLINE" && delivery === "PAPER") {
    throw Object.assign(new Error("A remote entrance cannot be delivered on paper"), {
      status: 409,
      code: "ENTRANCE_DELIVERY_INVALID",
    });
  }
  if (mode === "ONLINE" && !policy.entranceOnlineEnabled) {
    throw Object.assign(new Error("Online entrance is not available at this school"), {
      status: 409,
      code: "ENTRANCE_MODE_DISABLED",
    });
  }
  if (mode === "ON_CAMPUS" && !policy.entranceOnCampusEnabled) {
    throw Object.assign(new Error("On-campus entrance is not available at this school"), {
      status: 409,
      code: "ENTRANCE_MODE_DISABLED",
    });
  }
  if (mode === "ONLINE" && !String(slot.joinUrl || "").trim()) {
    throw Object.assign(new Error("This online slot has no meeting link yet. Contact the school."), {
      status: 409,
      code: "ENTRANCE_JOIN_URL_MISSING",
    });
  }
  if (!isEntranceSlotWithinPolicy(policy, slot)) {
    throw Object.assign(
      new Error("This entrance date is outside the school's available dates. Please contact the school."),
      { status: 409, code: "ENTRANCE_OUTSIDE_AVAILABILITY" }
    );
  }
  const start = new Date(slot.startAt);
  if (Number.isNaN(start.getTime()) || start.getTime() <= Date.now()) {
    throw Object.assign(new Error("This entrance date has already passed. Please choose another date."), {
      status: 409,
      code: "ENTRANCE_SLOT_PAST",
    });
  }
}

async function occupancyBySlot(schoolId: string) {
  const rows = await prisma.admissionApplication.groupBy({
    by: ["entranceSlotId"],
    where: {
      schoolId,
      entranceSlotId: { not: null },
      // Terminal/completed applications do not hold a future seat.
      status: { notIn: ["WITHDRAWN", "REJECTED", "ENROLLED"] },
      entranceCompletedAt: null,
    },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.entranceSlotId as string, r._count._all]));
}

async function serializeSlots(
  schoolId: string,
  slots: AdmissionEntranceSlot[],
  policy: AdmissionPolicy,
  bookedSlotId?: string | null
) {
  const occupied = await occupancyBySlot(schoolId);
  return slots.filter((slot) => slotBookable(policy, slot)).map((slot) => {
    const count = occupied.get(slot.id) || 0;
    const mode = slot.mode === "ONLINE" ? "ONLINE" : "ON_CAMPUS";
    return {
      id: slot.id,
      startAt: slot.startAt,
      endAt: slot.endAt,
      mode,
      delivery: slot.delivery === "PAPER" ? "PAPER" : "CBT",
      location: mode === "ONLINE" ? "" : slot.location || "",
      instructions: slot.instructions || "",
      // The meeting link is never public before the applicant has booked that slot.
      joinUrl: mode === "ONLINE" && slot.id === bookedSlotId ? slot.joinUrl || null : null,
      capacity: slot.capacity,
      seatsLeft: Math.max(0, slot.capacity - count),
    };
  });
}

async function bookingFor(
  app: { entranceSlotId: string | null; entranceScheduledAt: Date | null; entranceLocation: string | null },
  slots: Array<{ id: string; startAt: string; endAt: string; location: string; mode?: string; joinUrl?: string | null }>
) {
  if (!app.entranceSlotId) return null;
  const slot = slots.find((s) => s.id === app.entranceSlotId);
  const mode = slot?.mode === "ONLINE" ? "ONLINE" : "ON_CAMPUS";
  return {
    slotId: app.entranceSlotId,
    startAt: slot?.startAt || (app.entranceScheduledAt ? app.entranceScheduledAt.toISOString() : ""),
    endAt: slot?.endAt || "",
    mode,
    joinUrl: mode === "ONLINE" ? slot?.joinUrl || null : null,
    location: mode === "ONLINE" ? "" : app.entranceLocation || slot?.location || "",
  };
}

async function resolveByToken(rawToken: string) {
  const token = String(rawToken || "").trim();
  if (!token) throw Object.assign(new Error("Not found"), { status: 404 });
  const resolved = await resolveVerifiedEntranceApplication(token);
  if (resolved.expiresAt && resolved.expiresAt.getTime() < Date.now()) {
    throw Object.assign(new Error("Enrollment link has expired. Contact the school."), {
      status: 410,
      code: "ENTRANCE_LINK_EXPIRED",
    });
  }
  return resolved;
}

async function afterBookingChange(app: any, action: "BOOKED" | "RESCHEDULED" | "CANCELLED", slot?: AdmissionEntranceSlot) {
  const school = await getIdentitySchool(app.schoolId);
  const slug = school?.slug || app.schoolId;
  const parents = parseParentContacts(app.parentContacts);
  const recipients = parents.length
    ? parents
    : app.parentEmail
      ? [{ email: app.parentEmail, role: "GUARDIAN" as const }]
      : [];
  if (slot && recipients.length) {
    const mode = slot.mode === "ONLINE" ? "ONLINE" : "ON_CAMPUS";
    void sendEntranceScheduledEmail({
      slug,
      locale: school?.defaultLocale || null,
      recipients,
      application: {
        applicationNumber: app.applicationNumber,
        studentName: app.studentName,
        schoolName: school?.name || "School",
        dateTime: `${new Date(slot.startAt).toLocaleString()} - ${new Date(slot.endAt).toLocaleTimeString()}`,
        location:
          mode === "ONLINE"
            ? `Online${slot.joinUrl ? ` - ${slot.joinUrl}` : ""}`
            : slot.location || "School campus",
      },
    });
  }
  void notifyEntranceChange(
    {
      id: app.id,
      schoolId: app.schoolId,
      studentName: app.studentName,
      applicationNumber: app.applicationNumber,
      studentUserId: app.studentUserId,
      parentContacts: parents,
      parentEmail: app.parentEmail,
    },
    action,
    slot
      ? {
          dateTime: new Date(slot.startAt).toLocaleString(),
          location: slot.location || "",
        }
      : {}
  );
}

export const entranceService = {
  async getPublicEntrance(rawToken: string) {
    const { app } = await resolveByToken(rawToken);
    const school = await getIdentitySchool(app.schoolId);
    if (!school) throw Object.assign(new Error("School not found"), { status: 404 });
    const policy = await loadPolicy(app.schoolId);
    if (!policy.entranceSchedulingEnabled) {
      throw Object.assign(new Error("Entrance scheduling is not enabled"), {
        status: 404,
        code: "ENTRANCE_DISABLED",
      });
    }
    const slots = await serializeSlots(app.schoolId, policy.entranceSlots, policy, app.entranceSlotId);
    return {
      schoolName: school.name,
      studentName: app.studentName,
      gradeLevelName: app.gradeLevelName,
      deadline: policy.entranceBookingDeadline,
      availability: availabilityFor(policy),
      modes: {
        onCampus: policy.entranceOnCampusEnabled,
        online: policy.entranceOnlineEnabled,
      },
      canReschedule: canReschedule(policy, app.entranceScheduledAt),
      booking: await bookingFor(app, slots),
      slots,
      statusUrl: buildStatusUrl(
        school.slug || app.schoolId,
        createStatusToken(app.id, { epoch: Number(app.statusTokenEpoch) || 0 })
      ),
    };
  },

  async reschedule(rawToken: string, slotId: string, action: "BOOK" | "RESCHEDULE") {
    const token = String(rawToken || "").trim();
    if (!token) throw Object.assign(new Error("Not found"), { status: 404 });
    const { app: preliminary, expiresAt } = await resolveByToken(token);
    assertEntranceMutable(preliminary);
    const policy = await loadPolicy(preliminary.schoolId);
    // A school can reserve entrance scheduling for the registrar (A-03).
    if (!canSelfScheduleEntrance(policy)) {
      throw Object.assign(
        new Error(
          "Entrance scheduling is handled by the school office. Contact the school to book your entrance."
        ),
        { status: 403, code: "ENTRANCE_SCHEDULING_STAFF_ONLY" }
      );
    }
    const slot = policy.entranceSlots.find((s) => s.id === String(slotId || ""));
    if (!slot) throw Object.assign(new Error("Entrance slot not found"), { status: 404 });
    assertSlotBookable(policy, slot);
    if (slotClosed(policy)) {
      throw Object.assign(new Error("Entrance booking deadline has passed"), {
        status: 409,
        code: "ENTRANCE_BOOKING_CLOSED",
      });
    }
    if (!canReschedule(policy, preliminary.entranceScheduledAt)) {
      throw Object.assign(new Error("This appointment can no longer be changed"), {
        status: 409,
        code: "ENTRANCE_RESCHEDULE_CUTOFF",
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${
        "entrance-slot:" + preliminary.schoolId + ":" + slot.id
      }))`;
      const app = await tx.admissionApplication.findUnique({
        where: { id: preliminary.id },
      });
      if (!app) throw Object.assign(new Error("Not found"), { status: 404 });
      assertEntranceMutable(app);
      if (expiresAt && expiresAt.getTime() < Date.now()) {
        throw Object.assign(new Error("Enrollment link has expired. Contact the school."), {
          status: 410,
          code: "ENTRANCE_LINK_EXPIRED",
        });
      }
      if (!canReschedule(policy, app.entranceScheduledAt)) {
        throw Object.assign(new Error("This appointment can no longer be changed"), {
          status: 409,
          code: "ENTRANCE_RESCHEDULE_CUTOFF",
        });
      }
      if (
        app.entranceSlotId &&
        app.entranceSlotId !== slot.id &&
        app.entranceRescheduleCount >= maxReschedules()
      ) {
        throw Object.assign(new Error("This appointment has reached its reschedule limit"), {
          status: 409,
          code: "ENTRANCE_RESCHEDULE_LIMIT",
        });
      }
      if (app.entranceSlotId !== slot.id) {
        const occupied = await tx.admissionApplication.count({
          where: {
            schoolId: app.schoolId,
            entranceSlotId: slot.id,
            status: { notIn: ["WITHDRAWN", "REJECTED", "ENROLLED"] },
            entranceCompletedAt: null,
          },
        });
        if (occupied >= slot.capacity) {
          throw Object.assign(new Error("This entrance slot is full"), {
            status: 409,
            code: "ENTRANCE_SLOT_FULL",
          });
        }
      }
      return tx.admissionApplication.update({
        where: { id: app.id },
        data: {
          entranceSlotId: slot.id,
          entranceScheduledAt: new Date(slot.startAt),
          entranceLocation: slot.mode === "ONLINE" ? "" : slot.location || "",
          entranceStatus: "BOOKED",
          entranceNotes: slot.instructions || null,
          entranceDeliveryMode: slot.delivery === "PAPER" ? "PAPER" : "CBT",
          // Any change of slot needs a fresh school approval.
          entranceApprovalStatus:
            app.entranceSlotId === slot.id && app.entranceApprovalStatus === "APPROVED"
              ? "APPROVED"
              : "REQUESTED",
          entranceApprovedBy:
            app.entranceSlotId === slot.id ? app.entranceApprovedBy : null,
          entranceApprovedAt:
            app.entranceSlotId === slot.id ? app.entranceApprovedAt : null,
          entranceDeclineReason: null,
          entranceRescheduleCount:
            app.entranceSlotId && app.entranceSlotId !== slot.id
              ? { increment: 1 }
              : app.entranceRescheduleCount,
        },
      });
    });

    const slots = await serializeSlots(updated.schoolId, policy.entranceSlots, policy, updated.entranceSlotId);
    await afterBookingChange(updated, action === "BOOK" ? "BOOKED" : "RESCHEDULED", slot);
    return {
      ok: true,
      booking: await bookingFor(updated, slots),
      slots,
      availability: availabilityFor(policy),
      canReschedule: canReschedule(policy, updated.entranceScheduledAt),
    };
  },

  async cancel(rawToken: string) {
    const { app: preliminary } = await resolveByToken(rawToken);
    assertEntranceMutable(preliminary);
    const policy = await loadPolicy(preliminary.schoolId);
    if (!preliminary.entranceSlotId) {
      throw Object.assign(new Error("No entrance appointment to cancel"), {
        status: 409,
        code: "ENTRANCE_NO_BOOKING",
      });
    }
    if (!canReschedule(policy, preliminary.entranceScheduledAt)) {
      throw Object.assign(new Error("This appointment can no longer be changed"), {
        status: 409,
        code: "ENTRANCE_RESCHEDULE_CUTOFF",
      });
    }
    const slot = policy.entranceSlots.find((s) => s.id === preliminary.entranceSlotId);
    const cleared = await prisma.admissionApplication.updateMany({
      where: { id: preliminary.id, entranceSlotId: { not: null } },
      data: {
        entranceSlotId: null,
        entranceScheduledAt: null,
        entranceLocation: null,
        entranceNotes: null,
        entranceStatus: "NOT_SCHEDULED",
        entranceApprovalStatus: "NONE",
        entranceApprovedBy: null,
        entranceApprovedAt: null,
        entranceDeclineReason: null,
        entranceDeliveryMode: null,
      },
    });
    if (cleared.count === 0) {
      throw Object.assign(new Error("No entrance appointment to cancel"), {
        status: 409,
        code: "ENTRANCE_NO_BOOKING",
      });
    }
    const updated = await prisma.admissionApplication.findUnique({ where: { id: preliminary.id } });
    if (!updated) throw Object.assign(new Error("Not found"), { status: 404 });
    const slots = await serializeSlots(updated.schoolId, policy.entranceSlots, policy);
    await afterBookingChange(updated, "CANCELLED", slot);
    return {
      ok: true,
      booking: null,
      slots,
      availability: availabilityFor(policy),
      canReschedule: canReschedule(policy, null),
    };
  },

  async publicSummary(app: any, policy: AdmissionPolicy) {
    const slots = await serializeSlots(app.schoolId, policy.entranceSlots, policy, app.entranceSlotId);
    return {
      enabled: policy.entranceSchedulingEnabled && !slotClosed(policy),
      status: app.entranceStatus || (app.entranceSlotId ? "BOOKED" : "NOT_SCHEDULED"),
      deadline: policy.entranceBookingDeadline,
      availability: availabilityFor(policy),
      modes: {
        onCampus: policy.entranceOnCampusEnabled,
        online: policy.entranceOnlineEnabled,
      },
      canReschedule: canReschedule(policy, app.entranceScheduledAt),
      booking: await bookingFor(app, slots),
      slots,
    };
  },
};
