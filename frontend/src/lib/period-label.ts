import { formatBusinessDate } from "@/lib/shop-time"
import type { OpenPeriod, Period } from "@/lib/types"

/** A period choice as staff read it: "September 2026 · 1 Sep 2026". */
export function periodOptionLabel(period: OpenPeriod | Period): string {
  return `${period.name} · ${formatBusinessDate(period.starts_on)}`
}
