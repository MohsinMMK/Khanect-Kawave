import { fetchDevicePage, fetchDevices } from "@/lib/api"
import type { DeviceView, Variant } from "@/lib/types"

import { sameText } from "./add-item-model"

/**
 * Scan to fill for Add item. A scanned or typed code is read against the
 * shop's own records only, with the existing endpoints; nothing leaves the
 * shop's data and nothing is saved by a scan.
 */

/** How many devices one look for a same-model IMEI reads, at most. */
export const SAME_MODEL_PAGE_SIZE = 100
export const SAME_MODEL_PAGES = 5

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

/** The first 8 digits of an IMEI name the phone model (its TAC). */
export function imeiModelCode(imei: string): string {
  return imei.slice(0, 8)
}

/** What a look-up found, and whether it read every device. */
export type ImeiLookup = {
  match: ImeiMatch | null
  /** False when the same-model search stopped at its page limit. */
  complete: boolean
}

export type ImeiMatch =
  /** This exact IMEI is already a device in the shop. */
  | { kind: "same-device"; device: DeviceView }
  /**
   * Another device of the same model. `variantIds` lists every item those
   * devices were found under, so a model kept in several items can be told
   * apart from one with a single item.
   */
  | { kind: "same-model"; device: DeviceView; variantIds: string[] }

function hasModelCode(device: DeviceView, modelCode: string): boolean {
  return device.identifiers.some(
    (identifier) =>
      identifier.identifier_type === "imei" &&
      identifier.value.startsWith(modelCode)
  )
}

/**
 * Looks an IMEI up in the shop's own devices: the exact IMEI first, then
 * (with `sameModel`) a device whose IMEI starts with the same 8 digits. The
 * device list has no search by the first digits, so this reads at most
 * `SAME_MODEL_PAGES` pages of it and says when it stopped early.
 */
export async function findImeiMatch(
  imei: string,
  { sameModel }: { sameModel: boolean },
  signal?: AbortSignal
): Promise<ImeiLookup> {
  const [same] = await fetchDevices({ imei }, signal)
  if (same)
    return { match: { kind: "same-device", device: same }, complete: true }
  if (!sameModel) return { match: null, complete: true }
  const modelCode = imeiModelCode(imei)
  let cursor: string | null = null
  for (let page = 0; page < SAME_MODEL_PAGES; page += 1) {
    if (signal?.aborted) return { match: null, complete: false }
    const result = await fetchDevicePage({
      cursor,
      limit: SAME_MODEL_PAGE_SIZE,
    })
    const matches = result.items.filter((device) =>
      hasModelCode(device, modelCode)
    )
    const [first] = matches
    if (first) {
      return {
        match: {
          kind: "same-model",
          device: first,
          variantIds: [...new Set(matches.map((device) => device.variant_id))],
        },
        complete: true,
      }
    }
    if (!result.next_cursor) return { match: null, complete: true }
    cursor = result.next_cursor
  }
  return { match: null, complete: false }
}
