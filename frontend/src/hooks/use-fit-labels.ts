import { useLayoutEffect } from "react"

import { finishTransitions, watchFit } from "./fit-watch"

/**
 * Keeps a one-line row of labelled buttons on one line: when the labels do
 * not fit (the row or one of its parts overflows), the row gets
 * `data-labels="icons"` and its buttons show their icons alone (Button size
 * `fit-label`, label spans with `in-data-[labels=icons]:hidden`; view tabs
 * keep only the open view's name). Rechecked when the row or one of its parts
 * resizes or its buttons change, by trying the labels first, so they come
 * back as soon as there is room. Writes the attribute directly,
 * before paint, so the row never flashes its wrong form.
 */
export function useFitLabels(element: HTMLElement | null): void {
  useLayoutEffect(() => {
    if (!element) return
    const row = element
    // A tab list, or a box marked `data-fit-part` (chips that scroll
    // sideways), shrinks and scrolls inside the row instead of widening it,
    // so it counts on its own: the labels give way before a tab hides.
    function parts(): Element[] {
      return [
        row,
        ...Array.from(row.children),
        ...Array.from(
          row.querySelectorAll("[data-slot=tabs-list], [data-fit-part]")
        ),
      ]
    }
    function overflows(): boolean {
      return parts().some((part) => part.scrollWidth > part.clientWidth + 1)
    }
    function fit() {
      row.removeAttribute("data-labels")
      finishTransitions(row)
      if (overflows()) {
        row.setAttribute("data-labels", "icons")
        finishTransitions(row)
      }
    }
    // The parts are watched too: one can shrink while the row keeps its size.
    return watchFit(fit, parts, row)
  }, [element])
}
