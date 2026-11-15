"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import {
  answerLearnTask,
  checkLearnWriting,
  learnMoreWords,
  prepareLearnSession,
  replaceLearnExample,
  skipLearnWord,
  updateNewWordsPerDay,
} from "@/app/actions";
import { buzz, Confetti, Floats, type FloatText } from "@/components/game/effects";
import { getSoundSetting, play } from "@/components/game/sound";
import { ArrowIcon, CheckIcon, LearnIcon, MinusIcon, PlusIcon, StarIcon, VideoIcon } from "@/components/icons";
import { cardSpeaker, sayWord, SpeakerButton } from "@/components/speaker";
import { field, iconButton, panel, primaryButton, secondaryButton } from "@/components/ui";
import { splitLabel } from "@/lib/blitz";
import {
  checkTyped,
  fillQuestion,
  LEARN_TASKS,
  LEARN_XP,
  MAX_NEW_WORDS,
  MAX_SENTENCE,
  MIN_NEW_WORDS,
  MORE_WORDS,
  nextTask,
  normalizeAnswer,
  pickNext,
  revealsAnswer,
  sentenceProblem,
  splitAround,
  spotQuestion,
  typePrompt,
  type LearnTask,
  type SentenceCheck,
  type TypedResult,
} from "@/lib/learn";
import type { LearnScreen, LearnWord } from "@/lib/learn-db";

type Phase = "start" | "preparing" | "blocked" | "session" | "done";

/** What became of an answer sent to the server: kept, turned down, or never arrived. */
type SaveResult = "saved" | "refused" | "offline";

interface Shown {
  cardId: string;
  task: LearnTask;
  /** Misses on the task before this try. */
  attempt: number;
  /** Counts the tasks shown, so each one mounts fresh. */
  turn: number;
}

const TASK_NAMES: Record<LearnTask, string> = {
  meet: "Meet it",
  fill: "Fill the gap",
  spot: "Spot it",
  type: "Type it",
  write: "Use it",
};

/** How long a right answer stays on screen before the next task comes up on its own. */
const RIGHT_PAUSE_MS = 900;

/**
 * Learn: today's new words, each taken through five tasks before it goes into
 * review. Every word does a task before any word does the next one, and the
 * app grades every answer. Each answer is saved as it is given, so leaving
 * and coming back picks up where you were.
 */
