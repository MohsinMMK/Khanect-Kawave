/**
 * Window-event bus that lets the command palette open the Getting started
 * guide, which the sidebar owns so it outlives the phone sheet closing.
 */
const OPEN_EVENT = "khanect:open-getting-started"

export function requestGettingStarted(): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT))
}

export function subscribeGettingStarted(listener: () => void): () => void {
  window.addEventListener(OPEN_EVENT, listener)
  return () => window.removeEventListener(OPEN_EVENT, listener)
}
