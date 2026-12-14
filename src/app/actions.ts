"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import mongoose from "mongoose";

import { requireSession } from "@/lib/auth-guard";
import { fightBoss, type BossOutcome } from "@/lib/boss-db";
import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, ReviewLog } from "@/lib/db/models";
import {
  getNextCard,
  recordBlitzScore,
  type NextCardResult,
  type QueueOptions,
} from "@/lib/decks";
import { addCardsToDeck } from "@/lib/cards";
import { cardCountLabel, deckFullMessage, parseMaxCards } from "@/lib/deck-limit";
import { setFsrsSettings, type FsrsSettings } from "@/lib/fsrs-db";
import { parseCards, SEPARATORS, type SeparatorName } from "@/lib/import";
import type { LearnTask } from "@/lib/learn";
import {
  checkLearnSentence,
  getLearnScreen,
  learnMore,
  prepareLessons,
  recordTask,
  replaceExample,
  setNewWordsPerDay,
  skipLearning,
  type ExampleOutcome,
  type LearnScreen,
  type PrepareOutcome,
  type SentenceOutcome,
  type TaskOutcome,
} from "@/lib/learn-db";
import { requestTimeZone } from "@/lib/request-time-zone";
import {
  isDeviceSubscription,
  removeDevice,
  saveDevice,
  sendTestReminder,
  vapidKeys,
} from "@/lib/reminders-db";
import { answerCard, undoLastAnswer } from "@/lib/review";
import { LESSONS_PER_ANSWER, writeReviewLessons } from "@/lib/review-lessons";
import type { Grade } from "@/lib/srs/types";
import { parseShowFirst } from "@/lib/show-first";
import { getPlayerStats, setDailyGoal, type SessionResult } from "@/lib/stats";
import { buyFreeze, type BuyOutcome } from "@/lib/streak-freeze-db";
import type { WordResult } from "@/lib/word-of-the-day";
import {
  answerWordOfTheDay,
  restoreWordDay,
  restoreXpSpent,
  type AnswerOutcome,
  type RestoreOutcome,
} from "@/lib/word-of-the-day-db";

/** The next card plus fresh XP and streak numbers for the HUD. */
async function withPlayer(next: Promise<NextCardResult>): Promise<SessionResult> {
  const [queue, player] = await Promise.all([
    next,
    requestTimeZone().then((timeZone) => getPlayerStats(timeZone)),
  ]);
  return { ...queue, player };
}

/**
 * Every action starts with `requireSession()`.
 *
 * Server Actions are POST endpoints that can be called directly, without a page
 * ever being rendered, and the proxy checks nothing. The check belongs next to
 * the write.
 */

export interface FormState {
  ok: boolean;
  message: string;
  /** Lines the import could not use, so the user can fix and re-paste them. */
  details?: string[];
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export async function createDeck(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireSession();
  const name = text(formData, "name");
  if (name === "") {
    return { ok: false, message: "Give the deck a name." };
  }

  await connectToDatabase();
  const deck = await Deck.create({
    name,
    description: text(formData, "description"),
  });

  revalidatePath("/");
  redirect(`/decks/${String(deck._id)}`);
}

export async function updateDeckSettings(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireSession();
  const id = text(formData, "deckId");
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return { ok: false, message: "That deck no longer exists." };
  }

  const steps = parseSteps(text(formData, "learningStepsMinutes"));
  const relearningSteps = parseSteps(text(formData, "relearningStepsMinutes"));

  if (steps.length === 0) {
    return { ok: false, message: "Learning steps need at least one value, in minutes." };
  }

  const maxCards = parseMaxCards(text(formData, "maxCards"));
  if (!maxCards.ok) return { ok: false, message: maxCards.message };

  await connectToDatabase();
  const deck = await Deck.findByIdAndUpdate(id, {
    name: text(formData, "name") || undefined,
    description: text(formData, "description"),
    learningStepsMinutes: steps,
    relearningStepsMinutes: relearningSteps,
    showFirst: parseShowFirst(text(formData, "showFirst")),
    maxCards: maxCards.value,
  });
  if (!deck) return { ok: false, message: "That deck no longer exists." };

  revalidatePath("/");
  revalidatePath(`/decks/${id}`);

  // A limit below what the deck holds keeps every card; it only stops new ones.
  if (maxCards.value !== null) {
    const cardCount = await Card.countDocuments({ deckId: deck._id });
    if (cardCount >= maxCards.value) {
      return {
        ok: true,
        message: `Settings saved. The deck is full at ${cardCountLabel(cardCount, maxCards.value)}, so it takes no new cards${
          cardCount > maxCards.value ? " until it is back under the limit" : ""
        }.`,
      };
    }
  }
  return { ok: true, message: "Settings saved." };
}

