/**
 * Pure draft model for the invoice editor: editable lines on the POS cart
 * semantics (saved-price following, explicit price confirmation, pack
 * prices), the saved draft content autosave compares and sends, and the
 * cart lines posted through the shared sale command. No React state or API
 * calls.
 */
import type { PaperItemRow } from "@/features/sales-documents/paper-parts"
import type { ResolvedItem } from "@/features/sales-documents/use-item-lookup"
import {
  editedLinePrice,
  lineAmount,
  transactionUnitPriceSource,
  type CartLine,
} from "@/features/sell/sale-lines"
import type {
  InvoiceDraftContent,
  InvoiceDraftLineContent,
  InvoiceDraftLineKind,
} from "@/lib/invoice-drafts"
import {
  addQuantity,
  isQuantityString,
  isWholeQuantity,
  moneyEqual,
  parseStaffMoney,
  quantityPositive,
} from "@/lib/money"
import type { ResolvedPrice } from "@/lib/types"

/** Character limits enforced by the drafts and sales APIs. */
export const MEMO_MAX_LENGTH = 500
export const CUSTOMER_REFERENCE_MAX_LENGTH = 200
export const CUSTOMER_NOTES_MAX_LENGTH = 2000

export type InvoiceEditorLine = {
  /** Stable line id, saved as the draft line's `client_line_id`. */
  key: string
  kind: InvoiceDraftLineKind
  device_id: string | null
  /** Catalog variant; for devices it is used for pricing only. */
  variant_id: string | null
  service_id: string | null
  /** Accessory quantity (transaction unit when a pack is chosen); "1" otherwise. */
  quantity: string
  /** Unit price exactly as entered. */
  unit_price: string
  pack_version_id: string | null
  title: string
  identifiers: string[]
  base_unit_symbol: string | null
  pack_symbol: string | null
  stock_precision_class: "whole" | "measured" | null
  /** Saved price for the current customer, when known. */
  price_source: ResolvedPrice | null
  price_overridden: boolean
  price_needs_confirmation: boolean
  /** Last confirmed price; edits are compared with it as in the POS cart. */
  price_basis: string
  /** Why the line cannot be posted as saved (for example a sold device). */
  attention: string | null
}

export type InvoiceEditorState = {
  party_id: string | null
  memo: string
  discount: string
  manual_discount_reason: string
  warranty_policy_id: string
  customer_reference: string
  customer_notes: string
  lines: InvoiceEditorLine[]
}

/** Price source used when the saved price could not be read. */
export const UNKNOWN_PRICE_SOURCE: ResolvedPrice = {
  price: null,
  source_type: "manual",
  source_label: "Saved price unavailable",
  price_group_id: null,
}

export function emptyInvoiceEditorState(
  partyId: string | null = null,
  defaultNotes: string | null = null
): InvoiceEditorState {
  return {
    party_id: partyId,
    memo: "",
    discount: "0.00",
    manual_discount_reason: "",
    warranty_policy_id: "",
    customer_reference: "",
    customer_notes: defaultInvoiceNotes(defaultNotes),
    lines: [],
  }
}

/**
 * Default customer notes for a NEW invoice from Invoices & quotes settings.
 * Only a new invoice starts with them; a reloaded or duplicated draft keeps
 * whatever it saved. Trimmed and bounded like the field itself.
 */
export function defaultInvoiceNotes(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? ""
  return Array.from(trimmed).length <= CUSTOMER_NOTES_MAX_LENGTH ? trimmed : ""
}

function blankToNull(value: string): string | null {
  return value.trim() ? value : null
}

/** A single-line reference: line breaks become spaces. */
export function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ")
}

