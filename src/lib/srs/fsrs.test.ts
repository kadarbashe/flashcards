import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  answerFsrs,
  cardStateOf,
  learnedFsrs,
  newFsrs,
  previewFsrs,
  recallAt,
  replayFsrs,
  withFsrsSchedule,
  type FsrsConfig,
  type FsrsState,
} from "./fsrs.ts";
import { DEFAULT_RETENTION, parseRetention, parseScheduler, type ReviewState } from "./types.ts";

const DAY = 86_400_000;
const MINUTE = 60_000;
const START = new Date("2026-01-01T09:00:00Z");
const CONFIG: FsrsConfig = { retention: 0.9, learningStepsMinutes: [1, 10], relearningStepsMinutes: [10] };

/** A card taken through Learn and two on-time Goods. */
async function graduated(cardId = "card-1"): Promise<FsrsState> {
  let state = await learnedFsrs(cardId, START, CONFIG);
  for (let i = 0; i < 2; i++) {
    state = (await answerFsrs(state, cardId, "good", state.dueAt, CONFIG)).after;
  }
  return state;
}

describe("FSRS beside SM-2", () => {
  it("walks a new card up the same minute ladder", async () => {
    const first = await answerFsrs(null, "card-1", "good", START, CONFIG);
    assert.equal(cardStateOf(first.after), "learning");
    assert.equal(first.after.dueAt.getTime() - START.getTime(), 10 * MINUTE);
    assert.equal(first.recall, null);

    const second = await answerFsrs(first.after, "card-1", "good", first.after.dueAt, CONFIG);
    assert.equal(cardStateOf(second.after), "review");
    assert.ok(second.after.scheduledDays >= 1);
  });

  it("puts a word finished in Learn straight into review", async () => {
    const state = await learnedFsrs("card-1", START, CONFIG);
    assert.equal(cardStateOf(state), "review");
    assert.ok(state.dueAt.getTime() - START.getTime() >= DAY);
    assert.equal(state.lastReviewAt?.getTime(), START.getTime());
  });

  it("grows the interval with each pass and cuts it on a lapse", async () => {
    const state = await graduated();
    const pass = await answerFsrs(state, "card-1", "good", state.dueAt, CONFIG);
    assert.ok(pass.after.scheduledDays > state.scheduledDays);
    const lapse = await answerFsrs(state, "card-1", "again", state.dueAt, CONFIG);
    assert.equal(cardStateOf(lapse.after), "relearning");
    assert.equal(lapse.after.lapses, state.lapses + 1);
  });

  it("predicts recall near the target on the due day, and lower when late", async () => {
    const state = await graduated();
    const onTime = await answerFsrs(state, "card-1", "good", state.dueAt, CONFIG);
    assert.ok(onTime.recall !== null && Math.abs(onTime.recall - 0.9) < 0.05, `got ${onTime.recall}`);
    const late = await recallAt(state, new Date(state.dueAt.getTime() + 30 * DAY), CONFIG);
    assert.ok(late !== null && onTime.recall !== null && late < onTime.recall);
  });

  it("counts a late pass as stronger evidence than an on-time one", async () => {
    const state = await graduated();
    const onTime = await answerFsrs(state, "card-1", "good", state.dueAt, CONFIG);
    const late = await answerFsrs(state, "card-1", "good", new Date(state.dueAt.getTime() + 20 * DAY), CONFIG);
    assert.ok(late.after.stability > onTime.after.stability);
  });

  it("asks for shorter intervals at a higher retention", async () => {
    const state = await graduated();
    const relaxed = await answerFsrs(state, "card-1", "good", state.dueAt, { ...CONFIG, retention: 0.85 });
    const strict = await answerFsrs(state, "card-1", "good", state.dueAt, { ...CONFIG, retention: 0.95 });
    assert.ok(strict.after.scheduledDays < relaxed.after.scheduledDays);
  });

  it("previews exactly what an answer then does, fuzz included", async () => {
    const state = await graduated("card-7");
    const now = state.dueAt;
    const preview = await previewFsrs(state, "card-7", now, CONFIG);
    for (const grade of ["again", "hard", "good", "easy"] as const) {
      const { after } = await answerFsrs(state, "card-7", grade, now, CONFIG);
      assert.equal(preview[grade].getTime(), after.dueAt.getTime(), grade);
    }
  });

  it("rebuilds a card from its history the same way it was built", async () => {
    const learnedAt = START;
    const first = new Date(START.getTime() + 3 * DAY);
    const second = new Date(START.getTime() + 12 * DAY);
    let state = await learnedFsrs("card-1", learnedAt, CONFIG);
    const pass = await answerFsrs(state, "card-1", "good", first, CONFIG);
    const lapse = await answerFsrs(pass.after, "card-1", "again", second, CONFIG);
    state = lapse.after;

    const replayed = await replayFsrs(
      "card-1",
      [
        { grade: "good", at: first },
        { grade: "again", at: second },
      ],
      CONFIG,
      learnedAt,
    );
    assert.deepEqual(replayed.state, state);
    // What it made of each answer, in order: the prediction and the interval.
    assert.deepEqual(replayed.answers, [pass, lapse]);
    assert.deepEqual(await replayFsrs("card-1", [], CONFIG), { state: null, answers: [] });
  });

  it("hands SM-2's result FSRS's dates, and keeps SM-2's ease and counts", async () => {
    const fsrs = await graduated();
    const sm2: ReviewState = {
      state: "review",
      step: 0,
      intervalDays: 6,
      ease: 2.35,
      due: new Date(START.getTime() + 6 * DAY),
      lapses: 1,
      reps: 4,
    };
    const merged = withFsrsSchedule(sm2, fsrs);
    assert.equal(merged.state, "review");
    assert.equal(merged.intervalDays, fsrs.scheduledDays);
    assert.equal(merged.due.getTime(), fsrs.dueAt.getTime());
    assert.equal(merged.ease, 2.35);
    assert.equal(merged.lapses, 1);
    assert.equal(merged.reps, 4);
  });

  it("starts a card new", async () => {
    const state = await newFsrs("card-1", START, CONFIG);
    assert.equal(cardStateOf(state), "new");
    assert.equal(state.reps, 0);
  });

  it("takes only the rates on offer, and SM-2 unless told otherwise", () => {
    assert.equal(parseRetention(0.85), 0.85);
    assert.equal(parseRetention("0.95"), 0.95);
    assert.equal(parseRetention(0.8), DEFAULT_RETENTION);
    assert.equal(parseRetention(1), DEFAULT_RETENTION);
    assert.equal(parseRetention(undefined), DEFAULT_RETENTION);
    assert.equal(parseScheduler("fsrs"), "fsrs");
    assert.equal(parseScheduler("anki"), "sm2");
    assert.equal(parseScheduler(undefined), "sm2");
  });
});
