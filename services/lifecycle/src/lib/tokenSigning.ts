import crypto from "node:crypto";

const DEV_TOKEN_SECRET = "dev-only-admission-token-secret";
const CHECKOUT_TOKEN_TTL_MS = 30 * 60_000;

/**
 * Resolve the admission signing secret lazily. Production must configure a
 * dedicated secret: silently signing with a well-known default would let anyone
 * forge fee checkout tokens and brute-force verification-code hashes offline.
 */
function tokenSecret(): string {
  const secret = process.env.APPLICATION_TOKEN_SECRET || process.env.INTERNAL_SERVICE_TOKEN;
  if (secret && secret.trim()) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "APPLICATION_TOKEN_SECRET (or INTERNAL_SERVICE_TOKEN) is required in production"
    );
  }
  console.warn("[tokenSigning] Using insecure development token secret");
  return DEV_TOKEN_SECRET;
}

export function signingDigest(value: string): string {
  return crypto.createHmac("sha256", tokenSecret()).update(value).digest("hex");
}

export function hashVerificationCode(code: string): string {
  return signingDigest(`verification-code:${code}`);
}

type FeeCheckoutTokenPayload = {
  applicationId: string;
  feePaymentId: string;
  expiresAt: number;
  signature: string;
};

function payloadSignature(applicationId: string, feePaymentId: string, expiresAt: number): string {
  return signingDigest(`fee-checkout:${applicationId}:${feePaymentId}:${expiresAt}`);
}

export function createFeeCheckoutToken(applicationId: string, feePaymentId: string): string {
  const expiresAt = Date.now() + CHECKOUT_TOKEN_TTL_MS;
  const payload: FeeCheckoutTokenPayload = {
    applicationId,
    feePaymentId,
    expiresAt,
    signature: payloadSignature(applicationId, feePaymentId, expiresAt),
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
    const expected = payloadSignature(applicationId, feePaymentId, parsed.expiresAt);
    const actual = String(parsed.signature || "");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
  } catch {
    return false;
  }
}
