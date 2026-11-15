/**
 * Shared plumbing for the hooks that fit a row to its width (useFitLabels,
 * useFitStack, useFitRows, useFitRowActions): each writes a data attribute before paint
 * and checks again whenever the row resizes or its content changes.
 */

/**
 * Ends the CSS transitions under `root` at once. Buttons ease their size
 * changes, and a check halfway through one would read a row that is still
 * settling, so the switch lands at once. A box marked `data-fit-motion` (the
 * header search growing out of its icon) keeps its motion: the row checks
 * again as it resizes, so it still settles on the final width.
 */
export function finishTransitions(root: Element): void {
  if (typeof root.getAnimations !== "function") return
  for (const animation of root.getAnimations({ subtree: true })) {
    if (!(animation instanceof CSSTransition)) continue
    const target = (animation.effect as KeyframeEffect | null)?.target
    if (target?.closest("[data-fit-motion]")) continue
    animation.finish()
  }
}

/**
 * Runs `fit` now, then again when one of `resized()` changes size or
 * `content`'s children or text change (attributes are left out, so the
 * attribute `fit` writes never sets it off again). Returns the cleanup for
 * a layout effect. Without ResizeObserver (tests) it fits once.
 */
export function watchFit(
  fit: () => void,
  resized: () => readonly Element[],
  content: Element
): () => void {
  fit()
  if (typeof ResizeObserver === "undefined") return () => {}
  const resize = new ResizeObserver(fit)
  // The watched parts can change with the content, so they are re-listed.
  function watch() {
    resize.disconnect()
    for (const element of resized()) resize.observe(element)
  }
  watch()
  const mutation = new MutationObserver(() => {
    watch()
    fit()
  })
  mutation.observe(content, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  return () => {
    resize.disconnect()
    mutation.disconnect()
  }
}
