import mongoose, { type Types } from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, ReviewLog } from "@/lib/db/models";
import { readMaxCards } from "@/lib/deck-limit";
import { fsrsConfigFor, fsrsPreviews, getFsrsSettings, type StoredFsrs } from "@/lib/fsrs-db";
import { questionFor, type Question } from "@/lib/question";
import { parseShowFirst, type ShowFirst } from "@/lib/show-first";
import { shuffled } from "@/lib/shuffle";
import { describeState, formatDelay, previewIntervals } from "@/lib/srs/scheduler";
import type { CardState, Grade, ReviewState, SchedulerConfig } from "@/lib/srs/types";

/** States whose cards sit on a minute-scale ladder rather than a day interval. */
const LADDER_STATES: CardState[] = ["learning", "relearning"];

/** New cards waiting in Learn. Review does not serve them; Learn does. */
export const WAITING_TO_LEARN = { state: "new", skipLearn: { $ne: true } } as const;
/** New cards that skipped Learn as already known: review's new cards. */
const NEW_FOR_REVIEW = { state: "new", skipLearn: true } as const;

export interface DeckSummary {
  id: string;
  name: string;
  description: string;
  totalCards: number;
  /**
   * New and waiting in Learn. The first of five buckets every card falls
   * into, which always add up to `totalCards`. A card that is mid-ladder or
   * waiting out an interval has to land somewhere, or the row looks like
   * cards have gone missing.
   */
  toLearn: number;
  /** New but already known, so review serves it. */
  dueNew: number;
  dueLearning: number;
  dueReview: number;
  scheduled: number;
  blitzBest: number;
  /** The most cards the deck holds, or null for no limit. */
  maxCards: number | null;
}

export interface DeckSettings {
  id: string;
  name: string;
  description: string;
  learningStepsMinutes: number[];
  relearningStepsMinutes: number[];
  blitzBest: number;
  /** What faces up before the flip: Mix, the word or the meaning. */
  showFirst: ShowFirst;
  /** The most cards the deck holds, or null for no limit. */
  maxCards: number | null;
}

export interface CardSummary {
  id: string;
  front: string;
  back: string;
  state: CardState;
  /** A new card waiting in Learn rather than in review. */
  waitingToLearn: boolean;
  stateLabel: string;
  intervalLabel: string;
  dueLabel: string;
  ease: number;
  lapses: number;
  reps: number;
}

export interface ReviewCardView {
  id: string;
  front: string;
  back: string;
  /** A sentence using the word; empty when the card has none. */
  example: string;
  /** What faces up before the flip, from the deck's Show first and the card's turn. */
  question: Question;
  stateLabel: string;
  /** Button labels: what each grade would do to this card. */
  previews: Record<Grade, string>;
}

/** A card as the practice screen sees it: the two sides and nothing else. */
export interface PracticeCard {
  id: string;
  front: string;
  back: string;
  example: string;
}

export interface QueueCounts {
  /** New cards that skipped Learn, which review serves. */
  newCards: number;
  /** New cards waiting in Learn, which review leaves alone. */
  toLearn: number;
  /** On the learning ladder, whether or not the next step is due yet. */
  learning: number;
  /** Graduated and due now. */
  review: number;
  /** Graduated and waiting out an interval. */
  scheduled: number;
}

export interface QueueOptions {
  /** Cards the user skipped this session; passed back on every call. */
  exclude?: string[];
  /** Serve this card if it is still in the deck. Used right after an undo. */
  prefer?: string;
  /**
   * Draw randomly from the cards that qualify, rather than in a fixed order.
   * On by default: a stable order lets you start recognising a card by its
   * position in the queue instead of by the word on it. Tests turn it off when
   * they need a predictable card.
   */
  shuffle?: boolean;
}

export interface NextCardResult {
  card: ReviewCardView | null;
  counts: QueueCounts;
  /**
   * When the soonest not-yet-due card comes up, as an epoch millisecond value.
   * Null when nothing is waiting at all. The review screen uses this to count
   * down instead of showing a bare empty state.
   */
  nextDueAtMs: number | null;
  reviewedToday: number;
}

function toObjectId(id: string): Types.ObjectId | null {
  return mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null;
}

/** Local midnight. The "answered today" count resets here. */
function startOfToday(now = new Date()): Date {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start;
}

export async function listDecks(): Promise<DeckSummary[]> {
  await connectToDatabase();
  const now = new Date();
  const decks = await Deck.find().sort({ name: 1 }).lean();

  return Promise.all(
    decks.map(async (deck) => {
      const deckId = deck._id;
      const [totalCards, toLearn, learning, dueReview, newRemaining, scheduled] =
        await Promise.all([
          Card.countDocuments({ deckId }),
          Card.countDocuments({ deckId, ...WAITING_TO_LEARN }),
          // Every ladder card counts, due or not: its next step is minutes away,
          // so it belongs to the session in front of you.
          Card.countDocuments({ deckId, state: { $in: LADDER_STATES } }),
          Card.countDocuments({ deckId, state: "review", due: { $lte: now } }),
          Card.countDocuments({ deckId, ...NEW_FOR_REVIEW }),
          // Graduated and waiting out a real interval: days away, not today.
          Card.countDocuments({ deckId, state: "review", due: { $gt: now } }),
        ]);

      return {
        id: String(deckId),
        name: deck.name,
        description: deck.description ?? "",
        totalCards,
        toLearn,
        dueNew: newRemaining,
        dueLearning: learning,
        dueReview,
        scheduled,
        blitzBest: deck.blitzBest ?? 0,
        maxCards: readMaxCards(deck.maxCards),
      };
    }),
  );
}

