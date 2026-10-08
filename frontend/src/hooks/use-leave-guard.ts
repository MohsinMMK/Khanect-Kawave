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
 */
export function useLeaveGuard({ when }: { when: boolean }): LeaveGuard {
  const guarded = useRef(when)
  useEffect(() => {
    guarded.current = when
  }, [when])
  const blocker = useBlocker({
    shouldBlockFn: () => guarded.current,
    enableBeforeUnload: () => guarded.current,
    withResolver: true,
  })
  return {
    blocked: blocker.status === "blocked",
    stay: () => blocker.reset?.(),
    leave: () => blocker.proceed?.(),
  }
}
