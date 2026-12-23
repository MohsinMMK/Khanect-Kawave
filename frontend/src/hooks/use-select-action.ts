import { useEffect, useRef } from "react"

/** The value of a list's last "New …" choice; never saved. */
export const SELECT_ACTION_VALUE = "__app_select_action__"

/**
 * Runs a list's last "New …" choice once the list has closed. A closing list
 * hands the focus back to its field just after it reports that it closed, so
 * the action waits a turn: a field it opens then keeps the focus.
 */
export function useSelectAction(run: () => void) {
  const chosen = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return {
    choose: () => {
      chosen.current = true
    },
    onOpenChangeComplete: (open: boolean) => {
      if (open || !chosen.current) return
      chosen.current = false
      timer.current = window.setTimeout(run)
    },
  }
}
