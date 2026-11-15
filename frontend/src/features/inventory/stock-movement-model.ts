import { fetchStockMovementsCsv } from "@/lib/api"
import { csvRowCount, EXPORT_PAGE_SIZE } from "@/lib/export-table"
import { staffLabel } from "@/lib/staff-labels"
import type { StockMovement, StockMovementFilters } from "@/lib/types"

/**
 * Stock history's item and source names and its server CSV (`GET
 * /api/inventory/movements`). Its views, columns and filters are in
 * `stock-movement-database.tsx`.
 */

/** The item as staff name it: product, then variant. */
export function movementItemName(row: StockMovement) {
  return `${row.product_name} · ${row.variant_name}`
}

/** Where the movement came from: its document number, else its kind. */
export function movementSource(row: StockMovement) {
  return (
    row.document_number ??
    (row.document_type ? staffLabel(row.document_type) : "No document")
  )
}

/**
 * The server CSV for every matching entry, one 100-entry page at a time (the
 * server's page limit), joined under one header. Each page's cursor comes
 * from its `x-next-cursor` header, so every page is asked for once.
 */
export async function stockHistoryCsv(
  filters: StockMovementFilters,
  limit: number
) {
  let text = ""
  let count = 0
  let cursor: string | undefined
  for (;;) {
    const pageSize = Math.min(EXPORT_PAGE_SIZE, limit - count)
    const page = await fetchStockMovementsCsv({
      ...filters,
      cursor,
      limit: pageSize,
    })
    if (text === "") text = page.csv
    else {
      if (!text.endsWith("\n")) text += "\r\n"
      text += page.csv.slice(page.csv.indexOf("\n") + 1)
    }
    const rows = csvRowCount(page.csv)
    count += rows
    if (!page.next_cursor || rows === 0) return { text, truncated: false }
    if (count >= limit) return { text, truncated: true }
    cursor = page.next_cursor
  }
}
