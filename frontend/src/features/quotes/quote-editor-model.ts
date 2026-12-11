/**
 * Pure draft model for the quote editor: the editable lines, the server
 * payload autosave compares and sends, and customer repricing rules. No
 * React state or API calls.
 */
import {
  catalogItemTitle,
  type ResolvedItem,
} from "@/features/sales-documents/use-item-lookup"
import type { PaperItemRow } from "@/features/sales-documents/paper-parts"
import {
  readDocumentAppearance,
  type DocumentAppearance,
} from "@/features/sales-documents/document-look"
import {
  addMoney,
  addQuantity,
  displayQuantity,
  isQuantityString,
  moneyEqual,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  quantityPositive,
} from "@/lib/money"
import type {
  DeviceView,
  ResolvedPrice,
  SalesWorkItem,
  SalesWorkKind,
  SalesWorkLineWrite,
} from "@/lib/types"
import {
  draftLineEntryError,
  stockItemPrerequisite,
  type DraftLine,
  type StockItemCatalog,
} from "./quote-lines"

/** Catalog item whose customer price a line follows. */
type PriceRef = { kind: "variant" | "service"; id: string }

export type EditorLine = DraftLine & {
  title: string
  identifiers: string[]
  /** Selected pack symbol, else the base unit symbol. */
  unit_symbol: string | null
  /** Item whose customer price this line follows, when known. */
  price_ref: PriceRef | null
  /**
   * Saved (catalog or customer group) price for the current customer, or
   * null when none is configured, so any staff role may enter the first
   * price. Not meaningful for pack lines, which only owners/accountants price.
   */
  configured_price: string | null
  /** True when staff entered a price other than the customer price. */
  price_overridden: boolean
}

export type QuoteEditorDraft = {
  kind: SalesWorkKind
  party_id: string | null
  memo: string
  /**
   * Warranty for device lines, carried into the invoice made from the quote.
   * Cleared when no device line remains; the quote itself does not print it.
   */
  warranty_policy_id: string | null
  /**
   * The quote offer saved on the draft. Null means not set: the editor shows
   * the Invoices & quotes settings and sending falls back to them.
   */
  valid_until: string | null
  terms: string | null
  customer_reference: string | null
  /**
   * The quote's own title ("Office phones refresh"). Null until it is typed
   * or the server sends one; an emptied title is sent as "".
   */
  title: string | null
  /**
   * The draft's own look. Null follows the shop default; the Design panel
   * sets it on the first change.
   */
  appearance: DocumentAppearance | null
  lines: EditorLine[]
}

/** Exactly what create/update sends; autosave compares it as JSON. */
export type QuoteDraftPayload = {
  kind: SalesWorkKind
  party_id: string | null
  memo: string
  warranty_policy_id: string | null
  valid_until: string | null
  terms: string | null
  customer_reference: string | null
  /** Sent only once set, so older drafts save exactly as before. */
  title?: string
  appearance?: DocumentAppearance
  lines: SalesWorkLineWrite[]
}

const KIND_TITLES: Record<SalesWorkKind, string> = {
  quotation: "quote",
  sales_order: "sales order",
  held_cart: "held sale",
}

export function newDocumentTitle(kind: SalesWorkKind): string {
  return `New ${KIND_TITLES[kind]}`
}

export function emptyEditorDraft(
  kind: SalesWorkKind,
  partyId: string | null
): QuoteEditorDraft {
  // Old new-quote URLs may still request a held cart. New POS holds belong
  // to Sell; saved legacy records retain their kind via editorDraftFromWork.
  return {
    kind: kind === "held_cart" ? "quotation" : kind,
    party_id: partyId,
    memo: "",
    warranty_policy_id: null,
    valid_until: null,
    terms: null,
    customer_reference: null,
    title: null,
    appearance: null,
    lines: [],
  }
}

export function editorDraftFromWork(work: SalesWorkItem): QuoteEditorDraft {
  return {
    kind: work.kind,
    party_id: work.party_id,
    memo: work.memo,
    warranty_policy_id: work.warranty_policy_id,
    valid_until: work.valid_until ?? null,
    terms: work.terms ?? null,
    customer_reference: work.customer_reference ?? null,
    title: work.title ?? null,
    appearance: readDocumentAppearance(work.appearance),
    lines: work.lines.map((line) => ({
      local_id: line.id,
      id: line.id,
      kind: line.kind,
      device_id: line.device_id ?? null,
      variant_id: line.variant_id ?? null,
      service_id: line.service_id ?? null,
      quantity: line.transaction_quantity ?? line.quantity,
      unit_price: line.unit_price,
      pack_version_id: line.pack_version_id ?? null,
      // Saved lines read like lines added by search: “Product · Variant”;
      // a device's IMEI/serial comes from `withDeviceIdentifiers`.
      title: catalogItemTitle(line.item_name, line.product_name ?? undefined),
      identifiers:
        line.kind !== "device" && line.sku ? [`Item code ${line.sku}`] : [],
      unit_symbol: line.pack_symbol ?? line.base_unit_symbol,
      // A device follows its model's (variant's) price, like a scanned unit.
      price_ref:
        line.kind === "service" && line.service_id
          ? { kind: "service", id: line.service_id }
          : line.variant_id
            ? { kind: "variant", id: line.variant_id }
            : null,
      configured_price: line.current_unit_price,
      price_overridden: !(
        line.current_unit_price &&
        moneyEqual(line.unit_price, line.current_unit_price)
      ),
    })),
  }
}