export async function getDeck(id: string): Promise<DeckSettings | null> {
  const deckId = toObjectId(id);
  if (!deckId) return null;

  await connectToDatabase();
  const deck = await Deck.findById(deckId).lean();
  if (!deck) return null;

  return {
    id: String(deck._id),
    name: deck.name,
    description: deck.description ?? "",
    learningStepsMinutes: deck.learningStepsMinutes,
    relearningStepsMinutes: deck.relearningStepsMinutes,
    blitzBest: deck.blitzBest ?? 0,
    // A deck saved before the setting existed has no field: it reads as Mix.
    showFirst: parseShowFirst(deck.showFirst),
    // Likewise no limit, for a deck saved before the setting existed.
    maxCards: readMaxCards(deck.maxCards),
  };
}

/** Raise a deck's best Blitz score if `score` beats it. Returns the best afterwards. */
export async function recordBlitzScore(deckIdRaw: string, score: number): Promise<number> {
  const deckId = toObjectId(deckIdRaw);
  if (!deckId || !Number.isFinite(score) || score < 0) return 0;

  await connectToDatabase();
  const points = Math.floor(score);
  // `$not: { $gte }` also matches decks created before the field existed.
  await Deck.updateOne(
    { _id: deckId, blitzBest: { $not: { $gte: points } } },
    { $set: { blitzBest: points } },
  );
  const deck = await Deck.findById(deckId).select({ blitzBest: 1 }).lean();
  return deck?.blitzBest ?? 0;
}

export async function listCards(deckId: string, limit = 200): Promise<CardSummary[]> {
  const id = toObjectId(deckId);
  if (!id) return [];

  await connectToDatabase();
  const now = new Date();
  const cards = await Card.find({ deckId: id })
    .sort({ due: 1, createdAt: 1 })
    .limit(limit)
    .lean();

  return cards.map((card) => ({
    id: String(card._id),
    front: card.front,
    back: card.back,
    state: card.state as CardState,
    waitingToLearn: card.state === "new" && card.skipLearn !== true,
    stateLabel:
      card.state === "new" && card.skipLearn !== true ? "To learn" : describeState(card.state as CardState),
    intervalLabel:
      card.state === "new"
        ? "-"
        : card.intervalDays > 0
          ? `${card.intervalDays}d`
          : "<1d",
    dueLabel:
      card.state === "new"
        ? "-"
        : card.due.getTime() <= now.getTime()
          ? "now"
          : `in ${formatDelay(card.due.getTime() - now.getTime())}`,
    ease: card.ease,
    lapses: card.lapses,
    reps: card.reps,
  }));
}

/**
 * Every card in a deck, shuffled, for a practice run.
 *
 * Practice sits outside the scheduler. Whether a card is due has no bearing on
 * it, so the whole deck is on offer, and this reads the two sides of each card
 * and nothing more -- there is no write here to move a due date or add a
 * history row, however many times a card gets flipped.
 */
export async function listPracticeCards(deckId: string): Promise<PracticeCard[]> {
  const id = toObjectId(deckId);
  if (!id) return [];

  await connectToDatabase();
  const cards = await Card.find({ deckId: id }).select({ front: 1, back: 1, example: 1 }).lean();

  return shuffled(
    cards.map((card) => ({
      id: String(card._id),
      front: card.front,
      back: card.back,
      example: card.example ?? "",
    })),
  );
}

/** Deck settings translated into scheduler config overrides. */
export function configFor(deck: {
  learningStepsMinutes: number[];
  relearningStepsMinutes: number[];
}): Partial<SchedulerConfig> {
  return {
    learningStepsMinutes: deck.learningStepsMinutes,
    relearningStepsMinutes: deck.relearningStepsMinutes,
  };
}

/**
 * The next card to show, plus the counts behind it.
 *
 * Priority is learning ladder first, then due reviews, then new cards that
 * skipped Learn. New cards still waiting in Learn are never served here: Learn
 * is where they are met first. Learning cards come first because their steps are minutes wide: making someone wait out
 * a queue of reviews would blow straight past a one-minute step.
 */
