/** The element `qa/prerender.ts` writes the ready-made page into. */
export const PRERENDERED_ID = "prerendered"

function heroEntrance(element: Element): Animation[] {
  return (element.getAnimations?.({ subtree: true }) ?? []).filter(
    (animation) =>
      animation instanceof CSSAnimation &&
      animation.animationName.startsWith("hero-")
  )
}

/** The live page's twin of what has keyboard focus: both list the same controls. */
function focusedTwin(ready: Element, live: Element): HTMLElement | undefined {
  const controls = "a[href], button"
  const index = [...ready.querySelectorAll(controls)].indexOf(
    document.activeElement as Element
  )
  return index < 0
    ? undefined
    : live.querySelectorAll<HTMLElement>(controls)[index]
}

/**
 * Swaps the ready-made public page for the live one, which has been drawn out
 * of sight behind it (`index.css`). The hero's entrance plays once, so the
 * live page picks it up at the moment the ready-made page had reached.
 */
export function removePrerenderedPage() {
  const ready = document.getElementById(PRERENDERED_ID)
  if (!ready) return
  const reached = heroEntrance(ready)[0]?.currentTime ?? null
  const live = document.getElementById("root")
  const focused = live ? focusedTwin(ready, live) : undefined
  ready.remove()
  focused?.focus({ preventScroll: true })
  if (!live || reached === null) return
  for (const animation of heroEntrance(live)) animation.currentTime = reached
}
