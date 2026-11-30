"use client";

import { SignIn } from "@clerk/nextjs";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { LogoMark } from "@/components/icons";

/**
 * What a private page shows to someone who is not signed in, in place of
 * anything it would have loaded. Each page checks for itself and returns this
 * before touching the database.
 */
export function SignInScreen() {
  return (
    <div className="mx-auto max-w-sm space-y-6 py-6 text-center sm:py-12">
      <div className="anim-rise">
        <LogoMark className="anim-pop-in mx-auto h-16 w-16" />
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight">Welcome back</h1>
        <p className="mt-1 text-ink-muted">Sign in to keep your streak going.</p>
      </div>
      <Suspense fallback={<FormPlaceholder />}>
        <SignInForm />
      </Suspense>
    </div>
  );
}

/**
 * Clerk's sign-in form, right on the page. Hash routing keeps its steps in the
 * URL's #, so it works on every private page without a sign-in route of its
 * own, and signing in leaves you on the page you asked for.
 */
function SignInForm() {
  const pathname = usePathname();
  // Clerk's own parameters, like the one-time __clerk_ticket of a sign-in
  // link, are spent by the time you land, so they stay behind.
  const params = new URLSearchParams(useSearchParams());
  for (const key of [...params.keys()]) if (key.startsWith("__clerk")) params.delete(key);
  const search = params.toString();

  return (
    <SignIn
      routing="hash"
      forceRedirectUrl={search ? `${pathname}?${search}` : pathname}
      fallback={<FormPlaceholder />}
      appearance={{
        elements: {
          rootBox: "w-full",
          cardBox: "w-full",
          // The page's own heading above already says what this is.
          header: "hidden",
        },
      }}
    />
  );
}

/** Holds the form's space while Clerk loads, so the page doesn't jump. */
function FormPlaceholder() {
  return <div aria-hidden className="h-90 w-full rounded-xl border border-border-subtle bg-surface-raised/60" />;
}
