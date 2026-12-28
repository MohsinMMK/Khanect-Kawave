import {
  apiBlob,
  apiImage,
  apiRequest,
  apiText,
  apiTextResponse,
  ApiRequestError,
} from "@/lib/http"
import {
  appendCustomPropertyQuery,
  type CustomPropertyQuery,
} from "@/lib/custom-properties"
import { stepUpBody, type StepUpProof } from "@/lib/google-sign-in"
import { newIdempotencyKey } from "@/lib/idempotency"
import type { EncodedImage } from "./image-compress"
import type {
  Role,
  Job,
  CatalogCodeLookup,
  PosHeldCartContent,
  PosHeldCartView,
  PosHeldCartPage,
  PosQuickKeyRef,
  PosQuickKeys,
  OptionGroup,
  OptionGroups,
  OptionGroupWrite,
  Recipe,
  RecipeLine,
  Account,
  ActivityEvent,
  InvoiceShareLink,
  InvoiceShareLinkCreated,
  PaymentReminder,
  PublicInvoice,
  RegisterPaymentFilter,
  RegisterSort,
  SalesSummary,
  AuthUser,
  BalanceSheet,
  Brand,
  CardSettlementView,
  CatalogAttribute,
  CatalogBaseUnit,
  CatalogCategory,
  CategoryColour,
  CatalogImportCommitResult,
  CatalogImportPreview,
  CatalogImportRow,
  CatalogPackVersion,
  CustomerBalance,
  CustomerGroup,
  CustomerRegisterPage,
  CustomerSort,
  CashSessionView,
  DailyReconciliation,
  DeviceView,
  DevicePage,
  DueQueueRow,
  DocumentSettingsPatch,
  ShopLocationPatch,
  AdjustmentSummary,
  DocumentSummary,
  DocumentPage,
  DocumentView,
  ExpenseCategory,
  FulfillmentPreview,
  FulfillmentRecord,
  FulfillmentWorkspace,
  HomeSummary,
  InventoryAdjustment,
  InventoryTransfer,
  PromotionPreview,
  PromotionPreviewRequest,
  PromotionSummary,
  PurchaseOrderPage,
  SalesWorkPage,
  SalesWorkSort,
  SalesWorkStage,
  SalesWorkTotals,
  TransferSummary,
  JournalView,
  LocalReadiness,
  LotRegisterFilters,
  LotRegisterPage,
  ItemPricing,
  InventoryLocation,
  LabelPrinter,
  LabelPrinterWrite,
  DayLists,
  DayTask,
  DiningTable,
  DiningTableWrite,
  HousekeepingRoom,
  Rooms,
  RoomState,
  RoomWrite,
  StayMove,
  Stays,
  StayWrite,
  SalesChannel,
  SalesChannelWrite,
  KitchenBoard,
  KitchenStation,
  KitchenTicket,
  KitchenTicketStatus,
  LedgerLine,
  Party,
  PartyEntityType,
  PartyActivityPage,
  PartyNote,
  PartyNoteList,
  PosBootstrap,
  SellBootstrap,
  SellCustomer,
  SellStock,
  SellVariant,
  PartyBalance,
  CreditApplicationRequest,
  OpenPartyDocument,
  OpenPeriod,
  OperationalAlert,
  OperationalReport,
  OperationalReportKind,
  PartyStatementLine,
  Period,
  PriceGroup,
  Product,
  ProductStation,
  ProductTrim,
  VariantStock,
  VariantSupplier,
  ProfitAndLoss,
  PurchaseOrder,
  PurchaseOrderLineWrite,
  PurchaseOrderReceiptLineInput,
  PurchaseOrderReceiptResult,
  ReorderSuggestion,
  RetailCapabilities,
  OrderReservation,
  SalesWorkFulfillmentResult,
  SalesWorkItem,
  SalesWorkLineWrite,
  ResolvedPrice,
  Service,
  ServiceImportRow,
  SettlementInput,
  ShopSettings,
  StockMovementFilters,
  StockMode,
  StockMovementPage,
  StocktakeSession,
  StocktakeSummary,
  StockValuation,
  SupplierRegisterPage,
  SupplierSort,
  TradeInView,
  TrialBalance,
  UserRecord,
  Variant,
  VariantImage,
  VariantUnitProfile,
  WarrantyClaim,
  WarrantyClaimPage,
  WarrantySnapshotPage,
  WarrantySnapshotPageRecord,
  WarrantyPolicy,
  BusinessProfile,
  ZReportView,
} from "@/lib/types"

export { fetchHealth, fetchReady } from "./api-probes"
export { ApiRequestError }

/**
 * Signs in. With two-factor sign-in on, the first attempt answers
 * `two_factor_required`; the same request is sent again with `code`.
 */
export function login(username: string, password: string, code?: string) {
  return apiRequest<AuthUser>("POST", "/api/auth/login", {
    skipCsrf: true,
    body: code ? { username, password, code } : { username, password },
  })
}

function fetchMe() {
  return apiRequest<AuthUser>("GET", "/api/auth/me")
}

export async function fetchMeOrNull() {
  try {
    return await fetchMe()
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 401) {
      return null
    }
    throw error
  }
}

export function fetchPosBootstrap() {
  return apiRequest<PosBootstrap>("GET", "/api/pos/bootstrap")
}

export function fetchSellBootstrap() {
  return apiRequest<SellBootstrap>("GET", "/api/pos/sell-bootstrap")
}

/** The till's items alone: active items of active products, with product facts. */
export function fetchSellVariants() {
  return apiRequest<SellVariant[]>("GET", "/api/pos/sell-variants")
}

/** The till's customers alone: active, with what the till finds them by. */
export function fetchSellCustomers() {
  return apiRequest<SellCustomer[]>("GET", "/api/pos/sell-customers")
}

/** The till's units now for every item one posted document moved stock for. */
export function fetchSellStock(documentId: string) {
  return apiRequest<SellStock[]>(
    "GET",
    `/api/pos/sell-stock?document_id=${encodeURIComponent(documentId)}`
  )
}

export function fetchUsers() {
  return apiRequest<UserRecord[]>("GET", "/api/users")
}

export function createUser(body: {
  username: string
  password: string
  role: Role
  job: Job
}) {
  return apiRequest<UserRecord>("POST", "/api/users", { body })
}

export function patchUser(
  id: string,
  body: { is_active?: boolean; password?: string }
) {
  return apiRequest<UserRecord>("PATCH", `/api/users/${id}`, { body })
}

export function fetchSettings() {
  return apiRequest<ShopSettings>("GET", "/api/settings")
}

export function fetchHomeSummary() {
  return apiRequest<HomeSummary>("GET", "/api/home-summary")
}

export function fetchLocalReadiness() {
  return apiRequest<LocalReadiness>("GET", "/api/readiness")
}

export function patchSettings(
  body: ShopLocationPatch & {
    shop_name?: string
    /** Contact details printed on new documents; a blank string clears one. */
    business_address?: string
    business_phone?: string
    business_email?: string
    /** Kept with the shop's details; a blank string clears one. */
    business_website?: string
    commercial_registration?: string
    tax_number?: string
    tax_treatment?: string
    tax_configured?: boolean
    warranty_terms_text?: string
    warranty_duration_days?: number | null
    business_profile?: BusinessProfile
    capabilities?: RetailCapabilities
  }
) {
  return apiRequest<ShopSettings>("PATCH", "/api/settings", { body })
}

/** Owner/accountant "Invoices & quotes" settings; 409 `version_conflict` when stale. */
export function patchDocumentSettings(body: DocumentSettingsPatch) {
  return apiRequest<ShopSettings>("PATCH", "/api/settings/documents", { body })
}

/** Owner/accountant logo upload: PNG/JPEG/WebP base64 (no data: prefix), ≤256 KiB, no SVG. */
export function uploadBusinessLogo(body: {
  expected_version: number
  logo_base64: string
  logo_mime: "image/png" | "image/jpeg" | "image/webp"
}) {
  return apiRequest<ShopSettings>("POST", "/api/settings/logo", { body })
}

/** Clears the current logo; issued documents keep their frozen asset. */
export function removeBusinessLogo(expectedVersion: number) {
  return apiRequest<ShopSettings>("DELETE", "/api/settings/logo", {
    body: { expected_version: expectedVersion },
  })
}

/** Current logo bytes (staff cookie). Append `?v=${logo.sha256}` to bust caches. */
export function businessLogoUrl() {
  return "/api/settings/logo"
}

/** An immutable logo asset, e.g. the one frozen in an issued invoice. */
export function businessLogoAssetUrl(assetId: string) {
  return `/api/business-logos/${encodeURIComponent(assetId)}`
}

/**
 * Logo frozen in the customer's quote revision, via the link's bearer token
 * (anonymous; never a staff cookie). Returns null when the revision has none.
 */
export async function fetchCustomerQuoteLogo(
  business: string,
  quoteId: string,
  token: string,
  signal?: AbortSignal
): Promise<Blob | null> {
  const response = await fetch(
    `/api/public/businesses/${encodeURIComponent(business)}/quotes/${encodeURIComponent(quoteId)}/logo`,
    {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal,
      headers: { Authorization: `Bearer ${token}` },
    }
  )
  if (response.status === 404) return null
  const type = response.headers.get("Content-Type") ?? ""
  if (!response.ok || !/^image\/(png|jpeg|webp)$/.test(type)) {
    throw new ApiRequestError(
      "The quote logo is unavailable.",
      response.status,
      "quote_logo_unavailable"
    )
  }
  return response.blob()
}

export function fetchInventoryLocations() {
  return apiRequest<InventoryLocation[]>("GET", "/api/inventory/locations")
}

