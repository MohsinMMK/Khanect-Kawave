/** Every main screen, by its address and the title a person sees there. */
export const screens: ReadonlyArray<readonly [path: string, title: string]> = [
  ["/catalog", "Catalog"],
  ["/customers", "Customers"],
  ["/suppliers", "Suppliers"],
  ["/invoices", "Invoices"],
  ["/quotes", "Quotes"],
  ["/warranties", "Warranties"],
  ["/purchases", "Purchases"],
  ["/purchase-orders", "Purchase orders"],
  ["/trade-ins", "Trade-ins"],
  ["/devices", "Devices"],
  ["/lots", "Batches & expiry"],
  ["/stocktakes", "Stock counts"],
  ["/adjustments", "Stock corrections"],
  ["/transfers", "Transfers"],
  ["/stock-movements", "Stock history"],
  ["/till", "Till"],
  ["/money", "Cash & payments"],
  ["/accounting", "Accounting"],
  ["/reports", "Reports"],
  ["/check", "Technical checks"],
]

/** The Settings pages the owner sees. */
export const settingsPages: ReadonlyArray<string> = [
  "profile",
  "security",
  "communication",
  "appearance",
  "devices",
  "shop",
  "locations",
  "documents",
  "warranty",
  "team",
  "capabilities",
  "readiness",
  "support",
  "data",
  "integrations",
  "system",
]

/** Pages a visitor sees before signing in. */
export const publicPages: ReadonlyArray<string> = [
  "/login",
  "/signup",
  "/forgot-password",
  "/terms",
  "/privacy",
]
