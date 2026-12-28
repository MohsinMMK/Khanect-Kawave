import type { RenderDocument } from "./render-document"
import type { ShopLocation } from "./shop-location"

export type Role = "owner" | "accountant" | "cashier"

/** A person's work on top of their role (`lib/jobs.ts`). */
export type Job = Role | "manager" | "waiter" | "kitchen" | "housekeeping"

export type ShopAccessDeclined = {
  reason: string
  declined_at: string
  can_ask_again: boolean
}

export type AuthUser = {
  id: string
  username: string
  role: Role
  /** Older servers omit it. */
  job?: Job
  business_context?: {
    business_id: string
    identity_id: string | null
    credential_version: number | null
    membership_version: number | null
    context_key: string
  }
  capabilities?: string[]
  current_business?: {
    business_id: string
    display_name: string | null
    /** The shop waits for the product owner's approval (`docs/specs/platform.md`, Shop access). */
    access_pending?: boolean
    /** Khanect declined the shop: why, and whether the owner may ask again once. */
    access_declined?: ShopAccessDeclined | null
    /** A hotel: reception starts on the Front desk. */
    rooms?: boolean
    /** Where the shop is; dates, times and amounts follow it (`docs/policies.md`, Shop location). */
    location?: ShopLocation
    /** Record tables open with only the name column (shops set up from 0107 on). */
    starts_empty?: boolean
  }
  identity?: {
    kind: "managed" | "legacy"
    email: string | null
    email_verified: boolean
    display_name: string | null
    /** How this person signs in. Older servers omit it (password only). */
    sign_in?: { password: boolean; google: boolean }
  }
  onboarding?: { complete: boolean; managed: boolean }
  /**
   * False when this server cannot email documents (renderer or email
   * transport off): email, reminder and quote send are hidden. Older servers
   * omit it; treat missing as on.
   */
  document_delivery_enabled?: boolean
}

export type ShopSettings = {
  business_address?: string | null
  business_phone?: string | null
  business_email?: string | null
  /** Bare host and optional path, e.g. `shop.qa`; not printed on documents. */
  business_website?: string | null
  commercial_registration?: string | null
  tax_number?: string | null
  document_template_default?: "simple" | "detailed"
  document_paper_default?: "a4" | "a5" | "thermal"
  /** The shop's default per-document look for new drafts (0136). */
  appearance_default?: DocumentAppearanceWire | null
  configuration_version?: number
  onboarding_completed_at?: string | null
  shop_name: string
  /** ISO 3166-1 alpha-2; the zone and currency follow it (`docs/policies.md`, Shop location). */
  country_code: string
  /** IANA zone of business dates, report periods and document dates. */
  time_zone: string
  /** ISO 4217 book currency; locked after the first posting. */
  base_currency: string
  /** The currency's minor units: 0, 2 or 3. */
  money_scale: number
  rounding_mode: string
  tax_treatment: string
  tax_configured: boolean
  tax_applied: boolean
  tax_status: string
  compliance_certified: boolean
  not_legal_guidance: boolean
  device_cost_method: string
  accessory_cost_method: string
  accessory_cost_policy_status: string
  allow_retrospective_recosting: boolean
  allow_backdated_posting: boolean
  business_profile: BusinessProfile
  capabilities: RetailCapabilities
  /** Every type a shop can be; the Features page offers them. */
  business_types?: BusinessTypeOption[]
  warranty_terms_text: string
  warranty_duration_days: number | null
  updated_at: string
  /** Invoices & quotes settings (0078). UI prefill for Valid until (days, 1–365). */
  quote_validity_days?: number | null
  /** UI prefill for new invoice customer notes (≤2000). */
  invoice_default_notes?: string | null
  /** UI prefill for offered quote terms (≤4000). */
  quote_default_terms?: string | null
  /** Bank/payment instructions frozen into new invoices and quotes (≤2000). */
  payment_details_text?: string | null
  /** Thank-you/footer line frozen into new invoices and quotes (≤500). */
  receipt_footer_text?: string | null
  /** Return policy frozen into new invoices and quotes (≤2000). */
  return_policy_text?: string | null
  /** Simple receipt also shows customer reference/notes (frozen per sale). */
  receipt_shows_reference_notes?: boolean
  /** Null keeps `KW-SI-00000042`; set → `{prefix}-00000042` for new sale invoices. */
  invoice_number_prefix?: string | null
  /** Null keeps `QT-000042`; set → `{prefix}-000042` for new quotations. */
  quote_number_prefix?: string | null
  /** Current business logo (0079); bytes via `businessLogoUrl()`. */
  logo?: BusinessLogo | null /** Service charge percent (0122); null is off. */
  service_charge_percent?: string | null
  /** When on, only dine-in orders carry the service charge. */
  service_charge_dine_in_only?: boolean
}

export type BusinessLogo = {
  asset_id: string
  sha256: string
  mime: "image/png" | "image/jpeg" | "image/webp"
  byte_size: number
  width: number | null
  height: number | null
  uploaded_at: string
}

/**
 * Where the shop is, in `PATCH /api/settings` and the onboarding command.
 * Omit all three to keep them. The zone may be left out when the country has
 * one; the currency always follows the country. 400 `country_unknown`,
 * `time_zone_invalid`, `time_zone_required` or `currency_mismatch`; 409
 * `currency_locked` for a change after the first posting.
 */
export type ShopLocationPatch = {
  country_code?: string
  time_zone?: string
  base_currency?: string
}

/** `PATCH /api/settings/documents`: omit to keep, `null`/blank to clear. */
export type DocumentSettingsPatch = {
  expected_version: number
  quote_validity_days?: number | null
  invoice_default_notes?: string | null
  quote_default_terms?: string | null
  payment_details_text?: string | null
  receipt_footer_text?: string | null
  return_policy_text?: string | null
  receipt_shows_reference_notes?: boolean
  invoice_number_prefix?: string | null
  quote_number_prefix?: string | null
  document_template_default?: "simple" | "detailed"
  document_paper_default?: "a4" | "a5" | "thermal"
}

/**
 * Per-document look (0136, template v2) as the server sends it: saved on a
 * draft, frozen when the document is posted or the quote issued. Read it
 * through `features/sales-documents/document-look`, which checks the
 * allow-list.
 */
export type DocumentAppearanceWire = {
  layout: "classic" | "split" | "ledger"
  accent: string
  spacing: "roomy" | "tight"
  show_logo: boolean
  show_line_details: boolean
  show_discount: boolean
  show_terms: boolean
}

/** Frozen logo reference inside an issued invoice or quote revision. */
export type RenderLogo = {
  asset_id: string
  sha256: string
  mime: "image/png" | "image/jpeg" | "image/webp"
  width?: number
  height?: number
}

/**
 * Business presentation frozen at sale issue / quote revision freeze (0079).
 * Absent when nothing was configured; members are omitted when unset. Never
 * substitute current settings for an issued document.
 */
export type RenderIssuerPresentation = {
  logo?: RenderLogo
  payment_details?: string
  footer_text?: string
  return_policy?: string
  /** Sales only: Simple receipt shows customer reference and notes. */
  receipt_shows_reference_notes?: boolean
}

/** Every shop type the server accepts (`business_profile`). */
export const BUSINESS_PROFILES = [
  "electronics",
  "general_retail",
  "restaurant",
  "cafe",
  "clothing",
  "hotel",
] as const

export type BusinessProfile = (typeof BUSINESS_PROFILES)[number]

export type RetailCapabilities = {
  device_identity: boolean
  trade_ins: boolean
  warranties: boolean
  immediate_services: boolean
  delivery: boolean
  /** Tables, order types and kitchen tickets on the till (0115). */
  table_service: boolean
  /** Hotel rooms, stays and housekeeping (0135). */
  rooms: boolean
}

/** One shop type as the server offers it. */
export type BusinessTypeOption = {
  value: BusinessProfile
  /** The features choosing the type turns on. */
  defaults: RetailCapabilities
  /** The features the type fixes at their default. */
  locked: (keyof RetailCapabilities)[]
  /** What such a shop can start with. Older servers omit it. */
  starter?: StarterOffer[]
}

/** One part of a shop type's starter setup. */
export type StarterPart = "sections" | "tables" | "options" | "rooms"
export type StarterOffer = { part: StarterPart; names: string[] }

export type InventoryLocation = {
  id: string
  code: string
  name: string
  is_active: boolean
  is_current: boolean
  can_be_current: boolean
  created_at: string
  updated_at: string
}

/** One roll size loaded in a label printer; `across` labels sit side by side. */
export type LabelRoll = {
  width_mm: number
  height_mm: number
  gap_mm: number
  across: number
}

/** A shop label printer by brand and model, with the rolls it takes. */
export type LabelPrinter = {
  id: string
  brand: string
  model: string | null
  print_width_mm: number | null
  rolls: LabelRoll[]
  version: number
  created_at: string
  updated_at: string
}