export function quoteDraftPayload(draft: QuoteEditorDraft): QuoteDraftPayload {
  return {
    kind: draft.kind,
    party_id: draft.party_id,
    memo: draft.memo,
    warranty_policy_id: draft.warranty_policy_id,
    valid_until: draft.valid_until,
    terms: draft.terms,
    customer_reference: draft.customer_reference,
    ...(draft.title !== null ? { title: draft.title } : {}),
    ...(draft.appearance ? { appearance: draft.appearance } : {}),
    lines: draft.lines.map((line) => ({
      ...(line.id ? { id: line.id } : {}),
      kind: line.kind,
      device_id: line.device_id ?? null,
      variant_id: line.variant_id ?? null,
      service_id: line.service_id ?? null,
      quantity: line.quantity ?? "1",
      unit_price: line.unit_price,
      pack_version_id: line.pack_version_id ?? null,
    })),
  }
}

function editorLineFromResolved(item: ResolvedItem): EditorLine {
  const base = {
    local_id: crypto.randomUUID(),
    quantity: "1",
    unit_price: item.resolvedPrice.price ?? "",
    title: item.title,
    identifiers: item.identifiers,
    configured_price: item.resolvedPrice.price,
    price_overridden: false,
    pack_version_id: null,
  }
  if (item.kind === "device")
    return {
      ...base,
      kind: "device",
      device_id: item.id,
      variant_id: null,
      service_id: null,
      unit_symbol: null,
      price_ref: { kind: "variant", id: item.variantId },
    }
  if (item.kind === "service")
    return {
      ...base,
      kind: "service",
      device_id: null,
      variant_id: null,
      service_id: item.id,
      unit_symbol: null,
      price_ref: { kind: "service", id: item.id },
    }
  return {
    ...base,
    kind: "accessory",
    device_id: null,
    variant_id: item.id,
    service_id: null,
    unit_symbol: item.baseUnitSymbol,
    price_ref: { kind: "variant", id: item.id },
  }
}

/**
 * Adds a resolved item. Another unit of a stock item or service already on
 * the draft in its base unit increases that line's quantity instead.
 */
export function addResolvedLine(
  lines: readonly EditorLine[],
  item: ResolvedItem
): EditorLine[] {
  if (item.kind !== "device") {
    const kind = item.kind === "service" ? "service" : "accessory"
    const index = lines.findIndex(
      (line) =>
        line.kind === kind &&
        !line.pack_version_id &&
        (kind === "service" ? line.service_id : line.variant_id) === item.id &&
        isQuantityString(line.quantity ?? "")
    )
    if (index >= 0) {
      const line = lines[index]
      const next = addQuantity((line.quantity ?? "0").trim(), "1")
      return lines.map((current, position) =>
        position === index
          ? { ...current, quantity: displayQuantity(next) }
          : current
      )
    }
  }
  return [...lines, editorLineFromResolved(item)]
}

/** Device ids of saved device lines that still need their identifiers. */
export function deviceIdsNeedingIdentifiers(
  lines: readonly EditorLine[]
): string[] {
  return lines.flatMap((line) =>
    line.kind === "device" && line.device_id && !line.identifiers.length
      ? [line.device_id]
      : []
  )
}

/**
 * Saved device lines show the unit's IMEI/serial (read by device id), like a
 * unit added by scan or the unit picker. Lines whose device is not loaded
 * keep what they have.
 */
export function withDeviceIdentifiers(
  lines: readonly EditorLine[],
  devices: ReadonlyMap<string, DeviceView>
): EditorLine[] {
  return lines.map((line) => {
    const device =
      line.kind === "device" && line.device_id && !line.identifiers.length
        ? devices.get(line.device_id)
        : undefined
    return device
      ? { ...line, identifiers: device.identifiers.map((item) => item.value) }
      : line
  })
}

export function editorLineAmount(line: EditorLine): string | null {
  const quantity = (line.quantity ?? "").trim()
  const price = parseStaffMoney(line.unit_price)
  if (!quantityPositive(quantity) || !price) return null
  return multiplyMoneyByQuantity(price, quantity)
}

