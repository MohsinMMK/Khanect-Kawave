import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react"
import { useDefaultLayout, type LayoutStorage } from "react-resizable-panels"

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"

import { SellScrollerContext, useSellScroller } from "./sell-scroller"

/**
 * Remembers this person's cart width in the browser. Storage can be missing
 * or blocked (private windows, previews); the cart then opens at its start
 * width.
 */
const cartWidthStorage: LayoutStorage = {
  getItem(key) {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key, value) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // The cart still resizes; its width just is not remembered.
    }
  },
}

const QUIET_SCROLL =
  "no-scrollbar scroll-fade-y min-h-0 overflow-y-auto overscroll-contain"

/**
 * The cart's scroll box, 8px roomier on the top and both sides (and pulled
 * back by the same amount), so a quantity badge standing 6px out of the first
 * line's tile is not cut off by the box or its fade mask.
 */
const CART_SCROLL = `${QUIET_SCROLL} -mx-2 -mt-2 px-2 pt-2`

/**
 * The items' own controls, held at the top of the items pane while the items
 * scroll under them (owner direction, 4 Dec 2026). `head` (the search-or-scan
 * row and its status line) is held too from tablet width up; on phones it
 * scrolls away and only `children` (the section tabs with Filter, Sort and
 * View, and the brands) stay, so the cards keep most of the screen (owner
 * direction, 5 Dec 2026). `revealHead` brings a scrolled-away head back, so a
 * scan's error under the field is seen.
 *
 * The heights are written on the pane: `--sell-items-pin` (the whole block)
 * and `--sell-items-head`. The pane turns them into `--sell-items-held`, the
 * part that stays, which its scroll padding and the Keys page tabs use.
 */
export function SellItemsPin({
  head,
  revealHead = false,
  children,
}: {
  head: ReactNode
  revealHead?: boolean
  children?: ReactNode
}) {
  const scroller = useSellScroller()
  const [pin, setPin] = useState<HTMLDivElement | null>(null)
  const [headBox, setHeadBox] = useState<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (!scroller || !pin || !headBox) return
    const write = () => {
      scroller.style.setProperty("--sell-items-pin", `${pin.offsetHeight}px`)
      scroller.style.setProperty(
        "--sell-items-head",
        `${headBox.offsetHeight}px`
      )
    }
    write()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(write)
    observer.observe(pin)
    observer.observe(headBox)
    return () => {
      observer.disconnect()
      scroller.style.removeProperty("--sell-items-pin")
      scroller.style.removeProperty("--sell-items-head")
    }
  }, [scroller, pin, headBox])
  useEffect(() => {
    if (!revealHead || !scroller || !headBox) return
    const hidden =
      headBox.getBoundingClientRect().top < scroller.getBoundingClientRect().top
    if (hidden) scroller.scrollTo({ top: 0, behavior: "smooth" })
  }, [revealHead, scroller, headBox])
  return (
    <div
      ref={setPin}
      data-slot="sell-items-pin"
      // On phones the block sticks one head above the top, so the head
      // scrolls out of sight and the rest stays.
      className="sticky top-[calc(var(--sell-items-head,0px)*-1)] z-10 flex min-w-0 flex-col bg-background pb-3 md:top-0"
    >
      <div
        ref={setHeadBox}
        data-slot="sell-items-head"
        // The bottom space is part of the head, so a field's shadow leaves
        // with it when the head scrolls away on phones.
        className="flex min-w-0 flex-col pb-1"
      >
        {head}
      </div>
      <div className="flex min-w-0 flex-col gap-2 pt-1 empty:hidden">
        {children}
      </div>
    </div>
  )
}

/**
 * The sale under the Sell page's title band (owner direction, 4 Dec 2026):
 * the items and the cart, each scrolling on its own, with the cart's bar
 * fixed at the cart's bottom and never over the items.
 *
 * - Wide (`wide`): the cart sits beside the items in a pane the seller can
 *   drag wider or narrower; the width is remembered per browser. Closing the
 *   cart gives the items the whole width.
 * - Narrow: the open cart takes the place of the items; closing it brings
 *   the items back where they were.
 *
 * `top` holds the sale's notices, above both panes, so a notice that needs
 * an answer is in sight whichever pane is shown.
 */