export type LabelPrinterWrite = {
  brand: string
  model: string | null
  print_width_mm: number | null
  rolls: LabelRoll[]
}

export type StockMovement = {
  id: string
  occurred_at: string
  event_kind: string
  quantity: string
  base_unit_symbol: string | null
  pack_name: string | null
  pack_symbol: string | null
  transaction_quantity: string | null
  unit_cost: string
  value_amount: string
  location_id: string
  location_code: string
  location_name: string
  location_provenance: string
  variant_id: string
  sku: string
  variant_name: string
  product_name: string
  device_id: string | null
  /**
   * The device's IMEI and serial values joined by " · "; null for quantity
   * stock or a device with none. Optional for rows built before the server
   * sent it.
   */
  device_identifiers?: string | null
  document_id: string | null
  document_number: string | null
  document_type: string | null
  journal_id: string | null
  actor_username: string | null
  reason: string | null
}

export type StockMovementPage = {
  rows: StockMovement[]
  next_cursor: string | null
  limit: number
}

/** A batch's state on the shop calendar (`GET /api/inventory/lots`). */
export type LotRegisterStatus = "open" | "expiring" | "expired" | "empty"
export type LotRegisterSortKey =
  | "expiry"
  | "item"
  | "batch"
  | "quantity"
  | "created"

/** A batch's non-zero balance at one location. */
export type LotRegisterPlace = {
  location_id: string
  location_code: string | null
  location_name: string | null
  in_transit: boolean
  quantity: string
}

/** One identified batch on the Batches & expiry register. */
export type LotRegisterRow = {
  id: string
  variant_id: string
  product_name: string
  variant_name: string
  sku: string
  supplier_id: string | null
  supplier_name: string | null
  /** The batch number. */
  supplier_lot_code: string
  expiry_date: string | null
  created_at: string
  /** Units left (all locations, or the filtered location). */
  quantity: string
  status: LotRegisterStatus
  alert_window_days: number
  locations: LotRegisterPlace[]
}

export type LotRegisterPage = {
  rows: LotRegisterRow[]
  has_more: boolean
  total: number
}

export type LotRegisterFilters = {
  location_id?: string
  variant_id?: string
  id?: string
  status?: LotRegisterStatus
  /** Leaves out batches with nothing left. */
  in_stock?: boolean
  search?: string
  sort?: `${LotRegisterSortKey}_${"asc" | "desc"}`
  offset?: number
  limit?: number
}

export type StockMovementFilters = {
  from_date?: string
  to_date?: string
  location_id?: string
  variant_id?: string
  device_id?: string
  event_kind?: string
  /** Words matched in the item name, item code, source number and IMEI or serial. */
  search?: string
  cursor?: string
  limit?: number
}

export type StocktakeLine = {
  id: string
  variant_id: string
  sku: string
  variant_name: string
  product_name: string
  tracking_mode: string
  device_id: string | null
  device_status: string | null
  /** The device's IMEI and serial values; empty for a quantity line. */
  device_identifiers: string[]
  expected_quantity: string
  expected_unit_cost: string
  expected_value: string
  counted_quantity: string | null
  variance_quantity: string | null
  variance_value: string | null
  recount_confirmed: boolean
}

export type StocktakeSession = {
  id: string
  location_id: string
  location_code: string
  location_name: string
  status: string
  version: number
  snapshot_at: string
  note: string
  stale: boolean
  recount_required: boolean
  approval_reason: string
  posted_document_id: string | null
  posted_at: string | null
  lines: StocktakeLine[]
  created_at: string
  updated_at: string
}

export type StocktakeSummary = {
  id: string
  location_id: string
  location_code: string
  location_name: string
  status: string
  version: number
  snapshot_at: string
  note: string
  stale: boolean
  approval_reason: string
  posted_document_id: string | null
  counted_lines: number
  created_at: string
  updated_at: string
}

export type AdjustmentLine = {
  variant_id: string
  device_id: string | null
  quantity_change: string
  unit_cost: string | null
  value_amount: string
}

export type AdjustmentSummary = {
  id: string
  location_id: string
  reason_code: string
  note: string
  document_id: string
  line_count: number
  value_total: string
}

export type InventoryAdjustment = {
  id: string
  location_id: string
  reason_code: string
  note: string
  document_id: string
  journal_id: string
  lines: AdjustmentLine[]
}

export type TransferLine = {
  id: string
  variant_id: string
  device_id: string | null
  requested_quantity: string
  dispatched_quantity: string
  received_quantity: string
  returned_quantity: string
  lost_quantity: string
  carried_unit_cost: string
  carried_value: string
}

export type TransferSummary = {
  id: string
  source_location_id: string
  dest_location_id: string
  status: string
  note: string
  created_at: string
  updated_at: string
  dispatched_at: string | null
  completed_at: string | null
}

export type InventoryTransfer = {
  id: string
  source_location_id: string
  dest_location_id: string
  status: string
  note: string
  lines: TransferLine[]
  created_at: string
  updated_at: string
  dispatched_at: string | null
  completed_at: string | null
}

export type PurchaseOrderLine = {
  id: string
  line_no: number
  variant_id: string
  product_name: string
  variant_name: string
  sku: string
  tracking_mode: "serialized" | "quantity"
  required_identifier_kind: "imei" | "serial" | null
  base_unit_symbol: string | null
  quantity: string
  unit_cost: string
  line_amount: string
  pack_version_id?: string | null
  pack_name?: string | null
  pack_symbol?: string | null
  transaction_quantity?: string | null
  transaction_unit_cost?: string | null
  received_quantity: string
  received_line_amount?: string
  remaining_quantity: string
}

export type PurchaseOrderReceiptSummary = {
  id: string
  document_id: string
  document_number: string
  total: string
  posted_at: string
}

export type PurchaseOrderSummary = {
  id: string
  order_number: string
  supplier_id: string
  supplier_name: string
  supplier_reference: string
  status: PurchaseOrder["status"]
  version: number
  total: string
  line_count: number
  receipt_status: PurchaseOrder["receipt_status"]
  updated_at: string
}

/** One page of the purchase order register; `total` counts every match. */
export type PurchaseOrderPage = {
  rows: PurchaseOrderSummary[]
  has_more: boolean
  total: number
}

export type PurchaseOrder = {
  id: string
  order_number: string
  supplier_id: string
  supplier_name: string
  supplier_reference: string
  status: "draft" | "confirmed" | "cancelled"
  version: number
  memo: string
  total: string
  created_at: string
  updated_at: string
  confirmed_at: string | null
  cancelled_at: string | null
  receipt_status: "not_received" | "partially_received" | "fully_received"
  receipts: PurchaseOrderReceiptSummary[]
  lines: PurchaseOrderLine[]
}

export type PurchaseOrderLineWrite = {
  id?: string
  variant_id: string
  quantity: string
  unit_cost: string
  pack_version_id?: string
}

export type PurchaseOrderReceiptDeviceInput = {
  condition: "new" | "used" | "refurbished"
  identifiers: IdentifierInput[]
}

export type PurchaseOrderReceiptLineInput = {
  order_line_id: string
  quantity: string
  devices?: PurchaseOrderReceiptDeviceInput[]
  supplier_lot_code?: string | null
  expiry_date?: string | null
}

export type PurchaseOrderReceiptResult = {
  receipt_id: string
  document: DocumentView
  order: PurchaseOrder
}

export type SalesWorkKind = "held_cart" | "quotation" | "sales_order"
export type SalesWorkStatus =
  | "draft"
  | "issued"
  | "accepted"
  | "partially_fulfilled"
  | "fulfilled"
  | "cancelled"

export type SalesWorkLineWrite = {
  id?: string
  kind: "device" | "accessory" | "service"
  device_id?: string | null
  variant_id?: string | null
  service_id?: string | null
  quantity?: string | null
  unit_price: string
  pack_version_id?: string | null
}

export type SalesWorkLine = SalesWorkLineWrite & {
  id: string
  line_no: number
  product_name: string | null
  item_name: string
  sku: string | null
  base_unit_symbol: string | null
  pack_name?: string | null
  pack_symbol?: string | null
  transaction_quantity?: string | null
  quantity: string
  line_amount: string
  fulfilled_quantity: string
  remaining_quantity: string
  fulfilled_amount?: string
  remaining_amount?: string
  net_entitlement?: string | null
  fulfilled_net_entitlement?: string | null
  remaining_net_entitlement?: string | null
  fulfillment_value_mode?: "allocated_entitlement" | "legacy_per_movement"
  current_unit_price: string | null
  price_changed: boolean
  available: boolean
  availability_reason: string | null
}

export type SalesWorkCommercialPreview = {
  gross: string
  discount: string
  net: string
}

