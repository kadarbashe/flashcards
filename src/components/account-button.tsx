"use client";

import { UserButton, useAuth, useClerk } from "@clerk/nextjs";
import { usePathname } from "next/navigation";

import { AlbumIcon, ChartIcon, HelpIcon, UserIcon } from "@/components/icons";
import { showsPhoneChrome } from "@/components/tab-bar";
import { primaryButton } from "@/components/ui";

/**
 * The account button's outline. The signed-out pill and Clerk's own trigger
 * both use it, so nothing moves when Clerk loads and swaps one for the other.
 * On phones it is just the round avatar; from `sm` up the name sits beside it.
 */
const pill =
  "inline-flex h-10 items-center gap-2 rounded-full border border-border-subtle bg-ground/75 p-1 text-sm font-bold text-ink-muted backdrop-blur-md transition hover:text-ink sm:pl-3";

/**
 * Who you are, in the top right: your name and avatar with a menu when signed
 * in, a "Sign in" pill otherwise. The pill also shows while Clerk is still
 * loading, since until then nobody can tell.
 */
export function AccountButton({ className = "" }: { className?: string }) {
  const { isLoaded, isSignedIn } = useAuth();
  const clerk = useClerk();

  if (!isLoaded || !isSignedIn) {
    return (
      <button
        type="button"
        onClick={() => clerk.openSignIn()}
        // The words hide on phones, leaving only the icon.
        aria-label="Sign in"
        className={`${pill} ${className}`}
      >
        <span className="hidden sm:inline">Sign in</span>
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-high">
          <UserIcon className="h-5 w-5" />
        </span>
      </button>
    );
  }

  return (
    <div className={`flex ${className}`}>
      <UserButton
        showName
        // The app's own API checks its x-api-key header, not Clerk API keys,
        // so a tab for making them would make keys nothing accepts.
        userProfileProps={{ apiKeysProps: { hide: true } }}
        appearance={{
          elements: {
            userButtonTrigger: `${pill} focus:shadow-none`,
            userButtonBox: "gap-2",
            userButtonOuterIdentifier: "hidden p-0 text-sm font-bold text-inherit sm:block",
            userButtonAvatarBox: "h-8 w-8",
          },
        }}
      >
        <UserButton.MenuItems>
          <UserButton.Link label="Your week" labelIcon={<ChartIcon className="h-4 w-4" />} href="/recap" />
          <UserButton.Link label="Collection" labelIcon={<AlbumIcon className="h-4 w-4" />} href="/collection" />
          <UserButton.Link label="How to play" labelIcon={<HelpIcon className="h-4 w-4" />} href="/help" />
          <UserButton.Action label="manageAccount" />
          <UserButton.Action label="signOut" />
        </UserButton.MenuItems>
      </UserButton>
    </div>
  );
}

/**
 * The account button on phones, where the header is hidden: fixed in the top
 * right, and gone on the full-screen games like the tab bar.
 */
export function PhoneAccountButton() {
  const pathname = usePathname();
  if (!showsPhoneChrome(pathname)) return null;

  return (
    <AccountButton className="fixed top-[calc(env(safe-area-inset-top)+0.75rem)] right-[max(1rem,env(safe-area-inset-right))] z-40 md:hidden" />
  );
}

/** The big "Sign in" on a private page seen signed out. Opens Clerk's modal. */
export function SignInCallToAction() {
  const clerk = useClerk();
  return (
    <button type="button" onClick={() => clerk.openSignIn()} className={`${primaryButton} w-full`}>
      Sign in
    </button>
  );
}
