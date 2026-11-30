import { ProgressView } from "@/components/progress-view";
import { SetupNotice } from "@/components/setup-notice";
import { SignInScreen } from "@/components/sign-in-screen";
import { currentUserId } from "@/lib/current-user";
import { getProgress, type ProgressPage } from "@/lib/progress-db";
import { requestTimeZone } from "@/lib/request-time-zone";

/** Due dates and answers change all day, so the page is never prerendered. */
export const dynamic = "force-dynamic";

export default async function Progress() {
  if ((await currentUserId()) === null) return <SignInScreen />;

  const timeZone = await requestTimeZone();
  let page: ProgressPage;
  try {
    page = await getProgress(timeZone);
  } catch (error) {
    return <SetupNotice error={error} />;
  }

  return <ProgressView page={page} />;
}
