/** Override matching and application for timetable saves. */
import { findingKey } from "./conflicts";
import type { ScheduleFinding, SchedulingEntry } from "./types";

export type OverrideInput = {
  code: string;
  findingKey: string;
  reason: string;
};

export type MatchedOverride = OverrideInput & { finding: ScheduleFinding };

/**
 * Match requested overrides to the findings of this exact evaluation.
 * Unmatched or non-overrideable requests are returned so the API can reject
 * them instead of pre-authorizing future conflicts.
 */
export function matchOverrides(
  findings: ScheduleFinding[],
  overrides: OverrideInput[]
): { matched: MatchedOverride[]; rejected: OverrideInput[] } {
  const byKey = new Map(
    findings.filter((finding) => finding.overrideable).map((finding) => [findingKey(finding), finding])
  );
  const matched: MatchedOverride[] = [];
  const rejected: OverrideInput[] = [];
  for (const override of overrides || []) {
    const finding = byKey.get(override.findingKey);
    if (
      !finding ||
      finding.code !== override.code ||
      String(override.reason || "").trim().length < 10
    ) {
      rejected.push(override);
      continue;
    }
    matched.push({ ...override, finding });
  }
  return { matched, rejected };
}

/**
 * Return copies of the entries with the overridden codes recorded on every
 * entry involved in a matched finding. The DB exclusion constraint reads this
 * list, so an override is always explicit on the rows.
 */
export function entriesWithOverrides(
  entries: SchedulingEntry[],
  matched: MatchedOverride[]
): SchedulingEntry[] {
  if (!matched.length) return entries;
  const codesByEntry = new Map<string, Set<string>>();
  for (const { finding, code } of matched) {
    for (const entryId of finding.entryIds) {
      const codes = codesByEntry.get(entryId) || new Set<string>();
      codes.add(code);
      codesByEntry.set(entryId, codes);
    }
  }
  return entries.map((entry) => {
    const codes = codesByEntry.get(entry.id);
    if (!codes) return entry;
    return {
      ...entry,
      overrideCodes: [...new Set([...(entry.overrideCodes || []), ...codes])],
    };
  });
}

/** Findings still blocking after overrides are applied. */
export function blockingFindings(
  findings: ScheduleFinding[],
  entries: SchedulingEntry[]
): ScheduleFinding[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return findings.filter((finding) => {
    if (finding.severity !== "BLOCK") return false;
    if (!finding.overrideable) return true;
    return !finding.entryIds.every((id) =>
      (byId.get(id)?.overrideCodes || []).includes(finding.code)
    );
  });
}
