import { cardSpeaker, SpeakerButton } from "@/components/speaker";
import { splitLabel } from "@/lib/blitz";
import { hideWord } from "@/lib/learn";
import type { Gap, Question } from "@/lib/question";

/** The parts of a card the faces show. Review and practice cards both have them. */
interface Sides {
  front: string;
  back: string;
  /** A sentence using the word; empty when the card has none. */
  example: string;
}

/** Smaller type for longer text, so most answers fit without scrolling. */
export function sizeFor(text: string, big: boolean): string {
  const length = text.length;
  if (big) {
    if (length > 120) return "text-xl";
    if (length > 50) return "text-2xl";
    return "text-[clamp(1.85rem,7vw,2.6rem)]";
  }
  if (length > 180) return "text-base";
  if (length > 90) return "text-lg";
  return "text-2xl";
}

/** The meaning as a question: with its label split off and the word itself taken out. */
function meaningPrompt(card: Sides): { label: string | null; text: string } {
  const meaning = splitLabel(card.back);
  return { label: meaning.label, text: hideWord(meaning.text, [card.front]) };
}

/** What a screen reader hears for the side facing up. */
export function faceLabel(card: Sides, question: Question, flipped: boolean): string {
  if (flipped) return `Answer: ${question.kind === "word" ? card.back : card.front}`;
  switch (question.kind) {
    case "word":
      return `Question: ${card.front}`;
    case "meaning":
      return `Question: which word means ${meaningPrompt(card).text}`;
    case "gap":
      return `Question: which word fills the gap? ${question.gap.before} blank ${question.gap.after}`;
  }
}

/**
 * The face-up side before the flip: the word, the meaning, or a sentence with
 * the word taken out. No speaker and no example when the word is the answer:
 * both would give it away.
 */
export function CardPrompt({ card, question }: { card: Sides; question: Question }) {
  if (question.kind === "word") {
    return (
      <p
        className={`text-center leading-tight font-extrabold tracking-tight break-words whitespace-pre-wrap ${sizeFor(card.front, true)}`}
      >
        {card.front}
      </p>
    );
  }

  if (question.kind === "gap") {
    const { label } = splitLabel(card.back);
    const { gap } = question;
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        {label && <LabelChip label={label} />}
        <p
          className={`max-w-prose leading-snug font-extrabold tracking-tight break-words ${sizeFor(gap.before + gap.after, false)}`}
        >
          {gap.before}
          <span
            className="mx-0.5 inline-block w-[3.5em] border-b-[3px] border-[#5b4bb0] align-baseline"
            aria-hidden="true"
          />
          {gap.after}
        </p>
        <p className="text-sm font-bold text-paper-muted">Which word fills the gap?</p>
      </div>
    );
  }

  const meaning = meaningPrompt(card);
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      {meaning.label && <LabelChip label={meaning.label} />}
      <p
        className={`leading-snug font-extrabold tracking-tight break-words whitespace-pre-wrap ${sizeFor(meaning.text, true)}`}
      >
        {meaning.text}
      </p>
    </div>
  );
}

/**
 * The inside of the answer side. The question shrinks to a reminder on top
 * and the answer gets the big type: the meaning when the word was the
 * question, the word (with its speaker) when the meaning or a gap was.
 */
export function CardAnswer({
  card,
  question,
  aiVoice,
  divider = false,
}: {
  card: Sides;
  question: Question;
  aiVoice: boolean;
  /** A short rule between the reminder and the answer. */
  divider?: boolean;
}) {
  const meaning = splitLabel(card.back);
  const rule = divider && <span className="h-1 w-10 rounded-full bg-[#e4dcfd]" aria-hidden="true" />;
  const example = card.example && (
    <p className="max-w-prose text-sm leading-snug break-words text-paper-muted italic">“{card.example}”</p>
  );
  const word = (
    <div className="flex max-w-full items-center justify-center gap-2">
      <p
        className={`min-w-0 leading-tight font-extrabold tracking-tight break-words whitespace-pre-wrap ${sizeFor(card.front, true)}`}
      >
        {card.front}
      </p>
      <SpeakerButton text={card.front} aiVoice={aiVoice} className={cardSpeaker} />
    </div>
  );

  if (question.kind === "word") {
    return (
      <>
        <div className="flex max-w-full items-center justify-center gap-2">
          <p className="min-w-0 text-base font-bold break-words text-paper-muted">{card.front}</p>
          <SpeakerButton text={card.front} aiVoice={aiVoice} className={cardSpeaker} />
        </div>
        {rule}
        {meaning.label && <LabelChip label={meaning.label} />}
        <p className={`leading-snug font-bold break-words whitespace-pre-wrap ${sizeFor(meaning.text, false)}`}>
          {meaning.text}
        </p>
        {example}
      </>
    );
  }

  if (question.kind === "gap") {
    return (
      <>
        <FilledGap gap={question.gap} />
        {rule}
        {meaning.label && <LabelChip label={meaning.label} />}
        {word}
        <p className="max-w-prose text-sm leading-snug font-semibold break-words whitespace-pre-wrap text-paper-muted">
          {meaning.text}
        </p>
      </>
    );
  }

  return (
    <>
      <p className="max-w-prose text-sm leading-snug font-bold break-words whitespace-pre-wrap text-paper-muted">
        {meaning.text}
      </p>
      {rule}
      {meaning.label && <LabelChip label={meaning.label} />}
      {word}
      {example}
    </>
  );
}

/** The gapped sentence again, with the word back in and marked. */
function FilledGap({ gap }: { gap: Gap }) {
  return (
    <p className="max-w-prose text-base leading-snug font-bold break-words text-paper-muted">
      {gap.before}
      <mark className="rounded-md bg-[#efeafe] px-1 text-paper-ink">{gap.word}</mark>
      {gap.after}
    </p>
  );
}

function LabelChip({ label }: { label: string }) {
  return (
    <span className="rounded-full bg-[#efeafe] px-2.5 py-0.5 text-xs font-extrabold text-[#5b4bb0]">{label}</span>
  );
}
