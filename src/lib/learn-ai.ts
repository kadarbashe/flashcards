import {
  EXAMPLE_COUNT,
  MAX_PARTNERS,
  MISUSE_CANDIDATES,
  parseCheck,
  parseExample,
  parseLesson,
  parseVerdicts,
  realMisuses,
  type Example,
  type Lesson,
  type SentenceCheck,
} from "@/lib/learn";
import type { FetchLike } from "@/lib/transcript-sources";
import { DEFAULT_CHAT_MODEL, SPARE_CHAT_MODEL } from "@/lib/word-finder";

/**
 * The AI half of Learn: sentences to learn a word from, a new one when a
 * sentence is wrong, and a verdict on a sentence of your own.
 *
 * It uses GEMINI_API_KEY and the same models as Find a word: GEMINI_CHAT_MODEL
 * when set, otherwise Find's default, with Find's spare model asked in turn
 * when Gemini is busy.
 */

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
/** For one answer, tries included. A lesson takes the default model a second or two. */
const TIMEOUT_MS = 25_000;
/**
 * For one try. Gemini now and then sits on a request for most of the budget
 * above; cut it off sooner and the other model is asked while there is time.
 */
const TRY_TIMEOUT_MS = 10_000;
/** Gemini is sometimes overloaded. It is asked this many times in all, the two models in turn. */
const MAX_TRIES = 3;
const RETRY_DELAY_MS = 800;
/** Lessons written for a word, at most, when the first has no wrong sentence that really is wrong. */
const LESSON_DRAFTS = 2;

export interface LearnAiOptions {
  apiKey: string;
  /** A Gemini model id. Defaults to Find's model. */
  model?: string | null;
  fetchImpl?: FetchLike;
  retryDelayMs?: number;
  /** How long one try may take. Defaults to {@link TRY_TIMEOUT_MS}. */
  tryTimeoutMs?: number;
}

export interface LessonCard {
  front: string;
  back: string;
  /** Where the word was met, when the card has it. */
  example?: string;
}

const LESSON_INSTRUCTIONS = `You help someone learning English make a new word stick. They give you a word or phrase from their flashcard, its meaning on the card, and sometimes the sentence where they met it. Everything you write is for that meaning, not for other senses of the word.

- examples: ${EXAMPLE_COUNT} natural sentences that use the word, each in a different setting: chatting with a friend, work or school, a news story, everyday life. Plain English a learner understands, 8 to 20 words each. Use the word once in each sentence. Change its form where English naturally would (past tense, plural, -ing). form: the word exactly as it appears in that sentence.
- misuses: ${MISUSE_CANDIDATES} sentences with a mistake a learner might really make with this word: the wrong form of it (an adjective where English needs the adverb), the wrong words after it (a missing or wrong preposition), or the word where its meaning makes no sense. Each must contain the word. Never write a sentence that is correct English for any meaning or part of speech the word has, even one that is not on the card.
- partners: up to ${MAX_PARTNERS} words or short phrases that often go with it, written together with the word ("curb spending"). Fewer is fine, and none if nothing is common.
- confuseWith: one English word learners often mix it up with, and a note of at most 20 words on the difference. Leave both empty if no word really fits.`;

const LESSON_SCHEMA = {
  type: "object",
  properties: {
    examples: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string", description: "The sentence" },
          form: { type: "string", description: "The word exactly as the sentence has it" },
        },
        required: ["text", "form"],
      },
    },
    misuses: { type: "array", items: { type: "string" }, description: "Sentences with a mistake in using the word" },
    partners: { type: "array", items: { type: "string" }, description: "Words it often goes with" },
    confuseWith: {
      type: "object",
      properties: {
        word: { type: "string", description: "A word learners mix it up with, or empty" },
        note: { type: "string", description: "The difference, at most 20 words, or empty" },
      },
      required: ["word", "note"],
    },
  },
  required: ["examples", "misuses", "partners", "confuseWith"],
} as const;

/**
 * Asked without the card's meaning, on purpose: the writer, thinking of that
 * meaning only, takes a real use of another one ("parked by the curb") for a
 * mistake. A judge who only sees the word does not.
 */
const VET_INSTRUCTIONS = `You check sentences for an English teacher. Every sentence contains the same word. For each one, decide whether a careful native speaker would accept it as a correct, natural use of that word, in any of its meanings or parts of speech, including less common ones. Judge only how the word itself is used; ignore small mistakes elsewhere in the sentence.

- correct: one true or false for each sentence, in the order given.`;

