/**
 * Which side of a card faces up before you flip it, set per deck.
 *
 * "front" is the usual way round: see the word, recall the meaning. "back"
 * turns it over: see the meaning, recall the word, which is the harder
 * direction. Only the review and practice cards follow it.
 */
export const SHOW_FIRST = ["front", "back"] as const;

export type ShowFirst = (typeof SHOW_FIRST)[number];

export const DEFAULT_SHOW_FIRST: ShowFirst = "front";

/** Anything that is not a known side, a missing field on an old deck included, reads as the default. */
export function parseShowFirst(value: unknown): ShowFirst {
  return SHOW_FIRST.find((side) => side === value) ?? DEFAULT_SHOW_FIRST;
}
