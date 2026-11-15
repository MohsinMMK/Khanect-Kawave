import { useEffect, useState } from "react"

/** How long the peek takes to slide away; the `--duration-quick` token. */
const PEEK_EXIT_MS = 150

/** True when the viewer asked for less motion, in the system or in Kawave. */
function prefersStillMotion(): boolean {
  if (typeof window === "undefined") return true
  return (
    document.documentElement.dataset.motion === "reduce" ||
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)
  )
}

/**
 * Keeps a closed peek on screen while it slides away, then lets it go. The
 * URL changes at once; only the picture lingers, for `--duration-quick`
 * (no time at all under reduced motion). Render the peek while `shown`
 * and pass `closing` to it.
 */
export function useDatabasePeekExit(open: boolean): {
  shown: boolean
  closing: boolean
} {
  const [wasOpen, setWasOpen] = useState(open)
  const [leaving, setLeaving] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    setLeaving(!open)
  }
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(
      () => setLeaving(false),
      prefersStillMotion() ? 0 : PEEK_EXIT_MS
    )
    return () => window.clearTimeout(timer)
  }, [leaving])
  return { shown: open || leaving, closing: !open && leaving }
}
