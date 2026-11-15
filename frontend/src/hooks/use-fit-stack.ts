import { useLayoutEffect } from "react"

import { finishTransitions, watchFit } from "./fit-watch"

/**
 * Gives a one-line row a second line only when it needs one: when a part
 * marked `selector` would have to scroll inside itself, the row gets
 * `data-stack` and those parts move to a full-width line of their own (the
 * database bar's Filter and Sort with their choices). Rechecked when the row
 * or a part resizes or the content changes, by trying one line first, so it
 * comes back as soon as there is room. Written before paint, so the row never
 * flashes its wrong form.
 */
export function useFitStack(element: HTMLElement | null, selector: string) {
  useLayoutEffect(() => {
    if (!element) return
    const row = element
    function parts(): Element[] {
      return Array.from(row.querySelectorAll(selector))
    }
    function fit() {
      row.removeAttribute("data-stack")
      finishTransitions(row)
      const tight = parts().some(
        (part) => part.scrollWidth > part.clientWidth + 1
      )
      if (tight) {
        row.setAttribute("data-stack", "")
        finishTransitions(row)
      }
    }
    return watchFit(fit, () => [row, ...parts()], row)
  }, [element, selector])
}
