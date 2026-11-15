import { useState } from "react"

import { useElementWidth } from "@/hooks/use-element-width"

/** Below this width (36rem) a lines or inline table stacks its rows. */
export const STACK_BELOW_PX = 576

/**
 * Whether a table's box is narrow enough to stack (`DatabaseStackedRows`):
 * put `ref` on the box that holds the table. Unmeasured (the first paint,
 * tests) keeps the table. `enabled: false` never stacks.
 */
export function useStackedRows(enabled = true) {
  const [box, setBox] = useState<HTMLElement | null>(null)
  const width = useElementWidth(enabled ? box : null)
  return {
    ref: setBox,
    stacked: enabled && width !== null && width < STACK_BELOW_PX,
  }
}
