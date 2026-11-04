import { useContext, type ReactNode } from "react"

import { TaskActionBarContainedContext } from "@/components/task-action-bar-context"
import { cn } from "@/lib/utils"
import "@/components/mobile-section-dock.css"

/** Page actions share the phone dock's surface; sheet actions stay contained. */
export function TaskActionBar({
  children,
  layout = "single",
  contained,
}: {
  children: ReactNode
  layout?: "single" | "paired" | "trade-in"
  /** Defaults to contained inside a `FormSheet`, the floating dock elsewhere. */
  contained?: boolean
}) {
  const insideOverlay = useContext(TaskActionBarContainedContext)
  const isContained = contained ?? insideOverlay
  return (
    <footer
      data-slot="task-action-bar"
      data-mobile-presentation={isContained ? "contained" : "dock"}
      data-layout={layout}
      className={cn(
        "z-10 bg-background py-4 safe-area-footer",
        layout === "trade-in"
          ? "flex items-center gap-3 md:sticky md:bottom-0 md:border-t"
          : "sticky bottom-0 mt-auto grid items-center gap-3",
        layout === "single" && "grid-cols-1",
        layout === "paired" && "grid-cols-2",
        // Inside a sheet the bar stays a plain footer rule.
        layout === "trade-in" && isContained && "border-t",
        // On a page, phones float it as a pill on the dock's surface, centred
        // and as wide as the section dock under it.
        !isContained &&
          "max-md:bottom-[calc(0.875rem+env(safe-area-inset-bottom))] max-md:mx-0 max-md:w-[min(var(--mobile-task-action-width,390px),calc(100vw-24px))] max-md:gap-2 max-md:self-center max-md:rounded-full max-md:dock-surface max-md:p-2",
        !isContained &&
          layout !== "trade-in" &&
          "max-md:fixed max-md:inset-x-0 max-md:mx-auto",
        !isContained &&
          layout === "trade-in" &&
          "max-md:*:data-[slot=button]:flex-1 max-md:[&>span]:hidden"
      )}
    >
      {children}
    </footer>
  )
}