export type SalesWorkSummary = {
  id: string
  work_number: string
  kind: SalesWorkKind
  status: SalesWorkStatus
  version: number
  party_id: string | null
  party_name: string | null
  total: string
  line_count: number
  created_at: string
  updated_at: string
  /**
   * State of the current frozen quotation revision, or null when none is
   * current (never issued, or returned to draft by a revision).
   */
  quote_state?:
    | "pending"
    | "accepted"
    | "superseded"
    | "cancelled"
    | "declined"
    | null
  /** Validity end of the current frozen quotation revision, if any. */
  expires_at: string | null
  /**
   * True when that validity has ended by the server clock. Optional so
   * hand-built rows (tests, optimistic copies) fall back to `expires_at`.
   */
  expired?: boolean
  /** The quote's own title, when the server sends one. */
  title?: string | null
  /** The current revision's number (v1, v2…), when the server sends it. */
  revision_number?: number | null
  /** When the first revision went to the customer. */
  sent_at?: string | null
  /** How often the customer opened the quote link. */
  view_count?: number | null
  /** Who made the quote. */
  owner_name?: string | null
}

export type SalesWorkPage = {
  items: SalesWorkSummary[]
  /** Cursor paging only; null for sorted (offset) pages. */
  next_cursor: string | null
  has_more: boolean
}

/** Server order keys for `/api/sales-work/page` (`sort=<key>_<asc|desc>`). */
export type SalesWorkSortKey =
  | "date"
  | "expires"
  | "total"
  | "customer"
  | "number"

export type SalesWorkSort = `${SalesWorkSortKey}_${"asc" | "desc"}`

/** Server stage filter for `/api/sales-work/page`. */
export type SalesWorkStage =
  | "draft"
  | "issued"
  | "accepted"
  | "partially_fulfilled"
  | "fulfilled"
  | "cancelled"
  | "closed"
  | "declined"
  | "expired"
  /** Sent, still pending, validity ends within 7 days (`expiring_soon`). */
  | "expiring"
  /** Sent, still pending and not expired; declined quotes are left out. */
  | "waiting"

export type SalesWorkBucket = { count: number; total: string }

/**
 * `/api/sales-work/summary`: counts and totals per stage for one search and
 * type. Declined, expiring and expired sent quotes are also in `issued`.
 */
export type SalesWorkTotals = {
  draft: SalesWorkBucket
  issued: SalesWorkBucket
  accepted: SalesWorkBucket
  partially_fulfilled: SalesWorkBucket
  fulfilled: SalesWorkBucket
  cancelled: SalesWorkBucket
  declined: SalesWorkBucket
  expiring_soon: SalesWorkBucket
  expired: SalesWorkBucket
}

export type SalesWorkItem = {
  id: string
  work_number: string
  kind: SalesWorkKind
  status: SalesWorkStatus
  version: number
  party_id: string | null
  party_name: string | null
  memo: string
  warranty_policy_id: string | null
  /** The quote's own title (0136), such as "Event tablets rental". */
  title?: string | null
  /** The draft's look (0136), frozen into each issued version. */
  appearance?: DocumentAppearanceWire | null
  /** Who owns the quote, when the server says. */
  owner_name?: string | null
  /** Quote offer saved on the draft; null when not set (follow settings). */
  valid_until?: string | null
  terms?: string | null
  customer_reference?: string | null
  total: string
  keep_preview?: SalesWorkCommercialPreview | null
  refresh_preview?: SalesWorkCommercialPreview | null
  non_reserving: boolean
  has_price_changes: boolean
  has_availability_changes: boolean
  revalidation_token: string
  refresh_revalidation_token: string
  lines: SalesWorkLine[]
  fulfillments: {
    id: string
    document_id: string
    document_number: string
    total: string
    posted_at: string
  }[]
  created_at: string
  updated_at: string
  issued_at: string | null
  accepted_at: string | null
  cancelled_at: string | null
}

export type OrderReservation = {
  id: string
  work_item_id: string
  work_line_id: string
  variant_id: string | null
  device_id: string | null
  location_id: string
  location_code: string | null
  quantity: string
  status: "active" | "consumed" | "released" | "expired"
  expires_at: string | null
  release_reason: string
  created_at: string
  updated_at: string
}

export type SalesWorkFulfillmentResult = {
  fulfillment_id: string
  document: DocumentView
  work_item: SalesWorkItem
}

export type ReorderSuggestion = {
  variant_id: string
  product_name: string
  variant_name: string
  sku: string
  base_unit_symbol: string
  active_pack_version_id: string | null
  active_pack_name: string | null
  active_pack_symbol: string | null
  active_pack_stock_numerator: string | null
  active_pack_stock_denominator: string | null
  suggested_transaction_quantity: string | null
  reorder_point: string
  target_quantity: string
  on_hand: string
  outstanding_quantity: string
  inventory_position: string
  suggested_quantity: string
  needs_reorder: boolean
  item_eligible: boolean
  item_unavailable_reason: string | null
  preferred_supplier_id: string | null
  preferred_supplier_name: string | null
  preferred_supplier_active: boolean | null
  preferred_supplier_eligible: boolean
}

export type UserRecord = {
  id: string
  username: string
  role: Role
  job?: Job
  is_active: boolean
}

export type Account = {
  id: string
  code: string
  name: string
  nature: string
  report_group: string
  account_purpose: string
  is_control: boolean
  manual_posting_allowed: boolean
  is_system: boolean
  is_active: boolean
}

export type Period = {
  id: string
  name: string
  starts_on: string
  ends_on: string
  status: string
}

export type OpenPeriod = Pick<Period, "id" | "name" | "starts_on" | "ends_on">

export type PartyEntityType = "person" | "company" | "unknown"

export type Party = {
  entity_type?: PartyEntityType
  legal_name?: string | null
  address?: string | null
  contact_name?: string | null
  contact_email?: string | null
  contact_role?: string | null
  /** The contact person's mobile; never printed on documents. */
  contact_phone?: string | null
  /** A maps link (https) for the shop or office; opened or copied only. */
  map_url?: string | null
  /** More mobiles and emails for the party and its contact person; never printed on documents. */
  extra_phones?: string[]
  extra_emails?: string[]
  contact_extra_phones?: string[]
  contact_extra_emails?: string[]
  id: string
  display_name: string
  is_customer: boolean
  is_supplier: boolean
  notes: string
  phone?: string
  email?: string
  source_context?: "directory" | "sale" | "purchase" | "trade_in" | "import"
  created_at?: string
  customer_group_id: string | null
  customer_group_name: string | null
  customer_payment_terms_days: number | null
  customer_credit_limit?: string | null
  customer_group_credit_limit?: string | null
  effective_customer_credit_limit?: string | null
  has_overdue_receivables?: boolean
  supplier_payment_terms_days: number | null
  effective_customer_payment_terms_days: number
  effective_supplier_payment_terms_days: number
  is_active: boolean
  /** Changes whenever the profile picture changes; null without one. */
  avatar_version?: string | null
  /** When the profile last changed; send it back as `expected_updated_at`. */
  updated_at?: string
}

/** Where a customer's receivables stand (`/api/parties/customers`). */
export type CustomerBalance = "overdue" | "owing" | "settled"

export type CustomerSortKey = "name" | "owed" | "activity" | "added"

export type CustomerSort = `${CustomerSortKey}_${"asc" | "desc"}`

/** One Customers register row: the profile plus what is owed and when. */
export type CustomerRegisterRow = Party & {
  /** Still owed on open receivables (money string). */
  owed: string
  /** The part of `owed` past its due date (money string). */
  overdue_amount: string
  balance: CustomerBalance
  /** Transaction date of the latest posted document. */
  last_activity_on: string | null
}

export type CustomerRegisterPage = {
  rows: CustomerRegisterRow[]
  has_more: boolean
  /** Every customer the filters match, across all pages. */
  total: number
}

export type SupplierSort = `${"name" | "added"}_${"asc" | "desc"}`

/** One page of the Suppliers register (`/api/parties/suppliers`). */
export type SupplierRegisterPage = {
  rows: Party[]
  has_more: boolean
  /** Every supplier the filters match, across all pages. */
  total: number
}

export type PriceGroup = {
  id: string
  name: string
  is_default: boolean
  is_active: boolean
}

export type CustomerGroup = {
  id: string
  name: string
  price_group_id: string | null
  price_group_name: string | null
  payment_terms_days: number
  credit_limit?: string | null
  is_active: boolean
}

export type GroupPrice = {
  price_group_id: string
  price_group_name: string
  selling_price: string
}

export type ItemPricing = {
  item_kind: "variant" | "service"
  item_id: string
  base_selling_price: string | null
  group_prices: GroupPrice[]
}

export type ResolvedPrice = {
  price: string | null
  source_type: "price_group" | "base" | "manual" | "transaction_unit_manual"
  source_label: string
  price_group_id: string | null
}

export type PromotionSnapshot = {
  id: string
  name: string
  discount_kind: "percentage" | "fixed_qar"
  discount_value: string
  priority: number
  starts_at: string
  ends_at: string
}

export type PromotionSummary = {
  id: string
  name: string
  discount_kind: string
  discount_value: string
  priority: number
  starts_at: string
  ends_at: string
  is_active: boolean
}

