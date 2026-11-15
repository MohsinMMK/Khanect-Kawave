import { useEffect, useRef } from "react"
import { useBlocker } from "@tanstack/react-router"
import type { AutosaveStatus } from "@/hooks/use-autosave"

export type LeaveGuard = {
  /** True while an in-app navigation waits for the staff decision. */
  blocked: boolean
  /** Cancel the pending navigation and keep editing. */
  stay: () => void
  /** Continue the pending navigation, abandoning unsaved edits. */
  leave: () => void
}

/** Where a blocked navigation is going. */
export type LeaveDestination = {
  pathname: string
  search: Readonly<Record<string, unknown>>
}

/** Leaving is safe only when the latest edit is confirmed saved. */
export function autosaveNeedsLeaveGuard(status: AutosaveStatus): boolean {
  return status !== "saved"
}

/**
 * Blocks in-app navigation and asks the browser to confirm reload/close
 * while `when` is true. Pair with `LeaveGuardDialog` to ask staff.
 *
 * `allows(pathname, next)` lets the editor itself move on without asking,
 * for example to the saved record's own address right after its first
 * save. `next` also carries the destination's parsed search, so an editor
 * kept open by a search value (`?invoice=…`) can ask when browser Back
 * drops only that value.
 */
export function useLeaveGuard({
  when,
  allows,
}: {
  when: boolean
  allows?: (pathname: string, next: LeaveDestination) => boolean
}): LeaveGuard {
  const guarded = useRef({ when, allows })
  useEffect(() => {
    guarded.current = { when, allows }
  }, [when, allows])
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) =>
      guarded.current.when &&
      !guarded.current.allows?.(next.pathname, {
        pathname: next.pathname,
        search: next.search as Record<string, unknown>,
      }),
    enableBeforeUnload: () => guarded.current.when,
    withResolver: true,
  })
  return {
    blocked: blocker.status === "blocked",
    stay: () => blocker.reset?.(),
    leave: () => blocker.proceed?.(),
  }
}