/**
 * One page of the purchase order register. The server filters, searches,
 * sorts and counts; `total` is every order matching the filters.
 */
export function fetchPurchaseOrderPage(
  filters: {
    /** `partial` and `received` follow receiving; the rest the order status. */
    status?: "draft" | "confirmed" | "partial" | "received" | "cancelled"
    supplier_id?: string
    search?: string
    /** `<updated|number|supplier|total>_<asc|desc>`; last changed first when absent. */
    sort?: string
    offset?: number
    limit?: number
  } & CustomPropertyQuery,
  signal?: AbortSignal
) {
  const params = registerParams(filters)
  return apiRequest<PurchaseOrderPage>(
    "GET",
    `/api/purchase-orders/page?${params}`,
    { signal }
  )
}

export function fetchPurchaseOrder(id: string) {
  return apiRequest<PurchaseOrder>("GET", `/api/purchase-orders/${id}`)
}

export function createPurchaseOrder(body: {
  idempotency_key: string
  supplier_id: string
  supplier_reference?: string
  memo?: string
  lines: PurchaseOrderLineWrite[]
}) {
  return apiRequest<PurchaseOrder>("POST", "/api/purchase-orders", { body })
}

export function updatePurchaseOrder(
  id: string,
  body: {
    expected_version: number
    supplier_id: string
    supplier_reference?: string
    memo?: string
    lines: PurchaseOrderLineWrite[]
  }
) {
  return apiRequest<PurchaseOrder>("PUT", `/api/purchase-orders/${id}`, {
    body,
  })
}

export function confirmPurchaseOrder(id: string, expectedVersion: number) {
  return apiRequest<PurchaseOrder>(
    "POST",
    `/api/purchase-orders/${id}/confirm`,
    {
      body: { expected_version: expectedVersion },
    }
  )
}

export function cancelPurchaseOrder(id: string, expectedVersion: number) {
  return apiRequest<PurchaseOrder>(
    "POST",
    `/api/purchase-orders/${id}/cancel`,
    {
      body: { expected_version: expectedVersion },
    }
  )
}

export function receivePurchaseOrder(
  id: string,
  body: {
    idempotency_key: string
    expected_version: number
    period_id: string
    memo?: string
    lines: PurchaseOrderReceiptLineInput[]
    settlements: SettlementInput[]
  }
) {
  return apiRequest<PurchaseOrderReceiptResult>(
    "POST",
    `/api/purchase-orders/${id}/receipts`,
    { body }
  )
}

export function fetchReorderPlanning() {
  return apiRequest<ReorderSuggestion[]>("GET", "/api/reorder-planning")
}

/**
 * One page of quotes, sales orders and held sales. Without `sort` or
 * `offset` it pages by `cursor` (newest change first); with either it pages
 * by `offset` in the chosen server order. The two cannot be mixed.
 */
export function fetchSalesWorkPage(
  params: {
    search?: string
    kind?: string
    stage?: SalesWorkStage
    cursor?: string | null
    sort?: SalesWorkSort
    offset?: number
    limit?: number
    /** One customer only; the server then pages by offset. */
    partyId?: string
  } & CustomPropertyQuery,
  signal?: AbortSignal
) {
  const search = new URLSearchParams()
  if (params.partyId) search.set("party_id", params.partyId)
  if (params.search) search.set("search", params.search)
  if (params.kind) search.set("kind", params.kind)
  if (params.stage) search.set("stage", params.stage)
  if (params.cursor) search.set("cursor", params.cursor)
  if (params.sort) search.set("sort", params.sort)
  if (params.offset !== undefined) search.set("offset", String(params.offset))
  if (params.limit) search.set("limit", String(params.limit))
  // The shop's quote properties; either one makes the page offset-paged.
  appendCustomPropertyQuery(search, params.cp_filters, params.cp_sort)
  const query = search.toString()
  return apiRequest<SalesWorkPage>(
    "GET",
    `/api/sales-work/page${query ? `?${query}` : ""}`,
    { signal }
  )
}

/** Stage counts and totals for the Quotes register's search and type. */
export function fetchSalesWorkSummary(
  params: { search?: string; kind?: string },
  signal?: AbortSignal
) {
  const search = new URLSearchParams()
  if (params.search) search.set("search", params.search)
  if (params.kind) search.set("kind", params.kind)
  const query = search.toString()
  return apiRequest<SalesWorkTotals>(
    "GET",
    `/api/sales-work/summary${query ? `?${query}` : ""}`,
    { signal }
  )
}

export function fetchSalesWorkItem(id: string) {
  return apiRequest<SalesWorkItem>("GET", `/api/sales-work/${id}`)
}

export function createSalesWork(body: {
  idempotency_key: string
  kind: SalesWorkItem["kind"]
  party_id: string | null
  memo?: string
  warranty_policy_id?: string | null
  /** Quote offer kept on the draft: last shop day as YYYY-MM-DD. */
  valid_until?: string | null
  terms?: string | null
  customer_reference?: string | null
  lines: SalesWorkLineWrite[]
}) {
  return apiRequest<SalesWorkItem>("POST", "/api/sales-work", { body })
}

export function issueSalesQuotation(id: string, expectedVersion: number) {
  return apiRequest<SalesWorkItem>("POST", `/api/sales-work/${id}/issue`, {
    body: { expected_version: expectedVersion },
  })
}

export function acceptSalesWork(
  id: string,
  body: {
    expected_version: number
    revalidation_token: string
    price_action: "refresh" | "keep"
  }
) {
  return apiRequest<SalesWorkItem>("POST", `/api/sales-work/${id}/accept`, {
    body,
  })
}

export function cancelSalesWork(id: string, expectedVersion: number) {
  return apiRequest<SalesWorkItem>("POST", `/api/sales-work/${id}/cancel`, {
    body: { expected_version: expectedVersion },
  })
}

export function fetchOrderReservations(id: string) {
  return apiRequest<OrderReservation[]>(
    "GET",
    `/api/sales-work/${id}/reservations`
  )
}

export function reserveOrderLines(
  id: string,
  body: {
    idempotency_key: string
    location_id?: string | null
    expires_at?: string | null
    lines: { work_line_id: string; quantity?: string; device_id?: string }[]
  }
) {
  return apiRequest<OrderReservation[]>(
    "POST",
    `/api/sales-work/${id}/reservations`,
    { body }
  )
}

export function releaseOrderReservation(id: string, reason: string) {
  return apiRequest<OrderReservation>(
    "POST",
    `/api/sales-work/reservations/${id}/release`,
    { body: { reason } }
  )
}

export function extendOrderReservation(
  id: string,
  body: { reason: string; expires_at?: string | null }
) {
  return apiRequest<OrderReservation>(
    "POST",
    `/api/sales-work/reservations/${id}/extend`,
    { body }
  )
}

export function fulfillSalesWork(
  id: string,
  body: {
    idempotency_key: string
    expected_version: number
    period_id: string
    memo?: string
    lines: { work_line_id: string; quantity: string }[]
    settlements: SettlementInput[]
  }
) {
  return apiRequest<SalesWorkFulfillmentResult>(
    "POST",
    `/api/sales-work/${id}/fulfillments`,
    { body }
  )
}

export function upsertReorderPolicy(
  variantId: string,
  body: {
    reorder_point: string
    target_quantity: string
    preferred_supplier_id: string | null
  }
) {
  return apiRequest<ReorderSuggestion>(
    "PUT",
    `/api/reorder-policies/${variantId}`,
    { body }
  )
}

export function deleteReorderPolicy(variantId: string) {
  return apiRequest<void>("DELETE", `/api/reorder-policies/${variantId}`)
}

function stockMovementSearch(filters: StockMovementFilters, csv = false) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") search.set(key, String(value))
  }
  if (csv) search.set("format", "csv")
  const query = search.toString()
  return `/api/inventory/stock-movements${query ? `?${query}` : ""}`
}

export function fetchStockMovements(filters: StockMovementFilters = {}) {
  return apiRequest<StockMovementPage>("GET", stockMovementSearch(filters))
}

/** One CSV page; `next_cursor` comes from the `x-next-cursor` header. */
export async function fetchStockMovementsCsv(
  filters: StockMovementFilters = {}
): Promise<{ csv: string; next_cursor: string | null }> {
  const { text, headers } = await apiTextResponse(
    "GET",
    stockMovementSearch(filters, true)
  )
  return { csv: text, next_cursor: headers.get("x-next-cursor") || null }
}

export function fetchStocktakes() {
  return apiRequest<StocktakeSummary[]>("GET", "/api/stocktakes")
}

export function createStocktake(body: {
  note?: string
  idempotency_key?: string
}) {
  return apiRequest<StocktakeSession>("POST", "/api/stocktakes", { body })
}

export function fetchStocktake(id: string) {
  return apiRequest<StocktakeSession>("GET", `/api/stocktakes/${id}`)
}

export function recordStocktakeCounts(
  id: string,
  body: {
    expected_version: number
    recount_confirmed?: boolean
    lines: {
      variant_id: string
      device_id?: string | null
      counted_quantity: string
    }[]
  }
) {
  return apiRequest<StocktakeSession>("PUT", `/api/stocktakes/${id}/counts`, {
    body,
  })
}

export function rebaseStocktake(
  id: string,
  body: { expected_version: number }
) {
  return apiRequest<StocktakeSession>("POST", `/api/stocktakes/${id}/rebase`, {
    body,
  })
}

