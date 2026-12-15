/**
 * Class ranking for grade sheets.
 *
 * Pure and deterministic: the same averages always produce the same ranks.
 * Averages are compared at the precision the sheet prints (one decimal), so a
 * learner never sees two identical displayed averages with different ranks.
 */

export type ClassRankingEntry = {
  studentId: string;
  name?: string | null;
  average: number | null | undefined;
};

export type ClassRank = {
  /** 1-based position. Ties share a rank. */
  rank: number;
  /** Number of ranked learners (the "of N"). */
  size: number;
  /** The rounded average the rank was computed from. */
  average: number;
  /** How many learners share this rank (1 when untied). */
  tiedWith: number;
};

export type RankedStudent = {
  studentId: string;
  name: string | null;
  average: number;
  rank: number;
};

export type ClassRanking = {
  size: number;
  /** Entries skipped because they had no comparable average. */
  excluded: number;
  byStudent: Map<string, ClassRank>;
  ranked: RankedStudent[];
};

export type TieMode = "competition" | "dense";

/** Round to the displayed precision (one decimal); null stays null. */
export function normalizeRankAverage(
  value: number | null | undefined
): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(value * 10) / 10;
}

/**
 * Rank learners by average, highest first.
 *
 * - competition (default): 1, 2, 2, 4 - the standard class position.
 * - dense: 1, 2, 2, 3 - matches the other rank helpers in the product.
 *
 * Duplicate student ids collapse to their best average, and entries without a
 * usable average are excluded (never ranked as zero).
 */
export function computeClassRanking(
  entries: ClassRankingEntry[],
  opts: { tieMode?: TieMode } = {}
): ClassRanking {
  const tieMode: TieMode = opts.tieMode === "dense" ? "dense" : "competition";
  const unique = new Map<
    string,
    { studentId: string; name: string | null; average: number }
  >();
  let excluded = 0;

  for (const entry of entries || []) {
    const studentId = String(entry?.studentId || "").trim();
    const average = normalizeRankAverage(entry?.average);
    if (!studentId || average == null) {
      excluded += 1;
      continue;
    }
    const previous = unique.get(studentId);
    if (!previous || average > previous.average) {
      unique.set(studentId, {
        studentId,
        name: entry?.name == null ? previous?.name ?? null : String(entry.name),
        average,
      });
    }
  }

  const sorted = [...unique.values()].sort(
    (a, b) =>
      b.average - a.average ||
      String(a.name || "").localeCompare(String(b.name || "")) ||
      a.studentId.localeCompare(b.studentId)
  );

  const byStudent = new Map<string, ClassRank>();
  const ranked: RankedStudent[] = [];
  let rank = 0;
  let runStart = 0;

  for (let index = 0; index < sorted.length; index += 1) {
    const entry = sorted[index];
    const previous = sorted[index - 1];
    const tied = Boolean(previous) && entry.average === previous.average;
    if (!tied) {
      runStart = index;
      rank = tieMode === "dense" ? rank + 1 : index + 1;
    }
    ranked.push({
      studentId: entry.studentId,
      name: entry.name,
      average: entry.average,
      rank,
    });
    // Fill the tie count for the whole run once its end is known.
    const next = sorted[index + 1];
    if (!next || next.average !== entry.average) {
      const tiedWith = index - runStart + 1;
      for (let cursor = runStart; cursor <= index; cursor += 1) {
        byStudent.set(sorted[cursor].studentId, {
          rank,
          size: sorted.length,
          average: sorted[cursor].average,
          tiedWith,
        });
      }
    }
  }

  return { size: sorted.length, excluded, byStudent, ranked };
}

/** "3 of 40" for a rank, or null when there is none. */
export function classRankLabel(
  rank: { rank?: number | null; size?: number | null } | null | undefined
): string | null {
  if (!rank || rank.rank == null || !Number.isFinite(rank.rank) || rank.rank <= 0) {
    return null;
  }
  const position = Math.floor(rank.rank);
  return rank.size ? `${position} of ${Math.floor(rank.size)}` : String(position);
}
