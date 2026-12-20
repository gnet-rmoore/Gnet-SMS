/**
 * P-06 extension: access tokens are positively marked and every verifier
 * rejects the other token families; demo tokens travel in the fragment.
 * Run: npx tsx tests/token-uses.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { isAccessTokenPayload } from "../services/shared/src/middleware/auth.ts";

let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) console.log(`PASSED: ${label}`);
  else {
    failed++;
    console.error(`FAILED: ${label}`);
  }
}

const read = (relative: string) =>
  fs.readFileSync(path.join(process.cwd(), relative), "utf8");

const access = { id: "user-1", role: "STUDENT" };
check(isAccessTokenPayload(access), "a plain access payload is accepted");
check(
  isAccessTokenPayload({ ...access, tokenUse: "access" }),
  "a payload marked tokenUse=access is accepted"
);
check(
  isAccessTokenPayload({ ...access, tokenUse: undefined }),
  "legacy tokens without tokenUse are still accepted"
);
check(
  !isAccessTokenPayload({ ...access, tokenUse: "refresh" }),
  "a foreign tokenUse is rejected"
);
check(
  !isAccessTokenPayload({ id: "user-1" }),
  "a payload without a role is rejected"
);
check(
  !isAccessTokenPayload({ role: "STUDENT" }),
  "a payload without an id is rejected"
);
check(
  !isAccessTokenPayload({ ...access, typ: "demo" }),
  "a demo token is rejected"
);
check(
  !isAccessTokenPayload({ ...access, purpose: "mfa_pending" }),
  "an MFA-pending token is rejected"
);
check(!isAccessTokenPayload(null), "a non-object payload is rejected");

const services = fs.readdirSync(path.join(process.cwd(), "services"));
const authCopies = services
  .map((s) => `services/${s}/shared/src/middleware/auth.ts`)
  .filter((p) => fs.existsSync(path.join(process.cwd(), p)))
  .concat("services/shared/src/middleware/auth.ts");
check(
  authCopies.every((p) => read(p).includes("payload.tokenUse")),
  `all ${authCopies.length} shared auth copies enforce tokenUse`
);

const socketServer = read("services/academic/src/server.ts");
check(
  socketServer.includes("isAccessTokenPayload(decoded)"),
  "the socket verifier applies the same shape rule"
);

const app = read("src/App.tsx");
check(
  app.includes('path="online-exams/demo"') && !app.includes("online-exams/demo/:demoToken"),
  "the demo route no longer takes the token in the path"
);
const author = read("src/features/online-exam/AuthorPage.tsx");
check(author.includes("online-exams/demo#${data.demoToken}"), "new demo links use the fragment");
const preview = read("src/features/online-exam/PreviewPage.tsx");
check(
  preview.includes("window.location.hash"),
  "the preview page reads the fragment token"
);
const demoApi = read("src/features/online-exam/api.ts");
check(demoApi.includes('"x-demo-token"'), "the demo token travels in a header");
check(!demoApi.includes("/api/exams/demo/${"), "the demo token is never in an API path");
const demoRoutes = read("services/academic/src/routes/onlineExamRoutes.ts");
check(
  demoRoutes.includes('"/api/exams/demo"') &&
    demoRoutes.includes('"/api/exams/demo/score"') &&
    !demoRoutes.includes('"/api/exams/demo/:token"'),
  "the demo endpoints take no token in the path"
);

console.log("");
if (failed) {
  console.error(`${failed} token-family assertion(s) failed`);
  process.exit(1);
}
console.log("All token-family checks passed");
