import { useLayoutEffect, useState } from "react"

/**
 * The sale's width, in rem, from which its cart sits in a 22rem column
 * beside the items: two card columns still fit to its left.
 */
export const CART_BESIDE_MIN_REM = 48

/**
 * Whether the sale is wide enough for its cart beside the items. It reads
 * the sale's own width, not the window's, so a wide sidebar on a laptop
 * stacks the cart instead of squeezing the cards. False until measured.
 */
export function useCartBeside(sale: HTMLElement | null) {
  const [beside, setBeside] = useState(false)
  useLayoutEffect(() => {
    if (!sale || typeof ResizeObserver === "undefined") return
    const update = () => {
      const rem =
        Number.parseFloat(
          getComputedStyle(document.documentElement).fontSize
        ) || 16
      setBeside(sale.getBoundingClientRect().width >= CART_BESIDE_MIN_REM * rem)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(sale)
    return () => observer.disconnect()
  }, [sale])
  return beside
}
