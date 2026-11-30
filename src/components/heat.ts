import type { HeatLevel } from "@/lib/progress";

/**
 * The study calendar's shades: one blue, darkest for a few answers and
 * lightest for twice the goal, since on the dark ground more reads as
 * brighter. Checked as an ordered ramp against the panel. A day with no
 * answers is the empty well colour.
 */
export const HEAT: Record<HeatLevel, string> = {
  0: "#252140",
  1: "#184f95",
  2: "#256abf",
  3: "#3987e5",
  4: "#86b6ef",
};