export function approveStocktake(
  id: string,
  body: {
    expected_version: number
    period_id: string
    reason_code: string
    note?: string
    idempotency_key: string
    surplus_costs?: {
      variant_id: string
      unit_cost: string
      supplier_lot_code?: string | null
      expiry_date?: string | null
      supplier_id?: string | null
    }[]
    shortage_lots?: {
      variant_id: string
      lot_id?: string | null
      quantity: string
    }[]
  }
) {
  return apiRequest<StocktakeSession>("POST", `/api/stocktakes/${id}/approve`, {
    body,
  })
}

export function fetchAdjustments() {
  return apiRequest<AdjustmentSummary[]>("GET", "/api/inventory/adjustments")
}

export function createAdjustment(body: {
  idempotency_key: string
  period_id: string
  location_id?: string
  reason_code: string
  note?: string
  lines: {
    variant_id: string
    device_id?: string | null
    quantity_change: string
    unit_cost?: string
    supplier_lot_code?: string
    expiry_date?: string
    supplier_id?: string
    shortage_lots?: { lot_id?: string | null; quantity: string }[]
  }[]
}) {
  return apiRequest<InventoryAdjustment>("POST", "/api/inventory/adjustments", {
    body,
  })
}

export function fetchLotSettings(variantId: string) {
  return apiRequest<{
    variant_id: string
    lot_tracking: boolean
    expiry_tracking: boolean
    alert_window_days: number
  }>("GET", `/api/variants/${variantId}/lot-settings`)
}

export function putLotSettings(
  variantId: string,
  body: {
    lot_tracking: boolean
    expiry_tracking: boolean
    alert_window_days?: number
  }
) {
  return apiRequest<{
    variant_id: string
    lot_tracking: boolean
    expiry_tracking: boolean
    alert_window_days: number
  }>("PUT", `/api/variants/${variantId}/lot-settings`, { body })
}

export function fetchLotBalances(variantId: string, locationId?: string) {
  const query = locationId
    ? `?location_id=${encodeURIComponent(locationId)}`
    : ""
  return apiRequest<
    {
      lot_id: string | null
      supplier_id: string | null
      supplier_lot_code: string | null
      expiry_date: string | null
      location_id: string | null
      in_transit: boolean
      quantity: string
      sellable: boolean
      quarantined: boolean
      expired: boolean
    }[]
  >("GET", `/api/variants/${variantId}/lot-balances${query}`)
}

export function attributeLot(
  variantId: string,
  body: {
    idempotency_key: string
    location_id: string
    supplier_id: string
    supplier_lot_code: string
    expiry_date?: string | null
    quantity: string
    reason: string
  }
) {
  return apiRequest<{ lot_id: string }>(
    "POST",
    `/api/variants/${variantId}/lot-attribution`,
    { body }
  )
}

/** One page of the Batches & expiry register (owner/accountant). */
export function fetchLotRegister(
  filters: LotRegisterFilters,
  signal?: AbortSignal
) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(key, String(value))
  }
  return apiRequest<LotRegisterPage>(
    "GET",
    `/api/inventory/lots?${params.toString()}`,
    { signal }
  )
}

export function fetchTransfers() {
  return apiRequest<TransferSummary[]>("GET", "/api/inventory/transfers")
}

export function fetchTransfer(id: string) {
  return apiRequest<InventoryTransfer>("GET", `/api/inventory/transfers/${id}`)
}

export function createTransfer(body: {
  source_location_id: string
  dest_location_id: string
  note?: string
  idempotency_key?: string
  lines: { variant_id: string; device_id?: string | null; quantity: string }[]
}) {
  return apiRequest<InventoryTransfer>("POST", "/api/inventory/transfers", {
    body,
  })
}

export function cancelTransfer(id: string) {
  return apiRequest<InventoryTransfer>(
    "POST",
    `/api/inventory/transfers/${id}/cancel`,
    { body: {} }
  )
}

export function dispatchTransfer(
  id: string,
  body: { idempotency_key: string }
) {
  return apiRequest<InventoryTransfer>(
    "POST",
    `/api/inventory/transfers/${id}/dispatch`,
    { body }
  )
}

export function receiveTransfer(
  id: string,
  body: {
    idempotency_key: string
    lines: { variant_id: string; device_id?: string | null; quantity: string }[]
  }
) {
  return apiRequest<InventoryTransfer>(
    "POST",
    `/api/inventory/transfers/${id}/receive`,
    { body }
  )
}

export function returnTransfer(
  id: string,
  body: {
    idempotency_key: string
    lines: { variant_id: string; device_id?: string | null; quantity: string }[]
  }
) {
  return apiRequest<InventoryTransfer>(
    "POST",
    `/api/inventory/transfers/${id}/return`,
    { body }
  )
}

export function lossTransfer(
  id: string,
  body: {
    idempotency_key: string
    period_id: string
    reason_code: string
    note?: string
    lines: { variant_id: string; device_id?: string | null; quantity: string }[]
  }
) {
  return apiRequest<InventoryTransfer>(
    "POST",
    `/api/inventory/transfers/${id}/loss`,
    { body }
  )
}

export function createInventoryLocation(body: {
  code: string
  name: string
  is_current?: boolean
}) {
  return apiRequest<InventoryLocation>("POST", "/api/inventory/locations", {
    body,
  })
}

export function patchInventoryLocation(
  id: string,
  body: {
    code?: string
    name?: string
    is_active?: boolean
    is_current?: boolean
  }
) {
  return apiRequest<InventoryLocation>(
    "PATCH",
    `/api/inventory/locations/${id}`,
    { body }
  )
}

export function fetchDayLists() {
  return apiRequest<DayLists>("GET", "/api/day-lists")
}

export function saveDayList(list: DayTask["list"], tasks: string[]) {
  return apiRequest<DayLists>("PUT", `/api/day-lists/${list}`, {
    body: { tasks },
  })
}

export function tickDayTask(
  id: string,
  body: { ticked: boolean; business_date: string }
) {
  return apiRequest<DayLists>(
    "POST",
    `/api/day-lists/tasks/${encodeURIComponent(id)}/tick`,
    { body }
  )
}

/** `id` is made once per note, so a retry saves it once. */
export function addHandoverNote(body: { id: string; note: string }) {
  return apiRequest<DayLists>("POST", "/api/handover-notes", { body })
}

export function fetchDiningTables() {
  return apiRequest<DiningTable[]>("GET", "/api/dining-tables")
}

/** Sets the shop's service charge (0122). A null or blank percent turns it off. */
export function saveServiceCharge(body: {
  percent: string | null
  dine_in_only: boolean
}) {
  return apiRequest<ShopSettings>("PUT", "/api/settings/service-charge", {
    body,
  })
}

export function createDiningTable(body: DiningTableWrite) {
  return apiRequest<DiningTable>("POST", "/api/dining-tables", { body })
}

export function replaceDiningTable(id: string, body: DiningTableWrite) {
  return apiRequest<DiningTable>(
    "PUT",
    `/api/dining-tables/${encodeURIComponent(id)}`,
    { body }
  )
}

export function removeDiningTable(id: string) {
  return apiRequest<void>(
    "DELETE",
    `/api/dining-tables/${encodeURIComponent(id)}`
  )
}

export function fetchRooms() {
  return apiRequest<Rooms>("GET", "/api/rooms")
}

export function saveRoom(id: string | null, body: RoomWrite) {
  return id
    ? apiRequest<Rooms>("PUT", `/api/rooms/${encodeURIComponent(id)}`, { body })
    : apiRequest<Rooms>("POST", "/api/rooms", { body })
}

export function removeRoom(id: string) {
  return apiRequest<Rooms>("DELETE", `/api/rooms/${encodeURIComponent(id)}`)
}

export function fetchHousekeeping() {
  return apiRequest<HousekeepingRoom[]>("GET", "/api/housekeeping")
}

export function setRoomState(id: string, status: RoomState) {
  return apiRequest<HousekeepingRoom[]>(
    "PUT",
    `/api/housekeeping/${encodeURIComponent(id)}`,
    { body: { status } }
  )
}

export function fetchStays(from: string, to: string) {
  return apiRequest<Stays>("GET", `/api/stays?from=${from}&to=${to}`)
}

/** Books a stay, or changes the one whose id is given. */
export function saveStay(id: string | null, body: StayWrite) {
  return id
    ? apiRequest<void>("PUT", `/api/stays/${encodeURIComponent(id)}`, { body })
    : apiRequest<void>("POST", "/api/stays", { body })
}

/** Answers the open order to complete in Sell, when there is one. */
export function moveStay(id: string, expectedVersion: number, move: StayMove) {
  return apiRequest<{ held_cart_id: string | null }>(
    "POST",
    `/api/stays/${encodeURIComponent(id)}/move`,
    { body: { expected_version: expectedVersion, ...move } }
  )
}

export function billStay(id: string, through: "today" | "departure") {
  return apiRequest<{ held_cart_id: string }>(
    "POST",
    `/api/stays/${encodeURIComponent(id)}/bill`,
    { body: { through } }
  )
}

export function fetchSalesChannels() {
  return apiRequest<SalesChannel[]>("GET", "/api/sales-channels")
}

export function createSalesChannel(body: SalesChannelWrite) {
  return apiRequest<SalesChannel>("POST", "/api/sales-channels", { body })
}

export function replaceSalesChannel(id: string, body: SalesChannelWrite) {
  return apiRequest<SalesChannel>(
    "PUT",
    `/api/sales-channels/${encodeURIComponent(id)}`,
    { body }
  )
}

export function fetchKitchenBoard(station?: KitchenStation | null) {
  const query = station ? `?station=${encodeURIComponent(station)}` : ""
  return apiRequest<KitchenBoard>("GET", `/api/kitchen/board${query}`)
}

