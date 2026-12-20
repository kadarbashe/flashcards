import Link from "next/link";

import { DeckForm } from "@/components/deck-form";
import { FreezeShop } from "@/components/freeze-shop";
import { GoalRing, LevelBar } from "@/components/game/hud";
import { GoalStepper } from "@/components/goal-stepper";
import {
  BoltIcon,
  BossIcon,
  ChartIcon,
  CheckIcon,
  ChevronIcon,
  FlameIcon,
  ForecastIcon,
  GearIcon,
  HelpIcon,
  LearnIcon,
  MedalIcon,
  PlayIcon,
  SearchIcon,
  SnowflakeIcon,
  StarIcon,
  SunIcon,
  SwapIcon,
  TrophyIcon,
  VideoIcon,
} from "@/components/icons";
import { InstallCard } from "@/components/pwa";
import { ReminderCard } from "@/components/reminder-card";
import { SetupNotice } from "@/components/setup-notice";
import { SignInScreen } from "@/components/sign-in-screen";
import { panel } from "@/components/ui";
import { MIN_BLITZ_CARDS } from "@/lib/blitz";
import { BOSS_HEARTS, BOSS_MIN_LAPSES, timesText } from "@/lib/boss";
import { getBossScreen, type BossScreen } from "@/lib/boss-db";
import { currentUserId } from "@/lib/current-user";
import { cardCountLabel } from "@/lib/deck-limit";
import { listDecks, type DeckSummary } from "@/lib/decks";
import { requestTimeZone } from "@/lib/request-time-zone";
import { getPlayerStats, type PlayerStats } from "@/lib/stats";
import type { TierCounts } from "@/lib/collection";
import { getCollectionCounts } from "@/lib/collection-db";
import { formatDay, isSunday, weekStart } from "@/lib/game";
import { getLearnSummary, type LearnSummary } from "@/lib/learn-db";
import { localReminderTime } from "@/lib/reminders";
import { vapidKeys } from "@/lib/reminders-db";
import { getWordOfTheDay, type WordOfTheDay } from "@/lib/word-of-the-day-db";

/**
 * The deck list is live data: due counts change as cards come due, with no
 * request touching this page. Without this the route is prerendered at build
 * time, which would freeze the counts -- and bake in the setup screen if the
 * database happened to be unreachable during the build.
 */
export const dynamic = "force-dynamic";