/** Captured line total, or null while any line amount is incomplete. */
export function editorDraftTotal(lines: readonly EditorLine[]): string | null {
  let total = "0.00"
  for (const line of lines) {
    const amount = editorLineAmount(line)
    if (amount === null) return null
    total = addMoney(total, amount)
  }
  return total
}

/** Guidance for one line, or null when it can be saved. */
export function editorLineError(
  line: EditorLine,
  catalog: StockItemCatalog
): string | null {
  return stockItemPrerequisite(line, catalog) ?? draftLineEntryError(line)
}

/** Draft paper rows for the live preview. */
export function editorPaperRows(lines: readonly EditorLine[]): PaperItemRow[] {
  return lines.map((line) => ({
    key: line.local_id,
    title: line.title,
    identity: line.identifiers,
    quantityLabel: `${line.quantity ?? ""}${line.unit_symbol ? ` ${line.unit_symbol}` : ""}`,
    unitPrice: parseStaffMoney(line.unit_price) ?? "0.00",
    amount: editorLineAmount(line),
  }))
}

/**
 * Lines whose price should follow a new customer: not in a pack and with a
 * known catalog item. Owners and accountants keep a price they entered; other
 * staff may only keep a first price where none is configured, so their
 * entered prices are resolved again too.
 */
export function linesFollowingCustomerPrice(
  lines: readonly EditorLine[],
  canOverridePrice: boolean
): EditorLine[] {
  return lines.filter(
    (line) =>
      !line.pack_version_id &&
      line.price_ref &&
      (!line.price_overridden || !canOverridePrice)
  )
}

/** A customer price resolved for one line, with the line as it was requested. */
export type CustomerPriceResult = { basis: EditorLine; resolved: ResolvedPrice }

/** True while a line's price and its provenance are as they were requested. */
function samePricing(line: EditorLine, basis: EditorLine): boolean {
  return (
    line.unit_price === basis.unit_price &&
    line.pack_version_id === basis.pack_version_id &&
    line.price_overridden === basis.price_overridden &&
    line.price_ref?.kind === basis.price_ref?.kind &&
    line.price_ref?.id === basis.price_ref?.id
  )
}

/**
 * Applies customer prices resolved for `linesFollowingCustomerPrice`. A line
 * whose price, pack or override changed while the prices were loading keeps
 * the staff edit; a missing customer price keeps the current amount (and a
 * price staff entered stays theirs).
 */
export function applyCustomerPrices(
  lines: readonly EditorLine[],
  results: ReadonlyMap<string, CustomerPriceResult>
): EditorLine[] {
  return lines.map((line) => {
    const result = results.get(line.local_id)
    if (!result || !samePricing(line, result.basis)) return line
    const price = result.resolved.price
    return {
      ...line,
      unit_price: price ?? line.unit_price,
      configured_price: price,
      price_overridden: price === null ? line.price_overridden : false,
    }
  })
}

/**
 * The server refuses a price other than the configured one from staff who
 * cannot override prices. For them, an edited draft moves every base-unit
 * line priced differently (a saved quote whose catalog price changed, or a
 * first price before the customer gained a configured one) to the current
 * price. `adopted` counts the lines changed. Owners and accountants keep
 * their prices.
 */
export function withCurrentPrices(
  lines: readonly EditorLine[],
  canOverridePrice: boolean
): { lines: EditorLine[]; adopted: number } {
  if (canOverridePrice) return { lines: [...lines], adopted: 0 }
  let adopted = 0
  const next = lines.map((line) => {
    if (!differsFromCurrentPrice(line)) return line
    adopted += 1
    return {
      ...line,
      unit_price: line.configured_price ?? line.unit_price,
      price_overridden: false,
    }
  })
  return { lines: next, adopted }
}

/** A base-unit line whose price is not the configured (current) price. */
export function differsFromCurrentPrice(line: EditorLine): boolean {
  return (
    !line.pack_version_id &&
    line.configured_price !== null &&
    !moneyEqual(line.unit_price, line.configured_price)
  )
}

/** Records a staff-entered price and whether it overrides the customer price. */
export function withEnteredPrice(line: EditorLine, price: string): EditorLine {
  const known = line.configured_price
  return {
    ...line,
    unit_price: price,
    price_overridden: known ? !moneyEqual(price, known) : true,
  }
}

/**
 * Owners and accountants may override any unit price. Any other staff role
 * may enter the first price of a line with no configured price (the server
 * records it as a manual price, not an override) but never change a
 * configured one or price a pack.
 */
export function lineUnitPriceEditable(
  line: EditorLine,
  canOverridePrice: boolean
): boolean {
  return (
    canOverridePrice ||
    (!line.pack_version_id && line.configured_price === null)
  )
}
