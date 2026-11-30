import mongoose from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, ReviewLog } from "@/lib/db/models";
import { promotion, type Tier } from "@/lib/collection";
import { configFor, toReviewState } from "@/lib/decks";
import { fsrsConfigFor, fsrsStateOf, getFsrsSettings, toFsrsState } from "@/lib/fsrs-db";
import { xpFor } from "@/lib/game";
import { answerFsrs, withFsrsSchedule, type FsrsAnswer, type FsrsState } from "@/lib/srs/fsrs";
import { review } from "@/lib/srs/scheduler";
import { GRADES, type Grade } from "@/lib/srs/types";

/** A card that just moved up a rank in the collection. */
export interface RankUp {
  front: string;
  tier: Tier;
}

/**
 * Answer one stored card: run it through the scheduler, save the new state and
 * write the history row.
 *
 * Both schedulers read every answer. SM-2 sets the card's dates unless FSRS is
 * switched on; the other one's result goes on the history row, for the
 * comparison on the progress page. FSRS keeps its own state on the card
 * either way. If FSRS fails, the answer still counts, scheduled by SM-2.
 *
 * Kept out of the Server Action so it can be tested against a real database
 * without a request context. The action is a thin wrapper that adds cache
 * revalidation on top.
 *
 * `combo` is how many answers in a row the session is on, counting this one.
 * It only sets the XP the answer is worth; the grade alone decides scheduling.
 *
 * `rankUp` is set when the answer moved the card up a rank in the collection
 * (Bronze, Silver, Gold), so the screen can celebrate it.
 */
export async function answerCard(
  cardId: string,
  grade: Grade,
  elapsedMs: number | null = null,
  combo = 1,
  now: Date = new Date(),
): Promise<{ deckId: string; xp: number; rankUp: RankUp | null }> {
  if (!mongoose.Types.ObjectId.isValid(cardId)) {
    throw new Error("Unknown card.");
  }
  if (!GRADES.includes(grade)) {
    throw new Error(`Unknown grade: ${grade}`);
  }

  await connectToDatabase();

  const card = await Card.findById(cardId);
  if (!card) throw new Error("Unknown card.");

  const [deck, settings] = await Promise.all([Deck.findById(card.deckId).lean(), getFsrsSettings()]);
  if (!deck) throw new Error("Unknown deck.");

  const before = toReviewState(card);
  const sm2 = review(before, grade, { now, config: configFor(deck) });

  let fsrsBefore: FsrsState | null = toFsrsState(card.fsrs);
  let fsrs: FsrsAnswer | null = null;
  try {
    const config = fsrsConfigFor(deck, settings.retention);
    fsrsBefore = await fsrsStateOf(card, config, now);
    fsrs = await answerFsrs(fsrsBefore, String(card._id), grade, now, config);
  } catch (error) {
    console.error("FSRS could not read this answer; SM-2 scheduled it alone.", error);
  }
  const used = settings.scheduler === "fsrs" && fsrs ? "fsrs" : "sm2";
  const after = used === "fsrs" && fsrs ? withFsrsSchedule(sm2, fsrs.after) : sm2;

  card.set({
    state: after.state,
    step: after.step,
    intervalDays: after.intervalDays,
    ease: after.ease,
    due: after.due,
    lapses: after.lapses,
    reps: after.reps,
    ...(fsrs ? { fsrs: fsrs.after } : {}),
  });

  // The history row goes first, deliberately. These two writes are not atomic
  // (transactions would need a replica set, which rules out a standalone test
  // server), so the order decides what a half-failure leaves behind. Log first
  // means a failed log leaves the card untouched and the answer simply does not
  // count; card first would mutate the card with no way to undo it and no entry
  // against the daily new-card cap.
  const xp = xpFor(combo);
  const log = await ReviewLog.create({
    cardId: card._id,
    deckId: card.deckId,
    grade,
    before: { ...before, fsrs: fsrsBefore },
    intervalDaysAfter: after.intervalDays,
    easeAfter: after.ease,
    compare: fsrs
      ? { recall: fsrs.recall, fsrsDays: fsrs.after.scheduledDays, sm2Days: sm2.intervalDays, used }
      : null,
    reviewedAt: now,
    elapsedMs: elapsedMs !== null && elapsedMs > 0 ? Math.round(elapsedMs) : null,
    xp,
  });

  try {
    await card.save();
  } catch (error) {
    // Roll the log back so it cannot be undone into a state that never happened.
    await ReviewLog.findByIdAndDelete(log._id);
    throw error;
  }

  const tier = promotion(before, after);
  return {
    deckId: String(card.deckId),
    xp,
    rankUp: tier ? { front: card.front, tier } : null,
  };
}

/**
 * Undo the most recent answer in a deck.
 *
 * The card is restored from the snapshot taken before that answer and the
 * history row is dropped. Returns the card that was put back, so the screen can
 * show it again, or null when there is nothing to undo.
 */
export async function undoLastAnswer(deckId: string): Promise<string | null> {
  if (!mongoose.Types.ObjectId.isValid(deckId)) return null;

  await connectToDatabase();

  const last = await ReviewLog.findOne({ deckId: new mongoose.Types.ObjectId(deckId) })
    .sort({ reviewedAt: -1 })
    .lean();
  // A row with no snapshot cannot be undone: restoring half a card would be
  // worse than refusing.
  if (!last?.before) return null;
  const { before } = last;

  await Card.findByIdAndUpdate(last.cardId, {
    state: before.state,
    step: before.step,
    intervalDays: before.intervalDays,
    ease: before.ease,
    due: before.due,
    lapses: before.lapses,
    reps: before.reps,
    // Null for a card FSRS had not seen: its next answer starts it afresh.
    fsrs: before.fsrs ?? null,
  });
  await ReviewLog.findByIdAndDelete(last._id);

  return String(last.cardId);
}
