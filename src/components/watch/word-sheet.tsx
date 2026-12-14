"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { addWordToDeck, defineWord, removeWordFromDeck } from "@/app/watch/actions";
import { ConfirmDelete } from "@/components/confirm-delete";
import { play } from "@/components/game/sound";
import { CheckIcon, CloseIcon, MinusIcon, PlusIcon } from "@/components/icons";
import { Sheet } from "@/components/sheet";
import { SpeakerButton } from "@/components/speaker";
import { field, iconButton, label, primaryButton } from "@/components/ui";
import type { DictionaryEntry, LookupOutcome } from "@/lib/dictionary";
import { findSavedCards, type SavedCard } from "@/lib/transcript";

export interface DeckOption {
  id: string;
  name: string;
  /** At its card limit, so adding to it would be turned away. */
  full?: boolean;
}

export interface WordPick {
  /** Changes with every click, so the same word clicked twice still starts fresh. */
  id: number;
  /** What was clicked or selected: a word, or a short phrase. */
  word: string;
  /** The transcript line it came from, which becomes the card's example. */
  sentence: string;
}

const DECK_KEY = "watch-deck";

/** Red, for taking a card away. Not gold: it should not look like the thing to do. */
const removeButton =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-again/40 bg-again/10 px-5 text-base font-bold text-again transition hover:bg-again/20 active:scale-[0.97] disabled:opacity-50";

function rememberedDeck(decks: DeckOption[]): string {
  try {
    const saved = window.localStorage.getItem(DECK_KEY);
    if (saved && decks.some((deck) => deck.id === saved)) return saved;
  } catch {
    // Storage can be off; the first deck will do.
  }
  return decks[0]?.id ?? "";
}

function rememberDeck(id: string): void {
  try {
    window.localStorage.setItem(DECK_KEY, id);
  } catch {
    // Not worth bothering anyone about.
  }
}

/** Answers already asked for, by word and line. A word tapped again opens at once and costs nothing. */
const answers = new Map<string, Promise<LookupOutcome>>();
const MAX_ANSWERS = 50;

/**
 * One request per word and line, however often it is asked for. React runs
 * the sheet's effect twice in development, which would otherwise pay twice.
 * A failure is forgotten so the next tap tries again.
 */
function lookUp(word: string, sentence: string): Promise<LookupOutcome> {
  const key = `${word}\n${sentence}`;
  const known = answers.get(key);
  if (known) return known;

  const asked = defineWord(word, sentence);
  answers.set(key, asked);
  if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value as string);
  const forget = () => answers.delete(key);
  asked.then((outcome) => !outcome.ok && outcome.reason === "failed" && forget(), forget);
  return asked;
}

/** A definition as the back of a card: "(verb) to move fast on foot", the label style the app already reads. */
function cardBack(partOfSpeech: string, definition: string): string {
  return partOfSpeech && partOfSpeech !== "word" ? `(${partOfSpeech}) ${definition}` : definition;
}

/**
 * The sheet that opens on a word: what it means, and a way to keep it, or to
 * take it back out when a deck already has it.
 *
 * Every field is editable before saving -- the dictionary's first definition
 * is a starting point, not always the meaning the video used.
 */
export function WordSheet({
  pick,
  decks,
  saved,
  aiVoice,
  onClose,
  onAdded,
  onRemoved,
}: {
  pick: WordPick | null;
  decks: DeckOption[];
  /** Every card in every deck, to tell whether the word is saved already. */
  saved: SavedCard[];
  /** Read words aloud with the AI voice, falling back to the device's. */
  aiVoice: boolean;
  onClose: () => void;
  onAdded: (card: SavedCard) => void;
  onRemoved: (cardId: string) => void;
}) {
  return (
    <Sheet open={pick !== null} onClose={onClose} label={pick ? `Meaning of ${pick.word}` : "Word"}>
      {pick && (
        <SheetBody
          key={pick.id}
          pick={pick}
          decks={decks}
          saved={saved}
          aiVoice={aiVoice}
          onClose={onClose}
          onAdded={onAdded}
          onRemoved={onRemoved}
        />
      )}
    </Sheet>
  );
}

