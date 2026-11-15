import { HugeiconsIcon } from "@hugeicons/react"
import { Package01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { brandLogoUrl } from "@/lib/api"
import type { Product } from "@/lib/types"

/**
 * Brand and product pictures shared by the catalog databases, the catalog
 * records and Sell's finders.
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
