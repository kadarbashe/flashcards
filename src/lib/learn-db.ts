import mongoose from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, Learning, Profile } from "@/lib/db/models";
import { toReviewState, WAITING_TO_LEARN } from "@/lib/decks";
import { fsrsConfigFor, getFsrsSettings } from "@/lib/fsrs-db";
import { dayKey, safeTimeZone } from "@/lib/game";
import {
  clampNewWords,
  decoysFor,
  DEFAULT_NEW_WORDS,
  isLearnTask,
  LEARN_TASKS,
  LEARN_XP,
  MORE_WORDS,
  nextTask,
  sentenceProblem,
  wordsToPick,
  type LearnTask,
  type Lesson,
  type SentenceCheck,
} from "@/lib/learn";
import { checkSentence, writeExample, writeLesson, type LearnAiOptions } from "@/lib/learn-ai";
import { learnedFsrs, withFsrsSchedule } from "@/lib/srs/fsrs";
import { learned } from "@/lib/srs/scheduler";
import { DEFAULT_CONFIG } from "@/lib/srs/types";

/** A word in today's Learn session, as the screen gets it. */
export interface LearnWord {
  cardId: string;
  deckName: string;
  front: string;
  back: string;
  /** Where the word was met, when the card has it. */
  example: string;
  /** Null until the AI has written it. */
  lesson: Lesson | null;
  passed: LearnTask[];
  /** Misses so far, per task. */
  misses: Partial<Record<LearnTask, number>>;
  finished: boolean;
  /** Other words from your cards to offer in Fill, the best first. */
  decoys: string[];
}

export interface LearnScreen {
  today: string;
  /** New words a day. */
  limit: number;
  /** Today's words: those carried over from earlier days first, then today's picks. */
  words: LearnWord[];
  /** Words waiting in Learn after today's. */
  waiting: number;
  /** XP from words learned today. */
  xpToday: number;
}

/** What the home screen's tile needs, read without picking anything. */
export interface LearnSummary {
  /** Words still to learn today, counting the ones not picked yet. */
  left: number;
  doneToday: number;
  /** Words waiting after today's. */
  waitingAfter: number;
}

type StoredRow = {
  _id: unknown;
  cardId: unknown;
  deckId: unknown;
  front: string;
  pickedOn: string;
  passed?: string[] | null;
  misses?: string[] | null;
  finishedOn?: string | null;
  xp?: number | null;
  createdAt?: Date;
};

type StoredLesson = {
  examples?: ReadonlyArray<{ text: string; form: string }> | null;
  misuses?: string[] | null;
  partners?: string[] | null;
  confuseWith?: { word: string; note: string } | null;
};

/** The Gemini settings Learn uses, or null when there is no key. */
export function learnAiOptions(): LearnAiOptions | null {
  const apiKey = process.env.GEMINI_API_KEY;
  return apiKey ? { apiKey, model: process.env.GEMINI_CHAT_MODEL } : null;
}

function lessonOf(stored: StoredLesson | null | undefined): Lesson | null {
  if (!stored || !stored.examples || stored.examples.length === 0) return null;
  return {
    examples: stored.examples.map((example) => ({ text: example.text, form: example.form })),
    misuses: [...(stored.misuses ?? [])],
    partners: [...(stored.partners ?? [])],
    confuseWith: stored.confuseWith ? { word: stored.confuseWith.word, note: stored.confuseWith.note } : null,
  };
}

/** Today's words: every one not finished, and every one picked or finished today. */
function todayFilter(today: string) {
  return { $or: [{ finishedOn: null }, { pickedOn: today }, { finishedOn: today }] };
}

function today(timeZoneRaw: string, now: Date): string {
  return dayKey(now, safeTimeZone(timeZoneRaw));
}

export async function getNewWordsPerDay(): Promise<number> {
  await connectToDatabase();
  const profile = await Profile.findOne({ key: "owner" }).select({ newWordsPerDay: 1 }).lean();
  return profile?.newWordsPerDay ? clampNewWords(profile.newWordsPerDay) : DEFAULT_NEW_WORDS;
}

