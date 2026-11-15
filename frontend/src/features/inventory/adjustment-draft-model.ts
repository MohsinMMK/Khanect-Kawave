import type { ShortageLotRow } from "./shortage-lot-editor"

/** One line of a new stock correction, as typed. */
export type AdjustmentDraftLine = {
  /** Local row key only; never sent. */
  id: string
  variant_id: string
  device_id: string
  quantity_change: string
  unit_cost: string
  supplier_lot_code: string
  expiry_date: string
  supplier_id: string
  shortage_lots: ShortageLotRow[]
}

let lineSequence = 0
export const emptyAdjustmentLine = (): AdjustmentDraftLine => {
  lineSequence += 1
  return {
    id: `line-${lineSequence}`,
    variant_id: "",
    device_id: "",
    quantity_change: "",
    unit_cost: "",
    supplier_lot_code: "",
    expiry_date: "",
    supplier_id: "",
    shortage_lots: [],
  }
}

/** Which way a typed quantity moves stock, once it says so. */
function quantityDirection(quantity: string): "added" | "removed" | null {
  const text = quantity.trim()
  if (text.startsWith("-")) return "removed"
  const value = Number(text)
  return text && Number.isFinite(value) && value > 0 ? "added" : null
}

/**
 * A quantity edit keeps the line's cost and batch details. Only details
 * that no longer apply, and that the line would hide, are dropped: the new
 * batch (supplier lot, expiry, supplier) once the line removes stock, the
 * shortage batches once it adds stock. While the quantity is blank or half
 * typed nothing is dropped. The cost stays: its cell shows either way, and
 * saving checks the shortage batches still cover the new quantity.
 */
export const withQuantity = (
  line: AdjustmentDraftLine,
  quantity_change: string
): AdjustmentDraftLine => {
  const direction = quantityDirection(quantity_change)
  if (direction === "removed")
    return {
      ...line,
      quantity_change,
      supplier_lot_code: "",
      supplier_id: "",
      expiry_date: "",
    }
  if (direction === "added")
    return { ...line, quantity_change, shortage_lots: [] }
  return { ...line, quantity_change }
}