/** The tickets a sale made when it posted, to print. */
export function fetchSaleKitchenTickets(documentId: string) {
  return apiRequest<KitchenTicket[]>(
    "GET",
    `/api/kitchen/tickets?document_id=${encodeURIComponent(documentId)}`
  )
}

export function moveKitchenTicket(
  id: string,
  body: { from: KitchenTicketStatus; to: "ready" | "done" | "back" }
) {
  return apiRequest<KitchenTicket>(
    "POST",
    `/api/kitchen/tickets/${encodeURIComponent(id)}/move`,
    { body }
  )
}

export function tickKitchenLine(
  id: string,
  body: { position: number; ticked: boolean }
) {
  return apiRequest<KitchenTicket>(
    "POST",
    `/api/kitchen/tickets/${encodeURIComponent(id)}/tick`,
    { body }
  )
}

export function fetchLabelPrinters() {
  return apiRequest<LabelPrinter[]>("GET", "/api/label-printers")
}

/** One key per new printer: a retry returns the printer already added. */
export function createLabelPrinter(
  body: LabelPrinterWrite & { idempotency_key: string }
) {
  return apiRequest<LabelPrinter>("POST", "/api/label-printers", { body })
}

export function replaceLabelPrinter(
  id: string,
  body: LabelPrinterWrite & { expected_version: number }
) {
  return apiRequest<LabelPrinter>(
    "PUT",
    `/api/label-printers/${encodeURIComponent(id)}`,
    { body }
  )
}

export function removeLabelPrinter(id: string, expectedVersion: number) {
  return apiRequest<void>(
    "DELETE",
    `/api/label-printers/${encodeURIComponent(id)}`,
    { body: { expected_version: expectedVersion } }
  )
}

export function fetchAccounts() {
  return apiRequest<Account[]>("GET", "/api/accounts")
}

export function createAccount(body: {
  code: string
  name: string
  nature: string
  report_group: string
  account_purpose: string
  is_control?: boolean
  manual_posting_allowed?: boolean
}) {
  return apiRequest<Account>("POST", "/api/accounts", { body })
}

export function fetchPeriods() {
  return apiRequest<Period[]>("GET", "/api/periods")
}

export function fetchOpenPeriods() {
  return apiRequest<OpenPeriod[]>("GET", "/api/periods/open")
}

export function createPeriod(body: {
  name: string
  starts_on: string
  ends_on: string
}) {
  return apiRequest<Period>("POST", "/api/periods", { body })
}

export function closePeriod(id: string) {
  return apiRequest<Period>("POST", `/api/periods/${id}/close`)
}

export function reopenPeriod(id: string) {
  return apiRequest<Period>("POST", `/api/periods/${id}/reopen`)
}

export function fetchParties() {
  return apiRequest<Party[]>("GET", "/api/parties")
}

export function fetchParty(id: string) {
  return apiRequest<Party>("GET", `/api/parties/${id}`)
}

/**
 * A register's query: each set filter (a list joined by commas), then the
 * shop's own property filters and sort.
 */
function registerParams(
  filters: object & CustomPropertyQuery
): URLSearchParams {
  const { cp_filters, cp_sort, ...own } = filters
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(own)) {
    if (value === undefined) continue
    const text = Array.isArray(value)
      ? value.join(",")
      : String(value as string | number | boolean)
    if (text !== "") params.set(key, text)
  }
  return appendCustomPropertyQuery(params, cp_filters, cp_sort)
}

/** One page of the Customers register, filtered and ordered by the server. */
export function fetchCustomerRegister(
  filters: {
    status?: "active" | "archived"
    search?: string
    balance?: readonly CustomerBalance[]
    entity_type?: PartyEntityType
    customer_group_id?: string
    /** One customer by id. */
    id?: string
    sort?: CustomerSort
    offset?: number
    limit?: number
  } & CustomPropertyQuery,
  signal?: AbortSignal
) {
  return apiRequest<CustomerRegisterPage>(
    "GET",
    `/api/parties/customers?${registerParams(filters)}`,
    { signal }
  )
}

/** One page of the Suppliers register, filtered and ordered by the server. */
export function fetchSupplierRegister(
  filters: {
    status?: "active" | "archived"
    search?: string
    entity_type?: "person" | "company"
    /** One supplier by id. */
    id?: string
    sort?: SupplierSort
    offset?: number
    limit?: number
  } & CustomPropertyQuery,
  signal?: AbortSignal
) {
  return apiRequest<SupplierRegisterPage>(
    "GET",
    `/api/parties/suppliers?${registerParams(filters)}`,
    { signal }
  )
}

export function createParty(body: {
  entity_type?: PartyEntityType | null
  legal_name?: string | null
  address?: string | null
  contact_name?: string | null
  contact_email?: string | null
  contact_role?: string | null
  contact_phone?: string | null
  map_url?: string | null
  extra_phones?: string[]
  extra_emails?: string[]
  contact_extra_phones?: string[]
  contact_extra_emails?: string[]
  display_name: string
  is_customer: boolean
  is_supplier: boolean
  notes?: string
  phone?: string
  email?: string
  source_context?: "directory" | "sale" | "purchase" | "trade_in"
  customer_group_id?: string | null
  customer_payment_terms_days?: number | null
  customer_credit_limit?: string | null
  supplier_payment_terms_days?: number | null
}) {
  return apiRequest<Party>("POST", "/api/parties", { body })
}

export function updateParty(
  id: string,
  body: {
    entity_type?: PartyEntityType | null
    legal_name?: string | null
    address?: string | null
    contact_name?: string | null
    contact_email?: string | null
    contact_role?: string | null
    contact_phone?: string | null
    map_url?: string | null
    extra_phones?: string[]
    extra_emails?: string[]
    contact_extra_phones?: string[]
    contact_extra_emails?: string[]
    display_name: string
    is_customer: boolean
    is_supplier: boolean
    notes?: string
    phone?: string
    email?: string
    customer_group_id?: string | null
    customer_payment_terms_days?: number | null
    customer_credit_limit?: string | null
    supplier_payment_terms_days?: number | null
    expected_updated_at?: string
  }
) {
  return apiRequest<Party>("PATCH", `/api/parties/${id}`, { body })
}

export function fetchPartyStatement(id: string) {
  return apiRequest<PartyStatementLine[]>("GET", `/api/parties/${id}/statement`)
}

export function fetchPartyActivity(id: string, offset: number) {
  return apiRequest<PartyActivityPage>(
    "GET",
    `/api/parties/${id}/activity?offset=${offset}`
  )
}

export function fetchPartyNotes(id: string) {
  return apiRequest<PartyNoteList>("GET", `/api/parties/${id}/notes`)
}

/**
 * Adds a staff note. Pass one `idempotency_key` per attempt and reuse it on a
 * retry so a lost reply never adds a second copy; one is made when omitted.
 */
export function createPartyNote(
  id: string,
  body: {
    body: string
    follow_up_on?: string | null
    idempotency_key?: string
  }
) {
  return apiRequest<PartyNote>("POST", `/api/parties/${id}/notes`, {
    body: {
      ...body,
      idempotency_key: body.idempotency_key ?? newIdempotencyKey("party-note"),
    },
  })
}

export function setPartyNoteDone(id: string, noteId: string, done: boolean) {
  return apiRequest<PartyNote>(
    "POST",
    `/api/parties/${id}/notes/${noteId}/done`,
    { body: { done } }
  )
}

export function editPartyNote(
  id: string,
  noteId: string,
  body: { body: string; follow_up_on: string | null }
) {
  return apiRequest<PartyNote>(
    "POST",
    `/api/parties/${id}/notes/${noteId}/edit`,
    { body }
  )
}

export function removePartyNote(id: string, noteId: string) {
  return apiRequest<void>("POST", `/api/parties/${id}/notes/${noteId}/remove`)
}

export function archiveParty(id: string, expectedName: string, reason: string) {
  return apiRequest<Party>("POST", `/api/parties/${id}/archive`, {
    body: { expected_name: expectedName, reason },
  })
}

export function restoreParty(id: string) {
  return apiRequest<Party>("POST", `/api/parties/${id}/restore`)
}

/** The profile picture; `version` changes with it, so browsers re-fetch. */
export function partyAvatarUrl(id: string, version: string) {
  return `/api/parties/${encodeURIComponent(id)}/avatar?v=${encodeURIComponent(version)}`
}

export function setPartyAvatar(
  id: string,
  body: { bytes_base64: string; mime: string }
) {
  return apiRequest<Party>(
    "POST",
    `/api/parties/${encodeURIComponent(id)}/avatar`,
    { body }
  )
}

export function removePartyAvatar(id: string) {
  return apiRequest<Party>(
    "DELETE",
    `/api/parties/${encodeURIComponent(id)}/avatar`
  )
}

export function fetchPartyOpenDocuments(
  id: string,
  entryKind: "receivable" | "payable" | "customer_deposit" | "supplier_advance"
) {
  return apiRequest<OpenPartyDocument[]>(
    "GET",
    `/api/parties/${id}/open-documents?entry_kind=${encodeURIComponent(entryKind)}`
  )
}

export function fetchProducts() {
  return apiRequest<Product[]>("GET", "/api/products")
}

export function fetchCatalogCategories() {
  return apiRequest<CatalogCategory[]>("GET", "/api/catalog/categories")
}

export function createCatalogCategory(body: {
  name: string
  colour?: CategoryColour | null
  icon?: string | null
}) {
  return apiRequest<CatalogCategory>("POST", "/api/catalog/categories", {
    body,
  })
}

