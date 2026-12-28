import { useCallback } from "react"

import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

/** Copies a value and says so, never naming the value. */
export function useCopy() {
  const t = useT()
  return useCallback(
    async (value: string) => {
      try {
        await navigator.clipboard.writeText(value)
        toast.success(t("settings.integrations.copied"))
      } catch {
        toast.error(t("settings.integrations.copyFailed"))
      }
    },
    [t]
  )
}
