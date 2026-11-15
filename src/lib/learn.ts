/**
 * Learn: where a new word is learned before it joins review.
 *
 * A word added to a deck waits here first. Each day a few of them come up in
 * a Learn session, which takes every word through five tasks, each harder than
 * the last: meet it, pick it to fill a gap, spot the sentence that uses it
 * right, type it from memory, and write a sentence of your own. The app grades
 * every task, so passing does not rest on having seen the word a minute ago.
 * A word that passes them all goes into review, due tomorrow.
 *
 * This file is the rules, with no database, so it can be tested on its own.
 * Saving lives in `learn-db.ts`, and the AI that writes and checks sentences
 * in `learn-ai.ts`.
 */
import { splitLabel } from "@/lib/blitz";
import { shuffled } from "@/lib/shuffle";

/** The tasks, in the order every word does them. */
export const LEARN_TASKS = ["meet", "fill", "spot", "type", "write"] as const;
export type LearnTask = (typeof LEARN_TASKS)[number];

/** New words a day, unless set otherwise on the Learn page. */
export const DEFAULT_NEW_WORDS = 5;
export const MIN_NEW_WORDS = 3;
export const MAX_NEW_WORDS = 15;
/** Words the "more" button adds once the day's are done. */
export const MORE_WORDS = 5;
/** XP for each word learned. */
export const LEARN_XP = 30;
/** From this many misses on one task, a miss also shows the answer. */
export const REVEAL_AFTER_MISSES = 2;
/** Sentences the AI writes for a word. */
export const EXAMPLE_COUNT = 4;
/** Sentences that use the word wrongly, for Spot it. */
export const MISUSE_COUNT = 2;
/**
 * Wrong sentences the AI is asked for. Some come back right after all (a
 * real use of another meaning), and are checked out, so it writes extra.
 */
export const MISUSE_CANDIDATES = 4;
/** Words it often goes with, at most. */
export const MAX_PARTNERS = 5;
/** Choices in a Fill question, the right one included. */
export const FILL_OPTIONS = 4;
/** What a sentence of your own may hold. */
export const MAX_SENTENCE = 300;

const BLANK = "_____";
const MAX_LINE = 300;
const MAX_PARTNER = 60;
const MAX_NOTE = 200;

export interface Example {
  /** The sentence. */
  text: string;
  /** The word exactly as the sentence has it: "annexed" for "annex". */
  form: string;
}

/** What the AI writes for a word, saved on its card. */
export interface Lesson {
  examples: Example[];
  /** Sentences using the word the way a learner might get it wrong. */
  misuses: string[];
  /** Words it often goes with: "curb spending". */
  partners: string[];
  /** A word it is often mixed up with, and the difference. */
  confuseWith: { word: string; note: string } | null;
}

/** The result of a sentence of your own, as the AI judged it. */
export interface SentenceCheck {
  ok: boolean;
  /** The sentence fixed, or as it was when there was nothing to fix. */
  fixed: string;
  /** One line to the learner about the word. */
  note: string;
}

export function isLearnTask(value: unknown): value is LearnTask {
  return typeof value === "string" && (LEARN_TASKS as readonly string[]).includes(value);
}

export function clampNewWords(count: number): number {
  if (!Number.isFinite(count)) return DEFAULT_NEW_WORDS;
  return Math.min(MAX_NEW_WORDS, Math.max(MIN_NEW_WORDS, Math.round(count)));
}

/** How many more words to pick so today has `limit`. Nothing is ever taken away. */
export function wordsToPick(limit: number, inBatch: number): number {
  return Math.max(0, limit - inBatch);
}

/** The first task a word has not passed yet, or null once it has passed them all. */
export function nextTask(passed: readonly string[]): LearnTask | null {
  return LEARN_TASKS.find((task) => !passed.includes(task)) ?? null;
}

/** Whether a miss that leaves this many misses on a task shows the answer. */
export function revealsAnswer(missesAfter: number): boolean {
  return missesAfter >= REVEAL_AFTER_MISSES;
}

