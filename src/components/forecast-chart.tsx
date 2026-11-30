"use client";

import { useRef, useState } from "react";

import { formatDay } from "@/lib/game";
import type { Forecast } from "@/lib/progress";

/** The bars' blue: the reference palette's dark-mode slot 1, checked against the panel. */
const BAR = "#3987e5";
/** The bar being read, a lighter step of the same blue. */
const BAR_ON = "#86b6ef";
const PLOT_HEIGHT = 140;

/** "7 Dec", for the axis under the bars. */
function shortDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** A round top for the axis that halves cleanly: 2, 4, 6, 8, 10, 20, 40... */
export function axisTop(max: number): number {
  for (let scale = 1; ; scale *= 10) {
    for (const step of [2, 4, 6, 8, 10]) {
      if (step * scale >= max) return step * scale;
    }
  }
}

function cards(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "card" : "cards"}`;
}

/**
 * Cards due per day for the next 30 days, as columns. Point at a column, tap
 * it, or use the arrow keys, and the line above says its day and count. A
 * table of every day sits under it.
 */
export function ForecastChart({ forecast }: { forecast: Forecast }) {
  const { days } = forecast;
  const [selected, setSelected] = useState(0);
  const plot = useRef<HTMLDivElement>(null);
  const top = axisTop(Math.max(...days.map((day) => day.count)));
  const current = days[selected] ?? days[0];

  function pick(clientX: number) {
    const box = plot.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const index = Math.floor(((clientX - box.left) / box.width) * days.length);
    setSelected(Math.min(days.length - 1, Math.max(0, index)));
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      setSelected((index) => Math.min(days.length - 1, Math.max(0, index + step)));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setSelected(event.key === "Home" ? 0 : days.length - 1);
    }
  }

  return (
    <figure className="space-y-2">
      <p className="text-sm text-ink-muted">
        <b className="text-base text-ink">{cards(current.count)}</b>{" "}
        {selected === 0 ? "today" : `on ${formatDay(current.day)}`}
        {selected === 0 && forecast.overdue > 0 && `, ${forecast.overdue.toLocaleString("en-US")} of them overdue`}
      </p>

      <div className="flex gap-2">
        {/* The axis: three round values, the hairlines across the plot line up with them. */}
        <div className="relative w-7 shrink-0 text-right text-[11px] text-ink-muted tabular-nums" style={{ height: PLOT_HEIGHT }} aria-hidden="true">
          {[top, top / 2, 0].map((value) => (
            <span key={value} className="absolute right-0 -translate-y-1/2" style={{ top: PLOT_HEIGHT * (1 - value / top) }}>
              {value.toLocaleString("en-US")}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div
            ref={plot}
            role="slider"
            tabIndex={0}
            aria-label={`Cards due each day for the next ${days.length} days`}
            aria-valuemin={0}
            aria-valuemax={days.length - 1}
            aria-valuenow={selected}
            aria-valuetext={`${cards(current.count)} ${selected === 0 ? "today" : `on ${formatDay(current.day)}`}`}
            onKeyDown={onKeyDown}
            onPointerMove={(event) => pick(event.clientX)}
            onPointerDown={(event) => pick(event.clientX)}
            className="relative flex cursor-crosshair touch-pan-y items-end rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-4 focus-visible:ring-offset-surface-raised"
            style={{ height: PLOT_HEIGHT }}
          >
            {[0, 0.5, 1].map((share) => (
              <span
                key={share}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 h-px bg-border-subtle"
                style={{ top: share === 1 ? PLOT_HEIGHT - 1 : PLOT_HEIGHT * share }}
              />
            ))}
            {days.map((day, index) => (
              <div key={day.day} className="relative flex h-full flex-1 items-end justify-center px-px">
                {day.count > 0 && (
                  <span
                    className="block w-full max-w-6 rounded-t-[4px] transition-colors"
                    style={{
                      height: Math.max(2, (day.count / top) * PLOT_HEIGHT),
                      background: index === selected ? BAR_ON : BAR,
                    }}
                  />
                )}
              </div>
            ))}
          </div>

          <div className="relative mt-1.5 h-4 text-[11px] text-ink-muted" aria-hidden="true">
            {/* Today, then a week, two and three on, each under its column. */}
            {[0, 7, 14, 21]
              .filter((index) => index < days.length)
              .map((index) => (
                <span
                  key={days[index].day}
                  className={`absolute whitespace-nowrap ${index === 0 ? "" : "-translate-x-1/2"}`}
                  style={{ left: index === 0 ? 0 : `${((index + 0.5) / days.length) * 100}%` }}
                >
                  {index === 0 ? "Today" : shortDay(days[index].day)}
                </span>
              ))}
          </div>
        </div>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer font-bold text-ink-muted hover:text-ink">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead>
            <tr className="text-xs text-ink-muted">
              <th className="py-1 font-semibold">Day</th>
              <th className="py-1 text-right font-semibold">Cards due</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {days.map((day, index) => (
              <tr key={day.day} className="border-t border-border-subtle">
                <td className="py-1">{index === 0 ? `Today, ${formatDay(day.day)}` : formatDay(day.day)}</td>
                <td className="py-1 text-right">{day.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
