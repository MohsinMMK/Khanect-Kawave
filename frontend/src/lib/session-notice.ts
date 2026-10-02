const CHANNEL = "kawave-session-v1"
const STORAGE_KEY = "kawave-session-changed"
const MESSAGE = "session-changed"
const SOURCE = crypto.randomUUID()
/** Cross-tab wake-up carries no identity, token, password or draft. The server is re-read. */
export function notifySessionChanged() {
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(CHANNEL)
    channel.postMessage({ type: MESSAGE, source: SOURCE })
    channel.close()
  }
  try {
    localStorage.setItem(STORAGE_KEY, crypto.randomUUID())
  } catch {
    /* BroadcastChannel remains available when browser storage is blocked. */
  }
}
export function listenForSessionChange(recheck: () => void) {
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(CHANNEL)
      : null
  if (channel)
    channel.onmessage = (event) => {
      if (event.data?.type === MESSAGE && event.data?.source !== SOURCE)
        recheck()
    }
  const storage = (event: StorageEvent) => {
    if (!channel && event.key === STORAGE_KEY) recheck()
  }
  window.addEventListener("storage", storage)
  return () => {
    channel?.close()
    window.removeEventListener("storage", storage)
  }
}