export default async function Home() {
  if ((await currentUserId()) === null) return <SignInScreen />;

  const timeZone = await requestTimeZone();

  let decks: DeckSummary[];
  let player: PlayerStats;
  let word: WordOfTheDay;
  let collection: TierCounts;
  let boss: BossScreen;
  let learn: LearnSummary;
  try {
    [decks, player, word, collection, boss, learn] = await Promise.all([
      listDecks(),
      getPlayerStats(timeZone),
      getWordOfTheDay(timeZone),
      getCollectionCounts(),
      getBossScreen(timeZone),
      getLearnSummary(timeZone),
    ]);
  } catch (error) {
    // Most likely no MONGODB_URI, a bad password, or an Atlas IP allow-list
    // miss. Say so instead of throwing a stack trace at the user.
    return <SetupNotice error={error} />;
  }

  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  }).format(new Date());

  const left = Math.max(0, player.goal - player.today);
  const frozenThisWeek = player.week.some((day) => day.frozen);
  // The freeze shop stays out of the way until a streak is lost: while
  // freezes bought now would still bring it back, or once it is back at zero
  // after having had one.
  const repair = player.repair;
  const streakBroken = repair !== null || (player.streak === 0 && player.bestStreak > 0);
  const headline = player.todayDone
    ? "Goal done. Nice work."
    : player.streak > 0
      ? "Keep it burning"
      : "Start a streak today";

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="anim-rise flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-ink-muted">{dateLabel}</p>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{headline}</h1>
        </div>
        <span
          className="flex items-center gap-2 rounded-full bg-surface-raised px-4 py-2 text-sm font-extrabold text-gold tabular-nums"
          title={`XP to spend. ${player.xp.toLocaleString("en-US")} earned in all.`}
        >
          <StarIcon className="h-4 w-4" />
          {player.xpToSpend.toLocaleString("en-US")} XP
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-[1.25fr_1fr_1fr]">
        <section className="anim-rise flex flex-col gap-4 rounded-3xl border border-[#4a2c18] bg-[#2a1a12] p-5 md:col-span-2 lg:col-span-1">
          <div className="flex items-center gap-4">
            <FlameIcon className="anim-flicker h-14 w-14 shrink-0" lit={player.streak > 0} />
            <div>
              <p className="text-4xl leading-none font-extrabold tracking-tight">
                {player.streak} {player.streak === 1 ? "day" : "days"}
              </p>
              <p className="mt-1 text-sm text-[#f2c9a8]">
                {player.todayDone
                  ? "Today counts. Come back tomorrow to keep it going."
                  : `${left} more ${left === 1 ? "card" : "cards"} today keeps your streak`}
              </p>
            </div>
          </div>
          <ol className="grid grid-cols-7 gap-1.5 text-center" aria-label="This week">
            {player.week.map((day) => (
              <li key={day.day} className="flex flex-col items-center gap-1.5">
                <span
                  className={`text-xs ${day.isToday ? "font-extrabold text-white" : "text-[#f2c9a8]"}`}
                >
                  {day.letter}
                </span>
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full ${
                    day.met
                      ? "bg-flame text-[#2a1a12]"
                      : day.frozen
                        ? "bg-ice text-ice-ink"
                        : day.isToday
                          ? "border-[3px] border-dashed border-flame"
                          : "bg-[#3d2618]"
                  }`}
                  title={
                    day.frozen
                      ? "A streak freeze covered this day"
                      : `${day.count} ${day.count === 1 ? "card" : "cards"}`
                  }
                >
                  {day.met && <CheckIcon className="h-4 w-4" />}
                  {day.frozen && <SnowflakeIcon className="h-4 w-4" />}
                </span>
              </li>
            ))}
          </ol>
          {frozenThisWeek && player.lastFrozenDay && (
            <p className="flex items-center gap-2 text-sm font-bold text-ice">
              <SnowflakeIcon className="h-4 w-4 shrink-0" />
              A streak freeze saved your streak on {formatDay(player.lastFrozenDay, "long")}.
            </p>
          )}
          {streakBroken && (
            <div className="space-y-2">
              <p className="text-sm font-bold text-[#f2c9a8]">
                {repair
                  ? repairLine(repair, player.freezes)
                  : "Your streak broke. A freeze covers the next day you miss."}
              </p>
              <FreezeShop held={player.freezes} xpToSpend={player.xpToSpend} />
            </div>
          )}
          <p className="text-xs text-[#d9b394]">Best streak: {player.bestStreak} days</p>
        </section>

        <section className={`${panel} anim-rise flex flex-col items-center gap-3 text-center`}>
          <GoalRing value={player.today} goal={player.goal} size={104} stroke={12}>
            <span className="text-2xl leading-none font-extrabold tabular-nums">{player.today}</span>
            <span className="text-xs text-ink-muted">of {player.goal}</span>
          </GoalRing>
          <h2 className="text-base font-extrabold">Daily goal</h2>
          <GoalStepper goal={player.goal} />
        </section>

        <section className={`${panel} anim-rise flex flex-col justify-between gap-4`}>
          <div className="flex items-center justify-between">
            <span className="rounded-lg bg-gold px-2.5 py-1 text-sm font-extrabold text-paper-ink">
              Level {player.level}
            </span>
            <span className="text-sm font-semibold text-ink-muted">{player.rank}</span>
          </div>
          <div>
            <p className="text-3xl leading-none font-extrabold tabular-nums">
              {player.levelNeeded - player.levelInto} XP
            </p>
            <p className="mt-1 text-sm text-ink-muted">to level {player.level + 1}</p>
          </div>
          <LevelBar level={player.level} into={player.levelInto} needed={player.levelNeeded} />
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <LearnTile summary={learn} />
        <WordTile word={word} />
        <BossTile screen={boss} />
        <RecapTile today={boss.today} week={player.week} />
        <ProgressTile />
        <CollectionTile counts={collection} />
        <WatchTile />
        <FindTile />
      </div>

      <ReminderCard
        publicKey={vapidKeys()?.publicKey ?? null}
        time={localReminderTime(timeZone)}
      />

      <InstallCard />

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-extrabold tracking-tight">Your decks</h2>
          <Link
            href="/help"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-gold hover:underline"
          >
            <HelpIcon className="h-4 w-4" />
            How to play
          </Link>
        </div>

        {decks.length === 0 ? (
          <div className={`${panel} text-center`}>
            <p className="font-bold">No decks yet.</p>
            <p className="mt-1 text-sm text-ink-muted">
              Create one below, then add or import some cards.
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {decks.map((deck, index) => (
              <DeckTile key={deck.id} deck={deck} delay={index} />
            ))}
          </ul>
        )}
      </section>

      <section className={`${panel} space-y-4`}>
        <h2 className="text-lg font-extrabold">New deck</h2>
        <DeckForm />
      </section>
    </div>
  );
}

/** The way into Learn, saying how many of today's new words are left. */
function LearnTile({ summary }: { summary: LearnSummary }) {
  const { left, doneToday, waitingAfter } = summary;
  const words = (count: number) => `${count} new ${count === 1 ? "word" : "words"}`;

  let headline = "No new words waiting";
  let detail = "Save words from a video, then learn them here";
  if (left > 0) {
    headline = `${words(left)} to learn`;
    detail = doneToday > 0 ? `${doneToday} learned today` : "Meet them, use them, then review them";
  } else if (doneToday > 0) {
    headline = `${doneToday} learned today`;
    detail =
      waitingAfter > 0
        ? `${waitingAfter} more waiting, if you want more`
        : "They come back for review tomorrow";
  }

  return (
    <Link
      href="/learn"
      className={`anim-rise group flex items-center gap-4 rounded-3xl p-4 transition active:scale-[0.99] sm:p-5 ${
        left > 0 ? "bg-surface-high ring-2 ring-good/60 hover:bg-surface-raised" : "bg-surface-raised hover:bg-surface-high"
      }`}
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-high text-good">
        <LearnIcon className="h-8 w-8" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-gold uppercase">Learn</span>
        <span className="block truncate text-lg font-extrabold">{headline}</span>
        <span className="mt-0.5 block truncate text-sm text-ink-muted">{detail}</span>
      </span>
      <ChevronIcon
        direction="right"
        className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/** The way into watching videos with their transcripts. */
function WatchTile() {
  return (
    <Link
      href="/watch"
      className="anim-rise group flex items-center gap-4 rounded-3xl bg-surface-raised p-4 transition hover:bg-surface-high active:scale-[0.99] sm:p-5"
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-high text-again">
        <VideoIcon className="h-8 w-8" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-gold uppercase">
          Watch &amp; learn
        </span>
        <span className="block truncate text-lg font-extrabold">Find new words in a video</span>
        <span className="mt-0.5 block truncate text-sm text-ink-muted">
          Tap a word in the transcript to add it to a deck
        </span>
      </span>
      <ChevronIcon
        direction="right"
        className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/** The way into the word finder, for a word you can describe but not name. */
function FindTile() {
  return (
    <Link
      href="/find"
      className="anim-rise group flex items-center gap-4 rounded-3xl bg-surface-raised p-4 transition hover:bg-surface-high active:scale-[0.99] sm:p-5"
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-high text-easy">
        <SearchIcon className="h-8 w-8" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-gold uppercase">Find a word</span>
        <span className="block truncate text-lg font-extrabold">Forgot a word?</span>
        <span className="mt-0.5 block truncate text-sm text-ink-muted">
          Describe what it means and find its card
        </span>
      </span>
      <ChevronIcon
        direction="right"
        className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/** The way into the boss fight, saying whether today's fight is still waiting. */
function BossTile({ screen }: { screen: BossScreen }) {
  const { boss, closest, trophies } = screen;
  const status = boss?.status;
  const waiting = status !== undefined && status.canFight && status.winnable;

  let headline = "No boss right now";
  let detail = `Words you forget ${timesText(BOSS_MIN_LAPSES)} become bosses`;
  if (boss && status) {
    if (status.phase === "defeated") {
      headline = `You beat “${boss.front}”`;
      detail = `Next boss ${formatDay(status.nextBossDay)}`;
    } else if (waiting) {
      headline = `“${boss.front}” is waiting`;
      detail = `${status.hearts} of ${BOSS_HEARTS} hearts left · fight today`;
    } else if (status.today === "knew") {
      headline = `Hit “${boss.front}”`;
      detail = `${status.hearts} ${status.hearts === 1 ? "heart" : "hearts"} left · back tomorrow`;
    } else {
      headline = `“${boss.front}” is here`;
      detail = status.today === "missed" ? "It healed · back tomorrow" : "It gets away soon";
    }
  } else if (closest) {
    detail = `“${closest.front}” has slipped ${closest.lapses} of ${BOSS_MIN_LAPSES} times`;
  }

  return (
    <Link
      href="/boss"
      className={`anim-rise group flex items-center gap-4 rounded-3xl border p-4 transition active:scale-[0.99] sm:p-5 ${
        waiting
          ? "border-[#6b1f30] bg-[#2a0f16] hover:bg-[#33121b]"
          : "border-transparent bg-surface-raised hover:bg-surface-high"
      }`}
    >
      <span
        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
          waiting ? "anim-pulse bg-again text-paper-ink" : "bg-surface-high text-again"
        }`}
      >
        <BossIcon className="h-9 w-9" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-again uppercase">Boss fight</span>
        <span className="block truncate text-lg font-extrabold">{headline}</span>
        <span className="mt-0.5 flex items-center gap-3 text-sm text-ink-muted">
          <span className="truncate">{detail}</span>
          {trophies.length > 0 && (
            <span className="flex shrink-0 items-center gap-1 font-bold text-gold tabular-nums">
              <TrophyIcon className="h-3.5 w-3.5" />
              {trophies.length}
            </span>
          )}
        </span>
      </span>
      <ChevronIcon direction="right" className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5" />
    </Link>
  );
}

