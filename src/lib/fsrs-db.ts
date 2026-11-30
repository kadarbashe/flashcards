/**
 * FSRS against the database: which scheduler is in charge, FSRS's state for a
 * card answered before it ran (rebuilt from the card's history), and the
 * comparison with SM-2 on the progress page. The scheduling itself is in
 * src/lib/srs/fsrs.ts; answers go through both schedulers in src/lib/review.ts.
 */
import type mongoose from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, Profile, ReviewLog } from "@/lib/db/models";
import { buildComparison, COMPARE_DAYS, FORECAST_DAYS, type Comparison, type CompareRow } from "@/lib/progress";
import { newFsrs, previewFsrs, replayFsrs, type FsrsConfig, type FsrsState } from "@/lib/srs/fsrs";
import { formatDelay } from "@/lib/srs/scheduler";
import {
  DEFAULT_CONFIG,
  GRADES,
  parseRetention,
  parseScheduler,
  type Grade,
  type SchedulerName,
} from "@/lib/srs/types";

const DAY = 86_400_000;

export interface FsrsSettings {
  /** The scheduler that sets review dates. */
  scheduler: SchedulerName;
  /** The share of cards FSRS aims for you to still know when they come back. */
  retention: number;
}

export async function getFsrsSettings(): Promise<FsrsSettings> {
  await connectToDatabase();
  const profile = await Profile.findOne({ key: "owner" }).select({ scheduler: 1, desiredRetention: 1 }).lean();
  return { scheduler: parseScheduler(profile?.scheduler), retention: parseRetention(profile?.desiredRetention) };
}

/**
 * Switching moves no due dates. Each card changes hands at its next answer,
 * and the scheduler taking over carries on from the interval it finds.
 */
export async function setFsrsSettings(input: { scheduler: unknown; retention: unknown }): Promise<FsrsSettings> {
  await connectToDatabase();
  const settings = { scheduler: parseScheduler(input.scheduler), retention: parseRetention(input.retention) };
  await Profile.updateOne(
    { key: "owner" },
    { $set: { scheduler: settings.scheduler, desiredRetention: settings.retention }, $setOnInsert: { key: "owner" } },
    { upsert: true },
  );
  return settings;
}

/** FSRS's settings for one deck: the deck's ladders, so it walks the same minute steps, and the rate it aims for. */
export function fsrsConfigFor(
  deck: { learningStepsMinutes: number[]; relearningStepsMinutes: number[] },
  retention: number,
): FsrsConfig {
  return {
    retention,
    learningStepsMinutes: deck.learningStepsMinutes,
    relearningStepsMinutes: deck.relearningStepsMinutes,
  };
}

/** FSRS's state as it is stored on a card or a history row. */
export interface StoredFsrs {
  state: number;
  scheduleStatus: string;
  stability: number;
  difficulty: number;
  dueAt: Date;
  lastReviewAt?: Date | null;
  reps: number;
  lapses: number;
  scheduledDays: number;
  learningStep: number;
}

export function toFsrsState(stored: StoredFsrs | null | undefined): FsrsState | null {
  if (!stored) return null;
  return {
    state: stored.state,
    scheduleStatus: stored.scheduleStatus,
    stability: stored.stability,
    difficulty: stored.difficulty,
    dueAt: new Date(stored.dueAt),
    lastReviewAt: stored.lastReviewAt ? new Date(stored.lastReviewAt) : null,
    reps: stored.reps,
    lapses: stored.lapses,
    scheduledDays: stored.scheduledDays,
    learningStep: stored.learningStep,
  };
}

/** What a rebuild reads of a card. */
export interface CardToRebuild {
  _id: mongoose.Types.ObjectId;
  deckId?: unknown;
  state: string;
  due: Date;
  intervalDays: number;
  fsrs?: StoredFsrs | null;
}

/** A history row as a rebuild reads it. */
interface HistoryRow {
  _id: mongoose.Types.ObjectId;
  cardId: mongoose.Types.ObjectId;
  grade: Grade;
  reviewedAt: Date;
  before?: { state?: string | null; due?: Date | null; intervalDays?: number | null } | null;
  intervalDaysAfter: number;
}

