/**
 * The progress page's sums: the reviews coming up, how much of what you
 * review you remember, and the days you studied.
 *
 * Review has no daily cap, so a big week of new words can turn into a heavy
 * day weeks later. The forecast shows it coming. Retention is the share of
 * graduated cards you still knew when they came back, the number a schedule
 * is really aiming at. Nothing here is stored: it is read back from the cards
 * and the history.
 *
 * Pure, so it can be tested without a database. `progress-db.ts` reads.
 */
import { TIER_DAYS } from "@/lib/collection";
import { addDays, weekStart } from "@/lib/game";

/** Days the forecast covers, today included. */
export const FORECAST_DAYS = 30;
/** Days of answers retention is worked out from. */
export const RETENTION_DAYS = 30;
/** Weeks the study calendar shows, this one included. */
export const HEATMAP_WEEKS = 26;
/** From this interval a card counts as well known: Silver's three weeks. */
export const MATURE_DAYS = TIER_DAYS.silver;
/** The recall rate most spaced-repetition schedules aim for, to read yours against. */
export const TYPICAL_RETENTION = 0.9;

// --- forecast ----------------------------------------------------------------

export interface ForecastDay {
  /** YYYY-MM-DD on the player's calendar. */
  day: string;
  /** Cards due that day. Today's includes every card already overdue. */
  count: number;
}

export interface Forecast {
  /** Today first, then the days after it. */
  days: ForecastDay[];
  /** Cards that were due before today and are still waiting. Counted in today too. */
  overdue: number;
  /** Cards due after the last day shown. */
  later: number;
  /** Cards due in the next seven days, today included. */
  week: number;
  /** The heaviest day, the earliest on a tie. Null when nothing is due at all. */
  busiest: ForecastDay | null;
}

/**
 * Cards due per day, from `dueByDay` (a count per YYYY-MM-DD due day, in any
 * order, a day listed more than once adding up).
 */
export function buildForecast(
  dueByDay: ReadonlyArray<{ day: string; count: number }>,
  today: string,
  days = FORECAST_DAYS,
): Forecast {
  const window = Array.from({ length: days }, (_, index) => ({ day: addDays(today, index), count: 0 }));
  const slot = new Map(window.map((entry, index) => [entry.day, index]));
  const last = window[window.length - 1]?.day ?? today;

  let overdue = 0;
  let later = 0;
  for (const { day, count } of dueByDay) {
    if (!(count > 0)) continue;
    if (day < today) {
      overdue += count;
      if (window[0]) window[0].count += count;
    } else if (day > last) {
      later += count;
    } else {
      const index = slot.get(day);
      if (index !== undefined) window[index].count += count;
    }
  }

  const busiest = window.reduce<ForecastDay | null>(
    (best, entry) => (entry.count > 0 && (best === null || entry.count > best.count) ? entry : best),
    null,
  );
  return {
    days: window,
    overdue,
    later,
    week: window.slice(0, 7).reduce((sum, entry) => sum + entry.count, 0),
    busiest,
  };
}

// --- retention ---------------------------------------------------------------

export interface RetentionGroup {
  /** Answers on graduated cards. */
  answered: number;
  /** Of those, the ones that were not Again. */
  passed: number;
  /** passed / answered, or null with nothing answered. */
  rate: number | null;
}

export interface Retention {
  all: RetentionGroup;
  /** Cards on intervals under three weeks. */
  young: RetentionGroup;
  /** Cards on intervals of three weeks or more. */
  mature: RetentionGroup;
}

/** One count of answers, by whether the card was mature and whether the answer passed. */
export interface RetentionRow {
  mature: boolean;
  passed: boolean;
  count: number;
}

function group(rows: readonly RetentionRow[]): RetentionGroup {
  const answered = rows.reduce((sum, row) => sum + Math.max(0, row.count), 0);
  const passed = rows.filter((row) => row.passed).reduce((sum, row) => sum + Math.max(0, row.count), 0);
  return { answered, passed, rate: answered > 0 ? passed / answered : null };
}

export function buildRetention(rows: readonly RetentionRow[]): Retention {
  return {
    all: group(rows),
    young: group(rows.filter((row) => !row.mature)),
    mature: group(rows.filter((row) => row.mature)),
  };
}

/** 0.874 -> "87%". */
export function percent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

// --- study calendar ------------------------------------------------------------

/** 0 is a day with no answers; 1 to 4 climb towards twice the daily goal. */
export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatCell {
  day: string;
  count: number;
  level: HeatLevel;
  /** After today: drawn empty, never counted. */
  future: boolean;
}

export interface Heatmap {
  /** One column per week, oldest first, each Monday to Sunday. */
  weeks: HeatCell[][];
  /** Days with at least one answer. */
  studied: number;
  /** Answers in all. */
  answers: number;
  /** Days on the goal or over it. */
  onGoal: number;
}

/**
 * How dark a day is, against the daily goal, so a full shade means the same
 * thing as the streak: under half the goal, under the goal, on it, and twice it.
 */
export function heatLevel(count: number, goal: number): HeatLevel {
  if (!(count > 0)) return 0;
  const target = Math.max(1, goal);
  if (count < target / 2) return 1;
  if (count < target) return 2;
  if (count < target * 2) return 3;
  return 4;
}

/** The last `weeks` weeks of answers per day, from `counts` (answers per YYYY-MM-DD day). */
export function buildHeatmap(
  counts: ReadonlyMap<string, number>,
  today: string,
  goal: number,
  weeks = HEATMAP_WEEKS,
): Heatmap {
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  const columns: HeatCell[][] = [];
  let studied = 0;
  let answers = 0;
  let onGoal = 0;

  for (let week = 0; week < weeks; week++) {
    const column: HeatCell[] = [];
    for (let weekday = 0; weekday < 7; weekday++) {
      const day = addDays(first, week * 7 + weekday);
      const future = day > today;
      const count = future ? 0 : Math.max(0, counts.get(day) ?? 0);
      if (count > 0) studied += 1;
      if (count >= Math.max(1, goal)) onGoal += 1;
      answers += count;
      column.push({ day, count, level: heatLevel(count, goal), future });
    }
    columns.push(column);
  }
  return { weeks: columns, studied, answers, onGoal };
}