export function updateCatalogCategory(
  id: string,
  body: { name?: string; colour?: CategoryColour | null; icon?: string | null }
) {
  return apiRequest<CatalogCategory>("PATCH", `/api/catalog/categories/${id}`, {
    body,
  })
}

/** The whole menu order: every category id once, first to last. */
export function reorderCatalogCategories(ids: string[]) {
  return apiRequest<CatalogCategory[]>("PUT", "/api/catalog/categories/order", {
    body: { ids },
  })
}

export function fetchCatalogBaseUnits() {
  return apiRequest<CatalogBaseUnit[]>("GET", "/api/catalog/base-units")
}

export function createCatalogBaseUnit(body: { name: string; symbol: string }) {
  return apiRequest<CatalogBaseUnit>("POST", "/api/catalog/base-units", {
    body,
  })
}

/** A unit that items use cannot be renamed or turned off (409). */
export function updateCatalogBaseUnit(
  id: string,
  body: { name?: string; symbol?: string; is_active?: boolean }
) {
  return apiRequest<CatalogBaseUnit>("PATCH", `/api/catalog/base-units/${id}`, {
    body,
  })
}

export function previewCatalogImport(
  rows: CatalogImportRow[],
  services: ServiceImportRow[] = []
) {
  return apiRequest<CatalogImportPreview>(
    "POST",
    "/api/catalog/imports/preview",
    {
      body: { rows, services },
    }
  )
}

export function commitCatalogImport(body: {
  idempotency_key: string
  preview_token: string
  rows: CatalogImportRow[]
  services?: ServiceImportRow[]
}) {
  return apiRequest<CatalogImportCommitResult>(
    "POST",
    "/api/catalog/imports/commit",
    { body }
  )
}

export function fetchBrands() {
  return apiRequest<Brand[]>("GET", "/api/brands")
}

export function createBrand(body: {
  name: string
  logo_base64?: string
  logo_mime?: string
}) {
  return apiRequest<Brand>("POST", "/api/brands", { body })
}

export function updateBrand(
  id: string,
  body: {
    name?: string
    is_active?: boolean
    logo_base64?: string | null
    logo_mime?: string
  }
) {
  return apiRequest<Brand>("PATCH", `/api/brands/${encodeURIComponent(id)}`, {
    body,
  })
}

export function brandLogoUrl(id: string) {
  return `/api/brands/${encodeURIComponent(id)}/logo`
}

export function createProduct(body: {
  name: string
  brand_id?: string | null
  brand?: string
  category_id?: string | null
  attributes?: CatalogAttribute[]
  notes?: string
  is_active?: boolean
  local_name?: string | null
  station?: ProductStation
  sold_out?: boolean
}) {
  return apiRequest<Product>("POST", "/api/products", { body })
}

export function updateProduct(
  id: string,
  body: {
    name?: string
    brand_id?: string | null
    brand?: string
    category_id?: string | null
    attributes?: CatalogAttribute[]
    notes?: string
    is_active?: boolean
    local_name?: string | null
    station?: ProductStation
    sold_out?: boolean
  }
) {
  return apiRequest<Product>("PATCH", `/api/products/${id}`, { body })
}

export function fetchVariantImages(variantId: string) {
  return apiRequest<VariantImage[]>(
    "GET",
    `/api/variants/${encodeURIComponent(variantId)}/images`
  )
}

export function createVariantImage(
  variantId: string,
  body: {
    bytes_base64: string
    mime: string
    position?: number
    is_primary?: boolean
    small?: EncodedImage | null
  }
) {
  return apiRequest<VariantImage>(
    "POST",
    `/api/variants/${encodeURIComponent(variantId)}/images`,
    { body }
  )
}

/** The small copy of an item's photo, for cards and lists. */
export function variantThumbnailUrl(variantId: string, imageId: string) {
  return `${variantImageUrl(variantId, imageId)}?size=small`
}

export function variantImageUrl(variantId: string, imageId: string) {
  return `/api/variants/${encodeURIComponent(variantId)}/images/${encodeURIComponent(imageId)}`
}

export function updateVariantImage(
  variantId: string,
  imageId: string,
  body: {
    bytes_base64?: string
    mime?: string
    position?: number
    is_primary?: boolean
    is_active?: boolean
  }
) {
  return apiRequest<VariantImage>(
    "PATCH",
    variantImageUrl(variantId, imageId),
    { body }
  )
}

export function deleteVariantImage(variantId: string, imageId: string) {
  return apiRequest<void>("DELETE", variantImageUrl(variantId, imageId))
}

export function fetchVariants(productId?: string) {
  const query = productId ? `?product_id=${encodeURIComponent(productId)}` : ""
  return apiRequest<Variant[]>("GET", `/api/variants${query}`)
}

export function fetchVariantSuppliers(variantId: string) {
  return apiRequest<VariantSupplier[]>(
    "GET",
    `/api/variants/${variantId}/suppliers`
  )
}

export function fetchRecipe(variantId: string) {
  return apiRequest<Recipe>(
    "GET",
    `/api/variants/${encodeURIComponent(variantId)}/recipe`
  )
}

/** Saves the whole recipe in order; an empty list removes it. */
export function saveRecipe(variantId: string, lines: RecipeLine[]) {
  return apiRequest<Recipe>(
    "PUT",
    `/api/variants/${encodeURIComponent(variantId)}/recipe`,
    { body: { lines } }
  )
}

export function fetchVariantStock(variantId: string) {
  return apiRequest<VariantStock>("GET", `/api/variants/${variantId}/stock`)
}

export function fetchVariantByBarcode(barcode: string) {
  return apiRequest<Variant>(
    "GET",
    `/api/catalog/barcodes/${encodeURIComponent(barcode)}`
  )
}

/**
 * Scan to fill's look-up: the shop's items first, then outside sources. An
 * IMEI is sent as its first 8 digits (its TAC) only. Nothing is saved.
 */
export function lookupCatalogCode(
  body: { barcode: string } | { tac: string },
  signal?: AbortSignal
) {
  return apiRequest<CatalogCodeLookup>("POST", "/api/catalog/lookup", {
    body,
    signal,
  })
}

/** A photo a look-up offered, through the server so it can be kept. */
export function lookupPhotoUrl(url: string) {
  return `/api/catalog/lookup/photo?url=${encodeURIComponent(url)}`
}

export function fetchLookupPhoto(url: string, signal?: AbortSignal) {
  return apiImage(lookupPhotoUrl(url), { signal })
}

export function createVariant(
  productId: string,
  body: {
    sku: string
    barcode?: string | null
    name: string
    tracking_mode: string
    condition_default: string
    required_identifier_kind?: string | null
    base_unit_id?: string | null
    trim_id?: string | null
    /** Owner only; the API refuses it from anyone else. */
    reference_cost?: string | null
    stock_mode?: StockMode
    is_active?: boolean
  }
) {
  return apiRequest<Variant>("POST", `/api/products/${productId}/variants`, {
    body,
  })
}

/** A field left out keeps its saved value; `null` clears it. */
export function updateVariant(
  id: string,
  body: {
    sku?: string
    barcode?: string | null
    name?: string
    tracking_mode?: string
    condition_default?: string
    required_identifier_kind?: string | null
    base_unit_id?: string | null
    trim_id?: string | null
    /** Owner only; the API refuses it from anyone else. */
    reference_cost?: string | null
    stock_mode?: StockMode
    is_active?: boolean
    /** Corrects the item's own values: as many as it has now. */
    variation_values?: string[]
  }
) {
  return apiRequest<Variant>("PATCH", `/api/variants/${id}`, { body })
}

export function fetchProductTrims(productId: string) {
  return apiRequest<ProductTrim[]>("GET", `/api/products/${productId}/trims`)
}

export function updateProductTrim(
  productId: string,
  trimId: string,
  body: { name: string }
) {
  return apiRequest<ProductTrim>(
    "PATCH",
    `/api/products/${productId}/trims/${trimId}`,
    { body }
  )
}

/** Removes an edition; its items stay, without one. */
export function deleteProductTrim(productId: string, trimId: string) {
  return apiRequest<void>(
    "DELETE",
    `/api/products/${productId}/trims/${trimId}`
  )
}

export function fetchVariantUnitProfiles() {
  return apiRequest<VariantUnitProfile[]>("GET", "/api/catalog/unit-profiles")
}

export function validateCatalogConversion(body: {
  pack_version_id: string
  quantity: string
}) {
  return apiRequest<{
    pack_version_id: string
    transaction_quantity: string
    stock_quantity: string
    stock_precision_class: string
  }>("POST", "/api/catalog/conversions/validate", { body })
}

export function configureVariantUnit(
  id: string,
  body: {
    idempotency_key: string
    expected_version: number
    base_unit_id: string
    stock_precision_class: "whole" | "measured"
  }
) {
  return apiRequest<VariantUnitProfile>(
    "PUT",
    `/api/variants/${id}/unit-profile`,
    { body }
  )
}

export function createCatalogPack(
  variantId: string,
  body: {
    idempotency_key: string
    expected_variant_version: number
    name: string
    symbol: string
    stock_numerator: string
    stock_denominator: string
  }
) {
  return apiRequest<CatalogPackVersion>(
    "POST",
    `/api/variants/${variantId}/packs`,
    { body }
  )
}

export function reviseCatalogPack(
  packVersionId: string,
  body: {
    idempotency_key: string
    expected_variant_version: number
    name: string
    symbol: string
    stock_numerator: string
    stock_denominator: string
  }
) {
  return apiRequest<CatalogPackVersion>(
    "POST",
    `/api/catalog/packs/${packVersionId}/versions`,
    { body }
  )
}

