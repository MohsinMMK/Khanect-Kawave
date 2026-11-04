import { toast } from "@/lib/toast"
import { errorMessage } from "@/components/form-utils"
import type { RecordPhoto } from "@/components/record-photo-hero"
import { variantImageUrl } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { moneyDecimalsRule } from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import type { Variant, VariantImage } from "@/lib/types"

/**
 * How a price may be typed in this shop's currency, for messages: "a QAR
 * amount with up to 2 decimals", "a JPY amount with no decimals".
 */
export function shopPriceRule(): string {
  return `a ${shopCurrency()} amount ${moneyDecimalsRule()}`
}

/**
 * An item save's failure in staff words: the server refuses to archive an
 * item that still has stock on hand or in transit (`is_active: has_stock`).
 */
export function itemSaveError(error: unknown): unknown {
  return error instanceof ApiRequestError &&
    error.fieldErrors.is_active === "has_stock"
    ? new Error(
        "This item still has stock. Sell it, move it or correct its stock to zero before you archive it."
      )
    : error
}

/** The item fields an edit can change. */
type VariantWrite = Pick<
  Variant,
  | "sku"
  | "barcode"
  | "name"
  | "tracking_mode"
  | "condition_default"
  | "required_identifier_kind"
  | "base_unit_id"
  | "trim_id"
  | "is_active"
>

export function variantWrite(variant: Variant): VariantWrite {
  return {
    sku: variant.sku,
    barcode: variant.barcode,
    name: variant.name,
    tracking_mode: variant.tracking_mode,
    condition_default: variant.condition_default,
    required_identifier_kind: variant.required_identifier_kind,
    base_unit_id: variant.base_unit_id,
    trim_id: variant.trim_id,
    is_active: variant.is_active,
  }
}

/** Only the fields that differ from the saved item, for a partial save. */
export function changedVariantFields(
  variant: Variant,
  next: VariantWrite
): Partial<VariantWrite> {
  const saved = variantWrite(variant)
  return Object.fromEntries(
    Object.entries(next).filter(
      ([field, value]) => saved[field as keyof VariantWrite] !== value
    )
  )
}

export async function copyCatalogText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success("Copied to clipboard")
  } catch (cause) {
    toast.error(`Could not copy: ${errorMessage(cause)}`)
  }
}

/**
 * An item's photos as staff see them: active ones only, the primary first,
 * then in their saved order.
 */
export function shownVariantPhotos(
  variantId: string,
  images: readonly VariantImage[] | undefined
): RecordPhoto[] {
  return (images ?? [])
    .filter((image) => image.is_active)
    .sort(
      (a, b) =>
        Number(b.is_primary) - Number(a.is_primary) || a.position - b.position
    )
    .map((image) => ({
      id: image.id,
      url: variantImageUrl(variantId, image.id),
    }))
}
