/**
 * FSRS, next to SM-2.
 *
 * Every answer runs through both schedulers. SM-2 (scheduler.ts) is the one in
 * charge unless the switch on the progress page hands the card's schedule to
 * FSRS; the other one's result is kept anyway, so the two can be compared on
 * your own answers before anything changes, and switching back loses nothing.
 *
 * FSRS keeps two numbers per card instead of an ease: stability (how many
 * days until the chance of recalling it falls to 90%) and difficulty (1 to
 * 10, how fast stability grows). It schedules each card for the day its
 * predicted recall falls to the desired retention, and it counts the time
 * that really passed since the last review, late answers included.
 *
 * This wraps ts-fsrs's FSRS-6, the version Anki ships, with its default
 * weights. Like the SM-2 module it knows nothing about the database.
 */
import { DefaultScheduler, Rating } from "ts-fsrs";

import { parseRetention, type CardState, type Grade, type ReviewState } from "./types.ts";

/** Same ceiling as SM-2's. */
const MAXIMUM_INTERVAL = 36_500;

/** A card's FSRS state, as it is stored on the card. */
export interface FsrsState {
  /** 0 new, 1 learning, 2 review, 3 relearning. */
  state: number;
  scheduleStatus: string;
  /** Days until recall is expected to fall to 90%. */
  stability: number;
  /** 1 to 10. */
  difficulty: number;
  dueAt: Date;
  lastReviewAt: Date | null;
  reps: number;
  lapses: number;
  /** The interval FSRS gave, in whole days. 0 on a learning step. */
  scheduledDays: number;
  learningStep: number;
}

export interface FsrsConfig {
  retention: number;
  /** The deck's ladders, so FSRS walks the same minute steps SM-2 does. */
  learningStepsMinutes: number[];
  relearningStepsMinutes: number[];
}

export interface FsrsAnswer {
  after: FsrsState;
  /**
   * How likely FSRS thought it was that you would remember the card at the
   * moment you answered. Only for a card it had in review: on a learning step
   * the card was seen minutes ago, and a prediction says little.
   */
  recall: number | null;
}

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler<"FSRS-6">>>;
type SchedulerCard = Parameters<Scheduler["review"]>[0]["card"];

const RATINGS: Record<Grade, (typeof Rating)["Again" | "Hard" | "Good" | "Easy"]> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

const STATES: CardState[] = ["new", "learning", "review", "relearning"];

/** FSRS's state number as the app's card state. */
export function cardStateOf(state: FsrsState): CardState {
  return STATES[state.state] ?? "new";
}

/**
 * SM-2's result with FSRS's schedule in its place: the state, step, interval
 * and due date. Ease, lapses and reps stay SM-2's. SM-2 keeps counting them
 * while FSRS is in charge, so switching back finds them current.
 */
export function withFsrsSchedule(sm2: ReviewState, fsrs: FsrsState): ReviewState {
  return {
    ...sm2,
    state: cardStateOf(fsrs),
    step: fsrs.learningStep,
    intervalDays: fsrs.scheduledDays,
    due: new Date(fsrs.dueAt),
  };
}

function steps(minutes: readonly number[]): `${number}m`[] {
  return minutes.filter((value) => Number.isFinite(value) && value > 0).map((value) => `${value}m` as const);
}

/** Built once per configuration: the factory is async and does real work. */
const schedulers = new Map<string, Promise<Scheduler>>();

function schedulerFor(config: FsrsConfig, shortTerm = true): Promise<Scheduler> {
  const retention = parseRetention(config.retention);
  const learning = steps(config.learningStepsMinutes);
  const relearning = steps(config.relearningStepsMinutes);
  const key = JSON.stringify([retention, learning, relearning, shortTerm]);
  let scheduler = schedulers.get(key);
  if (!scheduler) {
    scheduler = DefaultScheduler({
      version: "FSRS-6",
      desiredRetention: retention,
      enableShortTerm: shortTerm,
      learningSteps: learning,
      relearningSteps: relearning,
      // Spreads cards learned together, like SM-2's fuzz. It is seeded by the
      // card, so the interval shown on the swipe tiles is the one you get.
      enableFuzz: true,
      maximumInterval: MAXIMUM_INTERVAL,
    });
    // A failed build is not cached, so the next answer tries again.
    scheduler.catch(() => schedulers.delete(key));
    schedulers.set(key, scheduler);
  }
  return scheduler;
}

