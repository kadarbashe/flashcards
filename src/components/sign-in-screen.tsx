import { SignInCallToAction } from "@/components/account-button";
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
      <SignInCallToAction />
    </div>
  );
}
