import { memo } from "react"
import { HugeiconsIcon } from "@hugeicons/react"

import { IconTile } from "@/components/icon-tile"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { menuSectionIcon } from "@/features/catalog/menu-sections"
import { brandLogoUrl, variantImageUrl } from "@/lib/api"
import { formatMoney } from "@/lib/money"
import type { SellVariant } from "@/lib/types"
import { cn } from "@/lib/utils"

import { itemSpec, stockNote } from "./sell-catalog"

const STOCK_TONE = {
  muted: "text-muted-foreground",
  warning: "text-warning-foreground",
  destructive: "text-destructive-foreground",
} as const

/**
 * One item on the Sell page (owner decision, 3 Dec 2026): its photo, else
 * its brand's logo or its section's icon, then the brand, name, spec line,
 * stock and price. A tap adds it; one sold out says so and does not add.
 * `inCart` counts the item's quantity already in the sale.
 */
export const SellItemCard = memo(function SellItemCard({
  variant,
  inCart,
  onPick,
}: {
  variant: SellVariant
  inCart: number
  onPick: (variant: SellVariant) => void
}) {
  const spec = itemSpec(variant)
  const stock = stockNote(variant)
  const brand = variant.brand_name.trim()
  return (
    <Button
      type="button"
      variant="item-card"
      size="item-card"
      disabled={Boolean(variant.sold_out)}
      data-slot="sell-item-card"
      onClick={() => onPick(variant)}
    >
      <span className="relative flex aspect-square w-full items-center justify-center bg-muted">
        {variant.image_id ? (
          <img
            src={variantImageUrl(variant.id, variant.image_id)}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : variant.brand_has_logo && variant.brand_id ? (
          <img
            src={brandLogoUrl(variant.brand_id)}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-1/3 object-contain"
          />
        ) : (
          <IconTile size="lg" aria-hidden="true" className="bg-background">
            <HugeiconsIcon icon={menuSectionIcon(variant.category_icon)} />
          </IconTile>
        )}
        {inCart > 0 ? (
          <Badge className="absolute end-2 top-2">{inCart} in sale</Badge>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        {brand ? (
          <span className="truncate text-xs text-muted-foreground">
            {brand}
          </span>
        ) : null}
        <span className="line-clamp-2 font-medium break-words">
          {variant.product_name}
        </span>
        {variant.local_name ? (
          <span dir="auto" className="truncate text-xs text-muted-foreground">
            {variant.local_name}
          </span>
        ) : null}
        {spec ? (
          <span className="truncate text-xs text-muted-foreground">{spec}</span>
        ) : null}
        {variant.has_options ? (
          <span className="text-xs text-muted-foreground">Options</span>
        ) : null}
        <span className="mt-auto flex flex-wrap items-center gap-x-2 pt-1">
          {/* On a narrow card the price drops under the stock words rather
              than cutting them. */}
          <span className={cn("text-xs", stock && STOCK_TONE[stock.tone])}>
            {stock?.text}
          </span>
          {variant.base_selling_price ? (
            <span className="ms-auto font-medium tabular-nums">
              {formatMoney(variant.base_selling_price)}
            </span>
          ) : null}
        </span>
      </span>
    </Button>
  )
})