/** Saved form of one line; text that does not parse is saved as missing. */
export function invoiceDraftLine(
  line: InvoiceEditorLine
): InvoiceDraftLineContent {
  const unitPrice = parseStaffMoney(line.unit_price)
  if (line.kind === "device")
    return {
      client_line_id: line.key,
      kind: "device",
      device_id: line.device_id,
      unit_price: unitPrice,
    }
  if (line.kind === "service")
    return {
      client_line_id: line.key,
      kind: "service",
      service_id: line.service_id,
      unit_price: unitPrice,
    }
  const quantity = line.quantity.trim()
  return {
    client_line_id: line.key,
    kind: "accessory",
    variant_id: line.variant_id,
    quantity: isQuantityString(quantity) ? quantity : null,
    unit_price: unitPrice,
    pack_version_id: line.pack_version_id,
  }
}

/**
 * Exactly what the draft API saves; autosave compares it as JSON. Period,
 * settlements, dates and override reasons are never part of it.
 */
export function invoiceDraftContent(
  state: InvoiceEditorState
): InvoiceDraftContent {
  return {
    party_id: state.party_id,
    memo: blankToNull(state.memo),
    discount_amount: parseStaffMoney(state.discount.trim() || "0.00"),
    manual_discount_reason: blankToNull(state.manual_discount_reason),
    warranty_policy_id: state.warranty_policy_id || null,
    customer_reference: blankToNull(singleLine(state.customer_reference)),
    customer_notes: blankToNull(state.customer_notes),
    lines: state.lines.map(invoiceDraftLine),
  }
}

/** Editor fields from saved content; lines are hydrated separately. */
export function invoiceEditorFields(
  content: InvoiceDraftContent,
  partyId: string | null
): Omit<InvoiceEditorState, "lines"> {
  return {
    party_id: content.party_id ?? partyId,
    memo: content.memo ?? "",
    discount: content.discount_amount ?? "0.00",
    manual_discount_reason: content.manual_discount_reason ?? "",
    warranty_policy_id: content.warranty_policy_id ?? "",
    customer_reference: content.customer_reference ?? "",
    customer_notes: content.customer_notes ?? "",
  }
}

/** A new line from an item resolved by scan or search. */
export function invoiceLineFromResolved(
  item: ResolvedItem,
  stockPrecisionClass: "whole" | "measured" | null = null
): InvoiceEditorLine {
  const price = item.resolvedPrice.price ?? ""
  const base = {
    key: crypto.randomUUID(),
    quantity: "1",
    unit_price: price,
    pack_version_id: null,
    title: item.title,
    identifiers: item.identifiers,
    pack_symbol: null,
    stock_precision_class: null,
    price_source: item.resolvedPrice,
    price_overridden: false,
    price_needs_confirmation: false,
    price_basis: price,
    attention: null,
  }
  if (item.kind === "device")
    return {
      ...base,
      kind: "device",
      device_id: item.id,
      variant_id: item.variantId,
      service_id: null,
      base_unit_symbol: null,
    }
  if (item.kind === "service")
    return {
      ...base,
      kind: "service",
      device_id: null,
      variant_id: null,
      service_id: item.id,
      base_unit_symbol: null,
    }
  return {
    ...base,
    kind: "accessory",
    device_id: null,
    variant_id: item.id,
    service_id: null,
    base_unit_symbol: item.baseUnitSymbol,
    stock_precision_class: stockPrecisionClass,
  }
}

/**
 * Adds a resolved item. A sale may carry each accessory and service once,
 * so another unit of an accessory already on the invoice increases that
 * line's quantity and a repeated service is refused.
 */
export function addInvoiceLine(
  lines: readonly InvoiceEditorLine[],
  item: ResolvedItem,
  stockPrecisionClass: "whole" | "measured" | null = null
): { lines: InvoiceEditorLine[]; message: string | null } {
  if (item.kind === "service" && lines.some((l) => l.service_id === item.id))
    return {
      lines: [...lines],
      message: `${item.title} is already on this invoice`,
    }
  if (item.kind === "variant") {
    const index = lines.findIndex(
      (line) => line.kind === "accessory" && line.variant_id === item.id
    )
    if (index >= 0) {
      const line = lines[index]
      if (!isQuantityString(line.quantity.trim()))
        return {
          lines: [...lines],
          message: `${item.title} is already on this invoice. Correct its quantity.`,
        }
      const next = addQuantity(line.quantity.trim(), "1").replace(/\.?0+$/, "")
      return {
        lines: lines.map((current, position) =>
          position === index ? { ...current, quantity: next } : current
        ),
        message: `Added another ${item.title}`,
      }
    }
  }
  return {
    lines: [...lines, invoiceLineFromResolved(item, stockPrecisionClass)],
    message: `Added ${item.title}`,
  }
}