export type PricingSnapshot = {
  source_type: "price_group" | "base" | "manual" | "transaction_unit_manual"
  source_label: string
  price_group_id: string | null
  configured_price: string | null
  final_unit_price: string
  overridden: boolean
  promotion?: PromotionSnapshot | null
  discount_entitlement?: string | null
  net_entitlement?: string | null
  manual_discount_replacement_reason?: string | null
  /** Staff line discount (0081), already part of `discount_entitlement`. */
  line_discount_amount?: string | null
  /** Present when the line discount was entered as a percent. */
  line_discount_percent?: string | null
}

export type Product = {
  id: string
  name: string
  brand: string
  brand_id?: string | null
  brand_name?: string | null
  brand_has_logo?: boolean
  category_id: string | null
  category_name: string | null
  attributes: CatalogAttribute[]
  notes: string
  is_active: boolean
  /** The name in the shop's second language (Arabic in Qatar). */
  local_name?: string | null
  /** Where the order is made: none, bar, kitchen or counter. */
  station?: ProductStation
  /** Sell will not add a sold-out product's items. */
  sold_out?: boolean
  /** What its items differ by, such as Size and Color; often none. */
  variation_names?: string[]
}

export type ProductStation = "none" | "bar" | "kitchen" | "counter"

/** Named badge colours (DESIGN.md) a menu section may use. */
export type CategoryColour =
  | "secondary"
  | "outline"
  | "info"
  | "success"
  | "warning"
  | "destructive"

export type Brand = {
  id: string
  name: string
  has_logo: boolean
  is_active: boolean
}

export type VariantImage = {
  id: string
  variant_id: string
  mime: string
  position: number
  is_primary: boolean
  is_active: boolean
}

export type CatalogAttribute = { name: string; value: string }

export type CatalogCategory = {
  id: string
  name: string
  is_active: boolean
  /** The section's place in the shop's menu order, from 0. */
  sort_order?: number
  colour?: CategoryColour | null
  icon?: string | null
}

export type CatalogBaseUnit = {
  id: string
  name: string
  symbol: string
  is_active: boolean
}

export type CatalogPackVersion = {
  id: string
  pack_key: string
  version: number
  variant_id: string
  name: string
  symbol: string
  stock_numerator: string
  stock_denominator: string
  is_active: boolean
  superseded_by_id: string | null
}

export type VariantUnitProfile = {
  variant_id: string
  tracking_mode: string
  base_unit_id: string | null
  base_unit_name: string | null
  base_unit_symbol: string | null
  stock_precision_class: "whole" | "measured" | null
  configuration_version: number
  status: "configured" | "legacy_unconfigured"
  packs: CatalogPackVersion[]
}

export type CatalogImportRow = {
  row_number: number
  product_name: string
  brand: string
  category: string
  sku: string
  barcode: string
  variant_name: string
  tracking_mode: string
  condition_default: string
  required_identifier_kind: string
  base_unit_symbol?: string
  stock_precision_class?: "" | "whole" | "measured"
  pack_name?: string
  pack_symbol?: string
  stock_numerator?: string
  stock_denominator?: string
  trim?: string
  base_selling_price?: string
  attributes: CatalogAttribute[]
  /** What this item differs by, such as Size: M (at most 3). */
  variations?: { name: string; value: string }[]
}

export type ServiceImportRow = {
  row_number: number
  name: string
  notes?: string
  base_selling_price?: string
}

export type CatalogImportIssue = {
  row_number: number
  field: string
  message: string
}

export type CatalogImportPreview = {
  preview_token: string
  row_count: number
  product_create_count: number
  variant_create_count: number
  service_create_count: number
  error_count: number
  rows: {
    row_number: number
    product_action: "create" | "use_existing"
    variant_action: "create"
  }[]
  issues: CatalogImportIssue[]
}

export type CatalogImportCommitResult = {
  imported_rows: number
  products_created: number
  variants_created: number
  trims_created: number
  services_created: number
  replayed: boolean
}

export type Variant = {
  id: string
  product_id: string
  trim_id: string | null
  trim_name: string | null
  sku: string
  barcode: string | null
  name: string
  tracking_mode: string
  condition_default: string
  required_identifier_kind: string | null
  base_unit_id?: string | null
  base_unit_name?: string | null
  base_unit_symbol?: string | null
  base_selling_price: string | null
  /** The owner's reference cost: shown to staff, never posted. */
  reference_cost?: string | null
  /** Made to order (owner decision D1): made when it sells, holds no stock. */
  stock_mode?: StockMode
  is_active: boolean
  /** Its value for each of the product's `variation_names`, in order. */
  variation_values?: string[]
}

export type StockMode = "counted" | "made_to_order"

/** What an outside source says about a scanned code, for Scan to fill. */
export type LookedUpProduct = {
  brand: string | null
  /** The product (model) name without brand, sizes or color. */
  name: string | null
  /** The source's full product title. */
  title: string | null
  kind: "device" | "accessory" | null
  /** The source's most specific category, such as "Mobile Phones". */
  category: string | null
  color: string | null
  /** "256 GB" or "1 TB". */
  storage: string | null
  /** RAM such as "12 GB". */
  memory: string | null
  specifications: CatalogAttribute[]
}

/** A field of `LookedUpProduct` that a look-up filled or offered. */
export type LookedUpField =
  | "brand"
  | "name"
  | "kind"
  | "category"
  | "color"
  | "storage"
  | "memory"
  | "specification"

/**
 * Where Scan to fill found a code: the shop's own items (`variant_ids`), an
 * outside source (`product`), or nowhere (every field empty).
 */
export type CatalogCodeLookup = {
  /** "shop", an outside source's id, or null for a miss. */
  source: string | null
  /** Its name for staff, such as "UPCitemdb". */
  source_name: string | null
  variant_ids: string[]
  product: LookedUpProduct | null
  /** Every outside source that found the code, in priority order. */
  sources: { id: string; name: string }[]
  /** The source of each filled field; `name` is a specification's row. */
  filled: { field: LookedUpField; name?: string; source: string }[]
  /** Another source's different value for a filled field. */
  alternatives: {
    field: LookedUpField
    name?: string
    value: string
    source: string
  }[]
  /** Product photos the sources offered, the main photo first. */
  photos: { url: string; source: string }[]
}

export type ProductTrim = {
  id: string
  product_id: string
  name: string
  position: number
  is_active: boolean
}

export type VariantSupplier = {
  supplier_id: string
  supplier_name: string
  receipt_count: number
  last_received_at: string
}

/** Accessory quantity on hand per location; no cost, so every role may read it. */
export type VariantStock = {
  variant_id: string
  base_unit_symbol: string | null
  /** Sum of `locations`; stock in transit is reported separately. */
  total: string
  in_transit: string
  locations: {
    location_id: string
    location_name: string
    is_current: boolean
    quantity: string
  }[]
}

export type Service = {
  id: string
  name: string
  notes: string
  base_selling_price: string | null
  is_active: boolean
}

export type IdentifierView = {
  id: string
  identifier_type: string
  value: string
  manufacturer_scope: string | null
}

export type DeviceWarrantyView = {
  id: string
  device_id: string
  policy_id: string | null
  sale_document_id: string | null
  starts_on: string | null
  ends_on: string | null
  coverage_text: string
  status: string
  not_legal_guidance: boolean
}

export type DeviceView = {
  id: string
  variant_id: string
  product_name: string
  product_brand: string
  /** The product's catalog category ("Laptops"); null when it has none. */
  product_category?: string | null
  /** The product's linked catalog brand; null when it has none. */
  brand_id?: string | null
  /** Whether that brand has a logo to show beside the device. */
  brand_has_logo?: boolean
  variant_name: string
  sku: string
  condition_at_acquisition: string
  status: string
  acquisition_cost: string | null
  current_cost: string | null
  notes: string
  location_id?: string | null
  location_code?: string | null
  location_name?: string | null
  identifiers: IdentifierView[]
  warranties: DeviceWarrantyView[]
}

export type DevicePage = {
  items: DeviceView[]
  next_cursor: string | null
}

export type JournalLineView = {
  line_no: number
  account_id: string
  debit: string
  credit: string
  party_id: string | null
  memo: string
}

export type LineIdentityView = {
  recorded_at_posting: boolean
  brand?: string | null
  trim_name?: string | null
  attributes?: CatalogAttribute[]
  product_name: string | null
  variant_name: string | null
  sku: string | null
  base_unit_name?: string | null
  base_unit_symbol?: string | null
  stock_precision_class?: "whole" | "measured" | null
  imeis: string[]
  serial: string | null
  serial_manufacturer_scope: string | null
  service_name: string | null
  pack_version_id?: string | null
  pack_name?: string | null
  pack_symbol?: string | null
  stock_numerator?: string | null
  stock_denominator?: string | null
  transaction_quantity?: string | null
  transaction_unit_cost?: string | null
  transaction_unit_price?: string | null
  partial_pack_fulfillment?: boolean | null
  allocated_entitlement?: boolean
  /** Item options frozen at posting (0119): group, choice and price each. */
  options?: LineOption[]
  /** The line's option set; a return names it to return this line. */
  options_key?: string
}

