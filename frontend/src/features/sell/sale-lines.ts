/**
 * Pure sale-line and sale-command helpers shared by the POS New sale panel
 * and the document editors. Nothing here reads React state or calls the API.
 */
import { ApiRequestError } from "@/lib/http"
import {
  addMoney,
  lineDiscountAmount as discountAmountOf,
  moneyEqual,
  moneyPositive,
  plainPercent,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  percentOfMoney,
  subMoney,
  zeroMoney,
} from "@/lib/money"
import {
  buildSettlements,
  hasValidSettlements,
  type SettlementDraft,
} from "@/lib/settlement"
import { shopCurrency } from "@/lib/shop-location"
import type { TransactionDateInput } from "@/lib/transaction-date"
import type {
  OrderType,
  ResolvedPrice,
  SaleLineInput,
  SalePaymentTermsOverride,
} from "@/lib/types"
import { lineOptionsKey, optionsSummary } from "./item-options"
import type { CartLine, CartLineDiscount } from "./sell-cart"

export type { CartLine, CartLineDiscount, ConversionPreview } from "./sell-cart"

export type AccessoryCartLine = Extract<CartLine, { kind: "accessory" }>
export type DeviceCartLine = Extract<CartLine, { kind: "device" }>
export type ServiceCartLine = Extract<CartLine, { kind: "service" }>

/** A cart line's own button on the page, for moving the keyboard to it. */
export const cartLineId = (key: string) => `sell-line-${key}`

/** Price source recorded for an authorized transaction-unit (pack) price. */
export const transactionUnitPriceSource: ResolvedPrice = {
  price: null,
  source_type: "transaction_unit_manual",
  source_label: "Entered pack price",
  price_group_id: null,
}

export function isStalePromotionPreview(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "conflict" &&
    error.message === "The discounts changed. Review them and try again."
  )
}

/** The sale went over the customer's credit limit, or the owner's reason was refused. */
export function isCreditLimitRejection(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    (error.code === "credit_limit_exceeded" ||
      error.code === "credit_reason_required")
  )
}

type SaleSettlements = ReturnType<typeof buildSettlements>

export type SaleCommand = TransactionDateInput & {
  idempotency_key: string
  period_id: string
  party_id: string | null
  memo: string | null
  discount_amount: string
  warranty_policy_id: string | null
  promotion_preview_token: string | null
  manual_discount_reason?: string
  credit_override_reason?: string
  /** Customer PO or reference frozen on the invoice (direct invoices only). */
  customer_reference?: string
  /** Customer-visible notes frozen on the invoice (direct invoices only). */
  customer_notes?: string
  lines: SaleLineInput[]
  settlements: SaleSettlements
  /** Staff payment-terms override (invoice editor only), never both. */
  payment_terms_days?: number
  due_on?: string
  /** Invoice draft consumed by this posting; sent with `draft_version`. */
  draft_id?: string
  draft_version?: number
  held_cart_id?: string
  held_cart_version?: number
  /** Table service (0120): how the order was served; the server numbers it. */
  service?: SaleService
  /** Tips and service charge (0122); omitted when the sale has neither. */
  charges?: SaleChargesInput
}

/** Whether the shop's service charge applies, and the tip as typed. */
export type SaleChargesInput = {
  service_charge?: true
  tip_amount?: string
}

/** The service charge and tip of a sale whose items come to `itemsNet`. */
export type SaleChargeAmounts = {
  /** Null when the sale has no service charge. */
  serviceCharge: string | null
  /** Null when the sale has no tip. */
  tip: string | null
  /** Items plus both charges: what the payments must add up to. */
  amountDue: string
}

/**
 * The service charge is a percent of the items after discount, rounded like
 * the server; the tip is added as typed. Null while the tip is not money.
 */
