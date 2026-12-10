import { type CartLineOption } from "./item-options"

/** What the seller hears and sees once an item is in the cart. */
export const ADDED_ITEM_MESSAGE =
  "Added to cart. Add the next item, or open the cart to continue."

/** A form for entering an item by hand: a device, a counted item, a service. */
export type SaleEntryKind = "device" | "accessory" | "service"
/** What the items side shows: a form, the quick keys or the cards. */
export type SellItemTab = SaleEntryKind | "keys" | "catalog"
/**
 * Add-ons already chosen (none for a card's plain Add) and how many to add,
 * so adding asks nothing more unless the menu now needs a choice.
 */
export type QuickKeyPreset = { options: CartLineOption[]; quantity?: string }
export type SaleEntry = {
  kind: SaleEntryKind
  /** A device item whose card was tapped: the form lists only its units. */
  unitsOf?: { id: string; title: string }
}