/** One item option frozen on a posted line, e.g. Milk: Oat milk +3.00. */
export type LineOption = { group: string; name: string; price: string }

/**
 * A choice in an option group; `price` is added to one unit. A choice may
 * use one counted ingredient (0124), such as an extra shot using beans:
 * `ingredient_quantity` of its stock unit for each unit sold.
 */
export type OptionChoice = {
  id: string
  name: string
  price: string
  ingredient_variant_id?: string | null
  ingredient_quantity?: string | null
}

/**
 * A shop's option group (0119), such as Milk or Extras. It asks for at least
 * `min_choices` (above zero: required) and at most `max_choices` choices, on
 * made-to-order items of the linked products.
 */
export type OptionGroup = {
  id: string
  name: string
  min_choices: number
  max_choices: number
  choices: OptionChoice[]
  product_ids: string[]
}

export type OptionGroups = { groups: OptionGroup[]; can_edit: boolean }

/** Saves a whole group; choices left out are turned off. */
export type OptionGroupWrite = {
  name: string
  min_choices: number
  max_choices: number
  choices: {
    id?: string
    name: string
    price: string
    ingredient_variant_id?: string
    ingredient_quantity?: string
  }[]
  product_ids: string[]
}

/** One ingredient of a recipe: how much of its stock unit one unit uses. */
export type RecipeLine = { ingredient_variant_id: string; quantity: string }

/**
 * A made-to-order item's recipe (0124). Selling one unit issues each
 * ingredient's quantity at its average cost; an empty list is no recipe.
 */
export type Recipe = { variant_id: string; lines: RecipeLine[] }

export const unrecordedLineIdentity: LineIdentityView = {
  recorded_at_posting: false,
  product_name: null,
  variant_name: null,
  sku: null,
  base_unit_name: null,
  base_unit_symbol: null,
  imeis: [],
  serial: null,
  serial_manufacturer_scope: null,
  service_name: null,
}

export type DocumentLineView = {
  line_no: number
  line_kind: string
  variant_id: string | null
  device_id: string | null
  service_id: string | null
  quantity: string
  unit_price: string
  unit_cost: string | null
  line_amount: string
  memo: string
  identity: LineIdentityView
  pricing?: PricingSnapshot | null
}

export type SettlementView = {
  id: string
  method: string
  amount: string
  terminal_reference: string | null
  cash_session_id: string | null
}

/** Live receivable state of a register row (`payment_state`). */
export type DocumentPaymentState =
  | "paid"
  | "partially_paid"
  | "unpaid"
  | "overdue"
  | "not_applicable"

export type DocumentSummary = {
  id: string
  doc_type: string
  status: string
  doc_number: string
  party_id: string | null
  party_name: string | null
  /**
   * Where `party_name` came from: frozen at issue, the latest owner
   * correction's revision, the current profile as a fallback, or
   * `not_applicable` without a party.
   */
  party_name_provenance?:
    | "recorded_at_issue"
    | "owner_correction"
    | "current_profile_fallback"
    | "not_applicable"
  originating_document_id: string | null
  total: string
  item_count: number
  posted_at: string | null
  /** Effective shop business date (`YYYY-MM-DD`), recorded or legacy. */
  transaction_date?: string | null
  transaction_date_source?: string | null
  transaction_sequence?: number | null
  search_text: string
  /**
   * Live open receivable for a sale (`"0.00"` when settled or never on
   * account); `null` for every other document type.
   */
  outstanding_amount: string | null
  /** Earliest receivable due date (`YYYY-MM-DD`) of an on-account sale. */
  due_on: string | null
  payment_state: DocumentPaymentState
  /** A posted reversal references this document (or its status is reversed). */
  reversed: boolean
  /** At least one posted sale return references this sale. */
  has_returns: boolean
}

export type DocumentPage = {
  rows: DocumentSummary[]
  has_more: boolean
  /** Shop business date used to classify overdue rows on this page. */
  business_date?: string
}

export type DocumentListRow = {
  id: string
  doc_type: string
  status: string
  doc_number: string
  party_id: string | null
  originating_document_id: string | null
  posted_at: string | null
  /** Effective business date (`YYYY-MM-DD`), recorded or legacy. */
  transaction_date?: string | null
  /** A posted reversal references this document (or its status is reversed). */
  reversed?: boolean
  party_name?: string | null
  total?: string
  item_count?: number
  search_text?: string
  lines?: DocumentLineView[]
}

export type DocumentView = {
  /** Additive v1 snapshot. Absent only for pre-upgrade API compatibility. */
  render_document?: RenderDocument
  render_document_sha256?: string

  id: string
  doc_type: string
  status: string
  doc_number: string
  period_id: string | null
  party_id: string | null
  originating_document_id: string | null
  linked_document_id: string | null
  sales_work_item_id?: string | null
  currency: string
  memo: string
  offset_amount: string | null
  posted_at: string | null
  /** Effective business date (`YYYY-MM-DD`), recorded or legacy. */
  transaction_date?: string | null
  transaction_date_source?: string | null
  transaction_sequence?: number | null
  /**
   * Cancelled: a posted reversal references this document (or its status is
   * reversed). A cancelled document otherwise stays `posted`.
   */
  reversed?: boolean
  journal_id: string | null
  /** Journal origin, e.g. `deposit_apply`. Generated apply documents cannot be reversed. */
  source?: string | null
  tax_status: string
  tax_applied: boolean
  lines: DocumentLineView[]
  journal_lines: JournalLineView[]
  settlements: SettlementView[]
  /** Posted on-account AR/AP amount. Not open balance. Not line total minus tender. */
  original_on_account: string
  /** Look frozen at posting (0136); absent → the original paper. */
  appearance?: DocumentAppearanceWire | null
  /** Document title frozen at posting (0136), such as "Phones and setup". */
  title?: string | null
  /** Who posted it, when the server says. */
  made_by_name?: string | null
}

export type SettlementInput = {
  method: string
  amount: string
  terminal_reference?: string | null
  cash_session_id?: string | null
}

export type IdentifierInput = {
  identifier_type: string
  value: string
  manufacturer_scope?: string | null
}

export type DeviceIntake = {
  variant_id: string
  condition: string
  unit_cost: string
  identifiers: IdentifierInput[]
  notes?: string | null
}

export type AccessoryIntake = {
  variant_id: string
  quantity: string
  unit_cost: string
  pack_version_id?: string | null
  supplier_lot_code?: string | null
  expiry_date?: string | null
  supplier_id?: string | null
}

export type SaleLineInput = {
  kind: string
  device_id?: string | null
  variant_id?: string | null
  service_id?: string | null
  quantity?: string | null
  unit_price: string
  pack_version_id?: string | null
  /**
   * Staff line discount on a direct invoice line (0081): money > 0 and at
   * most the line amount, or a percent (0 < p ≤ 100, two decimals) the server
   * converts. Never both. Any line discount replaces automatic promotions
   * for the whole invoice; omit when there is none.
   */
  discount_amount?: string
  discount_percent?: string
  /**
   * Chosen option ids on a made-to-order item (0119); `unit_price` includes
   * their prices. Sent (even empty) whenever the item has option groups, so
   * required groups are checked.
   */
  options?: string[]
  /**
   * A kitchen note on a table-service item (at most 140 characters, never a
   * card number), printed on the ticket the sale posts and not stored.
   */
  note?: string
}

/**
 * Optional staff payment-terms override on `POST /api/sales` (0081): either
 * `payment_terms_days` (0–3650) or `due_on` (`YYYY-MM-DD`, from the invoice
 * date up to 3650 days later), never both. Customer invoices only; rejected
 * for walk-in sales and accepted-order fulfillment.
 */
export type SalePaymentTermsOverride = {
  payment_terms_days?: number
  due_on?: string
}

export type PromotionPreviewRequest = {
  party_id?: string | null
  lines: {
    item_kind: "variant" | "service"
    item_id: string
    gross: string
    /** Intended staff line discount; any positive one disables promotions. */
    discount_amount?: string | null
    discount_percent?: string | null
  }[]
  /** Intended document manual discount (owner/accountant replacement). */
  manual_discount_amount?: string | null
}

/**
 * `discount`/`net`/`token` always describe what the active promotions would
 * give. `promotions_applied` is false when a staff discount replaces them.
 * The 0081 server always sends both flags; they are optional here so
 * existing callers and mocks stay valid (treat a missing flag as applied).
 */
export type PromotionPreview = {
  discount: string
  net: string
  token: string
  promotions_applied?: boolean
  promotions_replaced_by?: "line_discount" | "manual_discount" | null
}

