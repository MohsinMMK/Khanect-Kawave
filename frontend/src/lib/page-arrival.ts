import { useEffect, useRef, type RefObject } from "react"

/**
 * Fades the page in when the address moves to another page (DESIGN.md
 * Motion). Opacity only, so bars fixed inside the page keep their place; the
 * reduced-motion rules in `index.css` cut it like every other animation.
 * Opening a record over a register changes the search, not the page, so it
 * does not fade.
 */
export function usePageArrival(
  ref: RefObject<HTMLElement | null>,
  pathname: string
) {
  const firstPage = useRef(true)
  useEffect(() => {
    const element = ref.current
    if (firstPage.current) {
      firstPage.current = false
      return
    }
    if (!element) return
    // Restart the fade when the next page comes before the last one ended.
    element.removeAttribute("data-page-arrival")
    element.getBoundingClientRect() // force a reflow so the animation restarts
    element.setAttribute("data-page-arrival", "")
    const ended = (event: AnimationEvent) => {
      if (event.target === element) element.removeAttribute("data-page-arrival")
    }
    element.addEventListener("animationend", ended)
    return () => element.removeEventListener("animationend", ended)
  }, [ref, pathname])
}