function SheetBody({
  pick,
  decks,
  saved,
  aiVoice,
  onClose,
  onAdded,
  onRemoved,
}: {
  pick: WordPick;
  decks: DeckOption[];
  saved: SavedCard[];
  aiVoice: boolean;
  onClose: () => void;
  onAdded: (card: SavedCard) => void;
  onRemoved: (cardId: string) => void;
}) {
  const [lookup, setLookup] = useState<LookupOutcome | null>(null);
  const [front, setFront] = useState(pick.word);
  const [back, setBack] = useState("");
  const [example, setExample] = useState(pick.sentence);
  const [lastDeck] = useState(() => rememberedDeck(decks));
  const [chosenDeck, setChosenDeck] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** The saved card the remove dialog is asking about. */
  const [removing, setRemoving] = useState<SavedCard | null>(null);

  useEffect(() => {
    let cancelled = false;
    lookUp(pick.word, pick.sentence)
      .then((outcome) => {
        if (cancelled) return;
        setLookup(outcome);
        if (outcome.ok) {
          setFront(outcome.entry.word);
          const first = outcome.entry.meanings[0];
          setBack(cardBack(first.partOfSpeech, first.definitions[0].definition));
        }
      })
      .catch(() => {
        if (!cancelled) setLookup({ ok: false, reason: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [pick.word, pick.sentence]);

  const entry: DictionaryEntry | null = lookup?.ok ? lookup.entry : null;

  // Cards for the tapped word, and for its dictionary form once the lookup
  // says what that is: a tapped "running" finds a card saved as "run".
  const matches = useMemo(
    () =>
      findSavedCards(saved, entry ? [pick.word, entry.word] : [pick.word]).filter((card) =>
        decks.some((deck) => deck.id === card.deckId),
      ),
    [saved, decks, pick.word, entry],
  );
  // A deck that has the word already comes up first, so the sheet says so at once.
  const deckId = chosenDeck ?? matches[0]?.deckId ?? lastDeck;
  const savedHere = matches.find((card) => card.deckId === deckId) ?? null;
  const deckName = (id: string) => decks.find((deck) => deck.id === id)?.name ?? "another deck";
  const otherDecks = [...new Set(matches.filter((card) => card.deckId !== deckId).map((card) => card.deckId))];

  function finish(text: string) {
    setDone(text);
    window.setTimeout(onClose, 900);
  }

  async function save() {
    if (busy || !deckId) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await addWordToDeck({ deckId, front, back, example });
      if (outcome.ok) {
        play("good");
        rememberDeck(deckId);
        onAdded(outcome.card);
        finish(outcome.message);
      } else {
        setError(outcome.message);
      }
    } catch {
      setError("That could not be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  /** Runs once the remove dialog's hold is done. A failure stays in the dialog to try again. */
  async function remove(card: SavedCard) {
    setError(null);
    const outcome = await removeWordFromDeck(card.id);
    onRemoved(card.id);
    finish(outcome.message);
  }

  return (
    <div className="space-y-5 p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] sm:p-6">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold tracking-wide text-gold uppercase">From the video</p>
          <h2 className="text-3xl font-extrabold tracking-tight break-words">{entry?.word ?? pick.word}</h2>
          {entry?.phonetic && <p className="text-ink-muted">{entry.phonetic}</p>}
        </div>
        {entry && (
          <SpeakerButton
            text={entry.word}
            aiVoice={aiVoice}
            recording={entry.audio}
            className={`${iconButton} aria-busy:text-gold`}
          />
        )}
        <button type="button" className={iconButton} aria-label="Close" onClick={onClose}>
          <CloseIcon className="h-5 w-5" />
        </button>
      </div>

      <Meanings lookup={lookup} word={pick.word} selected={back} onSelect={setBack} />

      {done ? (
        <p role="status" className="flex items-center gap-2 rounded-2xl bg-surface-high p-4 font-bold text-good">
          <CheckIcon className="h-5 w-5" />
          {done}
        </p>
      ) : decks.length === 0 ? (
        <p className="rounded-2xl bg-surface-high p-4 text-sm">
          Make a deck first, then come back to add words to it.{" "}
          <Link href="/" className="font-bold text-gold hover:underline">
            Go to your decks
          </Link>
        </p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!savedHere) void save();
          }}
        >
          <div className={`grid grid-cols-1 gap-3 ${savedHere ? "" : "sm:grid-cols-[1fr_1.2fr]"}`}>
            {!savedHere && (
              <div>
                <label className={label} htmlFor="word-front">
                  Word
                </label>
                <input
                  id="word-front"
                  className={field}
                  value={front}
                  onChange={(event) => setFront(event.target.value)}
                  autoComplete="off"
                />
              </div>
            )}
            <div>
              <label className={label} htmlFor="word-deck">
                Deck
              </label>
              <select
                id="word-deck"
                className={field}
                value={deckId}
                onChange={(event) => {
                  setChosenDeck(event.target.value);
                  setError(null);
                }}
              >
                {decks.map((deck) => (
                  <option key={deck.id} value={deck.id}>
                    {deck.full ? `${deck.name} (full)` : deck.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {savedHere ? (
            <div className="rounded-2xl border border-gold/40 bg-[#2b2614] p-4">
              <p className="flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-gold uppercase">
                <CheckIcon className="h-4 w-4" />
                Already in {deckName(savedHere.deckId)}
              </p>
              <p className="mt-2 font-bold break-words">{savedHere.front}</p>
              <p className="text-sm break-words text-ink-muted">{savedHere.back}</p>
            </div>
          ) : (
            <>
              <div>
                <label className={label} htmlFor="word-back">
                  Meaning
                </label>
                <textarea
                  id="word-back"
                  className={`${field} min-h-20`}
                  value={back}
                  onChange={(event) => setBack(event.target.value)}
                  placeholder="Write what it means"
                  rows={2}
                />
              </div>
              <div>
                <label className={label} htmlFor="word-example">
                  Example
                </label>
                <textarea
                  id="word-example"
                  className={`${field} min-h-24 text-sm italic`}
                  value={example}
                  onChange={(event) => setExample(event.target.value)}
                  rows={3}
                />
              </div>
            </>
          )}

          {otherDecks.length > 0 && (
            <p className="text-sm text-ink-muted">
              {savedHere ? "Also in" : "Already in"} {otherDecks.map(deckName).join(", ")}.
            </p>
          )}

          {error && (
            <p role="alert" className="text-sm font-bold text-again">
              {error}
            </p>
          )}

          {savedHere ? (
            <button
              type="button"
              className={removeButton}
              disabled={busy}
              aria-haspopup="dialog"
              onClick={() => {
                play("tap");
                setRemoving(savedHere);
              }}
            >
              <MinusIcon className="h-5 w-5" />
              Remove from deck
            </button>
          ) : (
            <button
              type="submit"
              className={`${primaryButton} w-full`}
              disabled={busy || front.trim() === "" || back.trim() === ""}
            >
              <PlusIcon className="h-5 w-5" />
              {busy ? "Adding…" : "Add to deck"}
            </button>
          )}
        </form>
      )}

      <ConfirmDelete
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remove this word?"
        name={removing?.front ?? ""}
        detail={`It comes out of ${removing ? deckName(removing.deckId) : "the deck"}, and its review history goes with it. This cannot be undone.`}
        holdLabel="Hold to remove"
        busyLabel="Removing…"
        onConfirm={async () => {
          if (removing) await remove(removing);
        }}
      />
    </div>
  );
}

/** The dictionary's answer. Tapping a definition puts it in the Meaning box. */
function Meanings({
  lookup,
  word,
  selected,
  onSelect,
}: {
  lookup: LookupOutcome | null;
  word: string;
  selected: string;
  onSelect: (back: string) => void;
}) {
  if (!lookup) {
    return (
      <div className="space-y-2" aria-label="Looking it up">
        <div className="h-4 w-24 animate-pulse rounded-full bg-surface-high" />
        <div className="h-14 animate-pulse rounded-2xl bg-surface-high" />
        <div className="h-14 animate-pulse rounded-2xl bg-surface-high" />
      </div>
    );
  }
  if (!lookup.ok) {
    return (
      <p className="rounded-2xl bg-surface-high p-4 text-sm text-ink-muted">
        {lookup.reason === "not-found"
          ? `The dictionary has nothing for “${word}”. Write the meaning yourself below.`
          : "The dictionary could not be reached. Write the meaning yourself, or try again in a moment."}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {lookup.entry.meanings.map((meaning, index) => (
        <section key={`${index}-${meaning.partOfSpeech}`} className="space-y-2">
          <h3 className="text-xs font-extrabold tracking-wide text-ink-muted uppercase">
            {meaning.partOfSpeech}
            {lookup.entry.inContext && " · in this sentence"}
          </h3>
          <ul className="space-y-2">
            {meaning.definitions.map((definition) => {
              const back = cardBack(meaning.partOfSpeech, definition.definition);
              const active = back === selected;
              return (
                <li key={definition.definition}>
                  <button
                    type="button"
                    onClick={() => onSelect(back)}
                    aria-pressed={active}
                    className={`w-full rounded-2xl border px-4 py-3 text-left transition ${
                      active
                        ? "border-gold bg-[#2b2614]"
                        : "border-border-subtle bg-surface-high hover:border-ink-muted/40"
                    }`}
                  >
                    <span className="block leading-snug">{definition.definition}</span>
                    {definition.example && (
                      <span className="mt-1 block text-sm text-ink-muted italic">“{definition.example}”</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
