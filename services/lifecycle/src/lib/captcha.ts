/** Same Turnstile verify as Identity — keep in sync. */
function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function captchaConfigured(): boolean {
  return Boolean(process.env.CAPTCHA_SECRET?.trim());
}

/**
 * A production deployment without CAPTCHA_SECRET is misconfigured, not
 * "CAPTCHA disabled": public endpoints must fail closed instead of silently
 * accepting every submission (A-16).
 */
export function captchaMisconfigured(): boolean {
  return isProduction() && !captchaConfigured();
}

export function captchaRequired(): boolean {
  return captchaConfigured() || captchaMisconfigured();
}

export type CaptchaResult = { ok: boolean; error?: string; unavailable?: boolean };

export async function verifyCaptchaToken(
  token: string | undefined | null,
  remoteIp?: string
): Promise<CaptchaResult> {
  if (!captchaRequired()) return { ok: true };
  const secret = process.env.CAPTCHA_SECRET?.trim();
  if (!secret) {
    // Production only (captchaRequired is false elsewhere without a secret).
    console.error("[captcha] CAPTCHA_SECRET is unset in production; refusing public submission.");
    return { ok: false, error: "CAPTCHA verification unavailable", unavailable: true };
  }
  const t = String(token || "").trim();
  if (!t) return { ok: false, error: "CAPTCHA required" };

  try {
    const body = new URLSearchParams({ secret, response: t });
    if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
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
    return { ok: false, error: "CAPTCHA verification unavailable" };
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
