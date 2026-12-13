import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react"
import {
  ArrowDown01Icon,
  Copy01Icon,
  Delete02Icon,
  DragDropVerticalIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { useDirection } from "@/components/ui/direction"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useT } from "@/lib/i18n/i18n"

import { DashboardCardBody } from "./dashboard-cards"
import { CardChromeContext } from "./dashboard-chrome"
import { cardDefinition } from "./dashboard-catalogue"
import {
  CARD_MAX_HEIGHT,
  CARD_MAX_WIDTH,
  CARD_MIN_HEIGHT,
  CARD_MIN_WIDTH,
  CARD_SIZES,
  DASHBOARD_MAX_CARDS,
  GRID_COLUMNS,
  duplicateCard,
  moveCard,
  removeCard,
  resizeCard,
  setCardPeriod,
  sizeId,
  sizeName,
  type Dashboard,
  type DashboardCard,
} from "./dashboard-layout"

/** One grid row (DESIGN.md Layout: 56px rows, 12px apart). */
const ROW_PX = 56
const GAP_PX = 12

type Drag = { id: string; overId: string | null }
type Resize = {
  id: string
  startX: number
  startY: number
  w: number
  h: number
  column: number
}

/**
 * The cards of one dashboard on a 12-column grid (docs/workspaces.md
 * "Dashboard"). From a 48rem-wide page each card sits at its packed place
 * and size; narrower, figures go two to a row and every other card takes
 * the full width, in the same reading order.
 *
 * In edit mode each card shows its bar: a handle that moves the card by
 * dragging, or with the arrow keys (Shift and the arrows resize it), the
 * size menu, Duplicate and Remove. The card's end corner can be dragged to
 * resize it. Every change is announced for screen readers.
 */
