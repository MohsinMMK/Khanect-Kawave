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
  me: ["auth", "me"] as const,
  get posBootstrap() {
    return businessQueryKey(["pos", "bootstrap"] as const)
  },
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
  get homeSummary() {
    return businessQueryKey(["home-summary"] as const)
  },
  get transactionDate() {
    return businessQueryKey(["transaction-date"] as const)
  },
  get readiness() {
    return businessQueryKey(["readiness"] as const)
  },
  get inventoryLocations() {
    return businessQueryKey(["inventory", "locations"] as const)
  },
  stockMovements: (filters: Record<string, string | number | undefined>) =>
    businessQueryKey(["inventory", "stock-movements", filters] as const),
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
  transfer: (id: string) =>
    businessQueryKey(["inventory", "transfers", id] as const),
  get purchaseOrders() {
    return businessQueryKey(["purchase-orders"] as const)
  },
  purchaseOrder: (id: string) =>
    businessQueryKey(["purchase-orders", id] as const),
  get salesWork() {
    return businessQueryKey(["sales-work"] as const)
  },
  salesWorkPages: (filter: string) =>
    businessQueryKey(["sales-work", "pages", filter] as const),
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
  party: (id: string) => businessQueryKey(["parties", id] as const),
  partyStatement: (id: string) =>
    businessQueryKey(["parties", id, "statement"] as const),
  partyActivity: (id: string, offset: number) =>
    businessQueryKey(["parties", id, "activity", offset] as const),
  partyOpenDocuments: (id: string, kind: string) =>
    businessQueryKey(["parties", id, "open-documents", kind] as const),
  get products() {
    return businessQueryKey(["products"] as const)
  },
  get brands() {
    return businessQueryKey(["brands"] as const)
  },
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
  resolvedPrice: (partyId: string, kind: string, id: string) =>
    businessQueryKey([
      "pricing",
      "resolve",
      partyId || "walk-in",
      kind,
      id,
    ] as const),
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
  get expenseCategories() {
    return businessQueryKey(["expense-categories"] as const)
  },
  dueQueue: (kind: string) => businessQueryKey(["due-queue", kind] as const),
  get operationalAlerts() {
    return businessQueryKey(["operational-alerts"] as const)
  },
  operationalReport: (kind: string, filters: Record<string, string>) =>
    businessQueryKey(["reports", "operational", kind, filters] as const),
  get deviceWarranties() {
    return businessQueryKey(["device-warranties"] as const)
  },
  warrantyPages: (filter: WarrantyPagesFilter) =>
    businessQueryKey(["device-warranties", "pages", filter] as const),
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
