/** The progress page's reads, against an in-process MongoDB. */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, Profile, ReviewLog } from "@/lib/db/models";
import { getProgress } from "@/lib/progress-db";

let mongo: MongoMemoryServer;

/** 09:00 on Monday 30 November in Nairobi (UTC+3). */
const NOW = new Date("2026-11-30T06:00:00Z");
const DAY = 86_400_000;

before(
  async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri();
    process.env.MONGODB_DB = "flashcards_progress_test";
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

const snapshot = (state: string, intervalDays: number) => ({
  state,
  step: 0,
  intervalDays,
  ease: 2.5,
  due: NOW,
  lapses: 0,
  reps: 1,
});

describe("getProgress", () => {
  it("counts what review will serve, by day in the player's time zone", async () => {
    const deck = await Deck.create({ name: "Words" });
    const card = (fields: Record<string, unknown>) => ({ deckId: deck._id, front: "w", back: "m", ...fields });
    await Card.insertMany([
      card({ state: "review", due: new Date(NOW.getTime() - 3 * DAY) }), // overdue
      card({ state: "review", due: new Date(NOW.getTime() + 2 * 3_600_000) }), // later today
      // 23:30 UTC on the 30th is already the 1st in Nairobi.
      card({ state: "review", due: new Date("2026-11-30T23:30:00Z") }),
      card({ state: "learning", due: NOW }),
      card({ state: "new", skipLearn: true, due: NOW }),
      card({ state: "new", due: NOW }), // waiting in Learn: not in the forecast
      card({ state: "review", due: new Date(NOW.getTime() + 60 * DAY) }),
    ]);

    const page = await getProgress("Africa/Nairobi", NOW);
    assert.equal(page.today, "2026-11-30");
    assert.equal(page.forecast.days[0].count, 4);
    assert.equal(page.forecast.overdue, 1);
    assert.deepEqual(page.forecast.days[1], { day: "2026-12-01", count: 1 });
    assert.equal(page.forecast.later, 1);
    assert.equal(page.toLearn, 1);
  });

  it("works out retention from graduated cards only, and counts study days", async () => {
    const deck = await Deck.create({ name: "Words" });
    const cardId = new mongoose.Types.ObjectId();
    const log = (grade: string, before: ReturnType<typeof snapshot>, reviewedAt: Date) => ({
      cardId,
      deckId: deck._id,
      grade,
      before,
      intervalDaysAfter: 1,
      easeAfter: 2.5,
      reviewedAt,
    });
    const yesterday = new Date(NOW.getTime() - DAY);
    await ReviewLog.insertMany([
      log("good", snapshot("review", 5), yesterday),
      log("again", snapshot("review", 5), yesterday),
      log("easy", snapshot("review", 30), yesterday),
      log("good", snapshot("learning", 0), NOW), // the ladder: not retention
      log("again", snapshot("review", 40), new Date(NOW.getTime() - 45 * DAY)), // past the 30 days retention reads
    ]);

    const page = await getProgress("UTC", NOW);
    assert.deepEqual(page.retention.young, { answered: 2, passed: 1, rate: 0.5 });
    assert.deepEqual(page.retention.mature, { answered: 1, passed: 1, rate: 1 });
    assert.equal(page.retention.all.answered, 3);

    // The calendar goes back half a year, so the old answer is on it.
    assert.equal(page.heatmap.studied, 3);
    assert.equal(page.heatmap.answers, 5);
    const cells = page.heatmap.weeks.flat();
    assert.equal(cells.find((cell) => cell.day === "2026-11-29")?.count, 3);
    assert.equal(cells.find((cell) => cell.day === "2026-11-30")?.count, 1);
  });
});
