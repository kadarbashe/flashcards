import { cardSpeaker, SpeakerButton } from "@/components/speaker";
import { splitLabel } from "@/lib/blitz";
import type { ShowFirst } from "@/lib/show-first";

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

/** What a screen reader hears for the side facing up. */
export function faceLabel(card: Sides, showFirst: ShowFirst, flipped: boolean): string {
  const [question, answer] = showFirst === "front" ? [card.front, card.back] : [card.back, card.front];
  return flipped ? `Answer: ${answer}` : `Question: ${question}`;
}

/**
 * The face-up side before the flip: the word, or with `showFirst` "back", the
 * meaning. No speaker and no example here when the meaning comes first: both
 * would give the word away.
 */
export function CardPrompt({ card, showFirst }: { card: Sides; showFirst: ShowFirst }) {
  if (showFirst === "front") {
    return (
      <p
        className={`text-center leading-tight font-extrabold tracking-tight break-words whitespace-pre-wrap ${sizeFor(card.front, true)}`}
      >
        {card.front}
      </p>
    );
  }

  const meaning = splitLabel(card.back);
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
 * and the answer gets the big type: the meaning when the word came first, the
 * word (with its speaker) when the meaning did.
 */
export function CardAnswer({
  card,
  showFirst,
  aiVoice,
  divider = false,
}: {
  card: Sides;
  showFirst: ShowFirst;
  aiVoice: boolean;
  /** A short rule between the reminder and the answer. */
  divider?: boolean;
}) {
  const meaning = splitLabel(card.back);
  const rule = divider && <span className="h-1 w-10 rounded-full bg-[#e4dcfd]" aria-hidden="true" />;
  const example = card.example && (
    <p className="max-w-prose text-sm leading-snug break-words text-paper-muted italic">“{card.example}”</p>
  );

  if (showFirst === "front") {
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

  return (
    <>
      <p className="max-w-prose text-sm leading-snug font-bold break-words whitespace-pre-wrap text-paper-muted">
        {meaning.text}
      </p>
      {rule}
      {meaning.label && <LabelChip label={meaning.label} />}
      <div className="flex max-w-full items-center justify-center gap-2">
        <p
          className={`min-w-0 leading-tight font-extrabold tracking-tight break-words whitespace-pre-wrap ${sizeFor(card.front, true)}`}
        >
          {card.front}
        </p>
        <SpeakerButton text={card.front} aiVoice={aiVoice} className={cardSpeaker} />
      </div>
      {example}
    </>
  );
}

function LabelChip({ label }: { label: string }) {
  return (
    <span className="rounded-full bg-[#efeafe] px-2.5 py-0.5 text-xs font-extrabold text-[#5b4bb0]">{label}</span>
  );
}