export function SellSalePanes({
  frameRef,
  wide,
  cartShown,
  itemsKey,
  top,
  items,
  cart,
  cartBar,
}: {
  /** The panes' outer box, which the sale measures to choose `wide`. */
  frameRef?: Ref<HTMLDivElement>
  wide: boolean
  cartShown: boolean
  /** Changes with the section, search or filters: the items go back to their top. */
  itemsKey?: string
  top?: ReactNode
  items: ReactNode
  cart: ReactNode
  /** The cart's bar: the subtotal and the step's actions. */
  cartBar?: ReactNode
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const split = wide && cartShown
  const shownKey = useRef(itemsKey)
  useLayoutEffect(() => {
    if (shownKey.current === itemsKey) return
    shownKey.current = itemsKey
    if (!scroller) return
    // On phones the head has scrolled away while the section tabs stay:
    // choosing a tab keeps it away, so the tabs do not jump down.
    const phone = !window.matchMedia?.("(min-width: 48rem)")?.matches
    const head = phone
      ? Number.parseFloat(
          scroller.style.getPropertyValue("--sell-items-head")
        ) || 0
      : 0
    scroller.scrollTop = Math.min(scroller.scrollTop, head)
  }, [itemsKey, scroller])
  const layout = useDefaultLayout({
    id: "sell-cart-width",
    panelIds: split ? ["items", "cart"] : ["items"],
    onlySaveAfterUserInteractions: true,
    storage: cartWidthStorage,
  })

  const itemsPane = (
    <div
      ref={setScroller}
      data-slot="sell-items-pane"
      // The pinned controls stay sharp: only the pane's bottom edge fades.
      // `--sell-items-held`: the pinned part still in sight (see SellItemsPin).
      className={`${QUIET_SCROLL} h-full scroll-pt-(--sell-items-held) pb-6 [--scroll-fade-t-size:0px] [--sell-items-held:calc(var(--sell-items-pin)-var(--sell-items-head))] md:[--sell-items-held:var(--sell-items-pin)]`}
    >
      {items}
    </div>
  )
  const cartPane = (
    <section
      aria-label="Cart"
      data-slot="sell-cart-pane"
      // The cart's 20px top (owner direction, 11 Dec 2026): the 16px above
      // the panes plus 4px here.
      className="flex h-full min-h-0 min-w-0 flex-col pt-1"
    >
      <div
        className={
          cartBar
            ? // The bar's fade covers the pane's foot: no mask fade of its own.
              `${CART_SCROLL} flex-1 pb-6 [--scroll-fade-b-size:0px]`
            : `${CART_SCROLL} flex-1 pb-4`
        }
      >
        {cart}
      </div>
      {cartBar ? (
        <div
          data-slot="sell-cart-bar"
          className="fade-bar shrink-0 bg-background py-4"
        >
          {cartBar}
        </div>
      ) : null}
    </section>
  )

  return (
    <SellScrollerContext.Provider value={scroller}>
      <div
        ref={frameRef}
        data-slot="sell-sale"
        data-cart-beside={split || undefined}
        data-cart-shown={cartShown || undefined}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <div className="flex flex-col gap-4 pb-4 empty:hidden">{top}</div>
        {wide ? (
          <ResizablePanelGroup
            orientation="horizontal"
            defaultLayout={layout.defaultLayout}
            onLayoutChanged={layout.onLayoutChanged}
            // Up to the title band, so the line between the panes meets it;
            // each pane keeps the space above it.
            className="-mt-4 min-h-0 min-w-0 flex-1"
          >
            <ResizablePanel id="items" minSize="22rem">
              <div className="h-full pt-4">{itemsPane}</div>
            </ResizablePanel>
            {split ? (
              <>
                <ResizableHandle
                  withHandle
                  aria-label="Resize the cart"
                  className="ms-3 me-4"
                />
                <ResizablePanel
                  id="cart"
                  defaultSize="22rem"
                  minSize="18rem"
                  maxSize="60%"
                  // The cart scrolls in its own box, which is a little
                  // wider than this pane (see CART_SCROLL).
                  className="overflow-clip!"
                >
                  <div className="h-full pt-4">{cartPane}</div>
                </ResizablePanel>
              </>
            ) : null}
          </ResizablePanelGroup>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* Kept while the cart is open, so the seller comes back to
                the same items. */}
            <div hidden={cartShown} className="min-h-0 flex-1">
              {itemsPane}
            </div>
            {cartShown ? cartPane : null}
          </div>
        )}
      </div>
    </SellScrollerContext.Provider>
  )
}