/**
 * When a word left Learn, for a card whose history starts in review. Learn
 * writes no history row, so the moment is worked back from the due date and
 * interval it set. Null for a card that started on review's own ladder.
 */
function learnedAt(card: CardToRebuild, first: HistoryRow | undefined, now: Date): Date | null {
  const from = first ? first.before : card;
  if (!from?.due || (from.state !== "review" && from.state !== "relearning")) return null;
  const at = new Date(from.due).getTime() - (from.intervalDays ?? 0) * DAY;
  // Never after the first answer, or after now: FSRS reads time forwards.
  return new Date(Math.min(at, first ? new Date(first.reviewedAt).getTime() : now.getTime()));
}

/**
 * FSRS's state for cards it has none for, rebuilt by replaying each card's
 * history. Each replayed row also gets a note of what FSRS made of it, so the
 * comparison starts from your past answers rather than from today. Both are
 * saved; a card or row that got its own meanwhile keeps it.
 */
async function rebuild(
  cards: readonly CardToRebuild[],
  configOf: (card: CardToRebuild) => FsrsConfig,
  now: Date,
): Promise<Map<string, FsrsState>> {
  const built = new Map<string, FsrsState>();
  if (cards.length === 0) return built;

  const rows = (await ReviewLog.find({ cardId: { $in: cards.map((card) => card._id) } })
    .select({ cardId: 1, grade: 1, reviewedAt: 1, "before.state": 1, "before.due": 1, "before.intervalDays": 1, intervalDaysAfter: 1 })
    .sort({ reviewedAt: 1, _id: 1 })
    .lean()) as HistoryRow[];
  const history = new Map<string, HistoryRow[]>();
  for (const row of rows) {
    const key = String(row.cardId);
    history.set(key, [...(history.get(key) ?? []), row]);
  }

  const cardWrites: mongoose.AnyBulkWriteOperation[] = [];
  const rowWrites: mongoose.AnyBulkWriteOperation[] = [];
  for (const card of cards) {
    const id = String(card._id);
    const config = configOf(card);
    const past = history.get(id) ?? [];
    const replay = await replayFsrs(
      id,
      past.map((row) => ({ grade: row.grade, at: new Date(row.reviewedAt) })),
      config,
      learnedAt(card, past[0], now),
    );
    // A card past new with no history to go on starts afresh at its next answer.
    const state = replay.state ?? (await newFsrs(id, now, config));
    built.set(id, state);
    cardWrites.push({ updateOne: { filter: { _id: card._id, fsrs: null }, update: { $set: { fsrs: state } } } });
    replay.answers.forEach((answer, index) => {
      const row = past[index];
      rowWrites.push({
        updateOne: {
          filter: { _id: row._id, compare: null },
          update: {
            $set: {
              compare: {
                recall: answer.recall,
                fsrsDays: answer.after.scheduledDays,
                sm2Days: row.intervalDaysAfter,
                used: "sm2",
              },
            },
          },
        },
      });
    });
  }

  // Rows before cards: a card with a state is never rebuilt again, so a
  // failure between the two would otherwise leave its rows without notes.
  if (rowWrites.length > 0) await ReviewLog.bulkWrite(rowWrites as never, { ordered: false });
  await Card.bulkWrite(cardWrites as never, { ordered: false });
  return built;
}

/**
 * FSRS's state for one card: its own, or rebuilt from its history if it has
 * none yet. Null for a card never answered.
 */
export async function fsrsStateOf(card: CardToRebuild, config: FsrsConfig, now: Date): Promise<FsrsState | null> {
  const own = toFsrsState(card.fsrs);
  if (own || card.state === "new") return own;
  return (await rebuild([card], () => config, now)).get(String(card._id)) ?? null;
}

