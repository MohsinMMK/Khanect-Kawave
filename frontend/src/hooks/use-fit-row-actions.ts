import { useLayoutEffect, type RefObject } from "react"

import { watchFit } from "./fit-watch"

/** Line boxes closer than this belong to the same line. */
const SAME_LINE_PX = 4

/**
 * How many lines the visible text inside `element` takes. Screen-reader-only
 * text (`sr-only`, a 1px box) sits off the value's line, so it is skipped.
 */
function textLines(element: Element): number {
  const range = document.createRange()
  if (typeof range.getClientRects !== "function") return 1
  const tops: number[] = []
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue
    const holder = node.parentElement
    if (holder && holder.getBoundingClientRect().width <= 1) continue
    range.selectNodeContents(node)
    for (const box of Array.from(range.getClientRects())) {
      if (box.width > 0) tops.push(box.top)
    }
  }
  tops.sort((a, b) => a - b)
  let lines = tops.length ? 1 : 0
  for (let index = 1; index < tops.length; index += 1) {
    if (tops[index] - tops[index - 1] > SAME_LINE_PX) lines += 1
  }
  return lines
}

/**
 * Keeps a record row's value (a mobile, an email) on one line beside its
 * label: when the value would wrap, or the row overflow, with its shortcut
 * buttons shown, the row's value cell gets `data-actions="menu"` and the
 * buttons give way to one ⋯ menu (`in-data-[actions=menu]:hidden` on the
 * buttons, `in-data-[actions=menu]:contents` on the menu). `anchor` sits
 * inside the row's `dd`, whose first child holds the value. Rechecked when
 * the row resizes or its value or buttons change, buttons first, and written
 * before paint, so the row never flashes its wrong form.
 */
export function useFitRowActions(anchor: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const cell = anchor.current?.closest("dd")
    const value = cell?.firstElementChild
    if (!cell || !value) return
    function fit() {
      if (!cell || !value) return
      cell.removeAttribute("data-actions")
      if (textLines(value) > 1 || cell.scrollWidth > cell.clientWidth + 1)
        cell.setAttribute("data-actions", "menu")
    }
    // The whole cell's content counts: a + coming or going changes the fit.
    return watchFit(fit, () => [cell], cell)
  }, [anchor])
}
