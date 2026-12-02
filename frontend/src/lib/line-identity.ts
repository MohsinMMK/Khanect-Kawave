import { displayQuantity, moneyEqual, zeroMoney } from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import type { DocumentLineView } from "@/lib/types"

const CATALOG_KINDS = new Set(["device", "accessory", "service"])

/** Only real catalog facts frozen on the line; no device-only placeholder fields. */
export function lineCatalogDetailLines(line: DocumentLineView): string[] {
  const identity = line.identity
  if (!identity.recorded_at_posting) return []
  return [
    identity.brand ? `Brand: ${identity.brand}` : null,
    identity.trim_name ? `Edition: ${identity.trim_name}` : null,
    ...(identity.attributes ?? []).map(
      ({ name, value }) => `${name}: ${value}`
    ),
  ].filter((value): value is string => Boolean(value))
}

export function lineIdentityLines(line: DocumentLineView): string[] {
  const identity = line.identity
  if (!identity.recorded_at_posting) {
    if (CATALOG_KINDS.has(line.line_kind)) {
      return ["IMEI or serial number not recorded"]
    }
    return []
  }
  const parts: string[] = []
  // A variant named like its product ("AirPods 4" of "AirPods 4") reads once.
  const variant =
    identity.variant_name?.trim() &&
    identity.variant_name.trim() !== identity.product_name?.trim()
      ? identity.variant_name
      : null
  const title = [identity.product_name, variant]
    .filter((value): value is string => Boolean(value))
    .join(" ")
  if (title) {
    parts.push(title)
  }
  parts.push(...lineCatalogDetailLines(line))
  // Options frozen at posting (owner decision D3); the line price includes them.
  for (const option of identity.options ?? []) {
    const price = moneyEqual(option.price, zeroMoney())
      ? ""
      : ` +${option.price}`
    parts.push(`${option.group}: ${option.name}${price}`)
  }
  if (identity.sku) {
    parts.push(`Item code ${identity.sku}`)
  }
  for (const imei of identity.imeis) {
    parts.push(`IMEI ${imei}`)
  }
  if (identity.serial) {
    const scope = identity.serial_manufacturer_scope
      ? ` (${identity.serial_manufacturer_scope})`
      : ""
    parts.push(`Serial ${identity.serial}${scope}`)
  }
  if (identity.service_name) {
    parts.push(identity.service_name)
  }
  if (identity.pack_name && identity.pack_symbol && identity.stock_numerator) {
    parts.push(
      `${identity.pack_name} · 1 ${identity.pack_symbol} = ${identity.stock_numerator}/${identity.stock_denominator ?? "1"} ${identity.base_unit_symbol ?? "stock"}`
    )
  }
  if (identity.partial_pack_fulfillment && identity.pack_symbol) {
    parts.push(
      `Part of a ${identity.pack_symbol} · exact stock quantity recorded`
    )
  }
  if (identity.transaction_unit_price && identity.pack_symbol) {
    parts.push(
      `Posted price · ${shopCurrency()} ${identity.transaction_unit_price} per ${identity.pack_symbol}`
    )
  }
  return parts
}

export function lineQuantityLabel(line: DocumentLineView): string {
  const symbol = line.identity?.base_unit_symbol?.trim()
  const quantity = displayQuantity(line.quantity)
  const stock = symbol ? `${quantity} ${symbol}` : quantity
  const transactionQty = line.identity?.transaction_quantity?.trim()
  const packSymbol = line.identity?.pack_symbol?.trim()
  if (transactionQty && packSymbol) {
    return `${displayQuantity(transactionQty)} ${packSymbol} → ${stock}`
  }
  return stock
}

/** How much of a line can still go back, e.g. “2 pcs left to return”. */
export function leftToReturnText(
  remaining: string,
  unit: string | null | undefined
): string {
  const quantity = displayQuantity(remaining)
  return `${unit ? `${quantity} ${unit}` : quantity} left to return`
}