export function saleChargeAmounts({
  itemsNet,
  serviceChargePercent,
  tipText,
}: {
  itemsNet: string
  /** The shop's rate when the charge applies to this sale, else null. */
  serviceChargePercent: string | null
  tipText: string
}): SaleChargeAmounts | null {
  const tipTyped = tipText.trim()
  const tip = tipTyped ? parseStaffMoney(tipTyped) : zeroMoney()
  if (tip === null || tip.startsWith("-")) return null
  const serviceCharge = serviceChargePercent
    ? percentOfMoney(itemsNet, serviceChargePercent)
    : zeroMoney()
  return {
    serviceCharge: moneyPositive(serviceCharge) ? serviceCharge : null,
    tip: moneyPositive(tip) ? tip : null,
    amountDue: addMoney(addMoney(itemsNet, serviceCharge), tip),
  }
}

/** What Sell sends for the charges, or null when there are none. */
export function saleChargesInput(
  amounts: SaleChargeAmounts | null
): SaleChargesInput | null {
  if (!amounts || (!amounts.serviceCharge && !amounts.tip)) return null
  return {
    ...(amounts.serviceCharge ? { service_charge: true as const } : {}),
    ...(amounts.tip ? { tip_amount: amounts.tip } : {}),
  }
}

/**
 * A table and guests belong to dine in, a channel to delivery; the order
 * number is never sent.
 */
export type SaleService = {
  order_type: OrderType
  table_label?: string
  guests?: number
  /** Delivery orders only (0125). */
  channel_id?: string
}

export const MAX_SALE_GUESTS = 99

/** "2" → 2; blank, zero or over 99 → null. */
export function parseSaleGuests(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d{1,2}$/.test(trimmed)) return null
  const guests = Number(trimmed)
  return guests >= 1 && guests <= MAX_SALE_GUESTS ? guests : null
}

/** The order facts Sell sends, or null without an order type. */
export function saleService(
  orderType: OrderType | "",
  tableLabel: string,
  guestsText: string,
  channelId = ""
): SaleService | null {
  if (!orderType) return null
  if (orderType === "delivery")
    return {
      order_type: orderType,
      ...(channelId ? { channel_id: channelId } : {}),
    }
  if (orderType !== "dine_in") return { order_type: orderType }
  const table = tableLabel.trim()
  const guests = parseSaleGuests(guestsText)
  return {
    order_type: orderType,
    ...(table ? { table_label: table } : {}),
    ...(guests ? { guests } : {}),
  }
}

/** Invoice draft linked to a posting; the server consumes it atomically. */
export type SaleDraftLink = { id: string; version: number }

export const REPEATED_LINE_ATTENTION =
  "This item is in the sale more than once. Remove this line and raise the quantity on the other."

/** Same sellable thing: a device, an accessory variant or a service. */
function repeatedItemKey(line: CartLine): string {
  return line.kind === "device"
    ? `device:${line.device_id}`
    : line.kind === "service"
      ? `service:${line.service_id}`
      : `variant:${line.variant_id}|${lineOptionsKey(line)}`
}

/**
 * The server rejects a sale that carries one device, accessory or service
 * twice. Older held carts may hold such a pair, so restoring flags every
 * repeat after the first; staff remove it before posting.
 */
export function flagRepeatedLines(lines: readonly CartLine[]): CartLine[] {
  const seen = new Set<string>()
  return lines.map((line) => {
    const itemKey = repeatedItemKey(line)
    if (!seen.has(itemKey)) {
      seen.add(itemKey)
      return line
    }
    return {
      ...line,
      attention: line.attention ?? REPEATED_LINE_ATTENTION,
      repeated_attention: true,
    }
  })
}

/** Clears a repeat flag once no other line carries the same item. */
export function clearResolvedRepeats(lines: readonly CartLine[]): CartLine[] {
  return lines.map((line) => {
    if (!line.repeated_attention) return line
    const itemKey = repeatedItemKey(line)
    const stillRepeated = lines.some(
      (other) => other !== line && repeatedItemKey(other) === itemKey
    )
    if (stillRepeated) return line
    return {
      ...line,
      attention:
        line.attention === REPEATED_LINE_ATTENTION ? null : line.attention,
      repeated_attention: false,
    }
  })
}

