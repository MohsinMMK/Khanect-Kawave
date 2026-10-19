import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useCanGoBack, useRouter } from "@tanstack/react-router"

/*
 * The record full page's hooks (`record-page.tsx` holds its components):
 * Back, and opening the page in place of the sheet.
 */

/**
 * The full page's Back: where the page was opened from (the register, with
 * its view and filters), else `fallback` (the register) when the page was
 * opened directly.
 */
export function useRecordPageBack(fallback: () => void): () => void {
  const router = useRouter()
  const canGoBack = useCanGoBack()
  return () => {
    if (canGoBack) router.history.back()
    else fallback()
  }
}

/**
 * Opens a record's full page in place of its sheet when the viewer chose
 * Full page (`id` set): this history entry becomes the register as it was,
 * without the record (`leaveRegister`, a replace), and the page follows it
 * (`openPage`, a push), so the page's Back returns to the register. History
 * merges writes made in one tick into a single push (and the shell's
 * blocker delays each write a tick), so the page goes on top only once the
 * register's replace is written, flushed first.
 */
export function useOpenRecordPage(
  id: string | undefined,
  {
    leaveRegister,
    openPage,
  }: { leaveRegister: () => void; openPage: (id: string) => void }
): void {
  const router = useRouter()
  const latest = useRef({ leaveRegister, openPage })
  useLayoutEffect(() => {
    latest.current = { leaveRegister, openPage }
  })
  useEffect(() => {
    if (!id) return
    const stop = router.history.subscribe(({ action }) => {
      if (action.type !== "REPLACE") return
      stop()
      router.history.flush()
      latest.current.openPage(id)
    })
    latest.current.leaveRegister()
    return stop
  }, [id, router])
}

/**
 * A full page shown in place of its register on the register's own route:
 * remembers the record opened as its own history entry (`opened`), so the
 * page's Back returns through history to the register as it was; a page
 * opened from a link, or switched to while open, closes in place
 * (`close`). Uses the window's history, so it works without a router too.
 */
export function useInPlaceRecordPage(current: string | undefined): {
  opened: (id: string) => void
  back: (close: () => void) => void
} {
  const [pushed, setPushed] = useState<string>()
  return {
    opened: setPushed,
    back(close) {
      if (pushed && pushed === current) {
        setPushed(undefined)
        window.history.back()
      } else close()
    },
  }
}
