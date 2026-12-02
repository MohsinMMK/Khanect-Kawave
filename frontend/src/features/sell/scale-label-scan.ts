import { fetchVariantByBarcode, resolvePrice } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import {
  addMoney,
  multiplyMoneyByQuantity,
  quantityForAmount,
} from "@/lib/money"
import {
  parseScaleLabel,
  readScaleLabelConfig,
  scaleLabelItemCodes,
} from "@/lib/scale-label"
import { shopMoneyScale } from "@/lib/shop-location"
import type { Variant } from "@/lib/types"

/** The most decimals a sale quantity takes. */
const QUANTITY_DECIMALS = 4

export type ScaleLabelScan =
  | {
      status: "found"
      variant: Variant
      quantity: string
      /** The price a price label carries; null for a weight label. */
      price: string | null
    }
  | { status: "rejected"; message: string }

const CHECK_FAILED_MESSAGE =
  "Couldn't check the scale label. Check the connection and scan again."

/** The item whose barcode is this code, null when none is, or the error. */
async function itemWithBarcode(code: string): Promise<Variant | null> {
  try {
    return await fetchVariantByBarcode(code)
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return null
    throw error
  }
}

/**
 * Reads a barcode that matched no item as a scale label, when this device
 * reads them. Null means it isn't a scale label, so the caller keeps its own
 * not-found message. The quantity is in the item's own unit.
 */
export async function readScaleLabelScan({
  barcode,
  customerId,
  precisionOf,
}: {
  barcode: string
  customerId: string
  precisionOf: (variantId: string) => Promise<"whole" | "measured" | null>
}): Promise<ScaleLabelScan | null> {
  const label = parseScaleLabel(
    barcode,
    readScaleLabelConfig(),
    shopMoneyScale()
  )
  if (!label) return null

  try {
    let variant: Variant | null = null
    for (const code of scaleLabelItemCodes(label.itemCode)) {
      variant = await itemWithBarcode(code)
      if (variant) break
    }
    if (!variant) {
      return {
        status: "rejected",
        message: `Scale label item code ${label.itemCode} isn't any item's barcode. Save it as the item's barcode in Catalog.`,
      }
    }
    if (variant.tracking_mode !== "quantity") {
      return {
        status: "rejected",
        message: `Scale label item code ${label.itemCode} is a device's barcode. Save it on the weighed item instead.`,
      }
    }

    const precision = await precisionOf(variant.id)
    if (precision === null) {
      return {
        status: "rejected",
        message: `${variant.name} has no unit yet. Set its unit in Catalog, then scan again.`,
      }
    }
    const measured = precision === "measured"
    if (label.kind === "weight") {
      if (!measured) {
        return {
          status: "rejected",
          message: `${variant.name} is sold in whole units, so a weight label can't be used. Give it a measured unit, such as kg, in Catalog.`,
        }
      }
      return { status: "found", variant, quantity: label.amount, price: null }
    }

    const unitPrice = (
      await resolvePrice("variant", variant.id, customerId || undefined)
    ).price
    if (!unitPrice) {
      return {
        status: "rejected",
        message: `${variant.name} has no saved price, so its price label can't be read. Add a selling price in Catalog.`,
      }
    }
    const quantity = quantityForAmount(
      label.amount,
      unitPrice,
      measured ? QUANTITY_DECIMALS : 0
    )
    // The line must charge what the label says, never a rounded amount.
    if (
      !quantity ||
      multiplyMoneyByQuantity(unitPrice, quantity) !==
        multiplyMoneyByQuantity(label.amount, "1")
    ) {
      return {
        status: "rejected",
        message: measured
          ? `The label price ${label.amount} doesn't match an exact weight of ${variant.name} at ${unitPrice}. Enter the quantity by hand.`
          : `The label price ${label.amount} isn't a whole number of ${variant.name} at ${unitPrice} each.`,
      }
    }
    return { status: "found", variant, quantity, price: label.amount }
  } catch {
    return { status: "rejected", message: CHECK_FAILED_MESSAGE }
  }
}

/**
 * The quantity a line comes to once a price label joins it: worked out from
 * the line's amount plus the label's price, not by adding two rounded
 * quantities, so the line still charges exactly what the labels say. Null
 * when no quantity does.
 */
export function quantityWithPriceLabel({
  quantity,
  unitPrice,
  labelPrice,
}: {
  quantity: string
  unitPrice: string
  labelPrice: string
}): string | null {
  try {
    const total = addMoney(
      multiplyMoneyByQuantity(unitPrice, quantity),
      multiplyMoneyByQuantity(labelPrice, "1")
    )
    const merged = quantityForAmount(total, unitPrice, QUANTITY_DECIMALS)
    if (!merged) return null
    return multiplyMoneyByQuantity(unitPrice, merged) === total ? merged : null
  } catch {
    return null
  }
}
