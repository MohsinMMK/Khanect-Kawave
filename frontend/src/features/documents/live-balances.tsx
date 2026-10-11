import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { fetchDocumentBalances } from "@/lib/document-balances"
import { staffLabel } from "@/lib/staff-labels"
import { documentBalancesQueryKey } from "./document-query-keys"
/** "receivable"/"payable" are ledger words; staff read who owes whom. */
function balanceHeading(entryKind: string): string {
  if (entryKind === "receivable") return "Still owed by customer"
  if (entryKind === "payable") return "Owed to supplier"
  if (entryKind === "customer_deposit") return "Customer deposit"
  if (entryKind === "supplier_advance") return "Advance paid to supplier"
  return staffLabel(entryKind)
}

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
            These are today's balances. They can differ from the amounts on the
            original document. A balance change does not by itself show a cash
            refund or card payment.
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
            <p className="text-sm">No balance is recorded for this document.</p>
          ) : (
            query.data.balances.map((balance) => (
              <section key={balance.entry_id} className="flex flex-col gap-3">
                <h3 className="text-sm font-medium">
                  {balanceHeading(balance.entry_kind)}
                </h3>
                <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                  {[
                    ["Original", balance.original_amount],
                    ["Applied", balance.allocated_amount],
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
                          ? "Paid with this"
                          : "Paid toward this"}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No payments are applied to this yet.
                  </p>
                )}
              </section>
            ))
          )}
          {query.data?.allocation_detail_availability === "partial_for_role" ? (
            <p className="text-sm text-muted-foreground">
              Some payment details are hidden for your role.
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
                {customerSide ? "Take payment" : "Pay supplier"}
              </Button>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
