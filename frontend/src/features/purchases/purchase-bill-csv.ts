import { numberCell, type ExportColumn } from "@/lib/export-table"
import { sumMoney } from "@/lib/money"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentListRow, Party } from "@/lib/types"

function partyName(document: DocumentListRow, parties: Party[]) {
  if (document.party_name) return document.party_name
  return document.party_id
    ? (parties.find((party) => party.id === document.party_id)?.display_name ??
        "Name unavailable")
    : "No supplier"
}

/** Plain purchase type ("Return to supplier"), never the raw type code. */
function purchaseTypeLabel(docType: string) {
  const label = staffLabel(docType)
  return label === docType ? "Purchase" : label
}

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
  parties: Party[],
  formatDate: (value: string | null) => string
): ExportColumn<DocumentListRow>[] {
  return [
    { header: "Purchase number", value: (document) => document.doc_number },
    {
      header: "Type",
      value: (document) => purchaseTypeLabel(document.doc_type),
    },
    {
      header: "Supplier or seller",
      value: (document) => partyName(document, parties),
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
      value: (document) =>
        numberCell(
          document.total ??
            (document.lines
              ? sumMoney(document.lines.map((line) => line.line_amount))
              : "0.00")
        ),
    },
    {
      header: "IMEI or serial numbers",
      value: (document) => historicalIdentifiers(document).join(" | "),
    },
  ]
}
