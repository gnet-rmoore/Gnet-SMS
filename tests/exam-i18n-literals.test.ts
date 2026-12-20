/**
 * U-12: exam screens must not contain literal English JSX text.
 * Text nodes must go through t() (English may stay as the defaultValue).
 * Run: npx tsx tests/exam-i18n-literals.test.ts
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const files = [
  "src/features/exam-details/components/GradeReleasePanel.tsx",
  "src/features/exam-details/components/ExamSeatingModal.tsx",
  "src/features/online-exam/AnswerScriptPage.tsx",
  "src/features/online-exam/ProctorPage.tsx",
  "src/features/online-exam/ResultsPage.tsx",
  "src/features/online-exam/ListPage.tsx",
  "src/features/online-exam/TakePage.tsx",
  "src/features/exam-paper/PaperPage.tsx",
  "src/features/exam-paper/ReviewPage.tsx",
  "src/pages/School/OnlineExamProctorDetail.tsx",
];

let failed = 0;
for (const file of files) {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  // Only scan the rendered JSX, not the hooks/types above it.
  const start = text.lastIndexOf("return (");
  const jsx = start >= 0 ? text.slice(start) : text;
  const offenders: string[] = [];
  for (const match of jsx.matchAll(/>([^<>{}]+)</g)) {
    const literal = match[1].replace(/\s+/g, " ").trim();
    if (!/[A-Za-z]{2,}/.test(literal)) continue;
    // Code fragments that happen to sit between < and > are not text.
    if (/[(){}=;?"'&|]/.test(literal)) continue;
    offenders.push(literal);
  }
  if (offenders.length) {
    failed++;
    console.error(
      `FAILED: ${file} has literal English JSX text: ${offenders.slice(0, 8).join(" | ")}`
    );
  } else {
    console.log(`PASSED: ${file} routes its JSX text through t()`);
  }
}

if (failed) {
  console.error(`\n${failed} exam screen(s) still contain literal English`);
  process.exit(1);
}
console.log("\nAll exam i18n literal checks passed.");
