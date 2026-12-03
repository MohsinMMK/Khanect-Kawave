import { sessionRuntime } from "@/lib/session-runtime"
import type { QueryClient } from "@tanstack/react-query"
import {
  fetchCashSessions,
  fetchOptionGroups,
  fetchProducts,
  fetchServices,
  fetchVariants,
  fetchVariantUnitProfiles,
  validateCatalogConversion,
} from "@/lib/api"
import { hydrateInvoiceDraftLines } from "@/features/invoices/invoice-draft-hydration"
import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import { keys } from "@/lib/query-keys"
import { EMPTY_SETTLEMENT, type SettlementDraft } from "@/lib/settlement"
import type {
  OrderType,
  PosHeldCartContent,
  PosHeldCartView,
  OptionGroup,
  ResolvedPrice,
} from "@/lib/types"
import {
  addMoney,
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
  zeroMoney,
} from "@/lib/money"
import { resolvedWithOptions, restoreHeldOptions } from "./item-options"
import type { CartLine } from "./sell-cart"
import { flagRepeatedLines } from "./sale-lines"
import type { SaleAppliedPayment, SalePaymentMethod } from "./sale-payments"

const METHODS = {
  cash: "cash",
  card: "card_terminal",
  bank: "bank_transfer",
  on_account: "on_account",
} as const

/** An allowlist: posting authority and cash received never enter held content. */
export function heldCartContent({
  lines,
  partyId,
  memo,
  discount,
  manualDiscountReason,
  warrantyId,
  settlement,
  plannedMethod,
  plannedAmount,
  orderType = "",
  tableLabel = "",
  guests = null,
  channelId = "",
  serviceChargeOff = false,
  tip = "",
}: {
  lines: readonly CartLine[]
  partyId: string
  memo: string
  discount: string
  manualDiscountReason: string
  warrantyId: string
  settlement: SettlementDraft
  plannedMethod?: SalePaymentMethod
  plannedAmount?: string | null
  /** Restaurant orders only; empty values are left out of the content. */
  orderType?: OrderType | ""
  tableLabel?: string
  /** Dine-in guests, 1 to 99; null leaves it out. */
  guests?: number | null
  /** Delivery orders only; the server refuses it on any other order type. */
  channelId?: string
  /** The shop's service charge taken off this order. */
  serviceChargeOff?: boolean
  /** A tip as typed; blank or zero is left out. */
  tip?: string
}): PosHeldCartContent {
  const tender = { ...settlement }
  const dineIn = orderType === "" || orderType === "dine_in"
  const typedTip = tip.trim() ? parseStaffMoney(tip) : null
  const heldTip = typedTip && moneyPositive(typedTip) ? typedTip : null
  if (plannedMethod && plannedAmount?.trim()) {
    // The next unapplied payment is intent only; never record received cash.
    const current = parseStaffMoney(tender[plannedMethod] || zeroMoney())
    const planned = parseStaffMoney(plannedAmount)
    if (planned && current) tender[plannedMethod] = addMoney(current, planned)
  }
  return {
    schema_version: 1,
    party_id: partyId || null,
    memo: memo || null,
    discount_amount: parseStaffMoney(discount || zeroMoney()) ?? discount,
    manual_discount_reason: manualDiscountReason.trim() || null,
    warranty_policy_id: warrantyId || null,
    lines: lines.map((line) => ({
      client_line_id: line.key,
      kind: line.kind,
      unit_price: line.unit_price,
      ...(line.kind === "device"
        ? { device_id: line.device_id }
        : line.kind === "service"
          ? { service_id: line.service_id }
          : {
              variant_id: line.variant_id,
              quantity: line.quantity,
              ...(line.pack_version_id
                ? { pack_version_id: line.pack_version_id }
                : {}),
              ...(line.options
                ? { options: line.options.map((option) => option.id) }
                : {}),
            }),
      ...(line.discount_amount
        ? { discount_amount: line.discount_amount }
        : {}),
      ...(line.discount_percent
        ? { discount_percent: line.discount_percent }
        : {}),
      ...(line.note?.trim() ? { note: line.note.trim() } : {}),
    })),
    tender_intent: (Object.keys(METHODS) as SalePaymentMethod[])
      .filter((method) => tender[method].trim() || method === plannedMethod)
      .map((method) => ({
        method: METHODS[method],
        amount: tender[method].trim()
          ? (parseStaffMoney(tender[method]) ?? tender[method])
          : null,
        ...(method === "card"
          ? { terminal_reference: tender.terminal_reference.trim() || null }
          : {}),
        ...(method === "cash"
          ? { cash_session_id: tender.cash_session_id || null }
          : {}),
      })),
    ...(orderType ? { order_type: orderType } : {}),
    // A table and guests belong to dine in (or a cart not typed yet).
    ...(dineIn && tableLabel.trim() ? { table_label: tableLabel.trim() } : {}),
    ...(dineIn && guests ? { guests } : {}),
    ...(orderType === "delivery" && channelId ? { channel_id: channelId } : {}),
    ...(serviceChargeOff ? { service_charge_off: true } : {}),
    ...(heldTip ? { tip: heldTip } : {}),
  }
}

