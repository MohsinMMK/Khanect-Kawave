import type { PartyEntityType, RenderIssuerPresentation } from "./types"

/**
 * Whether a posted document line is an item. Discount (`account`) lines and
 * the tip and service charge (`charge`, 0122) are not.
 */
export function isItemLineKind(kind: string): boolean {
  return kind !== "account" && kind !== "charge"
}

/** Frozen S2 document-contract v1; live settlement/capability/delivery states are separate. */
export type DocumentIdentity = {
  entity_type?: PartyEntityType
  legal_name?: string | null
  contact_name?: string | null
  name: string | null
  address: string | null
  phone: string | null
  email: string | null
}
export type RenderLineIdentity = {
  recorded_at_posting: boolean
  brand: string | null
  product_name: string | null
  variant_name: string | null
  sku: string | null
  service_name: string | null
  base_unit_name: string | null
  base_unit_symbol: string | null
  pack_name: string | null
  pack_symbol: string | null
  transaction_quantity: string | null
  transaction_unit_price: string | null
  imeis: string[]
  serial: string | null
}
export type RenderDocument = {
  contract_version: 1
  document_id: string
  document_type: string
  document_number: string
  snapshot_version: number
  identity_provenance: "recorded_at_issue" | "legacy_unknown"
  issuer: DocumentIdentity
  party_id: string | null
  customer: DocumentIdentity | null
  /** The currency frozen at issue (ISO 4217, e.g. "QAR", "KWD"). */
  currency: string
  issued_at: string | null
  tax_status: string
  tax_applied: boolean
  lines: {
    line_no: number
    line_kind: string
    quantity: string
    unit_price: string
    gross_amount: string
    net_amount: string | null
    identity: RenderLineIdentity
    /** Frozen staff line discount (0081), included in `net_amount`. */
    line_discount_amount?: string
    /** Present when the line discount was entered as a percent. */
    line_discount_percent?: string
    /** Options frozen at posting (0119); absent on lines without options. */
    options?: { group: string; name: string; price: string }[]
  }[]
  amounts: {
    subtotal: string
    discount: string
    tax: string
    total: string
    /** Only when the sale has one (0122); the total includes it. */
    service_charge?: string
    /** The rate frozen on the sale, like "10.00". */
    service_charge_percent?: string
    /** Only when the customer added one (0122); the total includes it. */
    tip?: string
  }
  original_on_account: string
  terms: {
    payment_terms_days: number | null
    due_on: string | null
    provenance: string
  }
  accepted_offer?: {
    business_id: string
    quote_id: string
    revision_id: string
    snapshot_hash: string
    offered_terms: string | null
    customer_reference: string | null
    payment_terms_days: number | null
  } | null
  /**
   * Customer-facing reference and notes frozen at posting for direct
   * invoices. Absent on snapshots that recorded neither.
   */
  presentation?: {
    customer_reference?: string | null
    customer_notes?: string | null
  } | null
  /** Frozen payment details, footer, return policy and logo (0079); absent when unset. */
  issuer_presentation?: RenderIssuerPresentation | null
  /**
   * Table-service order facts frozen at posting (0120): the server's order
   * number for the business date, how it was served, table and guests.
   * Absent on every other sale, which keeps its paper unchanged.
   */
  service?: RenderService | null
  /** S2 frozen date v1: absent/null on old snapshots; never derive from issued_at. */
  transaction_date?: string | null
  transaction_date_source?: "explicit" | "server_today" | null
  references: {
    originating_document_id: string | null
    linked_document_id: string | null
  }
}
export type RenderService = {
  order_number: number
  order_type: "dine_in" | "takeaway" | "delivery"
  table_label: string | null
  guests: number | null
}

export type DocumentTemplate = "simple" | "detailed"
