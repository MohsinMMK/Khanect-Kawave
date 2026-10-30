import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { brandLogoUrl } from "@/lib/api"
import type { BrandLogo } from "./use-brand-logos"

/**
 * Two letters of a brand without a logo, the same rule as the catalog's
 * brand tile (`CatalogBrandTile`), so a brand reads the same in the Brand
 * choice and the finder rows: the first letter of each of the first two
 * words.
 */
function brandInitials(name: string): string {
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

/**
 * A brand's logo beside its name in a finder's Brand choice, so the seller
 * can tell brands apart at a glance: the uploaded logo, else its initials.
 * Never a made-up logo.
 */
export function BrandMark({
  brand,
  name,
}: {
  brand: BrandLogo | null | undefined
  name: string
}) {
  if (brand?.hasLogo)
    return (
      <img
        src={brandLogoUrl(brand.id)}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-6 shrink-0 object-contain"
      />
    )
  return (
    <Avatar size="sm" aria-hidden="true">
      <AvatarFallback>{brandInitials(name)}</AvatarFallback>
    </Avatar>
  )
}
