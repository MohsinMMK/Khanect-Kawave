import { fetchDevices, lookupCatalogCode } from "@/lib/api"
import type { CatalogCodeLookup, DeviceView, Variant } from "@/lib/types"

import { sameText } from "./add-item-model"

/**
 * Scan to fill for Add item. A scanned or typed code is read against the
 * shop's own records first. On a miss, a retail barcode or a phone's model
 * code (the first 8 IMEI digits; the full IMEI never leaves the shop) is
 * looked up by the server in outside product sources. Nothing is saved by a
 * scan.
 */

/** A 15-digit IMEI whose last digit is its Luhn check digit. */
export function isValidImei(code: string): boolean {
  if (!/^\d{15}$/.test(code)) return false
  let sum = 0
  for (let index = 0; index < code.length; index += 1) {
    // Counting from the check digit on the right, every second digit doubles.
    let digit = Number(code[code.length - 1 - index])
    if (index % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

/**
 * The catalog item a code belongs to: its barcode exactly (leading zeros
 * kept), then its item code or barcode ignoring case.
 */
export function findCatalogItem(
  code: string,
  variants: readonly Variant[]
): Variant | undefined {
  const value = code.trim()
  if (!value) return undefined
  return (
    variants.find((variant) => variant.barcode === value) ??
    variants.find(
      (variant) =>
        sameText(variant.sku, value) ||
        (Boolean(variant.barcode) && sameText(variant.barcode ?? "", value))
    )
  )
}

/**
 * A stored price as the price field takes it: "3499.00" → "3499",
 * "12.5000" → "12.50". A price the field cannot hold comes back empty.
 */
export function priceForField(value: string | null | undefined): string {
  const match = /^(\d+)(?:\.(\d*))?$/.exec((value ?? "").trim())
  if (!match) return ""
  const fraction = (match[2] ?? "").replace(/0+$/, "")
  if (fraction.length > 2) return ""
  return fraction ? `${match[1]}.${fraction.padEnd(2, "0")}` : match[1]
}

/**
 * A code shaped like an IMEI (14 to 16 digits, check digit or not). It is
 * looked up as a device and never set as a box barcode; only a valid
 * 15-digit IMEI is also matched by model.
 */
export function isImeiLike(code: string): boolean {
  return /^\d{14,16}$/.test(code)
}

/**
 * A retail barcode (GTIN-8, UPC-A, EAN-13 or GTIN-14) with a valid check
 * digit, which outside sources may know. A shop's own codes are never sent.
 */
export function isRetailBarcode(code: string): boolean {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code)) return false
  let sum = 0
  // From the right, after the check digit: weights 3, 1, 3, 1…
  for (let index = 1; index < code.length; index += 1) {
    const digit = Number(code[code.length - 1 - index])
    sum += index % 2 === 1 ? digit * 3 : digit
  }
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1])
}

/** The first 8 digits of an IMEI name the phone model (its TAC). */
function imeiModelCode(imei: string): string {
  return imei.slice(0, 8)
}

/** An outside source's details for a scanned code. */
export type OutsideMatch = {
  sourceName: string
  product: NonNullable<CatalogCodeLookup["product"]>
}

/** The outside source's answer in a look-up, when it has one. */
export function outsideMatch(lookup: CatalogCodeLookup): OutsideMatch | null {
  return lookup.product
    ? {
        sourceName: lookup.source_name ?? "an outside source",
        product: lookup.product,
      }
    : null
}

/**
 * How a source names the product for a note: its title, with the brand
 * added in front when the title leaves it out.
 */
export function listedName({
  brand,
  name,
  title,
}: OutsideMatch["product"]): string {
  const label = (title ?? name ?? "").trim()
  if (!brand) return label
  if (!label) return brand
  return label.toLowerCase().includes(brand.toLowerCase())
    ? label
    : `${brand} ${label}`
}

/** A source name such as "the TAC database" at the start of a sentence. */
export function sourceAtStart(sourceName: string): string {
  return sourceName.charAt(0).toUpperCase() + sourceName.slice(1)
}

export type ImeiMatch =
  /** This exact IMEI is already a device in the shop. */
  | { kind: "same-device"; device: DeviceView }
  /**
   * Other phones of the same model in the shop. `variantIds` lists the items
   * they were added under, the most recent first, so a model kept in several
   * items can be told apart from one with a single item.
   */
  | { kind: "same-model"; variantIds: string[] }
  /** No phone of this model is in the shop; an outside source knows it. */
  | ({ kind: "outside" } & OutsideMatch)

/**
 * Looks an IMEI up: the exact IMEI among the shop's devices first, then
 * (with `sameModel`) its model code, which the server matches against the
 * shop's phones and then outside sources.
 */
export async function findImeiMatch(
  imei: string,
  { sameModel }: { sameModel: boolean },
  signal?: AbortSignal
): Promise<ImeiMatch | null> {
  const [same] = await fetchDevices({ imei }, signal)
  if (same) return { kind: "same-device", device: same }
  if (!sameModel) return null
  const lookup = await lookupCatalogCode({ tac: imeiModelCode(imei) }, signal)
  if (lookup.source === "shop" && lookup.variant_ids.length > 0)
    return { kind: "same-model", variantIds: lookup.variant_ids }
  const outside = outsideMatch(lookup)
  return outside ? { kind: "outside", ...outside } : null
}
