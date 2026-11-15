/**
 * Learn's AI calls, against a stand-in for Gemini.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import {
  answerText,
  cardBlock,
  checkSentence,
  lessonRequest,
  writeExample,
  writeLesson,
} from "@/lib/learn-ai";
import { DEFAULT_CHAT_MODEL, SPARE_CHAT_MODEL } from "@/lib/word-finder";

const CARD = { front: "curb", back: "(verb) To limit something unwanted.", example: "Curb your snacking." };

const LESSON = {
  examples: [
    { text: "You should curb your spending this month.", form: "curb" },
    { text: "The city curbed noise after midnight.", form: "curbed" },
    { text: "New rules aim to curb pollution.", form: "curb" },
    { text: "She tried to curb her temper at work.", form: "curb" },
  ],
  misuses: ["I curbed to the shop on foot."],
  partners: ["curb spending"],
  confuseWith: { word: "cut", note: "Cut makes smaller; curb keeps something under control." },
};

/** Gemini's JSON answer holding `content` as its text. */
function answer(content: unknown, status = 200) {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Gemini answers with `replies` in turn. */
function fakeGemini(...replies: Array<(init?: RequestInit) => Response | Promise<Response>>) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    const reply = replies.shift();
    if (!reply) throw new Error("unexpected Gemini call");
    return reply(init);
  };
  return { fetchImpl, calls };
}

/** A request Gemini never answers: it ends only when the caller gives up on it. */
function hang(init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });
}

const options = (fetchImpl: ReturnType<typeof fakeGemini>["fetchImpl"]) => ({
  apiKey: "key",
  fetchImpl,
  retryDelayMs: 0,
});

beforeEach(() => mock.method(console, "warn", () => {}));
afterEach(() => mock.restoreAll());