/** The swipe tiles' labels while FSRS sets the dates: when each answer would bring the card back. */
export async function fsrsPreviews(card: CardToRebuild, config: FsrsConfig, now: Date): Promise<Record<Grade, string>> {
  const due = await previewFsrs(await fsrsStateOf(card, config, now), String(card._id), now, config);
  const labels = {} as Record<Grade, string>;
  for (const grade of GRADES) labels[grade] = formatDelay(due[grade].getTime() - now.getTime());
  return labels;
}

/** Cards answered before FSRS ran, still without an FSRS state. */
const NEEDS_STATE = { fsrs: null, state: { $ne: "new" } } as const;
const FILL_BATCH = 200;
/** The most one progress page load spends catching FSRS up. */
export const FILL_BUDGET_MS = 4_000;

/**
 * Rebuild FSRS's state for cards answered before it ran, a batch at a time,
 * until none are left or the time is up. Returns how many are left.
 */
export async function fillFsrs(budgetMs = FILL_BUDGET_MS, now: Date = new Date()): Promise<number> {
  await connectToDatabase();
  const { retention } = await getFsrsSettings();
  const stopAt = Date.now() + budgetMs;
  const configs = new Map<string, FsrsConfig>();
  const fallback = fsrsConfigFor(DEFAULT_CONFIG, retention);

  for (;;) {
    const cards = (await Card.find(NEEDS_STATE)
      .select({ deckId: 1, state: 1, due: 1, intervalDays: 1 })
      .limit(FILL_BATCH)
      .lean()) as CardToRebuild[];
    if (cards.length === 0) return 0;

    const unread = [...new Set(cards.map((card) => String(card.deckId)))].filter((id) => !configs.has(id));
    if (unread.length > 0) {
      const decks = await Deck.find({ _id: { $in: unread } })
        .select({ learningStepsMinutes: 1, relearningStepsMinutes: 1 })
        .lean();
      for (const deck of decks) configs.set(String(deck._id), fsrsConfigFor(deck, retention));
    }
    await rebuild(cards, (card) => configs.get(String(card.deckId)) ?? fallback, now);
    if (Date.now() >= stopAt) return Card.countDocuments(NEEDS_STATE);
  }
}

export interface Workload {
  /** Cards both schedulers have a date for. */
  cards: number;
  /** Of those, the ones due within FORECAST_DAYS under each. */
  sm2: number;
  fsrs: number;
}

export interface FsrsComparison extends FsrsSettings, Comparison {
  /**
   * The coming month's reviews under each, while SM-2 sets the dates. Null
   * while FSRS does: SM-2's own dates are no longer kept then.
   */
  workload: Workload | null;
  /** Cards FSRS has not caught up on yet. */
  pending: number;
}

/** What the progress page shows of SM-2 against FSRS. */
export async function getFsrsComparison(now: Date = new Date()): Promise<FsrsComparison> {
  await connectToDatabase();
  const settings = await getFsrsSettings();
  const since = new Date(now.getTime() - COMPARE_DAYS * DAY);
  const [rows, workload, pending] = await Promise.all([
    ReviewLog.find({ reviewedAt: { $gte: since }, compare: { $ne: null } })
      .select({ _id: 0, grade: 1, "before.state": 1, compare: 1 })
      .lean<CompareRow[]>(),
    settings.scheduler === "sm2" ? workloadAhead(now) : Promise.resolve(null),
    Card.countDocuments(NEEDS_STATE),
  ]);
  return { ...settings, ...buildComparison(rows), workload, pending };
}

async function workloadAhead(now: Date): Promise<Workload> {
  const end = new Date(now.getTime() + FORECAST_DAYS * DAY);
  const [totals] = await Card.aggregate<Workload>([
    { $match: { fsrs: { $ne: null }, state: { $ne: "new" } } },
    {
      $group: {
        _id: null,
        cards: { $sum: 1 },
        sm2: { $sum: { $cond: [{ $lt: ["$due", end] }, 1, 0] } },
        fsrs: { $sum: { $cond: [{ $lt: ["$fsrs.dueAt", end] }, 1, 0] } },
      },
    },
  ]);
  return { cards: totals?.cards ?? 0, sm2: totals?.sm2 ?? 0, fsrs: totals?.fsrs ?? 0 };
}
