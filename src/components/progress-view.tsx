import Link from "next/link";

import { ForecastChart } from "@/components/forecast-chart";
import { ArrowIcon } from "@/components/icons";
import { HEAT } from "@/components/heat";
import { StudyCalendar } from "@/components/study-calendar";
import { iconButton, panel } from "@/components/ui";
import { formatDay } from "@/lib/game";
import {
  FORECAST_DAYS,
  HEATMAP_WEEKS,
  MATURE_DAYS,
  percent,
  RETENTION_DAYS,
  TYPICAL_RETENTION,
  type HeatLevel,
  type RetentionGroup,
} from "@/lib/progress";
import type { ProgressPage } from "@/lib/progress-db";

/** The progress page: reviews coming up, how much sticks, and the days you studied. */
export function ProgressView({ page, children }: { page: ProgressPage; children?: React.ReactNode }) {
  const { forecast, retention, heatmap } = page;
  const lastDay = forecast.days[forecast.days.length - 1]?.day ?? page.today;

  return (
    <div className="mx-auto max-w-lg space-y-5">
      <div className="flex items-center gap-2.5">
        <Link href="/" className={iconButton} aria-label="Back to home">
          <ArrowIcon direction="left" className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl leading-tight font-extrabold tracking-tight">Progress</h1>
          <p className="truncate text-sm text-ink-muted">What&apos;s coming up, and how much sticks</p>
        </div>
      </div>

      <section className={`${panel} space-y-4`} aria-labelledby="ahead">
        <div>
          <h2 id="ahead" className="text-lg font-extrabold">
            Coming up
          </h2>
          <p className="mt-1 text-5xl leading-none font-extrabold tracking-tight">
            {forecast.week.toLocaleString("en-US")}
          </p>
          <p className="mt-1.5 text-sm text-ink-muted">
            {forecast.week === 1 ? "card" : "cards"} due in the next 7 days
            {forecast.busiest && (
              <>
                . The heaviest day is <b className="text-ink">{formatDay(forecast.busiest.day)}</b>, with{" "}
                {forecast.busiest.count.toLocaleString("en-US")}.
              </>
            )}
          </p>
        </div>

        {forecast.busiest ? (
          <ForecastChart forecast={forecast} />
        ) : (
          <p className="rounded-2xl bg-surface-high px-4 py-3 text-sm text-ink-muted">
            Nothing is due in the next {FORECAST_DAYS} days.
          </p>
        )}

        <ul className="space-y-1 text-sm text-ink-muted">
          {forecast.later > 0 && (
            <li>
              {forecast.later.toLocaleString("en-US")} more {forecast.later === 1 ? "card is" : "cards are"} due after{" "}
              {formatDay(lastDay)}.
            </li>
          )}
          {page.toLearn > 0 && (
            <li>
              {page.toLearn.toLocaleString("en-US")} {page.toLearn === 1 ? "word waits" : "words wait"} in Learn and{" "}
              {page.toLearn === 1 ? "isn't" : "aren't"} counted here. Each word you finish there is due the next day.
            </li>
          )}
        </ul>
      </section>

      <section className={`${panel} space-y-4`} aria-labelledby="sticks">
        <div>
          <h2 id="sticks" className="text-lg font-extrabold">
            How much sticks
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Graduated cards you still knew when they came back, over the last {RETENTION_DAYS} days: every answer but
            Again.
          </p>
        </div>

        {retention.all.rate === null ? (
          <p className="rounded-2xl bg-surface-high px-4 py-3 text-sm text-ink-muted">
            No graduated cards have come back in the last {RETENTION_DAYS} days yet.
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <RetentionTile label="All of them" group={retention.all} />
              <RetentionTile label={`Under ${MATURE_DAYS / 7} weeks apart`} group={retention.young} />
              <RetentionTile label={`${MATURE_DAYS / 7} weeks apart or more`} group={retention.mature} />
            </dl>
            <p className="text-sm text-ink-muted">
              Most spaced-repetition schedules aim for about {percent(TYPICAL_RETENTION)}. Well above that, cards
              could wait longer between reviews. Well below it, they come back after you have already forgotten them.
            </p>
          </>
        )}
      </section>

      {children}

      <section className={`${panel} space-y-4`} aria-labelledby="studied">
        <div>
          <h2 id="studied" className="text-lg font-extrabold">
            Days you studied
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            {heatmap.studied.toLocaleString("en-US")} {heatmap.studied === 1 ? "day" : "days"} with reviews in the
            last {HEATMAP_WEEKS} weeks, {heatmap.onGoal.toLocaleString("en-US")} of them on your goal of {page.goal}.
            {" "}
            {heatmap.answers.toLocaleString("en-US")} {heatmap.answers === 1 ? "answer" : "answers"} in all.
          </p>
        </div>
        <StudyCalendar heatmap={heatmap} today={page.today} goal={page.goal} />
        <HeatLegend goal={page.goal} />
      </section>
    </div>
  );
}

function RetentionTile({ label, group }: { label: string; group: RetentionGroup }) {
  return (
    <div className="rounded-2xl bg-surface-high px-4 py-3.5">
      <dd className="text-3xl leading-none font-extrabold">{group.rate === null ? "–" : percent(group.rate)}</dd>
      <dt className="mt-1.5 text-xs font-semibold text-ink-muted">
        {label}
        <span className="block font-normal tabular-nums">
          {group.passed.toLocaleString("en-US")} of {group.answered.toLocaleString("en-US")}{" "}
          {group.answered === 1 ? "answer" : "answers"}
        </span>
      </dt>
    </div>
  );
}

/** What each shade means, against the daily goal. */
function HeatLegend({ goal }: { goal: number }) {
  const half = Math.max(1, Math.ceil(goal / 2));
  const steps: { level: HeatLevel; text: string }[] = [
    { level: 0, text: "None" },
    { level: 1, text: `Under ${half}` },
    { level: 2, text: `Under ${goal}` },
    { level: 3, text: `${goal}+` },
    { level: 4, text: `${goal * 2}+` },
  ];
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted" aria-label="Shades, in cards a day">
      {steps.map((step) => (
        <li key={step.level} className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[3px]" style={{ background: HEAT[step.level] }} aria-hidden="true" />
          {step.text}
        </li>
      ))}
    </ul>
  );
}
