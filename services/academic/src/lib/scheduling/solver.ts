/**
 * Deterministic timetable solver (Auto-fill v2).
 *
 * Strategy: expand weekly demand into lesson tokens, build domains, place the
 * most-constrained token first with bounded backtracking, then run a small
 * repair pass for unplaced tokens. Hard constraints are filters; rest/load
 * rules are penalties. The solver never returns a hard conflict and never
 * mutates its input.
 */
import { DEFAULT_WORKLOAD_PREFS, type WorkloadPrefs } from "./types";
import { parseHmToMinutes } from "./time";

export type SolverPeriod = {
  id: string;
  startTime: string;
  endTime: string;
  orderIndex: number;
  isInstructional?: boolean;
};

export type SolverTeacher = { id: string; name?: string | null };

export type SolverRequirement = {
  id: string;
  classroomId: string;
  subjectId: string | null;
  teacherId: string;
  periodsPerWeek: number;
  maxPerDay?: number;
  doublePeriods?: number;
  preferredDays?: number[];
};

export type SolverEntry = {
  classroomId: string;
  teacherId: string;
  dayOfWeek: number;
  schedulePeriodId: string;
  structureColumnId?: string | null;
};

export type SolverAssignment = {
  requirementId: string;
  classroomId: string;
  subjectId: string | null;
  teacherId: string;
  dayOfWeek: number;
  schedulePeriodId: string;
  /** Second period for a double block. */
  secondPeriodId?: string | null;
  reasons: string[];
};

export type SolverUnplaced = {
  requirementId: string;
  classroomId: string;
  subjectId: string | null;
  remaining: number;
  reason: "NO_TEACHER" | "NO_SLOT" | "REST_LIMIT" | "NODE_LIMIT" | "TIME_BUDGET";
};

export type SolverInput = {
  periods: SolverPeriod[];
  teachers: SolverTeacher[];
  requirements: SolverRequirement[];
  /** Already-placed lessons (manual cells, other classes) that must not move. */
  entries: SolverEntry[];
  gridDays: number[];
  prefs?: Partial<WorkloadPrefs>;
  prefsByTeacher?: Record<string, Partial<WorkloadPrefs>>;
  seed?: number;
  /** Deterministic cut-off for tests. */
  nodeLimit?: number;
  /** Wall-clock cut-off for production. */
  timeBudgetMs?: number;
};

export type SolverResult = {
  solved: boolean;
  assignments: SolverAssignment[];
  unplaced: SolverUnplaced[];
  score: number;
  nodes: number;
  seed: number;
  stoppedBy: "COMPLETE" | "NODE_LIMIT" | "TIME_BUDGET";
  metrics: {
    placed: number;
    demanded: number;
    teacherLoad: Record<string, number>;
    maxStreak: number;
    minRestMinutes: number | null;
  };
};

type Token = {
  key: string;
  requirementId: string;
  classroomId: string;
  subjectId: string | null;
  teacherId: string;
  size: 1 | 2;
};

type Placement = {
  token: Token;
  dayOfWeek: number;
  periodId: string;
  secondPeriodId: string | null;
  score: number;
};

