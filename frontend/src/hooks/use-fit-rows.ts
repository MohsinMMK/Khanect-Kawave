import { useLayoutEffect } from "react"

import { finishTransitions, watchFit } from "./fit-watch"

/** The wrapped row's forms, from roomiest to tightest. */
const STEPS: readonly { labels?: "icons"; picker?: "icon"; rows: number }[] = [
  { rows: 1 },
  { picker: "icon", rows: 1 },
  { rows: 2 },
  { picker: "icon", rows: 2 },
  { labels: "icons", picker: "icon", rows: 2 },
]

/**
 * Keeps a wrapping row of labelled chips (a full record page's actions) on
 * as few lines as it can, never more than two: one line with every label;
 * else one line with the + picker as its icon alone
 * (`in-data-[picker=icon]:hidden` on its label); else two lines the same
 * way; only then icons alone (`data-labels="icons"`). With `keepLabels` the
 * icons step is skipped and the row takes a third line instead. Rechecked
 * when the row resizes or its chips change, roomiest form first, and written
 * before paint, so the row never flashes its wrong form.
 */
export function useFitRows(
  element: HTMLElement | null,
  { keepLabels = false }: { keepLabels?: boolean } = {}
): void {
  useLayoutEffect(() => {
    if (!element) return
    const row = element
    const steps = keepLabels ? STEPS.filter((step) => !step.labels) : STEPS
    function lines(): number {
      const tops = new Set<number>()
      for (const child of Array.from(row.children)) {
        const box = child.getBoundingClientRect()
        if (box.width > 0) tops.add(Math.round(box.top))
      }
      return tops.size
    }
    function apply(step: (typeof STEPS)[number]) {
      if (step.labels) row.setAttribute("data-labels", step.labels)
      else row.removeAttribute("data-labels")
      if (step.picker) row.setAttribute("data-picker", step.picker)
      else row.removeAttribute("data-picker")
      finishTransitions(row)
    }
    function fit() {
      for (const step of steps) {
        apply(step)
        if (lines() <= step.rows) return
      }
    }
    return watchFit(fit, () => [row], row)
  }, [element, keepLabels])
}
