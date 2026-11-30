import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fixedQuestion, gapsFor, questionFor, type QuestionCard } from "@/lib/question";

const lesson = {
  examples: [
    { text: "The city wants to curb traffic in the old town.", form: "curb" },
    { text: "She curbed her spending after the holidays.", form: "curbed" },
    // The AI slipped: the sentence does not have its word, so it cannot be gapped.
    { text: "Prices kept rising all year.", form: "curb" },
  ],
};

function card(reps: number, fields: Partial<QuestionCard> = {}): QuestionCard {
  return { front: "curb", reps, lesson, example: "", ...fields };
}

describe("gapsFor", () => {
  it("splits each sentence around the word as it is written there", () => {
    assert.deepEqual(gapsFor(card(0)), [
      { before: "The city wants to ", word: "curb", after: " traffic in the old town." },
      { before: "She ", word: "curbed", after: " her spending after the holidays." },
    ]);
  });

  it("adds the card's own example when it has the word, once", () => {
    const gaps = gapsFor(card(0, { example: "New rules curb noise at night." }));
    assert.equal(gaps.length, 3);
    assert.deepEqual(gaps[2], { before: "New rules ", word: "curb", after: " noise at night." });

    const repeated = gapsFor(card(0, { example: "The city wants to curb traffic in the old town." }));
    assert.equal(repeated.length, 2);
  });

  it("finds nothing on a card with no lesson and no usable example", () => {
    assert.deepEqual(gapsFor(card(0, { lesson: null })), []);
    assert.deepEqual(gapsFor(card(0, { lesson: null, example: "Speed limits help." })), []);
  });
});

describe("questionFor", () => {
  it("keeps a fixed side when the deck has one", () => {
    for (const reps of [0, 1, 2, 3]) {
      assert.deepEqual(questionFor("front", card(reps)), { kind: "word" });
      assert.deepEqual(questionFor("back", card(reps)), { kind: "meaning" });
    }
  });

  it("takes turns on Mix: the word, a gap, the meaning", () => {
    const kinds = [0, 1, 2, 3, 4, 5].map((reps) => questionFor("mix", card(reps)).kind);
    assert.deepEqual(kinds, ["word", "gap", "meaning", "word", "gap", "meaning"]);
  });

  it("gaps a different sentence each time round", () => {
    const first = questionFor("mix", card(1));
    const second = questionFor("mix", card(4));
    const third = questionFor("mix", card(7));
    assert.equal(first.kind === "gap" && first.gap.word, "curb");
    assert.equal(second.kind === "gap" && second.gap.word, "curbed");
    assert.deepEqual(third, first);
  });

  it("asks the same question for the same answer count, so undo shows it again", () => {
    assert.deepEqual(questionFor("mix", card(4)), questionFor("mix", card(4)));
  });

  it("alternates the word and the meaning when there is nothing to gap", () => {
    const kinds = [0, 1, 2, 3].map((reps) => questionFor("mix", card(reps, { lesson: null })).kind);
    assert.deepEqual(kinds, ["word", "meaning", "word", "meaning"]);
  });

  it("treats a missing or broken count as the first turn", () => {
    assert.deepEqual(questionFor("mix", card(Number.NaN)), { kind: "word" });
    assert.deepEqual(questionFor("mix", card(-2)), { kind: "word" });
  });
});

describe("fixedQuestion", () => {
  it("maps practice's side to a question", () => {
    assert.deepEqual(fixedQuestion("front"), { kind: "word" });
    assert.deepEqual(fixedQuestion("back"), { kind: "meaning" });
  });
});
