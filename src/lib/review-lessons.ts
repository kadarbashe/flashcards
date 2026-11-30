/**
 * Sentences for review's gap question, written in the background.
 *
 * A Mix deck gaps the sentences Learn had the AI write for a word. Words that
 * went into review another way (marked as already known, or learned before
 * Learn existed) have none, so review has them written a few at a time: when
 * a session opens and after each answer, soonest due first, so the cards
 * about to come up get theirs before the rest. It never holds up an answer.
 * Until a card has sentences, Mix takes turns between the word and the
 * meaning on it.
 */
import mongoose from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck } from "@/lib/db/models";
import { writeLesson, type LearnAiOptions } from "@/lib/learn-ai";
import { learnAiOptions } from "@/lib/learn-db";
import { parseShowFirst } from "@/lib/show-first";

/** Lessons written when a review session opens. */
export const LESSONS_PER_SESSION = 3;
/** Lessons written after each answer. */
export const LESSONS_PER_ANSWER = 1;
/**
 * A card whose sentences could not be written waits this long before the next
 * try, so a word the AI cannot do is not sent again with every answer.
 */
export const LESSON_RETRY_MS = 86_400_000;

/** One background job at a time: a quick run of answers should not stack up Gemini calls. */
let busy = false;

export interface ReviewLessonOptions {
  /** Gemini settings. Read from the environment when left out; null means no AI. */
  ai?: LearnAiOptions | null;
  now?: Date;
}

/**
 * Write sentences for up to `limit` cards in `deckIdRaw` that review serves
 * and that have none. Only for a Mix deck, only with a Gemini key. Returns
 * how many were written. It never throws: it runs after the response, where
 * nobody could act on an error.
 */
export async function writeReviewLessons(
  deckIdRaw: string,
  limit: number,
  options: ReviewLessonOptions = {},
): Promise<number> {
  const ai = options.ai === undefined ? learnAiOptions() : options.ai;
  if (busy || !ai || limit <= 0 || !mongoose.Types.ObjectId.isValid(deckIdRaw)) return 0;

  busy = true;
  try {
    await connectToDatabase();
    const deckId = new mongoose.Types.ObjectId(deckIdRaw);
    const deck = await Deck.findById(deckId).select({ showFirst: 1 }).lean();
    if (!deck || parseShowFirst(deck.showFirst) !== "mix") return 0;

    const now = options.now ?? new Date();
    const cards = await Card.find({
      deckId,
      lesson: null,
      back: { $ne: "" },
      $and: [
        // What review serves: anything past new, and new words that skipped Learn.
        // A word still waiting in Learn gets its sentences there.
        { $or: [{ state: { $ne: "new" } }, { skipLearn: true }] },
        { $or: [{ lessonTriedAt: null }, { lessonTriedAt: { $lte: new Date(now.getTime() - LESSON_RETRY_MS) } }] },
      ],
    })
      .sort({ due: 1 })
      .limit(limit)
      .select({ front: 1, back: 1, example: 1 })
      .lean();

    let written = 0;
    for (const card of cards) {
      const lesson = await writeLesson({ front: card.front, back: card.back, example: card.example ?? "" }, ai);
      if (!lesson) {
        await Card.updateOne({ _id: card._id }, { $set: { lessonTriedAt: now } });
        // Most failures are Gemini being busy or out of allowance, which the
        // next card would hit too.
        break;
      }
      // `lesson: null` keeps a Learn session that wrote one meanwhile from being overwritten.
      await Card.updateOne({ _id: card._id, lesson: null }, { $set: { lesson: { ...lesson, madeAt: now } } });
      written += 1;
    }
    return written;
  } catch (error) {
    console.warn("Could not write review sentences:", error);
    return 0;
  } finally {
    busy = false;
  }
}
