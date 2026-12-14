"use client";

import { useActionState } from "react";

import { updateDeckSettings, type FormState } from "@/app/actions";
import { cardCountLabel, MAX_CARDS_CEILING } from "@/lib/deck-limit";
import type { DeckSettings } from "@/lib/decks";
import type { ShowFirst } from "@/lib/show-first";
import { field, label, primaryButton } from "@/components/ui";

const initialState: FormState = { ok: false, message: "" };

const SHOW_FIRST_CHOICES: { value: ShowFirst; title: string; detail: string }[] = [
  { value: "mix", title: "Mix", detail: "The word, a gap, the meaning, in turn" },
  { value: "front", title: "Word first", detail: "See the word, say its meaning" },
  { value: "back", title: "Meaning first", detail: "See the meaning, name the word" },
];

/** `cardCount` is every card in the deck now, for the card limit's note. */
export function SettingsForm({ deck, cardCount }: { deck: DeckSettings; cardCount: number }) {
  const [state, formAction, isPending] = useActionState(
    updateDeckSettings,
    initialState,
  );
  const overLimit = deck.maxCards !== null && cardCount > deck.maxCards;

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="deckId" value={deck.id} />

      <label className="block">
        <span className={label}>Name</span>
        <input name="name" defaultValue={deck.name} maxLength={120} className={field} />
      </label>

      <label className="block">
        <span className={label}>Description</span>
        <input
          name="description"
          defaultValue={deck.description}
          maxLength={500}
          className={field}
        />
      </label>

      <label className="block">
        <span className={label}>
          Card limit <span className="font-normal">(optional)</span>
        </span>
        <input
          name="maxCards"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_CARDS_CEILING}
          step={1}
          defaultValue={deck.maxCards ?? ""}
          placeholder="No limit"
          aria-describedby="max-cards-note"
          className={`${field} sm:max-w-48`}
        />
        <span id="max-cards-note" className="mt-1.5 block text-xs text-ink-muted">
          The most cards this deck can hold. Leave it empty for no limit. Now:{" "}
          <b className={overLimit ? "text-again" : "text-ink"}>{cardCountLabel(cardCount, deck.maxCards)}</b>.
          {overLimit && " It keeps every card, but takes no new ones until it is under the limit."}
        </span>
      </label>

      <fieldset>
        <legend className={label}>Show first</legend>
        <div className="grid grid-cols-1 gap-1 rounded-2xl bg-surface-high p-1 sm:grid-cols-3">
          {SHOW_FIRST_CHOICES.map((choice) => (
            <label key={choice.value} className="cursor-pointer">
              <input
                type="radio"
                name="showFirst"
                value={choice.value}
                defaultChecked={deck.showFirst === choice.value}
                className="peer sr-only"
              />
              <span className="flex h-full flex-col items-center justify-center rounded-xl px-3 py-2.5 text-center text-ink-muted transition peer-checked:bg-gold peer-checked:text-paper-ink peer-focus-visible:ring-2 peer-focus-visible:ring-gold peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface-high hover:text-ink peer-checked:hover:text-paper-ink">
                <span className="text-sm font-extrabold">{choice.title}</span>
                <span className="text-xs font-semibold opacity-80">{choice.detail}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-ink-muted">
          What faces up before you flip in review. Mix fills the gap from the sentences Learn wrote, and
          writes them for older words in the background. Practice shows the word first on Mix.
        </p>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={label}>
            Learning steps (minutes)
          </span>
          <input
            name="learningStepsMinutes"
            defaultValue={deck.learningStepsMinutes.join(", ")}
            className={field}
          />
        </label>
        <label className="block">
          <span className={label}>
            Relearning steps (minutes)
          </span>
          <input
            name="relearningStepsMinutes"
            defaultValue={deck.relearningStepsMinutes.join(", ")}
            className={field}
          />
        </label>
      </div>

      <p className="text-xs text-ink-muted">
        A new card walks the learning steps before it gets a real interval. A card that
        gets <span className="text-again">Again</span> in review walks the relearning
        steps instead. Leave relearning empty to skip it.
      </p>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={isPending}
          className={`${primaryButton} shrink-0`}
        >
          {isPending ? "Saving..." : "Save settings"}
        </button>
        {state.message !== "" && (
          <p className={`text-sm ${state.ok ? "text-good" : "text-again"}`} role="status">
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