export async function getNextCard(
  deckIdRaw: string,
  options: QueueOptions = {},
): Promise<NextCardResult> {
  const empty: NextCardResult = {
    card: null,
    counts: { newCards: 0, toLearn: 0, learning: 0, review: 0, scheduled: 0 },
    nextDueAtMs: null,
    reviewedToday: 0,
  };

  const deckId = toObjectId(deckIdRaw);
  if (!deckId) return empty;

  await connectToDatabase();
  const deck = await Deck.findById(deckId).lean();
  if (!deck) return empty;

  const now = new Date();
  const [learning, dueReview, newRemaining, toLearn, scheduled, reviewedToday, settings] =
    await Promise.all([
      Card.countDocuments({ deckId, state: { $in: LADDER_STATES } }),
      Card.countDocuments({ deckId, state: "review", due: { $lte: now } }),
      Card.countDocuments({ deckId, ...NEW_FOR_REVIEW }),
      Card.countDocuments({ deckId, ...WAITING_TO_LEARN }),
      Card.countDocuments({ deckId, state: "review", due: { $gt: now } }),
      ReviewLog.countDocuments({ deckId, reviewedAt: { $gte: startOfToday(now) } }),
      getFsrsSettings(),
    ]);

  const counts: QueueCounts = {
    newCards: newRemaining,
    toLearn,
    learning,
    review: dueReview,
    scheduled,
  };

  // Skipped cards are a session-only idea, so they are filtered out of the
  // draw but left in the counts: they really are still due.
  const skipped = (options.exclude ?? [])
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  const notSkipped = skipped.length > 0 ? { _id: { $nin: skipped } } : {};

  const preferred =
    options.prefer && mongoose.Types.ObjectId.isValid(options.prefer)
      ? await Card.findOne({ deckId, _id: new mongoose.Types.ObjectId(options.prefer) }).lean()
      : null;

  const shuffle = options.shuffle ?? true;

  const next =
    (preferred as StoredCard | null) ??
    // Ladder cards stay in due order even when shuffling. Their steps are
    // minutes wide, so the most overdue one has to come first or a one-minute
    // step drifts into a ten-minute one.
    (await drawCard(
      { deckId, ...notSkipped, state: { $in: LADDER_STATES }, due: { $lte: now } },
      { due: 1 },
      false,
    )) ??
    (await drawCard(
      { deckId, ...notSkipped, state: "review", due: { $lte: now } },
      { due: 1 },
      shuffle,
    )) ??
    (counts.newCards > 0
      ? await drawCard({ deckId, ...notSkipped, ...NEW_FOR_REVIEW }, { createdAt: 1 }, shuffle)
      : null);

  if (!next) {
    // Nothing is due. Report when the soonest card wakes up so the screen can
    // count down to it rather than claiming the deck is finished.
    const upcoming = await Card.findOne({ deckId, state: { $ne: "new" } })
      .sort({ due: 1 })
      .lean();
    return {
      card: null,
      counts,
      nextDueAtMs: upcoming ? upcoming.due.getTime() : null,
      reviewedToday,
    };
  }

  return {
    card: {
      id: String(next._id),
      front: next.front,
      back: next.back,
      example: next.example ?? "",
      question: questionFor(parseShowFirst(deck.showFirst), {
        front: next.front,
        reps: next.reps,
        example: next.example,
        lesson: next.lesson?.examples ? { examples: next.lesson.examples } : null,
      }),
      stateLabel: describeState(next.state as CardState),
      // From whichever scheduler sets the dates.
      previews:
        settings.scheduler === "fsrs"
          ? await fsrsPreviews(next, fsrsConfigFor(deck, settings.retention), now).catch(() =>
              previewIntervals(toReviewState(next), { now, config: configFor(deck) }),
            )
          : previewIntervals(toReviewState(next), { now, config: configFor(deck) }),
    },
    counts,
    nextDueAtMs: null,
    reviewedToday,
  };
}

/** A stored card as the queue reads it, from either a find or an aggregate. */
type StoredCard = {
  _id: mongoose.Types.ObjectId;
  deckId: mongoose.Types.ObjectId;
  front: string;
  back: string;
  example?: string | null;
  /** Sentences Learn had written for the word; a Mix deck gaps them. */
  lesson?: { examples?: Array<{ text: string; form: string }> | null } | null;
  state: string;
  step: number;
  intervalDays: number;
  ease: number;
  due: Date;
  lapses: number;
  reps: number;
  /** FSRS's own state, for the swipe tiles while FSRS sets the dates. */
  fsrs?: StoredFsrs | null;
};

/**
 * Pick one card matching `filter`.
 *
 * Shuffled draws go through `$sample`, which picks uniformly in the database
 * rather than pulling the whole set back to shuffle it here.
 */
async function drawCard(
  filter: Record<string, unknown>,
  orderedBy: Record<string, 1 | -1>,
  shuffle: boolean,
): Promise<StoredCard | null> {
  if (!shuffle) {
    return (await Card.findOne(filter).sort(orderedBy).lean()) as StoredCard | null;
  }
  const [card] = (await Card.aggregate([
    { $match: filter },
    { $sample: { size: 1 } },
  ])) as StoredCard[];
  return card ?? null;
}

/** The scheduling fields of a stored card, as the scheduler wants them. */
export function toReviewState(card: {
  state: string;
  step: number;
  intervalDays: number;
  ease: number;
  due: Date;
  lapses: number;
  reps: number;
}): ReviewState {
  return {
    state: card.state as CardState,
    step: card.step,
    intervalDays: card.intervalDays,
    ease: card.ease,
    due: card.due,
    lapses: card.lapses,
    reps: card.reps,
  };
}