export async function setNewWordsPerDay(count: number): Promise<number> {
  await connectToDatabase();
  const value = clampNewWords(count);
  await Profile.updateOne(
    { key: "owner" },
    { $set: { newWordsPerDay: value }, $setOnInsert: { key: "owner" } },
    { upsert: true },
  );
  return value;
}

/**
 * Today's rows: words carried over from earlier days first, then the rest in
 * the order their cards were made (an id grows with its card's age). A word
 * not finished whose card has gone, or that has since been marked as already
 * known, is dropped from Learn.
 */
async function loadToday(day: string): Promise<StoredRow[]> {
  const rows = await Learning.find(todayFilter(day)).sort({ pickedOn: 1, cardId: 1 }).lean<StoredRow[]>();
  const open = rows.filter((row) => !row.finishedOn);
  if (open.length === 0) return rows;

  const cards = await Card.find({ _id: { $in: open.map((row) => row.cardId) }, ...WAITING_TO_LEARN })
    .select({ _id: 1 })
    .lean();
  const still = new Set(cards.map((card) => String(card._id)));
  const gone = open.filter((row) => !still.has(String(row.cardId)));
  if (gone.length === 0) return rows;

  await Learning.deleteMany({ _id: { $in: gone.map((row) => row._id) }, finishedOn: null });
  const dropped = new Set(gone.map((row) => String(row._id)));
  return rows.filter((row) => !dropped.has(String(row._id)));
}

/**
 * Pick up to `count` more words for `day`, oldest card first, leaving out the
 * ones already being learned. Two requests picking at once land on the same
 * rows: a row is keyed by its card, and only inserted when the card has none.
 */
