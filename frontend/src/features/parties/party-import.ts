import { parseCsvRecords } from "@/lib/import-file"
import { apiRequest } from "@/lib/http"

export type PartyImportRow = {
  row_number: number
  display_name: string
  is_customer: boolean
  is_supplier: boolean
  notes: string
}
export type PartyImportPreview = {
  preview_token: string
  row_count: number
  issues: { row_number: number; message: string }[]
}
export const partyImportTemplate =
  "display_name,role,notes\nSample customer,customer,\nSample supplier,supplier,\n"
export function parsePartyImport(text: string): PartyImportRow[] {
  const records = parseCsvRecords(text.replace(/^\uFEFF/, ""))
  if (records.length < 2 || records.length > 501)
    throw new Error("Include a header and 1–500 data rows")
  if (
    records[0].values.map((value) => value.trim()).join(",") !==
    "display_name,role,notes"
  )
    throw new Error("Use the template columns: display_name,role,notes")
  return records.slice(1).map(({ values, line }) => {
    if (values.length !== 3) throw new Error(`Row ${line}: expected 3 columns`)
    const [name, role, notes] = values.map((value) => value.trim())
    if (!["customer", "supplier", "both"].includes(role.toLowerCase()))
      throw new Error(`Row ${line}: role must be customer, supplier, or both`)
    if (!name) throw new Error(`Row ${line}: name is required`)
    return {
      row_number: line,
      display_name: name,
      is_customer: role.toLowerCase() !== "supplier",
      is_supplier: role.toLowerCase() !== "customer",
      notes,
    }
  })
}
export function previewPartyImport(rows: PartyImportRow[]) {
  return apiRequest<PartyImportPreview>(
    "POST",
    "/api/parties/imports/preview",
    { body: { rows } }
  )
}
export function commitPartyImport(
  rows: PartyImportRow[],
  preview_token: string,
  idempotency_key: string
) {
  return apiRequest<{ parties_created: number; replayed: boolean }>(
    "POST",
    "/api/parties/imports/commit",
    { body: { rows, preview_token, idempotency_key } }
  )
}
