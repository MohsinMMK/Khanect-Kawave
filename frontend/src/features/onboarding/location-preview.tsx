import { useEffect, useState } from "react"

import { RecordPanel } from "@/components/ui/record-panel"
import { formatLocationSample, zoneOffset } from "@/lib/countries"
import type { ShopLocation } from "@/lib/shop-location"

/**
 * Today's date, the time and a sample price as the shop will show them, live
 * for `location`, in the zone's offset and the currency's own decimals. With
 * no location yet (a country whose zone is not chosen) each value is a dash.
 */
export function LocationPreview({
  location,
  countryName,
  now: fixedNow,
}: {
  location: ShopLocation | null
  countryName: string
  /** Fixed instant for tests; omitted, the preview follows the clock. */
  now?: Date
}) {
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => {
    if (fixedNow) return
    const timer = window.setInterval(() => setClock(new Date()), 15_000)
    return () => window.clearInterval(timer)
  }, [fixedNow])
  const now = fixedNow ?? clock
  const sample = location ? formatLocationSample(location, now) : null

  return (
    <RecordPanel
      variant="muted"
      padding="default"
      spacing="tight"
      className="flex flex-col"
      role="group"
      aria-label={`How dates and prices show in ${countryName}`}
    >
      <dl className="grid grid-cols-3 gap-3">
        <PreviewFact label="Today" value={sample?.date ?? "—"} />
        <PreviewFact
          label="Time"
          value={
            sample && location
              ? `${sample.time} ${zoneOffset(location.time_zone, now)}`
              : "—"
          }
        />
        <PreviewFact label="A price" value={sample?.price ?? "—"} />
      </dl>
    </RecordPanel>
  )
}

function PreviewFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}
