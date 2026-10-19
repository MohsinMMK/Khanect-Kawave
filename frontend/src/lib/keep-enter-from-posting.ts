import type { KeyboardEvent } from "react"

/**
 * `FormSheet` renders a real form, so Enter in a field would post it.
 * Scanners end every read with Enter: in a posting sheet Enter in a field
 * does nothing and only the footer button posts.
 */
export function keepEnterFromPosting(event: KeyboardEvent) {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement)
    event.preventDefault()
}
