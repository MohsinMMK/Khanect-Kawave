import { useLayoutEffect } from "react"

import { finishTransitions, watchFit } from "./fit-watch"

/**
 * Keeps a register switch in the title band (`WorkspaceToolbar` band
 * actions) labelled whenever the band has room: the switch shows every
 * register's name, and only when the band would wrap or overflow does the
 * switch get `data-labels="icons"`, so the registers that are not open show
 * their icon alone (`in-data-[labels=icons]:sr-only` on their name, as
 * view tabs do). Rechecked when the band or the switch resizes, labels
 * first, and written before paint, so the band never flashes its wrong
 * form.
 */
export function useFitBandLabels(element: HTMLElement | null): void {
  useLayoutEffect(() => {
    if (!element) return
    const switcher = element
    const band =
      switcher.closest<HTMLElement>("[data-slot=workspace-header]") ??
      switcher.parentElement
    if (!band) return
    const row = band
    // The band is one line of a fixed height: a crowded band wraps (taller
    // content) or runs past its edge.
    function crowded(): boolean {
      return (
        row.scrollWidth > row.clientWidth + 1 ||
        row.scrollHeight > row.clientHeight + 1
      )
    }
    function fit() {
      switcher.removeAttribute("data-labels")
      finishTransitions(row)
      if (crowded()) {
        switcher.setAttribute("data-labels", "icons")
        finishTransitions(row)
      }
    }
    return watchFit(fit, () => [row, switcher], switcher)
  }, [element])
}
