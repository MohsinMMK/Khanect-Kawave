/**
 * The shop's activity on the calendar: one read-only all-day chip per kind on
 * each day, and where a listed entry opens. Pure; no React, no I/O.
 */
import type { MessageKey, Translate } from "@/lib/i18n/i18n"

import {
  ACTIVITY_KINDS,
  type ActivityDayCount,
  type ActivityEntry,
  type ActivityKind,
  type CalendarColor,
} from "./calendar-api"
import { nextDay, type ShopCalEvent } from "./calendar-mapping"
import { APP_DATE_ID_PREFIX } from "./calendar-search"

/** Calendar id of the activity chips, so they never mix with staff events. */
export const ACTIVITY_CALENDAR_ID = "app-activity"
/** Starts with the record dates' prefix: read-only and off the Timeline too. */
const ACTIVITY_ID_PREFIX = `${APP_DATE_ID_PREFIX}activity:`
const ACTIVITY_ID_PATTERN = /^(\d{4}-\d{2}-\d{2}):([a-z_]+)$/

/** Money in green, buying and stock amber, quotes violet, undoing rose, records blue. */
const ACTIVITY_COLORS: Readonly<Record<ActivityKind, CalendarColor>> = {
  sale: "emerald",
  sale_return: "rose",
  customer_receipt: "emerald",
  customer_deposit: "emerald",
  customer_deposit_refund: "emerald",
  cash_movement: "emerald",
  warranty_claim: "rose",
  supplier_purchase: "amber",
  customer_purchase: "amber",
  purchase_return: "amber",
  supplier_payment: "amber",
  supplier_advance: "amber",
  supplier_advance_refund: "amber",
  cash_expense: "amber",
  card_settlement: "emerald",
  inventory_adjustment: "amber",
  opening_balance: "blue",
  accountant_journal: "blue",
  trade_in_offset: "amber",
  cash_variance: "emerald",
  sale_credit_note: "rose",
  reversal: "rose",
  invoice_corrected: "blue",
  customer_added: "blue",
  supplier_added: "blue",
  product_added: "blue",
  service_added: "blue",
  product_edited: "blue",
  service_edited: "blue",
  quote_issued: "violet",
  quote_approved: "violet",
  quote_declined: "rose",
  quote_cancelled: "rose",
  purchase_order: "amber",
  purchase_order_confirmed: "amber",
  purchase_order_cancelled: "rose",
  transfer: "amber",
  transfer_dispatched: "amber",
  transfer_received: "amber",
  transfer_returned: "amber",
  transfer_cancelled: "rose",
  stocktake: "amber",
  stocktake_approved: "amber",
  till_opened: "blue",
  till_closed: "blue",
  period_opened: "blue",
  period_closed: "blue",
  period_reopened: "blue",
  device_identifier_corrected: "blue",
  device_hold_released: "blue",
  warranty_claim_updated: "rose",
}

const ACTIVITY_LABELS: Readonly<Record<ActivityKind, MessageKey>> = {
  sale: "calendar.activity.kind.sale",
  sale_return: "calendar.activity.kind.saleReturn",
  customer_receipt: "calendar.activity.kind.customerReceipt",
  customer_deposit: "calendar.activity.kind.customerDeposit",
  customer_deposit_refund: "calendar.activity.kind.customerDepositRefund",
  cash_movement: "calendar.activity.kind.cashMovement",
  warranty_claim: "calendar.activity.kind.warrantyClaim",
  supplier_purchase: "calendar.activity.kind.supplierPurchase",
  customer_purchase: "calendar.activity.kind.customerPurchase",
  purchase_return: "calendar.activity.kind.purchaseReturn",
  supplier_payment: "calendar.activity.kind.supplierPayment",
  supplier_advance: "calendar.activity.kind.supplierAdvance",
  supplier_advance_refund: "calendar.activity.kind.supplierAdvanceRefund",
  cash_expense: "calendar.activity.kind.cashExpense",
  card_settlement: "calendar.activity.kind.cardSettlement",
  inventory_adjustment: "calendar.activity.kind.inventoryAdjustment",
  opening_balance: "calendar.activity.kind.openingBalance",
  accountant_journal: "calendar.activity.kind.accountantJournal",
  trade_in_offset: "calendar.activity.kind.tradeInOffset",
  cash_variance: "calendar.activity.kind.cashVariance",
  sale_credit_note: "calendar.activity.kind.saleCreditNote",
  reversal: "calendar.activity.kind.reversal",
  invoice_corrected: "calendar.activity.kind.invoiceCorrected",
  customer_added: "calendar.activity.kind.customerAdded",
  supplier_added: "calendar.activity.kind.supplierAdded",
  product_added: "calendar.activity.kind.productAdded",
  service_added: "calendar.activity.kind.serviceAdded",
  product_edited: "calendar.activity.kind.productEdited",
  service_edited: "calendar.activity.kind.serviceEdited",
  quote_issued: "calendar.activity.kind.quoteIssued",
  quote_approved: "calendar.activity.kind.quoteApproved",
  quote_declined: "calendar.activity.kind.quoteDeclined",
  quote_cancelled: "calendar.activity.kind.quoteCancelled",
  purchase_order: "calendar.activity.kind.purchaseOrder",
  purchase_order_confirmed: "calendar.activity.kind.purchaseOrderConfirmed",
  purchase_order_cancelled: "calendar.activity.kind.purchaseOrderCancelled",
  transfer: "calendar.activity.kind.transfer",
  transfer_dispatched: "calendar.activity.kind.transferDispatched",
  transfer_received: "calendar.activity.kind.transferReceived",
  transfer_returned: "calendar.activity.kind.transferReturned",
  transfer_cancelled: "calendar.activity.kind.transferCancelled",
  stocktake: "calendar.activity.kind.stockCount",
  stocktake_approved: "calendar.activity.kind.stockCountApproved",
  till_opened: "calendar.activity.kind.tillOpened",
  till_closed: "calendar.activity.kind.tillClosed",
  period_opened: "calendar.activity.kind.periodOpened",
  period_closed: "calendar.activity.kind.periodClosed",
  period_reopened: "calendar.activity.kind.periodReopened",
  device_identifier_corrected:
    "calendar.activity.kind.deviceIdentifierCorrected",
  device_hold_released: "calendar.activity.kind.deviceHoldReleased",
  warranty_claim_updated: "calendar.activity.kind.warrantyClaimUpdated",
}

