import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react"
import { useWindowVirtualizer } from "@tanstack/react-virtual"

import type { SellVariant } from "@/lib/types"

import { SellItemCard } from "./sell-item-card"

/** Past this many cards, only the rows on screen are drawn. */
export const SELL_GRID_WINDOW_FROM = 60
/**
 * A card's narrowest width (11rem) and the gap between cards (gap-3). A
 * page narrower than two such cards (a phone) still shows two a row.
 */
const CARD_MIN = 176
const CARD_GAP = 12
const MIN_COLUMNS = 2
/** The words under a card's square photo, for the first estimate. */
const CARD_WORDS = 128

type Frame = { width: number; top: number }

/**
 * The Sell page's photo cards (owner decision, 3 Dec 2026). They fill the
 * page's width at 11rem or wider (two a row on a phone), so the grid reflows as the sidebar is
 * dragged or the cart column comes and goes. A long section ("All", a big
 * Accessories) draws only the rows on screen, so photos load as staff
 * scroll; the page itself scrolls, not the grid.
 */
export function SellCatalogGrid({
  label,
  items,
  inCart,
  busy = false,
  onPick,
}: {
  /** The section's name, for the group. */
  label: string
  items: readonly SellVariant[]
  /** Quantity of each item already in the sale, by item id. */
  inCart: ReadonlyMap<string, number>
  busy?: boolean
  onPick: (variant: SellVariant) => void
}) {
  const gridRef = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState<Frame | null>(null)
  const [, setResized] = useState(0)
  const long = items.length > SELL_GRID_WINDOW_FROM

  // Measure after every render (cheap); the update is guarded so it settles.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- measures layout after every render on purpose
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid || !long) return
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
    if (!grid || !long || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => setResized((n) => n + 1))
    observer.observe(grid)
    return () => observer.disconnect()
  }, [long])

  const windowed = long && frame !== null && frame.width > 0
  const columns = windowed
    ? Math.max(
        MIN_COLUMNS,
        Math.floor((frame.width + CARD_GAP) / (CARD_MIN + CARD_GAP))
      )
    : MIN_COLUMNS
  const rows: SellVariant[][] = []
  if (windowed)
    for (let start = 0; start < items.length; start += columns)
      rows.push(items.slice(start, start + columns))
  const cardWidth = windowed
    ? (frame.width - CARD_GAP * (columns - 1)) / columns
    : CARD_MIN
  // oxlint-disable-next-line react/incompatible-library -- the window's measurements change on scroll; this component is not memoized by design
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    enabled: windowed,
    estimateSize: () => Math.round(cardWidth + CARD_WORDS + CARD_GAP),
    getItemKey: (index) => rows[index]?.[0]?.id ?? index,
    overscan: 3,
    scrollMargin: frame?.top ?? 0,
  })

  const card = (variant: SellVariant) => (
    <SellItemCard
      key={variant.id}
      variant={variant}
      inCart={inCart.get(variant.id) ?? 0}
      onPick={onPick}
    />
  )

  if (!windowed)
    return (
      <div
        ref={gridRef}
        role="group"
        aria-label={label}
        aria-busy={busy || undefined}
        className="grid grid-cols-[repeat(auto-fill,minmax(min(11rem,calc(50%-0.375rem)),1fr))] gap-3"
      >
        {/* A long section shows its first rows until the grid is measured. */}
        {(long ? items.slice(0, SELL_GRID_WINDOW_FROM) : items).map(card)}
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
      ref={gridRef}
      role="group"
      aria-label={label}
      aria-busy={busy || undefined}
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