/** Line gross in the shop currency, or null when the stored amount cannot be computed. */
export function lineAmount(line: CartLine): string | null {
  try {
    if (line.kind === "accessory") {
      return multiplyMoneyByQuantity(line.unit_price, line.quantity)
    }
    return line.unit_price
  } catch {
    return null
  }
}

/** The line's discount fields exactly as set; empty for POS cart lines. */
function lineDiscountFields(line: CartLine): CartLineDiscount {
  if (line.discount_amount) return { discount_amount: line.discount_amount }
  if (line.discount_percent) return { discount_percent: line.discount_percent }
  return {}
}

/**
 * Money value of the line's staff discount (the shop currency's zero when
 * there is none), through the shared `lineDiscountAmount` in `lib/money`.
 * Null while the gross or discount cannot be computed.
 */
export function lineDiscountAmount(line: CartLine): string | null {
  return discountAmountOf(
    line.discount_percent ? lineAmount(line) : null,
    lineDiscountFields(line)
  )
}

/** True when any line carries a staff discount. */
export function hasLineDiscounts(lines: readonly CartLine[]): boolean {
  return lines.some((line) => line.discount_amount || line.discount_percent)
}

/** Total of line discounts (zero for none), or null when not computable. */
export function saleLineDiscountTotal(
  lines: readonly CartLine[]
): string | null {
  let total = zeroMoney()
  for (const line of lines) {
    const discount = lineDiscountAmount(line)
    if (!discount) return null
    try {
      total = addMoney(total, discount)
    } catch {
      return null
    }
  }
  return total
}

/** Sum of line amounts, or null while any line amount is invalid. */
export function saleDraftGross(lines: readonly CartLine[]): string | null {
  const amounts = lines.map(lineAmount)
  if (amounts.some((amount) => amount === null)) {
    return null
  }
  try {
    return (amounts as string[]).reduce(
      (sum, amount) => addMoney(sum, amount),
      zeroMoney()
    )
  } catch {
    return null
  }
}

/**
 * Net after either the server promotion preview or staff discounts. Line
 * discounts and a manual document discount replace automatic promotions;
 * they never stack. Returns null while the preview is unsettled or any
 * amount is invalid.
 */
export function saleDraftNet({
  gross,
  discount,
  lineDiscount = zeroMoney(),
  promotionNet,
  promotionPending,
  promotionError,
}: {
  gross: string | null
  discount: string
  /** Total staff line discounts (document editors only). */
  lineDiscount?: string | null
  promotionNet: string | undefined
  promotionPending: boolean
  promotionError: boolean
}): string | null {
  const discountMoney = parseStaffMoney(discount.trim() || zeroMoney())
  if (
    !gross ||
    !discountMoney ||
    !lineDiscount ||
    promotionPending ||
    promotionError
  ) {
    return null
  }
  try {
    const replaced =
      !moneyEqual(discountMoney, zeroMoney()) ||
      !moneyEqual(lineDiscount, zeroMoney())
    return subMoney(
      replaced ? subMoney(gross, lineDiscount) : (promotionNet ?? gross),
      discountMoney
    )
  } catch {
    return null
  }
}

type EditedLinePrice = Pick<
  CartLine,
  "unit_price" | "price_overridden" | "price_needs_confirmation"
>

/**
 * Leaving the price unchanged on a line that follows the saved price adopts a
 * moved saved price for explicit review instead of a silent override.
 */
export function editedLinePrice(
  line: CartLine,
  enteredPrice: string,
  resolved: ResolvedPrice
): EditedLinePrice {
  const priceUnchanged = moneyEqual(enteredPrice, line.unit_price)
  if (
    priceUnchanged &&
    !line.price_overridden &&
    resolved.price &&
    !moneyEqual(resolved.price, line.unit_price)
  ) {
    return {
      unit_price: resolved.price,
      price_overridden: false,
      price_needs_confirmation: true,
    }
  }
  return {
    unit_price: enteredPrice,
    price_overridden: Boolean(
      resolved.price && !moneyEqual(enteredPrice, resolved.price)
    ),
    price_needs_confirmation: priceUnchanged
      ? line.price_needs_confirmation
      : true,
  }
}

