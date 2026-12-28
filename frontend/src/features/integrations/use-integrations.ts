import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useState } from "react"

import { errorMessage } from "@/features/settings/settings-model"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"
import { useBusinessAction } from "@/lib/use-business-action"

import { integrationsKey } from "./integrations-api"

/** Reads the page and its open lists again after a change. */
export function useReload() {
  const queryClient = useQueryClient()
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: integrationsKey() })
  }, [queryClient])
}

/** Turns a webhook or an incoming address on or off, in one step. */
export function useTurn(turn: (id: string, on: boolean) => Promise<unknown>) {
  const t = useT()
  const pinned = useBusinessAction()
  const reload = useReload()
  return async (id: string, name: string, on: boolean) => {
    try {
      await pinned(() => turn(id, on))
      pinned(reload)
      toast.success(
        t(
          on
            ? "settings.integrations.turnedOn"
            : "settings.integrations.turnedOff",
          { name }
        )
      )
    } catch (error) {
      toast.error(t("settings.integrations.notSaved"), {
        description: errorMessage(error),
      })
    }
  }
}

export type OneSheet<T> = {
  state: { session: number; value: T; open: boolean } | null
  show: (value: T) => void
  close: () => void
  /** It has finished closing. */
  closed: () => void
}

/**
 * The one sheet a tab has open. It stays mounted while it closes, and each
 * opening is a new one, so nothing typed or shown before is left in it.
 */
export function useOneSheet<T>(): OneSheet<T> {
  const [state, setState] = useState<OneSheet<T>["state"]>(null)
  const show = (value: T) =>
    setState((now) => ({ session: (now?.session ?? 0) + 1, value, open: true }))
  const close = () => setState((now) => now && { ...now, open: false })
  const closed = () => setState((now) => (now?.open ? now : null))
  return { state, show, close, closed }
}
