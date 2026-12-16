import { useLayoutEffect, useRef } from "react"
import { useLocation, useRouter } from "@tanstack/react-router"

import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { useSettledLeaveGuard } from "@/hooks/use-leave-guard"

type UnsavedLeaveGuardProps = {
  /** The sheet or page is open with typed values nothing has saved. */
  unsaved: boolean
  /** Read when a move starts: true once the person chose Discard. */
  isDiscarded: () => boolean
}

/**
 * Asks before a move to another page throws away what is typed in an open
 * sheet or new record's page (`FormSheet`, `DatabasePeek`): a link in the
 * agent chat beside it, the command palette, browser Back. Closing the sheet
 * itself has its own question, and a save that closes it and moves on is not
 * asked about. A change within the same page (a search value) is not a move.
 *
 * Outside the router (a sheet shown on its own) there is nowhere to go, so
 * nothing is asked.
 */
export function UnsavedLeaveGuard(props: UnsavedLeaveGuardProps) {
  const router = useRouter({ warn: false })
  return router ? <RoutedLeaveGuard {...props} /> : null
}

function RoutedLeaveGuard({ unsaved, isDiscarded }: UnsavedLeaveGuardProps) {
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
  })
  return <LeaveGuardDialog guard={guard} />
}
