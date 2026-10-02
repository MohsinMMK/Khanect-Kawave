import type { ReactNode } from "react"

import { cn } from "@/lib/utils"
import "@/components/mobile-section-dock.css"

/** Page actions share the phone dock's surface; sheet actions stay contained. */
export function TaskActionBar({
  children,
  layout = "single",
  contained = false,
}: {
  children: ReactNode
  layout?: "single" | "paired" | "trade-in"
  contained?: boolean
}) {
  return (
    <footer
      data-slot="task-action-bar"
      data-mobile-presentation={contained ? "contained" : "dock"}
      data-layout={layout}
      className={cn(
        "z-10 bg-background py-4 safe-area-footer",
        layout === "trade-in"
          ? "flex items-center gap-3 border-t md:sticky md:bottom-0"
          : "sticky bottom-0 mt-auto grid items-center gap-3",
        layout === "single" && "grid-cols-1",
        layout === "paired" && "grid-cols-2"
      )}
    >
      {children}
    </footer>
  )
}