async function pickWords(day: string, count: number, taken: readonly unknown[]): Promise<void> {
  if (count <= 0) return;
  const cards = await Card.find({ ...WAITING_TO_LEARN, _id: { $nin: taken } })
    .sort({ createdAt: 1, _id: 1 })
    .limit(count)
    .select({ deckId: 1, front: 1 })
    .lean();

  await Promise.all(
    cards.map(async (card) => {
      try {
        await Learning.updateOne(
          { cardId: card._id },
          { $setOnInsert: { cardId: card._id, deckId: card.deckId, front: card.front, pickedOn: day } },
          { upsert: true },
        );
      } catch (error) {
        // Another request inserted it first: its row stands.
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    }),
  );
}

function missesOf(row: StoredRow): Partial<Record<LearnTask, number>> {
  const counts: Partial<Record<LearnTask, number>> = {};
  for (const task of row.misses ?? []) {
    if (isLearnTask(task)) counts[task] = (counts[task] ?? 0) + 1;
  }
  return counts;
}

/** The screen for today's rows. */
async function screenFrom(rows: StoredRow[], day: string, limit: number): Promise<LearnScreen> {
  const ids = rows.map((row) => row.cardId);
  const openIds = rows.filter((row) => !row.finishedOn).map((row) => row.cardId);

  const [cards, pool, waiting] = await Promise.all([
    Card.find({ _id: { $in: ids } })
      .select({ deckId: 1, front: 1, back: 1, example: 1, lesson: 1 })
      .lean(),
    Card.find().select({ front: 1, back: 1 }).lean(),
    Card.countDocuments({ ...WAITING_TO_LEARN, _id: { $nin: openIds } }),
  ]);
  const decks = await Deck.find({ _id: { $in: [...new Set(cards.map((card) => String(card.deckId)))] } })
    .select({ name: 1 })
    .lean();
  const deckNames = new Map(decks.map((deck) => [String(deck._id), deck.name]));
  const byId = new Map(cards.map((card) => [String(card._id), card]));

  const words: LearnWord[] = rows.map((row) => {
    const card = byId.get(String(row.cardId));
    const front = card?.front ?? row.front;
    const back = card?.back ?? "";
    return {
      cardId: String(row.cardId),
      deckName: card ? (deckNames.get(String(card.deckId)) ?? "") : "",
      front,
      back,
      example: card?.example ?? "",
      lesson: lessonOf(card?.lesson as StoredLesson | null | undefined),
      passed: (row.passed ?? []).filter(isLearnTask),
      misses: missesOf(row),
      finished: Boolean(row.finishedOn),
      decoys: row.finishedOn ? [] : decoysFor({ front, back }, pool),
    };
  });

  return {
    today: day,
    limit,
    words,
    waiting,
    xpToday: rows.filter((row) => row.finishedOn === day).reduce((sum, row) => sum + (row.xp ?? 0), 0),
  };
}

/**
 * Today's Learn session, picking words for it when today has fewer than the
 * day's limit. Words not finished on an earlier day come first and count
 * towards today's. Picks are saved, so they stay the same all day.
 */
export async function getLearnScreen(timeZoneRaw: string, now: Date = new Date()): Promise<LearnScreen> {
  await connectToDatabase();
  const day = today(timeZoneRaw, now);
  const limit = await getNewWordsPerDay();

  let rows = await loadToday(day);
  const missing = wordsToPick(limit, rows.length);
  if (missing > 0) {
    await pickWords(day, missing, rows.filter((row) => !row.finishedOn).map((row) => row.cardId));
    rows = await loadToday(day);
  }
  return screenFrom(rows, day, limit);
}

/** More words for today, past the day's limit: the "5 more" button. */
export async function learnMore(timeZoneRaw: string, now: Date = new Date()): Promise<LearnScreen> {
  await connectToDatabase();
  const day = today(timeZoneRaw, now);
  const [limit, rows] = await Promise.all([getNewWordsPerDay(), loadToday(day)]);
  await pickWords(day, MORE_WORDS, rows.filter((row) => !row.finishedOn).map((row) => row.cardId));
  return screenFrom(await loadToday(day), day, limit);
}

/** The home tile's numbers. Nothing is picked or written. */
export async function getLearnSummary(timeZoneRaw: string, now: Date = new Date()): Promise<LearnSummary> {
  await connectToDatabase();
  const day = today(timeZoneRaw, now);
  const [limit, rows] = await Promise.all([
    getNewWordsPerDay(),
    Learning.find(todayFilter(day)).select({ cardId: 1, finishedOn: 1 }).lean(),
  ]);
  const open = rows.filter((row) => !row.finishedOn);
  const outside = await Card.countDocuments({ ...WAITING_TO_LEARN, _id: { $nin: open.map((row) => row.cardId) } });
  const fresh = Math.min(wordsToPick(limit, rows.length), outside);
  return {
    left: open.length + fresh,
    doneToday: rows.filter((row) => row.finishedOn === day).length,
    waitingAfter: outside - fresh,
  };
}

export type PrepareOutcome =
  | { ok: true; screen: LearnScreen; failed: string[] }
  | { ok: false; message: string };

/**
 * Have the AI write the sentences for today's words that have none yet, all at
 * once, and save them on the cards. `failed` names the words it could not do.
 */
export async function prepareLessons(timeZoneRaw: string, now: Date = new Date()): Promise<PrepareOutcome> {
  const ai = learnAiOptions();
  if (!ai) return { ok: false, message: "Learn needs GEMINI_API_KEY on the server." };

  const screen = await getLearnScreen(timeZoneRaw, now);
  const needed = screen.words.filter((word) => !word.finished && word.lesson === null && word.back !== "");
  const results = await Promise.all(
    needed.map(async (word) => {
      const lesson = await writeLesson({ front: word.front, back: word.back, example: word.example }, ai);
      if (lesson) {
        await Card.updateOne(
          { _id: new mongoose.Types.ObjectId(word.cardId) },
          { $set: { lesson: { ...lesson, madeAt: now } } },
        );
      }
      return { cardId: word.cardId, ok: lesson !== null };
    }),
  );
  const failed = results.filter((result) => !result.ok).map((result) => result.cardId);
  const done = new Set(results.filter((result) => result.ok).map((result) => result.cardId));
  return {
    ok: true,
    screen: done.size > 0 ? await getLearnScreen(timeZoneRaw, now) : screen,
    failed,
  };
}

export type TaskOutcome =
  | { ok: true; finished: boolean; xp: number; passed: LearnTask[]; misses: Partial<Record<LearnTask, number>> }
  | { ok: false; message: string };

/**
 * Save one task's result. Tasks go in order, so only the word's next task is
 * taken. Passing the last one finishes the word: it goes into review, due
 * tomorrow, and earns its XP. A miss is counted and the task stays to do.
 */
export async function recordTask(
  cardIdRaw: unknown,
  task: unknown,
  passed: unknown,
  timeZoneRaw: string,
  now: Date = new Date(),
): Promise<TaskOutcome> {
  if (typeof cardIdRaw !== "string" || !mongoose.Types.ObjectId.isValid(cardIdRaw)) {
    return { ok: false, message: "That word could not be found." };
  }
  if (!isLearnTask(task) || typeof passed !== "boolean") {
    return { ok: false, message: "That answer could not be read." };
  }
  await connectToDatabase();
  const cardId = new mongoose.Types.ObjectId(cardIdRaw);
  const row = await Learning.findOne({ cardId, finishedOn: null }).lean<StoredRow>();
  if (!row) return { ok: false, message: "That word is not being learned any more." };

  const done = (row.passed ?? []).filter(isLearnTask);
  const expected = nextTask(done);
  if (task !== expected) {
    return done.includes(task)
      ? { ok: true, finished: false, xp: 0, passed: done, misses: missesOf(row) }
      : { ok: false, message: "That task is not up yet." };
  }

  if (!passed) {
    await Learning.updateOne({ _id: row._id, finishedOn: null }, { $push: { misses: task } });
    const saved = await Learning.findById(row._id).lean<StoredRow>();
    return { ok: true, finished: false, xp: 0, passed: done, misses: missesOf(saved ?? row) };
  }

  const last = task === LEARN_TASKS[LEARN_TASKS.length - 1];
  if (!last) {
    await Learning.updateOne({ _id: row._id, passed: { $ne: task } }, { $push: { passed: task } });
    return { ok: true, finished: false, xp: 0, passed: [...done, task], misses: missesOf(row) };
  }

  const finished = await Learning.updateOne(
    { _id: row._id, finishedOn: null },
    { $set: { finishedOn: today(timeZoneRaw, now), xp: LEARN_XP }, $push: { passed: task } },
  );
  if (finished.modifiedCount === 0) {
    return { ok: true, finished: true, xp: 0, passed: [...done, task], misses: missesOf(row) };
  }

  // Into review, as if it had walked the learning ladder: SM-2's first
  // interval, or FSRS's when FSRS sets the dates. FSRS starts its state here
  // either way.
  const card = await Card.findOne({ _id: cardId, state: "new" });
  if (card) {
    const [deck, settings] = await Promise.all([
      Deck.findById(card.deckId).select({ learningStepsMinutes: 1, relearningStepsMinutes: 1 }).lean(),
      getFsrsSettings(),
    ]);
    const sm2 = learned(toReviewState(card), { now });
    const fsrs = await learnedFsrs(String(card._id), now, fsrsConfigFor(deck ?? DEFAULT_CONFIG, settings.retention)).catch(
      (error: unknown) => {
        console.error("FSRS could not start this word; SM-2 scheduled it alone.", error);
        return null;
      },
    );
    const after = settings.scheduler === "fsrs" && fsrs ? withFsrsSchedule(sm2, fsrs) : sm2;
    await Card.updateOne(
      { _id: cardId, state: "new" },
      {
        $set: {
          state: after.state,
          step: after.step,
          intervalDays: after.intervalDays,
          ease: after.ease,
          due: after.due,
          ...(fsrs ? { fsrs } : {}),
        },
      },
    );
  }
  return { ok: true, finished: true, xp: LEARN_XP, passed: [...done, task], misses: missesOf(row) };
}

/**
 * "I already know this": the word leaves Learn and goes to review's learning
 * ladder as a new card. Its place in today's words goes to the next one
 * waiting. Returns the card's deck, or null when it is not waiting in Learn.
 */
export async function skipLearning(cardIdRaw: unknown): Promise<string | null> {
  if (typeof cardIdRaw !== "string" || !mongoose.Types.ObjectId.isValid(cardIdRaw)) return null;
  await connectToDatabase();
  const cardId = new mongoose.Types.ObjectId(cardIdRaw);
  const card = await Card.findOneAndUpdate({ _id: cardId, state: "new" }, { $set: { skipLearn: true } })
    .select({ deckId: 1 })
    .lean();
  if (!card) return null;
  await Learning.deleteOne({ cardId, finishedOn: null });
  return String(card.deckId);
}

export type SentenceOutcome =
  /** `verdict` is null when the AI could not check it: you judge it yourself. */
  | { ok: true; verdict: SentenceCheck | null }
  | { ok: false; message: string };

/** The AI's verdict on a sentence of your own for a word. */
export async function checkLearnSentence(cardIdRaw: unknown, sentenceRaw: unknown): Promise<SentenceOutcome> {
  if (typeof cardIdRaw !== "string" || !mongoose.Types.ObjectId.isValid(cardIdRaw)) {
    return { ok: false, message: "That word could not be found." };
  }
  const sentence = typeof sentenceRaw === "string" ? sentenceRaw.trim() : "";
  const problem = sentenceProblem(sentence);
  if (problem) return { ok: false, message: problem };

  await connectToDatabase();
  const card = await Card.findById(cardIdRaw).select({ front: 1, back: 1 }).lean();
  if (!card) return { ok: false, message: "That word could not be found." };

  const ai = learnAiOptions();
  const verdict = ai ? await checkSentence({ front: card.front, back: card.back }, sentence, ai) : null;
  return { ok: true, verdict };
}

export type ExampleOutcome = { ok: true; lesson: Lesson } | { ok: false; message: string };

/** "This is wrong": a new sentence in place of example `index`. */
export async function replaceExample(cardIdRaw: unknown, index: unknown): Promise<ExampleOutcome> {
  if (typeof cardIdRaw !== "string" || !mongoose.Types.ObjectId.isValid(cardIdRaw)) {
    return { ok: false, message: "That word could not be found." };
  }
  await connectToDatabase();
  const card = await Card.findById(cardIdRaw).select({ front: 1, back: 1, lesson: 1 }).lean();
  const lesson = lessonOf(card?.lesson as StoredLesson | null | undefined);
  if (!card || !lesson) return { ok: false, message: "That word has no sentences yet." };
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= lesson.examples.length) {
    return { ok: false, message: "That sentence could not be found." };
  }

  const ai = learnAiOptions();
  if (!ai) return { ok: false, message: "Learn needs GEMINI_API_KEY on the server." };
  const avoid = [...lesson.examples.map((example) => example.text), ...lesson.misuses];
  const example = await writeExample({ front: card.front, back: card.back }, avoid, ai);
  if (!example) return { ok: false, message: "A new sentence could not be written. Try again." };

  const old = lesson.examples[index];
  const swapped = await Card.updateOne(
    { _id: card._id, [`lesson.examples.${index}.text`]: old.text },
    { $set: { [`lesson.examples.${index}`]: example } },
  );
  if (swapped.modifiedCount === 0) return { ok: false, message: "That sentence was already changed." };

  const examples = lesson.examples.map((item, at) => (at === index ? example : item));
  return { ok: true, lesson: { ...lesson, examples } };
}

/** XP from words learned, all time. Part of the player's XP. */
export async function learnXp(): Promise<number> {
  await connectToDatabase();
  const [row] = await Learning.aggregate<{ xp: number }>([
    { $group: { _id: null, xp: { $sum: { $ifNull: ["$xp", 0] } } } },
  ]);
  return row?.xp ?? 0;
}