/**
 * Stable identity of the priced cart used to debounce promotion previews. A
 * line discount is appended only when present, so POS keys are unchanged.
 */
export function cartPreviewKey(lines: readonly CartLine[]): string {
  return lines
    .map((line) => {
      const discount = line.discount_amount
        ? `:d${line.discount_amount}`
        : line.discount_percent
          ? `:p${line.discount_percent}`
          : ""
      return `${line.kind}:${line.kind === "service" ? line.service_id : line.variant_id}${lineOptionsKey(line) ? `|${lineOptionsKey(line)}` : ""}:${lineAmount(line) ?? ""}${discount}`
    })
    .join("|")
}

/** Promotion preview request lines; discounts only when a line has one. */
export function promotionPreviewLines(lines: readonly CartLine[]): ({
  item_kind: "variant" | "service"
  item_id: string
  gross: string
} & CartLineDiscount)[] {
  return lines.map((line) => ({
    item_kind: line.kind === "service" ? "service" : "variant",
    item_id: line.kind === "service" ? line.service_id : line.variant_id,
    gross: lineAmount(line) ?? zeroMoney(),
    ...lineDiscountFields(line),
  }))
}

/**
 * Canonical `POST /api/sales` line payloads for the cart. A table-service
 * sale also sends each item's kitchen note for the ticket it posts.
 */
export function toSaleLineInputs(
  lines: readonly CartLine[],
  { kitchenNotes = false }: { kitchenNotes?: boolean } = {}
): SaleLineInput[] {
  return lines.map((line) => {
    if (line.kind === "device") {
      return {
        kind: "device",
        device_id: line.device_id,
        unit_price: line.unit_price,
        ...lineDiscountFields(line),
      }
    }
    if (line.kind === "accessory") {
      return {
        kind: "accessory",
        variant_id: line.variant_id,
        quantity: line.quantity,
        unit_price: line.unit_price,
        ...(line.pack_version_id
          ? { pack_version_id: line.pack_version_id }
          : {}),
        ...(line.options
          ? { options: line.options.map((option) => option.id) }
          : {}),
        ...(kitchenNotes && line.note?.trim()
          ? { note: line.note.trim() }
          : {}),
        ...lineDiscountFields(line),
      }
    }
    return {
      kind: "service",
      service_id: line.service_id,
      unit_price: line.unit_price,
      ...lineDiscountFields(line),
    }
  })
}

/**
 * Builds the immutable sale command. The command, its lines and settlements
 * are frozen so an uncertain retry resends exactly the attempted payload.
 */
