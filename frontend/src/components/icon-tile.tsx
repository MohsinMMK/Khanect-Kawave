import type { ComponentProps } from "react"
import { cn } from "cn"

const iconTileSizes = {
  /** The 24px kind tile beside a register row's name or number. */
  xs: "size-6",
  /** The 32px kind tile beside a drawer's record title. */
  drawer: "size-8",
  /** The 32px shop mark in the sidebar's shop menu. */
  shop: "size-8",
  sm: "size-9",
  default: "size-11",
  lg: "size-12",
  photo: "size-20",
  /** The 64px tile under a full record page's header. */
  hero: "size-16 [&_svg]:size-7",
  /**
   * The product photo leading a record's Details (`RecordPhotoHero`): the
   * column's width and 224px tall on a narrow column, a 192px square beside
   * the names once its `photo-hero` container is wide.
   */
  showcase: "h-56 w-full @md/photo-hero:h-auto @md/photo-hero:aspect-square",
} as const

/**
 * The muted square beside a record name: a kind icon, brand initials or a
 * product photo (DESIGN.md `icon-tile`). It matches the stock `ItemMedia`
 * icon tile (`rounded-lg bg-muted`) for records laid out outside an `Item`.
 * Callers may set a responsive size through `className`; the shape and tone
 * stay here.
 */
export function IconTile({
  className,
  size = "default",
  ...props
}: ComponentProps<"span"> & { size?: keyof typeof iconTileSizes }) {
  return (
    <span
      data-slot="icon-tile"
      data-size={size}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground",
        iconTileSizes[size],
        className
      )}
      {...props}
    />
  )
}
