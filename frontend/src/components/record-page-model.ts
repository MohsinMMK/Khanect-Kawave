import { useEffect, useLayoutEffect, useRef } from "react"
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
