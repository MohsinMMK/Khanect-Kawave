/**
 * Pure sale-line and sale-command helpers shared by the POS New sale panel
 * and the document editors. Nothing here reads React state or calls the API.
 */
import { ApiRequestError } from "@/lib/http"
import {
  addMoney,
  moneyEqual,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  subMoney,
} from "@/lib/money"
import {
  buildSettlements,
  hasValidSettlements,
  type SettlementDraft,
} from "@/lib/settlement"
import type { TransactionDateInput } from "@/lib/transaction-date"
import type { ResolvedPrice, SaleLineInput } from "@/lib/types"
import type { CartLine } from "./sell-cart"

export type { CartLine, ConversionPreview } from "./sell-cart"

export type AccessoryCartLine = Extract<CartLine, { kind: "accessory" }>
export type DeviceCartLine = Extract<CartLine, { kind: "device" }>
export type ServiceCartLine = Extract<CartLine, { kind: "service" }>

/** Price source recorded for an authorized transaction-unit (pack) price. */
export const transactionUnitPriceSource: ResolvedPrice = {
  price: null,
  source_type: "transaction_unit_manual",
  source_label: "Authorized transaction-unit override",
  price_group_id: null,
}

export function isStalePromotionPreview(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "conflict" &&
    error.message ===
      "promotion preview changed; refresh promotion review and retry"
  )
}

export type SaleSettlements = ReturnType<typeof buildSettlements>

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
  /** Invoice draft consumed by this posting; sent with `draft_version`. */
  draft_id?: string
  draft_version?: number
}

/** Invoice draft linked to a posting; the server consumes it atomically. */
export type SaleDraftLink = { id: string; version: number }

/** Line gross in QAR, or null when the stored amount cannot be computed. */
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

/** Sum of line amounts, or null while any line amount is invalid. */
export function saleDraftGross(lines: readonly CartLine[]): string | null {
  const amounts = lines.map(lineAmount)
  if (amounts.some((amount) => amount === null)) {
    return null
  }
  try {
    return (amounts as string[]).reduce(
      (sum, amount) => addMoney(sum, amount),
      "0.00"
    )
  } catch {
    return null
  }
}

/**
 * Net after either the server promotion preview or a manual document discount.
 * A manual document discount replaces automatic promotions; it never stacks.
 * Returns null while the preview is unsettled or any amount is invalid.
 */
export function saleDraftNet({
  gross,
  discount,
  promotionNet,
  promotionPending,
  promotionError,
}: {
  gross: string | null
  discount: string
  promotionNet: string | undefined
  promotionPending: boolean
  promotionError: boolean
}): string | null {
  const discountMoney = parseStaffMoney(discount.trim() || "0.00")
  if (!gross || !discountMoney || promotionPending || promotionError) {
    return null
  }
  try {
    return subMoney(
      discountMoney !== "0.00" ? gross : (promotionNet ?? gross),
      discountMoney
    )
  } catch {
    return null
  }
}

export type EditedLinePrice = Pick<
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

/** Stable identity of the priced cart used to debounce promotion previews. */
export function cartPreviewKey(lines: readonly CartLine[]): string {
  return lines
    .map(
      (line) =>
        `${line.kind}:${line.kind === "service" ? line.service_id : line.variant_id}:${lineAmount(line) ?? ""}`
    )
    .join("|")
}

/** Promotion preview request lines for the current cart. */
export function promotionPreviewLines(lines: readonly CartLine[]): {
  item_kind: "variant" | "service"
  item_id: string
  gross: string
}[] {
  return lines.map((line) => ({
    item_kind: line.kind === "service" ? "service" : "variant",
    item_id: line.kind === "service" ? line.service_id : line.variant_id,
    gross: lineAmount(line) ?? "0.00",
  }))
}

/** Canonical `POST /api/sales` line payloads for the cart. */
export function toSaleLineInputs(lines: readonly CartLine[]): SaleLineInput[] {
  return lines.map((line) => {
    if (line.kind === "device") {
      return {
        kind: "device",
        device_id: line.device_id,
        unit_price: line.unit_price,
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
      }
    }
    return {
      kind: "service",
      service_id: line.service_id,
      unit_price: line.unit_price,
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
  draftLink = null,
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
  draftLink?: SaleDraftLink | null
}): Readonly<SaleCommand> {
  const command: SaleCommand = {
    ...transactionDate,
    idempotency_key: idempotencyKey,
    period_id: periodId,
    party_id: partyId || null,
    memo: memo || null,
    discount_amount:
      parseStaffMoney(discount.trim() || "0.00") ?? (discount.trim() || "0.00"),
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
    lines: toSaleLineInputs(lines),
    settlements,
    ...(draftLink
      ? { draft_id: draftLink.id, draft_version: draftLink.version }
      : {}),
  }
  command.lines.forEach(Object.freeze)
  command.settlements.forEach(Object.freeze)
  Object.freeze(command.lines)
  Object.freeze(command.settlements)
  return Object.freeze(command)
}

/** Review row; `money` values are rendered as formatted QAR by the caller. */
export type SaleReviewItem = {
  label: string
  value: string
  money?: boolean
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
    draftNet: string
    tenderTotal: string
  }
): SaleReviewItem[] {
  return [
    {
      label: "Transaction date",
      value: command.transaction_date ?? context.reviewDate,
    },
    { label: "Recorded time", value: "Actual server time when posted" },
    {
      label: "Period",
      value: context.periodLabel ?? "Selected accounting period",
    },
    {
      label: "Customer",
      value: context.customerLabel ?? "Walk-in customer",
    },
    ...context.lines.map((line, index) => ({
      label: `Line ${index + 1} · ${line.label}`,
      value: `${line.kind === "device" ? `${line.identifier} · ` : ""}${line.kind === "accessory" ? line.quantity : "1"} × QAR ${line.unit_price}${line.kind === "accessory" && line.conversion ? ` · ${line.conversion.stock_quantity} ${line.base_unit_symbol ?? "stock"}` : ""}`,
    })),
    { label: "Draft gross", value: context.draftGross, money: true },
    { label: "Draft net", value: context.draftNet, money: true },
    { label: "Tender", value: context.tenderTotal, money: true },
    {
      label: "Tender details",
      value:
        command.settlements
          .map(
            (entry) =>
              `${entry.method.replaceAll("_", " ")} QAR ${entry.amount}${entry.terminal_reference ? ` · ${entry.terminal_reference}` : ""}`
          )
          .join("; ") || "No tender required",
    },
    { label: "Manual discount", value: command.discount_amount, money: true },
    ...(command.memo ? [{ label: "Memo", value: command.memo }] : []),
    ...(command.backdate_reason
      ? [{ label: "Historical reason", value: command.backdate_reason }]
      : []),
    {
      label: "Server truth",
      value: "Posted document total governs stock and ledger.",
    },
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
  const zeroNet = draftNet === "0.00"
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
    lines.every((line) => !line.price_needs_confirmation)
  )
}
