import { useCallback, useSyncExternalStore } from "react"

/** True while the viewport is at least `minWidth` CSS pixels wide. */
export function useMinWidth(minWidth: number): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const query = window.matchMedia(`(min-width: ${minWidth}px)`)
      query.addEventListener("change", onChange)
      return () => query.removeEventListener("change", onChange)
    },
    [minWidth]
  )
  return useSyncExternalStore(
    subscribe,
    () => window.innerWidth >= minWidth,
    () => false
  )
}
