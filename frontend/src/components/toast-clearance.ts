import { useEffect, useSyncExternalStore } from "react"

/**
 * Keeps top-centre toasts clear of an open sheet's header.
 *
 * An open `FormSheet` registers its header (and header row); the Toaster
 * reads the lowest registered bottom edge and starts its stack below it, so
 * "Customer saved." never covers the sheet's title on desktop or phone.
 *
 * Only a header near the top of the viewport counts. A phone bottom drawer
 * sized to its content puts its header mid-screen; toasts then stay at the
 * top instead of dropping onto the drawer's first fields.
 */
export const CLEARANCE_MAX_HEADER_TOP = 120
const CONTAINER_SELECTOR =
  '[data-slot="drawer-popup"], [data-slot="sheet-content"]'
const regions = new Set<HTMLElement>()
const listeners = new Set<() => void>()
let clearance = 0
let resizeObserver: ResizeObserver | null = null

function notify(): void {
  for (const listener of listeners) listener()
}

function measure(): void {
  let bottom = 0
  for (const region of regions) {
    if (!region.isConnected) continue
    const rect = region.getBoundingClientRect()
    if (rect.height === 0 || rect.top > CLEARANCE_MAX_HEADER_TOP) continue
    bottom = Math.max(bottom, rect.bottom)
  }
  const next = Math.max(0, Math.round(bottom))
  if (next === clearance) return
  clearance = next
  notify()
}

// Watch each header and the drawer or sheet around it: a drawer that grows
// or shrinks moves its header without resizing it.
function observeRegions(): void {
  if (!resizeObserver) return
  resizeObserver.disconnect()
  for (const region of regions) {
    resizeObserver.observe(region)
    const container = region.closest(CONTAINER_SELECTOR)
    if (container) resizeObserver.observe(container)
  }
}

// Sheets slide in, so measure again whenever a transition or animation ends.
function startWatching(): void {
  window.addEventListener("resize", measure)
  document.addEventListener("transitionend", measure, true)
  document.addEventListener("animationend", measure, true)
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(measure)
  }
}

function stopWatching(): void {
  window.removeEventListener("resize", measure)
  document.removeEventListener("transitionend", measure, true)
  document.removeEventListener("animationend", measure, true)
  resizeObserver?.disconnect()
  resizeObserver = null
}

function addRegion(region: HTMLElement): () => void {
  regions.add(region)
  if (regions.size === 1) startWatching()
  observeRegions()
  measure()
  return () => {
    regions.delete(region)
    if (regions.size === 0) stopWatching()
    else observeRegions()
    measure()
  }
}

/** Registers an element toasts must stay below while it is mounted. */
export function useToastClearanceRegion(region: HTMLElement | null): void {
  useEffect(() => {
    if (!region) return
    return addRegion(region)
  }, [region])
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Pixels from the top of the viewport that toasts must clear (0 = none). */
export function useToastClearance(): number {
  return useSyncExternalStore(
    subscribe,
    () => clearance,
    () => 0
  )
}
