import { createContext, useContext, useLayoutEffect, useRef } from "react"

/** Scrolls the enclosing `DataTableFrame` back to its top. */
export const TableScrollContext = createContext<(() => void) | null>(null)

/**
 * Scrolls the enclosing `DataTableFrame` back to its top whenever `key`
 * changes after the first render (the pager passes its scope and first row
 * number, so a new page, sort, filter or search starts at its first row).
 * The sideways scroll stays. Outside a frame it does nothing.
 */
export function useResetTableScroll(key: string) {
  const toTop = useContext(TableScrollContext)
  const seen = useRef(key)
  useLayoutEffect(() => {
    if (seen.current === key) return
    seen.current = key
    toTop?.()
  }, [key, toTop])
}
