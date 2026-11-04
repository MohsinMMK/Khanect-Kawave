import type { ComponentProps } from "react"

import { HEADER_BAND_TITLE } from "@/components/header-band"
import { cn } from "@/lib/utils"

/**
 * The name at the top of a sidebar: the open panel in the shop shell,
 * "Console" beside the Kawave mark in the Console frame.
 */
export function SidebarTitle({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="sidebar-title"
      className={cn("min-w-0 truncate", HEADER_BAND_TITLE, className)}
      {...props}
    />
  )
}
