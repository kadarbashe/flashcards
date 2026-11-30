/**
 * FSRS beside SM-2 against an in-process MongoDB: the state it keeps on each
 * card, the notes on each history row, rebuilding cards answered before it
 * ran, undo, the switch, and what the progress page reads.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, Profile, ReviewLog } from "@/lib/db/models";
import { getNextCard } from "@/lib/decks";
import {
  fillFsrs,
  fsrsConfigFor,
  fsrsPreviews,
  getFsrsComparison,
  getFsrsSettings,
  setFsrsSettings,
  toFsrsState,
} from "@/lib/fsrs-db";
import { answerCard, undoLastAnswer } from "@/lib/review";
import { answerFsrs, learnedFsrs } from "@/lib/srs/fsrs";
import { DEFAULT_CONFIG, type Grade } from "@/lib/srs/types";

let mongo: MongoMemoryServer;

const DAY = 86_400_000;
const MINUTE = 60_000;
const START = new Date("2026-11-02T09:00:00Z");
const CONFIG = fsrsConfigFor(DEFAULT_CONFIG, 0.9);

before(
  async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri();
    process.env.MONGODB_DB = "flashcards_fsrs_test";
    await connectToDatabase();
  },
  { timeout: 300_000 },
);

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([Card.deleteMany({}), Deck.deleteMany({}), Profile.deleteMany({}), ReviewLog.deleteMany({})]);
});

/** A card that skipped Learn, so review takes it from new. */
async function newCard(deckId?: mongoose.Types.ObjectId): Promise<{ id: string; deckId: string }> {
  const deck = deckId ?? (await Deck.create({ name: "Words" }))._id;
  const card = await Card.create({ deckId: deck, front: "curb", back: "(verb) to hold back", skipLearn: true, due: START });
  return { id: String(card._id), deckId: String(deck) };
}

async function stored(id: string) {
  const card = await Card.findById(id).lean();
  assert.ok(card);
  return card;
}

const history = (id: string) => ReviewLog.find({ cardId: id }).sort({ reviewedAt: 1 }).lean();

/** Answer the card each time it comes due, from START. Returns when it is next due. */
async function walk(id: string, grades: readonly Grade[]): Promise<Date> {
  let at = START;
  for (const grade of grades) {
    await answerCard(id, grade, null, 1, at);
    at = (await stored(id)).due;
  }
  return at;
}

/** As if the card had been answered before FSRS ran. */
async function forget(id: string) {
  await Card.updateOne({ _id: id }, { $set: { fsrs: null } });
  await ReviewLog.updateMany({ cardId: id }, { $set: { compare: null, "before.fsrs": null } });
}

