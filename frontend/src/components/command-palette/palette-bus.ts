/**
 * Window-event bus that lets the sidebar trigger and the Help & shortcuts
 * popper ask the palette to open. The mount owns the open state, so callers
 * outside the palette never touch it directly.
 *
 * The palette loads after the first page, so a request made before it
 * listens is held and delivered when it subscribes.
 */
import {
  beginKeySequence,
  consumeKeySequence,
  endKeySequence,
} from "./sequence-guard"

const OPEN_EVENT = "khanect:open-command-palette"

let listening = 0
let held: { returnFocus?: HTMLElement | null } | null = null

/** True once a palette is mounted and listening for open requests. */
export function paletteListening(): boolean {
  return listening > 0
}

export function requestPaletteOpen(returnFocus?: HTMLElement | null): void {
  if (!paletteListening()) {
    held = { returnFocus }
    return
  }
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: returnFocus }))
}

export function subscribePaletteOpen(
  listener: (returnFocus?: HTMLElement | null) => void
): () => void {
  const handler = (event: Event) =>
    listener((event as CustomEvent<HTMLElement | null | undefined>).detail)
  window.addEventListener(OPEN_EVENT, handler)
  listening += 1
  if (held) {
    const request = held
    held = null
    listener(request.returnFocus)
  }
  return () => {
    window.removeEventListener(OPEN_EVENT, handler)
    listening -= 1
  }
}

const EDITABLE_TARGET =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'

/** True when a key press lands in a field that takes typed text. */
export function inEditableField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && Boolean(target.closest(EDITABLE_TARGET))
  )
}

/**
 * A plain key press (`g`, a letter, or `/`) made before the palette
 * listens. The palette replays held presses once, in order, when it loads.
 */
export type HeldShortcutKey = {
  code: string
  key: string
  shiftKey: boolean
  target: EventTarget | null
  at: number
}

// Enough for `g` + letter or `/`; older presses are dropped.
const HELD_KEY_LIMIT = 4
// A press older than the `g` sequence window is too late to act on.
const HELD_KEY_MAX_AGE_MS = 1500

let heldKeys: HeldShortcutKey[] = []

/**
 * Holds a `g` + letter or `/` press while the palette is still loading.
 * It also starts and consumes the shared `g` sequence, so `g d` never
 * toggles the theme in that window either.
 */
export function holdShortcutKey(event: KeyboardEvent): void {
  if (paletteListening()) return
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  const letter = /^Key[A-Z]$/.test(event.code)
  if (!letter && event.key !== "/") return
  if (inEditableField(event.target)) return
  if (event.code === "KeyG") beginKeySequence()
  else if (letter) consumeKeySequence()
  else endKeySequence()
  heldKeys = [
    ...heldKeys,
    {
      code: event.code,
      key: event.key,
      shiftKey: event.shiftKey,
      target: event.target,
      at: Date.now(),
    },
  ].slice(-HELD_KEY_LIMIT)
}

/** Returns the recent held presses, oldest first, and forgets them all. */
export function takeHeldShortcutKeys(now = Date.now()): HeldShortcutKey[] {
  const fresh = heldKeys.filter(
    (press) => now - press.at <= HELD_KEY_MAX_AGE_MS
  )
  heldKeys = []
  return fresh
}
