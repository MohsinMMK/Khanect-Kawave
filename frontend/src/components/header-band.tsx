import type { ComponentProps } from "react"
import { cn } from "cn"

/**
 * The header size the whole app shares, taken from the Calendar's header
 * (owner direction, 4 Nov 2026): a 44px row and its 1px rule (`--header-band`,
 * 45px), 48px and 49px on phones so 36px controls keep the same 6px clearance,
 * with an 8px gap between controls. Tops of the rail, the sidebar panel, pages,
 * record pages and record sheets all end on the same line.
 */
export function HeaderBand({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="header-band"
      className={cn(
        "flex h-(--header-band) shrink-0 items-center gap-2 border-b",
        className
      )}
      {...props}
    />
  )
}

/** A header band's title: 14px medium on every screen, coss's main text size. */
export const HEADER_BAND_TITLE = "font-heading text-sm font-medium"
