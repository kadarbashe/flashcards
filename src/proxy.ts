import { clerkMiddleware } from "@clerk/nextjs/server";

/**
 * Lets Clerk read the session on every request. It decides nothing about
 * access.
 *
 * This is `proxy.ts`, not `middleware.ts`: Next 16 renamed the file
 * convention, and a `middleware.ts` in this version silently does nothing.
 *
 * The checks live next to the data instead. Every private page, Route Handler
 * and Server Action calls `currentUserId()` (src/lib/current-user.ts) and
 * refuses when nobody is signed in. A gate that lives only here would be one
 * matcher mistake away from being no gate at all, and Server Actions are
 * reached by id, not by a path the matcher sees.
 *
 * The routes that never have a session check their own secrets: /api/decks
 * the x-api-key header, /api/cron the CRON_SECRET.
 */
export default clerkMiddleware();

export const config = {
  matcher: [
    // Everything except Next internals and static files (the manifest, the
    // service worker and the icons among them).
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always on API routes, or `auth()` has no session there.
    "/(api|trpc)(.*)",
  ],
};
