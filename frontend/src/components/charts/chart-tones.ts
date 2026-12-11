/*
 * The named chart colours (DESIGN.md "Charts"), as classes for strokes and
 * for the dots of a legend.
 */

export type DonutTone = "cyan" | "cyan-deep" | "neutral" | "neutral-quiet"

/** The stroke class for each chart colour, shared with the legend's dots. */
export const DONUT_STROKE: Record<DonutTone, string> = {
  cyan: "stroke-chart-cyan",
  "cyan-deep": "stroke-chart-cyan-deep",
  neutral: "stroke-chart-neutral",
  "neutral-quiet": "stroke-chart-neutral-quiet",
}

export const CHART_DOT: Record<DonutTone, string> = {
  cyan: "bg-chart-cyan",
  "cyan-deep": "bg-chart-cyan-deep",
  neutral: "bg-chart-neutral",
  "neutral-quiet": "bg-chart-neutral-quiet",
}
