import { currentUserId } from "@/lib/current-user";

/**
 * Refuse to go on unless someone is signed in.
 *
 * Server Actions are POST endpoints. They are reachable directly, with no page
 * ever rendered, and the proxy in front of the app checks nothing. Each action
 * calls this first, which puts the check next to the write it is guarding.
 */
export async function requireSession(): Promise<void> {
  if ((await currentUserId()) === null) {
    throw new Error("You need to sign in to do that.");
  }
}
