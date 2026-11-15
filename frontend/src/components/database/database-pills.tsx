import type { ReactElement, ReactNode } from "react"

import { DatabaseBarClear, DatabaseBarGroup } from "@/components/ui/database"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/*
 * The database bar's Filter and Sort hold what they chose (DESIGN.md
 * "Database views"): the button widens into one control with each choice
 * and a plain Clear, always shown in full. The view tabs give up room
 * first.
 */

/** A tooltip on one of the bar's buttons or a pill's part. */
export function BarTip({
  label,
  trigger,
  children,
}: {
  label: ReactNode
  /** The element the tooltip names, such as a menu trigger. */
  trigger: ReactElement
  children?: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * A bar button (`children`, usually its menu) on its own, or, once it has
 * `choices`, joined with them and a plain Clear into one control.
 */
export function BarGroup({
  choices,
  clearLabel,
  onClear,
  children,
}: {
  choices: readonly ReactNode[]
  /** Clear's full name for screen readers, such as "Clear filters". */
  clearLabel: string
  onClear: () => void
  children: ReactNode
}) {
  if (!choices.length) return children
  return (
    <DatabaseBarGroup>
      {children}
      {choices}
      <DatabaseBarClear aria-label={clearLabel} onClick={onClear} />
    </DatabaseBarGroup>
  )
}
