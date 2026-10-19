import type { DocumentSummary } from "@/lib/types"
import { registerCustomerName } from "./invoice-register"

/** What the Take payment sheet needs to know about one invoice. */
export type PayableInvoice = {
  id: string
  docNumber: string
  partyId: string
  customer: string
  /** The amount still owed, as the API reports it. */
  owed: string
}

/**
 * The register row as a payable invoice, or null when nothing is owed or the
 * invoice has no customer to take the payment from.
 */
export function payableFromRow(row: DocumentSummary): PayableInvoice | null {
  const owed = row.outstanding_amount
  if (!owed || !row.party_id || Number(owed) <= 0) return null
  return {
    id: row.id,
    docNumber: row.doc_number,
    partyId: row.party_id,
    customer: registerCustomerName(row),
    owed,
  }
}
