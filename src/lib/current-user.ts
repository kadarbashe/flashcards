import { auth } from "@clerk/nextjs/server";

/**
 * Who is asking: the signed-in person's Clerk user id, or `null`.
 *
 * This is the only way server code learns who is signed in. Every private
 * page, Route Handler and Server Action calls it and refuses on `null`. A user
 * id never comes from a request body, a query string or a header the browser
 * controls. See docs/adr/0001-clerk-holds-the-account.md.
 */
export async function currentUserId(): Promise<string | null> {
  return (await auth()).userId;
}