export function buildSaleCommand({
  transactionDate,
  idempotencyKey,
  periodId,
  partyId,
  memo,
  discount,
  warrantyPolicyId,
  promotionPreviewToken,
  manualDiscountReason,
  creditOverrideReason,
  lines,
  settlements,
  customerReference = "",
  customerNotes = "",
  paymentTerms = null,
  draftLink = null,
  heldCartLink = null,
  service = null,
  charges = null,
}: {
  transactionDate: TransactionDateInput
  idempotencyKey: string
  periodId: string
  partyId: string
  memo: string
  discount: string
  warrantyPolicyId: string
  promotionPreviewToken: string | null
  manualDiscountReason: string
  creditOverrideReason: string
  lines: readonly CartLine[]
  settlements: SaleSettlements
  /** Optional; blank values are omitted so unlinked sales keep their payload. */
  customerReference?: string
  customerNotes?: string
  /** Invoice editor terms override; omitted when null (POS never sets it). */
  paymentTerms?: SalePaymentTermsOverride | null
  draftLink?: SaleDraftLink | null
  heldCartLink?: SaleDraftLink | null
  /** Table service only; omitted when null so other sales keep their payload. */
  service?: SaleService | null
  /** Omitted when null so sales without charges keep their payload. */
  charges?: SaleChargesInput | null
}): Readonly<SaleCommand> {
  const command: SaleCommand = {
    ...transactionDate,
    idempotency_key: idempotencyKey,
    period_id: periodId,
    party_id: partyId || null,
    memo: memo || null,
    discount_amount:
      parseStaffMoney(discount.trim() || zeroMoney()) ??
      (discount.trim() || zeroMoney()),
    warranty_policy_id: warrantyPolicyId || null,
    promotion_preview_token: promotionPreviewToken,
    ...(manualDiscountReason.trim()
      ? { manual_discount_reason: manualDiscountReason.trim() }
      : {}),
    ...(creditOverrideReason.trim()
      ? { credit_override_reason: creditOverrideReason.trim() }
      : {}),
    ...(customerReference.trim()
      ? { customer_reference: customerReference.trim() }
      : {}),
    ...(customerNotes.trim() ? { customer_notes: customerNotes.trim() } : {}),
    ...(paymentTerms?.payment_terms_days !== undefined
      ? { payment_terms_days: paymentTerms.payment_terms_days }
      : paymentTerms?.due_on
        ? { due_on: paymentTerms.due_on }
        : {}),
    ...(heldCartLink
      ? {
          held_cart_id: heldCartLink.id,
          held_cart_version: heldCartLink.version,
        }
      : {}),
    lines: toSaleLineInputs(lines, { kitchenNotes: Boolean(service) }),
    settlements,
    ...(draftLink
      ? { draft_id: draftLink.id, draft_version: draftLink.version }
      : {}),
    ...(service ? { service: Object.freeze({ ...service }) } : {}),
    ...(charges ? { charges: Object.freeze({ ...charges }) } : {}),
  }
  command.lines.forEach(Object.freeze)
  command.settlements.forEach(Object.freeze)
  Object.freeze(command.lines)
  Object.freeze(command.settlements)
  return Object.freeze(command)
}

/** Review row; `money` values are rendered in the shop currency by the caller. */
type SaleReviewItem = {
  label: string
  value: string
  money?: boolean
}

export { plainPercent } from "@/lib/money"

/** " · line discount QAR 10.00 (10%)" for a discounted line, else "". */
function lineDiscountReview(line: CartLine): string {
  if (!line.discount_amount && !line.discount_percent) return ""
  const amount = lineDiscountAmount(line)
  const percent = line.discount_percent
    ? ` (${plainPercent(line.discount_percent)}%)`
    : ""
  return ` · line discount ${shopCurrency()} ${amount ?? "—"}${percent}`
}

const settlementMethodLabels: Record<string, string> = {
  cash: "Cash",
  card_terminal: "Card terminal",
  bank_transfer: "Bank transfer",
  on_account: "On account",
}

/**
 * One payment fact: method, amount, the cash till (or that none was chosen),
 * and the card reference when the terminal supplied one. A till id is never shown.
 */
function paymentDetailValue(
  entry: SaleSettlements[number],
  tillLabel: string | undefined
): string {
  const method = settlementMethodLabels[entry.method] ?? "Payment"
  const till =
    entry.method === "cash"
      ? entry.cash_session_id
        ? ` · ${tillLabel ?? "Selected till unavailable"}`
        : " · No till selected"
      : ""
  const reference = entry.terminal_reference
    ? ` · ${entry.terminal_reference}`
    : ""
  return `${method} ${shopCurrency()} ${entry.amount}${till}${reference}`
}

