import { fetchMeOrNull } from "./api"
import { sessionRuntime } from "./session-runtime"

/** Only a fresh server response adopts authority; stale reads cannot reopen a closed workspace. */
export async function readCurrentSession() {
  sessionRuntime.startInitialCheck()
  const capture = sessionRuntime.capture(false)
  const user = await fetchMeOrNull()
  capture.assertCurrent()
  sessionRuntime.adopt(user)
  return user
}
