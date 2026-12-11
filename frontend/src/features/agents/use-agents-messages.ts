import { useEffect } from "react"

import { loadMessages, useLanguage, useT } from "@/lib/i18n/i18n"

/**
 * Loads the agents' words for screens that open outside `/agents` (the chat
 * beside another page, Settings › Agents) and says when they have arrived,
 * so those screens never show raw keys.
 */
export function useAgentsMessages(): boolean {
  const t = useT()
  const language = useLanguage()
  useEffect(() => {
    // A failed download is tried again the next time the screen opens.
    loadMessages("agents", language).catch(() => undefined)
  }, [language])
  return t("agents.title") !== "agents.title"
}
