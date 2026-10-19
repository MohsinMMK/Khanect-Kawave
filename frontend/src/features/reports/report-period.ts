import { utcToQatarWall } from "@/lib/qatar"

/** The period presets the Reports header offers, in menu order. */
export const REPORT_PERIODS = [
  { value: "all", label: "All dates" },
  { value: "today", label: "Today" },
  { value: "last-7", label: "Last 7 days" },
  { value: "last-30", label: "Last 30 days" },
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
] as const

export type ReportPeriodPreset = (typeof REPORT_PERIODS)[number]["value"]

/** A preset, or dates the viewer chose in Filters. */
export type ReportPeriod = ReportPeriodPreset | "custom"

export type ReportDates = { from: string; to: string }

/** Today's date in Qatar as `YYYY-MM-DD`, whatever the browser's zone. */
export function qatarToday(now = new Date()): string {
  return utcToQatarWall(now).slice(0, 10)
}

function shiftDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** The inclusive Qatar dates a preset covers; All dates leaves both open. */
export function presetDates(
  preset: ReportPeriodPreset,
  today = qatarToday()
): ReportDates {
  switch (preset) {
    case "all":
      return { from: "", to: "" }
    case "today":
      return { from: today, to: today }
    case "last-7":
      return { from: shiftDays(today, -6), to: today }
    case "last-30":
      return { from: shiftDays(today, -29), to: today }
    case "this-month":
      return { from: `${today.slice(0, 8)}01`, to: today }
    case "last-month": {
      const lastDay = shiftDays(`${today.slice(0, 8)}01`, -1)
      return { from: `${lastDay.slice(0, 8)}01`, to: lastDay }
    }
  }
}

/** The words for a period: the preset's name, or the chosen dates. */
export function periodLabel(period: ReportPeriod, dates: ReportDates) {
  if (period !== "custom")
    return REPORT_PERIODS.find((item) => item.value === period)?.label ?? ""
  if (dates.from && dates.to)
    return dates.from === dates.to ? dates.from : `${dates.from} – ${dates.to}`
  if (dates.from) return `From ${dates.from}`
  if (dates.to) return `Until ${dates.to}`
  return "All dates"
}
