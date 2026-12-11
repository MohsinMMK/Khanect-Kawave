import type { IconSvgElement } from "@hugeicons/react"

/** One choice a cart line can change in place, such as Size or Color. */
export type CartLineChoice = {
  /** The row's name: "Size", "Color". */
  name: string
  /** The chosen item's id. */
  value: string
  options: readonly { value: string; label: string }[]
}

/**
 * What the shop knows about a cart line beyond the line itself, for its card
 * in the cart. Everything is optional: a line nobody knows more about shows
 * its own name, amount and price.
 */
export type CartLineFacts = {
  /** Stands in for a photo: the item's section, a hotel's room. */
  icon?: IconSvgElement
  /** The name shown, when the line's own label also holds its size. */
  title?: string
  /** Short facts for the muted line under the name: the size, the nights. */
  details?: readonly string[]
  /** Where the line stands now: in the kitchen, ready, or nearly sold out. */
  status?: { tone: "warning" | "success"; text: string }
  /** Sizes and other variations, each its own item, changed in place. */
  choices?: readonly CartLineChoice[]
  /** A hotel bill's nights: the guest's dates, and the way to the stay. */
  stay?: { text: string; onOpen: () => void }
}