/**
 * Applies a typed unit price with the POS cart rules: a change from the
 * last confirmed price needs explicit confirmation and is an override when
 * it differs from the saved price. A first price on a line without a saved
 * price is simply entered.
 */
export function withEnteredInvoicePrice(
  line: InvoiceEditorLine,
  text: string
): InvoiceEditorLine {
  const entered = parseStaffMoney(text)
  if (!entered) return { ...line, unit_price: text }
  if (!parseStaffMoney(line.price_basis))
    return {
      ...line,
      unit_price: text,
      price_overridden: Boolean(
        line.price_source?.price &&
        !moneyEqual(entered, line.price_source.price)
      ),
      price_needs_confirmation: false,
    }
  if (line.pack_version_id) {
    const changed = !moneyEqual(entered, line.price_basis)
    return {
      ...line,
      unit_price: text,
      price_overridden: false,
      price_needs_confirmation: changed || line.price_needs_confirmation,
    }
  }
  const priced = editedLinePrice(
    {
      ...cartLineShape(line),
      unit_price: line.price_basis,
    },
    entered,
    line.price_source ?? UNKNOWN_PRICE_SOURCE
  )
  return {
    ...line,
    unit_price: moneyEqual(priced.unit_price, entered)
      ? text
      : priced.unit_price,
    price_overridden: priced.price_overridden,
    price_needs_confirmation: priced.price_needs_confirmation,
  }
}

/** Staff confirmed the line's current price. */
export function confirmInvoiceLinePrice(
  line: InvoiceEditorLine
): InvoiceEditorLine {
  return {
    ...line,
    price_needs_confirmation: false,
    price_basis: parseStaffMoney(line.unit_price) ?? line.price_basis,
  }
}

/** Chooses (or clears) a transaction-unit pack; its price must be entered. */
export function withInvoicePack(
  line: InvoiceEditorLine,
  pack: { id: string; symbol: string } | null
): InvoiceEditorLine {
  if (!pack)
    return {
      ...line,
      pack_version_id: null,
      pack_symbol: null,
      unit_price: line.price_source?.price ?? "",
      price_basis: line.price_source?.price ?? "",
      price_overridden: false,
      price_needs_confirmation: false,
      price_source:
        line.price_source?.source_type === "transaction_unit_manual"
          ? null
          : line.price_source,
    }
  return {
    ...line,
    pack_version_id: pack.id,
    pack_symbol: pack.symbol,
    unit_price: "",
    price_basis: "",
    price_overridden: false,
    price_needs_confirmation: false,
  }
}

/** Guidance for one line, or null when it can be posted. */
export function invoiceLineError(line: InvoiceEditorLine): string | null {
  if (line.attention) return line.attention
  if (line.kind === "accessory") {
    const quantity = line.quantity.trim()
    if (!isQuantityString(quantity) || !quantityPositive(quantity))
      return "Enter a positive quantity with up to 4 decimals."
    if (
      !line.pack_version_id &&
      line.stock_precision_class === "whole" &&
      !isWholeQuantity(quantity)
    )
      return "Whole-unit stock needs an integer quantity."
  }
  if (!line.unit_price.trim())
    return line.pack_version_id
      ? "Enter the price for this transaction unit."
      : "No saved price. Enter a QAR price with at most 2 decimals."
  if (!parseStaffMoney(line.unit_price))
    return "Enter a QAR price with no more than 2 decimal places."
  return null
}

