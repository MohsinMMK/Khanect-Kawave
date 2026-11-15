import { locationLabel } from "@/lib/location-label"
import type { StocktakeSession, StocktakeSummary } from "@/lib/types"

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

/**
 * A loaded count as a register row, for a count opened from a link before
 * the list holds its row.
 */
export function stocktakeSummaryOf(
  session: StocktakeSession
): StocktakeSummary {
  return {
    id: session.id,
    location_id: session.location_id,
    location_code: session.location_code,
    location_name: session.location_name,
    status: session.status,
    version: session.version,
    snapshot_at: session.snapshot_at,
    note: session.note,
    stale: session.stale,
    approval_reason: session.approval_reason,
    posted_document_id: session.posted_document_id,
    counted_lines: session.lines.filter(
      (line) => line.counted_quantity !== null
    ).length,
    created_at: session.created_at,
    updated_at: session.updated_at,
  }
}
