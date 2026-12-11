import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react"
import { useVirtualizer } from "@tanstack/react-virtual"

import { useLanguage } from "@/lib/i18n/i18n"
import type { SellVariant } from "@/lib/types"

import {
  SELL_CARD_GAP,
  SELL_CARD_MIN,
  SELL_MIN_COLUMNS,
  defaultSize,
  groupSellProducts,
  sellCardNames,
  sellGridColumns,
  type SellProduct,
} from "./sell-catalog"
import {
  SELL_ROW_WIDE,
  SellProductCard,
  type SellAddons,
  type SellLayout,
  type SellSizeRows,
} from "./sell-item-card"
import { pickersFit, variationPickers } from "./sell-variations"
import { useSellScroller } from "./sell-scroller"

/** The card's inner padding on each side (p-3). */
const CARD_PADDING = 12
/** The fixed parts under a card's 4:3 cover, for the first estimate. */
const CARD_BODY = 190
/** The card's quiet line above its name (h-4 and mb-1). */
const META_ROW = 20
/** A list row's inner padding on each side (p-2). */
const ROW_PADDING = 8
/** A list row's height, one line or with its controls under it. */
const ROW_HEIGHT = { wide: 64, narrow: 106 } as const
/** Cards drawn before the grid has measured its width. */
const FIRST_CARDS = 24

type Frame = { width: number; top: number }

/**
 * The Sell page's cards (owner decisions, 3 and 4 Dec 2026): two to six a
 * row as the page's width allows, so the grid reflows as the sidebar is
 * dragged or the cart pane opens, closes or is resized. Only the rows in
 * sight are drawn, so photos load as staff scroll; the rows scroll in the
 * Sell items pane, not the grid or the window. An open add-on panel spans the whole width under its card's row and
 * pushes the rows below it down; it is part of that row, so the row is
 * measured with it. Products and quick keys share it. In List it is one
 * column of short rows, and a panel opens under its row.
 */
