/**
 * Item lookup, pricing and line preparation shared by the POS New sale panel
 * and the document editors. Functions call the API but hold no React state;
 * callers own pending flags, error placement and cart updates.
 */
import {
  fetchDevices,
  fetchVariantByBarcode,
  resolvePrice,
  validateCatalogConversion,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import {
  addQuantity,
  isQuantityString,
  isWholeQuantity,
  moneyDecimalsRule,
  moneyEqual,
  parseStaffMoney,
  quantityPositive,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import { deviceStatusPhrase } from "@/lib/staff-labels"
import type { DeviceView, ResolvedPrice, Variant } from "@/lib/types"

import { lineOptionsKey, resolvedWithOptions } from "./item-options"
import {
  editedLinePrice,
  REPEATED_LINE_ATTENTION,
  transactionUnitPriceSource,
  type AccessoryCartLine,
  type CartLine,
  type ConversionPreview,
  type DeviceCartLine,
  type ServiceCartLine,
} from "./sale-lines"

type PricedItem = {
  resolved: ResolvedPrice
  unitPrice: string
  overridden: boolean
}

const noSavedPriceMessage = (): string =>
  `No saved price. Enter a ${shopCurrency()} price ${moneyDecimalsRule()}`
const PRICE_OVERRIDE_DENIED_MESSAGE =
  "You do not have permission to change a saved price"
export const PACK_PRICE_DENIED_MESSAGE =
  "You do not have permission to set a pack price"
const linePriceFormatMessage = (): string =>
  `Enter a ${shopCurrency()} price ${moneyDecimalsRule()}`
const serviceFeeFormatMessage = (): string =>
  `Enter a ${shopCurrency()} fee ${moneyDecimalsRule()}`
const QUANTITY_FORMAT_MESSAGE =
  "Enter a positive quantity with up to 4 decimals"
const WHOLE_QUANTITY_MESSAGE = "Whole-unit stock needs an integer quantity"
export const EMPTY_BARCODE_MESSAGE = "Scan or enter a barcode first"
export const EMPTY_IDENTIFIER_MESSAGE = "Scan or type IMEI or serial"

/**
 * Resolves the saved price for the customer and applies an entered price.
 * Throws an `Error` with staff-facing copy when no price is available or the
 * entered price overrides a saved price without permission.
 */
export async function resolveLinePrice({
  kind,
  id,
  enteredPrice,
  customerId,
  canOverridePrice,
}: {
  kind: "variant" | "service"
  id: string
  enteredPrice: string
  customerId: string
  canOverridePrice: boolean
}): Promise<PricedItem> {
  const resolved = await resolvePrice(kind, id, customerId || undefined)
  const entered = enteredPrice.trim()
    ? parseStaffMoney(enteredPrice)
    : resolved.price
  if (!entered) {
    throw new Error(noSavedPriceMessage())
  }
  const overridden = Boolean(resolved.price && entered !== resolved.price)
  if (overridden && !canOverridePrice) {
    throw new Error(PRICE_OVERRIDE_DENIED_MESSAGE)
  }
  return { resolved, unitPrice: entered, overridden }
}

export const ARCHIVED_PRODUCT_ITEM_MESSAGE =
  "This item or its product is archived, so it can't be sold."

/**
 * Whether an item has left Sell. The till's list holds only active items of
 * active products, so archiving a product takes its items out although each
 * item stays active; until the list loads, nothing is left out.
 */
export function itemLeftSell(
  sellVariants: readonly { id: string }[] | undefined,
  variantId: string
): boolean {
  return (
    sellVariants !== undefined &&
    !sellVariants.some((variant) => variant.id === variantId)
  )
}

export const SOLD_OUT_ITEM_MESSAGE = "This item is sold out."

/**
 * Whether the till's list marks an item sold out (owner decision D5): staff
 * set it on the product and clear it when it is back. The server refuses
 * the sale too, so a list that predates the mark only delays the refusal.
 */
export function itemSoldOut(
  sellVariants: readonly { id: string; sold_out?: boolean }[] | undefined,
  variantId: string
): boolean {
  return Boolean(
    sellVariants?.find((variant) => variant.id === variantId)?.sold_out
  )
}

type LookupRejection =
  | "not_found"
  | "ambiguous"
  | "unavailable"
  | "duplicate"
  | "serialized"

type LookupResult<T> =
  | { status: "found"; value: T }
  | { status: "rejected"; reason: LookupRejection; message: string }

/**
 * Exact IMEI then serial lookup for a device that may be sold now. API
 * failures are thrown for the caller to report; business rejections
 * (ambiguous, missing, unavailable, duplicate) are returned.
 */
export async function lookupSellableDevice(
  code: string,
  existingDeviceIds: readonly string[]
): Promise<LookupResult<DeviceView>> {
  const byImei = await fetchDevices({ imei: code })
  const matches = byImei.length ? byImei : await fetchDevices({ serial: code })
  const device = matches[0]
  if (matches.length > 1) {
    return {
      status: "rejected",
      reason: "ambiguous",
      message: "More than one device has this serial number. Use its IMEI.",
    }
  }
  if (!device) {
    return {
      status: "rejected",
      reason: "not_found",
      message: "No device found with that IMEI or serial number",
    }
  }
  if (device.status !== "available") {
    return {
      status: "rejected",
      reason: "unavailable",
      message: `This device is ${deviceStatusPhrase(device.status)}, so it can't be added.`,
    }
  }
  if (existingDeviceIds.includes(device.id)) {
    return {
      status: "rejected",
      reason: "duplicate",
      message: "Device already in cart",
    }
  }
  return { status: "found", value: device }
}

export function cartDeviceIds(lines: readonly CartLine[]): string[] {
  return lines.flatMap((line) =>
    line.kind === "device" ? [line.device_id] : []
  )
}

/** The identifier a picked device fills in: its IMEI, else its serial. */
export function deviceLookupCode(device: DeviceView): string {
  const imei = device.identifiers.find(
    (item) => item.identifier_type === "imei"
  )
  return (imei ?? device.identifiers[0])?.value ?? ""
}

/** Joined identifiers shown on a device line, falling back to the record id. */
function deviceIdentifierLabel(device: DeviceView): string {
  return device.identifiers.map((item) => item.value).join(" / ") || device.id
}

export function deviceCartLine(
  device: DeviceView,
  priced: PricedItem,
  label: string | undefined
): DeviceCartLine {
  return {
    key: device.id,
    kind: "device",
    device_id: device.id,
    variant_id: device.variant_id,
    identifier: deviceIdentifierLabel(device),
    label: label ?? "Device",
    unit_price: priced.unitPrice,
    price_source: priced.resolved,
    price_overridden: priced.overridden,
    price_needs_confirmation: false,
  }
}

/**
 * The catalog item with this exact barcode, for Sell and the document
 * editors; null when no item has it. Other failures are thrown.
 */
export async function variantByBarcode(
  barcode: string
): Promise<Variant | null> {
  try {
    return await fetchVariantByBarcode(barcode)
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return null
    throw error
  }
}

/**
 * Catalog barcode lookup for a quantity-tracked item. `barcode` must already
 * be trimmed and nonempty. Any lookup failure is reported as not found.
 */
export async function lookupVariantByBarcode(
  barcode: string
): Promise<LookupResult<Variant>> {
  const variant = await variantByBarcode(barcode).catch(() => null)
  if (variant) {
    if (variant.tracking_mode !== "quantity") {
      return {
        status: "rejected",
        reason: "serialized",
        message:
          "This barcode is a device. Enter its IMEI or serial number instead.",
      }
    }
    return { status: "found", value: variant }
  }
  return {
    status: "rejected",
    reason: "not_found",
    message:
      "Barcode not found. Check the product's barcode and the scanner settings.",
  }
}

/**
 * Reprices cart lines for a new customer. Transaction-unit (pack) lines keep
 * their authorized price; overridden lines keep their amount; lines following
 * the saved price adopt the new one, and a missing saved price needs review.
 */
export async function repriceLinesForCustomer(
  lines: readonly CartLine[],
  customerId: string
): Promise<CartLine[]> {
  return Promise.all(
    lines.map(async (line): Promise<CartLine> => {
      if (line.kind === "accessory" && line.pack_version_id) {
        return line
      }
      const kind = line.kind === "service" ? "service" : "variant"
      const id = line.kind === "service" ? line.service_id : line.variant_id
      const resolved = resolvedWithOptions(
        await resolvePrice(kind, id, customerId || undefined),
        line.kind === "accessory" ? line.options : undefined
      )
      if (line.price_overridden) {
        return {
          ...line,
          price_source: resolved,
          price_overridden: Boolean(
            resolved.price && line.unit_price !== resolved.price
          ),
          price_needs_confirmation: line.price_needs_confirmation,
        }
      }
      const retainedPrice = resolved.price ?? line.unit_price
      return {
        ...line,
        unit_price: retainedPrice,
        price_source: resolved,
        price_overridden: false,
        price_needs_confirmation:
          resolved.price === null
            ? true
            : moneyEqual(retainedPrice, line.unit_price)
              ? line.price_needs_confirmation
              : false,
      }
    })
  )
}

type DraftValidation<T> =
  | { ok: true; value: T }
  | { ok: false; field: "quantity" | "price"; message: string }

/** Synchronous checks before an accessory draft is priced and added. */
export function validateAccessoryDraft({
  variantId,
  quantity,
  enteredPrice,
}: {
  variantId: string
  quantity: string
  enteredPrice: string
}): DraftValidation<{ quantity: string; unitPrice: string }> {
  const trimmed = quantity.trim()
  if (
    !variantId ||
    !/^\d+(?:\.\d{1,4})?$/.test(trimmed) ||
    Number(trimmed) <= 0
  ) {
    return { ok: false, field: "quantity", message: QUANTITY_FORMAT_MESSAGE }
  }
  const unitPrice = parseStaffMoney(enteredPrice)
  if (!unitPrice) {
    return { ok: false, field: "price", message: linePriceFormatMessage() }
  }
  return { ok: true, value: { quantity: trimmed, unitPrice } }
}

/** Synchronous checks before a service draft is priced and added. */
export function validateServiceDraft(
  enteredPrice: string
): DraftValidation<{ unitPrice: string }> {
  const unitPrice = parseStaffMoney(enteredPrice)
  if (!unitPrice) {
    return { ok: false, field: "price", message: serviceFeeFormatMessage() }
  }
  return { ok: true, value: { unitPrice } }
}

/**
 * Validates pack conversion (when a pack is chosen) and pricing, returning a
 * new accessory line. API failures are thrown as `ApiRequestError`; pricing
 * policy failures as `Error`.
 */
export async function prepareAccessoryLine({
  variantId,
  packVersionId,
  quantity,
  enteredPrice,
  customerId,
  canOverridePrice,
  variant,
  title,
  stockPrecisionClass,
  packSymbol,
  key = crypto.randomUUID(),
}: {
  variantId: string
  packVersionId: string | undefined
  quantity: string
  enteredPrice: string
  customerId: string
  canOverridePrice: boolean
  variant:
    | { sku: string; name: string; base_unit_symbol?: string | null }
    | undefined
  /** Product and edition title; falls back to the item name. */
  title?: string
  stockPrecisionClass: "whole" | "measured" | null
  packSymbol: string | undefined
  key?: string
}): Promise<{ line: AccessoryCartLine; conversion: ConversionPreview | null }> {
  const conversion = packVersionId
    ? await validateCatalogConversion({
        pack_version_id: packVersionId,
        quantity,
      })
    : null
  const priced: PricedItem = packVersionId
    ? {
        resolved: transactionUnitPriceSource,
        unitPrice: parseStaffMoney(enteredPrice)!,
        overridden: false,
      }
    : await resolveLinePrice({
        kind: "variant",
        id: variantId,
        enteredPrice,
        customerId,
        canOverridePrice,
      })
  return {
    conversion,
    line: {
      ...accessoryLineAtPrice({
        variantId,
        quantity,
        priced,
        variant,
        title,
        stockPrecisionClass,
        key,
      }),
      ...(packVersionId
        ? {
            pack_version_id: packVersionId,
            transaction_unit_symbol: packSymbol ?? "pack",
            conversion: conversion ?? undefined,
          }
        : {}),
    },
  }
}

/** A new accessory line in the item's base unit at an already priced amount. */
export function accessoryLineAtPrice({
  variantId,
  quantity,
  priced,
  variant,
  title,
  stockPrecisionClass,
  key = crypto.randomUUID(),
}: {
  variantId: string
  quantity: string
  priced: PricedItem
  variant:
    | { sku: string; name: string; base_unit_symbol?: string | null }
    | undefined
  title?: string
  stockPrecisionClass: "whole" | "measured" | null
  key?: string
}): AccessoryCartLine {
  return {
    key,
    kind: "accessory",
    variant_id: variantId,
    label: title ?? variant?.name ?? variantId,
    ...(variant ? { item_code: variant.sku } : {}),
    quantity,
    base_unit_symbol: variant?.base_unit_symbol ?? null,
    stock_precision_class: stockPrecisionClass,
    unit_price: priced.unitPrice,
    price_source: priced.resolved,
    price_overridden: priced.overridden,
    price_needs_confirmation: false,
  }
}

/** Prices a service for the customer and returns a new service line. */
export async function prepareServiceLine({
  serviceId,
  enteredPrice,
  customerId,
  canOverridePrice,
  serviceName,
  key = crypto.randomUUID(),
}: {
  serviceId: string
  enteredPrice: string
  customerId: string
  canOverridePrice: boolean
  serviceName: string | undefined
  key?: string
}): Promise<ServiceCartLine> {
  const priced = await resolveLinePrice({
    kind: "service",
    id: serviceId,
    enteredPrice,
    customerId,
    canOverridePrice,
  })
  return serviceLineAtPrice({ serviceId, priced, serviceName, key })
}

/** A new service line at an already priced amount. */
export function serviceLineAtPrice({
  serviceId,
  priced,
  serviceName,
  key = crypto.randomUUID(),
}: {
  serviceId: string
  priced: PricedItem
  serviceName: string | undefined
  key?: string
}): ServiceCartLine {
  return {
    key,
    kind: "service",
    service_id: serviceId,
    label: serviceName ?? serviceId,
    unit_price: priced.unitPrice,
    price_source: priced.resolved,
    price_overridden: priced.overridden,
    price_needs_confirmation: false,
  }
}

/** Field updates applied to the edited line, or a staff-facing error. */
type LineEditResult<T extends CartLine> =
  | { ok: true; patch: Partial<T> }
  | { ok: false; message: string }

/** Synchronous quantity and price checks for an edited accessory line. */
function validateAccessoryEdit(
  line: AccessoryCartLine,
  quantity: string,
  unitPrice: string
): DraftValidation<{ quantity: string; unitPrice: string }> {
  if (!isQuantityString(quantity) || !quantityPositive(quantity)) {
    return { ok: false, field: "quantity", message: QUANTITY_FORMAT_MESSAGE }
  }
  if (
    !line.pack_version_id &&
    line.stock_precision_class === "whole" &&
    !isWholeQuantity(quantity)
  ) {
    return { ok: false, field: "quantity", message: WHOLE_QUANTITY_MESSAGE }
  }
  const canonicalPrice = parseStaffMoney(unitPrice)
  if (!canonicalPrice) {
    return { ok: false, field: "price", message: linePriceFormatMessage() }
  }
  return { ok: true, value: { quantity, unitPrice: canonicalPrice } }
}

/** Synchronous price check for an edited device or service line. */
function validateLinePriceEdit(
  unitPrice: string
): DraftValidation<{ unitPrice: string }> {
  const canonicalPrice = parseStaffMoney(unitPrice)
  if (!canonicalPrice) {
    return { ok: false, field: "price", message: linePriceFormatMessage() }
  }
  return { ok: true, value: { unitPrice: canonicalPrice } }
}

/**
 * Rechecks an edited accessory line: pack lines revalidate their conversion
 * and require pack-price permission; other lines re-resolve the saved price.
 */
export async function editAccessoryLine({
  line,
  quantity,
  unitPrice,
  customerId,
  canOverridePrice,
}: {
  line: AccessoryCartLine
  quantity: string
  unitPrice: string
  customerId: string
  canOverridePrice: boolean
}): Promise<LineEditResult<AccessoryCartLine>> {
  const checked = validateAccessoryEdit(line, quantity, unitPrice)
  if (!checked.ok) return { ok: false, message: checked.message }
  const canonicalPrice = checked.value.unitPrice
  if (line.pack_version_id) {
    if (canonicalPrice !== line.unit_price && !canOverridePrice) {
      return { ok: false, message: PACK_PRICE_DENIED_MESSAGE }
    }
    try {
      const conversion = await validateCatalogConversion({
        pack_version_id: line.pack_version_id,
        quantity,
      })
      return {
        ok: true,
        patch: {
          quantity,
          unit_price: canonicalPrice,
          conversion,
          // Correcting the quantity resolves only the held conversion
          // problem; a repeated line still has to be removed.
          ...(line.held_conversion_attention
            ? {
                attention: line.repeated_attention
                  ? REPEATED_LINE_ATTENTION
                  : null,
                held_conversion_attention: false,
              }
            : {}),
          price_source: transactionUnitPriceSource,
          price_overridden: false,
          price_needs_confirmation:
            canonicalPrice !== line.unit_price
              ? true
              : line.price_needs_confirmation,
        },
      }
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof ApiRequestError
            ? error.message
            : "Could not check the unit size. Remove the line and add it again.",
      }
    }
  }
  try {
    const resolved = await resolvePrice(
      "variant",
      line.variant_id,
      customerId || undefined
    )
    const saved = resolvedWithOptions(resolved, line.options)
    const priced = editedLinePrice(line, canonicalPrice, saved)
    if (priced.price_overridden && !canOverridePrice) {
      return { ok: false, message: PRICE_OVERRIDE_DENIED_MESSAGE }
    }
    return {
      ok: true,
      patch: { quantity, price_source: saved, ...priced },
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Could not apply price",
    }
  }
}

/** Re-resolves the saved price for an edited device or service line. */
export async function editPricedLine<
  T extends DeviceCartLine | ServiceCartLine,
>({
  line,
  unitPrice,
  customerId,
  canOverridePrice,
}: {
  line: T
  unitPrice: string
  customerId: string
  canOverridePrice: boolean
}): Promise<LineEditResult<T>> {
  const checked = validateLinePriceEdit(unitPrice)
  if (!checked.ok) return { ok: false, message: checked.message }
  try {
    const resolved =
      line.kind === "service"
        ? await resolvePrice(
            "service",
            line.service_id,
            customerId || undefined
          )
        : await resolvePrice(
            "variant",
            line.variant_id,
            customerId || undefined
          )
    const priced = editedLinePrice(line, checked.value.unitPrice, resolved)
    if (priced.price_overridden && !canOverridePrice) {
      return { ok: false, message: PRICE_OVERRIDE_DENIED_MESSAGE }
    }
    return {
      ok: true,
      patch: { price_source: resolved, ...priced } as Partial<T>,
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Could not apply price",
    }
  }
}

/** Plain message when a service is already in the cart. */
export function repeatedServiceMessage(title: string): string {
  return `${title} is already in the cart. A service can be sold once per sale.`
}

/** Shown when the cart line an accessory was joining changed during the add. */
export const CART_CHANGED_DURING_ADD_MESSAGE =
  "The cart changed while this item was being added, so it was not added. Check the cart and add it again."

/** What a repeated accessory does in the cart. */
type AccessoryRepeat =
  | { kind: "new" }
  | { kind: "refused"; message: string }
  | { kind: "merge"; line: AccessoryCartLine; quantity: string }

/**
 * A sale carries each accessory once, so the same accessory in the same unit,
 * with no discount and the same price joins the existing line as extra
 * quantity. Any other repeat is refused with a plain message rather than
 * silently changing the line that is already in the cart.
 */
export function planAccessoryRepeat({
  lines,
  variantId,
  packVersionId,
  quantity,
  unitPrice,
  title,
  optionsKey = "",
}: {
  lines: readonly CartLine[]
  variantId: string
  packVersionId: string | undefined
  quantity: string
  /** The unit price with any options already added. */
  unitPrice: string
  title: string
  /** The chosen options' key; a different set is a separate line. */
  optionsKey?: string
}): AccessoryRepeat {
  const existing = lines.find(
    (line): line is AccessoryCartLine =>
      line.kind === "accessory" &&
      line.variant_id === variantId &&
      lineOptionsKey(line) === optionsKey
  )
  if (!existing) return { kind: "new" }
  const adjust = `${title} is already in the cart. Change its quantity or price in the cart.`
  if (
    (existing.pack_version_id ?? "") !== (packVersionId ?? "") ||
    existing.discount_amount ||
    existing.discount_percent ||
    existing.price_needs_confirmation ||
    existing.attention ||
    !isQuantityString(existing.quantity.trim()) ||
    !moneyEqual(existing.unit_price, unitPrice)
  )
    return { kind: "refused", message: adjust }
  const added = addQuantity(existing.quantity.trim(), quantity)
  return {
    kind: "merge",
    line: existing,
    quantity: added.includes(".") ? added.replace(/\.?0+$/, "") : added,
  }
}
