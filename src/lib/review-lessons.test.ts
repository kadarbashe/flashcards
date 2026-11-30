/**
 * Mix's gap question against an in-process MongoDB: which question the queue
 * asks, that undo asks it again, and the sentences review has written for
 * words that never went through Learn.
 */
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";

import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, ReviewLog } from "@/lib/db/models";
import { getNextCard } from "@/lib/decks";
import { answerCard, undoLastAnswer } from "@/lib/review";
import { LESSON_RETRY_MS, writeReviewLessons } from "@/lib/review-lessons";
import type { ShowFirst } from "@/lib/show-first";

let mongo: MongoMemoryServer;

const NOW = new Date("2026-11-30T09:00:00Z");
const AI = { apiKey: "key", retryDelayMs: 0 };

before(
  async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri();
    process.env.MONGODB_DB = "flashcards_review_lessons_test";
    await connectToDatabase();
  },
  { timeout: 300_000 },
);

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([Card.deleteMany({}), Deck.deleteMany({}), ReviewLog.deleteMany({})]);
});

afterEach(() => mock.restoreAll());

const lesson = {
  examples: [
    { text: "The city wants to curb traffic in the old town.", form: "curb" },
    { text: "She curbed her spending after the holidays.", form: "curbed" },
  ],
  misuses: ["She curb the noise."],
  partners: [],
  confuseWith: null,
};

/** A deck with one card already in review and due. */
async function seed(showFirst: ShowFirst, cardFields: Record<string, unknown> = {}) {
  const deck = await Deck.create({ name: "Words", showFirst });
  const card = await Card.create({
    deckId: deck._id,
    front: "curb",
    back: "(verb) to control or limit something",
    state: "review",
    intervalDays: 3,
    due: new Date(Date.now() - 60_000),
    ...cardFields,
  });
  return { deckId: String(deck._id), cardId: String(card._id) };
}

/** Gemini answering with `lesson`, and passing its wrong sentences as wrong. */
function geminiWrites(body: object) {
  let calls = 0;
  mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    calls += 1;
    if (String(init?.body).includes("Sentences:")) {
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"correct":[false]}' }] } }] });
    }
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] });
  });
  return () => calls;
}

describe("the review queue's question", () => {
  it("takes turns on a Mix deck, and undo asks the same question again", async () => {
    const { deckId, cardId } = await seed("mix", { lesson });

    const first = await getNextCard(deckId);
    assert.deepEqual(first.card?.question, { kind: "word" });

    // Good on a review card moves it days away, so undo is the way back to it.
    await answerCard(cardId, "good");
    await Card.updateOne({ _id: cardId }, { $set: { due: new Date(Date.now() - 60_000) } });
    const second = await getNextCard(deckId);
    assert.deepEqual(second.card?.question, {
      kind: "gap",
      gap: { before: "The city wants to ", word: "curb", after: " traffic in the old town." },
    });

    await answerCard(cardId, "good");
    await undoLastAnswer(deckId);
    const again = await getNextCard(deckId, { prefer: cardId });
    assert.deepEqual(again.card?.question, second.card?.question);
  });

  it("keeps a fixed side on a deck set to one", async () => {
    const { deckId } = await seed("back", { lesson, reps: 1 });
    assert.deepEqual((await getNextCard(deckId)).card?.question, { kind: "meaning" });
  });

  it("reads a deck with no setting as Mix", async () => {
    const { deckId } = await seed("mix", { lesson, reps: 1 });
    await Deck.collection.updateOne({}, { $unset: { showFirst: "" } });
    assert.equal((await getNextCard(deckId)).card?.question.kind, "gap");
  });
});

describe("writeReviewLessons", () => {
  it("writes sentences for a card review serves, which the next gap question uses", async () => {
    const { deckId, cardId } = await seed("mix", { reps: 1 });
    const calls = geminiWrites(lesson);

    assert.equal(await writeReviewLessons(deckId, 3, { ai: AI, now: NOW }), 1);
    assert.equal(calls(), 2);
    const card = await Card.findById(cardId).lean();
    assert.equal(card?.lesson?.examples.length, 2);
    assert.equal((await getNextCard(deckId)).card?.question.kind, "gap");

    // Nothing left to write, so Gemini is not asked again.
    assert.equal(await writeReviewLessons(deckId, 3, { ai: AI, now: NOW }), 0);
    assert.equal(calls(), 2);
  });

  it("leaves words waiting in Learn, decks not on Mix, and decks without a key alone", async () => {
    const waiting = await seed("mix", { state: "new" });
    const fixed = await seed("front");
    const calls = geminiWrites(lesson);

    assert.equal(await writeReviewLessons(waiting.deckId, 3, { ai: AI, now: NOW }), 0);
    assert.equal(await writeReviewLessons(fixed.deckId, 3, { ai: AI, now: NOW }), 0);
    assert.equal(await writeReviewLessons(fixed.deckId, 3, { ai: null, now: NOW }), 0);
    assert.equal(calls(), 0);
  });

  it("waits a day before trying a card again after a failure", async () => {
    const { deckId, cardId } = await seed("mix");
    mock.method(console, "warn", () => {});
    mock.method(globalThis, "fetch", async () => new Response("bad key", { status: 403 }));

    assert.equal(await writeReviewLessons(deckId, 3, { ai: AI, now: NOW }), 0);
    const tried = await Card.findById(cardId).lean();
    assert.equal(tried?.lessonTriedAt?.getTime(), NOW.getTime());

    mock.restoreAll();
    const calls = geminiWrites(lesson);
    assert.equal(await writeReviewLessons(deckId, 3, { ai: AI, now: new Date(NOW.getTime() + 60_000) }), 0);
    assert.equal(calls(), 0);
    assert.equal(await writeReviewLessons(deckId, 3, { ai: AI, now: new Date(NOW.getTime() + LESSON_RETRY_MS) }), 1);
  });
});