/** The way into the weekly recap. On Sundays the week is ready, and the tile says so. */
function RecapTile({ today, week }: { today: string; week: PlayerStats["week"] }) {
  const sunday = isSunday(today);
  const monday = weekStart(today);
  const soFar = week.filter((day) => day.day >= monday).reduce((sum, day) => sum + day.count, 0);

  return (
    <Link
      href="/recap"
      className={`anim-rise group flex items-center gap-4 rounded-3xl border p-4 transition active:scale-[0.99] sm:p-5 ${
        sunday
          ? "border-[#2d4a7a] bg-[#101c33] hover:bg-[#13213b]"
          : "border-transparent bg-surface-raised hover:bg-surface-high"
      }`}
    >
      <span
        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
          sunday ? "anim-pulse bg-easy text-paper-ink" : "bg-surface-high text-easy"
        }`}
      >
        <ChartIcon className="h-8 w-8" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-easy uppercase">Your week</span>
        <span className="block truncate text-lg font-extrabold">
          {sunday ? "Your week in words is ready" : "See how last week went"}
        </span>
        <span className="mt-0.5 block truncate text-sm text-ink-muted tabular-nums">
          {soFar} {soFar === 1 ? "card" : "cards"} this week so far
        </span>
      </span>
      <ChevronIcon direction="right" className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5" />
    </Link>
  );
}

/** The way into the progress page: the reviews ahead and how much sticks. */
function ProgressTile() {
  return (
    <Link
      href="/progress"
      className="anim-rise group flex items-center gap-4 rounded-3xl bg-surface-raised p-4 transition hover:bg-surface-high active:scale-[0.99] sm:p-5"
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-high text-easy">
        <ForecastIcon className="h-8 w-8" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-easy uppercase">Progress</span>
        <span className="block truncate text-lg font-extrabold">See the reviews coming up</span>
        <span className="mt-0.5 block truncate text-sm text-ink-muted">And how much of what you review sticks</span>
      </span>
      <ChevronIcon direction="right" className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5" />
    </Link>
  );
}

/** The way into the collection album, with the medal counts. */
function CollectionTile({ counts }: { counts: TierCounts }) {
  const collected = counts.gold + counts.silver + counts.bronze;
  const best = counts.gold > 0 ? "gold" : counts.silver > 0 ? "silver" : collected > 0 ? "bronze" : "locked";
  return (
    <Link
      href="/collection"
      className="anim-rise group flex items-center gap-4 rounded-3xl bg-surface-raised p-4 transition hover:bg-surface-high active:scale-[0.99] sm:p-5"
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-high">
        <MedalIcon tier={best} className="h-9 w-9" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-gold uppercase">
          Collection
        </span>
        <span className="block truncate text-lg font-extrabold tabular-nums">
          {collected} of {counts.total} words collected
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-ink-muted tabular-nums">
          <span>
            <b className="text-gold">{counts.gold}</b> gold
          </span>
          <span>
            <b className="text-[#C9D3E6]">{counts.silver}</b> silver
          </span>
          <span>
            <b className="text-[#E5AE7C]">{counts.bronze}</b> bronze
          </span>
        </span>
      </span>
      <ChevronIcon
        direction="right"
        className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/** The way into Word of the Day, saying whether today's word is still waiting. */
function WordTile({ word }: { word: WordOfTheDay }) {
  const today = word.today;
  const { knew, missed, streak } = word.record;
  const waiting = today !== null && today.result === null;

  let headline = "Unlocks when you learn your first word";
  if (today?.result === "knew") headline = `You knew “${today.front}”`;
  else if (today?.result === "missed") headline = `You missed “${today.front}”`;
  else if (today) headline = "A word you learned is waiting";

  return (
    <Link
      href="/word"
      className={`anim-rise group flex items-center gap-4 rounded-3xl border p-4 transition active:scale-[0.99] sm:p-5 ${
        waiting
          ? "border-[#5c4a14] bg-[#272010] hover:bg-[#2e2612]"
          : "border-transparent bg-surface-raised hover:bg-surface-high"
      }`}
    >
      <span
        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
          waiting ? "anim-pulse bg-gold text-paper-ink" : "bg-surface-high text-gold"
        }`}
      >
        <SunIcon className="h-8 w-8" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold tracking-wide text-gold uppercase">
          Word of the Day
        </span>
        <span className="block truncate text-lg font-extrabold">{headline}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-ink-muted">
          <span>
            <b className="text-good">{knew}</b> knew
          </span>
          <span>
            <b className="text-again">{missed}</b> missed
          </span>
          {streak > 0 && (
            <span className="flex items-center gap-1 font-bold text-flame">
              <FlameIcon className="h-3.5 w-3.5" />
              {streak} in a row
            </span>
          )}
        </span>
      </span>
      <ChevronIcon direction="right" className="h-5 w-5 shrink-0 text-ink-muted transition group-hover:translate-x-0.5" />
    </Link>
  );
}

