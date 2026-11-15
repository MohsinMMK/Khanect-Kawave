import { useEffect, useRef, useState, type PointerEvent } from "react"
import { flushSync } from "react-dom"

/*
 * One drag-to-reorder behaviour for the shared database views: table
 * columns, table rows and record properties. It runs outside React while the pointer
 * moves: the held item follows the pointer as a see-through copy (the caller
 * styles `heldKey`), the items it passes slide out of its way, and the new
 * order is only saved once the item has settled into its slot. Held near
 * the edge of the view's scrolling frame (`[data-slot="database-scroll"]`),
 * the frame scrolls along the drag, a little faster the closer it is.
 */

type Axis = "x" | "y"

type Session<K> = {
  key: K
  from: number
  to: number
  start: number
  /** Each item's elements; the first one is measured. */
  groups: HTMLElement[][]
  rects: DOMRect[]
  gap: number
  min: number
  max: number
  moved: boolean
  settling: boolean
  onPress?: () => void
  /** The frame that scrolls along the drag, and its scroll at the start. */
  scroller: HTMLElement | null
  origin: number
  /** The pointer's last position on the axis, in the window. */
  pointer: number
  /** The pending auto-scroll frame, or 0. */
  frame: number
}

/** Matches --duration-moderate, the settle time in SLIDE. */
const SETTLE_MS = 250
const SLIDE = "transform var(--duration-moderate) var(--ease-standard)"
/** How close to the frame's edge auto-scroll starts, and its top speed. */
const EDGE_PX = 56
const MAX_SCROLL_PX = 18

function startOf(rect: DOMRect, axis: Axis) {
  return axis === "y" ? rect.top : rect.left
}
function endOf(rect: DOMRect, axis: Axis) {
  return axis === "y" ? rect.bottom : rect.right
}
function sizeOf(rect: DOMRect, axis: Axis) {
  return axis === "y" ? rect.height : rect.width
}
function shift(axis: Axis, px: number) {
  if (!px) return ""
  return axis === "y"
    ? `translate3d(0, ${px}px, 0)`
    : `translate3d(${px}px, 0, 0)`
}
function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}
function scrollOf(scroller: HTMLElement, axis: Axis) {
  return axis === "y" ? scroller.scrollTop : scroller.scrollLeft
}
/**
 * Pixels to scroll this frame: none away from the edges, more the deeper
 * the pointer is in an edge (or past it).
 */
function edgeSpeed(scroller: HTMLElement, axis: Axis, pointer: number) {
  const box = scroller.getBoundingClientRect()
  const low = startOf(box, axis)
  const high = endOf(box, axis)
  const depth = (into: number) =>
    Math.round(MAX_SCROLL_PX * Math.min(1, into / EDGE_PX))
  if (pointer < low + EDGE_PX) return -depth(low + EDGE_PX - pointer)
  if (pointer > high - EDGE_PX) return depth(pointer - (high - EDGE_PX))
  return 0
}

