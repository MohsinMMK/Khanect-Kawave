import { useQuery } from "@tanstack/react-query"

import { QueryGate } from "@/components/query-state"
import { fetchDocument, fetchPurchaseOrder } from "@/lib/api"
import { keys } from "@/lib/query-keys"

import { BillLines } from "./purchase-bill-sheet"
import { OrderLines } from "./purchase-order-sheet"

/**
 * A purchase's or a purchase return's item lines, unfolded under its
 * register row: the peek's Items table (same query, same column choices),
 * read-only because a saved purchase never changes here.
 */
export function PurchaseBillLinesDetail({ billId }: { billId: string }) {
  const document = useQuery({
    queryKey: keys.document(billId),
    queryFn: () => fetchDocument(billId),
  })
  const bill =
    document.data?.id === billId && Array.isArray(document.data.lines)
      ? document.data
      : undefined
  return (
    <QueryGate
      isPending={document.isPending}
      error={document.error}
      onRetry={() => void document.refetch()}
      isRetrying={document.isFetching}
      recovery="The items could not be loaded. Check the connection and try again."
    >
      {bill ? <BillLines bill={bill} stackOnPhones /> : null}
    </QueryGate>
  )
}

/**
 * A purchase order's lines (ordered, received, still to come), unfolded
 * under its register row: the peek's Lines table, same query and column
 * choices. Changing an order's lines stays in its sheet.
 */
export function PurchaseOrderLinesDetail({ orderId }: { orderId: string }) {
  const order = useQuery({
    queryKey: keys.purchaseOrder(orderId),
    queryFn: () => fetchPurchaseOrder(orderId),
  })
  return (
    <QueryGate
      isPending={order.isPending}
      error={order.error}
      onRetry={() => void order.refetch()}
      isRetrying={order.isFetching}
      recovery="The order's lines could not be loaded. Check the connection and try again."
    >
      {order.data?.id === orderId ? (
        <OrderLines order={order.data} stackOnPhones />
      ) : null}
    </QueryGate>
  )
}
