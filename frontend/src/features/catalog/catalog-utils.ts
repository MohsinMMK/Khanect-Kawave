import { toast } from "sonner"
import { errorMessage } from "@/components/form-utils"
import type { Variant } from "@/lib/types"

/** The item fields an edit can change. */
export type VariantWrite = Pick<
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
