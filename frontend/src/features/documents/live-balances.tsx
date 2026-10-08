import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { fetchDocumentBalances } from "@/lib/document-balances"
import { staffLabel } from "@/lib/staff-labels"
import { documentBalancesQueryKey } from "./document-query-keys"
export function LiveBalances({
  documentId,
  partyId,
  customerSide,
  paymentAction = true,
}: {
  documentId: string
  partyId: string | null
  customerSide: boolean
  /** Off where the page header already offers Record payment. */
  paymentAction?: boolean
}) {
  const query = useQuery({
    queryKey: documentBalancesQueryKey(documentId),
    queryFn: ({ signal }) => fetchDocumentBalances(documentId, signal),
    retry: false,
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Current {customerSide ? "customer" : "supplier"} balance
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Live ledger values are separate from the amounts recorded on the
            original document. Allocations do not by themselves prove a cash
            refund or provider payment.
          </p>
          {query.isPending ? (
            <LoadingBlock label="Loading current balance" />
          ) : query.isError ? (
            <ErrorAlert
              error={query.error}
              title="Current balance unavailable"
              onRetry={() => void query.refetch()}
            />
          ) : query.data.balances.length === 0 ? (
            <p className="text-sm">
              No ledger balance entries are recorded for this document.
            </p>
          ) : (
            query.data.balances.map((balance) => (
              <section key={balance.entry_id} className="flex flex-col gap-3">
                <h3 className="text-sm font-medium">
                  {staffLabel(balance.entry_kind)}
                </h3>
                <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                  {[
                    ["Original", balance.original_amount],
                    ["Allocated", balance.allocated_amount],
                    ["Remaining", balance.open_amount],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd>
                        <MoneyText value={value} />
                      </dd>
                    </div>
                  ))}
                </dl>
                {balance.allocations.length ? (
                  <ul className="flex flex-col gap-2 text-sm">
                    {balance.allocations.map((allocation) => (
                      <li key={allocation.allocation_id}>
                        <Link
                          to="/documents/$documentId"
                          params={{
                            documentId: allocation.counterpart_document_id,
                          }}
                          className="underline underline-offset-4"
                        >
                          {staffLabel(allocation.counterpart_entry_kind)}
                        </Link>{" "}
                        · <MoneyText value={allocation.amount} /> ·{" "}
                        {allocation.direction === "source"
                          ? "Applied from this entry"
                          : "Applied to this entry"}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No recorded allocations are visible.
                  </p>
                )}
              </section>
            ))
          )}
          {query.data?.allocation_detail_availability === "partial_for_role" ? (
            <p className="text-sm text-muted-foreground">
              Some allocation details are unavailable for your access.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Refresh balance
            </Button>
            {partyId && paymentAction ? (
              <Button
                role="link"
                nativeButton={false}
                variant="outline"
                render={
                  <Link
                    to="/money"
                    search={{
                      task: customerSide
                        ? "customer-payment"
                        : "supplier-payment",
                      party: partyId,
                    }}
                  />
                }
              >
                {customerSide
                  ? "Record customer payment"
                  : "Record supplier payment"}
              </Button>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
