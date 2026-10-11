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

// Same rule as the backend exports (`domain/csv.rs`): a leading tab or CR, or
// `= + - @` after leading whitespace, gets a leading apostrophe.
function spreadsheetSafe(value: string, preserveDigits = false) {
  const trimmed = value.trimStart()
  if (
    /^[\t\r]/.test(value) ||
    /^[=+\-@]/.test(trimmed) ||
    (preserveDigits && /^\d{11,}$/.test(trimmed))
  ) {
    return `'${value}`
  }
  return value
}

function csvCell(value: string, preserveDigits = false) {
  return `"${spreadsheetSafe(value, preserveDigits).replaceAll('"', '""')}"`
}

export function buildPurchaseBillsCsv(
  documents: DocumentListRow[],
  parties: Party[],
  formatDate: (value: string | null) => string
) {
  const header = [
    "Purchase number",
    "Type",
    "Supplier or seller",
    "Date (Qatar time)",
    "Items",
    "Total",
    "IMEI or serial numbers",
  ].map((value) => csvCell(value))
  const rows = documents.map((document) => {
    const itemCount =
      document.item_count ??
      document.lines?.filter((line) => line.line_kind !== "account").length ??
      0
    const identifiers = historicalIdentifiers(document)
      .map((value) => spreadsheetSafe(value, true))
      .join(" | ")
    const total =
      document.total ??
      (document.lines
        ? sumMoney(document.lines.map((line) => line.line_amount))
        : "0.00")
    return [
      csvCell(document.doc_number),
      csvCell(purchaseTypeLabel(document.doc_type)),
      csvCell(partyName(document, parties)),
      csvCell(formatDate(document.posted_at)),
      csvCell(String(itemCount)),
      csvCell(total),
      csvCell(identifiers),
    ].join(",")
  })
  return [header.join(","), ...rows].join("\r\n")
}
