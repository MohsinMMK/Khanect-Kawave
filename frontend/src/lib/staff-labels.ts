const STAFF_STATUS_LABELS: Record<string, string> = {
  return_hold: "Return hold",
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
  noted: "Noted",
  closed: "Closed",
  serialized: "Serialized",
  quantity: "Quantity",
  imei: "IMEI",
  serial: "Serial",
  active: "Active",
  inactive: "Inactive",
  customer: "Customer",
  supplier: "Supplier",
  new: "New",
  used: "Used",
  refurbished: "Refurbished",
  posted: "Posted",
  sale: "Invoice",
  sale_return: "Sale return",
  supplier_purchase: "Supplier purchase",
  customer_purchase: "Customer buyback",
  purchase_return: "Purchase return",
  reversal: "Reversal",
  expense: "Expense",
  customer_receipt: "Customer receipt",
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
