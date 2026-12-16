import { useCallback, useSyncExternalStore } from "react"

import { dockedAsideRoom, watchDockedAside } from "@/components/sheet-stack"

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

/**
 * The same for a page's own layout: an agent docked beside the page takes its
 * room, so the page lays itself out as it would in a window that much
 * narrower.
 */
export function usePageMinWidth(minWidth: number): boolean {
  return useSyncExternalStore(
    watchPageWidth,
    () => window.innerWidth - dockedAsideRoom() >= minWidth,
    () => false
  )
}

function watchPageWidth(onChange: () => void) {
  window.addEventListener("resize", onChange)
  const stop = watchDockedAside(onChange)
  return () => {
    window.removeEventListener("resize", onChange)
    stop()
  }
}
