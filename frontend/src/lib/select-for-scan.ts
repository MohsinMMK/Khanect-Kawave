import type { FocusEvent, KeyboardEvent } from "react"

/** The field that had the caret when the person left the window. */
let left: Element | null = null
window.addEventListener("blur", () => {
  left = document.activeElement
})

/**
 * Selects a code field's text when it takes the focus, so a handheld
 * scanner's code replaces the saved one instead of being typed into the
 * middle of it. Waits a frame: a click puts the caret down after the focus.
 * Coming back to the window gives the field its focus again too; a code half
 * typed there keeps its caret.
 */
export function selectForScan(
  event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>
): void {
  const field = event.currentTarget
  const returned = left === field
  left = null
  if (returned) return
  requestAnimationFrame(() => {
    if (document.activeElement === field) field.select()
  })
}

/**
 * A scanner ends with Enter, which must not save the form around the field;
 * the code is selected instead, so the next scan replaces it rather than
 * adding to it. An Enter that only confirms composed text is left alone.
 */
export function selectAfterScan(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return
  event.preventDefault()
  event.currentTarget.select()
}
