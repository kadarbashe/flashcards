/**
 * The question a review card asks before the flip.
 *
 * A deck set to Mix takes turns between three: the word (recall the meaning),
 * a sentence with the word taken out (recall the word), and the meaning
 * (recall the word). Recognising a word is the easy direction. Pulling it out
 * of memory from a meaning or a gap in a sentence is what makes it there when
 * you need it, and a word reviewed only one way round gets good at that one
 * way only.
 *
 * The turn comes from the card's answer count, `reps`. Undo restores `reps`
 * with the rest of the card, so an undone card asks the same question again,
 * and a skipped card asks the same one when it comes back. Grading does not
 * change: the scheduler never knows which question was asked.
 *
 * Pure, so it can be tested without a database or a browser.
 */
import { splitAround, type Lesson } from "@/lib/learn";
import type { ShowFirst } from "@/lib/show-first";

/** A sentence around the word, for asking it as a gap and showing it filled in. */
export interface Gap {
  before: string;
  /** The word exactly as the sentence has it: "annexed" for "annex". */
  word: string;
  after: string;
}

export type Question =
  /** The word faces up; the meaning is the answer. */
  | { kind: "word" }
  /** The meaning faces up; the word is the answer. */
  | { kind: "meaning" }
  /** A sentence with the word taken out; the word is the answer. */
  | { kind: "gap"; gap: Gap };

export type QuestionKind = Question["kind"];

/** Mix's turns, in order. A card with no sentence to gap skips the middle one. */
export const MIX_TURNS: readonly QuestionKind[] = ["word", "gap", "meaning"];

export interface QuestionCard {
  front: string;
  /** Answers so far, all states included. */
  reps: number;
  /** A sentence the word was met in, when the card has one. */
  example?: string | null;
  /** The sentences Learn had the AI write, when it has. */
  lesson?: Pick<Lesson, "examples"> | null;
}

/**
 * Every sentence the word can be gapped in: the lesson's, then the card's own
 * example when it has the word as the card spells it. A sentence that does not
 * contain its word (the AI can slip) is left out rather than shown with no gap.
 */
export function gapsFor(card: QuestionCard): Gap[] {
  const gaps: Gap[] = [];
  const seen = new Set<string>();
  const add = (sentence: string, form: string) => {
    const text = sentence.trim();
    if (text === "" || seen.has(text)) return;
    const parts = splitAround(text, form);
    if (!parts) return;
    seen.add(text);
    gaps.push(parts);
  };
  for (const example of card.lesson?.examples ?? []) add(example.text, example.form);
  if (card.example) add(card.example, card.front);
  return gaps;
}

/** What faces up on `card` before the flip, for a deck set to `showFirst`. */
export function questionFor(showFirst: ShowFirst, card: QuestionCard): Question {
  if (showFirst === "front") return { kind: "word" };
  if (showFirst === "back") return { kind: "meaning" };

  const gaps = gapsFor(card);
  const turns = gaps.length > 0 ? MIX_TURNS : MIX_TURNS.filter((kind) => kind !== "gap");
  const reps = Number.isFinite(card.reps) && card.reps > 0 ? Math.floor(card.reps) : 0;
  const kind = turns[reps % turns.length];
  if (kind !== "gap") return { kind };
  // A different sentence each time round, so it is the word that gets
  // learned and not the one sentence.
  const round = Math.floor(reps / turns.length);
  return { kind, gap: gaps[round % gaps.length] };
}

/** The question for a practice card, which never rotates. */
export function fixedQuestion(side: "front" | "back"): Question {
  return side === "back" ? { kind: "meaning" } : { kind: "word" };
}
