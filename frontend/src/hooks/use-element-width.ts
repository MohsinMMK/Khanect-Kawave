import { useEffect, useState } from "react"

/**
 * Border-box width of `element`, tracked with ResizeObserver so layouts can
 * follow the space they actually get (the sidebar changes it, not only the
 * viewport). Null until first measured, or where ResizeObserver is missing.
 */
export function useElementWidth(element: HTMLElement | null): number | null {
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => {
      const next =
        entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect.width
      // A zero width means the element is not laid out; keep the last value.
      if (next) setWidth(next)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return width
}
