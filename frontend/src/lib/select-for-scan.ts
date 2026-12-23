import type { FocusEvent } from "react"

/**
 * Selects a code field's text when it takes the focus, so a handheld
 * scanner's code replaces the saved one instead of being typed into the
 * middle of it. Waits a frame: a click puts the caret down after the focus.
 */
export function selectForScan(
  event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>
): void {
  const field = event.currentTarget
  requestAnimationFrame(() => {
    if (document.activeElement === field) field.select()
  })
}