function cartLineShape(line: InvoiceEditorLine): CartLine {
  const price_source =
    line.pack_version_id !== null
      ? transactionUnitPriceSource
      : (line.price_source ?? UNKNOWN_PRICE_SOURCE)
  const common = {
    key: line.key,
    label: line.title,
    unit_price: parseStaffMoney(line.unit_price) ?? line.unit_price,
    price_source,
    price_overridden: line.price_overridden,
    price_needs_confirmation: line.price_needs_confirmation,
  }
  if (line.kind === "device")
    return {
      ...common,
      kind: "device",
      device_id: line.device_id ?? "",
      variant_id: line.variant_id ?? "",
      identifier: line.identifiers.join(" / ") || (line.device_id ?? ""),
    }
  if (line.kind === "service")
    return { ...common, kind: "service", service_id: line.service_id ?? "" }
  return {
    ...common,
    kind: "accessory",
    variant_id: line.variant_id ?? "",
    quantity: line.quantity.trim(),
    base_unit_symbol: line.base_unit_symbol,
    stock_precision_class: line.stock_precision_class,
    ...(line.pack_version_id
      ? {
          pack_version_id: line.pack_version_id,
          transaction_unit_symbol: line.pack_symbol ?? "pack",
        }
      : {}),
  }
}

/** The cart line posted for an editor line, or null while it is incomplete. */
export function invoiceCartLine(line: InvoiceEditorLine): CartLine | null {
  if (invoiceLineError(line)) return null
  if (
    (line.kind === "device" && !line.device_id) ||
    (line.kind === "accessory" && !line.variant_id) ||
    (line.kind === "service" && !line.service_id)
  )
    return null
  return cartLineShape(line)
}

/** Every line as a cart line, or null while any line is incomplete. */
export function invoiceCartLines(
  lines: readonly InvoiceEditorLine[]
): CartLine[] | null {
  const cart: CartLine[] = []
  for (const line of lines) {
    const cartLine = invoiceCartLine(line)
    if (!cartLine) return null
    cart.push(cartLine)
  }
  return cart
}

/** A cart-shaped copy used to reprice a line for another customer. */
export function invoiceRepriceShape(line: InvoiceEditorLine): CartLine {
  return cartLineShape(line)
}

/** Applies prices returned by `repriceLinesForCustomer` to editor lines. */
export function applyRepricedLine(
  line: InvoiceEditorLine,
  repriced: CartLine
): InvoiceEditorLine {
  const priceChanged = !moneyEqual(repriced.unit_price, line.unit_price)
  return {
    ...line,
    unit_price: priceChanged ? repriced.unit_price : line.unit_price,
    price_basis: priceChanged ? repriced.unit_price : line.price_basis,
    price_source: repriced.price_source,
    price_overridden: repriced.price_overridden,
    price_needs_confirmation: repriced.price_needs_confirmation,
  }
}

/** Whether a line follows a saved customer price that can be refreshed. */
export function invoiceLineRepriceable(line: InvoiceEditorLine): boolean {
  return (
    !line.attention &&
    !line.pack_version_id &&
    Boolean(line.kind === "service" ? line.service_id : line.variant_id)
  )
}

export function invoiceLineAmount(line: InvoiceEditorLine): string | null {
  const cartLine = invoiceCartLine(line)
  return cartLine ? lineAmount(cartLine) : null
}

/** Draft paper rows for the live preview. */
export function invoicePaperRows(
  lines: readonly InvoiceEditorLine[]
): PaperItemRow[] {
  return lines.map((line) => {
    const unit =
      line.kind === "accessory"
        ? (line.pack_symbol ?? line.base_unit_symbol)
        : null
    return {
      key: line.key,
      title: line.title,
      identity: line.identifiers,
      quantityLabel: `${line.kind === "accessory" ? line.quantity : "1"}${unit ? ` ${unit}` : ""}`,
      unitPrice: parseStaffMoney(line.unit_price) ?? "0.00",
      amount: invoiceLineAmount(line),
    }
  })
}

/** Device ids already on the invoice, rejected as duplicates by search. */
export function invoiceDeviceIds(lines: readonly InvoiceEditorLine[]) {
  return lines.flatMap((line) => (line.device_id ? [line.device_id] : []))
}