describe("FSRS beside SM-2", () => {
  it("keeps its own state on the card and notes both intervals, with SM-2 in charge", async () => {
    const { id } = await newCard();
    await walk(id, ["good", "good", "good"]);

    const card = await stored(id);
    const rows = await history(id);
    assert.equal(rows.length, 3);
    // SM-2 set the dates.
    assert.equal(rows[2].intervalDaysAfter, card.intervalDays);
    assert.equal(rows[2].compare?.sm2Days, card.intervalDays);
    assert.equal(rows[2].compare?.used, "sm2");
    // FSRS kept its own, and said how likely recall was, once it had the card in review.
    assert.equal(card.fsrs?.state, 2);
    assert.equal(rows[2].compare?.fsrsDays, card.fsrs?.scheduledDays);
    assert.equal(rows[0].compare?.recall, null);
    assert.equal(rows[1].compare?.recall, null);
    const recall = rows[2].compare?.recall;
    assert.ok(typeof recall === "number" && recall > 0 && recall < 1, `got ${recall}`);
    // Each row keeps FSRS's state from before the answer.
    assert.equal(rows[0].before?.fsrs, null);
    assert.equal(rows[2].before?.fsrs?.state, 2);
  });

  it("rebuilds a card answered before it ran, exactly as if it had run all along", async () => {
    const { id } = await newCard();
    const at = await walk(id, ["good", "good", "good", "again", "good"]);
    const live = toFsrsState((await stored(id)).fsrs);
    const notes = (await history(id)).map((row) => row.compare);
    assert.ok(live);

    await forget(id);
    await answerCard(id, "hard", null, 1, at);

    const expected = await answerFsrs(live, id, "hard", at, CONFIG);
    assert.deepEqual(toFsrsState((await stored(id)).fsrs), expected.after);
    const rows = await history(id);
    assert.deepEqual(
      rows.slice(0, notes.length).map((row) => row.compare),
      notes,
      "the past answers get the notes FSRS would have made",
    );
    assert.deepEqual(toFsrsState(rows[notes.length].before?.fsrs), live);
  });

  it("dates a word from Learn from the day it was learned", async () => {
    const deck = await Deck.create({ name: "Words" });
    // Learned at START: SM-2 sent it to review for a day. Learn writes no history row.
    const card = await Card.create({
      deckId: deck._id,
      front: "w",
      back: "m",
      state: "review",
      intervalDays: 1,
      due: new Date(START.getTime() + DAY),
    });
    const id = String(card._id);
    const learned = await learnedFsrs(id, START, CONFIG);

    assert.equal(await fillFsrs(), 0);
    assert.deepEqual(toFsrsState((await stored(id)).fsrs), learned);

    // Its first review, then the same again from the history alone.
    const answeredAt = new Date(START.getTime() + DAY);
    await answerCard(id, "good", null, 1, answeredAt);
    const expected = (await answerFsrs(learned, id, "good", answeredAt, CONFIG)).after;
    assert.deepEqual(toFsrsState((await stored(id)).fsrs), expected);
    await forget(id);
    await fillFsrs();
    assert.deepEqual(toFsrsState((await stored(id)).fsrs), expected);
  });

  it("catches up every card in one go, and leaves new cards alone", async () => {
    const { id: first, deckId } = await newCard();
    const { id: second } = await newCard(new mongoose.Types.ObjectId(deckId));
    const { id: untouched } = await newCard(new mongoose.Types.ObjectId(deckId));
    await walk(first, ["good", "good"]);
    await walk(second, ["again", "good", "good", "easy"]);
    const before = [toFsrsState((await stored(first)).fsrs), toFsrsState((await stored(second)).fsrs)];
    await forget(first);
    await forget(second);

    assert.equal(await fillFsrs(), 0);
    assert.deepEqual([toFsrsState((await stored(first)).fsrs), toFsrsState((await stored(second)).fsrs)], before);
    assert.equal((await stored(untouched)).fsrs, null);
    assert.equal(await ReviewLog.countDocuments({ compare: null }), 0);
    assert.equal(await fillFsrs(), 0, "nothing left the second time");
  });

  it("puts FSRS's state back on undo, and none for a card it had not seen", async () => {
    const { id, deckId } = await newCard();
    await answerCard(id, "good", null, 1, START);
    const first = toFsrsState((await stored(id)).fsrs);
    await answerCard(id, "good", null, 1, new Date(START.getTime() + 10 * MINUTE));

    await undoLastAnswer(deckId);
    assert.deepEqual(toFsrsState((await stored(id)).fsrs), first);
    await undoLastAnswer(deckId);
    const card = await stored(id);
    assert.equal(card.fsrs, null);
    assert.equal(card.state, "new");
  });

  it("sets the dates once switched on, while SM-2 still notes its own", async () => {
    await setFsrsSettings({ scheduler: "fsrs", retention: 0.9 });
    const { id, deckId } = await newCard();
    const at = await walk(id, ["good", "good"]);

    const card = await stored(id);
    assert.equal(card.state, "review");
    assert.equal(card.due.getTime(), card.fsrs?.dueAt.getTime());
    assert.equal(card.intervalDays, card.fsrs?.scheduledDays);
    const graduation = (await history(id))[1];
    assert.equal(graduation.compare?.used, "fsrs");
    assert.equal(graduation.intervalDaysAfter, card.fsrs?.scheduledDays);
    assert.equal(graduation.compare?.sm2Days, 1, "SM-2 would have graduated it at a day");

    // The swipe tiles read FSRS's intervals.
    const next = await getNextCard(deckId, { prefer: id });
    assert.deepEqual(next.card?.previews, await fsrsPreviews(card, CONFIG, new Date()));

    // Switching back moves nothing: SM-2 takes over at the next answer.
    await setFsrsSettings({ scheduler: "sm2", retention: 0.9 });
    assert.equal((await stored(id)).due.getTime(), at.getTime());
    await answerCard(id, "good", null, 1, at);
    const back = (await history(id))[2];
    assert.equal(back.compare?.used, "sm2");
    assert.equal(back.intervalDaysAfter, back.compare?.sm2Days);
    assert.equal((await stored(id)).intervalDays, back.compare?.sm2Days);
  });

  it("reads SM-2 unless told otherwise, and only the rates on offer", async () => {
    assert.deepEqual(await getFsrsSettings(), { scheduler: "sm2", retention: 0.9 });
    assert.deepEqual(await setFsrsSettings({ scheduler: "fsrs", retention: "0.95" }), { scheduler: "fsrs", retention: 0.95 });
    assert.deepEqual(await getFsrsSettings(), { scheduler: "fsrs", retention: 0.95 });
    assert.deepEqual(await setFsrsSettings({ scheduler: "anki", retention: 0.6 }), { scheduler: "sm2", retention: 0.9 });
  });
});

