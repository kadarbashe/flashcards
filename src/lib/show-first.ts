/**
 * Which side of a card faces up before you flip it, set per deck.
 *
 * "mix" takes turns between three questions on the review card: the word, a
 * sentence with the word taken out, and the meaning (see `questionFor` in
 * src/lib/question.ts). "front" is always the word: see it, recall the
 * meaning. "back" is always the meaning: see it, recall the word, which is
 * the harder direction.
 *
 * Practice follows it too, but has no sentences to gap, so "mix" shows the
 * word there.
 */
export const SHOW_FIRST = ["mix", "front", "back"] as const;

export type ShowFirst = (typeof SHOW_FIRST)[number];

export const DEFAULT_SHOW_FIRST: ShowFirst = "mix";

/** Anything that is not a known setting, a missing field on an old deck included, reads as the default. */
export function parseShowFirst(value: unknown): ShowFirst {
  return SHOW_FIRST.find((side) => side === value) ?? DEFAULT_SHOW_FIRST;
}

/** The side practice shows first. Practice does not rotate, so Mix shows the word. */
export function practiceSide(showFirst: ShowFirst): "front" | "back" {
  return showFirst === "back" ? "back" : "front";
}
