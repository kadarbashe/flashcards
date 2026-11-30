import { LearnSession } from "@/components/learn-session";
import { SetupNotice } from "@/components/setup-notice";
import { SignInScreen } from "@/components/sign-in-screen";
import { currentUserId } from "@/lib/current-user";
import { getLearnScreen, type LearnScreen } from "@/lib/learn-db";
import { aiVoiceReady } from "@/lib/pronunciation";
import { requestTimeZone } from "@/lib/request-time-zone";

/** Today's words depend on the date and are picked on the first visit, so the page is never prerendered. */
export const dynamic = "force-dynamic";

export default async function LearnPage() {
  if ((await currentUserId()) === null) return <SignInScreen />;

  const timeZone = await requestTimeZone();

  let data: LearnScreen;
  try {
    data = await getLearnScreen(timeZone);
  } catch (error) {
    return <SetupNotice error={error} />;
  }

  return <LearnSession initial={data} aiReady={Boolean(process.env.GEMINI_API_KEY)} aiVoice={aiVoiceReady()} />;
}