describe("the comparison", () => {
  const NOW = new Date("2026-11-30T09:00:00Z");
  const state = (dueAt: Date) => ({
    state: 2,
    scheduleStatus: "review",
    stability: 10,
    difficulty: 5,
    dueAt,
    lastReviewAt: START,
    reps: 3,
    lapses: 0,
    scheduledDays: 10,
    learningStep: 0,
  });

  async function seed() {
    const deck = await Deck.create({ name: "Words" });
    const cardId = new mongoose.Types.ObjectId();
    const row = (grade: string, beforeState: string, compare: object | null, reviewedAt = new Date(NOW.getTime() - DAY)) => ({
      cardId,
      deckId: deck._id,
      grade,
      before: { state: beforeState, step: 0, intervalDays: 5, ease: 2.5, due: reviewedAt, lapses: 0, reps: 2 },
      intervalDaysAfter: 1,
      easeAfter: 2.5,
      compare,
      reviewedAt,
    });
    await ReviewLog.insertMany([
      row("good", "review", { recall: 0.9, fsrsDays: 15, sm2Days: 10, used: "sm2" }),
      row("good", "review", { recall: 0.8, fsrsDays: 20, sm2Days: 20, used: "sm2" }),
      row("again", "review", { recall: 0.7, fsrsDays: 0, sm2Days: 1, used: "sm2" }),
      row("good", "learning", { recall: null, fsrsDays: 0, sm2Days: 0, used: "sm2" }),
      row("good", "review", null), // from before FSRS ran, and never rebuilt
      row("again", "review", { recall: 0.95, fsrsDays: 1, sm2Days: 1, used: "sm2" }, new Date(NOW.getTime() - 100 * DAY)),
    ]);
    const card = (fields: Record<string, unknown>) => ({ deckId: deck._id, front: "w", back: "m", state: "review", ...fields });
    await Card.insertMany([
      card({ due: new Date(NOW.getTime() + 3 * DAY), fsrs: state(new Date(NOW.getTime() + 40 * DAY)) }),
      card({ due: new Date(NOW.getTime() + 10 * DAY), fsrs: state(new Date(NOW.getTime() - 2 * DAY)) }),
      card({ due: new Date(NOW.getTime() + 50 * DAY), fsrs: state(new Date(NOW.getTime() + 60 * DAY)) }),
      card({ due: NOW, fsrs: null }), // not caught up yet
      card({ state: "new", due: NOW }), // never answered
    ]);
  }

  it("judges FSRS's predictions, the intervals, and the month ahead", async () => {
    await seed();
    const comparison = await getFsrsComparison(NOW);
    assert.equal(comparison.scheduler, "sm2");
    assert.equal(comparison.judged, 3);
    assert.ok(Math.abs((comparison.expected ?? 0) - 0.8) < 1e-9);
    assert.ok(Math.abs((comparison.remembered ?? 0) - 2 / 3) < 1e-9);
    assert.equal(comparison.passes, 2);
    assert.equal(comparison.ratio, 1.25);
    assert.equal(comparison.sm2Days, 15);
    assert.equal(comparison.fsrsDays, 17.5);
    assert.deepEqual(comparison.workload, { cards: 3, sm2: 2, fsrs: 1 });
    assert.equal(comparison.pending, 1);
  });

  it("has no month ahead to compare once FSRS sets the dates", async () => {
    await seed();
    await setFsrsSettings({ scheduler: "fsrs", retention: 0.85 });
    const comparison = await getFsrsComparison(NOW);
    assert.equal(comparison.scheduler, "fsrs");
    assert.equal(comparison.retention, 0.85);
    assert.equal(comparison.workload, null);
  });
});
