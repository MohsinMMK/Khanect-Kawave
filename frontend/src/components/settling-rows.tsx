import type { ReactNode } from "react"

import { Spinner } from "@/components/ui/spinner"
import { SettlingContext } from "@/hooks/use-settling"

/** Says a search is on its way while the last rows stay on screen. */
export function SettlingNote({ children }: { children: ReactNode }) {
  return (
    <p
      className="flex items-center gap-2 text-sm text-muted-foreground"
      role="status"
    >
      <Spinner aria-hidden="true" role="presentation" />
      {children}
    </p>
  )
}

/**
 * Marks the last rows busy while a new search settles. The table inside
 * (`DataTableFrame`) dims and locks only its scroll area and leaves its
 * pager live, because `inert` cannot be undone further down and a pressed
 * pager control would lose keyboard focus.
 */
export function SettlingRows({
  settling,
  children,
}: {
  settling: boolean
  children: ReactNode
}) {
  return (
    <SettlingContext value={settling}>
      <div aria-busy={settling || undefined} className="min-w-0">
        {children}
      </div>
    </SettlingContext>
  )
}