export type CashSessionView = {
  id: string
  status: string
  opened_by_user_id: string
  opened_at: string
  closed_at: string | null
  opening_cash: string
  counted_cash: string | null
  expected_cash: string | null
  variance_amount: string | null
  notes: string
}

export type AvailabilityAmount = {
  status: "available" | "pending" | "unavailable"
  amount: string | null
}

export type ReconciliationSource = {
  document_id: string
  doc_number: string
  doc_type: string
  method: string
  direction: "in" | "out"
  amount: string
}

export type DailyReconciliation = {
  session_id: string
  session_status: string
  opened_by_user_id: string
  opening_cash: string
  cash_movements_in: string
  cash_movements_out: string
  tips_paid_out: string
  cash_settlements_in: string
  cash_settlements_out: string
  expected_cash: string
  counted_cash: AvailabilityAmount
  variance: AvailabilityAmount
  card_collected: AvailabilityAmount
  card_settled: AvailabilityAmount
  card_outstanding: AvailabilityAmount
  card_scope: "shop_all_posted_history" | "unavailable_for_role"
  sources: ReconciliationSource[]
  card_sources: ReconciliationSource[]
  correction_policy: string
}

export type ZCountAmount = { count: number; amount: string }

/** One till shift's day-close figures, frozen when the till closes. */
export type ZReport = {
  version: number
  session_id: string
  z_number: number | null
  opened_at: string
  opened_by_user_id: string
  until: string
  closed_by_user_id: string | null
  sales: {
    count: number
    items: string
    discounts: string
    service_charge: string
    tips: string
    net_sales: string
    total: string
    average_bill: string | null
  }
  order_types: {
    order_type: "dine_in" | "takeaway" | "delivery" | "other"
    count: number
    total: string
    guests: number
  }[]
  payments: { method: string; amount: string }[]
  returns: ZCountAmount
  cancellations: ZCountAmount
  cash: {
    opening: string
    brought_in: string
    taken_out: string
    tips_paid_out: string
    cash_payments: string
    expected: string
    counted: string | null
    variance: string | null
  }
}

/** Live while the till is open, final once closed, unavailable for tills closed before Z reports. */
export type ZReportView =
  | { status: "live" | "final"; report: ZReport }
  | { status: "unavailable"; report: null }

export type ExpenseCategory = {
  id: string
  name: string
  account_id: string
  account_code: string
  account_name: string
  is_active: boolean
}

export type DueQueueRow = {
  document_id: string
  doc_number: string
  doc_type: string
  party_id: string
  party_name: string
  entry_kind: "receivable" | "payable"
  posted_at: string
  due_on: string | null
  due_status: "overdue" | "due_today" | "upcoming" | "unavailable"
  payment_terms_days_snapshot: number | null
  payment_terms_snapshot_source:
    | "captured_at_posting"
    | "legacy_unknown"
    | "accepted_quote_revision"
    | "invoice_override"
  original_amount: string
  open_amount: string
}

export type WarrantyPolicy = {
  id: string
  name: string
  duration_days: number | null
  coverage_text: string
  not_legal_guidance: boolean
  is_active: boolean
}

export type WarrantyClaimSummary = {
  id: string
  warranty_id: string
  document_id: string | null
  status: string
  notes: string
  version: number
  device_id: string
  created_at: string
  updated_at: string
}

export type WarrantyClaimPageRecord = {
  claim: WarrantyClaimSummary
  snapshot: DeviceWarrantyView
  device: Pick<DeviceView, "id" | "identifiers">
}

export type WarrantyClaimPage = {
  items: WarrantyClaimPageRecord[]
  next_cursor: string | null
}

export type WarrantySnapshotPageRecord = {
  snapshot: DeviceWarrantyView
  device: Pick<DeviceView, "id" | "identifiers">
}

export type WarrantySnapshotPage = {
  items: WarrantySnapshotPageRecord[]
  next_cursor: string | null
}

export type WarrantyClaim = {
  id: string
  warranty_id: string
  document_id: string | null
  status: string
  notes: string
  version?: number
  device_id?: string
  sale_document_id?: string | null
  coverage_text?: string
  starts_on?: string | null
  ends_on?: string | null
  created_at?: string
  updated_at?: string
  events?: WarrantyClaimEvent[]
}

export type WarrantyClaimEvent = {
  from_status: string | null
  to_status: string
  notes_snapshot: string
  actor_user_id: string
  created_at: string
}

export type FulfillmentMode = "pickup" | "delivery" | "immediate_service"

export type FulfillmentEvent = {
  from_status: string | null
  to_status: string
  note: string
  actor_user_id: string
  created_at: string
}

export type FulfillmentLine = {
  document_line_id: string
  line_no: number
  line_kind: "device" | "accessory" | "service"
  quantity: string
  device_id: string | null
  variant_id: string | null
  service_id: string | null
  identity: LineIdentityView
}

export type FulfillmentRecord = {
  id: string
  sale_document_id: string
  mode: FulfillmentMode
  status: string
  version: number
  address_snapshot: string
  notes: string
  created_at: string
  updated_at: string
  lines: FulfillmentLine[]
  events: FulfillmentEvent[]
}

export type FulfillmentEligibleLine = {
  document_line_id: string
  line_no: number
  line_kind: "device" | "accessory" | "service"
  sold_quantity: string
  returned_quantity: string
  assigned_quantity: string
  remaining_quantity: string
  device_id: string | null
  variant_id: string | null
  service_id: string | null
  identity: LineIdentityView
}

export type FulfillmentWorkspace = {
  sale_document_id: string
  sale_status: "posted" | "reversed"
  delivery_enabled: boolean
  immediate_services_enabled: boolean
  records: FulfillmentRecord[]
  eligible_lines: FulfillmentEligibleLine[]
}

export type FulfillmentPreview = {
  document_title: string
  notification_subject: string
  notification_body: string
  address: string
  external_sending: false
}

export type JournalView = {
  id: string
  document_id: string
  period_id: string
  memo: string
  posted_at: string
  lines: JournalLineView[]
}

export type AccountBalance = {
  account_id: string
  code: string
  name: string
  nature: string
  report_group: string
  account_purpose: string
  debit: string
  credit: string
  balance: string
}

export type TrialBalance = {
  as_of: string | null
  accounts: AccountBalance[]
  total_debit: string
  total_credit: string
}

export type ProfitAndLoss = {
  from_date: string | null
  to_date: string | null
  income: AccountBalance[]
  cogs: AccountBalance[]
  expenses: AccountBalance[]
  gross_profit: string
  net_result: string
}

export type BalanceSheet = {
  as_of: string | null
  assets: AccountBalance[]
  liabilities: AccountBalance[]
  equity: AccountBalance[]
  current_result: string
  total_assets: string
  total_liabilities_and_equity: string
}

export type StockValuation = {
  location_context: {
    id: string
    code: string
    name: string
    allocation_status: "persisted_location_routing"
  }
  locations: {
    id: string
    code: string
    name: string
    device_count: number
    accessory_count: number
    device_total: string
    accessory_total: string
    total: string
  }[]
  devices: {
    device_id: string
    variant_id: string
    status: string
    current_cost: string
    location_id: string
    location_code: string
    location_name: string
  }[]
  accessories: {
    variant_id: string
    sku: string
    base_unit_symbol?: string | null
    quantity: string
    active_pack_name: string | null
    active_pack_symbol: string | null
    active_pack_stock_numerator: string | null
    active_pack_stock_denominator: string | null
    transaction_quantity_equivalent: string | null
    value: string
    average_unit_cost: string
    location_id: string
    location_code: string
    location_name: string
  }[]
  device_total: string
  accessory_total: string
  total: string
}

export type PartyBalance = {
  party_id: string
  display_name: string
  entry_kind: string
  open_amount: string
}

export type LedgerLine = {
  /** The business date (`YYYY-MM-DD`) the ledger filters and sorts by. */
  transaction_date: string
  transaction_sequence: number | null
  transaction_date_source: string
  /** When the entry was recorded, a UTC instant. */
  posted_at: string
  journal_id: string
  document_id: string
  account_id: string
  debit: string
  credit: string
  memo: string
}

export type OperationalReportKind =
  | "sales"
  | "purchases"
  | "returns"
  | "dues"
  | "shifts"
  | "audit"
  | "stock_age"
  | "sales_by_item"
  | "sales_by_section"
  | "sales_by_hour"
  | "sales_by_cashier"
  | "sales_by_channel"

