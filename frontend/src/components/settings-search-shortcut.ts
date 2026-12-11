import { useEffect, type RefObject } from "react"

import { inEditableField } from "@/components/command-palette/palette-bus"

/** An open dialog, sheet or menu keeps its own keys. */
export const OPEN_OVERLAY =
  '[role="dialog"][data-open], [role="alertdialog"][data-open], [role="menu"][data-open]'

/**
 * `/` focuses the Settings panel's Quick search while the panel is open and
 * unfolded on a wide screen (owner decision, 12 Dec 2026). It listens in the
 * capture phase and marks the press handled, so the command palette's own
 * `/` (the page search) waits for the other panels. Typing in a field, an
 * open overlay and modified keys are left alone.
 */
export function useSettingsSearchShortcut(
  enabled: boolean,
  inputRef: RefObject<HTMLInputElement | null>
) {
  useEffect(() => {
    if (!enabled) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.shiftKey) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.defaultPrevented || event.isComposing) return
      if (inEditableField(event.target)) return
      if (document.querySelector(OPEN_OVERLAY)) return
      const input = inputRef.current
      if (!input || input.disabled) return
      event.preventDefault()
      input.focus()
      input.select()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [enabled, inputRef])
}
