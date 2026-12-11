import { useLayoutEffect, useState } from "react"

export type ChartSize = { width: number; height: number }

/**
 * The content box of `element`, tracked with ResizeObserver, so a hand-made
 * SVG chart can draw at the size its card gives it. Null until measured (or
 * where ResizeObserver is missing and the element has no size yet).
 */
export function useChartSize(element: HTMLElement | null): ChartSize | null {
  const [size, setSize] = useState<ChartSize | null>(null)
  useLayoutEffect(() => {
    if (!element) return
    const rect = element.getBoundingClientRect()
    if (rect.width && rect.height)
      // oxlint-disable-next-line react/set-state-in-effect -- reads layout, an external system, before the first paint
      setSize({ width: rect.width, height: rect.height })
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0
      const height = entry?.contentRect.height ?? 0
      // Zero means not laid out (a hidden tab): keep the last size.
      if (width && height)
        setSize((last) =>
          last &&
          Math.abs(last.width - width) < 0.5 &&
          Math.abs(last.height - height) < 0.5
            ? last
            : { width, height }
        )
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return size
}