export type OperationalReportRow = {
  id: string
  document_id?: string
  device_id?: string
  doc_number?: string
  doc_type?: string
  posted_at?: string
  item_name?: string
  supplier_name?: string
  category_name?: string | null
  category_snapshot_source?: string
  location_id?: string | null
  location_code?: string | null
  location_name?: string | null
  quantity?: string
  base_unit_symbol?: string | null
  pack_version_id?: string | null
  pack_name?: string | null
  pack_symbol?: string | null
  stock_numerator?: string | null
  stock_denominator?: string | null
  transaction_quantity?: string | null
  gross_sales?: string
  net_sales?: string
  cost?: string | null
  margin?: string | null
  purchase_value?: string
  gross_return?: string
  net_return?: string
  cost_effect?: string | null
  party_name?: string
  entry_kind?: string
  due_on?: string | null
  due_status?: string
  open_amount?: string
  status?: string
  opened_at?: string
  opened_by?: string
  opening_cash?: string
  expected_cash?: string | null
  counted_cash?: string | null
  variance?: string | null
  occurred_at?: string
  actor?: string
  action?: string
  entity_type?: string
  entity_id?: string
  product_name?: string
  variant_name?: string
  age_days?: number | null
  expiry_status?: "unavailable"
  current_cost?: string | null
  /** A sales summary group's name: item, section, hour, cashier or channel. */
  label?: string
  /** How many sales a summary group comes from. */
  sales_count?: number
  /** The shop-time hour (0–23) of a Sales by hour group. */
  hour?: number
  sku?: string | null
  /** Sales by channel: the commission expected at each sale's frozen percent. */
  commission?: string
  /** Sales by channel: net sales less that commission. */
  after_commission?: string
}

export type OperationalReport = {
  kind: OperationalReportKind
  definition: string
  availability: "available" | "empty" | "unavailable"
  unavailable_fields: string[]
  filters: {
    from_date: string | null
    to_date: string | null
    location_id: string | null
    entry_kind: string | null
    limit: number
  }
  rows: OperationalReportRow[]
  next_cursor: string | null
}

export type OperationalAlert = {
  id: string
  severity: string
  title: string
  description: string
  count: number
  action_label: string
  action_href: string
}

export type HomeSummary = {
  sales_total: string
  transactions: number
  available_devices: number
  catalog_empty: boolean
  parties_empty: boolean
  /** Today's table-service figures; null when the shop has no tables. */
  table_service?: TableServiceSummary | null
}

export type TableServiceSummary = {
  /** Tables with an open order, across the shop. */
  open_tables: number
  /** Today's sales over sales count, tips left out; null with no sales. */
  average_bill: string | null
  /** Today's three best-selling items by quantity. */
  top_items: { name: string; quantity: string }[]
}

export type ReadinessStep = {
  id: string
  label: string
  status:
    | "observed"
    | "missing"
    | "review_required"
    | "optional_observed"
    | "optional_not_recorded"
  description: string
  action_label: string
  action_href: string
}

export type LocalReadiness = {
  business_profile: BusinessProfile
  overall_status: "setup_required" | "recorded_facts_require_review"
  observed_required_steps: number
  required_steps: number
  manual_review_steps: number
  total_steps: number
  steps: ReadinessStep[]
  deferred_scope: string[]
}

export type PartyStatementLine = {
  document_id: string
  doc_type: string
  doc_number: string
  posted_at: string | null
  entry_kind: string
  amount: string
  open_amount: string
}

export type PartyActivityPage = {
  rows: DocumentSummary[]
  has_more: boolean
}

/** A staff note about a customer or supplier (`/api/parties/{id}/notes`). */
export type PartyNote = {
  id: string
  party_id: string
  body: string
  /** `YYYY-MM-DD`; only notes with a follow-up can be marked done. */
  follow_up_on: string | null
  created_by_user_id: string
  created_by_name: string
  created_at: string
  done_at: string | null
  done_by_name: string | null
  /** Set when the author or the owner changed the text or follow-up date. */
  edited_at: string | null
}

export type PartyNoteList = { rows: PartyNote[] }

export type OpenPartyDocument = {
  document_id: string
  doc_number: string
  doc_type: string
  entry_kind: string
  open_amount: string
}

/**
 * Spend a party's own credit on their open invoices or bills: customer
 * deposits and store credit, or supplier advances. Posts today only.
 */
export type CreditApplicationRequest = {
  period_id: string
  party_id: string
  allocations: { document_id: string; amount: string }[]
  idempotency_key: string
}

export type TradeInView = {
  purchase: DocumentView
  sale: DocumentView
  offset_amount: string
}

export type CardSettlementView = {
  id: string
  document: DocumentView
  clearing_amount: string
  fee_amount: string
  bank_amount: string
  terminal_reference: string | null
  status: string
}

export type PosBootstrap = {
  settings: ShopSettings
  open_periods: OpenPeriod[]
  parties: Party[]
  variants: Variant[]
  services: Service[]
  cash_sessions: CashSessionView[]
  warranty_policies: WarrantyPolicy[]
  products: Product[]
}

export type SellCustomer = {
  id: string
  display_name: string
  phone: string
  email: string
  avatar_version: string | null
  is_customer: boolean
  is_active: boolean
  has_overdue_receivables: boolean
}

export type SellVariant = {
  id: string
  sku: string
  barcode: string | null
  name: string
  tracking_mode: string
  base_selling_price: string | null
  /** The owner's reference cost: shown to staff, never posted. */
  reference_cost?: string | null
  /** A made-to-order item is never out of stock. */
  stock_mode?: StockMode
  base_unit_symbol: string | null
  is_active: boolean
  /** Product facts shown beside the item, so Sell reads no product list. */
  product_id: string
  product_name: string
  trim_name: string | null
  brand_id: string | null
  /** The brand record's name, else the product's own brand text. */
  brand_name: string
  brand_has_logo: boolean
  category_name: string | null
  attributes: CatalogAttribute[]
  /** Menu facts (owner decision D5). */
  category_id?: string | null
  category_sort_order?: number | null
  category_colour?: CategoryColour | null
  category_icon?: string | null
  local_name?: string | null
  station?: ProductStation
  sold_out?: boolean
  /** The item's main picture, when it has one. */
  image_id?: string | null
  /** What the product's items differ by, and this item's value for each. */
  variation_names?: string[]
  variation_values?: string[]
  /** Sellable units at the current location; null for made-to-order. */
  on_hand?: string | null
  /** Adding the item asks for option choices. */
  has_options?: boolean
}

export type SellService = {
  id: string
  name: string
  is_active: boolean
}

/** One till item's units now (`GET /api/pos/sell-stock`), as `SellVariant.on_hand`. */
export type SellStock = {
  variant_id: string
  on_hand: string | null
}

export type SellBootstrap = {
  open_periods: OpenPeriod[]
  customers: SellCustomer[]
  variants: SellVariant[]
  services: SellService[]
  cash_sessions: CashSessionView[]
}

/** Register summary-card bucket (`open` excludes `overdue`). */
export type RegisterPaymentFilter = "open" | "overdue" | "paid"

/** Register order column; due and total are sale scope only. */
export type RegisterSortKey = "date" | "due" | "total" | "customer" | "number"
/** `sort` on `/api/documents/page`, e.g. `due_asc`; omitted means `date_desc`. */
export type RegisterSort = `${RegisterSortKey}_${"asc" | "desc"}`

export type SalesSummaryBucket = {
  count: number
  /** Outstanding for open/overdue; invoice totals for paid. */
  amount: string
}

/** `GET /api/documents/sales-summary`; reversed and zero-total sales excluded. */
export type SalesSummary = {
  business_date: string
  /** The shop's currency code (ISO 4217, e.g. "QAR", "KWD"). */
  currency: string
  date_from: string | null
  date_to: string | null
  open: SalesSummaryBucket
  overdue: SalesSummaryBucket
  paid: SalesSummaryBucket
}

/** One read-only timeline entry; lists are oldest first. */
export type ActivityEvent = {
  at: string
  kind:
    | "draft_created"
    | "posted"
    | "corrected"
    | "pdf_generated"
    | "emailed"
    | "reminder_sent"
    | "public_link_created"
    | "public_link_viewed"
    | "public_pdf_downloaded"
    | "public_link_revoked"
    | "payment_received"
    | "deposit_applied"
    | "credit_applied"
    | "return_posted"
    | "credit_note_issued"
    | "reversed"
    | "created"
    | "issued"
    | "sent"
    | "accepted"
    | "declined"
    | "revised"
    | "link_shared"
    | "link_revoked"
    | "cancelled"
    | "converted"
  label: string
  actor_name?: string
  detail?: string
  /** Related document the viewer may open. */
  document_id?: string
}

export type PaymentReminder = {
  id: string
  document_id: string
  delivery_id: string
  recipient_email: string
  outstanding_amount: string
  due_on: string | null
  message: string | null
  created_at: string
  created_by_name: string | null
  /** Current delivery status (`queued`, `provider_accepted`, `suppressed`…). */
  delivery_status: string
  replayed: boolean
}

export type InvoiceShareLink = {
  id: string
  document_id: string
  state: "active" | "expired" | "revoked"
  created_at: string
  expires_at: string
  created_by_name: string | null
  revoked_at: string | null
  revoked_by_name: string | null
  first_viewed_at: string | null
  last_viewed_at: string | null
  view_count: number
  last_downloaded_at: string | null
  download_count: number
}

