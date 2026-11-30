# Clerk holds the account, and no document names a user

The app has one owner. Sign-in moved from Auth.js, with the owner's email and bcrypt hash in environment variables, to Clerk, with sign-ups set to `restricted` so nobody can make a second account. Clerk is the only record of that account: there is no user table, and no document in MongoDB carries a user id. The profile is still the single document keyed `"owner"`. A local copy of the user would be a second source of truth to keep in sync with Clerk, and a `userId` on every deck and card would scope data for users who cannot exist.

## Rules that follow from it

- `currentUserId()` (src/lib/current-user.ts) returns `(await auth()).userId` and is the only way server code learns who is signed in. Nothing reads a user id from a request body, query string or header.
- Every private page, Route Handler and Server Action calls it and refuses on `null`: pages show the sign-in screen, handlers answer 401, actions throw. `src/proxy.ts` is a bare `clerkMiddleware()` that decides nothing about access, because Server Actions are reached by id and a matcher mistake would open a route.
- Two routes never have a session and keep their own secrets: `/api/decks` checks the `x-api-key` header (`FLASHCARDS_API_KEY`) so Postman imports keep working, and `/api/cron` checks `CRON_SECRET`, which Vercel Cron sends. Clerk's API-keys tab is hidden because nothing accepts those keys.
- With no custom domain, the Clerk development instance also serves the live app on `*.vercel.app`. A production instance needs a domain the owner controls.

## Considered options

- **A `userId` on every document, as a multi-user app would have.** Rejected while sign-ups are restricted to one person. Opening sign-ups means adding it to every collection and every query, and moving the owner's data to their Clerk id.
- **Clerk API keys for `/api/decks`.** Rejected to keep existing Postman setups unchanged. Switching means checking `auth({ acceptsToken: "api_key" })` there and showing the API-keys tab again.

## Consequences

Anyone who can sign in to the Clerk instance sees all the data. That holds only because sign-ups are restricted, so that Clerk setting is now part of the app's security: turning sign-ups back on without first adding per-user data would hand a new sign-up the owner's cards.