export function useSortableDrag<K extends string>({
  axis,
  keys,
  getGroup,
  onDrop,
}: {
  axis: Axis
  /** The items in their current order. */
  keys: K[]
  /** Every element that moves with an item; the first is measured. */
  getGroup: (key: K) => HTMLElement[]
  onDrop: (key: K, to: number, keys: K[]) => void
}) {
  const session = useRef<Session<K> | null>(null)
  const stopListening = useRef<(() => void) | null>(null)
  const [heldKey, setHeldKey] = useState<K | null>(null)

  useEffect(
    () => () => {
      stopListening.current?.()
      document.documentElement.style.cursor = ""
    },
    []
  )

  function paint(group: HTMLElement[], transform: string, transition?: string) {
    group.forEach((element) => {
      if (transition !== undefined) element.style.transition = transition
      element.style.transform = transform
    })
  }

  /**
   * Call from the item's pointerdown. `onPress` runs instead of a drag when
   * the pointer is released without moving, so a press can open a menu.
   */
  function start(
    event: PointerEvent<HTMLElement>,
    key: K,
    onPress?: () => void
  ) {
    if (event.button !== 0 || session.current) return
    const from = keys.indexOf(key)
    if (from < 0) return
    const groups = keys.map(getGroup)
    if (groups.some((group) => group.length === 0)) return
    // Stops text selection and the browser's own mousedown (which would
    // open a menu trigger at once); the press is handled on release instead.
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // The window listeners below still follow the pointer.
    }

    // Rects stay as measured at the start; the frame's scroll since then is
    // added to the pointer instead, so they hold while it scrolls.
    const rects = groups.map((group) => group[0].getBoundingClientRect())
    const first = rects[0]
    const last = rects[rects.length - 1]
    const scroller = event.currentTarget.closest<HTMLElement>(
      '[data-slot="database-scroll"]'
    )
    const position = axis === "y" ? event.clientY : event.clientX
    session.current = {
      key,
      from,
      to: from,
      start: position,
      groups,
      rects,
      gap: rects.length > 1 ? startOf(rects[1], axis) - endOf(first, axis) : 0,
      min: startOf(first, axis) - startOf(rects[from], axis),
      max: endOf(last, axis) - endOf(rects[from], axis),
      moved: false,
      settling: false,
      onPress,
      scroller,
      origin: scroller ? scrollOf(scroller, axis) : 0,
      pointer: position,
      frame: 0,
    }

    const order = [...keys]
    const pointerId = event.pointerId
    const onMove = (move: globalThis.PointerEvent) => {
      if (move.pointerId !== pointerId) return
      follow(axis === "y" ? move.clientY : move.clientX)
      autoScroll()
    }
    // A wheel or the auto-scroll moved the rows under a still pointer.
    const onScroll = () => {
      const s = session.current
      if (s) follow(s.pointer)
    }
    const onUp = (up: globalThis.PointerEvent) => {
      if (up.pointerId !== pointerId) return
      cleanup()
      finish(true, order)
    }
    const onCancel = (cancel?: globalThis.PointerEvent) => {
      if (cancel && cancel.pointerId !== pointerId) return
      cleanup()
      finish(false, order)
    }
    const onKey = (press: globalThis.KeyboardEvent) => {
      if (press.key !== "Escape" || !session.current?.moved) return
      press.preventDefault()
      onCancel()
    }
    function cleanup() {
      const s = session.current
      if (s?.frame) {
        cancelAnimationFrame(s.frame)
        s.frame = 0
      }
      scroller?.removeEventListener("scroll", onScroll)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      window.removeEventListener("keydown", onKey)
      stopListening.current = null
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
    window.addEventListener("keydown", onKey)
    scroller?.addEventListener("scroll", onScroll, { passive: true })
    stopListening.current = cleanup
  }

  /** Scrolls the frame each animation frame while the pointer is in an edge. */
  function autoScroll() {
    const s = session.current
    if (!s || !s.scroller || !s.moved || s.settling || s.frame) return
    const tick = () => {
      const now = session.current
      if (!now || !now.scroller) return
      now.frame = 0
      if (!now.moved || now.settling) return
      const speed = edgeSpeed(now.scroller, axis, now.pointer)
      if (!speed) return
      const before = scrollOf(now.scroller, axis)
      now.scroller.scrollBy(axis === "y" ? { top: speed } : { left: speed })
      // At the end of the frame there is nothing more to scroll.
      if (scrollOf(now.scroller, axis) === before) return
      follow(now.pointer)
      now.frame = requestAnimationFrame(tick)
    }
    s.frame = requestAnimationFrame(tick)
  }

  function follow(position: number) {
    const s = session.current
    if (!s || s.settling) return
    s.pointer = position
    const scrolled = s.scroller ? scrollOf(s.scroller, axis) - s.origin : 0
    const raw = position + scrolled - s.start
    if (!s.moved) {
      // A small dead zone keeps a plain press from nudging the item.
      if (Math.abs(raw) < 4) return
      s.moved = true
      setHeldKey(s.key)
      document.documentElement.style.cursor = "grabbing"
      const slide = reducedMotion() ? "none" : SLIDE
      s.groups.forEach((group, index) => {
        if (index !== s.from) paint(group, "", slide)
      })
    }

    const delta = Math.min(Math.max(raw, s.min), s.max)
    paint(s.groups[s.from], shift(axis, delta), "none")

    // The held item takes a place once its middle passes that item's middle.
    const middle =
      startOf(s.rects[s.from], axis) + sizeOf(s.rects[s.from], axis) / 2 + delta
    const middleOf = (index: number) =>
      startOf(s.rects[index], axis) + sizeOf(s.rects[index], axis) / 2
    let to = s.from
    for (let index = s.from + 1; index < s.rects.length; index++) {
      if (middle > middleOf(index)) to = index
    }
    for (let index = s.from - 1; index >= 0; index--) {
      if (middle < middleOf(index)) to = index
    }
    if (to === s.to) return
    s.to = to

    const step = sizeOf(s.rects[s.from], axis) + s.gap
    s.groups.forEach((group, index) => {
      if (index === s.from) return
      const offset =
        index > s.from && index <= to
          ? -step
          : index < s.from && index >= to
            ? step
            : 0
      paint(group, shift(axis, offset))
    })
  }

  function finish(keep: boolean, order: K[]) {
    const s = session.current
    if (!s) return
    document.documentElement.style.cursor = ""
    if (!s.moved) {
      session.current = null
      s.onPress?.()
      return
    }
    const to = keep ? s.to : s.from
    const { from, rects, groups } = s
    const offset =
      to > from
        ? endOf(rects[to], axis) - endOf(rects[from], axis)
        : to < from
          ? startOf(rects[to], axis) - startOf(rects[from], axis)
          : 0

    const commit = () => {
      flushSync(() => {
        if (to !== from) onDrop(s.key, to, order)
        setHeldKey(null)
      })
      // The DOM now holds the new order, so the offsets can go at once.
      groups.forEach((group) => paint(group, "", ""))
      session.current = null
    }

    if (reducedMotion()) {
      commit()
      return
    }
    s.settling = true
    groups.forEach((group, index) => {
      if (index === from) paint(group, shift(axis, offset), SLIDE)
      else if (!keep) paint(group, "", SLIDE)
    })
    window.setTimeout(commit, SETTLE_MS)
  }

  return { heldKey, start }
}
