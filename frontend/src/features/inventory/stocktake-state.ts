import { locationLabel } from "@/lib/location-label"
import type { StocktakeSummary } from "@/lib/types"

type StocktakeApproval = Pick<
  StocktakeSummary,
  "approval_reason" | "posted_document_id"
> & { posted_at?: string | null }

export function isStocktakeApproved(session: StocktakeApproval): boolean {
  // Zero-variance approval creates no document. The list readback carries its
  // committed approval reason; the detail readback also carries posted_at.
  return Boolean(
    session.posted_document_id ||
    session.posted_at ||
    session.approval_reason.trim()
  )
}

/** Where a count was taken, by name only (seeded default reads Main shop). */
export function sessionLocation(session: {
  location_id: string
  location_code: string
  location_name: string
}) {
  return locationLabel({
    id: session.location_id,
    code: session.location_code,
    name: session.location_name,
  })
}

/**
 * Whether any typed count differs from the count the line was loaded with.
 * A count typed and then set back ("5" over a saved "5.0000") is not a change.
 */
export function countsChanged(
  lines: readonly {
    variant_id: string
    device_id: string | null
    counted_quantity: string | null
  }[],
  counts: Readonly<Record<string, string>>
): boolean {
  return Object.entries(counts).some(([key, typed]) => {
    const line = lines.find(
      (item) => `${item.variant_id}~${item.device_id ?? ""}` === key
    )
    const loaded = line?.counted_quantity ?? ""
    const entered = typed.trim()
    if (entered === loaded) return false
    if (entered === "" || loaded === "") return true
    const enteredNumber = Number(entered)
    return Number.isNaN(enteredNumber) || enteredNumber !== Number(loaded)
  })
}
