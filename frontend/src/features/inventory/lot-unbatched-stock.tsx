import { Location01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"

import { errorMessage } from "@/components/form-utils"
import { NotAdded, RecordRow, RecordSection } from "@/components/record-profile"
import { StatusDot } from "@/components/register-cells"
import { fetchInventoryLocations, fetchLotBalances } from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { displayQuantity } from "@/lib/money"
import { keys } from "@/lib/query-keys"

/**
 * An item's stock without a batch (old stock, or stock on hold since batch
 * tracking began), per location, from `GET /api/variants/{id}/lot-balances`.
 * Shows nothing while loading, and nothing when there is none unless
 * `showNone` asks for a "None" row.
 */
export function UnbatchedStock({
  variantId,
  showNone = false,
}: {
  variantId: string
  showNone?: boolean
}) {
  const balances = useQuery({
    queryKey: keys.lotBalances(variantId),
    queryFn: () => fetchLotBalances(variantId),
    enabled: variantId !== "",
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: variantId !== "",
  })
  if (!variantId || balances.isPending) return null
  if (balances.isError) {
    return (
      <RecordSection title="Not in a batch">
        <RecordRow icon={Location01Icon} label="Stock">
          <NotAdded>{errorMessage(balances.error)}</NotAdded>
        </RecordRow>
      </RecordSection>
    )
  }
  const rows = balances.data.filter(
    (balance) => balance.lot_id === null && Number(balance.quantity) !== 0
  )
  if (rows.length === 0 && !showNone) return null
  const placeName = (locationId: string | null, inTransit: boolean) => {
    if (inTransit) return "In transit"
    const location = locations.data?.find((item) => item.id === locationId)
    return location ? locationLabel(location) : "Location"
  }
  return (
    <RecordSection title="Not in a batch">
      {rows.length === 0 ? (
        <RecordRow icon={Location01Icon} label="Stock">
          <NotAdded>None</NotAdded>
        </RecordRow>
      ) : (
        rows.map((balance, index) => (
          <RecordRow
            key={`${balance.location_id ?? ""}:${index}`}
            icon={Location01Icon}
            label={placeName(balance.location_id, balance.in_transit)}
          >
            <span className="flex min-w-0 flex-wrap items-center gap-3">
              <bdi dir="ltr">{displayQuantity(balance.quantity)}</bdi>
              {balance.quarantined ? (
                <StatusDot tone="warning">On hold</StatusDot>
              ) : balance.sellable ? (
                <StatusDot tone="success">Can sell</StatusDot>
              ) : null}
            </span>
          </RecordRow>
        ))
      )}
    </RecordSection>
  )
}