export function DashboardGrid({
  dashboard,
  editing,
  onChange,
  onAnnounce,
}: {
  dashboard: Dashboard
  editing: boolean
  onChange: (change: (dashboard: Dashboard) => Dashboard) => void
  onAnnounce: (message: string) => void
}) {
  const t = useT()
  const rtl = useDirection() === "rtl"
  const grid = useRef<HTMLDivElement | null>(null)
  const handles = useRef(new Map<string, HTMLButtonElement>())
  const [drag, setDrag] = useState<Drag | null>(null)
  const [resize, setResize] = useState<Resize | null>(null)
  const [preview, setPreview] = useState<{
    id: string
    w: number
    h: number
  } | null>(null)
  // A card whose handle takes the focus once the grid has re-rendered.
  const focusNext = useRef<string | null>(null)
  const setFocusId = (id: string) => {
    focusNext.current = id
  }
  const cards = dashboard.cards
  const title = (card: DashboardCard) => t(cardDefinition(card.kind).title)

  // A moved card's handle keeps the focus after the grid re-renders.
  useEffect(() => {
    if (!focusNext.current) return
    handles.current.get(focusNext.current)?.focus()
    focusNext.current = null
  }, [cards])

  const move = (card: DashboardCard, index: number) => {
    const to = Math.min(cards.length - 1, Math.max(0, index))
    if (to === cards.indexOf(card)) return
    onChange((current) => moveCard(current, card.id, to))
    setFocusId(card.id)
    onAnnounce(
      t("dashboard.moved", {
        title: title(card),
        place: String(to + 1),
        count: String(cards.length),
      })
    )
  }

  /** A preset's name, or the dimensions for a custom size, so each
   * keyboard resize step is spoken and the size button keeps the size. */
  const sizeText = (size: { w: number; h: number }) => {
    const key = sizeName(size)
    return key === "dashboard.size.custom"
      ? t("dashboard.size.customOf", { w: String(size.w), h: String(size.h) })
      : t(key)
  }

  const sizeTo = (card: DashboardCard, w: number, h: number) => {
    const next = {
      w: Math.min(CARD_MAX_WIDTH, Math.max(CARD_MIN_WIDTH, w)),
      h: Math.min(CARD_MAX_HEIGHT, Math.max(CARD_MIN_HEIGHT, h)),
    }
    if (next.w === card.w && next.h === card.h) return
    onChange((current) => resizeCard(current, card.id, next))
    onAnnounce(
      t("dashboard.resized", { title: title(card), size: sizeText(next) })
    )
  }

  const keyMove = (card: DashboardCard, event: KeyboardEvent) => {
    const index = cards.indexOf(card)
    const forward = rtl ? "ArrowLeft" : "ArrowRight"
    const back = rtl ? "ArrowRight" : "ArrowLeft"
    if (event.shiftKey) {
      const change: Record<string, [number, number]> = {
        [forward]: [1, 0],
        [back]: [-1, 0],
        ArrowDown: [0, 1],
        ArrowUp: [0, -1],
      }
      const step = change[event.key]
      if (!step) return
      event.preventDefault()
      sizeTo(card, card.w + step[0], card.h + step[1])
      return
    }
    const steps: Record<string, number> = {
      [forward]: 1,
      ArrowDown: 1,
      [back]: -1,
      ArrowUp: -1,
    }
    if (event.key === "Home") {
      event.preventDefault()
      move(card, 0)
    } else if (event.key === "End") {
      event.preventDefault()
      move(card, cards.length - 1)
    } else if (steps[event.key]) {
      event.preventDefault()
      move(card, index + steps[event.key]!)
    }
  }

  /* Pointer drag by the handle: the card under the pointer is where it lands. */
  const cardAt = (event: PointerEvent) =>
    (
      document
        .elementFromPoint?.(event.clientX, event.clientY)
        ?.closest("[data-card-id]") as HTMLElement | null
    )?.dataset.cardId ?? null

  const dragStart = (card: DashboardCard, event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDrag({ id: card.id, overId: null })
  }
  const dragMove = (event: PointerEvent) => {
    if (!drag) return
    const overId = cardAt(event)
    if (overId !== drag.overId) setDrag({ ...drag, overId })
  }
  const dragEnd = (card: DashboardCard) => {
    if (drag?.overId && drag.overId !== card.id) {
      const target = cards.findIndex((other) => other.id === drag.overId)
      if (target >= 0) move(card, target)
    }
    setDrag(null)
  }

  /* Resize by the card's end corner, in whole columns and rows. */
  const resizeStart = (
    card: DashboardCard,
    event: PointerEvent<HTMLElement>
  ) => {
    if (event.button !== 0 || !grid.current) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const width = grid.current.getBoundingClientRect().width
    setResize({
      id: card.id,
      startX: event.clientX,
      startY: event.clientY,
      w: card.w,
      h: card.h,
      column: (width + GAP_PX) / GRID_COLUMNS,
    })
    setPreview({ id: card.id, w: card.w, h: card.h })
  }
  const resizeMove = (event: PointerEvent) => {
    if (!resize) return
    const dx = (event.clientX - resize.startX) * (rtl ? -1 : 1)
    const dy = event.clientY - resize.startY
    const w = Math.min(
      CARD_MAX_WIDTH,
      Math.max(CARD_MIN_WIDTH, resize.w + Math.round(dx / resize.column))
    )
    const h = Math.min(
      CARD_MAX_HEIGHT,
      Math.max(CARD_MIN_HEIGHT, resize.h + Math.round(dy / (ROW_PX + GAP_PX)))
    )
    if (!preview || preview.w !== w || preview.h !== h)
      setPreview({ id: resize.id, w, h })
  }
  const resizeEnd = (card: DashboardCard) => {
    if (preview) sizeTo(card, preview.w, preview.h)
    setResize(null)
    setPreview(null)
  }

  const full = cards.length >= DASHBOARD_MAX_CARDS

  return (
    <div className="@container/dashboard">
      <div
        ref={grid}
        data-slot="dashboard-grid"
        className="grid grid-cols-2 gap-3 @3xl/dashboard:auto-rows-14 @3xl/dashboard:grid-cols-12"
      >
        {cards.map((card, index) => {
          const definition = cardDefinition(card.kind)
          const name = title(card)
          const size = preview?.id === card.id ? preview : card
          const editBar = editing ? (
            <div
              role="toolbar"
              aria-label={t("dashboard.cardBar", { title: name })}
              className="flex shrink-0 items-center gap-1 rounded-full bg-muted p-1"
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      ref={(element: HTMLButtonElement | null) => {
                        if (element) handles.current.set(card.id, element)
                        else handles.current.delete(card.id)
                      }}
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("dashboard.move", { title: name })}
                      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight"
                      className="cursor-grab touch-none active:cursor-grabbing"
                      onKeyDown={(event) => keyMove(card, event)}
                      onPointerDown={(event) => dragStart(card, event)}
                      onPointerMove={dragMove}
                      onPointerUp={() => dragEnd(card)}
                      onPointerCancel={() => setDrag(null)}
                    />
                  }
                >
                  <HugeiconsIcon
                    icon={DragDropVerticalIcon}
                    aria-hidden="true"
                  />
                </TooltipTrigger>
                <TooltipContent>
                  {t("dashboard.move", { title: name })}
                </TooltipContent>
              </Tooltip>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={t("dashboard.size", {
                        title: name,
                        size: sizeText(card),
                      })}
                    />
                  }
                >
                  <span>{sizeText(card)}</span>
                  <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" width="auto">
                  <DropdownMenuRadioGroup
                    value={sizeId(card)}
                    onValueChange={(value: string) => {
                      const chosen = CARD_SIZES.find(
                        (option) => sizeId(option) === value
                      )
                      if (chosen) sizeTo(card, chosen.w, chosen.h)
                    }}
                  >
                    {CARD_SIZES.map((option) => (
                      <DropdownMenuRadioItem
                        key={sizeId(option)}
                        value={sizeId(option)}
                      >
                        {t(sizeName(option))}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={full}
                      aria-label={t("dashboard.duplicateCard", { title: name })}
                      onClick={() => {
                        onChange((current) => duplicateCard(current, card.id))
                        onAnnounce(t("dashboard.added", { title: name }))
                      }}
                    />
                  }
                >
                  <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
                </TooltipTrigger>
                <TooltipContent>
                  {full
                    ? t("dashboard.limitCards", {
                        count: String(DASHBOARD_MAX_CARDS),
                      })
                    : t("dashboard.duplicateCard", { title: name })}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("dashboard.removeCard", { title: name })}
                      onClick={() => {
                        const next = cards[index + 1] ?? cards[index - 1]
                        onChange((current) => removeCard(current, card.id))
                        onAnnounce(t("dashboard.removed", { title: name }))
                        if (next) setFocusId(next.id)
                      }}
                    />
                  }
                >
                  <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                </TooltipTrigger>
                <TooltipContent>
                  {t("dashboard.removeCard", { title: name })}
                </TooltipContent>
              </Tooltip>
            </div>
          ) : null
          return (
            <RecordPanel
              key={card.id}
              render={<section aria-label={name} />}
              data-card-id={card.id}
              data-editing={editing || undefined}
              data-dragging={drag?.id === card.id || undefined}
              data-over={
                (drag && drag.overId === card.id && drag.id !== card.id) ||
                undefined
              }
              variant="outline"
              interactive="arrange"
              className={cn(
                "relative flex min-h-0 flex-col",
                definition.group === "figure" ? "col-span-1" : "col-span-2",
                "@3xl/dashboard:col-span-(--w) @3xl/dashboard:col-start-(--x) @3xl/dashboard:row-span-(--h) @3xl/dashboard:row-start-(--y)"
              )}
              style={
                {
                  "--x": card.x + 1,
                  "--y": card.y + 1,
                  "--w": size.w,
                  "--h": size.h,
                } as CSSProperties
              }
            >
              <CardChromeContext.Provider value={{ editBar }}>
                <DashboardCardBody
                  card={card}
                  onPeriod={(period) =>
                    onChange((current) =>
                      setCardPeriod(current, card.id, period)
                    )
                  }
                />
              </CardChromeContext.Provider>
              {editing ? (
                <div
                  aria-hidden="true"
                  title={t("dashboard.resize", { title: name })}
                  className="absolute end-0 bottom-0 hidden size-6 cursor-nwse-resize touch-none @3xl/dashboard:block rtl:cursor-nesw-resize pointer-coarse:size-11"
                  onPointerDown={(event) => resizeStart(card, event)}
                  onPointerMove={resizeMove}
                  onPointerUp={() => resizeEnd(card)}
                  onPointerCancel={() => {
                    setResize(null)
                    setPreview(null)
                  }}
                >
                  <span className="absolute end-1.5 bottom-1.5 size-2 rounded-full bg-primary/40" />
                </div>
              ) : null}
            </RecordPanel>
          )
        })}
      </div>
    </div>
  )
}