function isActivityKind(kind: string): kind is ActivityKind {
  return (ACTIVITY_KINDS as readonly string[]).includes(kind)
}

/** One kind's name; a kind newer than this screen still reads as something. */
export function activityKindLabel(kind: string, t: Translate): string {
  return t(
    isActivityKind(kind)
      ? ACTIVITY_LABELS[kind]
      : "calendar.activity.kind.other"
  )
}

/** One kind's count on one day as a read-only all-day chip. */
export function activityDayToCalEvent(
  day: ActivityDayCount,
  title: string
): ShopCalEvent {
  return {
    id: `${ACTIVITY_ID_PREFIX}${day.date}:${day.kind}`,
    title,
    allDay: true,
    start: day.date,
    end: nextDay(day.date),
    readOnly: true,
    busy: false,
    calendarId: ACTIVITY_CALENDAR_ID,
    color: isActivityKind(day.kind) ? ACTIVITY_COLORS[day.kind] : "blue",
  }
}

/** Activity chips in `ACTIVITY_KINDS` order, sales first; unknown kinds last. */
export function byActivityOrder(
  a: ActivityDayCount,
  b: ActivityDayCount
): number {
  return activityRank(a.kind) - activityRank(b.kind)
}

function activityRank(kind: string): number {
  const rank = (ACTIVITY_KINDS as readonly string[]).indexOf(kind)
  return rank === -1 ? ACTIVITY_KINDS.length : rank
}

/** The day and kind an activity chip stands for; null for any other event. */
export function parseActivityEventId(
  id: string
): { date: string; kind: string } | null {
  if (!id.startsWith(ACTIVITY_ID_PREFIX)) return null
  const match = ACTIVITY_ID_PATTERN.exec(id.slice(ACTIVITY_ID_PREFIX.length))
  return match ? { date: match[1], kind: match[2] } : null
}

/** Where a listed entry opens: the record's own page or register sheet. */
export type ActivityDestination =
  | { to: "/documents/$documentId"; params: { documentId: string } }
  | {
      to: "/parties/$partyId"
      params: { partyId: string }
      search?: { from: "supplier" }
    }
  | { to: "/quotes/$workId"; params: { workId: string } }
  | { to: "/devices/$deviceId"; params: { deviceId: string } }
  | { to: "/catalog"; search: { product: string } | { service: string } }
  | { to: "/purchase-orders"; search: { order: string } }
  | { to: "/transfers"; search: { transfer: string } }
  | { to: "/stocktakes"; search: { stocktake: string } }
  | { to: "/warranties"; search: { tab: "claims"; claim: string } }

/** Null when no page opens it (tills, periods) or the target is unknown. */
export function activityDestination(
  target: ActivityEntry["target"],
  kind?: ActivityEntry["kind"]
): ActivityDestination | null {
  if (!target) return null
  const { id } = target
  switch (target.type) {
    case "document":
      return { to: "/documents/$documentId", params: { documentId: id } }
    case "party":
      return {
        to: "/parties/$partyId",
        params: { partyId: id },
        // Someone who is both a customer and a supplier opens as what was added.
        ...(kind === "supplier_added"
          ? { search: { from: "supplier" as const } }
          : {}),
      }
    case "quote":
      return { to: "/quotes/$workId", params: { workId: id } }
    case "device":
      return { to: "/devices/$deviceId", params: { deviceId: id } }
    case "product":
      return { to: "/catalog", search: { product: id } }
    case "service":
      return { to: "/catalog", search: { service: id } }
    case "purchase_order":
      return { to: "/purchase-orders", search: { order: id } }
    case "transfer":
      return { to: "/transfers", search: { transfer: id } }
    case "stocktake":
      return { to: "/stocktakes", search: { stocktake: id } }
    case "warranty_claim":
      return { to: "/warranties", search: { tab: "claims", claim: id } }
    default:
      return null
  }
}
