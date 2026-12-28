import type { QueryClient, QueryKey } from "@tanstack/react-query"
import type { CustomRecordKind } from "./custom-properties"
import { businessQueryKey } from "./session-runtime"

export type WarrantyPagesFilter = {
  scope: "devices" | "claim"
  search: string
  status: string
}

export const keys = {
  get posHeldCarts() {
    return businessQueryKey(["pos-held-carts"] as const)
  },
  /** The shop's item option groups (Milk, Extras) for Sell and Catalog. */
  get optionGroups() {
    return businessQueryKey(["option-groups"] as const)
  },
  get posQuickKeys() {
    return businessQueryKey(["pos-quick-keys"] as const)
  },
  me: ["auth", "me"] as const,
  /** Whether sign-up and Google sign-in are open; public, not per shop. */
  publicLifecycleStatus: ["public", "lifecycle-status"] as const,
  get sellCustomers() {
    return businessQueryKey(["sell", "customers"] as const)
  },
  get sellVariants() {
    return businessQueryKey(["sell", "variants"] as const)
  },
  get sellServices() {
    return businessQueryKey(["sell", "services"] as const)
  },
  get sellCash() {
    // All till mutations invalidate keys.cash, including the Sell list.
    return businessQueryKey(["cash-sessions", "sell"] as const)
  },
  get settings() {
    return businessQueryKey(["settings"] as const)
  },
  get shopNotices() {
    return businessQueryKey(["shop-notices"] as const)
  },
  get homeSummary() {
    return businessQueryKey(["home-summary"] as const)
  },
  get transactionDate() {
    return businessQueryKey(["transaction-date"] as const)
  },
  get readiness() {
    return businessQueryKey(["readiness"] as const)
  },
  /** Prefix of every inventory query: locations, movements, stocktakes, adjustments, transfers and lots. */
  get inventory() {
    return businessQueryKey(["inventory"] as const)
  },
  get labelPrinters() {
    return businessQueryKey(["label-printers"] as const)
  },
  get dayLists() {
    return businessQueryKey(["day-lists"] as const)
  },
  get diningTables() {
    return businessQueryKey(["dining-tables"] as const)
  },
  get rooms() {
    return businessQueryKey(["rooms"] as const)
  },
  get housekeeping() {
    return businessQueryKey(["housekeeping"] as const)
  },
  /** Prefix of every range of hotel stays. */
  get stays() {
    return businessQueryKey(["stays"] as const)
  },
  get salesChannels() {
    return businessQueryKey(["sales-channels"] as const)
  },
  /** Prefix of every kitchen board query (one per station filter). */
  get kitchen() {
    return businessQueryKey(["kitchen"] as const)
  },
  /** A record kind's custom properties with every record's values. */
  customProperties: (kind: CustomRecordKind) =>
    businessQueryKey(["custom-properties", kind] as const),
  /** Prefix of every kind's custom properties, for lookups across kinds. */
  get allCustomProperties() {
    return businessQueryKey(["custom-properties"] as const)
  },
  /** One record's history, newest first. */
  recordActivity: (kind: CustomRecordKind, id: string) =>
    businessQueryKey(["record-activity", kind, id] as const),
  /** The link picker's search for one property. */
  recordLinkSearch: (propertyId: string, text: string) =>
    businessQueryKey(["record-links", propertyId, text] as const),
  get inventoryLocations() {
    return businessQueryKey(["inventory", "locations"] as const)
  },
  stockMovements: (filters: Record<string, string | number | undefined>) =>
    businessQueryKey(["inventory", "stock-movements", filters] as const),
  variantStock: (id: string) =>
    businessQueryKey(["inventory", "variant-stock", id] as const),
  get stocktakes() {
    return businessQueryKey(["inventory", "stocktakes"] as const)
  },
  stocktake: (id: string) =>
    businessQueryKey(["inventory", "stocktakes", id] as const),
  get adjustments() {
    return businessQueryKey(["inventory", "adjustments"] as const)
  },
  get transfers() {
    return businessQueryKey(["inventory", "transfers"] as const)
  },
  get lots() {
    return businessQueryKey(["inventory", "lots"] as const)
  },
  lotSettings: (variantId: string | null) =>
    businessQueryKey(["inventory", "lots", "settings", variantId] as const),
  lotBalances: (variantId: string | null) =>
    businessQueryKey(["inventory", "lots", "balances", variantId] as const),
  /** Pages of the Batches & expiry register; under `lots`, so lot changes refresh it. */
  lotRegister: (filters: string) =>
    businessQueryKey(["inventory", "lots", "register", filters] as const),
  transfer: (id: string) =>
    businessQueryKey(["inventory", "transfers", id] as const),
  get purchaseOrders() {
    return businessQueryKey(["purchase-orders"] as const)
  },
  purchaseOrder: (id: string) =>
    businessQueryKey(["purchase-orders", id] as const),
  /** Register pages; `purchaseOrders` is their prefix for invalidation. */
  purchaseOrderPages: (filter: string) =>
    businessQueryKey(["purchase-orders", "pages", filter] as const),
  get salesWork() {
    return businessQueryKey(["sales-work"] as const)
  },
  salesWorkPages: (filter: string) =>
    businessQueryKey(["sales-work", "pages", filter] as const),
  salesWorkSummary: (filter: string) =>
    businessQueryKey(["sales-work", "summary", filter] as const),
  salesWorkItem: (id: string) => businessQueryKey(["sales-work", id] as const),
  /** Every invoice draft register page (prefix for invalidation). */
  get invoiceDraftPages() {
    return businessQueryKey(["invoice-drafts", "pages"] as const)
  },
  invoiceDrafts: (filter: string) =>
    businessQueryKey(["invoice-drafts", "pages", filter] as const),
  invoiceDraft: (id: string) =>
    businessQueryKey(["invoice-drafts", "one", id] as const),
  get reorderPlanning() {
    return businessQueryKey(["reorder-planning"] as const)
  },
  get users() {
    return businessQueryKey(["users"] as const)
  },
  get accounts() {
    return businessQueryKey(["accounts"] as const)
  },
  get periods() {
    return businessQueryKey(["periods"] as const)
  },
  get openPeriods() {
    return businessQueryKey(["periods", "open"] as const)
  },
  get parties() {
    return businessQueryKey(["parties"] as const)
  },
  /** Customers register pages; under `parties`, so party changes refresh it. */
  customerRegister: (query: string) =>
    businessQueryKey(["parties", "customer-register", query] as const),
  /** Suppliers register pages; under `parties`, so party changes refresh it. */
  supplierRegister: (query: string) =>
    businessQueryKey(["parties", "supplier-register", query] as const),
  party: (id: string) => businessQueryKey(["parties", id] as const),
  partyStatement: (id: string) =>
    businessQueryKey(["parties", id, "statement"] as const),
  partyActivity: (id: string, offset: number) =>
    businessQueryKey(["parties", id, "activity", offset] as const),
  partyNotes: (id: string) =>
    businessQueryKey(["parties", id, "notes"] as const),
  /** Pages of one customer's posted documents for the sheet's lists. */
  partyDocumentPages: (id: string) =>
    businessQueryKey(["parties", id, "activity", "pages"] as const),
  /** Pages of one customer's quotes and orders; under `sales-work` so edits refresh it. */
  partySalesWorkPages: (id: string) =>
    businessQueryKey(["sales-work", "party", id, "pages"] as const),
  partyOpenDocuments: (id: string, kind: string) =>
    businessQueryKey(["parties", id, "open-documents", kind] as const),
  get products() {
    return businessQueryKey(["products"] as const)
  },
  get brands() {
    return businessQueryKey(["brands"] as const)
  },
  /** A made-to-order item's recipe. */
  variantRecipe: (id: string) =>
    businessQueryKey(["variants", id, "recipe"] as const),
  variantImages: (id: string) =>
    businessQueryKey(["variants", id, "images"] as const),
  get catalogCategories() {
    return businessQueryKey(["catalog", "categories"] as const)
  },
  get catalogBaseUnits() {
    return businessQueryKey(["catalog", "base-units"] as const)
  },
  get catalogUnitProfiles() {
    return businessQueryKey(["catalog", "unit-profiles"] as const)
  },
  get variants() {
    return businessQueryKey(["variants"] as const)
  },
  get services() {
    return businessQueryKey(["services"] as const)
  },
  get priceGroups() {
    return businessQueryKey(["pricing", "groups"] as const)
  },
  get customerGroups() {
    return businessQueryKey(["customer-groups"] as const)
  },
  itemPricing: (kind: string, id: string) =>
    businessQueryKey(["pricing", "items", kind, id] as const),
  documents: (docType?: string) =>
    businessQueryKey(["documents", docType ?? "all"] as const),
  documentPages: (filter: string) =>
    businessQueryKey(["documents", "pages", filter] as const),
  document: (id: string) => businessQueryKey(["documents", "one", id] as const),
  variantSuppliers: (id: string) =>
    businessQueryKey(["documents", "variant-suppliers", id] as const),
  fulfillments: (id: string) =>
    businessQueryKey(["documents", id, "fulfillments"] as const),
  fulfillmentPreview: (id: string) =>
    businessQueryKey(["fulfillments", id, "preview"] as const),
  devices: (filter: string) => businessQueryKey(["devices", filter] as const),
  devicePages: (filter: string) =>
    businessQueryKey(["devices", "pages", filter] as const),
  device: (id: string) => businessQueryKey(["devices", "one", id] as const),
  get cash() {
    return businessQueryKey(["cash-sessions"] as const)
  },
  cashReconciliation: (id: string) =>
    businessQueryKey(["cash-sessions", id, "reconciliation"] as const),
  cashZReport: (id: string) =>
    businessQueryKey(["cash-sessions", id, "z-report"] as const),
  get expenseCategories() {
    return businessQueryKey(["expense-categories"] as const)
  },
  dueQueue: (kind: string) => businessQueryKey(["due-queue", kind] as const),
  get operationalAlerts() {
    return businessQueryKey(["operational-alerts"] as const)
  },
  operationalReport: (kind: string, filters: Record<string, string>) =>
    businessQueryKey(["reports", "operational", kind, filters] as const),
  /** The shop's agents, their settings and whether this person manages them. */
  get agents() {
    return businessQueryKey(["agents"] as const)
  },
  /** Every cached range of the shop calendar (prefix of `calendarRange`). */
  get calendar() {
    return businessQueryKey(["calendar"] as const)
  },
  calendarRange: (from: string, to: string) =>
    businessQueryKey(["calendar", from, to] as const),
  calendarActivity: (from: string, to: string) =>
    businessQueryKey(["calendar", "activity", from, to] as const),
  calendarActivityDay: (date: string, kind: string) =>
    businessQueryKey(["calendar", "activity-day", date, kind] as const),
  get deviceWarranties() {
    return businessQueryKey(["device-warranties"] as const)
  },
  warrantyPages: (filter: WarrantyPagesFilter) =>
    businessQueryKey(["device-warranties", "pages", filter] as const),
  deviceWarranty: (id: string) =>
    businessQueryKey(["device-warranties", "one", id] as const),
  get warranties() {
    return businessQueryKey(["warranty-policies"] as const)
  },
  get claims() {
    return businessQueryKey(["warranty-claims"] as const)
  },
  claimPages: (filter: string) =>
    businessQueryKey(["warranty-claims", "pages", filter] as const),
  reports: {
    tb: (asOf: string) => businessQueryKey(["reports", "tb", asOf] as const),
    pnl: (from: string, to: string) =>
      businessQueryKey(["reports", "pnl", from, to] as const),
    bs: (asOf: string) => businessQueryKey(["reports", "bs", asOf] as const),
    gl: (account: string, from: string, to: string) =>
      businessQueryKey(["reports", "gl", account, from, to] as const),
    get stock() {
      return businessQueryKey(["reports", "stock"] as const)
    },
    get ar() {
      return businessQueryKey(["reports", "ar"] as const)
    },
    get ap() {
      return businessQueryKey(["reports", "ap"] as const)
    },
  },
}

