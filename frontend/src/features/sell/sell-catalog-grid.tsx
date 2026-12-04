import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react"
import { useWindowVirtualizer } from "@tanstack/react-virtual"

import type { SellVariant } from "@/lib/types"

import {
  SELL_CARD_GAP,
  SELL_CARD_MIN,
  SELL_MIN_COLUMNS,
  defaultSize,
  groupSellProducts,
  sellGridColumns,
  type SellProduct,
} from "./sell-catalog"
import { SellProductCard } from "./sell-item-card"

/** The card's inner padding on each side (p-3). */
const CARD_PADDING = 12
/** The fixed parts under a card's 4:3 cover, for the first estimate. */
const CARD_BODY = 188
/** Cards drawn before the grid has measured its width. */
const FIRST_CARDS = 24

type Frame = { width: number; top: number }

/**
 * The Sell page's product cards (owner decisions, 3 and 4 Dec 2026): one
 * card per product, its sizes on the card, two to six a row as the page's
 * width allows, so the grid reflows as the sidebar is dragged or the cart
 * column comes and goes. Only the rows on screen are drawn, so photos load
 * as staff scroll; the page itself scrolls, not the grid.
 */
export function SellCatalogGrid({
  label,
  items,
  chosen,
  inSale,
  plain,
  busy = false,
  onChoose,
  onAdd,
  onStep,
}: {
  /** The section's name, for the group. */
  label: string
  items: readonly SellVariant[]
  /** The size each product's card shows, by product id. */
  chosen: ReadonlyMap<string, string>
  /** How much of each product the sale holds, by product id. */
  inSale: ReadonlyMap<string, number>
  /** Each item's plain line quantity, by item id. */
  plain: ReadonlyMap<string, string>
  busy?: boolean
  onChoose: (productId: string, variantId: string) => void
  onAdd: (variant: SellVariant) => void
  onStep: (variant: SellVariant, direction: 1 | -1) => void
}) {
  const gridRef = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState<Frame | null>(null)
  const [, setResized] = useState(0)
  const products = useMemo(() => groupSellProducts(items), [items])
  const brandShown = useMemo(
    () => new Set(items.map((item) => item.brand_name.trim())).size > 1,
    [items]
  )

  // Measure after every render (cheap); the update is guarded so it settles.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- measures layout after every render on purpose
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const rect = grid.getBoundingClientRect()
    const next = {
      width: Math.round(rect.width),
      top: Math.round(rect.top + window.scrollY),
    }
    if (!frame || frame.width !== next.width || frame.top !== next.top)
      setFrame(next)
  })
  useEffect(() => {
    const grid = gridRef.current
    if (!grid || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => setResized((n) => n + 1))
    observer.observe(grid)
    return () => observer.disconnect()
  }, [])

  const measured = frame !== null && frame.width > 0
  const columns = measured ? sellGridColumns(frame.width) : SELL_MIN_COLUMNS
  const cardWidth = measured
    ? (frame.width - SELL_CARD_GAP * (columns - 1)) / columns
    : SELL_CARD_MIN
  const rows: SellProduct[][] = []
  if (measured)
    for (let start = 0; start < products.length; start += columns)
      rows.push(products.slice(start, start + columns))
  // oxlint-disable-next-line react/incompatible-library -- the window's measurements change on scroll; this component is not memoized by design
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    enabled: measured,
    estimateSize: () =>
      Math.round((cardWidth * 3) / 4 + CARD_BODY + SELL_CARD_GAP),
    getItemKey: (index) => rows[index]?.[0]?.id ?? index,
    overscan: 3,
    scrollMargin: frame?.top ?? 0,
  })

  const card = (product: SellProduct) => {
    const chosenId = chosen.get(product.id)
    const size =
      product.sizes.find((item) => item.id === chosenId) ?? defaultSize(product)
    return (
      <SellProductCard
        key={product.id}
        product={product}
        chosen={size}
        inSale={inSale.get(product.id) ?? 0}
        quantity={plain.get(size.id) ?? null}
        width={Math.floor(cardWidth - 2 * CARD_PADDING)}
        brandShown={brandShown}
        onChoose={onChoose}
        onAdd={onAdd}
        onStep={onStep}
      />
    )
  }

  const group = {
    ref: gridRef,
    role: "group",
    "aria-label": label,
    "aria-busy": busy || undefined,
  } as const

  if (!measured)
    return (
      <div
        {...group}
        className="grid grid-cols-[repeat(auto-fill,minmax(min(10.5rem,calc(50%-0.375rem)),1fr))] gap-3"
      >
        {/* The first cards show until the grid is measured. */}
        {products.slice(0, FIRST_CARDS).map(card)}
      </div>
    )

  const drawn = virtualizer.getVirtualItems()
  const margin = frame.top
  const total = virtualizer.getTotalSize()
  const spaceBefore = drawn.length ? drawn[0].start - margin : 0
  const spaceAfter = drawn.length
    ? Math.max(0, total - (drawn[drawn.length - 1].end - margin))
    : total
  return (
    <div
      {...group}
      data-columns={columns}
      style={
        {
          "--columns": `repeat(${columns}, minmax(0, 1fr))`,
        } as CSSProperties
      }
    >
      {/* Room for the rows above and below the window, so the page keeps
          the whole section's length. */}
      <div
        aria-hidden="true"
        className="h-(--space)"
        style={{ "--space": `${spaceBefore}px` } as CSSProperties}
      />
      {drawn.map((row) => (
        <div
          key={row.key}
          data-index={row.index}
          ref={virtualizer.measureElement}
          className="grid grid-cols-(--columns) gap-3 pb-3"
        >
          {rows[row.index]?.map(card)}
        </div>
      ))}
      <div
        aria-hidden="true"
        className="h-(--space)"
        style={{ "--space": `${spaceAfter}px` } as CSSProperties}
      />
    </div>
  )
}
