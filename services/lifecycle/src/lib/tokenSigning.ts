import crypto from "node:crypto";

const DEV_TOKEN_SECRET = "dev-only-admission-token-secret";
const CHECKOUT_TOKEN_TTL_MS = 30 * 60_000;

type TokenKey = { kid: string; secret: string };

function keyId(secret: string): string {
  return crypto.createHash("sha256").update(secret).digest("hex").slice(0, 12);
}

/**
 * Current and previous signing keys.
 *
 * `CHECKOUT_TOKEN_SECRET` is the dedicated user-facing secret; the internal
 * service token is only a legacy fallback and is never used in production.
 * During rotation the previous secret stays accepted because every token
 * carries the key id (`kid`).
 */
function tokenKeys(): { current: TokenKey; previous: TokenKey | null } {
  const dedicated = process.env.CHECKOUT_TOKEN_SECRET?.trim();
  const legacy = process.env.APPLICATION_TOKEN_SECRET?.trim();
  let currentSecret = dedicated || legacy;
  if (process.env.NODE_ENV === "production" && !currentSecret) {
    throw new Error("CHECKOUT_TOKEN_SECRET is required in production");
  }
  if (!currentSecret) {
    console.warn("[tokenSigning] Using insecure development token secret");
    currentSecret = DEV_TOKEN_SECRET;
  }
  const previousSecret = process.env.CHECKOUT_TOKEN_SECRET_PREVIOUS?.trim();
  return {
    current: { kid: keyId(currentSecret), secret: currentSecret },
    previous: previousSecret ? { kid: keyId(previousSecret), secret: previousSecret } : null,
  };
}

/** Boot-time config audit: throws in production when no secret is configured. */
export function assertTokenSigningConfigured(): void {
  tokenKeys();
}

export function signingDigest(value: string): string {
  return crypto.createHmac("sha256", tokenKeys().current.secret).update(value).digest("hex");
}

export function hashVerificationCode(code: string): string {
  return signingDigest(`verification-code:${code}`);
}

/**
 * Deterministic status/access token. It is derived from the application id and
 * the signing key, so no bearer secret has to be stored at rest: the token can
 * be re-issued for any email and verified by recomputation.
 */
export function createStatusToken(applicationId: string): string {
  const id = String(applicationId || "").trim();
  if (!id) return "";
  const { current } = tokenKeys();
  const mac = crypto
    .createHmac("sha256", current.secret)
    .update(`status:${id}`)
    .digest("base64url");
  return `st_${current.kid}_${mac}`;
}

/** Verify a status token against the current or previous (rotated) key. */
export function verifyStatusToken(applicationId: string, rawToken: string): boolean {
  const id = String(applicationId || "").trim();
  const raw = String(rawToken || "").trim();
  if (!id || !raw) return false;
  const { current, previous } = tokenKeys();
  for (const key of previous ? [current, previous] : [current]) {
    const expected = `st_${key.kid}_${crypto
      .createHmac("sha256", key.secret)
      .update(`status:${id}`)
      .digest("base64url")}`;
    const a = Buffer.from(expected);
    const b = Buffer.from(raw);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

type FeeCheckoutTokenPayload = {
  applicationId: string;
  feePaymentId: string;
  expiresAt: number;
  /** Key id, so a rotated secret still verifies tokens issued before it. */
  kid?: string;
  signature: string;
};

function payloadSignature(
  secret: string,
  applicationId: string,
  feePaymentId: string,
  expiresAt: number
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`fee-checkout:${applicationId}:${feePaymentId}:${expiresAt}`)
    .digest("hex");
}

export function createFeeCheckoutToken(applicationId: string, feePaymentId: string): string {
  const { current } = tokenKeys();
  const expiresAt = Date.now() + CHECKOUT_TOKEN_TTL_MS;
  const payload: FeeCheckoutTokenPayload = {
    applicationId,
    feePaymentId,
    expiresAt,
    kid: current.kid,
    signature: payloadSignature(current.secret, applicationId, feePaymentId, expiresAt),
  };
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

export function verifyFeeCheckoutToken(
  rawToken: string,
  applicationId: string,
  feePaymentId: string
): boolean {
  if (!rawToken || !applicationId || !feePaymentId) return false;
  try {
    const parsed = JSON.parse(Buffer.from(rawToken, "base64url").toString("utf8")) as FeeCheckoutTokenPayload;
    if (
      parsed.applicationId !== applicationId ||
      parsed.feePaymentId !== feePaymentId ||
      !Number.isFinite(parsed.expiresAt) ||
      parsed.expiresAt < Date.now()
    ) {
      return false;
    }
    const { current, previous } = tokenKeys();
    // Old tokens (no kid) verify with the current key; rotated ones by kid.
    const key = parsed.kid
      ? [current, previous]
          .filter((candidate): candidate is TokenKey => Boolean(candidate))
          .find((candidate) => candidate.kid === parsed.kid)
      : current;
    if (!key) return false;
    const expected = payloadSignature(key.secret, applicationId, feePaymentId, parsed.expiresAt);
    const actual = String(parsed.signature || "");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
  } catch {
    return false;
  }
}
