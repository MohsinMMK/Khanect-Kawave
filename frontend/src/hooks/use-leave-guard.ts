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
 * One move asks one question, even when a sheet and the page under it both
 * hold unsaved edits: Discard answers for every guard the same move meets.
 */
let moveAnswered = false

export function answerMove() {
  moveAnswered = true
  // The other guards of this move are asked right after this one resolves.
  window.setTimeout(() => {
    moveAnswered = false
  })
}

export function isMoveAnswered(): boolean {
  return moveAnswered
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
      !isMoveAnswered() &&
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
    leave: () => {
      answerMove()
      blocker.proceed?.()
    },
  }
}

/** Lets a close or save made together with the move reach the screen. */
const settled = () =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve)
  })

/**
 * `useLeaveGuard` for a sheet that closes itself. A save often closes the
 * sheet and moves on in one step, while the sheet still counts as unsaved,
 * so a move is only asked about when the edits are still there a moment
 * later. Only a move to another page asks, not a reload of the browser.
 */
export function useSettledLeaveGuard({
  isUnsaved,
  pathname,
}: {
  /** Read live, both when the move starts and once it has settled. */
  isUnsaved: () => boolean
  pathname: string
}): LeaveGuard {
  const latest = useRef({ isUnsaved, pathname })
  useEffect(() => {
    latest.current = { isUnsaved, pathname }
  }, [isUnsaved, pathname])
  const blocker = useBlocker({
    shouldBlockFn: async ({ next }) => {
      if (isMoveAnswered()) return false
      if (next.pathname === latest.current.pathname) return false
      if (!latest.current.isUnsaved()) return false
      await settled()
      return latest.current.isUnsaved()
    },
    enableBeforeUnload: false,
    withResolver: true,
  })
  return {
    blocked: blocker.status === "blocked",
    stay: () => blocker.reset?.(),
    leave: () => {
      answerMove()
      blocker.proceed?.()
    },
  }
}
