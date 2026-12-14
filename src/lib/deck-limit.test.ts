import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  cardCountLabel,
  deckFullMessage,
  MAX_CARDS_CEILING,
  parseMaxCards,
  readMaxCards,
  roomLeft,
} from "@/lib/deck-limit";

describe("parseMaxCards", () => {
  it("reads an empty field as no limit", () => {
    assert.deepEqual(parseMaxCards(""), { ok: true, value: null });
    assert.deepEqual(parseMaxCards("   "), { ok: true, value: null });
  });

  it("takes whole numbers of 1 or more", () => {
    assert.deepEqual(parseMaxCards("1"), { ok: true, value: 1 });
    assert.deepEqual(parseMaxCards(" 100 "), { ok: true, value: 100 });
    assert.deepEqual(parseMaxCards(String(MAX_CARDS_CEILING)), { ok: true, value: MAX_CARDS_CEILING });
  });

  it("refuses zero, negatives, fractions and words", () => {
    for (const raw of ["0", "-5", "2.5", "1e3", "ten", "50 cards", "0x10"]) {
      assert.equal(parseMaxCards(raw).ok, false, raw);
    }
  });

  it("refuses a limit past the ceiling", () => {
    const outcome = parseMaxCards(String(MAX_CARDS_CEILING + 1));
    assert.equal(outcome.ok, false);
  });
});

describe("readMaxCards", () => {
  it("reads a missing or bad stored value as no limit", () => {
    assert.equal(readMaxCards(undefined), null);
    assert.equal(readMaxCards(null), null);
    assert.equal(readMaxCards(0), null);
    assert.equal(readMaxCards(2.5), null);
    assert.equal(readMaxCards("50"), null);
  });

  it("keeps a stored limit", () => {
    assert.equal(readMaxCards(50), 50);
  });
});

describe("roomLeft", () => {
  it("is unlimited with no limit", () => {
    assert.equal(roomLeft(5000, null), Infinity);
  });

  it("counts down to zero, and stays there over the limit", () => {
    assert.equal(roomLeft(40, 50), 10);
    assert.equal(roomLeft(50, 50), 0);
    assert.equal(roomLeft(120, 100), 0);
  });
});

describe("cardCountLabel", () => {
  it("shows the count alone with no limit", () => {
    assert.equal(cardCountLabel(1, null), "1 card");
    assert.equal(cardCountLabel(12, null), "12 cards");
  });

  it("shows the count against the limit, even over it", () => {
    assert.equal(cardCountLabel(12, 50), "12 / 50 cards");
    assert.equal(cardCountLabel(120, 100), "120 / 100 cards");
    assert.equal(cardCountLabel(0, 1), "0 / 1 card");
    assert.equal(cardCountLabel(1, 1), "1 / 1 card");
    assert.equal(cardCountLabel(2, 1), "2 / 1 cards");
  });
});

describe("deckFullMessage", () => {
  it("names the deck and its limit", () => {
    assert.equal(deckFullMessage("Spanish", 100), "Spanish has reached its limit of 100 cards.");
  });
});
