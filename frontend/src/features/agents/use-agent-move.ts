import { useEffect, useRef, type MouseEvent } from "react"
import { useRouter } from "@tanstack/react-router"

import { hasRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { isSheetSaving } from "@/components/sheet-stack"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

/**
 * Asks whether a move the person starts from the agent may go now. It stays
 * put, with a short word why, while a sheet beside the agent is saving: the
 * sheet would be gone before its answer. A save that could not be confirmed
 * has its own blocker and words (`useRetainedPostingBlocker`).
 *
 * `onMoved` runs once the move has really happened, so a chat that closes for
 * the page it opens stays open, with its words, when the person is asked
 * about unsaved changes and keeps editing. With `search`, only the same
 * address counts: the side menu may open the same page later.
 */
export function useAgentMove(
  onMoved?: () => void
): (pathname: string, search?: string) => boolean {
  const t = useT()
  const router = useRouter()
  const stopWaiting = useRef<() => void>(undefined)
  useEffect(() => () => stopWaiting.current?.(), [])
  return (pathname, search) => {
    if (isSheetSaving() && !hasRetainedPosting()) {
      toast.info(t("agents.chat.stillSaving"), { id: "agent-still-saving" })
      return false
    }
    stopWaiting.current?.()
    if (onMoved) {
      const stop = router.subscribe("onBeforeLoad", (move) => {
        const to = new URL(move.toLocation.href, window.location.origin)
        const arrived =
          to.pathname === pathname &&
          (search === undefined || to.search === search)
        // Another page was opened instead: this move never happened.
        if (!arrived && !move.pathChanged) return
        stop()
        if (arrived) onMoved()
      })
      stopWaiting.current = stop
    }
    return true
  }
}

/** `useAgentMove` as the click of a link in the agent. */
export function useAgentLink(onMoved?: () => void) {
  const start = useAgentMove(onMoved)
  return (event: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window leaves this page as it is.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const { pathname, search } = event.currentTarget
    if (!start(pathname, search)) event.preventDefault()
  }
}
