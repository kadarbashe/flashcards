// mongoose ships as CommonJS: importing its values as named ESM bindings works
// under the bundler but not under plain Node, which the test runner uses.
import mongoose from "mongoose";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, model, models } = mongoose;

import { MAX_CARDS_CEILING } from "@/lib/deck-limit";
import { DEFAULT_DAILY_GOAL, MAX_DAILY_GOAL, MIN_DAILY_GOAL, XP_PER_ANSWER } from "@/lib/game";
import { DEFAULT_NEW_WORDS, LEARN_TASKS, MAX_NEW_WORDS, MIN_NEW_WORDS } from "@/lib/learn";
import { DEFAULT_SHOW_FIRST, SHOW_FIRST } from "@/lib/show-first";
import { DEFAULT_CONFIG, DEFAULT_RETENTION, DEFAULT_SCHEDULER, GRADES, RETENTION_CHOICES, SCHEDULERS } from "@/lib/srs/types";
import { WORD_RESULTS } from "@/lib/word-of-the-day";

/**
 * Deck settings that feed the scheduler. Only the knobs worth exposing per
 * deck live here; the rest come from DEFAULT_CONFIG.
 *
 * The limit on new words a day is not here: it belongs to Learn, across every
 * deck, and lives on the profile.
 */
const deckSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: "", trim: true, maxlength: 500 },
    learningStepsMinutes: {
      type: [Number],
      default: () => [...DEFAULT_CONFIG.learningStepsMinutes],
    },
    relearningStepsMinutes: {
      type: [Number],
      default: () => [...DEFAULT_CONFIG.relearningStepsMinutes],
    },
    /** Highest Blitz score on this deck. Blitz never touches scheduling. */
    blitzBest: { type: Number, default: 0 },
    /**
     * The side that faces up before the flip: the word ("front") or the
     * meaning ("back"). Display only; the scheduler never reads it.
     */
    showFirst: { type: String, enum: SHOW_FIRST, default: DEFAULT_SHOW_FIRST },
    /**
     * The most cards the deck holds, or null for no limit. A deck saved before
     * the field existed has none and reads as null. Checked in addCardsToDeck
     * (src/lib/cards.ts), the one way cards get in.
     */
    maxCards: {
      type: Number,
      default: null,
      min: 1,
      max: MAX_CARDS_CEILING,
      validate: {
        validator: (value: number | null) => value === null || Number.isInteger(value),
        message: "maxCards must be a whole number",
      },
    },
  },
  { timestamps: true },
);

/**
 * Settings for the one person using the app. A single document, keyed so an
 * upsert always lands on the same row.
 */
const profileSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: "owner" },
    dailyGoal: {
      type: Number,
      default: DEFAULT_DAILY_GOAL,
      min: MIN_DAILY_GOAL,
      max: MAX_DAILY_GOAL,
    },
    /** The day (YYYY-MM-DD) the last evening reminder went out, so it goes once a day. */
    lastReminderDay: { type: String, default: null },
    /** New words a day in Learn, across every deck. */
    newWordsPerDay: {
      type: Number,
      default: DEFAULT_NEW_WORDS,
      min: MIN_NEW_WORDS,
      max: MAX_NEW_WORDS,
    },
    /** Which scheduler sets review dates. The other one still reads every answer. */
    scheduler: { type: String, enum: SCHEDULERS, default: DEFAULT_SCHEDULER },
    /** The share of cards FSRS aims for you to still know when they come back. */
    desiredRetention: { type: Number, enum: RETENTION_CHOICES, default: DEFAULT_RETENTION },
  },
  { timestamps: true },
);

/**
 * A streak freeze, bought with XP. It waits until a day ends without the goal,
 * then covers that day so the streak survives it.
 */
