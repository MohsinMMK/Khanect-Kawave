const STAFF_STATUS_LABELS: Record<string, string> = {
  return_hold: "Awaiting inspection",
  written_off: "Written off",
  available: "Available",
  sold: "Sold",
  on_account: "On account",
  current_result: "Current result",
  AR: "Accounts receivable",
  AP: "Accounts payable",
  TB: "Trial balance",
  "P&L": "Profit and loss",
  BS: "Balance sheet",
  open: "Open",
  noted: "Reviewed",
  closed: "Closed",
  serialized: "Device",
  quantity: "Accessory",
  device: "Device",
  accessory: "Accessory",
  service: "Service",
  imei: "IMEI",
  serial: "Serial",
  active: "Active",
  inactive: "Inactive",
  customer: "Customer",
  supplier: "Supplier",
  new: "New",
  used: "Used",
  refurbished: "Refurbished",
  posted: "Saved",
  reversed: "Cancelled",
  sale: "Invoice",
  sale_return: "Sale return",
  supplier_purchase: "Purchase",
  customer_purchase: "Bought from customer",
  purchase_return: "Return to supplier",
  reversal: "Cancellation",
  expense: "Expense",
  customer_receipt: "Customer payment",
  supplier_payment: "Supplier payment",
  not_configured: "Not configured",
  cash: "Cash",
  card: "Card",
  bank: "Bank transfer",
}

export function staffLabel(value: string): string {
  return STAFF_STATUS_LABELS[value] ?? value
}

/**
 * A stored code such as `in_repair` as words ("In Repair"), for a value the
 * screen has no wording for. Use it only after the catalog lookup.
 */
export function readableCode(value: string): string {
  return value
    .split("_")
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ")
}

const DEVICE_STATUS_PHRASES: Record<string, string> = {
  available: "available",
  return_hold: "awaiting inspection",
  in_transit: "in transit",
  sold: "sold",
  returned_to_supplier: "returned to the supplier",
  written_off: "written off",
}

/**
 * A device status as words that fit inside a sentence ("awaiting
 * inspection"). An unknown status reads "not available" rather than showing
 * the raw value.
 */
export function deviceStatusPhrase(status: string | null | undefined): string {
  return (status && DEVICE_STATUS_PHRASES[status]) || "not available"
}

// Labels match the Devices view tabs; only the sentence phrase needs "the".
const DEVICE_STATUS_LABEL_OVERRIDES: Record<string, string> = {
  returned_to_supplier: "Returned to supplier",
}

/** A device status as a short label ("Awaiting inspection"). */
export function deviceStatusLabel(status: string | null | undefined): string {
  const override = status ? DEVICE_STATUS_LABEL_OVERRIDES[status] : undefined
  if (override) return override
  const phrase = deviceStatusPhrase(status)
  return phrase.charAt(0).toUpperCase() + phrase.slice(1)
}

export function formatIdentifier(item: {
  identifier_type: string
  value: string
  manufacturer_scope?: string | null
}): string {
  const kind = staffLabel(item.identifier_type)
  const scope = item.manufacturer_scope?.trim()
  return `${kind} ${item.value}${scope ? ` (${scope})` : ""}`
}

export function deviceIdentityLabel(device: {
  identifiers: {
    identifier_type: string
    value: string
    manufacturer_scope?: string | null
  }[]
}): string {
  if (device.identifiers.length === 0) {
    return "Device"
  }
  return device.identifiers.map(formatIdentifier).join(" / ")
}
