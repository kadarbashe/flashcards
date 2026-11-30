"use client";

import { useState } from "react";

import { HEAT } from "@/components/heat";
import { formatDay } from "@/lib/game";
import type { Heatmap } from "@/lib/progress";

const ROWS = ["M", "", "W", "", "F", "", ""];

function monthOf(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/**
 * The last half year of study, a column a week, a square a day. Point at a
 * day, tap it, or move with the arrow keys, and the line above says what was
 * answered that day.
 */
export function StudyCalendar({ heatmap, today, goal }: { heatmap: Heatmap; today: string; goal: number }) {
  const cells = heatmap.weeks.flat();
  const todayIndex = Math.max(0, cells.findIndex((cell) => cell.day === today));
  const [selected, setSelected] = useState(todayIndex);
  const current = cells[selected] ?? cells[todayIndex];

  function move(by: number) {
    setSelected((index) => {
      const next = index + by;
      // Never onto a day still to come.
      return next < 0 || next >= cells.length || cells[next].future ? index : next;
    });
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const by = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    move(by);
  }

  // A month's name over the first week that starts in it.
  const months = heatmap.weeks.map((week, index) => {
    const month = monthOf(week[0].day);
    return index === 0 || month !== monthOf(heatmap.weeks[index - 1][0].day) ? month : "";
  });

  const label = `${current.count === 1 ? "card" : "cards"} ${current.day === today ? "today" : `on ${formatDay(current.day)}`}`;
  const readout = `${current.count.toLocaleString("en-US")} ${label}`;

  return (
    <figure className="space-y-2">
      <p className="text-sm text-ink-muted">
        <b className="text-base text-ink">{current.count.toLocaleString("en-US")}</b> {label}
        {current.count >= Math.max(1, goal) && <span className="font-bold text-ink">, on goal</span>}
      </p>

      <div
        role="slider"
        tabIndex={0}
        aria-label="Cards answered each day for the last 26 weeks"
        aria-valuemin={0}
        aria-valuemax={cells.length - 1}
        aria-valuenow={selected}
        aria-valuetext={readout}
        onKeyDown={onKeyDown}
        className="grid gap-[2px] rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-4 focus-visible:ring-offset-surface-raised"
        style={{ gridTemplateColumns: `auto repeat(${heatmap.weeks.length}, minmax(0, 1fr))` }}
      >
        <span aria-hidden="true" />
        {months.map((month, index) => (
          <span key={heatmap.weeks[index][0].day} className="relative h-4 text-[11px] text-ink-muted" aria-hidden="true">
            {month && <span className="absolute left-0 whitespace-nowrap">{month}</span>}
          </span>
        ))}

        {ROWS.map((letter, row) => (
          <Row key={row} letter={letter}>
            {heatmap.weeks.map((week, column) => {
              const cell = week[row];
              const index = column * 7 + row;
              const on = index === selected;
              return (
                <span
                  key={cell.day}
                  aria-hidden="true"
                  onPointerEnter={() => !cell.future && setSelected(index)}
                  onPointerDown={() => !cell.future && setSelected(index)}
                  className={`aspect-square rounded-[3px] ${on ? "ring-2 ring-ink ring-offset-1 ring-offset-surface-raised" : ""}`}
                  style={{ background: cell.future ? "transparent" : HEAT[cell.level] }}
                />
              );
            })}
          </Row>
        ))}
      </div>
    </figure>
  );
}

/** A weekday's label and its squares, laid straight into the parent grid. */
function Row({ letter, children }: { letter: string; children: React.ReactNode }) {
  return (
    <>
      <span className="pr-1 text-[10px] leading-none text-ink-muted" aria-hidden="true">
        {letter}
      </span>
      {children}
    </>
  );
}