export function LearnSession({
  initial,
  aiReady,
  aiVoice,
}: {
  initial: LearnScreen;
  aiReady: boolean;
  aiVoice: boolean;
}) {
  const [screen, setScreen] = useState(initial);
  const screenRef = useRef(initial);
  const [phase, setPhase] = useState<Phase>(() => (initial.words.some((word) => !word.finished) ? "start" : "done"));
  /**
   * The task on screen, fixed when it goes up. The answer is saved before
   * Continue, and the saved word must not swap the task under the feedback.
   */
  const [shown, setShown] = useState<Shown | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confetti, setConfetti] = useState(0);
  const [floats, setFloats] = useState<FloatText[]>([]);

  /** When each word was last on screen, by turn. */
  const seen = useRef(new Map<string, number>());
  const turns = useRef(0);
  /** The save of the last answer, and the answer itself to send again if it failed. */
  const saving = useRef<Promise<SaveResult> | null>(null);
  const lastAnswer = useRef<{ cardId: string; task: LearnTask; passed: boolean } | null>(null);
  /** Set while moving on, so a tap and the timer after a right answer cannot both move on. */
  const advancing = useRef(false);

  function update(next: LearnScreen) {
    screenRef.current = next;
    setScreen(next);
  }

  function patchWord(cardId: string, change: Partial<LearnWord>, xp = 0) {
    const now = screenRef.current;
    update({
      ...now,
      xpToday: now.xpToday + xp,
      words: now.words.map((word) => (word.cardId === cardId ? { ...word, ...change } : word)),
    });
  }

  const open = screen.words.filter((word) => !word.finished);
  const current = shown ? (screen.words.find((word) => word.cardId === shown.cardId) ?? null) : null;
  const task = shown?.task ?? null;

  /** Put the next task on screen, or finish when there is none. */
  function showNext(words: readonly LearnWord[]) {
    const id = pickNext(
      words.map((word) => ({ id: word.cardId, passed: word.passed, lastSeen: seen.current.get(word.cardId) ?? null })),
    );
    const word = id ? words.find((item) => item.cardId === id) : undefined;
    const next = word ? nextTask(word.passed) : null;
    if (!word || !next) {
      setShown(null);
      setPhase("done");
      if (words.some((item) => item.finished)) play("goal");
      return;
    }
    turns.current += 1;
    seen.current.set(word.cardId, turns.current);
    setShown({ cardId: word.cardId, task: next, attempt: word.misses[next] ?? 0, turn: turns.current });
    setPhase("session");
    // A long Meet card leaves the page scrolled down; the next task starts at the top.
    window.scrollTo({ top: 0 });
    if (next === "meet" && getSoundSetting() !== "off") sayWord(word.front, aiVoice);
  }

  /** Have the sentences written for any word still without them, then go on with the session. */
  async function begin() {
    setError(null);
    setPhase("preparing");
    try {
      const outcome = await prepareLearnSession();
      if (!outcome.ok) {
        setError(outcome.message);
        setPhase("start");
        return;
      }
      update(outcome.screen);
      setFailed(outcome.failed);
      if (outcome.failed.length > 0) {
        setPhase("blocked");
        return;
      }
      showNext(outcome.screen.words);
    } catch {
      setError("The sentences could not be written. Check your connection and try again.");
      setPhase("start");
    }
  }

  function save(cardId: string, task: LearnTask, passed: boolean) {
    lastAnswer.current = { cardId, task, passed };
    saving.current = answerLearnTask(cardId, task, passed)
      .then((outcome): SaveResult => {
        if (!outcome.ok) return "refused";
        patchWord(cardId, { passed: outcome.passed, misses: outcome.misses, finished: outcome.finished }, outcome.xp);
        if (outcome.finished && outcome.xp > 0) celebrate(outcome.xp);
        return "saved";
      })
      .catch((): SaveResult => {
        setError("Your answer could not be saved. Check your connection, then press Continue again.");
        return "offline";
      });
  }

  /** An answer to the task on screen. It is saved straight away. */
  function answer(passed: boolean) {
    if (!current || !task) return;
    if (task !== "meet") {
      play(passed ? "right" : "wrong");
      buzz(passed ? 10 : 40);
    }
    save(current.cardId, task, passed);
  }

  /** On to the next task, once the last answer is saved. */
  async function proceed() {
    if (advancing.current) return;
    advancing.current = true;
    setBusy(true);
    try {
      let result: SaveResult = saving.current ? await saving.current : "saved";
      if (result === "offline" && lastAnswer.current) {
        const { cardId, task: again, passed } = lastAnswer.current;
        save(cardId, again, passed);
        result = saving.current ? await saving.current : "offline";
      }
      if (result === "offline") return;
      saving.current = null;
      lastAnswer.current = null;
      setError(null);
      // The server knows better than this page, e.g. after the word was learned in another tab: start from its words.
      if (result === "refused") await begin();
      else showNext(screenRef.current.words);
    } finally {
      advancing.current = false;
      setBusy(false);
    }
  }

  function celebrate(xp: number) {
    play("level");
    buzz(30);
    setConfetti((count) => count + 1);
    const id = Date.now();
    setFloats((items) => [...items, { id, text: `+${xp} XP`, color: "#ffd24a", top: 120, size: 34 }]);
    setTimeout(() => setFloats((items) => items.filter((item) => item.id !== id)), 1050);
  }

  async function skip(cardId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await skipLearnWord(cardId);
      if (!outcome.ok) {
        setError(outcome.message);
        return;
      }
      seen.current.delete(cardId);
      update(outcome.screen);
      setFailed((list) => list.filter((id) => id !== cardId));
      const left = outcome.screen.words.some((word) => !word.finished);
      if (phase === "session" || phase === "blocked") await begin();
      else if (!left) setPhase("done");
    } catch {
      setError("That could not be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function more() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await learnMoreWords();
      update(next);
      if (next.words.some((word) => !word.finished)) await begin();
    } catch {
      setError("More words could not be picked. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function changeLimit(delta: number) {
    const value = Math.min(MAX_NEW_WORDS, Math.max(MIN_NEW_WORDS, screen.limit + delta));
    if (value === screen.limit || busy) return;
    play("tap");
    update({ ...screenRef.current, limit: value });
    try {
      const next = await updateNewWordsPerDay(value);
      update(next);
      if (phase === "done" && next.words.some((word) => !word.finished)) setPhase("start");
    } catch {
      setError("The number of new words could not be saved. Try again.");
    }
  }

  async function replace(cardId: string, index: number): Promise<string | null> {
    try {
      const outcome = await replaceLearnExample(cardId, index);
      if (!outcome.ok) return outcome.message;
      patchWord(cardId, { lesson: outcome.lesson });
      return null;
    } catch {
      return "A new sentence could not be written. Try again.";
    }
  }

  const learnedCount = screen.words.filter((word) => word.finished).length;
  const subtitle =
    phase === "session" && task
      ? `${learnedCount} of ${screen.words.length} learned · ${TASK_NAMES[task]}`
      : phase === "done"
        ? learnedCount > 0
          ? `${learnedCount} ${learnedCount === 1 ? "word" : "words"} learned today`
          : "No new words today"
        : `${open.length} new ${open.length === 1 ? "word" : "words"} today`;

  return (
    <div className="relative mx-auto max-w-lg space-y-5 pb-10">
      <Confetti fire={confetti} />
      <Floats items={floats} />

      <div className="flex items-center gap-2.5">
        <Link href="/" className={iconButton} aria-label="Back to home">
          <ArrowIcon direction="left" className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl leading-tight font-extrabold tracking-tight">Learn</h1>
          <p className="truncate text-sm text-ink-muted">{subtitle}</p>
        </div>
        {screen.xpToday > 0 && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-surface-raised px-3 py-1.5 text-sm font-extrabold text-gold tabular-nums">
            <StarIcon className="h-4 w-4" />+{screen.xpToday}
          </span>
        )}
      </div>

      {phase === "session" && <Progress words={screen.words} />}

      {phase === "start" && (
        <StartPanel
          words={open}
          limit={screen.limit}
          aiReady={aiReady}
          busy={busy}
          onStart={() => void begin()}
          onSkip={(cardId) => void skip(cardId)}
          onLimit={(delta) => void changeLimit(delta)}
        />
      )}

      {phase === "preparing" && <Preparing count={open.filter((word) => word.lesson === null).length} />}

      {phase === "blocked" && (
        <Blocked
          words={screen.words.filter((word) => failed.includes(word.cardId))}
          busy={busy}
          onRetry={() => void begin()}
          onSkip={(cardId) => void skip(cardId)}
        />
      )}

      {phase === "session" && current && shown && (
        <TaskView
          key={shown.turn}
          word={current}
          task={shown.task}
          attempt={shown.attempt}
          aiVoice={aiVoice}
          busy={busy}
          onAnswer={answer}
          onContinue={() => void proceed()}
          onGotIt={() => {
            answer(true);
            void proceed();
          }}
          onSkip={() => void skip(current.cardId)}
          onReplace={(index) => replace(current.cardId, index)}
        />
      )}

      {phase === "done" && (
        <DonePanel
          words={screen.words}
          waiting={screen.waiting}
          xpToday={screen.xpToday}
          limit={screen.limit}
          busy={busy}
          onMore={() => void more()}
          onLimit={(delta) => void changeLimit(delta)}
        />
      )}

      {error && (
        <p role="alert" className="text-center text-sm font-bold text-again">
          {error}
        </p>
      )}
    </div>
  );
}