export function fetchServices() {
  return apiRequest<Service[]>("GET", "/api/services")
}

export function createService(body: { name: string; notes?: string }) {
  return apiRequest<Service>("POST", "/api/services", { body })
}

export function updateService(
  id: string,
  body: { name?: string; notes?: string; is_active?: boolean }
) {
  return apiRequest<Service>("PATCH", `/api/services/${id}`, { body })
}

export function fetchPriceGroups() {
  return apiRequest<PriceGroup[]>("GET", "/api/pricing/groups")
}

export function createPriceGroup(body: {
  name: string
  is_default?: boolean
  is_active?: boolean
}) {
  return apiRequest<PriceGroup>("POST", "/api/pricing/groups", { body })
}

export function updatePriceGroup(
  id: string,
  body: { name: string; is_default?: boolean; is_active?: boolean }
) {
  return apiRequest<PriceGroup>("PATCH", `/api/pricing/groups/${id}`, {
    body,
  })
}

export function fetchCustomerGroups() {
  return apiRequest<CustomerGroup[]>("GET", "/api/customer-groups")
}

export function createCustomerGroup(body: {
  name: string
  price_group_id?: string | null
  payment_terms_days: number
  credit_limit?: string | null
  is_active?: boolean
}) {
  return apiRequest<CustomerGroup>("POST", "/api/customer-groups", { body })
}

export function updateCustomerGroup(
  id: string,
  body: {
    name: string
    price_group_id?: string | null
    payment_terms_days: number
    credit_limit?: string | null
    is_active?: boolean
  }
) {
  return apiRequest<CustomerGroup>("PATCH", `/api/customer-groups/${id}`, {
    body,
  })
}

export function fetchItemPricing(kind: "variant" | "service", id: string) {
  return apiRequest<ItemPricing>("GET", `/api/pricing/items/${kind}/${id}`)
}

export function replaceItemPricing(
  kind: "variant" | "service",
  id: string,
  body: {
    base_selling_price: string | null
    group_prices: { price_group_id: string; selling_price: string }[]
  }
) {
  return apiRequest<ItemPricing>("PUT", `/api/pricing/items/${kind}/${id}`, {
    body,
  })
}

export function previewPromotions(body: PromotionPreviewRequest) {
  return apiRequest<PromotionPreview>("POST", "/api/promotions/preview", {
    body,
  })
}

export function fetchPromotions() {
  return apiRequest<PromotionSummary[]>("GET", "/api/promotions")
}

export function resolvePrice(
  kind: "variant" | "service",
  id: string,
  partyId?: string
) {
  const params = new URLSearchParams({ item_kind: kind, item_id: id })
  if (partyId) params.set("party_id", partyId)
  return apiRequest<ResolvedPrice>("GET", `/api/pricing/resolve?${params}`)
}

export function fetchDocuments(docType?: string) {
  const query = docType ? `?doc_type=${encodeURIComponent(docType)}` : ""
  return apiRequest<DocumentSummary[]>("GET", `/api/documents${query}`)
}

export function fetchDocumentPage(
  filters: {
    scope:
      | "sale"
      | "sale_return"
      | "purchases"
      | "supplier_purchase"
      | "customer_purchase"
      | "purchase_return"
    search?: string
    date_from?: string
    date_to?: string
    oldest_first?: boolean
    offset?: number
    limit?: number
    /**
     * Sale scope only; applied by the server before paging. Several states
     * match any of them.
     */
    payment_state?: RegisterPaymentFilter | readonly RegisterPaymentFilter[]
    /** Overrides `oldest_first`; due and total are sale scope only. */
    sort?: RegisterSort
  } & CustomPropertyQuery,
  signal?: AbortSignal
) {
  const params = registerParams(filters)
  return apiRequest<DocumentPage>("GET", `/api/documents/page?${params}`, {
    signal,
  })
}

export function fetchSalesSummary(
  filters: { date_from?: string; date_to?: string } = {}
) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value)
  }
  const query = params.toString()
  return apiRequest<SalesSummary>(
    "GET",
    `/api/documents/sales-summary${query ? `?${query}` : ""}`
  )
}

export function fetchInvoiceActivity(id: string, signal?: AbortSignal) {
  return apiRequest<ActivityEvent[]>(
    "GET",
    `/api/documents/${encodeURIComponent(id)}/activity`,
    { signal }
  )
}

export function fetchQuoteActivity(id: string, signal?: AbortSignal) {
  return apiRequest<ActivityEvent[]>(
    "GET",
    `/api/sales-work/${encodeURIComponent(id)}/activity`,
    { signal }
  )
}

export function fetchPaymentReminders(id: string) {
  return apiRequest<PaymentReminder[]>(
    "GET",
    `/api/documents/${encodeURIComponent(id)}/reminders`
  )
}

export function sendPaymentReminder(
  id: string,
  body: { idempotency_key: string; recipient_email: string; message?: string }
) {
  return apiRequest<PaymentReminder>(
    "POST",
    `/api/documents/${encodeURIComponent(id)}/reminders`,
    { body }
  )
}

export function fetchInvoiceShareLinks(id: string) {
  return apiRequest<InvoiceShareLink[]>(
    "GET",
    `/api/documents/${encodeURIComponent(id)}/share-links`
  )
}

export function createInvoiceShareLink(
  id: string,
  body: { idempotency_key: string; expires_in_days?: number }
) {
  return apiRequest<InvoiceShareLinkCreated>(
    "POST",
    `/api/documents/${encodeURIComponent(id)}/share-links`,
    { body }
  )
}

export function revokeInvoiceShareLink(id: string, linkId: string) {
  return apiRequest<InvoiceShareLink>(
    "POST",
    `/api/documents/${encodeURIComponent(id)}/share-links/${encodeURIComponent(linkId)}/revoke`
  )
}

const publicInvoicePath = (business: string, id: string) =>
  `/api/public/businesses/${encodeURIComponent(business)}/invoices/${encodeURIComponent(id)}`

/** Token-bound customer view: no staff cookies or CSRF token are sent. */
export function fetchPublicInvoice(
  business: string,
  id: string,
  token: string
) {
  return apiRequest<PublicInvoice>("GET", publicInvoicePath(business, id), {
    anonymous: true,
    headers: { Authorization: `Bearer ${token}` },
  })
}

/**
 * Logo frozen in the linked invoice's issued snapshot, via the link's bearer
 * token (anonymous; never a staff cookie). Returns null when the invoice froze
 * no logo or the link no longer answers.
 */
export async function fetchPublicInvoiceLogo(
  business: string,
  invoiceId: string,
  token: string,
  signal?: AbortSignal
): Promise<Blob | null> {
  const response = await fetch(
    `${publicInvoicePath(business, invoiceId)}/logo`,
    {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal,
      headers: { Authorization: `Bearer ${token}` },
    }
  )
  if (response.status === 404) return null
  const type = response.headers.get("Content-Type") ?? ""
  if (!response.ok || !/^image\/(png|jpeg|webp)$/.test(type)) {
    throw new ApiRequestError(
      "The invoice logo is unavailable.",
      response.status,
      "invoice_logo_unavailable"
    )
  }
  return response.blob()
}

export function downloadPublicInvoicePdf(
  business: string,
  id: string,
  token: string
) {
  return apiBlob(`${publicInvoicePath(business, id)}/pdf`, {
    anonymous: true,
    headers: { Authorization: `Bearer ${token}` },
  })
}

export function fetchDocument(id: string) {
  return apiRequest<DocumentView>("GET", `/api/documents/${id}`)
}

export function fetchOriginReturns(id: string) {
  return apiRequest<DocumentView[]>("GET", `/api/documents/${id}/returns`)
}

export function fetchFulfillments(id: string) {
  return apiRequest<FulfillmentWorkspace>(
    "GET",
    `/api/documents/${id}/fulfillments`
  )
}

export function createFulfillment(
  id: string,
  body: {
    idempotency_key: string
    mode: "pickup" | "delivery" | "immediate_service"
    address?: string
    notes?: string
    lines: { line_no: number; quantity: string }[]
  }
) {
  return apiRequest<FulfillmentRecord>(
    "POST",
    `/api/documents/${id}/fulfillments`,
    { body }
  )
}

export function transitionFulfillment(
  id: string,
  body: {
    idempotency_key: string
    expected_version: number
    status: string
    note?: string
  }
) {
  return apiRequest<FulfillmentRecord>(
    "POST",
    `/api/fulfillments/${id}/transition`,
    { body }
  )
}

export function fetchFulfillmentPreview(id: string) {
  return apiRequest<FulfillmentPreview>(
    "GET",
    `/api/fulfillments/${id}/preview`
  )
}

export function reverseDocument(
  id: string,
  body: { idempotency_key: string; period_id: string; memo?: string }
) {
  return apiRequest<DocumentView>("POST", `/api/documents/${id}/reverse`, {
    body,
  })
}

/**
 * The posted invoice as the owner wants it now: the full wanted customer,
 * due date, reference and notes, checked against the copy they saw.
 */
export type InvoiceCorrectionInput = {
  expected_snapshot_version: number
  party_id: string | null
  invoice_date: string | null
  due_on: string | null
  customer_reference: string | null
  customer_notes: string | null
  reason: string
  /** One per attempt, reused on retry (`docs/api.md`). */
  idempotency_key: string
}

/** Where an owner correction may move the invoice date, or why it cannot. */
export type InvoiceDateWindow = {
  invoice_date: string | null
  earliest: string | null
  latest: string | null
  refusal: string | null
}

export function fetchInvoiceDateWindow(id: string, signal?: AbortSignal) {
  return apiRequest<InvoiceDateWindow>(
    "GET",
    `/api/documents/${id}/corrections/date-window`,
    { signal }
  )
}