export function SellCardGrid<Entry>({
  label,
  entries,
  idOf,
  layout = "gallery",
  busy = false,
  openId = null,
  metaRow = true,
  renderCard,
  renderPanel,
}: {
  /** The section's or key page's name, for the group. */
  label: string
  entries: readonly Entry[]
  /** Each card's id, unique in the grid. */
  idOf: (entry: Entry) => string
  layout?: SellLayout
  busy?: boolean
  /** The card whose add-on panel is open. */
  openId?: string | null
  /** Whether the cards keep their quiet line, for the first estimate. */
  metaRow?: boolean
  /** A card or row, for its inner width. */
  renderCard: (entry: Entry, width: number) => ReactNode
  /** The open panel, for the row's width. */
  renderPanel?: (entry: Entry, width: number) => ReactNode
}) {
  const gridRef = useRef<HTMLDivElement>(null)
  const scroller = useSellScroller()
  const [frame, setFrame] = useState<Frame | null>(null)
  const [, setResized] = useState(0)

  // Measure after every render (cheap); the update is guarded so it settles.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- measures layout after every render on purpose
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid || !scroller) return
    const rect = grid.getBoundingClientRect()
    // The grid's place in the items pane's scrolled content.
    const next = {
      width: Math.round(rect.width),
      top: Math.round(
        rect.top - scroller.getBoundingClientRect().top + scroller.scrollTop
      ),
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

  const measured = scroller !== null && frame !== null && frame.width > 0
  const list = layout === "list"
  const columns = list
    ? 1
    : measured
      ? sellGridColumns(frame.width)
      : SELL_MIN_COLUMNS
  const cardWidth = measured
    ? (frame.width - SELL_CARD_GAP * (columns - 1)) / columns
    : SELL_CARD_MIN
  const innerWidth = Math.floor(
    list ? cardWidth - 2 * ROW_PADDING : cardWidth - 2 * CARD_PADDING
  )
  const rows: Entry[][] = []
  if (measured)
    for (let start = 0; start < entries.length; start += columns)
      rows.push(entries.slice(start, start + columns))
  // oxlint-disable-next-line react/incompatible-library -- the pane's measurements change on scroll; this component is not memoized by design
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: measured,
    getScrollElement: () => scroller,
    estimateSize: () =>
      list
        ? (innerWidth >= SELL_ROW_WIDE ? ROW_HEIGHT.wide : ROW_HEIGHT.narrow) +
          SELL_CARD_GAP
        : Math.round(
            (cardWidth * 3) / 4 +
              CARD_BODY -
              (metaRow ? 0 : META_ROW) +
              SELL_CARD_GAP
          ),
    getItemKey: (index) => {
      const first = rows[index]?.[0]
      return first === undefined ? index : idOf(first)
    },
    overscan: 3,
    scrollMargin: frame?.top ?? 0,
  })

  const card = (entry: Entry) => (
    <Fragment key={idOf(entry)}>{renderCard(entry, innerWidth)}</Fragment>
  )
  // The open panel, across the whole row, after the cards it belongs to.
  const panel = (entry: Entry) => {
    const id = idOf(entry)
    return openId === id && renderPanel ? (
      <div key={`panel-${id}`} className="col-span-full">
        {renderPanel(entry, frame?.width ?? 0)}
      </div>
    ) : null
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
        className={
          list
            ? "grid grid-cols-1 gap-3"
            : "grid grid-flow-dense grid-cols-[repeat(auto-fill,minmax(min(10.5rem,calc(50%-0.375rem)),1fr))] gap-3"
        }
      >
        {/* The first cards show until the grid is measured; an open panel
            follows its card, and the cards after it fill the row first. */}
        {entries
          .slice(0, FIRST_CARDS)
          .flatMap((entry) => [card(entry), panel(entry)])}
      </div>
    )

  const drawn = virtualizer.getVirtualItems()
  const margin = frame?.top ?? 0
  const total = virtualizer.getTotalSize()
  const spaceBefore = drawn.length ? drawn[0].start - margin : 0
  const spaceAfter = drawn.length
    ? Math.max(0, total - (drawn[drawn.length - 1].end - margin))
    : total
  return (
    <div
      {...group}
      data-columns={columns}
      data-layout={layout}
      style={
        {
          "--columns": `repeat(${columns}, minmax(0, 1fr))`,
        } as CSSProperties
      }
    >
      {/* Room for the rows above and below the ones drawn, so the pane
          keeps the whole section's length. */}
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
          {rows[row.index]?.map(panel)}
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

/**
 * The Sell page's product cards: one card per product, its sizes on the
 * card (owner decision, 4 Dec 2026), on the shared card grid.
 */
export function SellCatalogGrid({
  label,
  items,
  chosen,
  inSale,
  plain,
  busy = false,
  layout = "gallery",
  addons,
  openProduct = null,
  renderPanel,
  onChoose,
  onAdd,
  onStep,
  onAddons,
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
  layout?: SellLayout
  /** Products with add-ons, by product id. */
  addons?: ReadonlyMap<string, Exclude<SellAddons, "none">>
  /** The product whose add-on panel is open. */
  openProduct?: string | null
  /** The open panel, for the product's chosen size and the row's width. */
  renderPanel?: (
    product: SellProduct,
    chosen: SellVariant,
    width: number
  ) => ReactNode
  onChoose: (productId: string, variantId: string) => void
  onAdd: (variant: SellVariant) => void
  onStep: (variant: SellVariant, direction: 1 | -1) => void
  onAddons?: (productId: string) => void
}) {
  const language = useLanguage()
  const products = useMemo(() => groupSellProducts(items), [items])
  const brandShown = useMemo(
    () => new Set(items.map((item) => item.brand_name.trim())).size > 1,
    [items]
  )
  // The most pickers any card has; every card keeps their lines.
  const pickers = useMemo(
    () =>
      Math.max(
        1,
        ...products.map(
          (product) => variationPickers(product, product.sizes[0])?.length ?? 0
        )
      ) as SellSizeRows,
    [products]
  )
  // A product's names and brand are the same in each size.
  const metaRow = useMemo(
    () =>
      items.some(
        (item) =>
          sellCardNames({
            productName: item.product_name,
            localName: item.local_name,
            brand: brandShown ? item.brand_name.trim() : "",
            language,
          }).meta !== ""
      ),
    [items, brandShown, language]
  )
  const sizeOf = (product: SellProduct) => {
    const chosenId = chosen.get(product.id)
    return (
      product.sizes.find((item) => item.id === chosenId) ?? defaultSize(product)
    )
  }
  return (
    <SellCardGrid
      label={label}
      entries={products}
      idOf={productId}
      layout={layout}
      busy={busy}
      openId={openProduct}
      metaRow={metaRow}
      renderCard={(product, width) => {
        const size = sizeOf(product)
        return (
          <SellProductCard
            product={product}
            chosen={size}
            inSale={inSale.get(product.id) ?? 0}
            quantity={plain.get(size.id) ?? null}
            width={width}
            sizeRows={pickersFit(pickers, width) ? 1 : pickers}
            brandShown={brandShown}
            language={language}
            metaRow={metaRow}
            addons={addons?.get(product.id) ?? "none"}
            open={openProduct === product.id}
            layout={layout}
            onChoose={onChoose}
            onAdd={onAdd}
            onStep={onStep}
            onAddons={onAddons}
          />
        )
      }}
      renderPanel={
        renderPanel
          ? (product, width) => renderPanel(product, sizeOf(product), width)
          : undefined
      }
    />
  )
}

const productId = (product: SellProduct) => product.id
