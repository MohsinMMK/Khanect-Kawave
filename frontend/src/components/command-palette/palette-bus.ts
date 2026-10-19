/**
 * Window-event bus that lets the sidebar trigger and the Help & shortcuts
 * popper ask the palette to open. The mount owns the open state, so callers
 * outside the palette never touch it directly.
 *
 * The palette loads after the first page, so a request made before it
 * listens is held and delivered when it subscribes.
 */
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
