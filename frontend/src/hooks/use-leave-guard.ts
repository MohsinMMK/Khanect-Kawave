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

/** Leaving is safe only when the latest edit is confirmed saved. */
export function autosaveNeedsLeaveGuard(status: AutosaveStatus): boolean {
  return status !== "saved"
}

/**
 * Blocks in-app navigation and asks the browser to confirm reload/close
 * while `when` is true. Pair with `LeaveGuardDialog` to ask staff.
 *
 * `allows(pathname)` lets the editor itself move on without asking, for
 * example to the saved record's own address right after its first save.
 */
export function useLeaveGuard({
  when,
  allows,
}: {
  when: boolean
  allows?: (pathname: string) => boolean
}): LeaveGuard {
  const guarded = useRef({ when, allows })
  useEffect(() => {
    guarded.current = { when, allows }
  }, [when, allows])
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) =>
      guarded.current.when && !guarded.current.allows?.(next.pathname),
    enableBeforeUnload: () => guarded.current.when,
    withResolver: true,
  })
  return {
    blocked: blocker.status === "blocked",
    stay: () => blocker.reset?.(),
    leave: () => blocker.proceed?.(),
  }
}
