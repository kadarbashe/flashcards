import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildComparison,
  buildForecast,
  buildHeatmap,
  buildRetention,
  fitOf,
  heatLevel,
  median,
  percent,
  type CompareRow,
} from "@/lib/progress";

const TODAY = "2026-11-30"; // a Monday

describe("buildForecast", () => {
  it("counts cards per day from today, with the overdue ones in today", () => {
    const forecast = buildForecast(
      [
        { day: "2026-11-20", count: 4 },
        { day: "2026-11-30", count: 3 },
        { day: "2026-12-02", count: 5 },
        { day: "2026-12-02", count: 1 },
        { day: "2026-12-10", count: 2 },
      ],
      TODAY,
      10,
    );
    assert.equal(forecast.days.length, 10);
    assert.deepEqual(forecast.days[0], { day: "2026-11-30", count: 7 });
    assert.deepEqual(forecast.days[2], { day: "2026-12-02", count: 6 });
    assert.equal(forecast.days[9].day, "2026-12-09");
    assert.equal(forecast.overdue, 4);
    assert.equal(forecast.later, 2);
    assert.equal(forecast.week, 13);
    assert.deepEqual(forecast.busiest, { day: "2026-11-30", count: 7 });
  });

  it("picks the earliest of two equal heaviest days", () => {
    const forecast = buildForecast(
      [
        { day: "2026-12-03", count: 5 },
        { day: "2026-12-01", count: 5 },
      ],
      TODAY,
    );
    assert.deepEqual(forecast.busiest, { day: "2026-12-01", count: 5 });
  });

  it("has no busiest day when nothing is due", () => {
    const forecast = buildForecast([], TODAY);
    assert.equal(forecast.days.length, 30);
    assert.equal(forecast.busiest, null);
    assert.equal(forecast.week, 0);
  });

  it("ignores counts that are not positive", () => {
    const forecast = buildForecast([{ day: TODAY, count: 0 }, { day: TODAY, count: -3 }], TODAY);
    assert.equal(forecast.days[0].count, 0);
  });
});

describe("buildRetention", () => {
  it("splits answers on graduated cards into young and mature", () => {
    const retention = buildRetention([
      { mature: false, passed: true, count: 18 },
      { mature: false, passed: false, count: 2 },
      { mature: true, passed: true, count: 27 },
      { mature: true, passed: false, count: 3 },
    ]);
    assert.deepEqual(retention.young, { answered: 20, passed: 18, rate: 0.9 });
    assert.deepEqual(retention.mature, { answered: 30, passed: 27, rate: 0.9 });
    assert.deepEqual(retention.all, { answered: 50, passed: 45, rate: 0.9 });
  });

  it("has no rate with nothing answered", () => {
    const retention = buildRetention([{ mature: false, passed: true, count: 4 }]);
    assert.equal(retention.mature.rate, null);
    assert.equal(retention.young.rate, 1);
  });

  it("formats a rate as a whole percent", () => {
    assert.equal(percent(0.874), "87%");
    assert.equal(percent(1), "100%");
  });
});

describe("heatLevel", () => {
  it("climbs against the daily goal", () => {
    assert.equal(heatLevel(0, 20), 0);
    assert.equal(heatLevel(9, 20), 1);
    assert.equal(heatLevel(10, 20), 2);
    assert.equal(heatLevel(20, 20), 3);
    assert.equal(heatLevel(39, 20), 3);
    assert.equal(heatLevel(40, 20), 4);
  });

  it("copes with a goal of zero", () => {
    assert.equal(heatLevel(1, 0), 3);
    assert.equal(heatLevel(2, 0), 4);
  });
});

describe("buildHeatmap", () => {
  it("lays out whole weeks, Monday first, ending with this one", () => {
    const counts = new Map([
      ["2026-11-29", 25],
      ["2026-11-30", 5],
      ["2026-11-02", 50],
      ["2026-12-01", 99], // tomorrow: never counted
    ]);
    const heatmap = buildHeatmap(counts, TODAY, 20, 5);
    assert.equal(heatmap.weeks.length, 5);
    assert.ok(heatmap.weeks.every((week) => week.length === 7));
    assert.equal(heatmap.weeks[0][0].day, "2026-11-02");
    assert.deepEqual(heatmap.weeks[0][0], { day: "2026-11-02", count: 50, level: 4, future: false });
    assert.deepEqual(heatmap.weeks[3][6], { day: "2026-11-29", count: 25, level: 3, future: false });
    assert.deepEqual(heatmap.weeks[4][0], { day: "2026-11-30", count: 5, level: 1, future: false });
    assert.deepEqual(heatmap.weeks[4][1], { day: "2026-12-01", count: 0, level: 0, future: true });
    assert.equal(heatmap.studied, 3);
    assert.equal(heatmap.answers, 80);
    assert.equal(heatmap.onGoal, 2);
  });
});

describe("SM-2 against FSRS", () => {
  const row = (grade: string, state: string, recall: number | null, sm2Days: number, fsrsDays: number): CompareRow => ({
    grade,
    before: { state },
    compare: { recall, sm2Days, fsrsDays },
  });

  it("takes the middle value, or the mean of the middle two", () => {
    assert.equal(median([]), null);
    assert.equal(median([7, 1, 4]), 4);
    assert.equal(median([10, 2, 4, 8]), 6);
  });

  it("judges predictions on review answers and intervals on passes", () => {
    const comparison = buildComparison([
      row("good", "review", 0.9, 10, 12),
      row("easy", "review", 0.8, 20, 30),
      row("hard", "review", 0.7, 4, 2),
      row("again", "review", 0.6, 1, 0), // a lapse: judged, but no interval to compare
      row("good", "learning", null, 0, 0), // the ladder: neither
      row("good", "review", null, 6, 0), // FSRS still had it on a step: no prediction, no interval
      { grade: "good", before: { state: "review" }, compare: null }, // from before FSRS ran
    ]);
    assert.equal(comparison.judged, 4);
    assert.ok(Math.abs((comparison.expected ?? 0) - 0.75) < 1e-9);
    assert.equal(comparison.remembered, 0.75);
    assert.equal(comparison.passes, 3);
    assert.equal(comparison.ratio, 1.2);
    assert.equal(comparison.sm2Days, 10);
    assert.equal(comparison.fsrsDays, 12);
  });

  it("has nothing to say with no answers", () => {
    assert.deepEqual(buildComparison([]), {
      judged: 0,
      expected: null,
      remembered: null,
      passes: 0,
      ratio: null,
      sm2Days: null,
      fsrsDays: null,
    });
  });

  it("reads a gap within chance as a fit, and says which way a real one goes", () => {
    assert.equal(fitOf({ judged: 99, expected: 0.9, remembered: 0.6 }), null, "too few to judge");
    assert.equal(fitOf({ judged: 400, expected: 0.9, remembered: 0.92 }), "fits");
    assert.equal(fitOf({ judged: 400, expected: 0.85, remembered: 0.93 }), "cautious");
    assert.equal(fitOf({ judged: 1000, expected: 0.9, remembered: 0.86 }), "optimistic");
    // Never finer than two points, however many answers.
    assert.equal(fitOf({ judged: 100_000, expected: 0.9, remembered: 0.885 }), "fits");
  });
});