export interface SessionWord {
  id: string;
  passed: readonly string[];
  /** When the word was last on screen, as a count of tasks shown this session. Null before it has been. */
  lastSeen: number | null;
}

/**
 * The word whose task comes next, or null when every word is done.
 *
 * The words take turns: the one seen longest ago goes next. So every word does
 * a task before any word does another, and by the time a word comes back the
 * others have been in between, which makes remembering it take effort. A
 * missed task waits its turn behind every other word, even when those words
 * have moved on to a later task. Words not seen yet this session go first, in
 * list order.
 */
export function pickNext(words: readonly SessionWord[]): string | null {
  let best: { id: string; seen: number } | null = null;
  // Ties go to the earlier word in the list, since only a strictly better one replaces it.
  for (const word of words) {
    if (nextTask(word.passed) === null) continue;
    const seen = word.lastSeen ?? -1;
    if (!best || seen < best.seen) best = { id: word.id, seen };
  }
  return best?.id ?? null;
}

// --- Answers -----------------------------------------------------------------

/**
 * Text as an answer is compared: lower case, no accents or apostrophes, and
 * any other punctuation or run of spaces as one space. "Well-known" and "well
 * known" are the same answer.
 */
export function normalizeAnswer(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** How many single-letter edits turn `a` into `b`. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

export type TypedResult = "right" | "close" | "wrong";

/** Answers this long or longer, without spaces, forgive one wrong letter. */
const TYPO_MIN_LETTERS = 5;

/**
 * A typed answer against the forms that count. One wrong, missing or extra
 * letter in a long enough word is "close": it passes, and the right spelling
 * is shown. `answer` is the form it was held against, to show.
 */
export function checkTyped(typed: string, accepted: readonly string[]): { result: TypedResult; answer: string } {
  const forms = accepted.filter((form) => normalizeAnswer(form) !== "");
  const fallback = forms[0] ?? "";
  const given = normalizeAnswer(typed);
  if (given === "") return { result: "wrong", answer: fallback };

  const exact = forms.find((form) => normalizeAnswer(form) === given);
  if (exact !== undefined) return { result: "right", answer: exact };

  const near = forms.find((form) => {
    const target = normalizeAnswer(form);
    return target.replace(/ /g, "").length >= TYPO_MIN_LETTERS && editDistance(target, given) === 1;
  });
  if (near !== undefined) return { result: "close", answer: near };

  return { result: "wrong", answer: fallback };
}

/** Whether a sentence of your own can be sent to be checked, or what is wrong with it. */
export function sentenceProblem(sentence: string): string | null {
  const text = sentence.trim();
  if (text === "") return "Write a sentence first.";
  if (text.length > MAX_SENTENCE) return `Keep it under ${MAX_SENTENCE} characters.`;
  if (text.split(/\s+/).length < 3) return "Make it a full sentence, at least three words.";
  return null;
}

// --- Questions ---------------------------------------------------------------

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `form` as a whole word or phrase, any case. Spaces in a phrase match any run of spaces. */
function formPattern(form: string, flags = "iu"): RegExp | null {
  const words = form.trim().split(/\s+/).filter(Boolean).map(escapeRegExp);
  if (words.length === 0) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s+")}(?![\\p{L}\\p{N}])`, flags);
}

/** The sentence in three parts around the word, for showing it in bold; null when the word is not in it. */
export function splitAround(sentence: string, form: string): { before: string; word: string; after: string } | null {
  const match = formPattern(form)?.exec(sentence);
  if (!match) return null;
  return {
    before: sentence.slice(0, match.index),
    word: match[0],
    after: sentence.slice(match.index + match[0].length),
  };
}

/** The sentence with the word as a gap; null when the word is not in it. */
export function blankOut(sentence: string, form: string): string | null {
  const parts = splitAround(sentence, form);
  return parts ? `${parts.before}${BLANK}${parts.after}` : null;
}

/** `text` with every one of `forms` hidden, so a meaning does not give the word away. */
export function hideWord(text: string, forms: readonly string[]): string {
  // Longest first, so "give up" goes before "give" can split it.
  const sorted = [...new Set(forms.map((form) => form.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  return sorted.reduce((result, form) => {
    const pattern = formPattern(form, "giu");
    return pattern ? result.replace(pattern, BLANK) : result;
  }, text);
}

/** "(Adverb / phrase) ..." -> "adverb". Null when the meaning has no label. */
export function partOfSpeech(back: string): string | null {
  const label = splitLabel(back).label;
  if (!label) return null;
  return label.toLowerCase().split(/[^a-z]+/).find(Boolean) ?? null;
}

/**
 * Other words to offer next to this one in Fill: words of the same part of
 * speech first, so the gap's grammar alone does not give the answer away.
 */
export function decoysFor(
  card: { front: string; back: string },
  pool: ReadonlyArray<{ front: string; back: string }>,
  random: () => number = Math.random,
  count = (FILL_OPTIONS - 1) * 3,
): string[] {
  const own = normalizeAnswer(card.front);
  const pos = partOfSpeech(card.back);
  const seen = new Set([own]);
  const same: string[] = [];
  const rest: string[] = [];
  for (const other of pool) {
    const key = normalizeAnswer(other.front);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    (pos !== null && partOfSpeech(other.back) === pos ? same : rest).push(other.front);
  }
  return [...shuffled(same, random), ...shuffled(rest, random)].slice(0, count);
}

/** The examples the word can be found in, so a gap can be made in them. */
function blankable(examples: readonly Example[]): Example[] {
  return examples.filter((example) => blankOut(example.text, example.form) !== null);
}

export interface FillQuestion {
  /** The sentence with a gap. */
  sentence: string;
  options: string[];
  answer: string;
}

/**
 * Pick the word that fills the gap. `attempt` (the misses so far) picks the
 * sentence, so a second go has a different one. Null when no sentence has
 * the word in it.
 */
export function fillQuestion(
  front: string,
  examples: readonly Example[],
  decoys: readonly string[],
  attempt: number,
  random: () => number = Math.random,
): FillQuestion | null {
  const usable = blankable(examples);
  if (usable.length === 0) return null;
  const example = usable[attempt % usable.length];
  // The best few decoys, in a different mix each time.
  const picked = shuffled(decoys.slice(0, (FILL_OPTIONS - 1) * 2), random).slice(0, FILL_OPTIONS - 1);
  return {
    sentence: blankOut(example.text, example.form) ?? example.text,
    options: shuffled([front, ...picked], random),
    answer: front,
  };
}

export interface SpotQuestion {
  /** Two sentences: one uses the word right, one wrongly. */
  sentences: string[];
  /** Index of the right one. */
  answer: number;
}

/** Which of two sentences uses the word right. Null without a wrong one to set against it. */
export function spotQuestion(
  examples: readonly Example[],
  misuses: readonly string[],
  attempt: number,
  random: () => number = Math.random,
): SpotQuestion | null {
  if (examples.length === 0 || misuses.length === 0) return null;
  // Not the sentence Fill opened with, so this one is new to read.
  const right = examples[(attempt + 1) % examples.length].text;
  const wrong = misuses[attempt % misuses.length];
  const sentences = shuffled([right, wrong], random);
  return { sentences, answer: sentences.indexOf(right) };
}

export interface TypePrompt {
  /** The meaning to name the word from, or a sentence with a gap. */
  kind: "meaning" | "sentence";
  text: string;
  /** The part of speech, when the meaning has one. */
  label: string | null;
  /** What counts as right. */
  accepted: string[];
}

/**
 * What to type the word from. The first go is the meaning; after a miss it is
 * a sentence with a gap, then the meaning again, and so on. Any form of the
 * word the sentences use counts, as does the word as the card has it.
 */
export function typePrompt(front: string, back: string, examples: readonly Example[], attempt: number): TypePrompt {
  const forms = [...new Set([front, ...examples.map((example) => example.form)])];
  const usable = blankable(examples);
  const meaning = splitLabel(back);

  if (attempt % 2 === 1 && usable.length > 0) {
    const example = usable[Math.floor(attempt / 2) % usable.length];
    return {
      kind: "sentence",
      text: blankOut(example.text, example.form) ?? example.text,
      label: meaning.label,
      accepted: [...new Set([example.form, front])],
    };
  }
  return { kind: "meaning", text: hideWord(meaning.text, forms), label: meaning.label, accepted: forms };
}

// --- What the AI sends back --------------------------------------------------

function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? "" : text;
}

function parseJson(content: string): Record<string, unknown> | null {
  try {
    // Some models wrap JSON in a code fence even when asked for a schema.
    const value: unknown = JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * One example sentence, if the word is really in it. When the form the model
 * named is not in the sentence but the card's word is, that is used instead.
 */
function toExample(value: unknown, front: string): Example | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const text = oneLine(record.text, MAX_LINE);
  if (text === "") return null;
  const form = oneLine(record.form, MAX_LINE);
  const found = (form !== "" ? splitAround(text, form) : null) ?? splitAround(text, front);
  return found ? { text, form: found.word } : null;
}

/** The lesson the AI wrote for `front`, or null when there is not enough in it to learn from. */
export function parseLesson(content: string, front: string): Lesson | null {
  const answer = parseJson(content);
  if (!answer) return null;

  const examples: Example[] = [];
  const seen = new Set<string>();
  for (const value of Array.isArray(answer.examples) ? answer.examples : []) {
    const example = toExample(value, front);
    if (!example || seen.has(example.text.toLowerCase())) continue;
    seen.add(example.text.toLowerCase());
    examples.push(example);
    if (examples.length === EXAMPLE_COUNT) break;
  }

  const misuses: string[] = [];
  for (const value of Array.isArray(answer.misuses) ? answer.misuses : []) {
    const text = oneLine(value, MAX_LINE);
    if (text === "" || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    misuses.push(text);
    if (misuses.length === MISUSE_CANDIDATES) break;
  }

  if (examples.length < 2 || misuses.length === 0) return null;

  const partners = [
    ...new Set(
      (Array.isArray(answer.partners) ? answer.partners : [])
        .map((value) => oneLine(value, MAX_PARTNER))
        .filter((text) => text !== ""),
    ),
  ].slice(0, MAX_PARTNERS);

  const confuse = answer.confuseWith as { word?: unknown; note?: unknown } | null | undefined;
  const word = oneLine(confuse?.word, MAX_PARTNER);
  const note = oneLine(confuse?.note, MAX_NOTE);
  const confuseWith =
    word !== "" && note !== "" && normalizeAnswer(word) !== normalizeAnswer(front) ? { word, note } : null;

  return { examples, misuses, partners, confuseWith };
}

/**
 * The AI's word on each of `count` sentences, in order: true where the
 * sentence uses the word correctly after all. Null when it is not readable.
 */
export function parseVerdicts(content: string, count: number): boolean[] | null {
  const answer = parseJson(content);
  const correct = answer?.correct;
  if (!Array.isArray(correct) || correct.length !== count) return null;
  return correct.every((value) => typeof value === "boolean") ? (correct as boolean[]) : null;
}

/** The misuses that really are mistakes, at most {@link MISUSE_COUNT}. */
export function realMisuses(misuses: readonly string[], correct: readonly boolean[]): string[] {
  return misuses.filter((_, index) => correct[index] === false).slice(0, MISUSE_COUNT);
}

/** One new example sentence, for replacing one that was wrong. */
export function parseExample(content: string, front: string): Example | null {
  const answer = parseJson(content);
  return answer ? toExample(answer, front) : null;
}

/** The AI's verdict on a sentence of your own, or null when it is not readable. */
export function parseCheck(content: string): SentenceCheck | null {
  const answer = parseJson(content);
  if (!answer || typeof answer.ok !== "boolean") return null;
  const note = oneLine(answer.note, MAX_NOTE);
  const fixed = oneLine(answer.fixed, MAX_SENTENCE * 2);
  if (note === "") return null;
  return { ok: answer.ok, fixed, note };
}