/** "1, 10" or "1 10" into [1, 10]. Non-numbers and zeroes are dropped. */
function parseSteps(value: string): number[] {
  return value
    .split(/[,\s]+/)
    .map((part) => Number(part))
    .filter((minutes) => Number.isFinite(minutes) && minutes > 0);
}

export async function deleteDeck(formData: FormData): Promise<void> {
  await requireSession();
  const id = text(formData, "deckId");
  if (!mongoose.Types.ObjectId.isValid(id)) return;

  await connectToDatabase();
  const deckId = new mongoose.Types.ObjectId(id);
  // Delete the cards and history too, or they become unreachable rows.
  await Promise.all([
    Card.deleteMany({ deckId }),
    ReviewLog.deleteMany({ deckId }),
    Deck.findByIdAndDelete(deckId),
  ]);

  revalidatePath("/");
  redirect("/");
}

export async function importCards(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireSession();
  const id = text(formData, "deckId");
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return { ok: false, message: "That deck no longer exists." };
  }

  const raw = String(formData.get("text") ?? "");
  const separatorName = text(formData, "separator");
  const separator: SeparatorName =
    separatorName in SEPARATORS ? (separatorName as SeparatorName) : "tab";

  const { cards, skipped } = parseCards(raw, { separator });
  if (cards.length === 0) {
    return {
      ok: false,
      message: skipped.length
        ? "Nothing could be imported from that."
        : "Paste some cards first.",
      details: skipped.map(describeSkipped),
    };
  }

  const known = formData.get("known") === "on";
  const result = await addCardsToDeck(id, cards, { known });
  if (!result.ok) {
    return { ok: false, message: "That deck no longer exists." };
  }

  revalidatePath("/");
  revalidatePath("/learn");
  revalidatePath(`/decks/${id}`);

  // Nothing went in because the deck was already full: say only that.
  if (result.added === 0 && result.overLimit > 0 && result.maxCards !== null) {
    return {
      ok: false,
      message: `${deckFullMessage(result.deck.name, result.maxCards)} Raise the limit in Deck settings or delete some cards first.`,
      details: skipped.map(describeSkipped),
    };
  }

  const parts = [
    `Added ${result.added} ${result.added === 1 ? "card" : "cards"}${
      result.added > 0 ? (known ? ", straight to review" : " to learn") : ""
    }.`,
  ];
  if (result.overLimit > 0 && result.maxCards !== null) {
    parts.push(`${result.overLimit} not added: ${deckFullMessage(result.deck.name, result.maxCards)}`);
  }
  if (result.duplicatesInDeck > 0) {
    parts.push(`${result.duplicatesInDeck} already in the deck.`);
  }
  if (skipped.length > 0) parts.push(`${skipped.length} skipped.`);

  return {
    ok: result.added > 0,
    message: parts.join(" "),
    details: skipped.map(describeSkipped),
  };
}

/** Add a single card from the two-field form on the deck page. */
export async function createCard(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireSession();
  const deckId = text(formData, "deckId");
  const front = text(formData, "front");
  const back = text(formData, "back");

  if (front === "" || back === "") {
    return { ok: false, message: "Fill in both the question and the answer." };
  }

  const result = await addCardsToDeck(deckId, [{ front, back }]);
  if (!result.ok) {
    return { ok: false, message: "That deck no longer exists." };
  }

  revalidatePath("/");
  revalidatePath(`/decks/${deckId}`);

  if (result.rejected.length > 0) {
    return { ok: false, message: result.rejected[0].reason };
  }
  if (result.overLimit > 0 && result.maxCards !== null) {
    return {
      ok: false,
      message: `${deckFullMessage(result.deck.name, result.maxCards)} Raise the limit in Deck settings or delete a card first.`,
    };
  }
  if (result.added === 0) {
    return { ok: false, message: "That question is already in this deck." };
  }

  revalidatePath("/learn");
  return { ok: true, message: "Card added. It waits in Learn." };
}

function describeSkipped(entry: { line: number; text: string; reason: string }): string {
  const preview = entry.text.length > 60 ? `${entry.text.slice(0, 60)}...` : entry.text;
  return `Line ${entry.line}: ${entry.reason} - ${preview}`;
}

export async function deleteCard(formData: FormData): Promise<void> {
  await requireSession();
  const cardId = text(formData, "cardId");
  const deckId = text(formData, "deckId");
  if (!mongoose.Types.ObjectId.isValid(cardId)) return;

  await connectToDatabase();
  await Promise.all([
    Card.findByIdAndDelete(cardId),
    ReviewLog.deleteMany({ cardId: new mongoose.Types.ObjectId(cardId) }),
  ]);

  revalidatePath("/");
  if (mongoose.Types.ObjectId.isValid(deckId)) revalidatePath(`/decks/${deckId}`);
}

