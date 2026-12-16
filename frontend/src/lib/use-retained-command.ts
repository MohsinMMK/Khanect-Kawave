import { useRef, useState } from "react"
import { useBusinessMutation } from "./use-business-mutation"
import { ApiRequestError } from "./http"

/**
 * The 409 codes that mean the record changed since it was read, so the
 * command needs a reload and review first. `quote_revision_conflict` is the
 * quote's own name for a version conflict. Any other 409 is a plain refusal.
 */
const CONFLICT_CODES: ReadonlySet<string> = new Set([
  "conflict",
  "version_conflict",
  "quote_revision_conflict",
])

/**
 * Retains the exact reviewed command on ambiguous failures; a conflict
 * requires explicit review. `holdCodes` names further 409 refusals this
 * caller also holds until `reviewed()` (an edit), such as a reminder sent
 * too soon.
 */
export function useRetainedCommand<TCommand, TResult>(
  execute: (command: TCommand) => Promise<TResult>,
  anonymous = false,
  holdCodes: readonly string[] = []
) {
  const lock = useRef(false)
  const retainedRef = useRef<TCommand | null>(null)
  const reviewRef = useRef(false)
  const [retained, setRetained] = useState<TCommand | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [needsReview, setNeedsReview] = useState(false)
  const mutation = useBusinessMutation(
    { mutationFn: execute },
    undefined,
    !anonymous
  )
  async function dispatch(
    command: TCommand,
    retry: boolean
  ): Promise<TResult | null> {
    if (lock.current || reviewRef.current || (retainedRef.current && !retry))
      return null
    lock.current = true
    setError(null)
    const frozen = structuredClone(command)
    try {
      const result = await mutation.mutateAsync(frozen)
      retainedRef.current = null
      setRetained(null)
      return result
    } catch (failure) {
      setError(failure)
      if (
        failure instanceof ApiRequestError &&
        failure.status === 409 &&
        (CONFLICT_CODES.has(failure.code) || holdCodes.includes(failure.code))
      ) {
        reviewRef.current = true
        retainedRef.current = null
        setNeedsReview(true)
        setRetained(null)
      } else if (
        failure instanceof ApiRequestError &&
        (failure.status === 0 || failure.status >= 500)
      ) {
        retainedRef.current = frozen
        setRetained(frozen)
      } else {
        retainedRef.current = null
        setRetained(null)
      }
      return null
    } finally {
      lock.current = false
    }
  }
  return {
    run: (command: TCommand) => dispatch(command, false),
    retry: () =>
      retainedRef.current
        ? dispatch(retainedRef.current, true)
        : Promise.resolve(null),
    error,
    needsReview,
    uncertain: Boolean(retained),
    pending: mutation.isPending,
    frozen: mutation.isPending || Boolean(retained),
    /** `frozen` read live, for `useRetainedPostingGuard`. */
    isRetained: () => lock.current || retainedRef.current !== null,
    reviewed: () => {
      reviewRef.current = false
      setNeedsReview(false)
      setError(null)
    },
  }
}