const streakFreezeSchema = new Schema(
  {
    /** The day it was bought, YYYY-MM-DD on the player's calendar. It covers that day or a later one. */
    boughtDay: { type: String, required: true },
    /** The XP it cost, kept per freeze so a later price change leaves past ones alone. */
    cost: { type: Number, required: true, min: 0 },
    /** The missed day it covered, or null while it is still held. */
    usedOn: { type: String, default: null },
  },
  { timestamps: true },
);

// One freeze per missed day, even when two requests spend freezes at once.
streakFreezeSchema.index(
  { usedOn: 1 },
  { unique: true, partialFilterExpression: { usedOn: { $type: "string" } } },
);

/**
 * What the AI wrote to learn a word from, saved on its card the first time a
 * Learn session needs it (see `Lesson` in src/lib/learn.ts).
 */
const lessonSchema = new Schema(
  {
    examples: {
      type: [{ _id: false, text: { type: String, required: true }, form: { type: String, required: true } }],
      default: [],
    },
    misuses: { type: [String], default: [] },
    partners: { type: [String], default: [] },
    confuseWith: {
      type: new Schema({ word: { type: String, required: true }, note: { type: String, required: true } }, { _id: false }),
      default: null,
    },
    madeAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

/**
 * A card's FSRS state (`FsrsState` in src/lib/srs/fsrs.ts). FSRS reads every
 * answer beside SM-2 and keeps its own state here, whichever of the two sets
 * the card's dates.
 */
const fsrsSchema = new Schema(
  {
    /** 0 new, 1 learning, 2 review, 3 relearning. */
    state: { type: Number, required: true },
    scheduleStatus: { type: String, required: true },
    /** Days until the chance of recalling it falls to 90%. */
    stability: { type: Number, required: true },
    /** 1 to 10: how slowly stability grows. */
    difficulty: { type: Number, required: true },
    /** When FSRS would bring it back. */
    dueAt: { type: Date, required: true },
    lastReviewAt: { type: Date, default: null },
    reps: { type: Number, required: true },
    lapses: { type: Number, required: true },
    /** FSRS's interval in whole days, 0 on a learning step. */
    scheduledDays: { type: Number, required: true },
    learningStep: { type: Number, required: true },
  },
  { _id: false },
);

const cardSchema = new Schema(
  {
    deckId: { type: Schema.Types.ObjectId, ref: "Deck", required: true, index: true },
    front: { type: String, required: true, trim: true },
    back: { type: String, required: true, trim: true },
    /** A sentence using the word, e.g. the line of a video it was picked from. Optional. */
    example: { type: String, default: "", trim: true },
    /**
     * Already known, so it skips Learn: a new card goes straight to review's
     * learning ladder. Set by "I already know this", the import's "I already
     * know these", or `known` on the API. A new card without it waits in Learn.
     */
    skipLearn: { type: Boolean, default: false },
    /**
     * Sentences to learn the word from. Null until a Learn session asks for
     * them, or, for a word already in review on a Mix deck, until review has
     * them written in the background to gap.
     */
    lesson: { type: lessonSchema, default: null },
    /** When review last failed to get this card's sentences written, so it waits before trying again. */
    lessonTriedAt: { type: Date, default: null },

    // --- scheduling state, mirroring ReviewState in src/lib/srs/types.ts ---
    state: {
      type: String,
      enum: ["new", "learning", "review", "relearning"],
      default: "new",
    },
    step: { type: Number, default: 0 },
    intervalDays: { type: Number, default: 0 },
    ease: { type: Number, default: DEFAULT_CONFIG.startingEase },
    due: { type: Date, default: () => new Date() },
    lapses: { type: Number, default: 0 },
    reps: { type: Number, default: 0 },
    /**
     * FSRS's own state for the card. Null for a card never answered, and for
     * one answered before FSRS ran until it is rebuilt from the card's history.
     */
    fsrs: { type: fsrsSchema, default: null },
  },
  { timestamps: true },
);

// The queue query: "cards in this deck that are due, soonest first".
cardSchema.index({ deckId: 1, due: 1 });
// Counting and drawing new cards.
cardSchema.index({ deckId: 1, state: 1 });

/**
 * One row per answer. Drives undo and the "answered today" count, shows review
 * history, and the record you would retune the scheduler against later.
 */
const reviewLogSchema = new Schema({
  cardId: { type: Schema.Types.ObjectId, ref: "Card", required: true, index: true },
  deckId: { type: Schema.Types.ObjectId, ref: "Deck", required: true },
  grade: { type: String, enum: [...GRADES], required: true },
  /**
   * The card's complete scheduling state before this answer. Undo restores it
   * verbatim, which is only possible because the whole of it is kept -- a
   * partial record would quietly lose the ease or the step.
   */
  before: {
    state: {
      type: String,
      enum: ["new", "learning", "review", "relearning"],
      required: true,
    },
    step: { type: Number, required: true },
    intervalDays: { type: Number, required: true },
    ease: { type: Number, required: true },
    due: { type: Date, required: true },
    lapses: { type: Number, required: true },
    reps: { type: Number, required: true },
    /** FSRS's state, so undo puts that back too. Null when it had none. */
    fsrs: { type: fsrsSchema, default: null },
  },
  /** The interval the answer gave, from whichever scheduler set the date. */
  intervalDaysAfter: { type: Number, required: true },
  easeAfter: { type: Number, required: true },
  /**
   * What each scheduler made of the answer, for the comparison on the progress
   * page. Rows from before FSRS ran get it when their card is rebuilt.
   */
  compare: {
    type: new Schema(
      {
        /**
         * How likely FSRS thought it was, just before the answer, that you
         * still knew the card. Null unless FSRS had the card in review.
         */
        recall: { type: Number, default: null },
        /** The interval FSRS gave, in whole days. 0 on a learning step. */
        fsrsDays: { type: Number, required: true },
        /** The interval SM-2 gave. */
        sm2Days: { type: Number, required: true },
        /** The one that set the card's date. */
        used: { type: String, enum: SCHEDULERS, required: true },
      },
      { _id: false },
    ),
    default: null,
  },
  reviewedAt: { type: Date, default: () => new Date() },
  /** How long the card was on screen, when the client reports it. */
  elapsedMs: { type: Number, default: null },
  /**
   * XP this answer earned. Kept on the row so undo takes the XP back with it.
   * Rows written before XP existed count as the base amount.
   */
  xp: { type: Number, default: XP_PER_ANSWER },
});

reviewLogSchema.index({ deckId: 1, reviewedAt: -1 });
// Daily counts for the streak, across every deck.
reviewLogSchema.index({ reviewedAt: -1 });

/**
 * One row per day of Word of the Day. The word is copied onto the row when it
 * is picked, so the history still reads right after the card is edited or
 * deleted, and the pick for a day never changes once made.
 */
const dailyWordSchema = new Schema(
  {
    /** YYYY-MM-DD on the player's calendar. */
    day: { type: String, required: true, unique: true },
    cardId: { type: Schema.Types.ObjectId, ref: "Card", required: true },
    deckId: { type: Schema.Types.ObjectId, ref: "Deck", required: true },
    deckName: { type: String, default: "" },
    front: { type: String, required: true },
    back: { type: String, required: true },
    /** Null until answered. */
    result: { type: String, enum: [...WORD_RESULTS], default: null },
    answeredAt: { type: Date, default: null },
    /**
     * The day (YYYY-MM-DD, player's calendar) a restore card brought this
     * missed day back to answer late. Null for a day answered on time.
     */
    restoredOn: { type: String, default: null },
    /** The XP the restore cost, kept per row so a later price change leaves past ones alone. */
    restoreCost: { type: Number, default: 0, min: 0 },
    /**
     * The XP that not knowing the word took off, kept per row like the
     * restore's. Zero when it was known, and on misses from before misses
     * cost XP.
     */
    missCost: { type: Number, default: 0, min: 0 },
    /**
     * The XP knowing the word earned, kept per row like the miss's cost. Zero
     * when it was missed, and on words known before knowing earned XP.
     */
    xp: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

// Counting the month's restore cards, and the XP spent on them.
dailyWordSchema.index(
  { restoredOn: 1 },
  { partialFilterExpression: { restoredOn: { $type: "string" } } },
);

/**
 * A boss: a word you keep forgetting, back for a week to be beaten. One row
 * per boss. Like the daily word, the word is copied onto the row, so the
 * trophy case still reads right after the card is edited or deleted.
 */
const bossSchema = new Schema(
  {
    /** The first and last day of its stay, YYYY-MM-DD on the player's calendar. */
    startDay: { type: String, required: true, unique: true },
    endDay: { type: String, required: true },
    cardId: { type: Schema.Types.ObjectId, ref: "Card", required: true },
    deckId: { type: Schema.Types.ObjectId, ref: "Deck", required: true },
    deckName: { type: String, default: "" },
    front: { type: String, required: true },
    back: { type: String, required: true },
    /** How many times the card had lapsed when it became a boss. */
    lapses: { type: Number, required: true },
    /** One fight a day, oldest first. */
    answers: {
      type: [
        {
          _id: false,
          day: { type: String, required: true },
          result: { type: String, enum: [...WORD_RESULTS], required: true },
        },
      ],
      default: [],
    },
    /** The day it was beaten, or null. */
    defeatedOn: { type: String, default: null },
    /** XP the win earned. It counts towards the player's XP like an answer's. */
    xp: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// The trophy case and the weekly recap: bosses by the day they were beaten.
bossSchema.index({ defeatedOn: -1 });

/**
 * A word in Learn: one row per card, from the day it is picked for a session
 * until long after it is learned. The word is copied onto the row, like a
 * boss's, so the recap still reads right after the card is edited or deleted,
 * and the XP it earned stays on the row the way an answer's stays on its
 * history row.
 */
const learningSchema = new Schema(
  {
    cardId: { type: Schema.Types.ObjectId, ref: "Card", required: true, unique: true },
    deckId: { type: Schema.Types.ObjectId, ref: "Deck", required: true },
    front: { type: String, required: true },
    /** The day it was picked, YYYY-MM-DD on the player's calendar. */
    pickedOn: { type: String, required: true },
    /** Tasks passed, in order. */
    passed: { type: [{ type: String, enum: [...LEARN_TASKS] }], default: [] },
    /** One entry per miss, naming the task. */
    misses: { type: [{ type: String, enum: [...LEARN_TASKS] }], default: [] },
    /** The day the last task was passed, or null while it is being learned. */
    finishedOn: { type: String, default: null },
    /** XP the word earned when it was learned. */
    xp: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// Today's words: the ones not finished, and the ones picked or finished today.
learningSchema.index({ finishedOn: 1 });
learningSchema.index({ pickedOn: 1 });

/**
 * A phone or browser that turned reminders on. One row per push subscription:
 * the endpoint is the address the browser's push service gave it, and the
 * keys encrypt what is sent there.
 */
const pushDeviceSchema = new Schema(
  {
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    /** The device's time zone when it subscribed, so the job knows whose evening it is. */
    timeZone: { type: String, default: "UTC" },
    lastSentAt: { type: Date, default: null },
  },
  { timestamps: true },
);

/**
 * A video's transcript, saved the first time it is opened so YouTube is asked
 * once per video, not on every visit. A video has one row for YouTube's
 * captions and, if someone uploads their own, a second under the language
 * "custom".
 */
const transcriptSchema = new Schema(
  {
    videoId: { type: String, required: true },
    lang: { type: String, required: true },
    languageName: { type: String, default: "" },
    /** YouTube's auto-generated captions, rather than ones a person wrote. */
    auto: { type: Boolean, default: false },
    title: { type: String, default: "" },
    source: { type: String, enum: ["youtube", "supadata", "upload"], required: true },
    /** False for pasted plain text, which has no times to follow the video by. */
    timed: { type: Boolean, default: true },
    lines: {
      type: [{ _id: false, start: { type: Number, required: true }, text: { type: String, required: true } }],
      default: [],
    },
  },
  { timestamps: true },
);

transcriptSchema.index({ videoId: 1, lang: 1 }, { unique: true });
// The "recently watched" list.
transcriptSchema.index({ updatedAt: -1 });

export type DeckDocument = InferSchemaType<typeof deckSchema>;
export type TranscriptDocument = InferSchemaType<typeof transcriptSchema>;
export type DailyWordDocument = InferSchemaType<typeof dailyWordSchema>;
export type BossDocument = InferSchemaType<typeof bossSchema>;
export type LearningDocument = InferSchemaType<typeof learningSchema>;
export type PushDeviceDocument = InferSchemaType<typeof pushDeviceSchema>;
export type ProfileDocument = InferSchemaType<typeof profileSchema>;
export type StreakFreezeDocument = InferSchemaType<typeof streakFreezeSchema>;
export type CardDocument = InferSchemaType<typeof cardSchema>;
export type ReviewLogDocument = InferSchemaType<typeof reviewLogSchema>;

/**
 * Compiling a model twice is an error in Mongoose, so a registered model is
 * normally reused. In development that reuse is a trap: a hot reload keeps the
 * *old* schema registered, so edits to a schema appear to do nothing and writes
 * fail validation against a schema no longer in the source. Outside production
 * the stale registration is therefore dropped first.
 *
 * Deliberately not a generic helper -- taking a `Schema` as a parameter makes
 * TypeScript instantiate Mongoose's schema types far enough to exhaust the
 * compiler's heap.
 */
function dropStaleModel(name: string): void {
  if (models[name] && process.env.NODE_ENV !== "production") {
    mongoose.deleteModel(name);
  }
}

dropStaleModel("Deck");
export const Deck: Model<DeckDocument> =
  (models.Deck as Model<DeckDocument>) || model("Deck", deckSchema);

dropStaleModel("Card");
export const Card: Model<CardDocument> =
  (models.Card as Model<CardDocument>) || model("Card", cardSchema);

dropStaleModel("ReviewLog");
export const ReviewLog: Model<ReviewLogDocument> =
  (models.ReviewLog as Model<ReviewLogDocument>) ||
  model("ReviewLog", reviewLogSchema);

dropStaleModel("Profile");
export const Profile: Model<ProfileDocument> =
  (models.Profile as Model<ProfileDocument>) || model("Profile", profileSchema);

dropStaleModel("StreakFreeze");
export const StreakFreeze: Model<StreakFreezeDocument> =
  (models.StreakFreeze as Model<StreakFreezeDocument>) || model("StreakFreeze", streakFreezeSchema);

dropStaleModel("DailyWord");
export const DailyWord: Model<DailyWordDocument> =
  (models.DailyWord as Model<DailyWordDocument>) || model("DailyWord", dailyWordSchema);

dropStaleModel("Boss");
export const Boss: Model<BossDocument> =
  (models.Boss as Model<BossDocument>) || model("Boss", bossSchema);

dropStaleModel("Learning");
export const Learning: Model<LearningDocument> =
  (models.Learning as Model<LearningDocument>) || model("Learning", learningSchema);

dropStaleModel("PushDevice");
export const PushDevice: Model<PushDeviceDocument> =
  (models.PushDevice as Model<PushDeviceDocument>) || model("PushDevice", pushDeviceSchema);

dropStaleModel("Transcript");
export const Transcript: Model<TranscriptDocument> =
  (models.Transcript as Model<TranscriptDocument>) || model("Transcript", transcriptSchema);
