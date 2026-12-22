import { readFileSync } from "node:fs";
import { tEmail, type AppLocale } from "../services/identity/src/i18n/emailCatalogs.ts";
import { parseAdmissionPolicy } from "../services/lifecycle/src/domain/admissionPolicy.ts";

let failed = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`PASSED: ${message}`);
  } else {
    console.error(`FAILED: ${message}`);
    failed += 1;
  }
}

const locales: AppLocale[] = ["en", "fr", "ar", "es", "de", "zh-Hans", "hi"];
const detailsUrl = "https://school.test/entrance/app123";

for (const locale of locales) {
  const codeEmail = tEmail(locale, "parentEmailVerificationCode", {
    schoolName: "Test School",
    code: "123456",
    parentRole: "guardian",
    expiresInMinutes: "10",
  });
  assert(codeEmail.text.includes("123456"), `${locale}: verification code renders`);
  assert(!codeEmail.text.includes("{{"), `${locale}: verification template is interpolated`);
  assert(
    !codeEmail.text.includes("/entrance/") && !codeEmail.text.includes("statusUrl"),
    `${locale}: verification email has no application details`
  );

  const detailsEmail = tEmail(locale, "applicationReceived", {
    schoolName: "Test School",
    studentName: "Ada Student",
    gradeLevelName: "Grade 1",
    referenceNumber: "APP-1",
    statusUrl: "https://school.test/apply/test/status",
    entranceUrl: detailsUrl,
    entranceDeadline: "2026-12-01",
    parentRole: "guardian",
    parentEmail: "parent@example.com",
  });
  assert(detailsEmail.text.includes("APP-1"), `${locale}: details email includes reference`);
  assert(detailsEmail.text.includes(detailsUrl), `${locale}: details email includes scheduling link`);
  assert(!detailsEmail.text.includes("{{"), `${locale}: details template is interpolated`);
}

const policy = parseAdmissionPolicy({ entranceSchedulingEnabled: true });
assert(policy.entranceRequired === true, "entranceRequired defaults to true");
assert(policy.entranceSchedulingEnabled === true, "scheduling toggle is independent of entranceRequired");
assert(policy.parentEmailVerificationTtlMinutes === 10, "verification TTL defaults to 10 minutes");
assert(
  policy.parentEmailVerificationResendCooldownSeconds === 60,
  "verification resend cooldown defaults to 60 seconds"
);
assert(policy.parentEmailVerificationMaxAttempts === 5, "verification attempts default to 5");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const controller = read("services/lifecycle/src/controllers/admissionController.ts");
const admissionService = read("services/lifecycle/src/services/admissionService.ts");
const verificationService = read("services/lifecycle/src/services/emailVerificationService.ts");
const entranceService = read("services/lifecycle/src/services/entranceService.ts");
const routes = read("services/lifecycle/src/routes/admissionRoutes.ts");
const publicApply = read("src/pages/PublicApply.tsx");
const publicStatus = read("src/pages/PublicApplyStatus.tsx");

assert(controller.includes("startApplicationEmailVerification"), "create flows start email verification");
assert(!controller.includes("sendApplicationReceivedEmail"), "create flows do not send details immediately");
assert(!admissionService.includes("statusToken: rawStatusToken"), "create service does not return raw status token");
assert(
  !admissionService.includes("entranceToken: rawEntranceToken,\n        entranceEnabled"),
  "create service does not return raw entrance token"
);
assert(!admissionService.includes("entranceUrl = buildEntranceUrl"), "status lookup does not build raw entrance URL");
assert(!admissionService.includes("accessToken: app.accessToken"), "status lookup does not return raw access token");
assert(verificationService.includes("admissionVerifiedEmail"), "verification persists verified recipients");
assert(verificationService.includes("sensitive: true"), "verification email is marked sensitive");
assert(entranceService.includes("resolveVerifiedEntranceApplication"), "entrance token resolution checks verification");
assert(routes.includes("/api/public/applications/:id/email-verification/send"), "resend route exists");
assert(routes.includes("/api/public/applications/:id/email-verification/confirm"), "confirm route exists");
assert(publicApply.includes("verificationCode.trim().length !== 6"), "public UI requires a 6-digit code");
assert(!publicApply.includes("result.entranceToken"), "public UI never reads a raw entrance token");
assert(
  verificationService.includes("assertKnownRecipient(app, recipient)"),
  "verification rejects recipients not on the application"
);
assert(
  verificationService.includes("verifyVerificationCode(code, record.codeHash)"),
  "verification codes are checked against a rotation-aware keyed hash"
);
assert(
  !controller.includes("assertCaptcha(req.body?.captchaToken, ip);\n      const result = await sendApplicationEmailVerification"),
  "verification resend does not reuse the submission CAPTCHA"
);
assert(
  admissionService.includes("verifyFeeCheckoutToken"),
  "checkout uses a scoped fee token instead of the raw access token"
);
assert(publicStatus.includes("data.checkoutToken"), "status UI sends the scoped checkout token");

// A-18: sends are limited per recipient, not only per IP.
assert(
  controller.includes("verify-send:email:"),
  "verification sends are also limited per recipient address (A-18)"
);

// A-17: race-free attempts, constant-time compare, no PII resend after verified.
const tokenSigning = read("services/lifecycle/src/lib/tokenSigning.ts");
assert(
  tokenSigning.includes("crypto.timingSafeEqual") &&
    verificationService.includes("verifyVerificationCode(code, record.codeHash)"),
  "verification code hashes are compared in constant time (A-17)"
);
assert(
  verificationService.includes("attempts: { lt: policy.parentEmailVerificationMaxAttempts }") &&
    verificationService.includes("attempts: { increment: 1 }"),
  "attempt counting is an atomic guarded increment (A-17)"
);
const alreadyVerifiedBlock = verificationService.slice(
  verificationService.indexOf("if (existing) {"),
  verificationService.indexOf("const record = await prisma.admissionEmailVerification.findFirst")
);
assert(
  alreadyVerifiedBlock.length > 0 &&
    !alreadyVerifiedBlock.includes("sendVerifiedApplicationDetails"),
  "an already-verified email does not resend application details (A-17)"
);

console.log(failed === 0 ? "\nAll admission email verification checks passed." : `\n${failed} checks failed.`);
if (failed) process.exit(1);
