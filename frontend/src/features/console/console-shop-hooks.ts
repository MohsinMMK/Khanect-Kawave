import { useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/features/settings/settings-model"

import {
  consoleGone,
  consoleKeys,
  retryConsoleShopCreation,
  type ConsoleShop,
} from "./console-api"
import { useConsoleWords } from "./console-format"
import { useConsoleEnded } from "./console-session"

/** Rereads the list, the open shop and the sidebar's waiting count. */
export function useRefreshShops() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      // The list key is the prefix of each shop's own keys.
      queryClient.invalidateQueries({ queryKey: consoleKeys.shops }),
      queryClient.invalidateQueries({ queryKey: consoleKeys.summary }),
    ])
}

/** Rereads the plans, and the shops whose limits come from them. */
export function useRefreshPlans() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: consoleKeys.plans }),
      // A plan sets how many AI questions its shops get.
      queryClient.invalidateQueries({ queryKey: consoleKeys.ai }),
      queryClient.invalidateQueries({ queryKey: consoleKeys.shops }),
    ])
}

/** Rereads the AI page and each open shop's AI part. */
export function useRefreshAi() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: consoleKeys.ai }),
      // The list key is the prefix of each shop's own keys.
      queryClient.invalidateQueries({ queryKey: consoleKeys.shops }),
    ])
}

/**
 * Reruns creation for a failed shop. No reason is asked; the result shows
 * as a toast, with the stored error when it failed again.
 */
export function useRetryCreation(shop: ConsoleShop | undefined) {
  const { t } = useConsoleWords()
  const refresh = useRefreshShops()
  const ended = useConsoleEnded()
  const [retrying, setRetrying] = useState(false)
  const lock = useRef(false)

  async function retry() {
    if (!shop || lock.current) return
    lock.current = true
    setRetrying(true)
    const id = toast.loading(t("console.retry.pending"))
    try {
      const result = await retryConsoleShopCreation(
        shop.business_id,
        crypto.randomUUID()
      )
      if (result.status === "ready")
        toast.success(t("console.retry.done", { name: shop.shop_name }), {
          id,
        })
      else
        toast.error(t("console.retry.stillFailed"), {
          id,
          description: result.last_error || undefined,
        })
      await refresh()
    } catch (error) {
      toast.dismiss(id)
      if (consoleGone(error)) ended()
      else
        toast.error(t("console.retry.failed"), {
          description: errorMessage(error),
        })
    } finally {
      lock.current = false
      setRetrying(false)
    }
  }

  return { retrying, retry: () => void retry() }
}
