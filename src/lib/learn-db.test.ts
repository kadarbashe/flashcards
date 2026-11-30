/**
 * Learn against an in-process MongoDB: picking the day's words, carrying them
 * over, skipping, finishing, and what that does to the card, the XP and the
 * review queue.
 */
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";

import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { addCardsToDeck } from "@/lib/cards";
import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, Learning, Profile, ReviewLog } from "@/lib/db/models";
import { getNextCard } from "@/lib/decks";
import { setFsrsSettings } from "@/lib/fsrs-db";
import { LEARN_TASKS, LEARN_XP, MORE_WORDS } from "@/lib/learn";
import {
  getLearnScreen,
  getLearnSummary,
  learnMore,
  prepareLessons,
  recordTask,
  setNewWordsPerDay,
  skipLearning,
} from "@/lib/learn-db";
import { getPlayerStats } from "@/lib/stats";

let mongo: MongoMemoryServer;

const MONDAY = new Date("2026-11-16T09:00:00Z");
const TUESDAY = new Date("2026-11-17T09:00:00Z");

before(
  async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri();
    process.env.MONGODB_DB = "flashcards_learn_test";
    await connectToDatabase();
  },
  { timeout: 300_000 },
);

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  delete process.env.GEMINI_API_KEY;
  await Promise.all([
    Card.deleteMany({}),
    Deck.deleteMany({}),
    Learning.deleteMany({}),
    Profile.deleteMany({}),
    ReviewLog.deleteMany({}),
  ]);
});

afterEach(() => mock.restoreAll());

/** A deck with `count` new words, word 1 the oldest. */
async function seed(count: number, known = false): Promise<string> {
  const deck = await Deck.create({ name: "Vocab" });
  for (let index = 1; index <= count; index++) {
    await addCardsToDeck(String(deck._id), [{ front: `word ${index}`, back: `(verb) meaning ${index}` }], { known });
  }
  return String(deck._id);
}

const fronts = (words: ReadonlyArray<{ front: string }>) => words.map((word) => word.front);

async function passAll(cardId: string, now = MONDAY) {
  let last;
  for (const task of LEARN_TASKS) last = await recordTask(cardId, task, true, "UTC", now);
  return last;
}

describe("today's words", () => {
  it("picks the oldest words waiting, up to the day's limit", async () => {
    await seed(7);
    const screen = await getLearnScreen("UTC", MONDAY);
    assert.deepEqual(fronts(screen.words), ["word 1", "word 2", "word 3", "word 4", "word 5"]);
    assert.equal(screen.limit, 5);
    assert.equal(screen.waiting, 2);
    assert.equal(screen.today, "2026-11-16");
  });

  it("keeps the same words all day", async () => {
    await seed(7);
    const first = await getLearnScreen("UTC", MONDAY);
    const again = await getLearnScreen("UTC", new Date("2026-11-16T20:00:00Z"));
    assert.deepEqual(fronts(again.words), fronts(first.words));
    assert.equal(await Learning.countDocuments(), 5);
  });

  it("leaves out words already known and words in review", async () => {
    await seed(2, true);
    await seed(1);
    await Card.updateOne({ front: "word 1", skipLearn: false }, { $set: { state: "review" } });
    const screen = await getLearnScreen("UTC", MONDAY);
    assert.deepEqual(fronts(screen.words), []);
    await seed(1);
    assert.equal((await getLearnScreen("UTC", MONDAY)).words.length, 1);
  });

  it("carries unfinished words to the next day, first, and counts them in its limit", async () => {
    await seed(9);
    const monday = await getLearnScreen("UTC", MONDAY);
    await passAll(monday.words[0].cardId);
    await passAll(monday.words[1].cardId);

    const tuesday = await getLearnScreen("UTC", TUESDAY);
    assert.deepEqual(fronts(tuesday.words), ["word 3", "word 4", "word 5", "word 6", "word 7"]);
  });

  it("lets a higher limit pick more the same day, and never takes words away", async () => {
    await seed(9);
    await getLearnScreen("UTC", MONDAY);
    await setNewWordsPerDay(7);
    assert.equal((await getLearnScreen("UTC", MONDAY)).words.length, 7);
    await setNewWordsPerDay(3);
    assert.equal((await getLearnScreen("UTC", MONDAY)).words.length, 7);
  });

  it("adds more words past the limit on request", async () => {
    await seed(12);
    await getLearnScreen("UTC", MONDAY);
    const more = await learnMore("UTC", MONDAY);
    assert.equal(more.words.length, 5 + MORE_WORDS);
    assert.equal(more.waiting, 2);
  });

  it("drops a word whose card was deleted", async () => {
    await seed(6);
    const screen = await getLearnScreen("UTC", MONDAY);
    await Card.deleteOne({ _id: screen.words[0].cardId });
    const after = await getLearnScreen("UTC", MONDAY);
    assert.deepEqual(fronts(after.words), ["word 2", "word 3", "word 4", "word 5", "word 6"]);
  });

  it("sums up the home tile without picking anything", async () => {
    await seed(7);
    assert.deepEqual(await getLearnSummary("UTC", MONDAY), { left: 5, doneToday: 0, waitingAfter: 2 });
    assert.equal(await Learning.countDocuments(), 0);

    const screen = await getLearnScreen("UTC", MONDAY);
    await passAll(screen.words[0].cardId);
    assert.deepEqual(await getLearnSummary("UTC", MONDAY), { left: 4, doneToday: 1, waitingAfter: 2 });
  });
});

