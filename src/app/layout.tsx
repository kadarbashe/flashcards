import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import Link from "next/link";

import { AccountButton, PhoneAccountButton } from "@/components/account-button";
import { HelpIcon, HomeIcon, LogoMark } from "@/components/icons";
import { PwaSetup } from "@/components/pwa";
import { SoundMenu } from "@/components/sound-menu";
import { TabBar } from "@/components/tab-bar";
import { currentUserId } from "@/lib/current-user";

import "./globals.css";

/**
 * Self-hosted by `next/font`, so there is no request to Google at runtime and
 * no layout shift. One variable family covers body text and the big numbers.
 */
const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
  axes: ["opsz"],
});

export const metadata: Metadata = {
  title: "Flashcards",
  description: "Spaced-repetition flashcards you play like a game.",
  applicationName: "Flashcards",
  // iPhone reads these when the app is added to the home screen.
  appleWebApp: { capable: true, title: "Flashcards", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#0F0D1A",
  colorScheme: "dark",
  // Lets the page run under the notch; the header and main pad themselves back
  // in with the safe-area insets.
  viewportFit: "cover",
};

/**
 * The header's right side: navigation when signed in, then the account button
 * either way. This only decides what to show; each page checks the session for
 * itself, because a layout does not re-render on every navigation.
 */
async function SessionControls() {
  const signedIn = (await currentUserId()) !== null;

  const navLink =
    "inline-flex h-10 items-center gap-2 rounded-full px-3 text-sm font-bold text-ink-muted transition hover:bg-surface-raised hover:text-ink";

  return (
    <nav className="flex items-center gap-1" aria-label="Main">
      {signedIn && (
        <>
          <Link href="/" className={navLink}>
            <HomeIcon className="h-5 w-5" />
            <span className="hidden sm:inline">Home</span>
          </Link>
          <Link href="/help" className={navLink}>
            <HelpIcon className="h-5 w-5" />
            <span className="hidden sm:inline">How to play</span>
          </Link>
          <SoundMenu />
        </>
      )}
      <AccountButton className="ml-1" />
    </nav>
  );
}

/** The phone tab bar, for signed-in people only, like the header's links. */
async function PhoneTabs() {
  return (await currentUserId()) !== null ? <TabBar /> : null;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={display.variable}>
      <body className="min-h-dvh font-sans">
        {/* The shadcn theme reads the variables globals.css maps to the app's colours. */}
        <ClerkProvider
          appearance={{
            theme: shadcn,
            // Clerk's own styles go in this layer, which globals.css puts
            // below Tailwind's utilities, so the classes below win.
            cssLayerName: "clerk",
            // The theme draws these borders in the text colour unless told otherwise.
            elements: { cardBox: "border-border-subtle", popoverBox: "border-border-subtle" },
          }}
        >
          <PwaSetup />
          {/* Phones get the tab bar at the bottom instead, leaving the top for the page. */}
          <header className="sticky top-0 z-30 hidden border-b border-white/5 bg-ground/75 pt-[env(safe-area-inset-top)] backdrop-blur-md md:block">
            <div className="mx-auto flex max-w-6xl wide:max-w-none items-center justify-between gap-3 px-[max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] py-2.5 sm:px-[max(1.5rem,env(safe-area-inset-left),env(safe-area-inset-right))]">
              <Link href="/" className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
                <LogoMark className="h-8 w-8" />
                Flashcards
              </Link>
              <SessionControls />
            </div>
          </header>
          {/*
           * A video (a `data-wide` page) runs edge to edge on phones, with just
           * a little room at the top. Its top padding is marked important
           * because the `tabbar:` padding would otherwise win.
           */}
          <main className="mx-auto max-w-6xl wide:max-w-none px-[max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] pt-[calc(env(safe-area-inset-top)+1.25rem)] pb-[calc(env(safe-area-inset-bottom)+2.5rem)] sm:px-[max(1.5rem,env(safe-area-inset-left),env(safe-area-inset-right))] md:pt-8 max-md:tabbar:pt-[calc(env(safe-area-inset-top)+4rem)] max-md:tabbar:pb-[calc(env(safe-area-inset-bottom)+6.75rem)] max-md:wide:px-[max(env(safe-area-inset-left),env(safe-area-inset-right))] max-md:wide:pt-[calc(env(safe-area-inset-top)+0.75rem)]!">
            {children}
          </main>
          <PhoneTabs />
          <PhoneAccountButton />
        </ClerkProvider>
      </body>
    </html>
  );
}
