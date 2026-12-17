import { useEffect, useState } from "react"

const REFRESH_MS = 60_000

/**
 * The current time, refreshed every minute, for "5 minutes ago" wording.
 * Never earlier than `loadedAt` (a query's `dataUpdatedAt`): what was saved a
 * moment ago would otherwise seem to start later.
 */
export function useNow(loadedAt = 0): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [])
  return Math.max(now, loadedAt)
}
