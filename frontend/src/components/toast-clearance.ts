import { useEffect, useSyncExternalStore } from "react"

/**
 * Keeps top-centre toasts clear of an open sheet's header.
 *
 * An open `FormSheet` registers its header (and header row); the Toaster
 * reads the lowest registered bottom edge and starts its stack below it, so
 * "Customer saved." never covers the sheet's title on desktop or phone.
 */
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
    if (rect.height === 0) continue
    bottom = Math.max(bottom, rect.bottom)
  }
  const next = Math.max(0, Math.round(bottom))
  if (next === clearance) return
  clearance = next
  notify()
}

// Sheets slide in, so measure again whenever a transition or animation ends.
function startWatching(): void {
  window.addEventListener("resize", measure)
  document.addEventListener("transitionend", measure, true)
  document.addEventListener("animationend", measure, true)
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(measure)
    for (const region of regions) resizeObserver.observe(region)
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
  else resizeObserver?.observe(region)
  measure()
  return () => {
    regions.delete(region)
    resizeObserver?.unobserve(region)
    if (regions.size === 0) stopWatching()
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
