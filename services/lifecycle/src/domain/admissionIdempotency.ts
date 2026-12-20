import { withoutSensitiveKeys } from "../lib/redaction";

/**
 * Idempotent admission mutations (A-04) — pure orchestration with an
 * injectable store so it can be tested without a database.
 *
 * The first request with a given `(applicationId, action, idempotencyKey)`
 * executes and stores a sanitized result; retries replay that result instead
 * of mutating again. A retry that arrives while the first request is still
 * running gets a 409 rather than double-applying the mutation; after
 * IDEMPOTENCY_STALE_CLAIM_MS it takes the abandoned claim over.
 */

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * A claim without a stored result older than this is treated as abandoned by a
 * crashed request and may be taken over. Mutations are CAS-guarded, so running
 * one again is safe; a permanent 409 would strand the retry forever.
 */
export const IDEMPOTENCY_STALE_CLAIM_MS = 5 * 60 * 1000;

export type IdempotencyRecord = {
  id: string;
  applicationId: string;
  action: string;
  idempotencyKey: string;
  resultJson: unknown;
  /** Claim time, used to detect abandoned in-progress rows. */
  createdAt?: Date | string;
};

export type IdempotencyStore = {
  find(applicationId: string, action: string, key: string): Promise<IdempotencyRecord | null>;
  create(input: {
    schoolId: string;
    applicationId: string;
    action: string;
    idempotencyKey: string;
  }): Promise<IdempotencyRecord>;
  complete(id: string, resultJson: unknown): Promise<void>;
  release(id: string): Promise<void>;
  prune?(applicationId: string, olderThan: Date): Promise<void>;
};

/** Never persist credentials or tokens for replay. */
export function sanitizeIdempotentResult<T>(result: T): T {
  if (result == null || typeof result !== "object") return result;
  const clean = withoutSensitiveKeys(result as Record<string, any>);
  if ("credentials" in clean) clean.credentials = null;
  return clean as T;
}

function inProgressError() {
  return Object.assign(new Error("This request is already in progress"), {
    status: 409,
    code: "IDEMPOTENCY_IN_PROGRESS",
  });
}

function replay<T>(record: IdempotencyRecord, key: string): T {
  const stored = record.resultJson;
  // Never spread a primitive/array into a bogus object.
  if (stored == null || typeof stored !== "object" || Array.isArray(stored)) {
    return stored as T;
  }
  return {
    ...(stored as Record<string, any>),
    idempotent: true,
    idempotencyKey: key,
  } as T;
}

export async function withAdmissionIdempotency<T>(input: {
  schoolId: string;
  applicationId: string;
  action: string;
  key?: string | null;
  execute: () => Promise<T>;
  store: IdempotencyStore;
}): Promise<T> {
  const key = String(input.key || "").trim();
  if (!key) return input.execute();
  const { store } = input;

  await store.prune?.(input.applicationId, new Date(Date.now() - IDEMPOTENCY_TTL_MS));

  const existing = await store.find(input.applicationId, input.action, key);
  if (existing?.resultJson != null) return replay<T>(existing, key);

  let claim: IdempotencyRecord;
  if (existing) {
    const claimedAt = existing.createdAt ? new Date(existing.createdAt).getTime() : NaN;
    if (
      !Number.isFinite(claimedAt) ||
      Date.now() - claimedAt < IDEMPOTENCY_STALE_CLAIM_MS
    ) {
      throw inProgressError();
    }
    // Stale claim from a crashed request: take it over and re-run.
    claim = existing;
  } else {
    try {
      claim = await store.create({
        schoolId: input.schoolId,
        applicationId: input.applicationId,
        action: input.action,
        idempotencyKey: key,
      });
    } catch (err: any) {
      if (err?.code === "P2002") {
        // Another request claimed the key between our find and create.
        const winner = await store.find(input.applicationId, input.action, key);
        if (winner?.resultJson != null) return replay<T>(winner, key);
        throw inProgressError();
      }
      throw err;
    }
  }

  let result: T;
  try {
    result = await input.execute();
  } catch (err) {
    // The mutation failed: let a retry try again instead of replaying an error.
    await store.release(claim.id);
    throw err;
  }
  try {
    await store.complete(claim.id, sanitizeIdempotentResult(result));
  } catch (err: any) {
    // The mutation succeeded; never fail the request over replay bookkeeping.
    // Releasing keeps a later retry possible (the mutation is CAS-guarded).
    await store.release(claim.id).catch(() => undefined);
    console.warn("[lifecycle] idempotency result store failed:", err?.message || err);
  }
  return result;
}
