/**
 * Side sheets opened over one another (owner decision, 27 Oct 2026). Every
 * open sheet joins one stack in page order, so an editor opened from inside
 * a record sheet and a sheet opened beside it behave alike:
 *
 * - each lower left or right sheet slides toward the far side until at
 *   least `STRIP_SHARE` of its width shows beside the sheet above it, never
 *   closer than `GUTTER` to the screen edge;
 * - only the bottom sheet's backdrop dims and blurs the page; a lower sheet
 *   is not dimmed and only slightly blurred (`--stack-blur`), so it reads as
 *   the way back;
 * - pressing a lower sheet closes every sheet above it, and pressing the
 *   backdrop closes them all, top first, so a sheet with unsaved changes
 *   still asks (Keep editing stops there, `stopSheetStackClose`);
 * - Escape closes the top sheet only.
 *
 * On phones record sheets are bottom drawers, which Base UI nests: a lower
 * drawer keeps `--stack-strip` of the screen showing above the drawer on
 * top, its header in view (`components/ui/drawer.tsx`), and the same presses
 * close down the stack.
 *
 * `Sheet` and `Drawer` (`components/ui/sheet.tsx`, `components/ui/drawer.tsx`)
 * join the stack through `useSheetStack`, and their popups and backdrops lay
 * it out; nothing else needs to.
 */

