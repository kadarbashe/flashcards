"use client";

import { useState, useTransition } from "react";

import { updateScheduler } from "@/app/actions";
import { label, primaryButton } from "@/components/ui";
import { percent } from "@/lib/progress";
import { RETENTION_CHOICES, type SchedulerName } from "@/lib/srs/types";

const SCHEDULER_CHOICES: { value: SchedulerName; title: string; detail: string }[] = [
  { value: "sm2", title: "SM-2", detail: "Intervals grow by each card's ease" },
  { value: "fsrs", title: "FSRS", detail: "Dates from a model of your memory" },
];

const RETENTION_DETAIL: Record<number, string> = {
  0.85: "Fewer reviews",
  0.9: "The usual aim",
  0.95: "More reviews",
};

const choice =
  "flex h-full flex-col items-center justify-center rounded-xl px-3 py-2.5 text-center text-ink-muted transition peer-checked:bg-gold peer-checked:text-paper-ink peer-focus-visible:ring-2 peer-focus-visible:ring-gold peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface-high hover:text-ink peer-checked:hover:text-paper-ink";

interface Settings {
  scheduler: SchedulerName;
  retention: number;
}

function savedMessage(before: Settings, after: Settings): string {
  if (after.scheduler !== before.scheduler) {
    return `Saved. ${after.scheduler === "fsrs" ? "FSRS" : "SM-2"} takes over each card at its next answer.`;
  }
  return `Saved. FSRS aims for ${percent(after.retention)} from each card's next answer.`;
}

/** Which scheduler sets review dates, and the rate FSRS aims for. Off until switched. */
export function SchedulerSwitch(initial: Settings) {
  const [saved, setSaved] = useState<Settings>(initial);
  const [draft, setDraft] = useState<Settings>(initial);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const changed = draft.scheduler !== saved.scheduler || draft.retention !== saved.retention;

  function save(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      try {
        const next = await updateScheduler(draft.scheduler, draft.retention);
        setStatus({ ok: true, text: savedMessage(saved, next) });
        setSaved(next);
        setDraft(next);
      } catch {
        setStatus({ ok: false, text: "That didn't save. Try again." });
      }
    });
  }

  return (
    <form onSubmit={save} className="space-y-4 border-t border-border-subtle pt-4">
      <fieldset>
        <legend className={label}>Sets your review dates</legend>
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-surface-high p-1">
          {SCHEDULER_CHOICES.map((option) => (
            <label key={option.value} className="cursor-pointer">
              <input
                type="radio"
                name="scheduler"
                value={option.value}
                checked={draft.scheduler === option.value}
                onChange={() => setDraft({ ...draft, scheduler: option.value })}
                className="peer sr-only"
              />
              <span className={choice}>
                <span className="text-sm font-extrabold">{option.title}</span>
                <span className="text-xs font-semibold opacity-80">{option.detail}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className={label}>FSRS aims for you to remember</legend>
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-high p-1">
          {RETENTION_CHOICES.map((rate) => (
            <label key={rate} className="cursor-pointer">
              <input
                type="radio"
                name="retention"
                value={rate}
                checked={draft.retention === rate}
                onChange={() => setDraft({ ...draft, retention: rate })}
                className="peer sr-only"
              />
              <span className={choice}>
                <span className="text-sm font-extrabold">{percent(rate)}</span>
                <span className="text-xs font-semibold opacity-80">{RETENTION_DETAIL[rate]}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-ink-muted">
          A higher rate keeps more of what you learn and costs more reviews. FSRS aims for it even while SM-2 sets
          the dates, so the comparison above shifts with it as cards come back.
        </p>
      </fieldset>

      <p className="text-xs text-ink-muted">
        Switching moves no due dates. Each card changes over at its next answer, and switching back works the same
        way.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!changed || pending} className={primaryButton}>
          {pending ? "Saving..." : "Save"}
        </button>
        {status && (
          <p className={`text-sm ${status.ok ? "text-good" : "text-again"}`} role="status">
            {status.text}
          </p>
        )}
      </div>
    </form>
  );
}