/**
 * Answer one card and hand back whatever comes next.
 *
 * Returning the next card keeps the queue on the server: the client never has
 * to work out whether a one-minute learning step has come back around. The
 * scheduling itself lives in `answerCard`, which is testable on its own.
 *
 * `combo` is the session's answers-in-a-row count, which sets the XP.
 */
export async function gradeCard(
  cardId: string,
  grade: Grade,
  elapsedMs: number | null,
  options: QueueOptions = {},
  combo = 1,
): Promise<SessionResult> {
  await requireSession();
  const { deckId, rankUp } = await answerCard(cardId, grade, elapsedMs, combo);
  // The next cards' sentences for Mix's gap question, once the answer is back.
  after(() => writeReviewLessons(deckId, LESSONS_PER_ANSWER));

  revalidatePath("/");
  revalidatePath(`/decks/${deckId}`);

  return { ...(await withPlayer(getNextCard(deckId, options))), rankUp };
}

/**
 * Put the last answer back and show that card again. The restored card is
 * forced to the front of the queue so the undo is visibly the thing that
 * happened, rather than whatever else happened to be due.
 */
export async function undoLastGrade(
  deckId: string,
  options: QueueOptions = {},
): Promise<SessionResult> {
  await requireSession();
  const restored = await undoLastAnswer(deckId);

  revalidatePath("/");
  revalidatePath(`/decks/${deckId}`);

  return withPlayer(getNextCard(deckId, { ...options, prefer: restored ?? undefined }));
}

/**
 * Re-read the queue without answering anything. The review screen calls this
 * when a learning step it was counting down to comes due.
 */
export async function refreshQueue(
  deckId: string,
  options: QueueOptions = {},
): Promise<SessionResult> {
  await requireSession();
  return withPlayer(getNextCard(deckId, options));
}

/** Remove the card on screen and carry on with the session. */
export async function deleteCardAndContinue(
  cardId: string,
  deckId: string,
  options: QueueOptions = {},
): Promise<SessionResult> {
  await requireSession();
  if (!mongoose.Types.ObjectId.isValid(cardId)) {
    return withPlayer(getNextCard(deckId, options));
  }

  await connectToDatabase();
  await Promise.all([
    Card.findByIdAndDelete(cardId),
    ReviewLog.deleteMany({ cardId: new mongoose.Types.ObjectId(cardId) }),
  ]);

  revalidatePath("/");
  revalidatePath(`/decks/${deckId}`);

  return withPlayer(getNextCard(deckId, options));
}

/**
 * The progress page's switch: which scheduler sets review dates, and the rate
 * FSRS aims for. Moves no due dates. Returns the settings as saved.
 */
export async function updateScheduler(scheduler: string, retention: number): Promise<FsrsSettings> {
  await requireSession();
  const saved = await setFsrsSettings({ scheduler, retention });
  revalidatePath("/progress");
  return saved;
}

/** The home screen's goal stepper. Returns the goal as saved, after clamping. */
export async function updateDailyGoal(goal: number): Promise<number> {
  await requireSession();
  const saved = await setDailyGoal(goal);
  revalidatePath("/");
  return saved;
}

/** End of a Blitz round. Returns the deck's best score, which may be this one. */
export async function saveBlitzScore(deckId: string, score: number): Promise<number> {
  await requireSession();
  const best = await recordBlitzScore(deckId, score);
  revalidatePath("/");
  revalidatePath(`/decks/${deckId}`);
  return best;
}

/**
 * Word of the Day: say whether you knew the word. Returns the updated record.
 * A miss costs XP, so the player's XP is read first.
 */
export async function answerDailyWord(day: string, result: WordResult): Promise<AnswerOutcome> {
  await requireSession();
  const timeZone = await requestTimeZone();
  const xp = result === "missed" ? (await getPlayerStats(timeZone)).xp : 0;
  const outcome = await answerWordOfTheDay(day, result, timeZone, new Date(), xp);
  if (outcome.ok) {
    revalidatePath("/");
    revalidatePath("/word");
  }
  return outcome;
}

/**
 * Word of the Day: use a restore card on a missed day. Pays its XP and hands
 * back the day's word to answer late.
 */
export async function restoreDailyWord(day: string): Promise<RestoreOutcome> {
  await requireSession();
  const timeZone = await requestTimeZone();
  const player = await getPlayerStats(timeZone);
  const outcome = await restoreWordDay(day, player.xpToSpend, timeZone);
  if (outcome.ok) {
    revalidatePath("/");
    revalidatePath("/word");
  }
  return outcome;
}

