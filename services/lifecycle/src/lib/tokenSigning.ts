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

function verificationCodeMac(secret: string, code: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`verification-code:${code}`)
    .digest("hex");
}

/**
 * Hash a verification code with the current key and record its key id, so a
 * secret rotation does not silently invalidate codes that are already sent.
 */
export function hashVerificationCode(code: string): string {
  const { current } = tokenKeys();
  return `${current.kid}:${verificationCodeMac(current.secret, code)}`;
}

/** Verify a stored code hash against the current or previous (rotated) key. */
export function verifyVerificationCode(code: string, stored: string): boolean {
  const value = String(stored || "");
  if (!value) return false;
  const separator = value.indexOf(":");
  const kid = separator > 0 ? value.slice(0, separator) : null;
  const mac = separator > 0 ? value.slice(separator + 1) : value;
  const { current, previous } = tokenKeys();
  const keys = previous ? [current, previous] : [current];
  const candidates = kid ? keys.filter((key) => key.kid === kid) : keys;
  for (const key of candidates) {
    const expected = verificationCodeMac(key.secret, code);
    const a = Buffer.from(expected);
    const b = Buffer.from(mac);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

/** Status links are long-lived but bounded; revocation bumps statusTokenEpoch. */
export const STATUS_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;

function statusTokenMac(
  secret: string,
  applicationId: string,
  epoch: number,
  expiresAtSeconds: number
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`status:${applicationId}:${epoch}:${expiresAtSeconds}`)
    .digest("base64url");
}

/**
 * Deterministic status/access token. It is derived from the application id and
 * the signing key, so no bearer secret has to be stored at rest: the token can
 * be re-issued for any email and verified by recomputation.
 *
 * Tokens carry an expiry and the application's revocation epoch; bumping
 * `statusTokenEpoch` revokes every link issued before it.
 */
export function createStatusToken(
  applicationId: string,
  opts: { epoch?: number; ttlMs?: number } = {}
): string {
  const id = String(applicationId || "").trim();
  if (!id) return "";
  const epoch = Math.max(0, Math.trunc(Number(opts.epoch) || 0));
  const expiresAtSeconds = Math.floor(
    (Date.now() + (opts.ttlMs ?? STATUS_TOKEN_TTL_MS)) / 1000
  );
  const { current } = tokenKeys();
  return `st_${current.kid}_${epoch}_${expiresAtSeconds}_${statusTokenMac(
    current.secret,
    id,
    epoch,
    expiresAtSeconds
  )}`;
}

/** Verify a status token: signature, expiry and the current revocation epoch. */
export function verifyStatusToken(
  applicationId: string,
  rawToken: string,
  epoch = 0
): boolean {
  const id = String(applicationId || "").trim();
  const raw = String(rawToken || "").trim();
  if (!id || !raw) return false;
  const match = /^st_[0-9a-f]{12}_(\d+)_(\d+)_([A-Za-z0-9_-]+)$/.exec(raw);
  if (!match) return false;
  const tokenEpoch = Number(match[1]);
  const expiresAtSeconds = Number(match[2]);
  if (!Number.isFinite(expiresAtSeconds) || expiresAtSeconds * 1000 < Date.now()) return false;
  if (tokenEpoch !== Math.max(0, Math.trunc(Number(epoch) || 0))) return false;
  const { current, previous } = tokenKeys();
  for (const key of previous ? [current, previous] : [current]) {
    const expected = statusTokenMac(key.secret, id, tokenEpoch, expiresAtSeconds);
    const a = Buffer.from(expected);
    const b = Buffer.from(match[3]);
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