/** What buying freezes now would do for a broken streak. */
function repairLine(repair: { missed: number; streak: number }, held: number) {
  const need = repair.missed - held;
  const missed = repair.missed === 1 ? "You missed yesterday." : `You missed the last ${repair.missed} days.`;
  const buy = need > 1 ? `${need} freezes` : held > 0 ? "one more freeze" : "a freeze";
  const them = repair.missed === 1 ? "it" : "them";
  return `${missed} Buy ${buy} now to cover ${them} and get your ${repair.streak}-day streak back.`;
}

function DeckTile({ deck, delay }: { deck: DeckSummary; delay: number }) {
  const due = deck.dueNew + deck.dueLearning + deck.dueReview;
  const mastered = deck.dueReview + deck.scheduled;
  const total = Math.max(1, deck.totalCards);
  const small =
    "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#efeafe] px-3 text-sm font-bold text-[#3c3660] transition hover:bg-[#e4dcfd] active:scale-[0.97]";

  return (
    <li
      className="anim-rise flex min-w-0 flex-col gap-4 rounded-3xl bg-paper p-5 text-paper-ink"
      style={{ animationDelay: `${Math.min(delay, 6) * 60}ms` }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={`/decks/${deck.id}`}
            className="text-xl font-extrabold tracking-tight underline-offset-4 hover:underline"
          >
            {deck.name}
          </Link>
          <p className="mt-0.5 truncate text-sm text-paper-muted">
            {deck.description || cardCountLabel(deck.totalCards, deck.maxCards)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {due > 0 && (
            <span className="rounded-full bg-[#ffe0e5] px-2.5 py-1 text-xs font-extrabold text-[#a8203a]">
              {due} due
            </span>
          )}
          <Link
            href={`/decks/${deck.id}`}
            aria-label={`Manage ${deck.name}`}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-paper-muted transition hover:bg-[#efeafe] hover:text-paper-ink"
          >
            <GearIcon className="h-5 w-5" />
          </Link>
        </div>
      </div>

      {deck.totalCards > 0 && (
        <div className="space-y-1.5">
          <div className="flex h-2.5 gap-[3px] overflow-hidden rounded-full" aria-hidden="true">
            <div className="bg-[#0b8a5a]" style={{ flex: mastered / total }} />
            <div className="bg-[#d42f4f]" style={{ flex: deck.dueLearning / total }} />
            <div className="bg-[#2463d6]" style={{ flex: deck.dueNew / total }} />
            <div className="bg-[#8b7be0]" style={{ flex: deck.toLearn / total }} />
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-paper-muted">
            <span>
              <b className="text-[#0b6a45]">{mastered}</b> learned
            </span>
            <span>
              <b className="text-[#a8203a]">{deck.dueLearning}</b> learning
            </span>
            <span>
              <b className="text-[#1f4fb0]">{deck.dueNew}</b> new
            </span>
            {deck.toLearn > 0 && (
              <span>
                <b className="text-[#5b4bb0]">{deck.toLearn}</b> to learn
              </span>
            )}
          </p>
        </div>
      )}

      {due > 0 ? (
        <Link
          href={`/decks/${deck.id}/review`}
          className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-2xl bg-paper-ink text-lg font-extrabold text-gold transition active:scale-[0.98]"
        >
          <PlayIcon className="h-5 w-5" />
          Play {due} {due === 1 ? "card" : "cards"}
        </Link>
      ) : deck.toLearn > 0 ? (
        <Link
          href="/learn"
          className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-2xl bg-[#d5f7e8] text-base font-extrabold text-[#0b6a45] transition hover:bg-[#c2f1dc] active:scale-[0.98]"
        >
          <LearnIcon className="h-5 w-5" />
          {deck.toLearn} waiting in Learn
        </Link>
      ) : (
        <p className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-[#d5f7e8] text-base font-extrabold text-[#0b6a45]">
          <CheckIcon className="h-5 w-5" />
          {deck.totalCards === 0 ? "Add cards to start" : "All caught up"}
        </p>
      )}

      {deck.totalCards > 0 && (
        <div className="flex gap-2">
          <Link href={`/decks/${deck.id}/practice`} className={small}>
            <SwapIcon className="h-4 w-4" />
            Practice
          </Link>
          {deck.totalCards >= MIN_BLITZ_CARDS && (
            <Link href={`/decks/${deck.id}/blitz`} className={small}>
              <BoltIcon className="h-4 w-4 text-[#c27a00]" />
              Blitz
              {deck.blitzBest > 0 && (
                <span className="font-semibold text-paper-muted">
                  {deck.blitzBest.toLocaleString("en-US")}
                </span>
              )}
            </Link>
          )}
        </div>
      )}
    </li>
  );
}
