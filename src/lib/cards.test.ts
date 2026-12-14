/**
 * Integration tests for the shared card-insert path and the HTTP API that sits
 * on top of it. The route handlers are called directly with a `Request`, which
 * exercises the real parsing, auth and status codes without a running server.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { POST as postCards } from "@/app/api/decks/[deck]/cards/route";
import { POST as postDeck } from "@/app/api/decks/route";
import { addCardsToDeck, extractCardList, removeCard } from "@/lib/cards";
import { connectToDatabase } from "@/lib/db/connect";
import { Card, Deck, ReviewLog } from "@/lib/db/models";

let mongo: MongoMemoryServer;

const API_KEY = "test-key-12345";

before(
  async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri();
    process.env.MONGODB_DB = "flashcards_api_test";
    process.env.FLASHCARDS_API_KEY = API_KEY;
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

/** A request shaped the way Postman would send it. */
function jsonRequest(body: unknown, key: string | null = API_KEY): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key !== null) headers["x-api-key"] = key;

  return new Request("http://localhost:3000/api/decks/x/cards", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Route handlers take their params as a promise. */
function context(deck: string) {
  return { params: Promise.resolve({ deck }) };
}

async function seedDeck(name = "API deck"): Promise<string> {
  const deck = await Deck.create({ name });
  return String(deck._id);
}

describe("addCardsToDeck", () => {
  it("inserts valid cards", async () => {
    const deckId = await seedDeck();
    const result = await addCardsToDeck(deckId, [
      { front: "hola", back: "hello" },
      { front: "gracias", back: "thank you" },
    ]);

    assert.equal(result.ok, true);
    assert.equal(result.added, 2);
    assert.equal(await Card.countDocuments({}), 2);
  });

  it("accepts question and answer as aliases for front and back", async () => {
    const deckId = await seedDeck();
    const result = await addCardsToDeck(deckId, [
      { question: "hola", answer: "hello" },
    ]);

    assert.equal(result.ok, true);
    assert.equal(result.added, 1);
    const [card] = await Card.find({});
    assert.equal(card.front, "hola");
    assert.equal(card.back, "hello");
  });

  it("finds the deck by name as well as by id", async () => {
    await seedDeck("Spanish");
    const result = await addCardsToDeck("Spanish", [{ front: "a", back: "b" }]);

    assert.equal(result.ok, true);
    assert.equal(result.added, 1);
  });

  it("reports a missing deck rather than throwing", async () => {
    const result = await addCardsToDeck("no such deck", [{ front: "a", back: "b" }]);
    assert.deepEqual(result, { ok: false, reason: "deck-not-found" });
  });

  it("inserts the good cards and reports the bad ones", async () => {
    const deckId = await seedDeck();
    const result = await addCardsToDeck(deckId, [
      { front: "good", back: "card" },
      { front: "", back: "empty front" },
      { front: "no back", back: "   " },
      "not an object",
      { front: 42, back: "wrong type" },
    ]);

    assert.equal(result.ok, true);
    assert.equal(result.added, 1, "the one valid card still goes in");
    assert.equal(result.rejected.length, 4);
    assert.deepEqual(
      result.rejected.map((entry) => entry.index),
      [1, 2, 3, 4],
      "rejections point at the position in the submitted list",
    );
  });

  it("skips fronts the deck already has", async () => {
    const deckId = await seedDeck();
    await addCardsToDeck(deckId, [{ front: "hola", back: "hello" }]);
    const again = await addCardsToDeck(deckId, [
      { front: "HOLA", back: "hello again" },
      { front: "nuevo", back: "new" },
    ]);

    assert.equal(again.ok, true);
    assert.equal(again.added, 1);
    assert.equal(again.duplicatesInDeck, 1);
    assert.equal(await Card.countDocuments({}), 2);
  });

  it("counts fronts repeated inside one batch", async () => {
    const deckId = await seedDeck();
    const result = await addCardsToDeck(deckId, [
      { front: "same", back: "one" },
      { front: "same", back: "two" },
    ]);

    assert.equal(result.ok, true);
    assert.equal(result.added, 1);
    assert.equal(result.duplicatesInBatch, 1);
  });

  it("trims whitespace around both fields", async () => {
    const deckId = await seedDeck();
    await addCardsToDeck(deckId, [{ front: "  hola  ", back: "  hello  " }]);

    const [card] = await Card.find({});
    assert.equal(card.front, "hola");
    assert.equal(card.back, "hello");
  });

  it("rejects fields that are absurdly long", async () => {
    const deckId = await seedDeck();
    const result = await addCardsToDeck(deckId, [
      { front: "x".repeat(2001), back: "ok" },
    ]);

    assert.equal(result.ok, true);
    assert.equal(result.added, 0);
    assert.match(result.rejected[0].reason, /2000 characters/);
  });

  it("marks known words to skip Learn", async () => {
    const deckId = await seedDeck();
    await addCardsToDeck(deckId, [{ front: "a", back: "b" }]);
    await addCardsToDeck(deckId, [{ front: "c", back: "d" }], { known: true });
    const cards = await Card.find({}).sort({ front: 1 }).lean();
    assert.deepEqual(
      cards.map((card) => card.skipLearn),
      [false, true],
    );
  });

  it("gives new cards a fresh scheduling state", async () => {
    const deckId = await seedDeck();
    await addCardsToDeck(deckId, [{ front: "hola", back: "hello" }]);

    const [card] = await Card.find({});
    assert.equal(card.state, "new");
    assert.equal(card.reps, 0);
    assert.equal(card.ease, 2.5);
  });
});

describe("a deck's card limit", () => {
  async function limitedDeck(maxCards: number | null): Promise<string> {
    const deck = await Deck.create({ name: "Limited", maxCards });
    return String(deck._id);
  }

  it("adds freely with no limit, on a deck saved before the field existed too", async () => {
    const deckId = await seedDeck();
    await Deck.collection.updateOne({ _id: new mongoose.Types.ObjectId(deckId) }, { $unset: { maxCards: "" } });

    const result = await addCardsToDeck(deckId, [
      { front: "a", back: "1" },
      { front: "b", back: "2" },
    ]);
    assert.equal(result.ok && result.added, 2);
    assert.equal(result.ok && result.overLimit, 0);
    assert.equal(result.ok && result.maxCards, null);
  });

  it("fills the deck in the order sent and counts the rest as over the limit", async () => {
    const deckId = await limitedDeck(3);
    await addCardsToDeck(deckId, [{ front: "a", back: "1" }]);

    const result = await addCardsToDeck(deckId, [
      { front: "b", back: "2" },
      { front: "c", back: "3" },
      { front: "d", back: "4" },
    ]);
    assert.ok(result.ok);
    assert.equal(result.added, 2);
    assert.equal(result.overLimit, 1);
    assert.equal(result.maxCards, 3);
    assert.equal(result.cardCount, 3);
    assert.deepEqual(
      (await Card.find({ deckId }).sort({ front: 1 }).lean()).map((card) => card.front),
      ["a", "b", "c"],
    );
  });

  it("adds nothing to a full deck, and still calls duplicates duplicates", async () => {
    const deckId = await limitedDeck(1);
    await addCardsToDeck(deckId, [{ front: "a", back: "1" }]);

    const result = await addCardsToDeck(deckId, [
      { front: "a", back: "1" },
      { front: "b", back: "2" },
    ]);
    assert.ok(result.ok);
    assert.equal(result.added, 0);
    assert.equal(result.duplicatesInDeck, 1);
    assert.equal(result.overLimit, 1);
    assert.equal(await Card.countDocuments({ deckId }), 1);
  });

  it("keeps every card when the limit drops below the count, and takes no new ones", async () => {
    const deckId = await limitedDeck(null);
    await addCardsToDeck(deckId, [
      { front: "a", back: "1" },
      { front: "b", back: "2" },
      { front: "c", back: "3" },
    ]);
    await Deck.updateOne({ _id: deckId }, { maxCards: 2 });

    const result = await addCardsToDeck(deckId, [{ front: "d", back: "4" }]);
    assert.ok(result.ok);
    assert.equal(result.added, 0);
    assert.equal(result.overLimit, 1);
    assert.equal(result.cardCount, 3);
    assert.equal(await Card.countDocuments({ deckId }), 3);
  });

  it("refuses a limit that is not a whole number of 1 or more", async () => {
    for (const maxCards of [0, -1, 2.5]) {
      await assert.rejects(Deck.create({ name: `Bad ${maxCards}`, maxCards }), String(maxCards));
    }
  });
});

describe("extractCardList", () => {
  it("accepts a bare array", () => {
    assert.deepEqual(extractCardList([{ front: "a" }]), [{ front: "a" }]);
  });

  it("accepts an object wrapping a cards array", () => {
    assert.deepEqual(extractCardList({ cards: [{ front: "a" }] }), [{ front: "a" }]);
  });

  it("rejects anything else", () => {
    assert.equal(extractCardList({ notCards: [] }), null);
    assert.equal(extractCardList("nope"), null);
    assert.equal(extractCardList(null), null);
  });
});

describe("POST /api/decks/[deck]/cards", () => {
  it("creates cards and reports what happened", async () => {
    const deckId = await seedDeck();
    const response = await postCards(
      jsonRequest({
        cards: [
          { front: "hola", back: "hello" },
          { front: "gracias", back: "thank you" },
        ],
      }),
      context(deckId),
    );

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.added, 2);
    assert.equal(body.cards.length, 2);
    assert.equal(body.deck.id, deckId);
  });

  it("sends new cards to Learn, unless the batch says they are known", async () => {
    const deckId = await seedDeck();
    await postCards(jsonRequest({ cards: [{ front: "hola", back: "hello" }] }), context(deckId));
    await postCards(jsonRequest({ known: true, cards: [{ front: "adios", back: "bye" }] }), context(deckId));

    const cards = await Card.find({}).sort({ front: 1 }).lean();
    assert.deepEqual(
      cards.map((card) => [card.front, card.skipLearn]),
      [
        ["adios", true],
        ["hola", false],
      ],
    );
  });

  it("takes a bare array too", async () => {
    const deckId = await seedDeck();
    const response = await postCards(
      jsonRequest([{ front: "hola", back: "hello" }]),
      context(deckId),
    );

    assert.equal(response.status, 201);
    assert.equal((await response.json()).added, 1);
  });

  it("addresses a deck by name", async () => {
    await seedDeck("Spanish basics");
    const response = await postCards(
      jsonRequest([{ front: "hola", back: "hello" }]),
      context("Spanish basics"),
    );

    assert.equal(response.status, 201);
  });

  it("answers 200, not 201, when the batch adds nothing new", async () => {
    const deckId = await seedDeck();
    await postCards(jsonRequest([{ front: "hola", back: "hello" }]), context(deckId));

    const repeat = await postCards(
      jsonRequest([{ front: "hola", back: "hello" }]),
      context(deckId),
    );

    assert.equal(repeat.status, 200);
    const body = await repeat.json();
    assert.equal(body.added, 0);
    assert.equal(body.skipped.alreadyInDeck, 1);
  });

  it("409s with a clear error when the deck is full", async () => {
    const deck = await Deck.create({ name: "Small", maxCards: 1 });
    await postCards(jsonRequest([{ front: "hola", back: "hello" }]), context(String(deck._id)));

    const response = await postCards(jsonRequest([{ front: "adios", back: "bye" }]), context(String(deck._id)));
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.error, "Small has reached its limit of 1 card.");
    assert.equal(body.added, 0);
    assert.equal(body.skipped.overLimit, 1);
    assert.deepEqual(body.limit, { maxCards: 1, cards: 1 });
  });

  it("adds what fits and reports the rest when a batch overflows the limit", async () => {
    const deck = await Deck.create({ name: "Small", maxCards: 2 });
    const response = await postCards(
      jsonRequest([
        { front: "uno", back: "one" },
        { front: "dos", back: "two" },
        { front: "tres", back: "three" },
      ]),
      context(String(deck._id)),
    );

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.added, 2);
    assert.equal(body.skipped.overLimit, 1);
    assert.equal(body.error, undefined);
    assert.deepEqual(body.limit, { maxCards: 2, cards: 2 });
  });

  it("refuses a request with no key", async () => {
    const deckId = await seedDeck();
    const response = await postCards(
      jsonRequest([{ front: "a", back: "b" }], null),
      context(deckId),
    );

    assert.equal(response.status, 401);
    assert.equal(await Card.countDocuments({}), 0, "nothing was written");
  });

  it("refuses a request with the wrong key", async () => {
    const deckId = await seedDeck();
    const response = await postCards(
      jsonRequest([{ front: "a", back: "b" }], "wrong-key-1234"),
      context(deckId),
    );

    assert.equal(response.status, 401);
  });

  it("fails closed when the server has no key configured", async () => {
    const deckId = await seedDeck();
    delete process.env.FLASHCARDS_API_KEY;
    try {
      const response = await postCards(
        jsonRequest([{ front: "a", back: "b" }]),
        context(deckId),
      );
      assert.equal(response.status, 503);
      assert.equal(await Card.countDocuments({}), 0);
    } finally {
      process.env.FLASHCARDS_API_KEY = API_KEY;
    }
  });

  it("404s on an unknown deck", async () => {
    const response = await postCards(
      jsonRequest([{ front: "a", back: "b" }]),
      context("does not exist"),
    );
    assert.equal(response.status, 404);
  });

  it("400s on malformed JSON", async () => {
    const deckId = await seedDeck();
    const response = await postCards(jsonRequest("{ not json"), context(deckId));
    assert.equal(response.status, 400);
  });

  it("400s when the body has no card list", async () => {
    const deckId = await seedDeck();
    const response = await postCards(jsonRequest({ nope: true }), context(deckId));
    assert.equal(response.status, 400);
  });

  it("400s on an empty batch", async () => {
    const deckId = await seedDeck();
    const response = await postCards(jsonRequest([]), context(deckId));
    assert.equal(response.status, 400);
  });
});

