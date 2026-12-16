import { use } from "react"
import { SparklesIcon } from "@hugeicons/core-free-icons"

import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import {
  AgentChatProvider,
  AskAgentProvider,
} from "@/features/agents/agent-chat-provider"
import { useT } from "@/lib/i18n/i18n"

/**
 * Ask as a row of Sell's More menu on phones, where the header has no room
 * for the button. The shell still decides when
 * there is an agent to ask, so the row shows only when the button would have.
 */
export function useAskMoreActions(
  phone: boolean
): readonly WorkspaceToolbarMoreAction[] {
  const t = useT()
  const agentId = use(AskAgentProvider)
  const { open } = use(AgentChatProvider)
  if (!phone || !agentId) return []
  return [
    {
      label: t("shell.ask"),
      icon: SparklesIcon,
      onSelect: () => {
        // The row goes with its menu, so closing the agent returns to More.
        document
          .querySelector<HTMLElement>(
            '[aria-haspopup="menu"][aria-expanded="true"]'
          )
          ?.focus()
        open({ agentId, chatId: null })
      },
    },
  ]
}
