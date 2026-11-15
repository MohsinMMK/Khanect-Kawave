import type { DatabaseRowDetail } from "@/components/database/database-model"
import type { DocumentListRow, PurchaseOrderSummary } from "@/lib/types"

import {
  PurchaseBillLinesDetail,
  PurchaseOrderLinesDetail,
} from "./purchase-row-details"

/**
 * A purchase or purchase return row unfolds to its item lines. The count is
 * `item_count`, which leaves out account lines exactly as the unfolded
 * table does.
 */
export const PURCHASE_BILL_LINES_DETAIL: DatabaseRowDetail<DocumentListRow> = {
  noun: ["line", "lines"],
  count: (row) => row.item_count,
  render: (row) => <PurchaseBillLinesDetail billId={row.id} />,
}

/** A purchase order row unfolds to its lines. */
export const PURCHASE_ORDER_LINES_DETAIL: DatabaseRowDetail<PurchaseOrderSummary> =
  {
    noun: ["line", "lines"],
    count: (row) => row.line_count,
    render: (row) => <PurchaseOrderLinesDetail orderId={row.id} />,
  }
