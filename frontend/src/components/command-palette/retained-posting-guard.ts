import { useEffect, useLayoutEffect, useRef } from "react"
import { useBlocker } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

/** Live predicates keep dispatch-to-render windows guarded. Owners unregister
 * on unmount inside the shell's session-generation boundary. */
const retainedTasks = new Set<() => boolean>()

export function registerRetainedPosting(isRetained: () => boolean): () => void {
  retainedTasks.add(isRetained)
  return () => {
    retainedTasks.delete(isRetained)
  }
}

/**
 * Registers one stable predicate for the component's life. Callers may pass a
 * new inline arrow each render: the latest one is read through a ref, so the
 * guard is not unregistered and registered again on every render.
 */
export function useRetainedPostingGuard(isRetained: () => boolean): void {
  const latest = useRef(isRetained)
  useLayoutEffect(() => {
    latest.current = isRetained
  })
  useEffect(() => registerRetainedPosting(() => latest.current()), [])
}

export function hasRetainedPosting(): boolean {
  return [...retainedTasks].some((isRetained) => isRetained())
}

export function blockRetainedPosting(): boolean {
  if (!hasRetainedPosting()) return false
  toast.error(
    "Finish the current save here. If we couldn’t confirm it, try again before leaving."
  )
  return true
}

/**
 * The shell's navigation blocker: it covers sidebar, palette, history and
 * search-only navigation and never offers discard for a retained posting
 * command. Mounted with the palette's slot, outside the lazily loaded palette,
 * so it guards from the first page.
 */
export function useRetainedPostingBlocker(): void {
  useBlocker({
    shouldBlockFn: blockRetainedPosting,
    enableBeforeUnload: hasRetainedPosting,
    withResolver: false,
  })
}
