/**
 * Pure draft-line, label and fulfillment helpers for planned sales
 * (held carts, quotations and sales orders). No React state or API calls.
 */
import {
  addMoney,
  allocateRemainingReceiptValue,
  moneyPositive,
  multiplyMoneyByQuantity,
  quantityGreater,
  quantityPositive,
} from "@/lib/money"
import {
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  CatalogBaseUnit,
  DeviceView,
  SalesWorkItem,
  SalesWorkKind,
  SalesWorkLine,
  SalesWorkLineWrite,
  Variant,
} from "@/lib/types"

export type DraftLine = SalesWorkLineWrite & { local_id: string }

export function blankLine(): DraftLine {
  return {
    local_id: crypto.randomUUID(),
    kind: "accessory",
    variant_id: "",
    quantity: "1",
    unit_price: "",
  }
}

/** Editable draft lines for a saved planned sale. */
export function draftLinesFromWork(item: SalesWorkItem): DraftLine[] {
  return item.lines.map((line) => ({
    local_id: line.id,
    id: line.id,
    kind: line.kind,
    device_id: line.device_id,
    variant_id: line.variant_id,
    service_id: line.service_id,
    quantity: line.transaction_quantity ?? line.quantity,
    unit_price: line.unit_price,
    pack_version_id: line.pack_version_id,
  }))
}

/** Line payloads for create/update without the client-only key. */
export function draftLinesPayload(lines: readonly DraftLine[]) {
  return lines.map(({ local_id: _localId, ...line }) => line)
}

export function kindLabel(kind: SalesWorkKind): string {
  return kind === "held_cart"
    ? "Earlier held sale"
    : kind === "quotation"
      ? "Quotation"
      : "Sales order"
}

/** Detail-header status wording, e.g. "Partially fulfilled". */
export function statusLabel(status: SalesWorkItem["status"]): string {
  return status
    .replaceAll("_", " ")
    .replace(/^./, (value) => value.toUpperCase())
}

export function deviceLabel(
  device: DeviceView,
  variantNames: ReadonlyMap<string, string>
): string {
  const identifier = device.identifiers[0]?.value ?? device.id.slice(0, 8)
  return `${variantNames.get(device.variant_id) ?? "Device"} · ${identifier}`
}

/** Catalog facts needed to decide whether a stock line can be planned. */
export type StockItemCatalog = {
  variantById: ReadonlyMap<string, Variant>
  baseUnits: { isSuccess: boolean; data: CatalogBaseUnit[] | undefined }
}

/** Guidance when a chosen stock item cannot be planned, otherwise null. */
export function stockItemPrerequisite(
  line: DraftLine,
  catalog: StockItemCatalog
): string | null {
  if (line.kind !== "accessory" || !line.variant_id) return null
  const variant = catalog.variantById.get(line.variant_id)
  if (!variant)
    return "This item is unavailable. Refresh catalog choices or choose another item."
  if (
    !variant.base_unit_id ||
    (catalog.baseUnits.isSuccess &&
      !(catalog.baseUnits.data ?? []).some(
        (unit) => unit.id === variant.base_unit_id && unit.is_active
      ))
  ) {
    return "This item needs an active base unit before it can be planned. In Catalog, assign its base unit if editing is available, then refresh catalog choices; otherwise choose a configured item."
  }
  return null
}

export function draftLineItemId(line: DraftLine): string | null | undefined {
  return line.kind === "device"
    ? line.device_id
    : line.kind === "service"
      ? line.service_id
      : line.variant_id
}

/**
 * Quantity and price guidance under the server's rules for a saved line
 * (positive quantity with at most 4 decimals, exactly 1 for a device; positive
 * QAR price with at most 2 decimals), or null when both can be saved.
 */
export function draftLineEntryError(
  line: Pick<DraftLine, "kind" | "quantity" | "unit_price">
): string | null {
  const quantity = (line.quantity ?? "").trim()
  if (!quantityPositive(quantity))
    return "Enter a quantity above zero with up to 4 decimals."
  if (
    line.kind === "device" &&
    (quantityGreater(quantity, "1") || quantityGreater("1", quantity))
  )
    return "A device line is always one unit."
  if (!line.unit_price.trim()) return "Enter a unit price."
  if (!moneyPositive(line.unit_price))
    return "Enter a unit price above zero with up to 2 decimals."
  return null
}

export function draftLineValid(
  line: DraftLine,
  catalog: StockItemCatalog
): boolean {
  return Boolean(
    draftLineItemId(line) &&
    !draftLineEntryError(line) &&
    !stockItemPrerequisite(line, catalog) &&
    (line.kind !== "accessory" || catalog.baseUnits.isSuccess)
  )
}

export function draftValid(
  lines: readonly DraftLine[],
  catalog: StockItemCatalog
): boolean {
  return (
    lines.length > 0 && lines.every((line) => draftLineValid(line, catalog))
  )
}

/** Value of fulfilling `quantity` from a line's frozen remaining amount. */
export function fulfillmentLineValue(
  line: SalesWorkLine,
  quantity: string
): string {
  return line.fulfillment_value_mode === "legacy_per_movement"
    ? multiplyMoneyByQuantity(line.unit_price, quantity)
    : line.remaining_net_entitlement !== null &&
        line.remaining_net_entitlement !== undefined
      ? allocateRemainingReceiptValue(
          line.remaining_net_entitlement,
          quantity,
          line.remaining_quantity
        )
      : allocateRemainingReceiptValue(
          line.remaining_amount ?? line.line_amount,
          quantity,
          line.remaining_quantity
        )
}

/** Total of entered positive fulfillment quantities; invalid lines are skipped. */
export function fulfillmentTotal(
  selected: SalesWorkItem | null,
  quantities: Readonly<Record<string, string>>
): string {
  return (
    selected?.lines.reduce((total, line) => {
      const quantity = quantities[line.id]
      if (!quantity || Number(quantity) <= 0) return total
      try {
        return addMoney(total, fulfillmentLineValue(line, quantity))
      } catch {
        return total
      }
    }, "0.00") ?? "0.00"
  )
}

export function fulfillmentSettlementMatches(
  selected: SalesWorkItem | null,
  settlement: SettlementDraft,
  total: string
): boolean {
  return (
    settlementsDraftTotal(settlement, Boolean(selected?.party_id)) === total
  )
}

export function fulfillmentValid({
  selected,
  periodId,
  quantities,
  settlement,
  total,
}: {
  selected: SalesWorkItem | null
  periodId: string
  quantities: Readonly<Record<string, string>>
  settlement: SettlementDraft
  total: string
}): boolean {
  return Boolean(
    selected &&
    periodId &&
    Object.values(quantities).some((quantity) => Number(quantity) > 0) &&
    selected.lines.every(
      (line) =>
        Number(quantities[line.id] ?? "0") <= Number(line.remaining_quantity)
    ) &&
    (total === "0.00" ||
      hasValidSettlements(settlement, Boolean(selected.party_id)))
  )
}
