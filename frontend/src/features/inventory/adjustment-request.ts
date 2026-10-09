import { addQuantity, isQuantityString } from "@/lib/money"

export type AdjustmentShortageLot = {
  lot_id: string
  quantity: string
}

export type AdjustmentDraftLine = {
  variant_id: string
  device_id: string
  quantity_change: string
  unit_cost: string
  supplier_lot_code: string
  expiry_date: string
  supplier_id: string
  shortage_lots: AdjustmentShortageLot[]
}

export type AdjustmentRequestInput = {
  periodId: string
  locationId: string
  reason: string
  note: string
  lines: AdjustmentDraftLine[]
  variants: { id: string; tracking_mode: string }[]
}

/**
 * Builds the adjustment POST body (without the idempotency key). The shape
 * is the posting contract: keep it byte-identical for the same inputs
 * (see adjustment-request.test.ts).
 */
export function buildAdjustmentPayload(input: AdjustmentRequestInput) {
  if (!input.periodId) throw new Error("Choose an open period before posting.")
  if (input.reason === "other" && !input.note.trim())
    throw new Error("Add a note for Other.")
  const parsed: {
    variant_id: string
    device_id?: string
    quantity_change: string
    unit_cost?: string
    supplier_lot_code?: string
    expiry_date?: string
    supplier_id?: string
    shortage_lots?: { lot_id?: string | null; quantity: string }[]
  }[] = []
  input.lines.forEach((line, index) => {
    const rowNumber = index + 1
    const touched =
      line.variant_id.trim() !== "" ||
      line.device_id.trim() !== "" ||
      line.quantity_change.trim() !== "" ||
      line.unit_cost.trim() !== "" ||
      line.supplier_lot_code.trim() !== "" ||
      line.expiry_date.trim() !== "" ||
      line.supplier_id.trim() !== "" ||
      line.shortage_lots.some(
        (row) => row.lot_id.trim() !== "" || row.quantity.trim() !== ""
      )
    if (!touched) return
    if (!line.variant_id.trim() || !line.quantity_change.trim()) {
      throw new Error(
        `Row ${rowNumber} is incomplete: enter both variant and quantity change.`
      )
    }
    if (
      !isQuantityString(line.quantity_change) ||
      /^-?0(?:\.0+)?$/.test(line.quantity_change.trim())
    )
      throw new Error(
        `Row ${rowNumber}: enter a nonzero quantity with up to four decimals.`
      )
    const variant = input.variants?.find((item) => item.id === line.variant_id)
    if (
      variant?.tracking_mode === "serialized" &&
      (addQuantity(line.quantity_change, "1") !== "0.0000" ||
        !line.device_id.trim())
    )
      throw new Error(
        `Row ${rowNumber}: use a known device and quantity -1. Serialized surplus requires identifier-validated intake.`
      )
    const shortageRows = line.shortage_lots.filter(
      (row) => row.lot_id.trim() !== "" || row.quantity.trim() !== ""
    )
    for (const row of shortageRows) {
      if (!isQuantityString(row.quantity) || Number(row.quantity) <= 0) {
        throw new Error(
          `Row ${rowNumber} has a lot allocation without a quantity.`
        )
      }
    }
    if (shortageRows.length > 0) {
      const shortage = -Number(line.quantity_change.trim())
      if (!(shortage > 0)) {
        throw new Error(
          `Row ${rowNumber} allocates shortage lots on a non-shortage line.`
        )
      }
      const allocated = shortageRows.reduce(
        (sum, row) => addQuantity(sum, row.quantity.trim()),
        "0"
      )
      if (addQuantity(allocated, line.quantity_change.trim()) !== "0.0000") {
        throw new Error(
          `Row ${rowNumber} lot allocations (${shortageRows.map((row) => row.quantity.trim()).join(" + ") || "0"}) must sum to the shortage quantity (${String(shortage)}).`
        )
      }
    }
    parsed.push({
      variant_id: line.variant_id.trim(),
      device_id: line.device_id.trim() || undefined,
      quantity_change: line.quantity_change.trim(),
      unit_cost: line.unit_cost.trim() || undefined,
      supplier_lot_code: line.supplier_lot_code.trim() || undefined,
      expiry_date: line.expiry_date.trim() || undefined,
      supplier_id: line.supplier_id.trim() || undefined,
      shortage_lots:
        shortageRows.length > 0
          ? shortageRows.map((row) => ({
              lot_id: row.lot_id.trim() || null,
              quantity: row.quantity.trim(),
            }))
          : undefined,
    })
  })
  if (parsed.length === 0) {
    throw new Error("Enter at least one variant and quantity change.")
  }
  return {
    period_id: input.periodId,
    location_id: input.locationId || undefined,
    reason_code: input.reason,
    note: input.note.trim() || undefined,
    lines: parsed,
  }
}
