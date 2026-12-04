import {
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

import { SellScrollerContext } from "./sell-scroller"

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
    if (scroller) scroller.scrollTop = 0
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
      className={`${QUIET_SCROLL} h-full pb-6`}
    >
      {items}
    </div>
  )
  const cartPane = (
    <section
      aria-label="Cart"
      data-slot="sell-cart-pane"
      className="flex h-full min-h-0 min-w-0 flex-col"
    >
      <div className={`${QUIET_SCROLL} flex-1 pb-4`}>{cart}</div>
      {cartBar ? (
        <div
          data-slot="sell-cart-bar"
          className="shrink-0 border-t border-border bg-background py-3"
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
            className="min-h-0 min-w-0 flex-1"
          >
            <ResizablePanel id="items" minSize="22rem">
              {itemsPane}
            </ResizablePanel>
            {split ? (
              <>
                <ResizableHandle
                  withHandle
                  aria-label="Resize the cart"
                  className="mx-3"
                />
                <ResizablePanel
                  id="cart"
                  defaultSize="22rem"
                  minSize="18rem"
                  maxSize="60%"
                >
                  {cartPane}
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
