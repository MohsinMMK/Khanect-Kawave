import {
  multiplyMoneyByQuantity,
  parseStaffMoney,
  quantityPositive,
} from "@/lib/money"
import type { PurchaseOrderLineWrite, Variant } from "@/lib/types"

/** One editable purchase-order line, keyed for React and its field ids. */
export type DraftLine = PurchaseOrderLineWrite & { local_id: string }

export function blankLine(): DraftLine {
  return {
    local_id: crypto.randomUUID(),
    variant_id: "",
    quantity: "1",
    unit_cost: "",
  }
}

/** The order form's editable values. */
export type OrderDraft = {
  supplierId: string
  supplierReference: string
  memo: string
  lines: DraftLine[]
}

/** Compares two drafts by what saving would send, ignoring row keys. */
export function orderDraftSignature(draft: OrderDraft) {
  return JSON.stringify([
    draft.supplierId,
    draft.supplierReference.trim(),
    draft.memo.trim(),
    draft.lines.map((line) => [
      line.variant_id,
      line.quantity.trim(),
      line.unit_cost.trim(),
      line.pack_version_id ?? "",
    ]),
  ])
}

export function lineAmount(line: DraftLine) {
  const money = parseStaffMoney(line.unit_cost)
  if (!money || !quantityPositive(line.quantity)) return null
  try {
    return multiplyMoneyByQuantity(money, line.quantity)
  } catch {
    return null
  }
}

/**
 * What is wrong with one order line, in the same terms the save check uses:
 * a chosen item, a quantity above zero (whole for devices), a cost above
 * zero, and each item once.
 */
export function orderLineProblem(
  line: DraftLine,
  variant: Variant | undefined,
  repeated: boolean
): string | undefined {
  if (!variant) return "Choose an item."
  if (!quantityPositive(line.quantity)) return "Enter a quantity above zero."
  if (
    variant.tracking_mode === "serialized" &&
    !/^\d+(?:\.0{1,4})?$/.test(line.quantity.trim())
  )
    return "Order whole devices."
  const money = parseStaffMoney(line.unit_cost)
  if (!money || Number(money) <= 0) return "Enter a cost above zero."
  if (repeated) return "This item is already on the order."
  return undefined
}

/** Labels to offer after a receipt: one per device, or per unit entered. */
export type ReceivedCount = { variantId: string; count: number }
