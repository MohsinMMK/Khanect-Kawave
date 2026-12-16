import { useLayoutEffect, useRef } from "react"
import { useLocation, useRouter } from "@tanstack/react-router"

import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { useHeldAddress } from "@/hooks/use-held-address"
import { useSettledLeaveGuard } from "@/hooks/use-leave-guard"

type UnsavedLeaveGuardProps = {
  /** The sheet or page is open with typed values nothing has saved. */
  unsaved: boolean
  /** Read when a move starts: true once the person chose Discard. */
  isDiscarded: () => boolean
  /**
   * The page beside the sheet still works, so another row can take its place
   * (`DatabasePeek`); off for a sheet that covers the page (`FormSheet`).
   */
  replaceable?: boolean
}

/**
 * Asks before a move throws away what is typed in an open
 * sheet or new record's page (`FormSheet`, `DatabasePeek`): a link in the
 * agent chat beside it, the command palette, browser Back. Closing the sheet
 * itself has its own question, and a save that closes it and moves on is not
 * asked about. A change within the same page asks only when it takes away an
 * address value the sheet is held by (`HeldByAddress`); a search, filter or
 * tab does not.
 *
 * Outside the router (a sheet shown on its own) there is nowhere to go, so
 * nothing is asked.
 */
export function UnsavedLeaveGuard(props: UnsavedLeaveGuardProps) {
  const router = useRouter({ warn: false })
  return router ? <RoutedLeaveGuard {...props} /> : null
}

function RoutedLeaveGuard({
  unsaved,
  isDiscarded,
  replaceable = false,
}: UnsavedLeaveGuardProps) {
  const heldBy = useHeldAddress()
  const pathname = useLocation({ select: (location) => location.pathname })
  const latest = useRef({ unsaved: false, isDiscarded })
  useLayoutEffect(() => {
    latest.current = { unsaved, isDiscarded }
  })
  // Gone from the page: nothing is left to lose.
  useLayoutEffect(
    () => () => {
      latest.current = { unsaved: false, isDiscarded: () => true }
    },
    []
  )
  const guard = useSettledLeaveGuard({
    isUnsaved: () => latest.current.unsaved && !latest.current.isDiscarded(),
    pathname,
    heldBy,
    replaceable,
  })
  return <LeaveGuardDialog guard={guard} />
}
