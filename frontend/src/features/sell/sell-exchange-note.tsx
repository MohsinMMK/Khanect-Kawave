import { useQuery } from "@tanstack/react-query"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { fetchDocument } from "@/lib/api"
import { compareMoney, formatMoney, subMoney, sumMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"

/**
 * An exchange's second half on Sell: what the saved return gave back, and
 * what changes hands now. The return and the sale are separate records, so
 * the payment entered is still the sale's full total.
 */
export function SellExchangeNote({
  returnId,
  saleTotal,
}: {
  returnId: string
  /** What the new items come to, once there are any. */
  saleTotal: string | null
}) {
  const saved = useQuery({
    queryKey: keys.document(returnId),
    queryFn: () => fetchDocument(returnId),
  })
  // The part that came off what the customer owes is not in their hand.
  const back = sumMoney(
    (saved.data?.settlements ?? []).flatMap((part) =>
      part.method === "on_account" ? [] : [part.amount]
    )
  )
  const more = saleTotal === null ? null : compareMoney(saleTotal, back)
  return (
    <Alert>
      <AlertTitle>
        {saved.data
          ? `Exchange · ${formatMoney(back)} back on ${saved.data.doc_number}`
          : "Exchange"}
      </AlertTitle>
      <AlertDescription>
        {!saved.data || saleTotal === null || more === null
          ? "The return is saved. Choose the new items."
          : `${
              more > 0
                ? `The customer pays ${formatMoney(subMoney(saleTotal, back))} more.`
                : more < 0
                  ? `Give the customer ${formatMoney(subMoney(back, saleTotal))}.`
                  : "Nothing more to pay."
            } Enter ${formatMoney(saleTotal)} as the payment; the return counts towards it.`}
      </AlertDescription>
    </Alert>
  )
}
