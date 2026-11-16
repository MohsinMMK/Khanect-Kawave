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
  plainPercent,
  transactionUnitPriceSource,
  type CartLine,
  type CartLineDiscount,
} from "@/features/sell/sale-lines"
import type {
  InvoiceDraftContent,
  InvoiceDraftLineContent,
  InvoiceDraftLineKind,
} from "@/lib/invoice-drafts"
import {
  displayQuantity,
  addQuantity,
  formatMoney,
  isQuantityString,
  isWholeQuantity,
  lineDiscountAmount,
  moneyAtLeast,
  moneyDecimalsRule,
  moneyEqual,
  moneyPositive,
  parsePercent,
  parseStaffMoney,
  percentOfMoney,
  quantityPositive,
  subMoney,
  zeroMoney,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import type { ResolvedPrice, SalePaymentTermsOverride } from "@/lib/types"
import {
  invoiceTermsDays,
  isCalendarDate,
  type InvoiceTermsChoice,
} from "./invoice-terms"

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
  /** How the staff line discount is entered (0081). */
  discount_mode: LineDiscountMode
  /** Line discount exactly as typed; "" (or zero) means no discount. */
  discount_value: string
}

export type LineDiscountMode = "amount" | "percent"

export type InvoiceEditorState = {
  party_id: string | null
  memo: string
  discount: string
  manual_discount_reason: string
  warranty_policy_id: string
  customer_reference: string
  customer_notes: string
  /** Payment terms: the customer's, or a staff override for this invoice. */
  terms: InvoiceTermsChoice
  lines: InvoiceEditorLine[]
}

/** The customer's own terms: no override is sent. */
export const CUSTOMER_TERMS: InvoiceTermsChoice = {
  mode: "customer",
  days: "",
  dueOn: "",
}

/** Price source used when the saved price could not be read. */
const UNKNOWN_PRICE_SOURCE: ResolvedPrice = {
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
    discount: zeroMoney(),
    manual_discount_reason: "",
    warranty_policy_id: "",
    customer_reference: "",
    customer_notes: defaultInvoiceNotes(defaultNotes),
    terms: CUSTOMER_TERMS,
    lines: [],
  }
}

/**
 * Default customer notes for a NEW invoice from Invoices & quotes settings.
 * Only a new invoice starts with them; a reloaded or duplicated draft keeps
 * whatever it saved. Trimmed and bounded like the field itself.
 */
function defaultInvoiceNotes(value: string | null | undefined): string {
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

/**
 * The line discount the draft saves: a positive amount, or a percent above 0
 * and at most 100. Empty, zero and unparseable text are left out (so drafts
 * without discounts keep their earlier content).
 */
function draftLineDiscount(line: InvoiceEditorLine): CartLineDiscount {
  const text = line.discount_value.trim()
  if (!text) return {}
  if (line.discount_mode === "percent") {
    const percent = parsePercent(text)
    return percent && moneyPositive(percent) && moneyAtLeast("100.00", percent)
      ? { discount_percent: percent }
      : {}
  }
  const amount = parseStaffMoney(text)
  return amount && moneyPositive(amount) ? { discount_amount: amount } : {}
}

/** Saved form of one line; text that does not parse is saved as missing. */
function invoiceDraftLine(line: InvoiceEditorLine): InvoiceDraftLineContent {
  const unitPrice = parseStaffMoney(line.unit_price)
  const discount = draftLineDiscount(line)
  if (line.kind === "device")
    return {
      client_line_id: line.key,
      kind: "device",
      device_id: line.device_id,
      unit_price: unitPrice,
      ...discount,
    }
  if (line.kind === "service")
    return {
      client_line_id: line.key,
      kind: "service",
      service_id: line.service_id,
      unit_price: unitPrice,
      ...discount,
    }
  const quantity = line.quantity.trim()
  return {
    client_line_id: line.key,
    kind: "accessory",
    variant_id: line.variant_id,
    quantity: isQuantityString(quantity) ? quantity : null,
    unit_price: unitPrice,
    pack_version_id: line.pack_version_id,
    ...discount,
  }
}

/**
 * The staff terms override to save and post: exactly one of days or a due
 * date, only for a customer invoice and only once it parses. Customer terms
 * (and walk-in invoices) send nothing.
 */
export function invoiceTermsOverride(
  state: Pick<InvoiceEditorState, "party_id" | "terms">
): SalePaymentTermsOverride | null {
  if (!state.party_id) return null
  if (state.terms.mode === "days") {
    const days = invoiceTermsDays(state.terms.days)
    return days === null ? null : { payment_terms_days: days }
  }
  if (state.terms.mode === "date")
    return isCalendarDate(state.terms.dueOn)
      ? { due_on: state.terms.dueOn }
      : null
  return null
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
    discount_amount: parseStaffMoney(state.discount.trim() || zeroMoney()),
    manual_discount_reason: blankToNull(state.manual_discount_reason),
    warranty_policy_id: state.warranty_policy_id || null,
    customer_reference: blankToNull(singleLine(state.customer_reference)),
    customer_notes: blankToNull(state.customer_notes),
    ...invoiceTermsOverride(state),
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
    discount: content.discount_amount ?? zeroMoney(),
    manual_discount_reason: content.manual_discount_reason ?? "",
    warranty_policy_id: content.warranty_policy_id ?? "",
    customer_reference: content.customer_reference ?? "",
    customer_notes: content.customer_notes ?? "",
    terms:
      typeof content.payment_terms_days === "number"
        ? {
            ...CUSTOMER_TERMS,
            mode: "days",
            days: String(content.payment_terms_days),
          }
        : content.due_on
          ? { ...CUSTOMER_TERMS, mode: "date", dueOn: content.due_on }
          : CUSTOMER_TERMS,
  }
}