describe("learning a word", () => {
  it("takes the tasks in order and counts misses", async () => {
    await seed(1);
    const [word] = (await getLearnScreen("UTC", MONDAY)).words;

    const early = await recordTask(word.cardId, "fill", true, "UTC", MONDAY);
    assert.deepEqual(early, { ok: false, message: "That task is not up yet." });

    await recordTask(word.cardId, "meet", true, "UTC", MONDAY);
    const missed = await recordTask(word.cardId, "fill", false, "UTC", MONDAY);
    assert.ok(missed.ok);
    assert.deepEqual(missed.misses, { fill: 1 });
    assert.deepEqual(missed.passed, ["meet"]);

    const again = await recordTask(word.cardId, "meet", true, "UTC", MONDAY);
    assert.ok(again.ok, "a task already passed is taken again without harm");

    const screen = await getLearnScreen("UTC", MONDAY);
    assert.deepEqual(screen.words[0].misses, { fill: 1 });
    assert.deepEqual(screen.words[0].passed, ["meet"]);
  });

  it("puts a finished word into review, due tomorrow, with its XP", async () => {
    await seed(1);
    const [word] = (await getLearnScreen("UTC", MONDAY)).words;
    const done = await passAll(word.cardId);
    assert.deepEqual(done && done.ok && { finished: done.finished, xp: done.xp }, { finished: true, xp: LEARN_XP });

    const card = await Card.findById(word.cardId).lean();
    assert.equal(card?.state, "review");
    assert.equal(card?.intervalDays, 1);
    assert.equal(card?.due.getTime(), MONDAY.getTime() + 24 * 60 * 60 * 1000);
    // FSRS starts its own state from the same moment.
    assert.equal(card?.fsrs?.state, 2);
    assert.equal(card?.fsrs?.lastReviewAt?.getTime(), MONDAY.getTime());

    const player = await getPlayerStats("UTC", MONDAY);
    assert.equal(player.xp, LEARN_XP);
    assert.equal(player.today, 0, "Learn never counts towards the daily goal");

    const screen = await getLearnScreen("UTC", MONDAY);
    assert.equal(screen.words[0].finished, true);
    assert.equal(screen.xpToday, LEARN_XP);

    const twice = await recordTask(word.cardId, "write", true, "UTC", MONDAY);
    assert.deepEqual(twice, { ok: false, message: "That word is not being learned any more." });
    assert.equal((await getPlayerStats("UTC", MONDAY)).xp, LEARN_XP);
  });

  it("takes FSRS's first interval instead once FSRS sets the dates", async () => {
    await setFsrsSettings({ scheduler: "fsrs", retention: 0.9 });
    await seed(1);
    const [word] = (await getLearnScreen("UTC", MONDAY)).words;
    await passAll(word.cardId);

    const card = await Card.findById(word.cardId).lean();
    assert.equal(card?.state, "review");
    assert.equal(card?.due.getTime(), card?.fsrs?.dueAt.getTime());
    assert.equal(card?.intervalDays, card?.fsrs?.scheduledDays);
    assert.ok((card?.intervalDays ?? 0) >= 1);
  });

  it("refuses answers it cannot read", async () => {
    assert.equal((await recordTask("nope", "meet", true, "UTC")).ok, false);
    assert.equal((await recordTask(String(new mongoose.Types.ObjectId()), "dance", true, "UTC")).ok, false);
  });
});

