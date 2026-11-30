import { notFound } from "next/navigation";
import { after } from "next/server";

import { ReviewSession } from "@/components/review-session";
import { SetupNotice } from "@/components/setup-notice";
import { SignInScreen } from "@/components/sign-in-screen";
import { MIN_BLITZ_CARDS } from "@/lib/blitz";
import { currentUserId } from "@/lib/current-user";
import { getDeck, getNextCard, type DeckSettings, type NextCardResult } from "@/lib/decks";
import { isFrameworkControlFlow } from "@/lib/next-errors";
import { aiVoiceReady } from "@/lib/pronunciation";
import { requestTimeZone } from "@/lib/request-time-zone";
import { LESSONS_PER_SESSION, writeReviewLessons } from "@/lib/review-lessons";
import { getPlayerStats, type PlayerStats } from "@/lib/stats";

export default async function ReviewPage({ params }: PageProps<"/decks/[id]/review">) {
  if ((await currentUserId()) === null) return <SignInScreen />;

  const { id } = await params;
  const timeZone = await requestTimeZone();

  let data: { deck: DeckSettings; queue: NextCardResult; player: PlayerStats };
  try {
    const deck = await getDeck(id);
    if (!deck) notFound();
    const [queue, player] = await Promise.all([getNextCard(id), getPlayerStats(timeZone)]);
    data = { deck, queue, player };
  } catch (error) {
    if (isFrameworkControlFlow(error)) throw error;
    return <SetupNotice error={error} />;
  }

  // Mix gaps sentences; words with none get them written while you review.
  if (data.deck.showFirst === "mix") {
    const deckId = data.deck.id;
    after(() => writeReviewLessons(deckId, LESSONS_PER_SESSION));
  }

  const { counts } = data.queue;
  const cardCount = counts.newCards + counts.learning + counts.review + counts.scheduled;

  return (
    <ReviewSession
      deckId={data.deck.id}
      deckName={data.deck.name}
      initial={data.queue}
      initialPlayer={data.player}
      canBlitz={cardCount >= MIN_BLITZ_CARDS}
      aiVoice={aiVoiceReady()}
    />
  );
}
