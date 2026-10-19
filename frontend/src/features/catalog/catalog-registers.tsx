import type { ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Package01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { StatusDot } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import { brandLogoUrl } from "@/lib/api"
import type { Product } from "@/lib/types"

import type { ProductSummary } from "./catalog-register-model"

/**
 * The catalog registers' shared cells: brand and product pictures, the name
 * cell, the status dot and the price range. The registers' columns are in
 * `catalog-register-columns.tsx` and their data model in
 * `catalog-register-model.ts`.
 */

// ---------------------------------------------------------------------------
// Pictures

/** Two letters of a brand without a logo; never a made-up logo. */
function brandInitials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toLocaleUpperCase() || "?"
  )
}

/** A brand's uploaded logo, or its initials. */
export function CatalogBrandTile({
  brandId,
  hasLogo,
  name,
  size = "sm",
}: {
  brandId: string | null | undefined
  hasLogo: boolean | undefined
  name: string
  size?: "sm" | "default" | "hero"
}) {
  return (
    <IconTile size={size} aria-hidden="true">
      {brandId && hasLogo ? (
        <img
          src={brandLogoUrl(brandId)}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-contain p-1"
        />
      ) : (
        <span className="text-xs">{brandInitials(name)}</span>
      )}
    </IconTile>
  )
}

/** A product's brand logo, else the kind of its items as an icon. */
export function CatalogProductTile({
  product,
  serialized,
  size = "sm",
}: {
  product: Product
  serialized: boolean
  size?: "sm" | "default" | "hero"
}) {
  return (
    <IconTile size={size} aria-hidden="true">
      {product.brand_id && product.brand_has_logo ? (
        <img
          src={brandLogoUrl(product.brand_id)}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-contain p-1"
        />
      ) : (
        <HugeiconsIcon
          icon={serialized ? SmartPhone01Icon : Package01Icon}
          aria-hidden="true"
        />
      )}
    </IconTile>
  )
}

/** The register's first cell: picture, then the name as the open button. */
export function NameCell({
  tile,
  name,
  onOpen,
}: {
  tile: ReactNode
  name: string
  onOpen?: () => void
}) {
  return (
    <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
      {tile}
      {onOpen ? (
        <Button
          type="button"
          variant="link"
          size="text-link"
          className="max-w-full min-w-0 shrink whitespace-nowrap"
          aria-label={`Show ${name}`}
          title={name}
          onClick={(event) => {
            // The row opens the same record; one click is enough.
            event.stopPropagation()
            onOpen()
          }}
        >
          <bdi className="min-w-0 truncate">{name}</bdi>
        </Button>
      ) : (
        <bdi className="min-w-0 truncate" title={name}>
          {name}
        </bdi>
      )}
    </span>
  )
}

export function ActiveStatus({
  active,
  inactiveLabel = "Archived",
}: {
  active: boolean
  inactiveLabel?: string
}) {
  return (
    <StatusDot tone={active ? "success" : "muted"}>
      {active ? "Active" : inactiveLabel}
    </StatusDot>
  )
}

export function PriceRange({ summary }: { summary: ProductSummary }) {
  if (summary.lowPrice === null || summary.highPrice === null)
    return <span className="text-foreground/70">Manual at sale</span>
  if (summary.lowPrice === summary.highPrice)
    return <MoneyText value={summary.lowPrice.toFixed(2)} />
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <MoneyText value={summary.lowPrice.toFixed(2)} />
      <span aria-hidden="true">–</span>
      <span className="sr-only">to</span>
      <MoneyText value={summary.highPrice.toFixed(2)} />
    </span>
  )
}
