import { sumMoney } from "@/lib/money"
import type { DocumentListRow, Party } from "@/lib/types"

function partyName(document: DocumentListRow, parties: Party[]) {
  if (document.party_name) return document.party_name
  return document.party_id
    ? (parties.find((party) => party.id === document.party_id)?.display_name ??
        "Party unavailable")
    : "No party"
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
    "Bill number",
    "Purchase type",
    "Party",
    "Posted (Qatar)",
    "Items",
    "Net total",
    "Historical identifiers",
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
      csvCell(document.doc_type),
      csvCell(partyName(document, parties)),
      csvCell(formatDate(document.posted_at)),
      csvCell(String(itemCount)),
      csvCell(total),
      csvCell(identifiers),
    ].join(",")
  })
  return [header.join(","), ...rows].join("\r\n")
}
