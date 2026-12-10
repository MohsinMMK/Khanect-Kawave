import {
  addMoney,
  formatMoney,
  moneyAtLeast,
  moneyDecimalsRule,
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
  subMoney,
  zeroMoney,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import { formatShopPostedOn } from "@/lib/posted-on"
import type { CashSessionView, PromotionPreview } from "@/lib/types"
import {
  buildSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"

export type SalePaymentMethod = "cash" | "card" | "bank" | "on_account"

export type SaleAppliedPayment = {
  id: number
  method: SalePaymentMethod
  amount: string
  /** Local tender information only; never persisted in a held cart or command. */
  change?: string
}

/** Why a sale cannot have a past date, if it cannot; Sell and invoices alike. */
export function pastDateSaleBlock({
  warrantiesOn,
  hasDevice,
  warrantyId,
  settlement,
}: {
  warrantiesOn: boolean
  hasDevice: boolean
  warrantyId: string
  settlement: SettlementDraft
}): string | null {
  if (warrantiesOn && (hasDevice || warrantyId))
    return "Device sales with a warranty can only use today’s date."
  return buildSettlements(settlement, true).some(
    (entry) => entry.method === "cash" || entry.method === "card_terminal"
  )
    ? "Past-dated sales must be paid by bank transfer or put on account."
    : null
}

/** Which till cash goes to. The till's starting cash is not part of a payment. */
export function saleTillLabel(session: CashSessionView): string {
  return `Till opened ${formatShopPostedOn(session.opened_at)}`
}

export function saleDiscountError(
  discount: string,
  gross: string | null
): string | null {
  const amount = parseStaffMoney(discount.trim() || zeroMoney())
  if (!amount) return `Enter a discount amount ${moneyDecimalsRule()}.`
  if (amount.startsWith("-") || (gross && !moneyAtLeast(gross, amount)))
    return gross
      ? `Enter a discount from ${formatMoney(zeroMoney())} to ${shopCurrency()} ${gross}.`
      : `Enter a discount of ${formatMoney(zeroMoney())} or more.`
  return null
}

/** True for a valid manual discount above zero. */
function manualDiscountPositive(discount: string): boolean {
  const amount = parseStaffMoney(discount.trim() || zeroMoney())
  return Boolean(amount && moneyPositive(amount))
}

/**
 * True when the server preview gives this sale an automatic promotion. The
 * preview's `discount` always describes the promotions, so a positive manual
 * discount on such a sale replaces them.
 */
export function salePromotionRunning(
  preview: Pick<PromotionPreview, "discount"> | undefined
): boolean {
  return Boolean(preview && moneyPositive(preview.discount))
}

export const MANUAL_DISCOUNT_REPLACEMENT_DENIED_MESSAGE =
  "A promotion applies to this sale. Only staff who can change prices can replace it with a manual discount."

/**
 * Matches the server: while a promotion applies, only staff with price
 * override may replace it with a manual discount. Without a promotion any
 * staff member may give one.
 */
export function manualDiscountReplacementError({
  discount,
  promotionRunning,
  canOverridePrice,
}: {
  discount: string
  promotionRunning: boolean
  canOverridePrice: boolean
}): string | null {
  const replacing = promotionRunning && manualDiscountPositive(discount)
  return replacing && !canOverridePrice
    ? MANUAL_DISCOUNT_REPLACEMENT_DENIED_MESSAGE
    : null
}

/**
 * The promotion replacement reason is asked for, and accepted by the server,
 * only when a positive manual discount replaces a running promotion.
 */
export function manualDiscountReasonNeeded({
  discount,
  promotionRunning,
  canOverridePrice,
}: {
  discount: string
  promotionRunning: boolean
  canOverridePrice: boolean
}): boolean {
  return (
    canOverridePrice && promotionRunning && manualDiscountPositive(discount)
  )
}

/**
 * The reasons a sale sends, each only while its field applies: the promotion
 * replacement reason while it is needed, and the owner's extra-credit reason
 * while part of the sale is on account. A reason typed and then hidden stays
 * in its field but is never sent, so the server does not refuse the sale.
 */
export function saleSentReasons({
  manualDiscountReason,
  manualReasonNeeded,
  creditOverrideReason,
  onAccount,
  canGiveCreditReason,
}: {
  manualDiscountReason: string
  manualReasonNeeded: boolean
  creditOverrideReason: string
  onAccount: string
  canGiveCreditReason: boolean
}): { manualDiscountReason: string; creditOverrideReason: string } {
  const onAccountAmount = parseStaffMoney(onAccount.trim() || zeroMoney())
  const onAccountPositive = Boolean(
    onAccountAmount && moneyPositive(onAccountAmount)
  )
  return {
    manualDiscountReason: manualReasonNeeded ? manualDiscountReason : "",
    creditOverrideReason:
      canGiveCreditReason && onAccountPositive ? creditOverrideReason : "",
  }
}

export const salePaymentLabels: Record<SalePaymentMethod, string> = {
  cash: "Cash",
  card: "Card terminal",
  bank: "Bank transfer",
  on_account: "On account",
}

export function remainingSaleBalance(
  net: string | null,
  draft: SettlementDraft
): string | null {
  const total = settlementsDraftTotal(draft, true)
  return net && total ? subMoney(net, total) : null
}

/** Add to the existing aggregate, retaining the one terminal reference and till. */
export function applySalePayment(
  draft: SettlementDraft,
  method: SalePaymentMethod,
  rawAmount: string
): SettlementDraft | null {
  const amount = parseStaffMoney(rawAmount)
  const previous = parseStaffMoney(draft[method] || zeroMoney())
  if (!amount || !moneyPositive(amount) || !previous) return null
  return { ...draft, [method]: addMoney(previous, amount) }
}

/** Received cash is local only; a negative result means more cash is needed. */
export function saleCashChange(
  received: string,
  cashAmount: string
): string | null {
  const canonicalReceived = parseStaffMoney(received)
  const canonicalAmount = parseStaffMoney(cashAmount || zeroMoney())
  if (
    !canonicalReceived ||
    canonicalReceived.startsWith("-") ||
    !canonicalAmount
  )
    return null
  return subMoney(canonicalReceived, canonicalAmount)
}

/**
 * The checkout's payment as typed: what is left to pay, the next payment's
 * amount and the settlement it makes, the payment typed but not yet added
 * (Complete sale adds it first), and the settlement the sale would post.
 */
export function salePaymentDraft({
  draftNet,
  settlement,
  nextPaymentAmount,
  paymentMethod,
  cashReceived,
  checkoutStep,
}: {
  draftNet: string | null
  settlement: SettlementDraft
  nextPaymentAmount: string | null
  paymentMethod: SalePaymentMethod
  cashReceived: string
  checkoutStep: number
}) {
  const remainingBalance = remainingSaleBalance(draftNet, settlement)
  const nextAmount =
    nextPaymentAmount ??
    (remainingBalance && moneyPositive(remainingBalance)
      ? remainingBalance
      : zeroMoney())
  const nextSettlement = applySalePayment(settlement, paymentMethod, nextAmount)
  const canApplyPayment = Boolean(
    nextSettlement &&
    remainingBalance &&
    moneyAtLeast(remainingBalance, nextAmount) &&
    (paymentMethod !== "card" || settlement.terminal_reference.trim()) &&
    (paymentMethod !== "cash" ||
      !cashReceived.trim() ||
      moneyAtLeast(cashReceived, nextAmount))
  )
  const pendingPayment: Omit<SaleAppliedPayment, "id"> | null =
    canApplyPayment && nextSettlement
      ? {
          method: paymentMethod,
          amount: parseStaffMoney(nextAmount)!,
          ...(paymentMethod === "cash" && cashReceived.trim()
            ? {
                change: saleCashChange(cashReceived, nextAmount) ?? zeroMoney(),
              }
            : {}),
        }
      : null
  const paymentForReview =
    draftNet !== null && moneyEqual(draftNet, zeroMoney())
      ? settlement
      : canApplyPayment
        ? nextSettlement!
        : !nextAmount.trim() || moneyEqual(nextAmount, zeroMoney())
          ? settlement
          : null
  const postingSettlement =
    checkoutStep === 1 && paymentForReview ? paymentForReview : settlement
  return {
    remainingBalance,
    nextAmount,
    nextSettlement,
    canApplyPayment,
    pendingPayment,
    paymentForReview,
    postingSettlement,
  }
}
