/**
 * Streak freezes: bought with XP and spent on days that ended without the
 * goal, so the streak survives them. One held ahead of time is spent as soon
 * as such a day ends; one bought the day after a miss repairs it.
 *
 * Pure rules only, so they can be tested directly. Storing and buying live in
 * `streak-freeze-db.ts`.
 */

import { previousDay } from "@/lib/game";

/** What one freeze costs, in XP. */
export const FREEZE_COST = 2000;

/** How many freezes can wait at once. */
export const MAX_FREEZES = 2;

/** A freeze not used yet, and the day it was bought on the player's calendar. */
export interface HeldFreeze {
  id: string;
  boughtDay: string;
}

export interface FreezeUse {
  id: string;
  /** The missed day it covers. */
  day: string;
}

/**
 * The days missed since the streak was last kept, oldest first: the gap that
 * freezes can still close. Today is left out, as it is not over.
 *
 * Empty when nothing was missed, and when more than `limit` days were: the
 * streak is then gone whatever is spent on it. Having no streak at all counts
 * as too long a gap, as the walk back never finds a kept day.
 */
export function openGap(input: {
  counts: ReadonlyMap<string, number>;
  goal: number;
  today: string;
  frozen: ReadonlySet<string>;
  limit: number;
}): string[] {
  const { counts, goal, today, frozen, limit } = input;
  const kept = (day: string) => (counts.get(day) ?? 0) >= goal || frozen.has(day);

  const missed: string[] = [];
  for (let day = previousDay(today); !kept(day); day = previousDay(day)) {
    missed.push(day);
    if (missed.length > limit) return [];
  }
  return missed.reverse();
}

/**
 * Which held freezes to spend now, and on which missed days.
 *
 * The days missed since the streak was last kept are covered all together or
 * not at all: when the freezes held cannot cover every one of them, the streak
 * is gone either way, so they are kept for the next one. Any held freeze can
 * cover any of those days, including ones missed before it was bought, which
 * is how a freeze bought after a miss repairs it.
 */
export function planFreezes(input: {
  counts: ReadonlyMap<string, number>;
  goal: number;
  today: string;
  frozen: ReadonlySet<string>;
  held: readonly HeldFreeze[];
}): FreezeUse[] {
  const { held, ...rest } = input;
  const missed = openGap({ ...rest, limit: held.length });

  // The oldest freeze goes first, so the order they were bought in decides
  // which one ends up on which day.
  const free = [...held].sort((a, b) => a.boughtDay.localeCompare(b.boughtDay) || a.id.localeCompare(b.id));
  return missed.map((day, index) => ({ id: free[index].id, day }));
}

/** Why a freeze cannot be bought right now, or null when it can. */
export function cannotBuy(held: number, xpToSpend: number): string | null {
  if (held >= MAX_FREEZES) return `You already hold ${MAX_FREEZES} freezes, the most you can.`;
  if (xpToSpend < FREEZE_COST) {
    return `A freeze costs ${FREEZE_COST.toLocaleString("en-US")} XP. You have ${xpToSpend.toLocaleString("en-US")}.`;
  }
  return null;
}
