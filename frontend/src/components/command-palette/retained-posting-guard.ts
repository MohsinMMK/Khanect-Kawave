import { useEffect } from "react"
import { toast } from "sonner"

/** Live predicates keep dispatch-to-render windows guarded. Owners unregister
 * on unmount inside the shell's session-generation boundary. */
const retainedTasks = new Set<() => boolean>()

export function registerRetainedPosting(isRetained: () => boolean): () => void {
  retainedTasks.add(isRetained)
  return () => {
    retainedTasks.delete(isRetained)
  }
}

export function useRetainedPostingGuard(isRetained: () => boolean): void {
  useEffect(() => registerRetainedPosting(isRetained), [isRetained])
}

export function hasRetainedPosting(): boolean {
  return [...retainedTasks].some((isRetained) => isRetained())
}

export function blockRetainedPosting(): boolean {
  if (!hasRetainedPosting()) return false
  toast.error(
    "Finish the current posting attempt here. If its outcome is unknown, retry it before leaving."
  )
  return true
}
