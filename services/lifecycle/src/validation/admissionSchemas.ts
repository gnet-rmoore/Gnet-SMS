/**
 * Request schemas for the admission routes (A-01).
 *
 * Known fields are typed and capped; unknown ones still pass (the service owns
 * the full vocabulary) but every string/array is length-bounded so a huge or
 * deeply wrong payload is rejected before it reaches the service.
 */
import { z } from "zod";

const MAX_TEXT = 5000;
const MAX_ARRAY = 200;

const boundCheck = (value: Record<string, unknown>, ctx: z.RefinementCtx) => {
  for (const [key, val] of Object.entries(value || {})) {
    if (typeof val === "string" && val.length > MAX_TEXT) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${key} is too long`, path: [key] });
    }
    if (Array.isArray(val) && val.length > MAX_ARRAY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${key} has too many items`,
        path: [key],
      });
    }
  }
};

const shortText = z.string().max(200);
const email = z.string().trim().email().max(254);
/** Forms often send "" (or spaces) for an untouched email: treat it as absent. */
const emailOrEmpty = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.union([z.literal(""), email])
);
const id = z.string().max(64);

/** Guardian contacts arrive as plain emails or { email, role } objects. */
const parentEmailEntry = z.union([
  emailOrEmpty,
  z
    .object({
      email: emailOrEmpty,
      role: z.string().max(32).optional(),
    })
    .passthrough(),
]);

const applicationFields = {
  studentName: shortText.nullable(),
  gradeLevelId: id.nullable(),
  parentName: shortText.nullable(),
  parentEmail: emailOrEmpty.nullable(),
  parentEmails: z.array(parentEmailEntry).max(5),
  parentPhone: z.string().max(32).nullable(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).or(z.literal("")).nullable(),
  dob: z.string().max(32).nullable(),
  address: z.string().max(500).nullable(),
  notes: z.union([z.string().max(5000), z.record(z.string(), z.unknown())]).nullable(),
  classroomId: id.nullable(),
  divisionId: id.nullable(),
  previousSchool: shortText.nullable(),
  studentIdNumber: z.string().max(64).nullable(),
};

const applicationObject = z.object(applicationFields).partial();

export const admissionCreateSchema = applicationObject
  .passthrough()
  .superRefine(boundCheck);

export const admissionPatchSchema = applicationObject
  .passthrough()
  .superRefine(boundCheck);

export const admissionTransitionSchema = z
  .object({
    to: z.string().min(1).max(40),
    reason: z.string().max(1000).optional(),
  })
  .passthrough();

export const admissionEnrollSchema = z
  .object({
    classroomId: id.optional(),
    waiveFee: z.boolean().optional(),
    waiveDocs: z.boolean().optional(),
    waiveEntrance: z.boolean().optional(),
    force: z.boolean().optional(),
    reason: z.string().max(1000).optional(),
  })
  .passthrough();

export const admissionDocumentSchema = z
  .object({
    docType: z.string().min(1).max(64),
    fileName: z.string().max(255).optional(),
    fileUrl: z.string().max(2000).optional(),
    storageKey: z.string().max(500).optional(),
    mimeType: z.string().max(120).optional(),
    sizeBytes: z.number().nonnegative().optional(),
    status: z.string().max(32).optional(),
    notes: z.string().max(1000).optional(),
  })
  .passthrough();

export const admissionDocumentReviewSchema = z
  .object({
    status: z.enum(["APPROVED", "REJECTED"]),
    reason: z.string().max(1000).optional(),
  })
  .passthrough();

export const admissionEntranceCompleteSchema = z
  .object({
    entranceResult: z.string().min(1).max(40),
    admissionDecision: z.string().min(1).max(40),
    entranceNotes: z.string().min(10).max(5000),
  })
  .passthrough();

export const admissionEntranceFeeSchema = z
  .object({
    amount: z.coerce.number().positive().max(1_000_000),
  })
  .passthrough();

export const admissionWithdrawSchema = z
  .object({
    reason: z.string().max(1000).optional(),
  })
  .passthrough();
