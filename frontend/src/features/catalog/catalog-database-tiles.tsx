import { HugeiconsIcon } from "@hugeicons/react"
import {
  Folder01Icon,
  Package01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { brandLogoUrl } from "@/lib/api"
import type { Product } from "@/lib/types"

import { catalogBrandInitials } from "./catalog-database-parts"

/*
 * The pictures beside a name in the catalog's shared-database registers
 * (`catalog-*-database.tsx`): a brand's logo or initials, the kind of item
 * as an icon, and the gallery card's cover. Kept apart from
 * `catalog-database-parts.tsx` so this file only exports components.
 */

type TileSize = "xs" | "sm" | "default" | "photo"

/** A brand's uploaded logo, or its initials. */
export function CatalogDatabaseBrandTile({
  brandId,
  hasLogo,
  name,
  size = "xs",
}: {
  brandId: string | null | undefined
  hasLogo: boolean | undefined
  name: string
  size?: TileSize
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
        <span className="text-xs">{catalogBrandInitials(name)}</span>
      )}
    </IconTile>
  )
}

/**
 * A product's or an item's picture: the managed brand's logo when it has
 * one, else the kind of item as an icon (a phone for IMEI or serial
 * tracking, a box otherwise), as the old registers showed.
 */
export function CatalogDatabaseKindTile({
  product,
  serialized,
  size = "xs",
}: {
  product: Product | undefined
  serialized: boolean
  size?: TileSize
}) {
  return (
    <IconTile size={size} aria-hidden="true">
      {product?.brand_id && product.brand_has_logo ? (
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
          className={size === "xs" ? "size-4" : undefined}
        />
      )}
    </IconTile>
  )
}

/**
 * The gallery card's top: the managed brand's logo, else the kind's icon.
 * The catalog lists carry no photo yet (an item's photos load one item at
 * a time), so this is the picture the list can give without a request per
 * card.
 */
export function CatalogDatabaseCover({
  brandId,
  hasLogo,
  serialized,
}: {
  brandId: string | null | undefined
  hasLogo: boolean | undefined
  serialized: boolean
}) {
  return (
    <span
      aria-hidden="true"
      className="mb-2 flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-muted text-muted-foreground"
    >
      {brandId && hasLogo ? (
        <img
          src={brandLogoUrl(brandId)}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-1/2 object-contain"
        />
      ) : (
        <HugeiconsIcon
          icon={serialized ? SmartPhone01Icon : Package01Icon}
          aria-hidden="true"
          className="size-8"
        />
      )}
    </span>
  )
}

/** The folder tile beside a category's name. */
export function CatalogDatabaseIconTile({
  icon,
  size = "xs",
}: {
  icon: typeof Folder01Icon
  size?: TileSize
}) {
  return (
    <IconTile size={size} aria-hidden="true">
      <HugeiconsIcon
        icon={icon}
        aria-hidden="true"
        className={size === "xs" ? "size-4" : undefined}
      />
    </IconTile>
  )
}
