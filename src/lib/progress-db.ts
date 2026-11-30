import { connectToDatabase } from "@/lib/db/connect";
import { Card, ReviewLog } from "@/lib/db/models";
import { WAITING_TO_LEARN } from "@/lib/decks";
import { addDays, dayKey, safeTimeZone, weekStart } from "@/lib/game";
import {
  buildForecast,
  buildHeatmap,
  buildRetention,
  HEATMAP_WEEKS,
  MATURE_DAYS,
  RETENTION_DAYS,
  type Forecast,
  type Heatmap,
  type Retention,
  type RetentionRow,
} from "@/lib/progress";
import { getDailyGoal } from "@/lib/stats";

const DAY_MS = 86_400_000;

export interface ProgressPage {
  today: string;
  goal: number;
  forecast: Forecast;
  /** Words still waiting in Learn. Not in the forecast: each joins review the day after it is learned. */
  toLearn: number;
  retention: Retention;
  heatmap: Heatmap;
}

/** Everything review serves: cards past new, and new cards that skipped Learn. */
const IN_REVIEW = { $or: [{ state: { $ne: "new" } }, { state: "new", skipLearn: true }] };

export async function getProgress(timeZoneRaw: string, now: Date = new Date()): Promise<ProgressPage> {
  await connectToDatabase();
  const timeZone = safeTimeZone(timeZoneRaw);
  const today = dayKey(now, timeZone);
  // A day early, so the first Monday is whole whatever the time zone.
  const calendarFrom = new Date(Date.parse(`${addDays(weekStart(today), -7 * (HEATMAP_WEEKS - 1))}T00:00:00Z`) - DAY_MS);

  const [dueByDay, toLearn, retentionRows, perDay, goal] = await Promise.all([
    Card.aggregate<{ _id: string; count: number }>([
      { $match: IN_REVIEW },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$due", timezone: timeZone } },
          count: { $sum: 1 },
        },
      },
    ]),
    Card.countDocuments(WAITING_TO_LEARN),
    ReviewLog.aggregate<{ _id: { mature: boolean; passed: boolean }; count: number }>([
      // Answers on graduated cards only: a card on the learning ladder was
      // seen minutes ago, so passing it says little about memory.
      { $match: { reviewedAt: { $gte: new Date(now.getTime() - RETENTION_DAYS * DAY_MS) }, "before.state": "review" } },
      {
        $group: {
          _id: {
            mature: { $gte: ["$before.intervalDays", MATURE_DAYS] },
            passed: { $ne: ["$grade", "again"] },
          },
          count: { $sum: 1 },
        },
      },
    ]),
    ReviewLog.aggregate<{ _id: string; count: number }>([
      { $match: { reviewedAt: { $gte: calendarFrom } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$reviewedAt", timezone: timeZone } },
          count: { $sum: 1 },
        },
      },
    ]),
    getDailyGoal(),
  ]);

  const rows: RetentionRow[] = retentionRows.map((row) => ({
    mature: row._id.mature,
    passed: row._id.passed,
    count: row.count,
  }));

  return {
    today,
    goal,
    forecast: buildForecast(
      dueByDay.map((row) => ({ day: row._id, count: row.count })),
      today,
    ),
    toLearn,
    retention: buildRetention(rows),
    heatmap: buildHeatmap(new Map(perDay.map((row) => [row._id, row.count])), today, goal),
  };
}
