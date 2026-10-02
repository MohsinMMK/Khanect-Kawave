import { useMemo, useSyncExternalStore } from "react"
import {
  useMutation,
  type DefaultError,
  type QueryClient,
  type UseMutationOptions,
  type UseMutationResult,
} from "@tanstack/react-query"
import { sessionRuntime } from "./session-runtime"

/** Pins the editor's authority at render, including delayed calls after unmount. */
export function useBusinessMutation<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TContext = unknown,
>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
  queryClient?: QueryClient,
  businessScope = true
): UseMutationResult<TData, TError, TVariables, TContext> {
  const { epoch } = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionRuntime.getSnapshot,
    sessionRuntime.getSnapshot
  )
  const capture = useMemo(
    () => (businessScope ? sessionRuntime.capture(true, epoch) : null),
    [epoch, businessScope]
  )
  return useMutation(
    {
      ...options,
      mutationFn: options.mutationFn
        ? async (variables, context) => {
            capture?.assertCurrent()
            const result = await options.mutationFn!(variables, context)
            capture?.assertCurrent()
            return result
          }
        : undefined,
      onMutate: options.onMutate
        ? async (variables, context) => {
            capture?.assertCurrent()
            return options.onMutate!(variables, context)
          }
        : undefined,
      onSuccess: async (data, variables, result, context) => {
        capture?.assertCurrent()
        return options.onSuccess?.(data, variables, result, context)
      },
    },
    queryClient
  )
}
