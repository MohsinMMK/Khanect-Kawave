import type { ReactNode } from "react"

import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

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

/** The last rows, busy and inert while a new search settles. */
export function SettlingRows({
  settling,
  children,
}: {
  settling: boolean
  children: ReactNode
}) {
  return (
    <div
      aria-busy={settling || undefined}
      inert={settling}
      className={cn("min-w-0", settling && "opacity-60")}
    >
      {children}
    </div>
  )
}
