import { ProgressView } from "@/components/progress-view";
import { SchedulerPanel } from "@/components/scheduler-panel";
import { SetupNotice } from "@/components/setup-notice";
import { SignInScreen } from "@/components/sign-in-screen";
import { currentUserId } from "@/lib/current-user";
import { FILL_BUDGET_MS, fillFsrs, getFsrsComparison, type FsrsComparison } from "@/lib/fsrs-db";
import { getProgress, type ProgressPage } from "@/lib/progress-db";
import { requestTimeZone } from "@/lib/request-time-zone";

/** Due dates and answers change all day, so the page is never prerendered. */
export const dynamic = "force-dynamic";

export default async function Progress() {
  if ((await currentUserId()) === null) return <SignInScreen />;

  const timeZone = await requestTimeZone();
  const now = new Date();
  let page: ProgressPage;
  let comparison: FsrsComparison;
  try {
    // FSRS catches up on cards answered before it ran, so the comparison
    // covers your past answers too. A failure leaves them for the next visit.
    await fillFsrs(FILL_BUDGET_MS, now).catch((error: unknown) => console.error("FSRS could not catch up.", error));
    [page, comparison] = await Promise.all([getProgress(timeZone, now), getFsrsComparison(now)]);
  } catch (error) {
    return <SetupNotice error={error} />;
  }

  return (
    <ProgressView page={page}>
      <SchedulerPanel comparison={comparison} />
    </ProgressView>
  );
}