/** Owner edit of a posted invoice; seals a new revision (`docs/api.md`). */
export function correctInvoice(
  id: string,
  body: InvoiceCorrectionInput,
  proof: StepUpProof
) {
  return apiRequest<DocumentView>("POST", `/api/documents/${id}/corrections`, {
    body: { ...body, ...stepUpBody(proof) },
  })
}

export function postPurchase(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/purchases", { body })
}

export function postSale(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/sales", { body })
}

export function previewSaleReturn(body: {
  original_sale_id: string
  devices?: { device_id: string }[]
  accessories?: { variant_id: string; options_key?: string; quantity: string }[]
  services?: { service_id: string; quantity?: string }[]
}) {
  return apiRequest<{ gross: string; net: string; allocation_mode: string }>(
    "POST",
    "/api/sales/returns/preview",
    { body }
  )
}

export function postSaleReturn(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/sales/returns", { body })
}

export function postPurchaseReturn(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/purchases/returns", { body })
}

export function postTradeIn(body: unknown) {
  return apiRequest<TradeInView>("POST", "/api/trade-ins", { body })
}

export function postReceipt(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/receipts", { body })
}

export function postPayment(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/payments", { body })
}

export function postDeposit(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/deposits", { body })
}

export function postDepositRefund(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/deposits/refunds", { body })
}

export function postAdvance(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/advances", { body })
}

export function postAdvanceRefund(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/advances/refunds", { body })
}

/** Pay a customer's open invoice with their deposit or store credit. */
export function postDepositApplication(body: CreditApplicationRequest) {
  return apiRequest<DocumentView>("POST", "/api/deposits/applications", {
    body,
  })
}

/** Pay a supplier's open bill with an advance already sent to them. */
export function postAdvanceApplication(body: CreditApplicationRequest) {
  return apiRequest<DocumentView>("POST", "/api/advances/applications", {
    body,
  })
}

export function postExpense(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/expenses", { body })
}

export function fetchExpenseCategories(includeInactive = false) {
  const query = includeInactive ? "?include_inactive=true" : ""
  return apiRequest<ExpenseCategory[]>("GET", `/api/expense-categories${query}`)
}

export function createExpenseCategory(body: {
  name: string
  account_id: string
  is_active?: boolean
}) {
  return apiRequest<ExpenseCategory>("POST", "/api/expense-categories", {
    body,
  })
}

export function updateExpenseCategory(
  id: string,
  body: { name: string; account_id: string; is_active?: boolean }
) {
  return apiRequest<ExpenseCategory>("PATCH", `/api/expense-categories/${id}`, {
    body,
  })
}

export function fetchDueQueue(entryKind: "receivable" | "payable") {
  return apiRequest<DueQueueRow[]>(
    "GET",
    `/api/due-queue?entry_kind=${entryKind}`
  )
}

export function postOpening(body: unknown) {
  return apiRequest<DocumentView>("POST", "/api/opening-balances", { body })
}

export function postJournal(body: unknown) {
  return apiRequest<JournalView>("POST", "/api/journals", { body })
}

/** Exact device filters the list routes apply before any cap or page. */
export type DeviceListFilter = {
  imei?: string
  serial?: string
  status?: string
  /** Exact model filter (0081), e.g. the editors' unit picker. */
  variant_id?: string
  /** One stock location, e.g. the transfer picker's From location. */
  location_id?: string
}

function deviceListSearch(params: DeviceListFilter | undefined) {
  const search = new URLSearchParams()
  if (params?.imei) search.set("imei", params.imei)
  if (params?.serial) search.set("serial", params.serial)
  if (params?.status) search.set("status", params.status)
  if (params?.variant_id) search.set("variant_id", params.variant_id)
  if (params?.location_id) search.set("location_id", params.location_id)
  return search
}

/**
 * The legacy device list: at most 200 rows. Use it for exact IMEI or serial
 * lookups; a picker reads `fetchAllDevices`, and a label reads
 * `fetchDevicesByIds`.
 */
export function fetchDevices(params?: DeviceListFilter, signal?: AbortSignal) {
  const query = deviceListSearch(params).toString()
  return apiRequest<DeviceView[]>(
    "GET",
    `/api/devices${query ? `?${query}` : ""}`,
    { signal }
  )
}

/**
 * One page of devices after a cursor. The pages follow the device id, so
 * the endpoint takes the shop's property filters (`cp_filters`) but never
 * a property sort.
 */
export function fetchDevicePage(
  params: DeviceListFilter & {
    cursor?: string | null
    limit?: number
    cp_filters?: CustomPropertyQuery["cp_filters"]
  },
  signal?: AbortSignal
) {
  const search = deviceListSearch(params)
  if (params.cursor) search.set("cursor", params.cursor)
  if (params.limit) search.set("limit", String(params.limit))
  appendCustomPropertyQuery(search, params.cp_filters)
  const query = search.toString()
  return apiRequest<DevicePage>(
    "GET",
    `/api/devices/page${query ? `?${query}` : ""}`,
    { signal }
  )
}

/** Most device ids one `ids` lookup may name (the server refuses more). */
export const DEVICE_IDS_PER_REQUEST = 100

/**
 * Exactly the named devices, read in chunks of `DEVICE_IDS_PER_REQUEST`, so
 * a screen can show each row's IMEI or serial however many devices the
 * shop has. Unknown ids are simply missing from the result.
 */
export async function fetchDevicesByIds(
  ids: readonly string[],
  signal?: AbortSignal
): Promise<DeviceView[]> {
  const wanted = [...new Set(ids.filter(Boolean))]
  const chunks: string[][] = []
  for (let at = 0; at < wanted.length; at += DEVICE_IDS_PER_REQUEST)
    chunks.push(wanted.slice(at, at + DEVICE_IDS_PER_REQUEST))
  const pages = await Promise.all(
    chunks.map((chunk) => {
      const search = new URLSearchParams({ ids: chunk.join(",") })
      return apiRequest<DeviceView[]>("GET", `/api/devices?${search}`, {
        signal,
      })
    })
  )
  return pages.flat()
}

/** Most devices a picker loads before it says the list is cut. */
export const DEVICE_LIST_MAX = 2000

/** Rows the legacy `/api/devices` list returns at most. */
export const DEVICE_LEGACY_LIMIT = 200

/**
 * Every device matching the filters. One legacy `/api/devices` request
 * answers a list under its 200-row cap; a list at the cap is read page by
 * page from `/api/devices/page` instead, so a picker never stops there.
 * Reading stops at `maxRows`; `complete` is then false so the screen can say
 * so and point to an exact IMEI or serial search.
 */
export async function fetchAllDevices(
  params: DeviceListFilter,
  {
    maxRows = DEVICE_LIST_MAX,
    signal,
  }: { maxRows?: number; signal?: AbortSignal } = {}
): Promise<{ devices: DeviceView[]; complete: boolean }> {
  const first = await fetchDevices(params, signal)
  if (first.length < DEVICE_LEGACY_LIMIT && first.length <= maxRows)
    return { devices: first, complete: true }
  const devices: DeviceView[] = []
  let cursor: string | null = null
  do {
    const page: DevicePage = await fetchDevicePage(
      { ...params, cursor, limit: 100 },
      signal
    )
    devices.push(...page.items)
    cursor = page.next_cursor
  } while (cursor && devices.length < maxRows)
  return {
    devices: devices.slice(0, maxRows),
    complete: !cursor && devices.length <= maxRows,
  }
}

export function fetchDevice(id: string) {
  return apiRequest<DeviceView>("GET", `/api/devices/${id}`)
}

export function updateDevice(id: string, body: { notes: string }) {
  return apiRequest<DeviceView>("PATCH", `/api/devices/${id}`, { body })
}

export function correctIdentifier(
  deviceId: string,
  body: {
    identifier_id: string
    new_value: string
    manufacturer_scope?: string | null
    reason: string
  }
) {
  return apiRequest<DeviceView>(
    "POST",
    `/api/devices/${deviceId}/identifier-corrections`,
    { body }
  )
}

export function releaseDeviceHold(deviceId: string) {
  return apiRequest<DeviceView>("POST", `/api/devices/${deviceId}/release-hold`)
}

export function writeOffDevice(
  deviceId: string,
  body: { idempotency_key: string; period_id: string; memo?: string }
) {
  return apiRequest<DocumentView>(
    "POST",
    `/api/devices/${deviceId}/write-off`,
    {
      body,
    }
  )
}

export function fetchCashSessions() {
  return apiRequest<CashSessionView[]>("GET", "/api/cash-sessions")
}

export function fetchCashReconciliation(id: string) {
  return apiRequest<DailyReconciliation>(
    "GET",
    `/api/cash-sessions/${id}/reconciliation`
  )
}

export function fetchCashZReport(id: string) {
  return apiRequest<ZReportView>("GET", `/api/cash-sessions/${id}/z-report`)
}

export function openCashSession(body: {
  opening_cash: string
  notes?: string
  idempotency_key?: string
}) {
  return apiRequest<CashSessionView>("POST", "/api/cash-sessions", { body })
}

export function moveCash(
  id: string,
  body: {
    idempotency_key: string
    period_id: string
    kind: string
    amount: string
    memo?: string
  }
) {
  return apiRequest<DocumentView>(
    "POST",
    `/api/cash-sessions/${id}/movements`,
    {
      body,
    }
  )
}

export function closeCashSession(
  id: string,
  body: {
    idempotency_key: string
    period_id: string
    counted_cash: string
    notes?: string
  }
) {
  return apiRequest<CashSessionView>("POST", `/api/cash-sessions/${id}/close`, {
    body,
  })
}

