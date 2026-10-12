import { useQuery } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchVariantStock } from "@/lib/api"
import { displayQuantity } from "@/lib/money"
import { keys } from "@/lib/query-keys"

function StockRow({
  label,
  hint,
  quantity,
  unit,
  muted = false,
}: {
  label: string
  hint?: string
  quantity: string
  unit: string | null
  muted?: boolean
}) {
  return (
    <li className="flex min-h-9 items-center justify-between gap-3 py-1">
      <span className="min-w-0 break-words">
        <bdi className={muted ? "text-muted-foreground" : undefined}>
          {label}
        </bdi>
        {hint ? <span className="text-muted-foreground"> · {hint}</span> : null}
      </span>
      <bdi className="shrink-0 font-medium tabular-nums">
        {displayQuantity(quantity)}
        {unit ? ` ${unit}` : null}
      </bdi>
    </li>
  )
}

/**
 * Accessory quantity on hand per location. Quantities only, so cashiers see
 * it too; value and average cost stay on the Stock valuation report.
 */
export function CatalogVariantStock({
  variantId,
  enabled,
}: {
  variantId: string
  enabled: boolean
}) {
  const stock = useQuery({
    queryKey: keys.variantStock(variantId),
    queryFn: () => fetchVariantStock(variantId),
    enabled,
  })
  const hasTransit = stock.isSuccess && Number(stock.data.in_transit) !== 0

  return (
    <div aria-label="On hand" role="group" className="py-2">
      <p className="text-xs text-muted-foreground">On hand</p>
      {stock.isPending ? (
        <div role="status" aria-label="Loading stock" className="mt-2">
          <Skeleton className="h-9 w-full" />
        </div>
      ) : null}
      {stock.isError ? (
        <div className="mt-1 flex items-center gap-2">
          <p role="alert">Could not load stock.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void stock.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : null}
      {stock.isSuccess && !stock.data.locations.length && !hasTransit ? (
        <p className="mt-1 font-medium">None in stock</p>
      ) : null}
      {stock.isSuccess && (stock.data.locations.length > 0 || hasTransit) ? (
        <ul className="mt-1 flex flex-col">
          {stock.data.locations.map((location) => (
            <StockRow
              key={location.location_id}
              label={location.location_name}
              hint={location.is_current ? "Main location" : undefined}
              quantity={location.quantity}
              unit={stock.data.base_unit_symbol}
            />
          ))}
          {stock.data.locations.length > 1 ? (
            <StockRow
              label="All locations"
              quantity={stock.data.total}
              unit={stock.data.base_unit_symbol}
            />
          ) : null}
          {hasTransit ? (
            <StockRow
              label="In transit"
              hint="not for sale yet"
              quantity={stock.data.in_transit}
              unit={stock.data.base_unit_symbol}
              muted
            />
          ) : null}
        </ul>
      ) : null}
    </div>
  )
}