/**
 * Registers, stock, lots, till, balances and Home totals to refresh after any
 * posting (sale, return, purchase, payment, credit note, cancelled invoice,
 * expense, card payout, bank deposit or withdrawal, trade-in, journal, opening balances,
 * stocktake approval, stock correction, transfer movement). Read at call time
 * so each key belongs to the current business. TanStack Query matches keys by
 * prefix, so each entry covers every cached query beneath it (`inventory`
 * includes lots and transfers, `cash` includes the Sell till list,
 * `documents` includes the invoice summary cards, `document-balances` and
 * `credit-notes` cover the invoice header and its sections, `sales-work`
 * covers quotes and orders, `fulfillments` covers delivery previews); the
 * entries do not overlap, so no query is refetched twice.
 */
export function postingRefreshKeys(): QueryKey[] {
  return [
    businessQueryKey(["documents"]),
    businessQueryKey(["devices"]),
    keys.variants,
    keys.sellVariants,
    keys.inventory,
    keys.cash,
    keys.posHeldCarts,
    keys.parties,
    keys.sellCustomers,
    keys.homeSummary,
    keys.operationalAlerts,
    businessQueryKey(["reports"]),
    businessQueryKey(["due-queue"]),
    keys.deviceWarranties,
    // A sale or return changes which warranties a claim can be opened on.
    keys.claims,
    keys.purchaseOrders,
    keys.reorderPlanning,
    businessQueryKey(["document-balances"]),
    businessQueryKey(["credit-notes"]),
    keys.salesWork,
    businessQueryKey(["fulfillments"]),
    keys.calendar,
    // Home's Setup checklist ticks off the first sale, purchase and stock.
    keys.readiness,
    // Lookups and rollups read posted totals and linked records.
    keys.allCustomProperties,
  ]
}