describe("POST /api/decks", () => {
  it("creates a deck", async () => {
    const response = await postDeck(
      jsonRequest({ name: "From Postman" }),
    );

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.deck.name, "From Postman");
    assert.ok(body.deck.id, "the new deck's id comes back for posting cards to");
  });

  it("409s on a duplicate name, and hands back the existing id", async () => {
    const deckId = await seedDeck("Taken");
    const response = await postDeck(jsonRequest({ name: "Taken" }));

    assert.equal(response.status, 409);
    assert.equal((await response.json()).deckId, deckId);
  });

  it("400s without a name", async () => {
    assert.equal((await postDeck(jsonRequest({}))).status, 400);
  });

  it("refuses a request with no key", async () => {
    assert.equal((await postDeck(jsonRequest({ name: "x" }, null))).status, 401);
  });
});

describe("card examples", () => {
  it("keeps an optional example sentence, and leaves it empty when there is none", async () => {
    const deckId = await seedDeck();
    const result = await addCardsToDeck(deckId, [
      { front: "stranger", back: "(noun) someone you do not know", example: "  We're no strangers to love.  " },
      { front: "rule", back: "(noun) what you must do" },
    ]);
    assert.equal(result.ok && result.added, 2);

    const stored = await Card.find({ deckId }).sort({ front: 1 }).lean();
    assert.deepEqual(
      stored.map((card) => [card.front, card.example]),
      [
        ["rule", ""],
        ["stranger", "We're no strangers to love."],
      ],
    );
  });

  it("rejects an example that is absurdly long", async () => {
    const deckId = await seedDeck();
    const result = await addCardsToDeck(deckId, [{ front: "a", back: "b", example: "x".repeat(2001) }]);
    assert.ok(result.ok);
    assert.equal(result.added, 0);
    assert.match(result.rejected[0].reason, /example/);
  });
});

