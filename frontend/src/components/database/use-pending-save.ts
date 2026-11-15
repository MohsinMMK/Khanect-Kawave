import { useRef, useState } from "react"

/**
 * A cell's value while its save is under way: `pending` shows in place of
 * the saved value until the newest save settles. Each save is numbered, so
 * an older save that settles late never clears a newer one's mark (or puts
 * the old value back in view while the newer one is still saving).
 */
export function usePendingSave<T>(
  onError: (error: unknown) => void
): readonly [T | null, (next: T, save: () => Promise<unknown> | void) => void] {
  const [pending, setPending] = useState<T | null>(null)
  const latest = useRef(0)
  function run(next: T, save: () => Promise<unknown> | void) {
    latest.current += 1
    const seq = latest.current
    setPending(next)
    // `then` also catches a save that throws before returning a promise.
    Promise.resolve()
      .then(save)
      // Only the newest save's refusal is shown: an older one that fails
      // after a newer save has replaced it no longer describes the cell.
      .catch((error: unknown) => {
        if (latest.current === seq) onError(error)
      })
      .finally(() => {
        if (latest.current === seq) setPending(null)
      })
  }
  return [pending, run] as const
}