import {
  createContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react"

type SheetSide = "top" | "right" | "bottom" | "left"

export type SheetStackEntry = {
  side: SheetSide
  /** The sheet's popup, once mounted. */
  element: HTMLElement | null
  /** The sheet's own backdrop; nested sheets have none. */
  overlay: HTMLElement | null
  /** Asks the sheet to close; it may stop to ask about unsaved changes. */
  close: () => void
}

/** The share of a lower sheet's width left showing beside the one above. */
const STRIP_SHARE = 0.22
/** The closest a lower sheet comes to the screen edge, in pixels. */
const GUTTER = 8

const open = new Set<SheetStackEntry>()
/** While closing down to a sheet: how many sheets stay open. */
let keepCount: number | null = null
let resizeObserver: ResizeObserver | null = null

function newSheetStackEntry(): SheetStackEntry {
  return { side: "right", element: null, overlay: null, close: () => {} }
}

/** The stack entry of the sheet or drawer around a popup or backdrop. */
export const SheetStackContext = createContext<SheetStackEntry | null>(null)

type StackChangeDetails = {
  reason: string
  cancel: () => void
  isCanceled: boolean
}

/**
 * Joins a sheet or drawer root to the stack while it is open. Pass its
 * `actionsRef` and `onOpenChange` on to the root: the stack closes the sheet
 * through the actions, and Escape is cancelled on all but the top sheet.
 */
export function useSheetStack<
  Actions extends { close: () => void },
  Details extends StackChangeDetails,
>({
  actionsRef,
  open,
  defaultOpen,
  onOpenChange,
}: {
  actionsRef: RefObject<Actions | null> | undefined
  open: boolean | undefined
  defaultOpen: boolean
  onOpenChange: ((open: boolean, details: Details) => void) | undefined
}) {
  const ownActionsRef = useRef<Actions | null>(null)
  const actions = actionsRef ?? ownActionsRef
  const latestActions = useRef(actions)
  useLayoutEffect(() => {
    latestActions.current = actions
  })
  const [entry] = useState(newSheetStackEntry)
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const shown = open ?? uncontrolledOpen
  useLayoutEffect(() => {
    if (shown)
      return joinSheetStack(entry, () => latestActions.current.current?.close())
  }, [entry, shown])
  return {
    entry,
    actionsRef: actions,
    onOpenChange: (next: boolean, details: Details) => {
      if (!next && details.reason === "escape-key" && !isTopSheet(entry)) {
        details.cancel()
        return
      }
      onOpenChange?.(next, details)
      if (!details.isCanceled) setUncontrolledOpen(next)
    },
  }
}

/** Open sheets with a mounted popup, the lowest first. */
function stackedSheets() {
  return [...open]
    .filter((sheet) => sheet.element?.isConnected)
    .sort((first, second) =>
      first.element!.compareDocumentPosition(second.element!) &
      Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1
    )
}

/**
 * Adds an open sheet to the stack with the way to close it; returns the
 * cleanup for its close.
 */
function joinSheetStack(sheet: SheetStackEntry, close: () => void) {
  sheet.close = close
  if (open.size === 0) {
    window.addEventListener("pointerdown", pressStack, true)
    window.addEventListener("resize", layoutSheetStack)
  }
  open.add(sheet)
  keepCount = null
  if (sheet.element) observeSize(sheet.element)
  layoutSheetStack()
  return () => {
    open.delete(sheet)
    if (sheet.element) resizeObserver?.unobserve(sheet.element)
    if (open.size === 0) {
      window.removeEventListener("pointerdown", pressStack, true)
      window.removeEventListener("resize", layoutSheetStack)
    }
    layoutSheetStack()
    window.setTimeout(continueStackClose)
  }
}

/** Records a sheet's popup and side as it mounts, then lays out the stack. */
export function setSheetStackElement(
  sheet: SheetStackEntry,
  element: HTMLElement | null,
  side: SheetSide
) {
  if (sheet.element === element && sheet.side === side) return
  if (sheet.element) resizeObserver?.unobserve(sheet.element)
  sheet.element = element
  sheet.side = side
  if (element && open.has(sheet)) observeSize(element)
  layoutSheetStack()
}

/** A sheet that changes width (`adaptive-width`) moves the ones below it. */
function observeSize(element: HTMLElement) {
  if (typeof ResizeObserver === "undefined") return
  resizeObserver ??= new ResizeObserver(() => layoutSheetStack())
  resizeObserver.observe(element)
}

export function setSheetStackOverlay(
  sheet: SheetStackEntry,
  overlay: HTMLElement | null
) {
  sheet.overlay = overlay
  layoutSheetStack()
}

/** Whether Escape may close this sheet: only the top one closes. */
function isTopSheet(sheet: SheetStackEntry) {
  const sheets = stackedSheets()
  return !sheets.includes(sheet) || sheets.at(-1) === sheet
}

/** Stops closing down the stack, as when Keep editing is chosen. */
export function stopSheetStackClose() {
  if (keepCount === null) return
  keepCount = null
  layoutSheetStack()
}

function continueStackClose() {
  if (keepCount === null) return
  const sheets = stackedSheets()
  if (sheets.length > keepCount) sheets.at(-1)?.close()
  else stopSheetStackClose()
}

function layoutSheetStack() {
  const sheets = stackedSheets()
  sheets.forEach((sheet, index) => {
    if (sheet.overlay) sheet.overlay.dataset.stack = index ? "upper" : "base"
    // Nested drawers share the strip between the drawers below the top one.
    sheet.element?.style.setProperty(
      "--stack-lower",
      String(Math.max(1, sheets.length - 1))
    )
  })
  // Sheets still closing keep their place until they have gone.
  const settled = keepCount === null ? sheets : sheets.slice(0, keepCount)
  // The inner edge of the sheet above, when it is a left or right sheet.
  let above = null as { side: "left" | "right"; edge: number } | null
  for (let index = settled.length - 1; index >= 0; index--) {
    const { element, side } = settled[index]
    if (!element) continue
    if (index === settled.length - 1) delete element.dataset.stack
    else element.dataset.stack = "below"
    const left = element.offsetLeft
    const width = element.offsetWidth
    const strip = width * STRIP_SHARE
    let shift = 0
    if (above?.side === "right" && side === "right")
      shift = clamp(left - (above.edge - strip), left - GUTTER)
    if (above?.side === "left" && side === "left")
      shift = clamp(
        above.edge + strip - (left + width),
        window.innerWidth - GUTTER - (left + width)
      )
    // Drawers move themselves (Base UI nesting); only side sheets slide.
    if (side === "left" || side === "right")
      element.style.transform = shift
        ? `translateX(${side === "right" ? -shift : shift}px)`
        : ""
    above =
      side === "right"
        ? { side, edge: left - shift }
        : side === "left"
          ? { side, edge: left + width + shift }
          : null
  }
}

function clamp(shift: number, most: number) {
  return Math.round(Math.max(0, Math.min(shift, most)))
}

/**
 * A press on a lower sheet or on the backdrop while sheets are stacked.
 * Base UI would ignore both (only the top sheet listens, and only to its own
 * backdrop), so the stack takes the press and closes down to that sheet.
 */
function pressStack(event: PointerEvent) {
  if (event.button !== 0) return
  const sheets = stackedSheets()
  const target = event.target
  if (sheets.length < 2 || !(target instanceof Element)) return
  if (sheets.at(-1)!.element!.contains(target)) return
  // A nested drawer's viewport covers the screen in place of a backdrop.
  const onBackdrop =
    target.matches('[data-slot="drawer-viewport"]') ||
    Boolean(
      target.closest(
        '[data-slot="sheet-overlay"], [data-slot="drawer-overlay"]'
      )
    )
  let keep: number | null = onBackdrop ? 0 : null
  for (let index = sheets.length - 2; index >= 0; index--) {
    const element = sheets[index].element!
    if (
      element.contains(target) ||
      (onBackdrop && containsPoint(element, event))
    ) {
      keep = index + 1
      break
    }
  }
  if (keep === null) return
  event.preventDefault()
  event.stopPropagation()
  swallowClick()
  keepCount = keep
  layoutSheetStack()
  sheets.at(-1)!.close()
}

function containsPoint(element: Element, event: PointerEvent) {
  const box = element.getBoundingClientRect()
  return (
    event.clientX >= box.left &&
    event.clientX <= box.right &&
    event.clientY >= box.top &&
    event.clientY <= box.bottom
  )
}

/**
 * The press's click would land on whatever is under it once sheets close.
 * Only that one click is taken: listening ends at the click, just after the
 * release, or at the next press, as a release may never arrive when the
 * pressed element has gone.
 */
function swallowClick() {
  const stop = () => {
    window.removeEventListener("click", swallow, true)
    window.removeEventListener("pointerup", release, true)
    window.removeEventListener("pointercancel", release, true)
    window.removeEventListener("pointerdown", stop, true)
  }
  const swallow = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    stop()
  }
  const release = () => window.setTimeout(stop)
  window.addEventListener("click", swallow, true)
  window.addEventListener("pointerup", release, true)
  window.addEventListener("pointercancel", release, true)
  // Added while this press is being dispatched, so it hears the next one.
  window.addEventListener("pointerdown", stop, true)
}
