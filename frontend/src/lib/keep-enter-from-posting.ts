import type { KeyboardEvent } from "react"

const keptFromPosting = new WeakSet<Event>()

/**
 * `FormSheet` renders a real form, so Enter in a field would post it.
 * Scanners end every read with Enter: in a posting sheet Enter in a field
 * does nothing and only the footer button posts.
 */
export function keepEnterFromPosting(event: KeyboardEvent) {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
    event.preventDefault()
    keptFromPosting.add(event.nativeEvent)
  }
}

/**
 * Whether a posting sheet kept this Enter from posting. The sheet hears
 * the key after the field does, so a field that submits its form itself
 * asks once the key has finished going up the page.
 */
export function enterKeptFromPosting(event: Event) {
  return keptFromPosting.has(event)
}