type State = {
  classBusy: Set<string>;
  teacherBusy: Set<string>;
  teacherDay: Map<string, Set<string>>;
  teacherDayCount: Map<string, number>;
  classDayCount: Map<string, number>;
  subjectDayCount: Map<string, number>;
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const slotKey = (classroomId: string, day: number, periodId: string) =>
  `${classroomId}|${day}|${periodId}`;
const teacherKey = (teacherId: string, day: number, periodId: string) =>
  `${teacherId}|${day}|${periodId}`;
const dayKey = (id: string, day: number) => `${id}|${day}`;

function buildTokens(requirements: SolverRequirement[]): Token[] {
  const tokens: Token[] = [];
  for (const requirement of requirements) {
    if (!requirement.teacherId || requirement.periodsPerWeek <= 0) continue;
    const pairs = Math.min(
      Math.max(0, Math.floor(requirement.doublePeriods || 0)),
      Math.floor(requirement.periodsPerWeek / 2)
    );
    let index = 0;
    for (let i = 0; i < pairs; i++) {
      tokens.push({
        key: `${requirement.id}#pair-${index++}`,
        requirementId: requirement.id,
        classroomId: requirement.classroomId,
        subjectId: requirement.subjectId,
        teacherId: requirement.teacherId,
        size: 2,
      });
    }
    for (let i = pairs * 2; i < requirement.periodsPerWeek; i++) {
      tokens.push({
        key: `${requirement.id}#single-${index++}`,
        requirementId: requirement.id,
        classroomId: requirement.classroomId,
        subjectId: requirement.subjectId,
        teacherId: requirement.teacherId,
        size: 1,
      });
    }
  }
  return tokens;
}

function initialState(entries: SolverEntry[], periodsById: Map<string, SolverPeriod>): State {
  const state: State = {
    classBusy: new Set(),
    teacherBusy: new Set(),
    teacherDay: new Map(),
    teacherDayCount: new Map(),
    classDayCount: new Map(),
    subjectDayCount: new Map(),
  };
  for (const entry of entries) {
    if (!periodsById.has(entry.schedulePeriodId)) continue;
    state.classBusy.add(slotKey(entry.classroomId, entry.dayOfWeek, entry.schedulePeriodId));
    state.teacherBusy.add(teacherKey(entry.teacherId, entry.dayOfWeek, entry.schedulePeriodId));
    const set = state.teacherDay.get(dayKey(entry.teacherId, entry.dayOfWeek)) || new Set<string>();
    set.add(entry.schedulePeriodId);
    state.teacherDay.set(dayKey(entry.teacherId, entry.dayOfWeek), set);
    state.teacherDayCount.set(
      dayKey(entry.teacherId, entry.dayOfWeek),
      (state.teacherDayCount.get(dayKey(entry.teacherId, entry.dayOfWeek)) || 0) + 1
    );
    state.classDayCount.set(
      dayKey(entry.classroomId, entry.dayOfWeek),
      (state.classDayCount.get(dayKey(entry.classroomId, entry.dayOfWeek)) || 0) + 1
    );
  }
  return state;
}

function cloneState(state: State): State {
  return {
    classBusy: new Set(state.classBusy),
    teacherBusy: new Set(state.teacherBusy),
    teacherDay: new Map([...state.teacherDay].map(([k, v]) => [k, new Set(v)])),
    teacherDayCount: new Map(state.teacherDayCount),
    classDayCount: new Map(state.classDayCount),
    subjectDayCount: new Map(state.subjectDayCount),
  };
}

function streakAround(
  occupied: Set<string>,
  period: SolverPeriod,
  periods: SolverPeriod[]
): number {
  const byOrder = new Map(periods.map((p) => [p.orderIndex, p]));
  let streak = 1;
  for (let i = period.orderIndex - 1; byOrder.has(i) && occupied.has(byOrder.get(i)!.id); i--) streak++;
  for (let i = period.orderIndex + 1; byOrder.has(i) && occupied.has(byOrder.get(i)!.id); i++) streak++;
  return streak;
}

function restGaps(
  occupied: Set<string>,
  period: SolverPeriod,
  periods: SolverPeriod[]
): { before: number | null; after: number | null } {
  const sorted = periods
    .filter((p) => occupied.has(p.id))
    .sort((a, b) => a.orderIndex - b.orderIndex);
  const start = parseHmToMinutes(period.startTime);
  const end = parseHmToMinutes(period.endTime);
  let before: number | null = null;
  let after: number | null = null;
  for (const other of sorted) {
    const otherStart = parseHmToMinutes(other.startTime);
    const otherEnd = parseHmToMinutes(other.endTime);
    if (otherEnd != null && start != null && otherEnd <= start) {
      before = before == null ? start - otherEnd : Math.min(before, start - otherEnd);
    }
    if (otherStart != null && end != null && otherStart >= end) {
      after = after == null ? otherStart - end : Math.min(after, otherStart - end);
    }
  }
  return { before, after };
}

function scorePlacement(
  token: Token,
  day: number,
  period: SolverPeriod,
  state: State,
  periods: SolverPeriod[],
  prefs: WorkloadPrefs
): number {
  let score = 0;
  const occupied = state.teacherDay.get(dayKey(token.teacherId, day)) || new Set<string>();
  const streak = streakAround(occupied, period, periods);
  if (streak > prefs.maxConsecutive) score -= 15 * (streak - prefs.maxConsecutive);
  else score += 4;
  const gaps = restGaps(occupied, period, periods);
  for (const gap of [gaps.before, gaps.after]) {
    if (gap == null) continue;
    if (gap >= prefs.restGapMinutes) score += 8;
    else score -= 6;
  }
  const load = state.teacherDayCount.get(dayKey(token.teacherId, day)) || 0;
  score += Math.max(0, prefs.maxLessonsPerDay - load) * 4;
  const classLoad = state.classDayCount.get(dayKey(token.classroomId, day)) || 0;
  if (classLoad >= 8) score -= 10;
  const subjectLoad = state.subjectDayCount.get(
    `${token.classroomId}|${token.subjectId || ""}|${day}`
  ) || 0;
  score -= subjectLoad * 5;
  return score;
}

function place(
  token: Token,
  day: number,
  period: SolverPeriod,
  second: SolverPeriod | null,
  state: State
): void {
  const periodsToMark = [period, ...(second ? [second] : [])];
  for (const p of periodsToMark) {
    state.classBusy.add(slotKey(token.classroomId, day, p.id));
    state.teacherBusy.add(teacherKey(token.teacherId, day, p.id));
    const key = dayKey(token.teacherId, day);
    const set = state.teacherDay.get(key) || new Set<string>();
    set.add(p.id);
    state.teacherDay.set(key, set);
    state.teacherDayCount.set(key, (state.teacherDayCount.get(key) || 0) + 1);
  }
  state.classDayCount.set(
    dayKey(token.classroomId, day),
    (state.classDayCount.get(dayKey(token.classroomId, day)) || 0) + periodsToMark.length
  );
  const subjectKey = `${token.classroomId}|${token.subjectId || ""}|${day}`;
  state.subjectDayCount.set(subjectKey, (state.subjectDayCount.get(subjectKey) || 0) + periodsToMark.length);
}

function unplace(
  token: Token,
  day: number,
  period: SolverPeriod,
  second: SolverPeriod | null,
  state: State
): void {
  const periodsToMark = [period, ...(second ? [second] : [])];
  for (const p of periodsToMark) {
    state.classBusy.delete(slotKey(token.classroomId, day, p.id));
    state.teacherBusy.delete(teacherKey(token.teacherId, day, p.id));
    const key = dayKey(token.teacherId, day);
    const set = state.teacherDay.get(key);
    set?.delete(p.id);
    state.teacherDayCount.set(key, Math.max(0, (state.teacherDayCount.get(key) || 0) - 1));
  }
  state.classDayCount.set(
    dayKey(token.classroomId, day),
    Math.max(0, (state.classDayCount.get(dayKey(token.classroomId, day)) || 0) - periodsToMark.length)
  );
  const subjectKey = `${token.classroomId}|${token.subjectId || ""}|${day}`;
  state.subjectDayCount.set(
    subjectKey,
    Math.max(0, (state.subjectDayCount.get(subjectKey) || 0) - periodsToMark.length)
  );
}

function candidatesFor(
  token: Token,
  state: State,
  periods: SolverPeriod[],
  gridDays: number[],
  prefs: WorkloadPrefs,
  requirements: Map<string, SolverRequirement>
): Placement[] {
  const requirement = requirements.get(token.requirementId);
  const maxPerDay = Math.max(1, requirement?.maxPerDay ?? 2);
  const preferred = new Set(requirement?.preferredDays || []);
  const instructional = periods.filter((p) => p.isInstructional !== false);
  const out: Placement[] = [];
  for (const day of gridDays) {
    if (
      (state.teacherDayCount.get(dayKey(token.teacherId, day)) || 0) + token.size >
      prefs.maxLessonsPerDay
    ) {
      continue;
    }
    for (let i = 0; i < instructional.length; i++) {
      const period = instructional[i];
      if (state.classBusy.has(slotKey(token.classroomId, day, period.id))) continue;
      if (state.teacherBusy.has(teacherKey(token.teacherId, day, period.id))) continue;
      const subjectKey = `${token.classroomId}|${token.subjectId || ""}|${day}`;
      if ((state.subjectDayCount.get(subjectKey) || 0) + token.size > maxPerDay) continue;
      let second: SolverPeriod | null = null;
      if (token.size === 2) {
        const next = instructional[i + 1];
        if (!next || next.orderIndex !== period.orderIndex + 1) continue;
        if (state.classBusy.has(slotKey(token.classroomId, day, next.id))) continue;
        if (state.teacherBusy.has(teacherKey(token.teacherId, day, next.id))) continue;
        second = next;
      }
      let score = scorePlacement(token, day, period, state, periods, prefs);
      if (preferred.has(day)) score += 5;
      out.push({
        token,
        dayOfWeek: day,
        periodId: period.id,
        secondPeriodId: second?.id || null,
        score,
      });
    }
  }
  out.sort((a, b) => b.score - a.score || a.dayOfWeek - b.dayOfWeek || a.periodId.localeCompare(b.periodId));
  return out;
}

function computeMetrics(
  assignments: SolverAssignment[],
  periods: SolverPeriod[],
  prefs: WorkloadPrefs
) {
  const byTeacherDay = new Map<string, Set<string>>();
  const load: Record<string, number> = {};
  const periodById = new Map(periods.map((p) => [p.id, p]));
  for (const assignment of assignments) {
    load[assignment.teacherId] = (load[assignment.teacherId] || 0) + 1;
    const key = dayKey(assignment.teacherId, assignment.dayOfWeek);
    const set = byTeacherDay.get(key) || new Set<string>();
    set.add(assignment.schedulePeriodId);
    if (assignment.secondPeriodId) set.add(assignment.secondPeriodId);
    byTeacherDay.set(key, set);
  }
  let maxStreak = 0;
  let minRest: number | null = null;
  const sorted = [...periods].sort((a, b) => a.orderIndex - b.orderIndex);
  for (const occupied of byTeacherDay.values()) {
    let run = 0;
    let previousEnd: number | null = null;
    for (const period of sorted) {
      if (!occupied.has(period.id)) continue;
      const start = parseHmToMinutes(period.startTime);
      const end = parseHmToMinutes(period.endTime);
      if (previousEnd != null && start != null) {
        const gap = Math.max(0, start - previousEnd);
        minRest = minRest == null ? gap : Math.min(minRest, gap);
        run = gap < prefs.restGapMinutes ? run + 1 : 1;
      } else {
        run = 1;
      }
      maxStreak = Math.max(maxStreak, run);
      previousEnd = end;
    }
  }
  return { teacherLoad: load, maxStreak, minRestMinutes: minRest };
}

export function solveTimetable(input: SolverInput): SolverResult {
  const seed = input.seed ?? 1;
  const random = mulberry32(seed);
  const basePrefs = { ...DEFAULT_WORKLOAD_PREFS, ...(input.prefs || {}) };
  const periods = [...input.periods];
  const periodsById = new Map(periods.map((p) => [p.id, p]));
  const requirements = new Map(input.requirements.map((r) => [r.id, r]));
  const tokens = buildTokens(input.requirements);
  const demanded = tokens.reduce((sum, token) => sum + token.size, 0);
  const state = initialState(input.entries, periodsById);
  const nodeLimit = Math.max(1, input.nodeLimit ?? 5_000);
  const deadline =
    input.timeBudgetMs != null ? Date.now() + Math.max(1, input.timeBudgetMs) : null;

  let nodes = 0;
  let stoppedBy: SolverResult["stoppedBy"] = "COMPLETE";
  let bestAssignments: SolverAssignment[] = [];
  let bestScore = -Infinity;
  const placed: SolverAssignment[] = [];
  const unplacedTokens: Token[] = [];

  const prefsFor = (teacherId: string): WorkloadPrefs => ({
    ...basePrefs,
    ...(input.prefsByTeacher?.[teacherId] || {}),
  });

  const record = () => {
    const score =
      placed.reduce((sum, assignment) => {
        const period = periodsById.get(assignment.schedulePeriodId);
        return sum + (period ? 10 : 0);
      }, 0) - unplacedTokens.length * 100;
    if (score > bestScore) {
      bestScore = score;
      bestAssignments = placed.map((assignment) => ({ ...assignment }));
    }
  };

  const search = (remaining: Token[]): void => {
    if (nodes++ >= nodeLimit) {
      stoppedBy = stoppedBy === "COMPLETE" ? "NODE_LIMIT" : stoppedBy;
      return;
    }
    if (deadline != null && Date.now() > deadline) {
      stoppedBy = "TIME_BUDGET";
      return;
    }
    if (!remaining.length) {
      record();
      return;
    }

    // MRV: pick the token with the fewest candidates.
    let chosen: Token | null = null;
    let chosenCandidates: Placement[] = [];
    for (const token of remaining) {
      const candidates = candidatesFor(
        token,
        state,
        periods,
        input.gridDays,
        prefsFor(token.teacherId),
        requirements
      );
      if (!chosen || candidates.length < chosenCandidates.length) {
        chosen = token;
        chosenCandidates = candidates;
      }
      if (!candidates.length) break;
    }
    if (!chosen) return;
    const rest = remaining.filter((token) => token.key !== chosen!.key);

    if (!chosenCandidates.length) {
      unplacedTokens.push(chosen);
      search(rest);
      unplacedTokens.pop();
      return;
    }

    for (const candidate of chosenCandidates.slice(0, 12)) {
      const period = periodsById.get(candidate.periodId)!;
      const second = candidate.secondPeriodId
        ? periodsById.get(candidate.secondPeriodId)!
        : null;
      place(chosen, candidate.dayOfWeek, period, second, state);
      placed.push({
        requirementId: chosen.requirementId,
        classroomId: chosen.classroomId,
        subjectId: chosen.subjectId,
        teacherId: chosen.teacherId,
        dayOfWeek: candidate.dayOfWeek,
        schedulePeriodId: candidate.periodId,
        secondPeriodId: candidate.secondPeriodId,
        reasons: [],
      });
      record();
      search(rest);
      placed.pop();
      unplace(chosen, candidate.dayOfWeek, period, second, state);
      if (stoppedBy !== "COMPLETE") break;
    }
  };

  // Shuffle tokens deterministically so the seed matters (decorate-sort, not a
  // random comparator, which is not a valid ordering).
  const shuffled = tokens
    .map((token) => ({ token, order: random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ token }) => token);
  search(shuffled);
  record();

  const unplaced: SolverUnplaced[] = [];
  const demandByRequirement = new Map<string, number>();
  for (const token of tokens) {
    demandByRequirement.set(token.requirementId, (demandByRequirement.get(token.requirementId) || 0) + token.size);
  }
  const placedByRequirement = new Map<string, number>();
  for (const assignment of bestAssignments) {
    placedByRequirement.set(
      assignment.requirementId,
      (placedByRequirement.get(assignment.requirementId) || 0) + (assignment.secondPeriodId ? 2 : 1)
    );
  }
  for (const [requirementId, demandedCount] of demandByRequirement) {
    const left = demandedCount - (placedByRequirement.get(requirementId) || 0);
    if (left <= 0) continue;
    const requirement = requirements.get(requirementId);
    unplaced.push({
      requirementId,
      classroomId: requirement?.classroomId || "",
      subjectId: requirement?.subjectId || null,
      remaining: left,
      reason:
        (stoppedBy as string) === "NODE_LIMIT"
          ? "NODE_LIMIT"
          : (stoppedBy as string) === "TIME_BUDGET"
            ? "TIME_BUDGET"
            : "NO_SLOT",
    });
  }

  const prefs = basePrefs;
  const metrics = computeMetrics(bestAssignments, periods, prefs);
  return {
    solved: unplaced.length === 0,
    assignments: bestAssignments,
    unplaced,
    score: bestScore,
    nodes,
    seed,
    stoppedBy,
    metrics: {
      placed: bestAssignments.reduce(
        (sum, assignment) => sum + (assignment.secondPeriodId ? 2 : 1),
        0
      ),
      demanded,
      ...metrics,
    },
  };
}