describe("removeCard", () => {
  function logFor(card: { _id: mongoose.Types.ObjectId; deckId: mongoose.Types.ObjectId }) {
    return {
      cardId: card._id,
      deckId: card.deckId,
      grade: "good" as const,
      before: { state: "new" as const, step: 0, intervalDays: 0, ease: 2.5, due: new Date(), lapses: 0, reps: 0 },
      intervalDaysAfter: 1,
      easeAfter: 2.5,
    };
  }

  it("deletes the card and its history, and says which deck it left", async () => {
    const deck = await Deck.create({ name: "Vocab" });
    const [gone, kept] = await Card.create([
      { deckId: deck._id, front: "stranger", back: "someone you do not know" },
      { deckId: deck._id, front: "rule", back: "what you must do" },
    ]);
    await ReviewLog.create([logFor(gone), logFor(gone), logFor(kept)]);

    assert.deepEqual(await removeCard(String(gone._id)), { id: String(deck._id), name: "Vocab" });

    assert.equal(await Card.countDocuments({ _id: gone._id }), 0);
    assert.equal(await ReviewLog.countDocuments({ cardId: gone._id }), 0);
    assert.equal(await Card.countDocuments({ _id: kept._id }), 1, "the other card stays");
    assert.equal(await ReviewLog.countDocuments({ cardId: kept._id }), 1, "and so does its history");
  });

  it("answers null for a card already gone, or no card id at all", async () => {
    assert.equal(await removeCard(String(new mongoose.Types.ObjectId())), null);
    assert.equal(await removeCard("not-an-id"), null);
  });
});
