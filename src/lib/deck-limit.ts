/**
 * A deck's optional cap on how many cards it holds, set in its settings.
 *
 * No limit is the default, and a deck saved before the setting existed has
 * none. A limit lowered below the cards a deck already has keeps them all: the
 * deck just takes no new ones until it is back under.
 */

/** The highest limit the settings accept. Far past any real deck; it only stops a stray keypress. */
export const MAX_CARDS_CEILING = 100_000;

export type MaxCardsInput = { ok: true; value: number | null } | { ok: false; message: string };

/** The settings field: empty clears the limit, a whole number from 1 sets it, anything else is refused. */
export function parseMaxCards(raw: string): MaxCardsInput {
  const text = raw.trim();
  if (text === "") return { ok: true, value: null };

  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < 1) {
    return { ok: false, message: "The card limit must be a whole number of 1 or more. Leave it empty for no limit." };
  }
  if (value > MAX_CARDS_CEILING) {
    return { ok: false, message: `The card limit can be at most ${MAX_CARDS_CEILING.toLocaleString("en-US")}.` };
  }
  return { ok: true, value };
}

/** The stored field as a limit. A missing field, on a deck saved before it existed, reads as no limit. */
export function readMaxCards(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

/** How many more cards fit. Infinity with no limit, 0 when the deck is full or over. */
export function roomLeft(cardCount: number, maxCards: number | null): number {
  return maxCards === null ? Infinity : Math.max(0, maxCards - cardCount);
}

/** "12 cards" with no limit, "120 / 100 cards" with one. */
export function cardCountLabel(cardCount: number, maxCards: number | null): string {
  if (maxCards === null) return `${cardCount} ${cardCount === 1 ? "card" : "cards"}`;
  // "1 / 1 card" and "0 / 1 card", but "2 / 1 cards".
  return `${cardCount} / ${maxCards} ${Math.max(cardCount, maxCards) === 1 ? "card" : "cards"}`;
}

/** What a full deck tells whoever tried to add to it. */
export function deckFullMessage(deckName: string, maxCards: number): string {
  return `${deckName} has reached its limit of ${maxCards} ${maxCards === 1 ? "card" : "cards"}.`;
}