export function postCardSettlement(body: unknown) {
  return apiRequest<CardSettlementView>("POST", "/api/card-settlements", {
    body,
  })
}

export function fetchTrialBalance(asOf?: string) {
  const query = asOf ? `?as_of=${encodeURIComponent(asOf)}` : ""
  return apiRequest<TrialBalance>("GET", `/api/reports/trial-balance${query}`)
}

export function fetchTrialBalanceCsv(asOf?: string) {
  const params = new URLSearchParams({ format: "csv" })
  if (asOf) params.set("as_of", asOf)
  return apiText("GET", `/api/reports/trial-balance?${params.toString()}`)
}

export function fetchProfitAndLossCsv(fromDate?: string, toDate?: string) {
  const params = new URLSearchParams({ format: "csv" })
  if (fromDate) params.set("from_date", fromDate)
  if (toDate) params.set("to_date", toDate)
  return apiText("GET", `/api/reports/profit-and-loss?${params.toString()}`)
}

export function fetchBalanceSheetCsv(asOf?: string) {
  const params = new URLSearchParams({ format: "csv" })
  if (asOf) params.set("as_of", asOf)
  return apiText("GET", `/api/reports/balance-sheet?${params.toString()}`)
}

export function fetchProfitAndLoss(fromDate?: string, toDate?: string) {
  const params = new URLSearchParams()
  if (fromDate) params.set("from_date", fromDate)
  if (toDate) params.set("to_date", toDate)
  const query = params.toString()
  return apiRequest<ProfitAndLoss>(
    "GET",
    `/api/reports/profit-and-loss${query ? `?${query}` : ""}`
  )
}

export function fetchBalanceSheet(asOf?: string) {
  const query = asOf ? `?as_of=${encodeURIComponent(asOf)}` : ""
  return apiRequest<BalanceSheet>("GET", `/api/reports/balance-sheet${query}`)
}

export function fetchGeneralLedger(params?: {
  account_id?: string
  from_date?: string
  to_date?: string
}) {
  const search = new URLSearchParams()
  if (params?.account_id) search.set("account_id", params.account_id)
  if (params?.from_date) search.set("from_date", params.from_date)
  if (params?.to_date) search.set("to_date", params.to_date)
  const query = search.toString()
  return apiRequest<LedgerLine[]>(
    "GET",
    `/api/reports/general-ledger${query ? `?${query}` : ""}`
  )
}

export function fetchStockValuation() {
  return apiRequest<StockValuation>("GET", "/api/reports/stock-valuation")
}

export function fetchStockValuationCsv() {
  return apiText("GET", "/api/reports/stock-valuation?format=csv")
}

export function fetchAr() {
  return apiRequest<PartyBalance[]>("GET", "/api/reports/ar")
}

export function fetchAp() {
  return apiRequest<PartyBalance[]>("GET", "/api/reports/ap")
}

export function fetchArCsv() {
  return apiText("GET", "/api/reports/ar?format=csv")
}

export function fetchApCsv() {
  return apiText("GET", "/api/reports/ap?format=csv")
}

export type OperationalReportFilters = {
  from_date?: string
  to_date?: string
  location_id?: string
  entry_kind?: string
  cursor?: string
  limit?: number
}

function operationalReportSearch(
  filters: OperationalReportFilters,
  format?: "csv"
) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") search.set(key, String(value))
  }
  if (format) search.set("format", format)
  return search.toString()
}

export function fetchOperationalReport(
  kind: OperationalReportKind,
  filters: OperationalReportFilters
) {
  const query = operationalReportSearch(filters)
  return apiRequest<OperationalReport>(
    "GET",
    `/api/reports/operational/${kind}${query ? `?${query}` : ""}`
  )
}

export function fetchOperationalReportCsv(
  kind: OperationalReportKind,
  filters: Omit<OperationalReportFilters, "cursor" | "limit">
) {
  const query = operationalReportSearch(filters, "csv")
  return apiText("GET", `/api/reports/operational/${kind}?${query}`)
}

export function fetchOperationalAlerts() {
  return apiRequest<OperationalAlert[]>("GET", "/api/operational-alerts")
}

/** One saved device warranty with its device, however old (a link). */
export function fetchDeviceWarranty(id: string, signal?: AbortSignal) {
  return apiRequest<WarrantySnapshotPageRecord>(
    "GET",
    `/api/device-warranties/${encodeURIComponent(id)}`,
    { signal }
  )
}

export function fetchWarrantySnapshotPage(
  params: {
    search?: string
    status?: string
    cursor?: string | null
    limit?: number
  },
  signal?: AbortSignal
) {
  const search = new URLSearchParams()
  if (params.search) search.set("search", params.search)
  if (params.status) search.set("status", params.status)
  if (params.cursor) search.set("cursor", params.cursor)
  if (params.limit) search.set("limit", String(params.limit))
  const query = search.toString()
  return apiRequest<WarrantySnapshotPage>(
    "GET",
    `/api/device-warranties/page${query ? `?${query}` : ""}`,
    { signal }
  )
}

export function fetchWarrantyPolicies() {
  return apiRequest<WarrantyPolicy[]>("GET", "/api/warranty-policies")
}

export function createWarrantyPolicy(body: {
  name: string
  duration_days?: number | null
  coverage_text?: string
}) {
  return apiRequest<WarrantyPolicy>("POST", "/api/warranty-policies", { body })
}

export function fetchWarrantyClaimPage(
  params: {
    search?: string
    status?: string
    cursor?: string | null
    limit?: number
  },
  signal?: AbortSignal
) {
  const search = new URLSearchParams()
  if (params.search) search.set("search", params.search)
  if (params.status) search.set("status", params.status)
  if (params.cursor) search.set("cursor", params.cursor)
  if (params.limit) search.set("limit", String(params.limit))
  const query = search.toString()
  return apiRequest<WarrantyClaimPage>(
    "GET",
    `/api/warranty-claims/page${query ? `?${query}` : ""}`,
    { signal }
  )
}

export function fetchWarrantyClaim(id: string) {
  return apiRequest<WarrantyClaim>("GET", `/api/warranty-claims/${id}`)
}

export function createWarrantyClaim(body: {
  warranty_id: string
  notes?: string
}) {
  return apiRequest<WarrantyClaim>("POST", "/api/warranty-claims", { body })
}

export function patchWarrantyClaim(
  id: string,
  body: { expected_version: number; status?: string; notes?: string }
) {
  return apiRequest<WarrantyClaim>("PATCH", `/api/warranty-claims/${id}`, {
    body,
  })
}

export function createPosHeldCart(body: {
  idempotency_key: string
  content: PosHeldCartContent
  /** Send what is new to the kitchen with this save (table service). */
  send_to_kitchen?: boolean
}) {
  return apiRequest<PosHeldCartView>("POST", "/api/pos-held-carts", { body })
}
export function fetchPosHeldCart(id: string) {
  return apiRequest<PosHeldCartView>(
    "GET",
    `/api/pos-held-carts/${encodeURIComponent(id)}`
  )
}
export function fetchPosHeldCartPage(cursor?: string | null) {
  const query = new URLSearchParams({ limit: "50" })
  if (cursor) query.set("cursor", cursor)
  return apiRequest<PosHeldCartPage>("GET", `/api/pos-held-carts/page?${query}`)
}
export function updatePosHeldCart(
  id: string,
  body: {
    expected_version: number
    content: PosHeldCartContent
    send_to_kitchen?: boolean
  }
) {
  return apiRequest<PosHeldCartView>(
    "PUT",
    `/api/pos-held-carts/${encodeURIComponent(id)}`,
    { body }
  )
}
/** Moves items to another open order, or to a new one. */
export function movePosHeldItems(
  id: string,
  body: {
    expected_version: number
    lines: { client_line_id: string; quantity?: string }[]
    to:
      | { kind: "order"; held_cart_id: string; expected_version: number }
      | { kind: "new"; idempotency_key: string; table_label?: string }
  }
) {
  return apiRequest<{ from: PosHeldCartView; to: PosHeldCartView }>(
    "POST",
    `/api/pos-held-carts/${encodeURIComponent(id)}/move-items`,
    { body }
  )
}
export function fetchOptionGroups() {
  return apiRequest<OptionGroups>("GET", "/api/option-groups")
}
/** Creates a group, or saves an existing one whole when `id` is given. */
export function saveOptionGroup(body: OptionGroupWrite, id?: string) {
  return id
    ? apiRequest<OptionGroup>(
        "PUT",
        `/api/option-groups/${encodeURIComponent(id)}`,
        { body }
      )
    : apiRequest<OptionGroup>("POST", "/api/option-groups", { body })
}
export function archiveOptionGroup(id: string) {
  return apiRequest<void>(
    "DELETE",
    `/api/option-groups/${encodeURIComponent(id)}`
  )
}
export function fetchPosQuickKeys() {
  return apiRequest<PosQuickKeys>("GET", "/api/pos-quick-keys")
}
/** Saves the whole layout over `expectedVersion` (null for the first save). */
export function savePosQuickKeys(
  pages: { name: string; keys: PosQuickKeyRef[] }[],
  expectedVersion: number | null
) {
  return apiRequest<{ version: number }>("PUT", "/api/pos-quick-keys", {
    body: { pages, expected_version: expectedVersion },
  })
}
export function discardPosHeldCart(id: string, version: number) {
  return apiRequest<void>(
    "DELETE",
    `/api/pos-held-carts/${encodeURIComponent(id)}?expected_version=${version}`
  )
}