/** Frozen review facts shown beside an attempted (possibly uncertain) sale. */
export function saleReviewItems(
  command: Readonly<SaleCommand>,
  context: {
    reviewDate: string
    periodLabel: string | undefined
    customerLabel: string | undefined
    lines: readonly CartLine[]
    draftGross: string
    /** What the payments must add up to, charges included. */
    draftNet: string
    tenderTotal: string
    /** Tips and service charge (0122), when the sale has them. */
    serviceCharge?: string | null
    serviceChargePercent?: string | null
    tip?: string | null
    /** Human till name for a chosen cash till. Never a session id. */
    tillLabel?: string
    /**
     * Invoice review lists this summary. Sell lists each payment itself
     * and passes false so the summary is not repeated.
     */
    includePaymentDetails?: boolean
  }
): SaleReviewItem[] {
  const includePaymentDetails = context.includePaymentDetails !== false
  return [
    {
      label: "Date",
      value: command.transaction_date ?? context.reviewDate,
    },
    {
      label: "Accounting period",
      value: context.periodLabel ?? "Accounting period",
    },
    {
      label: "Customer",
      value: context.customerLabel ?? "Walk-in customer",
    },
    ...context.lines.map((line, index) => ({
      label: `Line ${index + 1} · ${line.label}${line.kind === "accessory" && line.options?.length ? ` (${optionsSummary(line.options)})` : ""}`,
      value: `${line.kind === "device" ? `${line.identifier} · ` : ""}${line.kind === "accessory" ? line.quantity : "1"} × ${shopCurrency()} ${line.unit_price}${line.kind === "accessory" && line.conversion ? ` · ${line.conversion.stock_quantity} ${line.base_unit_symbol ?? "stock"}` : ""}${lineDiscountReview(line)}`,
    })),
    { label: "Subtotal", value: context.draftGross, money: true },
    ...(context.serviceCharge
      ? [
          {
            label: context.serviceChargePercent
              ? `Service charge ${plainPercent(context.serviceChargePercent)}%`
              : "Service charge",
            value: context.serviceCharge,
            money: true,
          },
        ]
      : []),
    ...(context.tip ? [{ label: "Tip", value: context.tip, money: true }] : []),
    { label: "Total", value: context.draftNet, money: true },
    { label: "Payment total", value: context.tenderTotal, money: true },
    ...(includePaymentDetails
      ? [
          {
            label: "Payment details",
            value:
              command.settlements
                .map((entry) => paymentDetailValue(entry, context.tillLabel))
                .join("; ") || "No payment required",
          },
        ]
      : []),
    { label: "Manual discount", value: command.discount_amount, money: true },
    ...(command.memo ? [{ label: "Memo", value: command.memo }] : []),
    ...(command.backdate_reason
      ? [{ label: "Reason for earlier date", value: command.backdate_reason }]
      : []),
  ]
}

/**
 * Whether every client-side posting prerequisite holds. The server still
 * revalidates every posting.
 */
export function saleCanPost({
  transactionDateCanPost,
  periodId,
  lines,
  draftNet,
  cartSettled,
  promotionToken,
  promotionPending,
  promotionError,
  promotionReviewRequired,
  settlement,
  tenderTotal,
  partyId,
  pendingPartyId,
}: {
  transactionDateCanPost: boolean
  periodId: string
  lines: readonly CartLine[]
  draftNet: string | null
  cartSettled: boolean
  promotionToken: string | null | undefined
  promotionPending: boolean
  promotionError: boolean
  promotionReviewRequired: boolean
  settlement: SettlementDraft
  tenderTotal: string | null
  partyId: string
  pendingPartyId: string | null
}): boolean {
  const zeroNet = draftNet !== null && moneyEqual(draftNet, zeroMoney())
  const hasOnAccount = Boolean(settlement.on_account.trim())
  return Boolean(
    transactionDateCanPost &&
    periodId &&
    lines.length > 0 &&
    draftNet &&
    cartSettled &&
    promotionToken &&
    !promotionPending &&
    !promotionError &&
    !promotionReviewRequired &&
    tenderTotal &&
    (zeroNet
      ? buildSettlements(settlement, true).length === 0
      : hasValidSettlements(settlement, true) &&
        moneyEqual(draftNet, tenderTotal)) &&
    (!hasOnAccount || partyId) &&
    pendingPartyId === null &&
    lines.every(
      (line) =>
        !line.price_needs_confirmation &&
        !line.attention &&
        !line.repeated_attention
    )
  )
}
