import { utcToQatarWall } from "@/lib/qatar"
import type { Period } from "@/lib/types"

export type PeriodDraft = { name: string; start: string; end: string }

function shiftDay(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10)
}

/**
 * When no period covers today, the free stretch of this Qatar calendar year
 * around today, so Home's "Open the books for {year}" opens a period that
 * covers today. Otherwise the first whole Qatar calendar year, from this one
 * on, that no existing period overlaps. Most shops keep one period per year.
 */
export function suggestedPeriod(
  periods: readonly Period[] | undefined,
  now: Date = new Date()
): PeriodDraft {
  if (!periods) return { name: "", start: "", end: "" }
  const today = utcToQatarWall(now).slice(0, 10)
  const firstYear = Number(today.slice(0, 4))
  const coversToday = periods.some(
    (period) => period.starts_on <= today && today <= period.ends_on
  )
  if (!coversToday) {
    let start = `${firstYear}-01-01`
    let end = `${firstYear}-12-31`
    for (const period of periods) {
      if (period.ends_on < today && period.ends_on >= start) {
        start = shiftDay(period.ends_on, 1)
      }
      if (period.starts_on > today && period.starts_on <= end) {
        end = shiftDay(period.starts_on, -1)
      }
    }
    return { name: String(firstYear), start, end }
  }
  for (let year = firstYear + 1; year < firstYear + 50; year += 1) {
    const start = `${year}-01-01`
    const end = `${year}-12-31`
    const overlaps = periods.some(
      (period) => period.starts_on <= end && start <= period.ends_on
    )
    if (!overlaps) return { name: String(year), start, end }
  }
  return { name: "", start: "", end: "" }
}
