import type { TransferSummary } from "@/lib/types"

/**
 * The Transfers register's statuses in shop words and its route label.
 * Its views, columns, filters and sort are in `transfer-database.tsx`.
 */

const TRANSFER_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  dispatched: "On its way",
  partially_received: "Partly received",
  received: "Received",
  closed: "Closed",
  cancelled: "Discarded",
}

/** Every status, in the order a transfer moves through them. */
export const TRANSFER_STATUSES = [
  "draft",
  "dispatched",
  "partially_received",
  "received",
  "closed",
  "cancelled",
] as const

export function transferStatusLabel(status: string) {
  return TRANSFER_STATUS_LABELS[status] ?? "Unknown status"
}

/** "Main shop → Branch". */
export function transferRoute(
  row: Pick<TransferSummary, "source_location_id" | "dest_location_id">,
  locationName: (id: string) => string
) {
  return `${locationName(row.source_location_id)} → ${locationName(row.dest_location_id)}`
}
