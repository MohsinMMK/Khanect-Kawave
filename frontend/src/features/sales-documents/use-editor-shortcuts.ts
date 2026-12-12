import { useEffect, useRef, type RefObject } from "react"

/**
 * Keyboard shortcuts shared by the invoice and quote editors:
 * - `/` focuses the item search when focus is not in a text field;
 * - Ctrl/Cmd+K opens the shell command palette, including in editors;
 * - Ctrl/Cmd+Enter runs the primary action when it is enabled;
 * - Ctrl/Cmd+S saves now instead of opening the browser's save dialog.
 * Escape in the item search clears it (installed Combobox behaviour).
 *
 * Shortcuts pause while a dialog, sheet or drawer is open so they never act
 * behind an overlay. They avoid the shell's own shortcuts: Alt+N (New sale),
 * Ctrl/Cmd+B (sidebar) and D (theme) are left untouched.
 */
type EditorShortcutHandlers = {
  /** Element containing the item search input. */
  searchRegion: RefObject<HTMLElement | null>
  /** Primary action; called only when `primaryEnabled`. */
  onPrimary: () => void
  primaryEnabled: boolean
  /** Saves pending edits now. */
  onSave: () => void
  /** False pauses every shortcut (for example while posting). */
  enabled?: boolean
}

const TEXT_TARGET =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'

const OPEN_OVERLAY =
  '[role="dialog"][data-open], [role="alertdialog"][data-open]'

function inTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest(TEXT_TARGET))
}

/** Focuses (and selects) the item search input inside `region`. */
export function focusItemSearch(region: HTMLElement | null): boolean {
  const input = region?.querySelector<HTMLInputElement>("input")
  if (!input || input.disabled) return false
  input.focus()
  input.select()
  return true
}

/** True on Apple platforms, where the shortcut modifier is ⌘. */
export function usesCommandKey(): boolean {
  if (typeof navigator === "undefined") return false
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ??
    navigator.platform ??
    ""
  return /mac|iphone|ipad|ipod/i.test(platform)
}

export function useEditorShortcuts(handlers: EditorShortcutHandlers) {
  const latest = useRef(handlers)
  useEffect(() => {
    latest.current = handlers
  })

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const current = latest.current
      if (event.isComposing) return
      const enabled = current.enabled !== false
      const modifier =
        (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
      // Browser autofill fires keydown events without a key.
      const key = event.key?.toLowerCase() ?? ""
      const overlayOpen = Boolean(document.querySelector(OPEN_OVERLAY))

      if (modifier && key === "s") {
        // Never open the browser's Save page dialog over the editor.
        event.preventDefault()
        if (enabled && !event.repeat && !overlayOpen) current.onSave()
        return
      }
      if (!enabled || overlayOpen || event.defaultPrevented) return
      if (modifier && key === "k") {
        if (focusItemSearch(current.searchRegion.current))
          event.preventDefault()
        return
      }
      if (modifier && event.key === "Enter") {
        event.preventDefault()
        if (!event.repeat && current.primaryEnabled) current.onPrimary()
        return
      }
      if (
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !inTextField(event.target)
      ) {
        if (focusItemSearch(current.searchRegion.current))
          event.preventDefault()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])
}