describe("the request", () => {
  it("shows the card, with where the word was met", () => {
    assert.equal(
      cardBlock(CARD),
      'Word: curb\nMeaning on the card: (verb) To limit something unwanted.\nWhere they met it: "Curb your snacking."',
    );
    assert.equal(cardBlock({ front: "curb", back: "To limit." }), "Word: curb\nMeaning on the card: To limit.");
  });

  it("asks for JSON with minimal thinking", () => {
    const body = lessonRequest(CARD) as { generationConfig: Record<string, unknown> };
    assert.equal(body.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
  });

  it("reads the answer's text and leaves out its thinking", () => {
    assert.equal(
      answerText({ candidates: [{ content: { parts: [{ text: "hm", thought: true }, { text: "{}" }] } }] }),
      "{}",
    );
    assert.equal(answerText({}), null);
  });
});

/** Gemini's verdicts on the wrong sentences: true where one is right after all. */
const verdicts =
  (...correct: boolean[]) =>
  () =>
    answer({ correct });

/** The text Gemini was sent in a request. */
const sent = (body: Record<string, unknown>) => JSON.stringify(body.contents);

describe("writeLesson", () => {
  it("gives the lesson Gemini wrote", async () => {
    const gemini = fakeGemini(() => answer(LESSON), verdicts(false));
    const lesson = await writeLesson(CARD, options(gemini.fetchImpl));
    assert.equal(lesson?.examples.length, 4);
    assert.equal(lesson?.examples[1].form, "curbed");
    assert.deepEqual(lesson?.misuses, LESSON.misuses);
    assert.match(gemini.calls[0].url, new RegExp(`${DEFAULT_CHAT_MODEL}:generateContent$`));
  });

  it("has the wrong sentences checked without the card's meaning", async () => {
    const gemini = fakeGemini(() => answer(LESSON), verdicts(false));
    await writeLesson(CARD, options(gemini.fetchImpl));
    const check = sent(gemini.calls[1].body);
    assert.match(check, /I curbed to the shop on foot\./);
    assert.doesNotMatch(check, /To limit something unwanted/);
  });

  it("drops wrong sentences that are right English after all", async () => {
    const misuses = ["We parked by the curb.", "I curbed to the shop on foot.", "She curbed at the anger."];
    const gemini = fakeGemini(() => answer({ ...LESSON, misuses }), verdicts(true, false, false));
    const lesson = await writeLesson(CARD, options(gemini.fetchImpl));
    assert.deepEqual(lesson?.misuses, ["I curbed to the shop on foot.", "She curbed at the anger."]);
  });

  it("writes a second lesson when every wrong sentence was right after all", async () => {
    const gemini = fakeGemini(
      () => answer({ ...LESSON, misuses: ["We parked by the curb."] }),
      verdicts(true),
      () => answer(LESSON),
      verdicts(false),
    );
    const lesson = await writeLesson(CARD, options(gemini.fetchImpl));
    assert.deepEqual(lesson?.misuses, LESSON.misuses);
    assert.equal(gemini.calls.length, 4);
  });

  it("keeps no wrong sentences when they cannot be checked", async () => {
    const unreadable = () => answer({ verdict: "fine" });
    const gemini = fakeGemini(
      () => answer(LESSON),
      unreadable,
      unreadable,
      unreadable,
      () => answer(LESSON),
      unreadable,
      unreadable,
      unreadable,
    );
    const lesson = await writeLesson(CARD, options(gemini.fetchImpl));
    assert.equal(lesson?.examples.length, 4, "the rest of the lesson is still there to learn from");
    assert.deepEqual(lesson?.misuses, []);
  });

  it("asks the spare model when the first is busy", async () => {
    const gemini = fakeGemini(
      () => new Response("busy", { status: 503 }),
      () => answer(LESSON),
      verdicts(false),
    );
    assert.ok(await writeLesson(CARD, options(gemini.fetchImpl)));
    assert.match(gemini.calls[1].url, new RegExp(`${SPARE_CHAT_MODEL}:generateContent$`));
  });

  it("gives up on a try that hangs and asks the spare model", async () => {
    const gemini = fakeGemini(hang, () => answer(LESSON), verdicts(false));
    const lesson = await writeLesson(CARD, { ...options(gemini.fetchImpl), tryTimeoutMs: 20 });
    assert.ok(lesson);
    assert.equal(gemini.calls.length, 3);
    assert.match(gemini.calls[1].url, new RegExp(`${SPARE_CHAT_MODEL}:generateContent$`));
  });

  it("asks again without minimal thinking when a model refuses it", async () => {
    const gemini = fakeGemini(
      () => new Response("no", { status: 400 }),
      () => answer(LESSON),
      verdicts(false),
    );
    assert.ok(await writeLesson(CARD, options(gemini.fetchImpl)));
    assert.equal(
      (gemini.calls[1].body.generationConfig as Record<string, unknown>).thinkingConfig,
      undefined,
    );
  });

  it("asks again when the answer cannot be used", async () => {
    const gemini = fakeGemini(
      () => answer({ examples: [], misuses: [] }),
      () => answer(LESSON),
      verdicts(false),
    );
    assert.ok(await writeLesson(CARD, options(gemini.fetchImpl)));
  });

  it("gives up after three tries, and at once on a key problem", async () => {
    const busy = () => new Response("busy", { status: 503 });
    const tired = fakeGemini(busy, busy, busy);
    assert.equal(await writeLesson(CARD, options(tired.fetchImpl)), null);
    assert.equal(tired.calls.length, 3);

    const refused = fakeGemini(() => new Response("bad key", { status: 403 }));
    assert.equal(await writeLesson(CARD, options(refused.fetchImpl)), null);
    assert.equal(refused.calls.length, 1);
  });
});

describe("writeExample", () => {
  it("refuses a sentence the word already has", async () => {
    const existing = LESSON.examples.map((example) => example.text);
    const gemini = fakeGemini(
      () => answer(LESSON.examples[0]),
      () => answer({ text: "Try to curb the noise, please.", form: "curb" }),
    );
    const example = await writeExample(CARD, existing, options(gemini.fetchImpl));
    assert.deepEqual(example, { text: "Try to curb the noise, please.", form: "curb" });
  });
});

describe("checkSentence", () => {
  it("gives Gemini's verdict", async () => {
    const gemini = fakeGemini(() =>
      answer({ ok: false, fixed: "I curb my spending.", note: "Use curb as a verb here." }),
    );
    const verdict = await checkSentence(CARD, "I curb on my spending.", options(gemini.fetchImpl));
    assert.deepEqual(verdict, { ok: false, fixed: "I curb my spending.", note: "Use curb as a verb here." });
    const prompt = JSON.stringify(gemini.calls[0].body.contents);
    assert.match(prompt, /Their sentence: \\"I curb on my spending.\\"/);
  });

  it("is null when Gemini cannot answer", async () => {
    const gemini = fakeGemini(() => {
      throw new Error("offline");
    });
    const failing = { ...options(gemini.fetchImpl) };
    // One thrown call, then the stand-in has nothing left and throws again.
    assert.equal(await checkSentence(CARD, "I curb it.", failing), null);
  });
});
