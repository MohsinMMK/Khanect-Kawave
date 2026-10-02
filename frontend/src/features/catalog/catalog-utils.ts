import { toast } from "sonner"
import { errorMessage } from "@/components/form-utils"
import type { updateVariant } from "@/lib/api"
import type { Variant } from "@/lib/types"

export function variantWrite(
  variant: Variant
): Parameters<typeof updateVariant>[1] {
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

export async function copyCatalogText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success("Copied to clipboard")
  } catch (cause) {
    toast.error(`Could not copy: ${errorMessage(cause)}`)
  }
}