export type InvoiceShareLinkCreated = InvoiceShareLink & {
  /**
   * `{origin}/i/{business}/{invoice}#token=…`, returned once. An exact
   * idempotent replay returns `null`: revoke and create a new link instead.
   */
  url: string | null
  replayed: boolean
}

/** `GET /api/public/businesses/{business}/invoices/{id}` with a bearer token. */
export type PublicInvoice = {
  business_id: string
  invoice_id: string
  document_number: string
  render_document: RenderDocument
  render_document_sha256: string
  payment_state: DocumentPaymentState
  outstanding_amount: string
  due_on: string | null
  business_date: string
  currency: string
  /** The shop's location; the page shows amounts and dates in it. */
  location: ShopLocation
  link_expires_at: string
  pdf: { template: "simple" | "detailed"; paper: "a4" | "a5" | "thermal" }
}

/** Non-posting Sell working state. No received cash or posting authority. */
export type PosHeldCartLine = {
  client_line_id: string
  kind: "device" | "accessory" | "service"
  device_id?: string | null
  variant_id?: string | null
  service_id?: string | null
  quantity?: string | null
  unit_price: string
  pack_version_id?: string | null
  discount_amount?: string | null
  discount_percent?: string | null
  /** For the kitchen; 140 characters at most. Never posted with the sale. */
  note?: string | null
  /** Chosen option ids; `unit_price` includes them. Checked when posting. */
  options?: string[] | null
}
export type PosHeldTenderIntent = {
  method: "cash" | "card_terminal" | "bank_transfer" | "on_account"
  amount?: string | null
  terminal_reference?: string | null
  cash_session_id?: string | null
}
export type PosHeldCartContent = {
  schema_version: 1
  party_id: string | null
  memo: string | null
  discount_amount: string | null
  manual_discount_reason: string | null
  warranty_policy_id: string | null
  lines: PosHeldCartLine[]
  tender_intent?: PosHeldTenderIntent[] | null
  /** Restaurant orders (table service on); left out when unset. */
  order_type?: OrderType | null
  table_label?: string | null
  /** Guests at a dine-in table, 1 to 99 (0120). */
  guests?: number | null
  /** Delivery orders only: the delivery app or own riders (0125). */
  channel_id?: string | null
  /** The shop's service charge taken off this order (0122); left out when it applies. */
  service_charge_off?: boolean
  /** A tip typed before the order was held (0122); left out when empty. */
  tip?: string | null
}
export const ORDER_TYPES = ["dine_in", "takeaway", "delivery"] as const
export type OrderType = (typeof ORDER_TYPES)[number]
export type PosHeldCartSummary = {
  id: string
  status: "open" | "consumed" | "discarded"
  version: number
  party_id: string | null
  party_name: string | null
  line_count: number
  estimated_gross: string | null
  order_type: OrderType | null
  table_label: string | null
  guests: number | null
  /** The order number, taken when the order first went to the kitchen. */
  order_number: number | null
  kitchen_status: HeldKitchenStatus | null
  created_by_user_id: string
  created_by_name: string
  created_at: string
  updated_at: string
}
/** One task of the opening or closing list, with today's tick (0132). */
export type DayTask = {
  id: string
  list: "opening" | "closing"
  label: string
  ticked_by_name: string | null
  ticked_at: string | null
}
export type HandoverNote = {
  id: string
  note: string
  written_by_name: string
  written_at: string
}
export type DayLists = {
  /** The shop's business day the ticks are for. */
  business_date: string
  tasks: DayTask[]
  notes: HandoverNote[]
}
/** Where a held order's kitchen tickets stand (0121); null before any send. */
export type HeldKitchenStatus = "sent" | "ready" | "served"
/** The full held cart; the order type and table live in `content`. */
export type PosHeldCartView = Omit<
  PosHeldCartSummary,
  "order_type" | "table_label" | "guests"
> & {
  content: PosHeldCartContent
  order_business_date: string | null
  kitchen_sent_at: string | null
  /** The tickets this save sent to the kitchen, to print; empty on reads. */
  kitchen_tickets: KitchenTicket[]
  updated_by_user_id: string
  consumed_document_id: string | null
  consumed_document_number: string | null
  consumed_at: string | null
  discarded_at: string | null
}
export type PosHeldCartPage = {
  items: PosHeldCartSummary[]
  next_cursor: string | null
}

/** One-tap Sell key: an item sold by quantity or a service. */
export type PosQuickKeyKind = "variant" | "service"
export type PosQuickKeyRef = { kind: PosQuickKeyKind; id: string }
export type PosQuickKey = PosQuickKeyRef & {
  /** The item or service name now. */
  name: string
  /** False while the item or service is archived. */
  available: boolean
  /** The saved selling price, when there is one. */
  price?: string | null
  /** The item's main picture, when it has one. */
  image_id?: string | null
  /** True while the product is marked sold out. */
  sold_out?: boolean
}
export type PosQuickKeyPage = { name: string; keys: PosQuickKey[] }
/** The shop's quick-key layout; version 0 until someone saves one. */
export type PosQuickKeys = {
  pages: PosQuickKeyPage[]
  version: number
  can_edit: boolean
}

/** The shop's table plan (0121). */
export type DiningTable = {
  id: string
  label: string
  area: string | null
  seats: number | null
  sort_order: number
  updated_at: string
}
export type DiningTableWrite = {
  label: string
  area: string | null
  seats: number | null
  sort_order?: number
}

export const ROOM_STATES = ["clean", "dirty", "out_of_use"] as const
export type RoomState = (typeof ROOM_STATES)[number]

/** A hotel room (0135); its type is an ordinary made-to-order item. */
export type Room = {
  id: string
  label: string
  area: string | null
  variant_id: string
  type_name: string
  nightly_price: string | null
  housekeeping: RoomState
}
export type RoomType = {
  variant_id: string
  name: string
  nightly_price: string | null
}
export type Rooms = { rooms: Room[]; types: RoomType[] }
export type RoomWrite = {
  label: string
  area: string | null
  variant_id?: string
  new_type?: { name: string; nightly_price: string }
}

export type HousekeepingRoom = {
  id: string
  label: string
  area: string | null
  housekeeping: RoomState
  occupied: boolean
  leaving_today: boolean
  arriving_today: boolean
}

export type Stay = {
  id: string
  room_id: string
  room_label: string
  party_id: string
  guest_name: string
  guest_phone: string
  /** Business dates; the guest leaves on the morning of `departs_on`. */
  arrives_on: string
  departs_on: string
  nightly_rate: string
  guests: number
  nationality: string | null
  note: string | null
  status: "booked" | "in_house" | "checked_out" | "cancelled" | "no_show"
  version: number
  nights_billed: number
  /** The held cart that bills the rest, while one is open. */
  open_bill_id: string | null
}
export type Stays = { today: string; stays: Stay[] }
export type StayWrite = {
  id?: string
  expected_version?: number
  room_id: string
  party_id: string
  arrives_on: string
  departs_on: string
  nightly_rate: string
  guests: number
  nationality: string | null
  note: string | null
}
export type StayMove =
  | { to: "check_in" | "cancel" | "no_show" }
  | { to: "check_out"; charge: "stayed" | "booked" }

/**
 * A delivery channel (0125): a delivery app or the shop's own riders. An app
 * pays as its customer; the commission percent is what it keeps.
 */
export type SalesChannel = {
  id: string
  name: string
  /** Two places, "0.00" to "100.00". */
  commission_percent: string
  customer_id: string | null
  customer_name: string | null
  active: boolean
  updated_at: string
}
export type SalesChannelWrite = {
  name: string
  commission_percent: string
  customer_id: string | null
  active?: boolean
}

export const KITCHEN_STATIONS = ["kitchen", "bar", "counter"] as const
export type KitchenStation = (typeof KITCHEN_STATIONS)[number]
export type KitchenTicketStatus = "new" | "ready" | "done"
/** Positive quantity: make this many (more). Negative: stop. Zero: note changed. */
export type KitchenTicketLine = {
  /** Its place on the ticket. */
  position: number
  /** A cook ticked it as made. */
  ticked: boolean
  label: string
  local_label: string | null
  options: string
  quantity: string
  note: string
  added: boolean
  note_changed: boolean
}
export type KitchenTicket = {
  id: string
  station: KitchenStation
  status: KitchenTicketStatus
  held_cart_id: string | null
  document_id: string | null
  order_number: number | null
  order_type: OrderType | null
  table_label: string | null
  guests: number | null
  customer_name: string | null
  /** The order and table it is at now, when they changed since. */
  moved_order_number?: number | null
  moved_table?: string | null
  /** The order is not paid or closed yet. */
  order_open?: boolean
  created_by_name: string
  created_at: string
  ready_at: string | null
  done_at: string | null
  lines: KitchenTicketLine[]
}
export type KitchenBoard = {
  open: KitchenTicket[]
  done: KitchenTicket[]
}
