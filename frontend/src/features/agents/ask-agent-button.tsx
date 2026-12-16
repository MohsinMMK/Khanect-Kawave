import { use } from "react"
import { SparklesIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"

import { AgentChatProvider, AskAgentProvider } from "./agent-chat-provider"

/**
 * Ask, at the end of a page's header: opens the shop's default agent beside
 * the page with a new chat. The shell says when there is one to open
 * (`AskAgentProvider`), so pages place the button and decide nothing.
 */
export function AskAgentButton() {
  const t = useT()
  const agentId = use(AskAgentProvider)
  const { open } = use(AgentChatProvider)
  if (!agentId) return null
  return (
    <Button
      type="button"
      variant="outline"
      size="header-action"
      data-slot="ask-agent-button"
      onClick={() => open({ agentId, chatId: null })}
    >
      <HugeiconsIcon icon={SparklesIcon} aria-hidden="true" />
      <span className="max-sm:sr-only">{t("shell.ask")}</span>
    </Button>
  )
}
