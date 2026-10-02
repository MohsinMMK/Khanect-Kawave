import { useRef, useState } from "react"
import { useBusinessMutation } from "./use-business-mutation"
import { ApiRequestError } from "./http"

/** Retains the exact reviewed command on ambiguous failures; conflict requires explicit review. */
export function useRetainedCommand<TCommand, TResult>(
  execute: (command: TCommand) => Promise<TResult>,
  anonymous = false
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
      if (failure instanceof ApiRequestError && failure.status === 409) {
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
    reviewed: () => {
      reviewRef.current = false
      setNeedsReview(false)
      setError(null)
    },
  }
}