describe("skipping a word", () => {
  it("sends it to review as a new card and gives its place to the next word", async () => {
    const deckId = await seed(6);
    const [first] = (await getLearnScreen("UTC", MONDAY)).words;
    assert.equal((await getNextCard(deckId)).card, null, "review serves no word waiting in Learn");

    assert.equal(await skipLearning(first.cardId), deckId);
    const screen = await getLearnScreen("UTC", MONDAY);
    assert.deepEqual(fronts(screen.words), ["word 2", "word 3", "word 4", "word 5", "word 6"]);

    const queue = await getNextCard(deckId);
    assert.equal(queue.card?.front, "word 1");
    assert.equal(queue.counts.newCards, 1);
    assert.equal(queue.counts.toLearn, 5);
  });

  it("does nothing to a word already in review", async () => {
    await seed(1);
    const [word] = (await getLearnScreen("UTC", MONDAY)).words;
    await passAll(word.cardId);
    assert.equal(await skipLearning(word.cardId), null);
  });

  it("happens on import when the words are already known", async () => {
    await seed(2, true);
    const cards = await Card.find().lean();
    assert.ok(cards.every((card) => card.skipLearn === true));
  });
});

describe("writing the sentences", () => {
  it("needs a Gemini key", async () => {
    await seed(1);
    assert.deepEqual(await prepareLessons("UTC", MONDAY), {
      ok: false,
      message: "Learn needs GEMINI_API_KEY on the server.",
    });
  });

  it("saves a lesson on each word that has none, and names the ones that failed", async () => {
    await seed(2);
    process.env.GEMINI_API_KEY = "key";
    mock.method(console, "warn", () => {});
    let calls = 0;
    mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      calls += 1;
      const prompt = String(init?.body);
      if (prompt.includes("word 2")) return new Response("bad key", { status: 403 });
      // The check of the wrong sentences: it really is wrong.
      if (prompt.includes("Sentences:")) {
        return Response.json({ candidates: [{ content: { parts: [{ text: '{"correct":[false]}' }] } }] });
      }
      const lesson = {
        examples: [
          { text: "I will word 1 it today.", form: "word 1" },
          { text: "She tried to word 1 the plan.", form: "word 1" },
        ],
        misuses: ["The word 1 was blue."],
        partners: [],
        confuseWith: { word: "", note: "" },
      };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(lesson) }] } }] });
    });

    const outcome = await prepareLessons("UTC", MONDAY);
    assert.ok(outcome.ok);
    const word2 = outcome.screen.words.find((word) => word.front === "word 2");
    assert.deepEqual(outcome.failed, [word2?.cardId]);
    const word1 = outcome.screen.words.find((word) => word.front === "word 1");
    assert.equal(word1?.lesson?.examples.length, 2);
    assert.deepEqual(word1?.lesson?.misuses, ["The word 1 was blue."]);
    assert.equal(word1?.lesson?.confuseWith, null);

    // Asked again, only the word still missing its sentences goes to Gemini.
    calls = 0;
    await prepareLessons("UTC", MONDAY);
    assert.equal(calls, 1);
  });
});