function toScheduler(state: FsrsState, cardId: string): SchedulerCard {
  return {
    state: state.state,
    scheduleStatus: state.scheduleStatus,
    stability: state.stability,
    difficulty: state.difficulty,
    dueAt: new Date(state.dueAt),
    lastReviewAt: state.lastReviewAt ? new Date(state.lastReviewAt) : null,
    reps: state.reps,
    lapses: state.lapses,
    scheduledDays: state.scheduledDays,
    learningStep: state.learningStep,
    cardId,
  } as SchedulerCard;
}

function fromScheduler(card: SchedulerCard): FsrsState {
  const value = card as unknown as FsrsState & { dueAt: Date | string; lastReviewAt: Date | string | null };
  return {
    state: value.state,
    scheduleStatus: value.scheduleStatus,
    stability: value.stability,
    difficulty: value.difficulty,
    dueAt: new Date(value.dueAt),
    lastReviewAt: value.lastReviewAt ? new Date(value.lastReviewAt) : null,
    reps: value.reps,
    lapses: value.lapses,
    scheduledDays: value.scheduledDays,
    learningStep: value.learningStep,
  };
}

/** The state of a card FSRS has never seen answered. */
export async function newFsrs(cardId: string, now: Date, config: FsrsConfig): Promise<FsrsState> {
  const scheduler = await schedulerFor(config);
  return fromScheduler(scheduler.newCard({ now, cardId }) as SchedulerCard);
}

/** How likely recall of `state` is at `now`, from 0 to 1. Null before a first review. */
export async function recallAt(state: FsrsState, now: Date, config: FsrsConfig): Promise<number | null> {
  if (!state.lastReviewAt) return null;
  const scheduler = await schedulerFor(config);
  const elapsed = Math.max(0, scheduler.chrono.difference(new Date(state.lastReviewAt), now));
  const recall = scheduler.model.forgettingCurve(toScheduler(state, "recall"), elapsed);
  return Number.isFinite(recall) ? Math.min(1, Math.max(0, recall)) : null;
}

/** One answer. `state` null means a card FSRS has not seen yet. */
export async function answerFsrs(
  state: FsrsState | null,
  cardId: string,
  grade: Grade,
  now: Date,
  config: FsrsConfig,
): Promise<FsrsAnswer> {
  const scheduler = await schedulerFor(config);
  const before = state ?? (await newFsrs(cardId, now, config));
  const recall = before.state === 2 ? await recallAt(before, now, config) : null;
  const result = scheduler.review({ card: toScheduler(before, cardId), grade: RATINGS[grade], now });
  return { after: fromScheduler(result.card as SchedulerCard), recall };
}

/**
 * A word finished in Learn: straight into review, as one Good answer with no
 * ladder. Learn's five tasks did the ladder's job, as they do for SM-2.
 */
export async function learnedFsrs(cardId: string, now: Date, config: FsrsConfig): Promise<FsrsState> {
  const scheduler = await schedulerFor(config, false);
  const card = scheduler.newCard({ now, cardId });
  return fromScheduler(scheduler.review({ card, grade: Rating.Good, now }).card as SchedulerCard);
}

/** What each answer would do to the card: when it would come back. */
export async function previewFsrs(
  state: FsrsState | null,
  cardId: string,
  now: Date,
  config: FsrsConfig,
): Promise<Record<Grade, Date>> {
  const scheduler = await schedulerFor(config);
  const before = state ?? (await newFsrs(cardId, now, config));
  const due = {} as Record<Grade, Date>;
  for (const grade of Object.keys(RATINGS) as Grade[]) {
    const result = scheduler.review({ card: toScheduler(before, cardId), grade: RATINGS[grade], now });
    due[grade] = new Date((result.card as SchedulerCard & { dueAt: Date }).dueAt);
  }
  return due;
}

/** One past answer, for rebuilding a card's state from its history. */
export interface PastAnswer {
  grade: Grade;
  at: Date;
}

export interface Replay {
  /** The state after the last answer. Null with no answers and no Learn. */
  state: FsrsState | null;
  /** What FSRS made of each answer, in the order given. */
  answers: FsrsAnswer[];
}

/**
 * A card's FSRS state rebuilt from its history, oldest answer first, for a
 * card answered before FSRS was running. `learnedAt` is when it left Learn,
 * for a word whose history starts in review: Learn writes no history row, so
 * its graduation is put back in as the first answer.
 */
export async function replayFsrs(
  cardId: string,
  answers: readonly PastAnswer[],
  config: FsrsConfig,
  learnedAt: Date | null = null,
): Promise<Replay> {
  let state: FsrsState | null = learnedAt ? await learnedFsrs(cardId, learnedAt, config) : null;
  const results: FsrsAnswer[] = [];
  for (const answer of answers) {
    const result = await answerFsrs(state, cardId, answer.grade, answer.at, config);
    results.push(result);
    state = result.after;
  }
  return { state, answers: results };
}
