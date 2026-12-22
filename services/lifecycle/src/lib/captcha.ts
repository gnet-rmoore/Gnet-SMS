/** Same Turnstile verify as Identity — keep in sync. */
import { fetchWithTimeout } from "./fetchTimeout";

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function captchaConfigured(): boolean {
  return Boolean(process.env.CAPTCHA_SECRET?.trim());
}

/**
 * True when production has no Turnstile secret. Kept for diagnostics only:
 * CAPTCHA is an optional abuse control, so a missing secret is a warning, not
 * a reason to reject every public submission.
 */
export function captchaMisconfigured(): boolean {
  return isProduction() && !captchaConfigured();
}

/**
 * CAPTCHA is enforced only when it is configured (CAPTCHA_SECRET set), which
 * matches the Identity service and the documented .env contract. Treating an
 * unset secret as "required" in production returned a 503 for every public
 * application; the edge renders 503 as "API gateway unavailable", so the
 * public admission page could never be submitted.
 */
export function captchaRequired(): boolean {
  return captchaConfigured();
}

export type CaptchaResult = { ok: boolean; error?: string; unavailable?: boolean };

export async function verifyCaptchaToken(
  token: string | undefined | null,
  remoteIp?: string
): Promise<CaptchaResult> {
  if (!captchaRequired()) return { ok: true };
  const secret = process.env.CAPTCHA_SECRET!.trim();
  const t = String(token || "").trim();
  if (!t) return { ok: false, error: "CAPTCHA required" };

  try {
    const body = new URLSearchParams({ secret, response: t });
    if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);

    const res = await fetchWithTimeout("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (data.success) return { ok: true };
    return {
      ok: false,
      error: data["error-codes"]?.join(", ") || "CAPTCHA verification failed",
    };
  } catch (err: any) {
    console.warn("[captcha] verify error:", err?.message || err);
    // An unreachable verification provider is an outage, not a bad token.
    return { ok: false, error: "CAPTCHA verification unavailable", unavailable: true };
  }
}

export async function assertCaptcha(
  token: string | undefined | null,
  remoteIp?: string
): Promise<void> {
  const result = await verifyCaptchaToken(token, remoteIp);
  if (!result.ok) {
    throw Object.assign(new Error(result.error || "CAPTCHA required"), {
      status: result.unavailable ? 503 : 400,
      code: result.unavailable ? "CAPTCHA_UNAVAILABLE" : "CAPTCHA_REQUIRED",
    });
  }
}
