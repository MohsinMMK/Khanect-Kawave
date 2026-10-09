import { useQuery } from "@tanstack/react-query"
import { MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import { fetchPartyOpenDocuments } from "@/lib/api"
import { sumMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"

export function SaleCustomerBalance({ partyId }: { partyId: string }) {
  const balance = useQuery({
    queryKey: keys.partyOpenDocuments(partyId, "receivable"),
    queryFn: () => fetchPartyOpenDocuments(partyId, "receivable"),
    select: (documents) =>
      sumMoney(documents.map((document) => document.open_amount)),
    enabled: Boolean(partyId),
  })
  if (!partyId) return null
  return (
    <div aria-live="polite" className="flex flex-wrap items-center gap-2">
      {balance.isError ? (
        <>
          <span>Customer balance unavailable.</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={balance.isFetching}
            onClick={() => void balance.refetch()}
          >
            Reload balance
          </Button>
        </>
      ) : balance.isPending ? (
        <span>Loading customer balance…</span>
      ) : (
        <span>
          Customer owes · <MoneyText value={balance.data} />
        </span>
      )}
    </div>
  )
}