/** Editor discount fields from a saved draft line. */
export function invoiceLineDiscountFields(
  line: Pick<InvoiceDraftLineContent, "discount_amount" | "discount_percent">
): Pick<InvoiceEditorLine, "discount_mode" | "discount_value"> {
  if (line.discount_percent)
    return {
      discount_mode: "percent",
      discount_value: plainPercent(line.discount_percent),
    }
  if (line.discount_amount)
    return { discount_mode: "amount", discount_value: line.discount_amount }
  return { discount_mode: "amount", discount_value: "" }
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
    discount_mode: "amount" as const,
    discount_value: "",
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
      const next = displayQuantity(addQuantity(line.quantity.trim(), "1"))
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

/** Reloaded line whose saved transaction unit can no longer be sold. */
export const INACTIVE_PACK_ATTENTION =
  "This unit is no longer available. Choose another unit."

/**
 * Chooses (or clears) a transaction-unit pack; its price must be entered.
 * Choosing another unit resolves the inactive-unit attention; attention
 * about the item itself stays.
 */
export function withInvoicePack(
  line: InvoiceEditorLine,
  pack: { id: string; symbol: string } | null
): InvoiceEditorLine {
  const attention =
    line.attention === INACTIVE_PACK_ATTENTION ? null : line.attention
  if (!pack)
    return {
      ...line,
      attention,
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
    attention,
    pack_version_id: pack.id,
    pack_symbol: pack.symbol,
    unit_price: "",
    price_basis: "",
    price_overridden: false,
    price_needs_confirmation: false,
  }
}

/**
 * Base-unit saved price read after a pack was cleared from a line that had
 * no base price (a reloaded pack line). Applied only while the line is still
 * in its base unit without a price; anything staff entered meanwhile stays.
 */
export function withBaseUnitPrice(
  line: InvoiceEditorLine,
  resolved: ResolvedPrice
): InvoiceEditorLine {
  if (line.pack_version_id || line.unit_price.trim() || line.price_source)
    return line
  const price = resolved.price ?? ""
  return {
    ...line,
    unit_price: price,
    price_basis: price,
    price_source: resolved,
    price_overridden: false,
    price_needs_confirmation: false,
  }
}

/**
 * Guidance for one line, or null when it can be posted: the line itself
 * first, then its discount.
 */
export function invoiceLineError(line: InvoiceEditorLine): string | null {
  return invoiceLineBaseError(line) ?? invoiceLineDiscountError(line)
}

/** Guidance for the line's item, quantity and price (not its discount). */
export function invoiceLineBaseError(line: InvoiceEditorLine): string | null {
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
      ? "Enter the price for this unit."
      : `No saved price. Enter a ${shopCurrency()} price ${moneyDecimalsRule()}.`
  if (!parseStaffMoney(line.unit_price))
    return `Enter a ${shopCurrency()} price ${moneyDecimalsRule()}.`
  return null
}

/** Line gross (quantity × price) ignoring the discount, or null. */
function invoiceLineGross(line: InvoiceEditorLine): string | null {
  return invoiceLineBaseError(line) ? null : lineAmount(cartLineShape(line))
}

/** True when staff typed a non-zero line discount. */
function invoiceLineHasDiscount(line: InvoiceEditorLine): boolean {
  const text = line.discount_value.trim()
  if (!text) return false
  const parsed = parseStaffMoney(text)
  return parsed === null || !moneyEqual(parsed, zeroMoney())
}

/**
 * Why the line discount cannot be posted, or null. Mirrors the server: an
 * amount above zero and at most the line amount; a percent above 0 and at
 * most 100 with 2 decimals that does not round to zero. Empty or zero means
 * no discount and is never an error.
 */
export function invoiceLineDiscountError(
  line: InvoiceEditorLine
): string | null {
  if (!invoiceLineHasDiscount(line)) return null
  const text = line.discount_value.trim()
  const gross = invoiceLineGross(line)
  if (line.discount_mode === "percent") {
    const percent = parsePercent(text)
    if (!percent || !moneyAtLeast("100.00", percent))
      return "Enter a discount percent above 0 and at most 100, with up to 2 decimals."
    if (!gross) return null
    if (!moneyPositive(percentOfMoney(gross, percent)))
      return `This percent rounds to ${formatMoney(zeroMoney())} on this line. Enter a larger discount.`
    return null
  }
  const amount = parseStaffMoney(text)
  if (!amount || !moneyPositive(amount))
    return `Enter a discount in ${shopCurrency()} above zero ${moneyDecimalsRule()}.`
  if (gross && !moneyAtLeast(gross, amount))
    return `The discount cannot be more than the line amount (${shopCurrency()} ${gross}).`
  return null
}

/** The valid, positive discount sent for the line (none when empty or zero). */
function invoiceLineDiscount(line: InvoiceEditorLine): CartLineDiscount {
  if (!invoiceLineHasDiscount(line) || invoiceLineDiscountError(line)) return {}
  return draftLineDiscount(line)
}

/**
 * Money value of a valid line discount through the shared
 * `lineDiscountAmount`, or null when there is none (or no gross yet).
 */
function invoiceLineDiscountAmount(line: InvoiceEditorLine): string | null {
  const discount = invoiceLineDiscount(line)
  if (!discount.discount_amount && !discount.discount_percent) return null
  return lineDiscountAmount(invoiceLineGross(line), discount)
}

/** "−QAR 10.00 (10%)" for a discounted line, else null. */
export function invoiceLineDiscountLabel(
  line: InvoiceEditorLine
): string | null {
  const amount = invoiceLineDiscountAmount(line)
  if (!amount) return null
  const percent = invoiceLineDiscount(line).discount_percent
  return `−${shopCurrency()} ${amount}${percent ? ` (${plainPercent(percent)}%)` : ""}`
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

/**
 * The cart line posted for an editor line (with its valid line discount, if
 * any), or null while it is incomplete.
 */
function invoiceCartLine(line: InvoiceEditorLine): CartLine | null {
  if (invoiceLineError(line)) return null
  if (
    (line.kind === "device" && !line.device_id) ||
    (line.kind === "accessory" && !line.variant_id) ||
    (line.kind === "service" && !line.service_id)
  )
    return null
  return { ...cartLineShape(line), ...invoiceLineDiscount(line) }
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

/**
 * Line amount shown on the line and paper: gross minus a valid line
 * discount (the gross while the discount needs fixing), or null.
 */
export function invoiceLineAmount(line: InvoiceEditorLine): string | null {
  const gross = invoiceLineGross(line)
  const discount = invoiceLineDiscountAmount(line)
  if (!gross || !discount) return gross
  return subMoney(gross, discount)
}

function lineDiscountNote(
  line: InvoiceEditorLine
): Pick<PaperItemRow, "discountNote"> {
  const label = invoiceLineDiscountLabel(line)
  return label ? { discountNote: `Line discount ${label}` } : {}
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
      unitPrice: parseStaffMoney(line.unit_price) ?? zeroMoney(),
      amount: invoiceLineAmount(line),
      ...lineDiscountNote(line),
    }
  })
}

/** Device ids already on the invoice, rejected as duplicates by search. */
export function invoiceDeviceIds(lines: readonly InvoiceEditorLine[]) {
  return lines.flatMap((line) => (line.device_id ? [line.device_id] : []))
}