const UNKNOWN_PRICE: ResolvedPrice = {
  price: null,
  source_type: "manual",
  source_label: "Saved price unavailable",
  price_group_id: null,
}

/** Fresh catalog and tender reads; missing items remain removable attention lines. */
export async function resumeHeldCart(
  cart: PosHeldCartView,
  queryClient: QueryClient
) {
  const authority = sessionRuntime.capture()
  const heldOptions = cart.content.lines.some((line) => line.options?.length)
  const [variants, services, profiles, sessions, products, optionGroups] =
    await Promise.all([
      fetchVariants(),
      fetchServices(),
      fetchVariantUnitProfiles(),
      fetchCashSessions(),
      // Product names only enrich titles; a failed read leaves item names.
      fetchProducts().catch(() => []),
      // Option names come from today's menu; a failed read leaves the
      // option lines for staff to remove.
      heldOptions
        ? fetchOptionGroups()
            .then((menu) => menu.groups)
            .catch((): OptionGroup[] => [])
        : Promise.resolve<OptionGroup[]>([]),
    ])
  const productNames = new Map(
    products.map((product) => [product.id, product.name])
  )
  authority.assertCurrent()
  const hydrated = await hydrateInvoiceDraftLines(
    cart.content.lines,
    cart.content.party_id,
    {
      variants,
      services,
      profiles,
      variantTitles: new Map(
        variants.map((variant) => [
          variant.id,
          variantTitle(variant, productNames),
        ])
      ),
    }
  )
  const lines = await Promise.all(
    hydrated.map(async (line, index): Promise<CartLine> => {
      const saved = cart.content.lines[index]!
      const common = {
        key: line.key,
        label: line.title,
        unit_price: line.unit_price,
        price_source: line.price_source ?? UNKNOWN_PRICE,
        price_overridden: line.price_overridden,
        price_needs_confirmation:
          line.price_needs_confirmation ||
          (!line.price_source?.price && !saved.pack_version_id),
        attention: line.attention,
        ...(saved.discount_amount
          ? { discount_amount: saved.discount_amount }
          : {}),
        ...(saved.discount_percent
          ? { discount_percent: saved.discount_percent }
          : {}),
        ...(saved.note ? { note: saved.note } : {}),
      }
      if (line.kind === "device") {
        const variant = variants.find((item) => item.id === line.variant_id)
        return {
          ...common,
          kind: "device",
          device_id: saved.device_id ?? "",
          variant_id: line.variant_id ?? "",
          identifier: line.identifiers.join(" · "),
          attention:
            common.attention ??
            (!variant
              ? "This item is unavailable. Remove the line."
              : !variant.is_active
                ? "This item is no longer active. Remove the line."
                : null),
        }
      }
      if (line.kind === "service")
        return {
          ...common,
          kind: "service",
          service_id: saved.service_id ?? "",
        }
      const accessoryCode = variants.find(
        (variant) => variant.id === saved.variant_id
      )?.sku
      const accessory: CartLine = {
        ...common,
        kind: "accessory",
        variant_id: saved.variant_id ?? "",
        ...(accessoryCode ? { item_code: accessoryCode } : {}),
        quantity: line.quantity,
        base_unit_symbol: line.base_unit_symbol,
        stock_precision_class:
          line.stock_precision_class === "whole" ||
          line.stock_precision_class === "measured"
            ? line.stock_precision_class
            : null,
        ...(saved.pack_version_id
          ? {
              pack_version_id: saved.pack_version_id,
              transaction_unit_symbol: line.pack_symbol ?? "Pack",
            }
          : {}),
      }
      if (saved.options && accessory.kind === "accessory") {
        const restored = restoreHeldOptions(saved.options, optionGroups)
        const source = resolvedWithOptions(
          line.price_source ?? UNKNOWN_PRICE,
          restored.options
        )
        const differs = Boolean(
          source.price && !moneyEqual(accessory.unit_price, source.price)
        )
        accessory.options = restored.options
        accessory.price_source = source
        accessory.price_overridden = differs
        accessory.price_needs_confirmation = differs || !source.price
        if (restored.missing && !accessory.attention) {
          accessory.attention =
            "An option on this line is no longer on the menu. Remove the line."
        }
      }
      if (accessory.pack_version_id && !accessory.attention) {
        try {
          accessory.conversion = await validateCatalogConversion({
            pack_version_id: accessory.pack_version_id,
            quantity: accessory.quantity,
          })
        } catch (error) {
          accessory.held_conversion_attention = true
          accessory.attention =
            error instanceof Error
              ? error.message
              : "Could not check the quantity. Remove the line and add it again."
        }
      }
      return accessory
    })
  )
  const settlement = { ...EMPTY_SETTLEMENT }
  const payments: SaleAppliedPayment[] = []
  const openSessions = sessions.filter((session) => session.status === "open")
  let tillNeedsSelection = false
  let savedTillUnavailable = false
  let nextMethod: SalePaymentMethod = "cash"
  for (const intent of cart.content.tender_intent ?? []) {
    const method = (Object.keys(METHODS) as SalePaymentMethod[]).find(
      (key) => METHODS[key] === intent.method
    )!
    nextMethod = method
    settlement[method] =
      intent.amount && moneyPositive(intent.amount) ? intent.amount : ""
    if (method === "card")
      settlement.terminal_reference = intent.terminal_reference ?? ""
    if (method === "cash") {
      const savedTill = openSessions.find(
        (session) => session.id === intent.cash_session_id
      )
      savedTillUnavailable = Boolean(intent.cash_session_id && !savedTill)
      // A shop has at most one open till (the database allows no more).
      tillNeedsSelection = savedTillUnavailable
      settlement.cash_session_id = savedTill
        ? savedTill.id
        : !intent.cash_session_id
          ? (openSessions[0]?.id ?? "")
          : ""
    }
    if (intent.amount && Number(intent.amount) > 0)
      payments.push({ id: payments.length + 1, method, amount: intent.amount })
  }
  authority.assertCurrent()
  queryClient.setQueryData(keys.sellCash, sessions)
  // The till's list holds only sellable items with product facts, so it is
  // read again rather than replaced with every catalog item.
  void queryClient.invalidateQueries({ queryKey: keys.sellVariants })
  queryClient.setQueryData(keys.sellServices, services)
  queryClient.setQueryData(keys.catalogUnitProfiles, profiles)
  return {
    lines: flagRepeatedLines(lines),
    settlement,
    payments,
    tillNeedsSelection,
    savedTillUnavailable,
    nextMethod,
  }
}