// --- Around the session ------------------------------------------------------

/** One segment per word, filling as its tasks are passed. */
function Progress({ words }: { words: readonly LearnWord[] }) {
  return (
    <div className="flex gap-1.5" aria-hidden="true">
      {words.map((word) => (
        <div key={word.cardId} className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-high">
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${word.finished ? "bg-good" : "bg-gold"}`}
            style={{ width: `${(word.passed.length / LEARN_TASKS.length) * 100}%` }}
          />
        </div>
      ))}
    </div>
  );
}

function LimitStepper({
  limit,
  disabled,
  onChange,
}: {
  limit: number;
  disabled: boolean;
  onChange: (delta: number) => void;
}) {
  const button =
    "inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface-high text-ink transition hover:bg-border-subtle active:scale-95 disabled:opacity-35";
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-bold text-ink-muted">New words a day</span>
      <div className="flex items-center gap-2" role="group" aria-label="New words a day">
        <button
          type="button"
          className={button}
          onClick={() => onChange(-1)}
          disabled={disabled || limit <= MIN_NEW_WORDS}
          aria-label="Fewer new words a day"
        >
          <MinusIcon />
        </button>
        <span className="min-w-6 text-center font-extrabold tabular-nums">{limit}</span>
        <button
          type="button"
          className={button}
          onClick={() => onChange(1)}
          disabled={disabled || limit >= MAX_NEW_WORDS}
          aria-label="More new words a day"
        >
          <PlusIcon />
        </button>
      </div>
    </div>
  );
}

function StartPanel({
  words,
  limit,
  aiReady,
  busy,
  onStart,
  onSkip,
  onLimit,
}: {
  words: readonly LearnWord[];
  limit: number;
  aiReady: boolean;
  busy: boolean;
  onStart: () => void;
  onSkip: (cardId: string) => void;
  onLimit: (delta: number) => void;
}) {
  return (
    <>
      {!aiReady && (
        <div className={`${panel} space-y-2 text-sm`}>
          <p className="font-bold">Learn needs an AI key</p>
          <p className="text-ink-muted">
            It writes the sentences you learn from and checks yours. Set{" "}
            <code className="text-ink">GEMINI_API_KEY</code> in <code className="text-ink">.env.local</code> (and
            on Vercel), with a free key from aistudio.google.com/apikey, then restart.
          </p>
        </div>
      )}

      <section className={`${panel} anim-rise space-y-4`}>
        <h2 className="text-lg font-extrabold">Today&apos;s words</h2>
        <ul className="space-y-1.5">
          {words.map((word) => (
            <li key={word.cardId} className="flex items-center gap-3 rounded-2xl bg-surface-high px-4 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{word.front}</span>
                {word.deckName && <span className="block truncate text-xs text-ink-muted">{word.deckName}</span>}
              </span>
              <button
                type="button"
                onClick={() => onSkip(word.cardId)}
                disabled={busy}
                className="shrink-0 rounded-full px-3 py-1.5 text-xs font-bold text-ink-muted transition hover:bg-border-subtle hover:text-ink disabled:opacity-50"
              >
                I know it
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onStart}
          disabled={!aiReady || busy}
          className={`${primaryButton} min-h-14 w-full text-lg`}
        >
          <LearnIcon className="h-5 w-5" />
          {words.some((word) => word.passed.length > 0)
            ? "Carry on"
            : `Learn ${words.length} ${words.length === 1 ? "word" : "words"}`}
        </button>
        <LimitStepper limit={limit} disabled={busy} onChange={onLimit} />
      </section>

      <HowItWorks />
    </>
  );
}

function HowItWorks() {
  const steps: Array<[string, string]> = [
    ["Meet it", "the meaning, four sentences, and the words it goes with"],
    ["Fill the gap", "pick it out of four of your words"],
    ["Spot it", "which of two sentences uses it right"],
    ["Type it", "from its meaning or a sentence, spelled right"],
    ["Use it", "a sentence of your own, checked by the AI"],
  ];
  return (
    <section className={`${panel} space-y-3 text-sm`}>
      <h2 className="text-base font-extrabold">How Learn works</h2>
      <ol className="space-y-1.5">
        {steps.map(([name, detail], index) => (
          <li key={name} className="flex gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-high text-xs font-extrabold text-gold">
              {index + 1}
            </span>
            <span>
              <b>{name}:</b> <span className="text-ink-muted">{detail}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="text-ink-muted">
        Every word does a step before any word does the next, so the others come in between. A miss comes back
        later. A word that passes all five goes to review tomorrow and earns {LEARN_XP} XP. Learn does not count
        towards your daily goal: that stays about reviews.
      </p>
    </section>
  );
}

function Preparing({ count }: { count: number }) {
  return (
    <div className={`${panel} flex flex-col items-center gap-3 py-10 text-center`} role="status">
      <LearnIcon className="h-10 w-10 animate-pulse text-good" />
      <p className="font-bold">
        {count > 0 ? `Writing sentences for ${count} ${count === 1 ? "word" : "words"}…` : "Getting your words ready…"}
      </p>
    </div>
  );
}

function Blocked({
  words,
  busy,
  onRetry,
  onSkip,
}: {
  words: readonly LearnWord[];
  busy: boolean;
  onRetry: () => void;
  onSkip: (cardId: string) => void;
}) {
  return (
    <section className={`${panel} space-y-4`}>
      <div>
        <h2 className="text-lg font-extrabold">The sentences could not be written</h2>
        <p className="mt-1 text-sm text-ink-muted">
          The AI did not answer for {words.length === 1 ? "this word" : "these words"}. Try again in a moment, or
          send a word you already know straight to review.
        </p>
      </div>
      <ul className="space-y-1.5">
        {words.map((word) => (
          <li key={word.cardId} className="flex items-center gap-3 rounded-2xl bg-surface-high px-4 py-2.5">
            <span className="min-w-0 flex-1 truncate font-bold">{word.front}</span>
            <button
              type="button"
              onClick={() => onSkip(word.cardId)}
              disabled={busy}
              className="shrink-0 rounded-full px-3 py-1.5 text-xs font-bold text-ink-muted transition hover:bg-border-subtle hover:text-ink disabled:opacity-50"
            >
              I already know this
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onRetry} disabled={busy} className={`${primaryButton} w-full`}>
        Try again
      </button>
    </section>
  );
}

function DonePanel({
  words,
  waiting,
  xpToday,
  limit,
  busy,
  onMore,
  onLimit,
}: {
  words: readonly LearnWord[];
  waiting: number;
  xpToday: number;
  limit: number;
  busy: boolean;
  onMore: () => void;
  onLimit: (delta: number) => void;
}) {
  const learned = words.filter((word) => word.finished);

  if (learned.length === 0) {
    return (
      <section className={`${panel} space-y-4 text-center`}>
        <LearnIcon className="mx-auto h-10 w-10 text-good" />
        <div>
          <h2 className="text-lg font-extrabold">No new words waiting</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Save words from a video in Watch &amp; learn, or add them to a deck. They wait here until you learn them.
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <Link href="/watch" className={primaryButton}>
            <VideoIcon className="h-5 w-5" />
            Watch &amp; learn
          </Link>
          <Link href="/" className={secondaryButton}>
            Back home
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className={`${panel} anim-pop-in space-y-4`}>
      <div className="text-center">
        <LearnIcon className="mx-auto h-10 w-10 text-good" />
        <h2 className="mt-2 text-2xl font-extrabold tracking-tight">
          {learned.length} {learned.length === 1 ? "word" : "words"} learned
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          {learned.length === 1 ? "It comes" : "They come"} back for review tomorrow.
          {xpToday > 0 && <> +{xpToday} XP today.</>}
        </p>
      </div>
      <ul className="flex flex-wrap justify-center gap-1.5">
        {learned.map((word) => (
          <li
            key={word.cardId}
            className="flex items-center gap-1.5 rounded-full bg-good/15 px-3 py-1.5 text-sm font-bold text-good"
          >
            <CheckIcon className="h-4 w-4" />
            {word.front}
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-2">
        <Link href="/" className={primaryButton}>
          Back home
        </Link>
        {waiting > 0 && (
          <button type="button" onClick={onMore} disabled={busy} className={secondaryButton}>
            <PlusIcon className="h-5 w-5" />
            Learn {Math.min(MORE_WORDS, waiting)} more
          </button>
        )}
      </div>
      <p className="text-center text-xs text-ink-muted">
        {waiting > 0
          ? `${waiting} more ${waiting === 1 ? "word is" : "words are"} waiting.`
          : "No more words waiting."}
      </p>
      <LimitStepper limit={limit} disabled={busy} onChange={onLimit} />
    </section>
  );
}

// --- The tasks ---------------------------------------------------------------

interface TaskProps {
  word: LearnWord;
  task: LearnTask;
  /** Misses on this task before this try. */
  attempt: number;
  aiVoice: boolean;
  busy: boolean;
  onAnswer: (passed: boolean) => void;
  onContinue: () => void;
  onGotIt: () => void;
  onSkip: () => void;
  onReplace: (index: number) => Promise<string | null>;
}

function TaskView(props: TaskProps) {
  if (!props.word.lesson) return null;
  switch (props.task) {
    case "meet":
      return <MeetTask {...props} />;
    case "fill":
    case "spot":
      return <ChoiceTask {...props} />;
    case "type":
      return <TypeTask {...props} />;
    case "write":
      return <WriteTask {...props} />;
  }
}

/** The latest value of `value`, for listeners added once. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Enter, when nothing that takes Enter itself has focus, runs `action`. */
function useEnter(action: (() => void) | null) {
  const latest = useLatest(action);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, button, a")) return;
      if (!latest.current) return;
      event.preventDefault();
      latest.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [latest]);
}

/**
 * Moves on by tap, by Enter, or by itself a moment after a right answer. The
 * session ignores a second call while the first is moving on, and a failed
 * save leaves the task on screen so Continue can be pressed again.
 */
function useContinue(onContinue: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const go = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    onContinue();
  };
  const soon = () => {
    timer.current = setTimeout(go, RIGHT_PAUSE_MS);
  };
  return { go, soon };
}

function TaskCard({ task, deckName, children }: { task: LearnTask; deckName: string; children: React.ReactNode }) {
  return (
    <section className="anim-card-in space-y-4 rounded-3xl bg-paper p-5 text-paper-ink sm:p-6">
      <div className="flex items-center justify-between gap-3 text-xs font-extrabold">
        <span className="rounded-full bg-[#efeafe] px-2.5 py-1 text-[#5b4bb0]">
          {LEARN_TASKS.indexOf(task) + 1} · {TASK_NAMES[task]}
        </span>
        {deckName && <span className="truncate text-paper-muted">{deckName}</span>}
      </div>
      {children}
    </section>
  );
}

function Label({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <span className="inline-block rounded-full bg-[#efeafe] px-2.5 py-0.5 text-xs font-extrabold text-[#5b4bb0]">
      {text}
    </span>
  );
}

/** A sentence with the word in bold. */
function Highlighted({ text, form }: { text: string; form: string }) {
  const parts = splitAround(text, form);
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts.before}
      <b className="text-[#3c2f99]">{parts.word}</b>
      {parts.after}
    </>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-extrabold tracking-wide text-paper-muted uppercase">{title}</h3>
      {children}
    </div>
  );
}

function Feedback({ tone, children }: { tone: "good" | "close" | "bad"; children: React.ReactNode }) {
  const colors =
    tone === "good"
      ? "bg-[#d5f7e8] text-[#0b6a45]"
      : tone === "close"
        ? "bg-[#fff1d6] text-[#7a4a00]"
        : "bg-[#ffe0e5] text-[#a8203a]";
  return (
    <div role="status" className={`anim-pop-in rounded-2xl px-4 py-3 text-sm font-bold ${colors}`}>
      {children}
    </div>
  );
}

function ContinueButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`${primaryButton} min-h-14 w-full text-lg`}>
      Continue
      <ArrowIcon direction="right" className="h-5 w-5" />
    </button>
  );
}

function missLine(attempt: number, answerShown: boolean): string {
  return revealsAnswer(attempt + 1) && answerShown
    ? "It comes back once more later."
    : "It comes back after the other words.";
}

function MeetTask({ word, aiVoice, busy, onGotIt, onSkip, onReplace }: TaskProps) {
  const lesson = word.lesson!;
  const meaning = splitLabel(word.back);
  const [fixing, setFixing] = useState<number | null>(null);
  const [fixError, setFixError] = useState<string | null>(null);
  useEnter(busy ? null : onGotIt);

  async function fix(index: number) {
    setFixing(index);
    setFixError(null);
    const message = await onReplace(index);
    setFixing(null);
    setFixError(message);
  }

  return (
    <>
      <TaskCard task="meet" deckName={word.deckName}>
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 text-[clamp(2rem,8vw,2.75rem)] leading-tight font-extrabold tracking-tight break-words">
            {word.front}
          </h2>
          <SpeakerButton text={word.front} aiVoice={aiVoice} className={cardSpeaker} />
        </div>

        <div className="space-y-1.5">
          <Label text={meaning.label} />
          <p className="text-lg leading-snug font-bold">{meaning.text}</p>
        </div>

        {word.example && (
          <Block title="Where you met it">
            <p className="leading-snug italic">
              <Highlighted text={word.example} form={word.front} />
            </p>
          </Block>
        )}

        <Block title="In other sentences">
          <ul className="space-y-1.5">
            {lesson.examples.map((example, index) => (
              <li key={example.text} className="flex items-start gap-2 rounded-2xl bg-[#f3effe] px-3 py-2.5">
                <p className="min-w-0 flex-1 leading-snug">
                  <Highlighted text={example.text} form={example.form} />
                </p>
                <button
                  type="button"
                  onClick={() => void fix(index)}
                  disabled={fixing !== null}
                  className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold text-paper-muted transition hover:bg-[#e4dcfd] hover:text-paper-ink disabled:opacity-60"
                  aria-label={`This sentence is wrong, write another: ${example.text}`}
                >
                  {fixing === index ? "Rewriting…" : "Wrong?"}
                </button>
              </li>
            ))}
          </ul>
          {fixError && <p className="text-sm font-bold text-again-deep">{fixError}</p>}
        </Block>

        {lesson.partners.length > 0 && (
          <Block title="Goes with">
            <ul className="flex flex-wrap gap-1.5">
              {lesson.partners.map((partner) => (
                <li key={partner} className="rounded-full bg-[#efeafe] px-3 py-1 text-sm font-bold text-[#3c3660]">
                  {partner}
                </li>
              ))}
            </ul>
          </Block>
        )}

        {lesson.confuseWith && (
          <Block title="Don't mix it up with">
            <p className="leading-snug">
              <b>{lesson.confuseWith.word}</b>: {lesson.confuseWith.note}
            </p>
          </Block>
        )}
      </TaskCard>

      <div className="grid gap-2">
        <button type="button" onClick={onGotIt} disabled={busy} className={`${primaryButton} min-h-14 w-full text-lg`}>
          <CheckIcon className="h-5 w-5" />
          Got it
          <kbd className="hidden rounded-md bg-paper-ink/15 px-1.5 py-0.5 text-xs font-bold sm:inline">Enter</kbd>
        </button>
        <button
          type="button"
          onClick={onSkip}
          disabled={busy}
          className="mx-auto rounded-full px-4 py-2 text-sm font-bold text-ink-muted transition hover:text-ink disabled:opacity-50"
        >
          I already know this
        </button>
      </div>
    </>
  );
}

/** Fill the gap, or Spot it: tap one of the choices. */
function ChoiceTask({ word, task, busy, attempt, onAnswer, onContinue }: TaskProps) {
  const lesson = word.lesson!;
  const [question] = useState(() => {
    if (task === "fill") {
      const fill = fillQuestion(word.front, lesson.examples, word.decoys, attempt);
      return fill ? { prompt: fill.sentence, options: fill.options, answer: fill.options.indexOf(fill.answer) } : null;
    }
    const spot = spotQuestion(lesson.examples, lesson.misuses, attempt);
    return spot ? { prompt: null, options: spot.sentences, answer: spot.answer } : null;
  });
  const [picked, setPicked] = useState<number | null>(null);
  const { go, soon } = useContinue(onContinue);

  const answered = picked !== null;
  const right = answered && picked === question?.answer;
  const showAnswer = answered && !right && revealsAnswer(attempt + 1);

  function choose(index: number) {
    if (answered || !question) return;
    setPicked(index);
    const ok = index === question.answer;
    onAnswer(ok);
    if (ok) soon();
  }

  const latestChoose = useLatest(choose);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const number = Number(event.key);
      if (Number.isInteger(number) && number >= 1 && number <= 4) latestChoose.current(number - 1);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [latestChoose]);
  useEnter(answered ? go : null);

  if (!question) {
    // No sentence to make a question from: nothing to hold the word back on.
    // For Spot it, that is when every wrong sentence turned out to be right English.
    return (
      <TaskCard task={task} deckName={word.deckName}>
        <p className="font-bold">
          {task === "spot"
            ? "The AI could not write a wrong sentence for this word that really is wrong, so this step is skipped."
            : "There is no sentence for this word to fill in, so this step is skipped."}
        </p>
        <ContinueButton
          disabled={busy}
          onClick={() => {
            onAnswer(true);
            go();
          }}
        />
      </TaskCard>
    );
  }

  return (
    <>
      <TaskCard task={task} deckName={word.deckName}>
        {task === "fill" ? (
          <>
            <p className="text-sm font-extrabold tracking-wide text-paper-muted uppercase">Which word fills the gap?</p>
            <p className="text-xl leading-snug font-bold">{question.prompt}</p>
          </>
        ) : (
          <p className="text-lg leading-snug font-extrabold">
            Which sentence uses <span className="text-[#3c2f99]">“{word.front}”</span> correctly?
          </p>
        )}

        <div className={task === "fill" ? "grid grid-cols-2 gap-2" : "grid gap-2"}>
          {question.options.map((option, index) => {
            const isAnswer = index === question.answer;
            const tone =
              answered && index === picked
                ? isAnswer
                  ? "bg-[#d5f7e8] text-[#0b6a45] ring-2 ring-good-deep"
                  : "bg-[#ffe0e5] text-[#a8203a] ring-2 ring-again-deep"
                : showAnswer && isAnswer
                  ? "bg-[#d5f7e8] text-[#0b6a45] ring-2 ring-good-deep"
                  : "bg-[#efeafe] text-paper-ink hover:bg-[#e4dcfd]";
            return (
              <button
                key={`${index}:${option}`}
                type="button"
                onClick={() => choose(index)}
                disabled={answered}
                className={`flex min-h-14 items-center gap-2.5 rounded-2xl px-4 py-3 text-left font-bold transition active:scale-[0.98] disabled:active:scale-100 ${tone} ${
                  task === "fill" ? "justify-center text-center text-lg" : "leading-snug"
                }`}
              >
                <span className="hidden text-xs font-extrabold opacity-50 sm:inline">{index + 1}</span>
                <span className="min-w-0 break-words">{option}</span>
              </button>
            );
          })}
        </div>
      </TaskCard>

      {answered &&
        (right ? (
          <Feedback tone="good">Right.</Feedback>
        ) : (
          <Feedback tone="bad">
            Not quite.{showAnswer && " The right answer is in green."} {missLine(attempt, showAnswer)}
          </Feedback>
        ))}
      {answered && <ContinueButton onClick={go} disabled={busy} />}
    </>
  );
}

function TypeTask({ word, busy, attempt, onAnswer, onContinue }: TaskProps) {
  const lesson = word.lesson!;
  const [prompt] = useState(() => typePrompt(word.front, word.back, lesson.examples, attempt));
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<{ result: TypedResult; answer: string } | null>(null);
  const { go, soon } = useContinue(onContinue);
  const showAnswer = result?.result === "wrong" && revealsAnswer(attempt + 1);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (result) {
      go();
      return;
    }
    if (typed.trim() === "") return;
    const checked = checkTyped(typed, prompt.accepted);
    setResult(checked);
    onAnswer(checked.result !== "wrong");
    if (checked.result === "right") soon();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <TaskCard task="type" deckName={word.deckName}>
        <p className="text-sm font-extrabold tracking-wide text-paper-muted uppercase">
          {prompt.kind === "meaning" ? "Type the word that means" : "Type the word that fills the gap"}
        </p>
        <div className="space-y-1.5">
          {prompt.kind === "meaning" && <Label text={prompt.label} />}
          <p className="text-xl leading-snug font-bold">{prompt.text}</p>
        </div>
        <input
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          readOnly={result !== null}
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={result ? "next" : "done"}
          aria-label="The word"
          placeholder="Type it here"
          className={`${field} border-[#d9d0f5] bg-white text-lg font-bold text-paper-ink placeholder:text-paper-muted/60`}
        />
      </TaskCard>

      {result?.result === "right" && <Feedback tone="good">Right.</Feedback>}
      {result?.result === "close" && (
        <Feedback tone="close">
          Almost. It&apos;s spelled <b className="text-base">{result.answer}</b>.
        </Feedback>
      )}
      {result?.result === "wrong" && (
        <Feedback tone="bad">
          Not quite.
          {showAnswer && (
            <>
              {" "}
              It&apos;s <b className="text-base">{result.answer}</b>.
            </>
          )}{" "}
          {missLine(attempt, showAnswer)}
        </Feedback>
      )}

      {result ? (
        <button type="submit" disabled={busy} className={`${primaryButton} min-h-14 w-full text-lg`}>
          Continue
          <ArrowIcon direction="right" className="h-5 w-5" />
        </button>
      ) : (
        <button type="submit" disabled={typed.trim() === ""} className={`${primaryButton} min-h-14 w-full text-lg`}>
          Check
        </button>
      )}
    </form>
  );
}

type WriteState =
  | { kind: "writing" }
  | { kind: "checking" }
  | { kind: "checked"; verdict: SentenceCheck }
  /** The AI could not check it: you judge it against the examples. */
  | { kind: "self" }
  | { kind: "judged"; passed: boolean };

function WriteTask({ word, busy, attempt, onAnswer, onContinue }: TaskProps) {
  const lesson = word.lesson!;
  const meaning = splitLabel(word.back);
  const [text, setText] = useState("");
  const [state, setState] = useState<WriteState>({ kind: "writing" });
  const [problem, setProblem] = useState<string | null>(null);
  const { go } = useContinue(onContinue);
  const finished = state.kind === "checked" || state.kind === "judged";
  useEnter(finished ? go : null);

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (finished) {
      go();
      return;
    }
    if (state.kind !== "writing") return;
    const issue = sentenceProblem(text);
    if (issue) {
      setProblem(issue);
      return;
    }
    setProblem(null);
    setState({ kind: "checking" });
    try {
      const outcome = await checkLearnWriting(word.cardId, text);
      if (!outcome.ok) {
        setProblem(outcome.message);
        setState({ kind: "writing" });
        return;
      }
      if (!outcome.verdict) {
        setState({ kind: "self" });
        return;
      }
      setState({ kind: "checked", verdict: outcome.verdict });
      onAnswer(outcome.verdict.ok);
    } catch {
      setState({ kind: "self" });
    }
  }

  function judge(passed: boolean) {
    setState({ kind: "judged", passed });
    onAnswer(passed);
  }

  const verdict = state.kind === "checked" ? state.verdict : null;
  const fixedDiffers = verdict !== null && verdict.fixed !== "" && normalizeAnswer(verdict.fixed) !== normalizeAnswer(text);

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <TaskCard task="write" deckName={word.deckName}>
        <p className="text-lg leading-snug font-extrabold">
          Use <span className="text-[#3c2f99]">“{word.front}”</span> in a sentence of your own
        </p>
        <div className="space-y-1.5 text-sm">
          <Label text={meaning.label} />
          <p className="leading-snug text-paper-muted">{meaning.text}</p>
        </div>
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
          }}
          readOnly={state.kind !== "writing"}
          rows={3}
          maxLength={MAX_SENTENCE}
          autoFocus
          enterKeyHint="send"
          aria-label="Your sentence"
          placeholder="About your own life works best. Tap the mic on your keyboard to say it."
          className={`${field} resize-none border-[#d9d0f5] bg-white text-base text-paper-ink placeholder:text-paper-muted/60`}
        />
        {problem && <p className="text-sm font-bold text-again-deep">{problem}</p>}
      </TaskCard>

      {verdict &&
        (verdict.ok ? (
          <Feedback tone="good">
            <p>{verdict.note}</p>
            {fixedDiffers && <p className="mt-1.5 font-semibold">Small fix: {verdict.fixed}</p>}
          </Feedback>
        ) : (
          <Feedback tone="bad">
            <p>{verdict.note}</p>
            {verdict.fixed && <p className="mt-1.5 font-semibold">Better: {verdict.fixed}</p>}
            <p className="mt-1.5 font-semibold">{missLine(attempt, true)}</p>
          </Feedback>
        ))}

      {state.kind === "self" && (
        <div className={`${panel} space-y-3 text-sm`}>
          <p className="font-bold">Your sentence could not be checked right now.</p>
          <p className="text-ink-muted">Compare it with these, then say whether you used the word right.</p>
          <ul className="space-y-1.5">
            {lesson.examples.slice(0, 2).map((example) => (
              <li key={example.text} className="rounded-2xl bg-surface-high px-3 py-2 leading-snug">
                <Highlighted text={example.text} form={example.form} />
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => judge(false)} className={secondaryButton}>
              Not quite
            </button>
            <button type="button" onClick={() => judge(true)} className={primaryButton}>
              I used it right
            </button>
          </div>
        </div>
      )}

      {state.kind === "judged" && !state.passed && <Feedback tone="bad">{missLine(attempt, false)}</Feedback>}

      {finished ? (
        <ContinueButton onClick={go} disabled={busy} />
      ) : (
        state.kind !== "self" && (
          <button
            type="submit"
            disabled={state.kind === "checking" || text.trim() === ""}
            className={`${primaryButton} min-h-14 w-full text-lg`}
          >
            {state.kind === "checking" ? "Checking…" : "Check"}
          </button>
        )
      )}
    </form>
  );
}
