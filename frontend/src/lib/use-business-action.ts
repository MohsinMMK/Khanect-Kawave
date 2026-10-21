import { useCallback, useMemo, useSyncExternalStore } from "react"
import { sessionEpoch, sessionRuntime } from "./session-runtime"

/** Pins manual form callbacks before each dispatch, including after asynchronous preparation. */
export function useBusinessAction() {
  const epoch = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionEpoch,
    sessionEpoch
  )
  const capture = useMemo(() => sessionRuntime.capture(true, epoch), [epoch])
  return useCallback(
    <T>(dispatch: () => T): T => {
      capture.assertCurrent()
      return dispatch()
    },
    [capture]
  )
}