/** Buy a streak freeze with XP. */
export async function buyStreakFreeze(): Promise<BuyOutcome> {
  await requireSession();
  const timeZone = await requestTimeZone();
  // Reading the stats first also spends any freeze a missed day needs, which
  // can free a slot.
  const [player, restoreSpent] = await Promise.all([getPlayerStats(timeZone), restoreXpSpent()]);
  // Freezes are paid from what restore cards have not already used.
  const outcome = await buyFreeze(player.xp - restoreSpent, timeZone);
  if (outcome.ok) revalidatePath("/");
  return outcome;
}

/** Boss fight: say whether you knew the boss's word today. Returns where the boss stands. */
export async function answerBossFight(
  startDay: string,
  day: string,
  result: WordResult,
): Promise<BossOutcome> {
  await requireSession();
  const outcome = await fightBoss(startDay, day, result, await requestTimeZone());
  if (outcome.ok) {
    revalidatePath("/");
    revalidatePath("/boss");
  }
  return outcome;
}

/** Learn: write the sentences today's words still need. Returns the day's words with them. */
export async function prepareLearnSession(): Promise<PrepareOutcome> {
  await requireSession();
  return prepareLessons(await requestTimeZone());
}

/**
 * Learn: save one task's result. Finishing a word's last task moves it into
 * review, which changes the deck counts and the collection.
 */
export async function answerLearnTask(cardId: string, task: LearnTask, passed: boolean): Promise<TaskOutcome> {
  await requireSession();
  const outcome = await recordTask(cardId, task, passed, await requestTimeZone());
  if (outcome.ok && outcome.finished) {
    revalidatePath("/");
    revalidatePath("/collection");
    revalidatePath("/decks/[id]", "page");
  }
  return outcome;
}

/** Learn: the AI's verdict on a sentence of your own. */
export async function checkLearnWriting(cardId: string, sentence: string): Promise<SentenceOutcome> {
  await requireSession();
  return checkLearnSentence(cardId, sentence);
}

/** Learn: a new sentence in place of one that is wrong. */
export async function replaceLearnExample(cardId: string, index: number): Promise<ExampleOutcome> {
  await requireSession();
  return replaceExample(cardId, index);
}

export type LearnScreenOutcome = { ok: true; screen: LearnScreen } | { ok: false; message: string };

/**
 * Learn: "I already know this". The word goes to review as a new card, and the
 * next word waiting takes its place today.
 */
export async function skipLearnWord(cardId: string): Promise<LearnScreenOutcome> {
  await requireSession();
  const deckId = await skipLearning(cardId);
  if (!deckId) return { ok: false, message: "That word is not waiting in Learn any more." };
  revalidatePath("/");
  revalidatePath(`/decks/${deckId}`);
  return { ok: true, screen: await getLearnScreen(await requestTimeZone()) };
}

/** Learn: more words for today, past the day's limit. */
export async function learnMoreWords(): Promise<LearnScreen> {
  await requireSession();
  return learnMore(await requestTimeZone());
}

/** Learn: the number of new words a day. Returns the day's words, which a higher number adds to. */
export async function updateNewWordsPerDay(count: number): Promise<LearnScreen> {
  await requireSession();
  await setNewWordsPerDay(count);
  revalidatePath("/");
  return getLearnScreen(await requestTimeZone());
}

/**
 * Reminders: save this device's push subscription, so the evening job can
 * reach it. Called when reminders are turned on, and again on later visits to
 * keep the device's time zone current.
 */
export async function enableReminders(subscription: unknown): Promise<FormState> {
  await requireSession();
  if (!vapidKeys()) return { ok: false, message: "Reminders are not set up on the server yet." };
  if (!isDeviceSubscription(subscription)) {
    return { ok: false, message: "This device sent a subscription that could not be read." };
  }
  await saveDevice(subscription, await requestTimeZone());
  return { ok: true, message: "Reminders are on." };
}

export async function disableReminders(endpoint: string): Promise<void> {
  await requireSession();
  if (typeof endpoint === "string" && endpoint !== "") await removeDevice(endpoint);
}

/** Send a test notification to this device. */
export async function testReminder(endpoint: string): Promise<FormState> {
  await requireSession();
  if (!vapidKeys()) return { ok: false, message: "Reminders are not set up on the server yet." };
  const ok = typeof endpoint === "string" && (await sendTestReminder(endpoint));
  return ok
    ? { ok: true, message: "Sent. It should pop up in a few seconds." }
    : { ok: false, message: "That did not go through. Try turning reminders off and on." };
}
