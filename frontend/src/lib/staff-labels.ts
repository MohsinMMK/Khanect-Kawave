const STAFF_STATUS_LABELS: Record<string, string> = {
  return_hold: "Awaiting inspection",
  written_off: "Removed from stock",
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

export function formatIdentifier(item: {
  identifier_type: string
  value: string
  manufacturer_scope?: string | null
}): string {
  const kind = staffLabel(item.identifier_type)
  const scope = item.manufacturer_scope ? ` (${item.manufacturer_scope})` : ""
  return `${kind} ${item.value}${scope}`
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
