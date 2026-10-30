import { numberCell, type ExportColumn } from "@/lib/export-table"
import type { DocumentListRow } from "@/lib/types"

import { billTypeLabel, documentTotal, partyName } from "./purchase-bill-search"

function historicalIdentifiers(document: DocumentListRow) {
  if (!document.lines) return document.search_text ? [document.search_text] : []
  return document.lines.flatMap((line) => {
    const identity = line.identity
    if (!identity?.recorded_at_posting) return []
    return [...identity.imeis, identity.serial].filter(
      (value): value is string => Boolean(value)
    )
  })
}

/**
 * The purchases download: one row per saved purchase or return, with the
 * IMEI or serial numbers recorded at posting. CSV, Excel and PDF share it.
 */
export function purchaseExportColumns(
  formatDate: (value: string | null) => string
): ExportColumn<DocumentListRow>[] {
  return [
    { header: "Purchase number", value: (document) => document.doc_number },
    {
      header: "Type",
      value: (document) => billTypeLabel(document.doc_type),
    },
    {
      header: "Supplier or seller",
      value: (document) => partyName(document),
    },
    {
      header: "Date (Qatar time)",
      value: (document) => formatDate(document.posted_at),
    },
    {
      header: "Items",
      value: (document) =>
        document.item_count ??
        document.lines?.filter((line) => line.line_kind !== "account").length ??
        0,
    },
    {
      header: "Total",
      value: (document) => numberCell(documentTotal(document)),
    },
    {
      header: "IMEI or serial numbers",
      value: (document) => historicalIdentifiers(document).join(" | "),
    },
  ]
}
