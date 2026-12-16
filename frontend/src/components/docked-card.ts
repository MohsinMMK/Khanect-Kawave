/**
 * The card of a panel docked beside the page (an agent's chat): the page
 * card's twin after an 8px gutter, with the same radius, surface and margins.
 * It sits over the layer Base UI puts under an open sheet, and under every
 * sheet and dialog.
 */
export const DOCKED_CARD =
  "no-print fixed inset-y-2 end-2 z-40 flex w-(--app-aside-width) flex-col overflow-hidden rounded-xl bg-background"
