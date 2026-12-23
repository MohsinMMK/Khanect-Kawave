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
 * While an agent is docked beside the page (`setDockedAside`), side sheets
 * share the window with it: they end at the page card's edge, and the agent
 * stays usable while the page and the sidebar under them do not.
 *
 * A sheet or record page whose save is on its way says so
 * (`useSheetSaving`), and the agent's own links wait for it
 * (`isSheetSaving`, `features/agents/use-agent-move.ts`).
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
/** The physical side an agent is docked on, while one is. */
let dockedSide: "left" | "right" | null = null
/** Key presses made in the docked agent or in a menu it opened. */
const dockedKeys = new WeakSet<Event>()
const dockWatchers = new Set<() => void>()
/** What is out of reach while a side sheet is open beside the agent. */
let inertElements: HTMLElement[] = []
let inertFrame = 0
let spokenTimer = 0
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
  event: Event
  cancel: () => void
  allowPropagation: () => void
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
      if (!next && details.reason === "escape-key") {
        // Escape in the docked agent belongs to the agent.
        if (dockedKeys.has(details.event)) {
          details.cancel()
          details.allowPropagation()
          return
        }
        if (!isTopSheet(entry)) {
          details.cancel()
          return
        }
      }
      onOpenChange?.(next, details)
      if (!details.isCanceled) setUncontrolledOpen(next)
    },
  }
}

/** The sheets and record pages whose save is on its way. */
const saving = new Set<object>()

/** Says that this sheet or record page is saving, for as long as it is. */
export function useSheetSaving(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return
    const save = {}
    saving.add(save)
    return () => void saving.delete(save)
  }, [active])
}

/** Whether an open sheet or record page is saving. */
export function isSheetSaving(): boolean {
  return saving.size > 0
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
  holdPageBehindSheets()
  return () => {
    open.delete(sheet)
    // At once: Base UI hands focus back to the page right after this.
    if (!sideSheetOpen()) releasePage()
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
  if (element && isSideSheet(sheet)) keepAgentSpoken()
  layoutSheetStack()
  if (element) holdPageBehindSheets()
}

/**
 * Docks an agent on this side of the page, or takes it away (`null`). The
 * side goes on the document root, where `index.css` turns it into the room
 * sheets have; they are drawn on the body, outside the shell.
 */
export function setDockedAside(side: "left" | "right" | null) {
  if (dockedSide === side) return
  dockedSide = side
  if (side) document.documentElement.dataset.dockedAside = side
  else delete document.documentElement.dataset.dockedAside
  if (side) holdPageBehindSheets()
  else releasePage()
  layoutSheetStack()
  dockWatchers.forEach((onChange) => onChange())
}

/** The width the docked agent and its gutter take from the window. */
export function dockedAsideRoom(): number {
  if (!dockedSide) return 0
  return (
    document.querySelector<HTMLElement>('[data-slot="app-aside-space"]')
      ?.offsetWidth ?? 0
  )
}

/** Calls back whenever an agent docks or leaves; returns the way to stop. */
export function watchDockedAside(onChange: () => void) {
  dockWatchers.add(onChange)
  return () => void dockWatchers.delete(onChange)
}

/** Marks a key press as the docked agent's own, so no sheet closes on it. */
export function keepKeyInAgent(event: Event) {
  if (dockedSide) dockedKeys.add(event)
}

/** Moves focus into the top open sheet; false when none is open. */
export function focusTopSheet(): boolean {
  const top = stackedSheets().at(-1)?.element
  top?.focus({ preventScroll: true })
  return Boolean(top)
}

/** Drawers cover the whole window, the agent with it. */
function isSideSheet(sheet: SheetStackEntry) {
  return Boolean(
    sheet.element?.isConnected && sheet.element.dataset.slot !== "drawer-popup"
  )
}

function sideSheetOpen() {
  return [...open].some(isSideSheet)
}

function dockedAgent() {
  return dockedSide
    ? document.querySelector<HTMLElement>("[data-docked-agent]")
    : null
}

/**
 * Base UI keeps Tab inside a sheet but only hides the rest of the window
 * from screen readers. With the agent reachable beside the sheet, Tab from
 * the agent would walk into the covered page, so everything beside the
 * agent's own branch of the page goes inert. It waits a frame: Base UI first
 * notes what had focus, to give it back on close.
 */
function holdPageBehindSheets() {
  if (!dockedSide || inertFrame) return
  inertFrame = requestAnimationFrame(() => {
    inertFrame = 0
    const agent = dockedAgent()
    if (!agent || !sideSheetOpen()) return
    const branch = new Set<Element>()
    for (
      let node: Element | null = agent;
      node && node !== document.body;
      node = node.parentElement
    )
      branch.add(node)
    const beside = [...branch].flatMap((node) =>
      node.parentElement === document.body
        ? // Of the parts drawn on the body, only record peeks are page.
          [...document.body.querySelectorAll(":scope > aside")]
        : [...(node.parentElement?.children ?? [])]
    )
    for (const element of beside) {
      if (!(element instanceof HTMLElement)) continue
      if (branch.has(element) || element.hasAttribute("inert")) continue
      element.setAttribute("inert", "")
      inertElements.push(element)
    }
  })
}

function releasePage() {
  cancelAnimationFrame(inertFrame)
  inertFrame = 0
  for (const element of inertElements) element.removeAttribute("inert")
  inertElements = []
}

/**
 * A sheet that opens hides the rest of the window from screen readers,
 * except live regions (Base UI's `markOthers`, which leaves out regions that
 * are `off`). The agent is one just while the sheet opens, so it stays spoken
 * beside the sheet and a dialog opened later still covers it.
 */
function keepAgentSpoken() {
  const agent = dockedAgent()
  if (!agent) return
  agent.setAttribute("aria-live", "polite")
  window.clearTimeout(spokenTimer)
  spokenTimer = window.setTimeout(() => agent.removeAttribute("aria-live"), 100)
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
      shift = clamp(
        left - (above.edge - strip),
        left - agentRoom("left") - GUTTER
      )
    if (above?.side === "left" && side === "left")
      shift = clamp(
        above.edge + strip - (left + width),
        window.innerWidth - agentRoom("right") - GUTTER - (left + width)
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

/** The width an agent docked on this side takes from the sheets. */
function agentRoom(side: "left" | "right") {
  return dockedSide === side ? dockedAsideRoom() : 0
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
