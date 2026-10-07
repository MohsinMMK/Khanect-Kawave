import { fetchMeOrNull } from "./api"
import { BusinessScopeChangedError } from "./business-scope"
import { sessionRuntime } from "./session-runtime"
import type { AuthUser } from "./types"

/** Only a fresh server response adopts authority; stale reads cannot reopen a closed workspace. */
export async function readCurrentSession(): Promise<AuthUser | null> {
  sessionRuntime.startInitialCheck()
  for (;;) {
    const epoch = sessionRuntime.getSnapshot().epoch
    const capture = sessionRuntime.capture(false, epoch)
    try {
      const user = await fetchMeOrNull()
      capture.assertCurrent()
      sessionRuntime.adopt(user)
      return user
    } catch (error) {
      if (
        !(error instanceof BusinessScopeChangedError) ||
        epoch === sessionRuntime.getSnapshot().epoch
      )
        throw error
      // Shared auth queries can outlive logout/router invalidation. Discard the
      // retired response and read current server authority under the new epoch.
    }
  }
}