/**
 * What to refresh after a period is closed or reopened: the periods
 * themselves and everything that shows whether its dates are locked or
 * reads their figures — every report (operational, trial balance, profit
 * and loss, balance sheet, the ledger) and the parties, whose statements
 * sit beneath them.
 */
export function periodRefreshKeys(): QueryKey[] {
  return [keys.periods, businessQueryKey(["reports"]), keys.parties]
}

/**
 * The lists only the Sell page shows. Its open sale stays mounted while staff
 * work on other pages, so a posting there only marks these as out of date;
 * opening Sell reads them again in one request (`prefetchSell`).
 */
function listsWaitingForSell(): QueryKey[] {
  return window.location.pathname === "/sell"
    ? []
    : [keys.sellVariants, keys.sellCustomers, keys.sellCash]
}

let sellChanges = 0

/**
 * How often something Sell lists was changed from here. A read that started
 * before the latest change may answer with what was there before it.
 */
export const sellChangesSoFar = () => sellChanges
export const noteSellChange = () => {
  sellChanges += 1
}

/**
 * Invalidates every `postingRefreshKeys()` entry. Settles all of them even if
 * some fail, and resolves true only when every refresh succeeded so the
 * caller can say that some displayed data could not refresh.
 */
export async function refreshAfterPosting(
  queryClient: QueryClient
): Promise<boolean> {
  noteSellChange()
  const waiting = listsWaitingForSell()
  const waits = new Set(waiting.map((queryKey) => JSON.stringify(queryKey)))
  const results = await Promise.allSettled([
    ...waiting.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey, refetchType: "none" })
    ),
    ...postingRefreshKeys().map((queryKey) =>
      queryClient.invalidateQueries({
        queryKey,
        predicate: (query) => !waits.has(JSON.stringify(query.queryKey)),
      })
    ),
  ])
  return results.every((result) => result.status === "fulfilled")
}

