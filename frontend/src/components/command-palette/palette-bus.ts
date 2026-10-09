/**
 * Window-event bus that lets the sidebar trigger and the Help & shortcuts
 * popper ask the palette to open. The mount owns the open state, so callers
 * outside the palette never touch it directly.
 */
const OPEN_EVENT = "khanect:open-command-palette"

export function requestPaletteOpen(): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT))
}

export function subscribePaletteOpen(listener: () => void): () => void {
  const handler = () => listener()
  window.addEventListener(OPEN_EVENT, handler)
  return () => window.removeEventListener(OPEN_EVENT, handler)
}