const VET_SCHEMA = {
  type: "object",
  properties: {
    correct: {
      type: "array",
      items: { type: "boolean" },
      description: "For each sentence in order, whether it uses the word correctly",
    },
  },
  required: ["correct"],
} as const;

const EXAMPLE_INSTRUCTIONS = `You help someone learning English. Write one more natural example sentence that uses their word, for the meaning on the card. Plain English a learner understands, 8 to 20 words, in a different setting from the sentences they already have and not like any of them. form: the word exactly as it appears in the sentence.`;

const EXAMPLE_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string", description: "The sentence" },
    form: { type: "string", description: "The word exactly as the sentence has it" },
  },
  required: ["text", "form"],
} as const;

const CHECK_INSTRUCTIONS = `Someone learning English wrote a sentence of their own to practise a word from their flashcard. Decide whether the sentence uses the word correctly, for the meaning on the card.

Judge only the word: its meaning, its grammar, and the words right around it that it depends on. Small mistakes elsewhere in the sentence do not make it wrong. If the word is not in the sentence in any form, it is not correct.

- ok: true when the word is used correctly.
- fixed: the sentence with as few changes as possible so that it is correct English and uses the word correctly. When nothing needs changing, the sentence as it was.
- note: one or two short sentences to them, at most 25 words, saying "you". When ok, what they did well. When not, what was wrong with how they used the word.`;

const CHECK_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean", description: "Whether the word is used correctly" },
    fixed: { type: "string", description: "The sentence, corrected where needed" },
    note: { type: "string", description: "A short note to the learner" },
  },
  required: ["ok", "fixed", "note"],
} as const;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The card as the model is shown it. */
export function cardBlock(card: LessonCard): string {
  const lines = [`Word: ${oneLine(card.front)}`, `Meaning on the card: ${oneLine(card.back)}`];
  const example = oneLine(card.example ?? "");
  if (example !== "") lines.push(`Where they met it: "${example}"`);
  return lines.join("\n");
}