/**
 * Refreshes every view that shows a customer's or supplier's live details
 * after one is added, edited, archived or restored: its profile, the party
 * lists and registers, the New sale customer list, the document and
 * quote/order registers that name it, the shop calendar and the shop's own
 * properties, whose lookups may show its name. Issued documents keep their own frozen
 * copy; only the live views around them refetch. Resolves once the profile
 * itself has reloaded, so an open sheet shows the saved value; the rest
 * refresh behind it.
 */
export async function refreshPartyViews(
  queryClient: QueryClient,
  partyId?: string
): Promise<void> {
  noteSellChange()
  const profile = partyId ? JSON.stringify(keys.party(partyId)) : null
  if (partyId)
    await queryClient.invalidateQueries({
      queryKey: keys.party(partyId),
      exact: true,
    })
  void queryClient.invalidateQueries({
    queryKey: keys.parties,
    // The profile has just reloaded.
    predicate: (query) => JSON.stringify(query.queryKey) !== profile,
  })
  for (const queryKey of [
    keys.sellCustomers,
    businessQueryKey(["documents"]),
    keys.salesWork,
    keys.calendar,
    // A lookup may show the party's name on a linked record.
    keys.allCustomProperties,
  ])
    void queryClient.invalidateQueries({ queryKey })
}
