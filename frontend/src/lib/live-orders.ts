import { useEffect, useSyncExternalStore } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { BusinessScopeChangedError } from "@/lib/business-scope"
import { ApiRequestError, apiStream } from "@/lib/http"
import { keys } from "@/lib/query-keys"

/** The wait before asking again after a failure, doubling up to the last. */
const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 30_000

const listeners = new Set<() => void>()
let live = false

function setLive(next: boolean) {
  if (live === next) return
  live = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Whether the shop's live updates are arriving; a screen polls otherwise. */
export function useOrdersAreLive(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => live,
    () => false
  )
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })
}

/** Calls `onEvent` with each event's name until the stream ends. */
export async function readEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (name: string) => void
) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n")
    rest = lines.pop() ?? ""
    for (const line of lines)
      if (line.startsWith("event:")) onEvent(line.slice(6).trim())
  }
}

/**
 * Listens until `signal` aborts. The server ends each stream within a
 * minute and checks the session again on the next, so ending is normal; the
 * changes missed in between are read on reopening.
 */
export async function listenForOrders(
  signal: AbortSignal,
  onChange: () => void
) {
  let retry = FIRST_RETRY_MS
  let opened = false
  while (!signal.aborted) {
    let ended = false
    try {
      await readEvents(
        await apiStream("/api/live/orders", { signal }),
        (name) => {
          if (signal.aborted) return
          setLive(true)
          retry = FIRST_RETRY_MS
          if (name === "changed" || opened) onChange()
          opened = true
        }
      )
      ended = true
    } catch (error) {
      if (
        error instanceof BusinessScopeChangedError ||
        (error instanceof ApiRequestError &&
          [401, 403, 404].includes(error.status))
      )
        break
    }
    if (signal.aborted) break
    if (!ended) {
      setLive(false)
      retry = Math.min(retry * 2, LAST_RETRY_MS)
    }
    await pause(retry, signal)
  }
  if (!signal.aborted) setLive(false)
}

/**
 * Keeps open orders and kitchen tickets fresh while `shop` is set: another
 * person's send, move or sale reads them again at once. `shop` names the
 * session, so a new one starts over.
 */
export function useLiveOrders(shop: string | null) {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!shop) return
    const controller = new AbortController()
    void listenForOrders(controller.signal, () => {
      void queryClient.invalidateQueries({ queryKey: keys.kitchen })
      void queryClient.invalidateQueries({ queryKey: keys.posHeldCarts })
      void queryClient.invalidateQueries({ queryKey: keys.stays })
    })
    return () => {
      controller.abort()
      setLive(false)
    }
  }, [queryClient, shop])
}