/** The request Gemini is sent. Thinking is kept to a minimum, since it only adds wait here. */
function request(instructions: string, schema: object, text: string, thinkingOff: boolean) {
  return {
    systemInstruction: { parts: [{ text: instructions }] },
    contents: [{ role: "user", parts: [{ text }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: schema,
      maxOutputTokens: 2048,
      ...(thinkingOff ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}),
    },
  };
}

export function lessonRequest(card: LessonCard, thinkingOff = true) {
  return request(LESSON_INSTRUCTIONS, LESSON_SCHEMA, cardBlock(card), thinkingOff);
}

export function exampleRequest(card: LessonCard, existing: readonly string[], thinkingOff = true) {
  const have = existing.map((text) => `- ${oneLine(text)}`).join("\n");
  return request(
    EXAMPLE_INSTRUCTIONS,
    EXAMPLE_SCHEMA,
    `${cardBlock(card)}\n\nSentences they already have:\n${have || "- none"}`,
    thinkingOff,
  );
}

export function vetRequest(front: string, sentences: readonly string[], thinkingOff = true) {
  const list = sentences.map((text, index) => `${index + 1}. ${oneLine(text)}`).join("\n");
  return request(VET_INSTRUCTIONS, VET_SCHEMA, `Word: ${oneLine(front)}\n\nSentences:\n${list}`, thinkingOff);
}

export function checkRequest(card: LessonCard, sentence: string, thinkingOff = true) {
  return request(
    CHECK_INSTRUCTIONS,
    CHECK_SCHEMA,
    `${cardBlock({ front: card.front, back: card.back })}\n\nTheir sentence: "${oneLine(sentence)}"`,
    thinkingOff,
  );
}

/** The text of Gemini's answer, leaving out any thinking it shows. */
export function answerText(body: unknown): string | null {
  const parts = (body as { candidates?: Array<{ content?: { parts?: unknown[] } }> })?.candidates?.[0]?.content
    ?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts
    .filter((part) => (part as { thought?: unknown })?.thought !== true)
    .map((part) => (part as { text?: unknown })?.text)
    .filter((value): value is string => typeof value === "string")
    .join("");
  return text === "" ? null : text;
}

/**
 * Ask Gemini and read the answer with `parse`. A busy model, a network error
 * or an answer that cannot be read is asked again, the two models in turn, up
 * to {@link MAX_TRIES} times. Null when no try gave a usable answer.
 */
async function ask<T>(
  what: string,
  build: (thinkingOff: boolean) => object,
  parse: (content: string) => T | null,
  { apiKey, model, fetchImpl = fetch, retryDelayMs = RETRY_DELAY_MS, tryTimeoutMs = TRY_TIMEOUT_MS }: LearnAiOptions,
): Promise<T | null> {
  const chosen = model?.trim() || DEFAULT_CHAT_MODEL;
  const models = chosen === SPARE_CHAT_MODEL ? [chosen] : [chosen, SPARE_CHAT_MODEL];
  const stop = AbortSignal.timeout(TIMEOUT_MS);
  /** Models that refused minimal thinking, and are asked with their own default. */
  const thinkers = new Set<string>();
  let last = "no answer";

  const post = (name: string, signal: AbortSignal) =>
    fetchImpl(`${ENDPOINT}/${encodeURIComponent(name)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify(build(!thinkers.has(name))),
      signal,
    });

  for (let tries = 0; tries < MAX_TRIES; tries++) {
    if (tries > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    if (stop.aborted) break;
    const name = models[tries % models.length];
    const signal = AbortSignal.any([stop, AbortSignal.timeout(tryTimeoutMs)]);
    try {
      let response = await post(name, signal);
      // Larger models refuse minimal thinking. Ask again with their own default.
      if (response.status === 400 && !thinkers.has(name)) {
        thinkers.add(name);
        response = await post(name, signal);
      }
      if (!response.ok) {
        last = `${response.status} from ${name}`;
        // Busy (5xx) or out of allowance for the minute (429): another go may work.
        if (response.status >= 500 || response.status === 429) continue;
        break;
      }
      const content = answerText(await response.json());
      const parsed = content === null ? null : parse(content);
      if (parsed !== null) return parsed;
      last = `an answer from ${name} that could not be read`;
    } catch {
      // A timeout or a network error.
      last = `no answer from ${name}`;
    }
  }
  console.warn(`Gemini gave ${last}; could not ${what}.`);
  return null;
}

/**
 * Sentences and notes to learn `card` from, or null when Gemini could not
 * write them. Its wrong sentences are checked by a second request, and any
 * that turn out to be right English are dropped: Spot it must never teach
 * that a good sentence is a mistake. When none survive, a second lesson is
 * written; when that has none either, it keeps no wrong sentences and Spot it
 * is passed over for the word.
 */
export async function writeLesson(card: LessonCard, options: LearnAiOptions): Promise<Lesson | null> {
  let lesson: Lesson | null = null;
  for (let draft = 0; draft < LESSON_DRAFTS; draft++) {
    const written = await ask(
      `write sentences for "${card.front}"`,
      (thinkingOff) => lessonRequest(card, thinkingOff),
      (content) => parseLesson(content, card.front),
      options,
    );
    if (!written) return lesson;
    const correct = await ask(
      `check the wrong sentences for "${card.front}"`,
      (thinkingOff) => vetRequest(card.front, written.misuses, thinkingOff),
      (content) => parseVerdicts(content, written.misuses.length),
      options,
    );
    // Unchecked wrong sentences may be right after all, so none is safer.
    lesson = { ...written, misuses: correct ? realMisuses(written.misuses, correct) : [] };
    if (lesson.misuses.length > 0) return lesson;
  }
  return lesson;
}

/** One more example sentence, unlike `existing`. */
export function writeExample(
  card: LessonCard,
  existing: readonly string[],
  options: LearnAiOptions,
): Promise<Example | null> {
  return ask(
    `write a new sentence for "${card.front}"`,
    (thinkingOff) => exampleRequest(card, existing, thinkingOff),
    (content) => {
      const example = parseExample(content, card.front);
      const known = new Set(existing.map((text) => text.toLowerCase()));
      return example && !known.has(example.text.toLowerCase()) ? example : null;
    },
    options,
  );
}

/** Whether `sentence` uses the card's word right, with a fixed version and a note. */
export function checkSentence(
  card: LessonCard,
  sentence: string,
  options: LearnAiOptions,
): Promise<SentenceCheck | null> {
  return ask(
    `check a sentence for "${card.front}"`,
    (thinkingOff) => checkRequest(card, sentence, thinkingOff),
    parseCheck,
    options,
  );
}
