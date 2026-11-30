import { SchedulerSwitch } from "@/components/scheduler-switch";
import { panel } from "@/components/ui";
import type { FsrsComparison } from "@/lib/fsrs-db";
import { COMPARE_DAYS, FORECAST_DAYS, MIN_JUDGED, fitOf, percent, type Fit } from "@/lib/progress";

const READING: Record<Fit, string> = {
  fits: "Its predictions match what you remember, so it should keep you close to the rate you pick.",
  cautious:
    "You remember more than it predicts, so it would bring cards back sooner than they need. Its default settings were fitted to other people's reviews, and your cards stick better than theirs.",
  optimistic:
    "You forget more than it predicts, so it would leave cards too long and you would remember less than the rate you pick. Its default settings were fitted to other people's reviews, not yours.",
};

function days(value: number): string {
  const rounded = Math.round(value);
  return `${rounded.toLocaleString("en-US")} ${rounded === 1 ? "day" : "days"}`;
}

/**
 * SM-2 against FSRS on your own answers, and the switch between them. FSRS
 * reads every answer whichever sets the dates, so this fills in before any
 * switch is made.
 */
export function SchedulerPanel({ comparison }: { comparison: FsrsComparison }) {
  const { judged, expected, remembered, ratio, workload } = comparison;
  const fit = fitOf(comparison);
  const inCharge = comparison.scheduler === "fsrs";

  return (
    <section className={`${panel} space-y-4`} aria-labelledby="schedulers">
      <div>
        <h2 id="schedulers" className="text-lg font-extrabold">
          SM-2 or FSRS
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          {inCharge
            ? `FSRS sets your review dates, aiming for ${percent(comparison.retention)}. SM-2 still reads every answer, so switching back loses nothing.`
            : "SM-2 sets your review dates. FSRS reads every answer too and moves nothing, so you can see how it does on your own answers before you switch."}
        </p>
      </div>

      {expected === null || remembered === null ? (
        <p className="rounded-2xl bg-surface-high px-4 py-3 text-sm text-ink-muted">
          FSRS hasn&apos;t had a graduated card come back yet. Its first predictions come with your next reviews.
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2.5">
            <StatTile
              value={percent(remembered)}
              label="You remembered"
              detail={`${judged.toLocaleString("en-US")} ${judged === 1 ? "answer" : "answers"} on graduated cards, last ${COMPARE_DAYS} days`}
            />
            <StatTile value={percent(expected)} label="FSRS expected" detail="Its prediction just before each one" />
            {ratio !== null && comparison.sm2Days !== null && comparison.fsrsDays !== null && (
              <StatTile
                value={`${ratio.toLocaleString("en-US", { maximumFractionDigits: 1 })}×`}
                label="FSRS's intervals"
                detail={`SM-2's after a pass, at the median: ${days(comparison.fsrsDays)} against ${days(comparison.sm2Days)}`}
              />
            )}
            {workload && workload.cards > 0 && (
              <StatTile
                value={workload.fsrs.toLocaleString("en-US")}
                label={`Due in ${FORECAST_DAYS} days with FSRS`}
                detail={`${workload.sm2.toLocaleString("en-US")} with SM-2`}
              />
            )}
          </dl>
          <p className="text-sm text-ink-muted">
            {fit === null
              ? `That's ${judged.toLocaleString("en-US")} ${judged === 1 ? "answer" : "answers"} so far. Give it about ${MIN_JUDGED} before reading much into the gap: below that it's mostly chance.`
              : READING[fit]}
          </p>
        </>
      )}

      {comparison.pending > 0 && (
        <p className="text-sm text-ink-muted">
          FSRS is still catching up on {comparison.pending.toLocaleString("en-US")}{" "}
          {comparison.pending === 1 ? "card" : "cards"} answered before it ran. More fill in each time you open
          this page.
        </p>
      )}

      <SchedulerSwitch scheduler={comparison.scheduler} retention={comparison.retention} />
    </section>
  );
}

/** A tile left alone on the last row takes the whole row. */
function StatTile({ value, label, detail }: { value: string; label: string; detail: string }) {
  return (
    <div className="rounded-2xl bg-surface-high px-4 py-3.5 [&:last-child:nth-child(odd)]:col-span-2">
      <dd className="text-3xl leading-none font-extrabold">{value}</dd>
      <dt className="mt-1.5 text-xs font-semibold text-ink-muted">
        {label}
        <span className="block font-normal">{detail}</span>
      </dt>
    </div>
  );
}
