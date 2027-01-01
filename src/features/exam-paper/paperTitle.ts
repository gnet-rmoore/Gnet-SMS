/**
 * Build the properly formatted exam paper title shown on the document header
 * and in downloaded file names.
 *
 * Staff often name an exam with a leading period/component code such as
 * "T1: Term 1 Final" or "EXAM - End of Term". On the printed paper that code is
 * meaningless to students; the subject should lead instead, e.g.
 * "Mathematics Term 1 Final".
 */
export function formatPaperTitle(
  rawTitle?: string | null,
  subjectName?: string | null
): string {
  const raw = String(rawTitle || "").replace(/\s+/g, " ").trim();
  if (!raw) return "Examination";

  // Strip a leading short code followed by : . - – —, e.g. "T1:", "T1 -",
  // "EXAM.", "Q2 –". Requires the separator so real words are not removed.
  const stripped = raw
    .replace(/^[A-Za-z]{1,6}\d{0,2}\s*[:.\-–—]\s+/i, "")
    .trim();
  const base = stripped || raw;

  const subject = String(subjectName || "").replace(/\s+/g, " ").trim();
  if (!subject) return base;

  // Avoid duplicating the subject when the title already starts with it.
  if (base.toLowerCase().startsWith(subject.toLowerCase())) return base;
  return `${subject} ${base}`.replace(/\s+/g, " ").trim();
}
